// WebGPU renderer and frame graph.
//
//   scene (HDR + normal + albedo + velocity, at reduced internal resolution)
//     → ray-marched light transport (SSGI: bounced colour + occlusion, or GTAO)
//     → temporal anti-aliasing + upscale to the full output resolution (TAAU)
//     → bloom → filmic grade → screen
//
// Browsers expose no hardware ray-tracing API, so "ray traced" here means rays
// marched through the depth buffer in a shader. `quality` picks the budget.
import * as THREE from 'three/webgpu';
import {
  pass, mrt, output, normalView, diffuseColor, velocity, packNormalToRGB, unpackRGBToNormal, sample,
  vec2, vec3, vec4, float, uv, mix, smoothstep, uniform, rtt, luminance, interleavedGradientNoise, screenCoordinate, screenSize, min, max, clamp, step, time,
} from 'three/tsl';
import { taau } from './upscaler.js';
import { motionBuffers } from './tsl.js';
import { sceneClock } from './clock.js';
import { ao as gtao } from 'three/addons/tsl/display/GTAONode.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

export const QUALITIES = {
  // Every ray-marched effect, near-native sampling. For stills and big GPUs.
  cinematic: { label: 'Ray-traced', scale: 0.66, maxPixels: 3840 * 2160, gi: true, shadow: 2048 },
  // Bounce light replaced by half-resolution ambient occlusion.
  balanced: { label: 'Balanced', scale: 0.6, maxPixels: 3840 * 2160, ao: true, shadow: 2048 },
  // Tuned for high refresh rates.
  speed: { label: '120 fps', scale: 0.5, maxPixels: 2048 * 1280, shadow: 1024, shadowEvery: 2 },
};

// Wind, twinkling lights and cloud shadows follow the scene's clock, so a pause stops them too.
time.onRenderUpdate(() => sceneClock.now() / 1000);

export async function createEngine({ mount = document.body, trackTimestamp = false } = {}) {
  const renderer = new THREE.WebGPURenderer({ antialias: false, powerPreference: 'high-performance', trackTimestamp });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.style.cssText = 'position:fixed;inset:0;z-index:0;display:block;';
  await renderer.init();
  mount.prepend(renderer.domElement);

  const engine = { renderer, quality: 'balanced', scale: 0.6, isWebGPU: renderer.backend.isWebGPUBackend === true };
  let graph = null, scene = null, camera = null, photoreal = true;
  let width = 1, height = 1;

  function applySize() {
    const q = QUALITIES[engine.quality];
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const cap = Math.sqrt(q.maxPixels / Math.max(1, width * height));
    renderer.setPixelRatio(Math.min(dpr, cap));
    renderer.setSize(width, height);
  }

  /** Never march fewer pixels than a small window needs to stay legible. */
  const baseScale = () => {
    const s = renderer.getDrawingBufferSize(new THREE.Vector2());
    return Math.min(1, Math.max(QUALITIES[engine.quality].scale, Math.sqrt((engine.quality === 'speed' ? 0.7e6 : 1.15e6) / Math.max(1, s.x * s.y))));
  };
  engine.baseScale = baseScale;

  function disposeGraph() {
    if (!graph) return;
    for (const node of graph.disposables) node.dispose?.();
    graph.pipeline.dispose();
    graph = null;
  }

  function buildGraph() {
    disposeGraph();
    if (!scene || !camera) return;
    const q = QUALITIES[engine.quality];
    motionBuffers.active = photoreal;
    const pipeline = new THREE.RenderPipeline(renderer);
    const disposables = [];
    if (!photoreal) {
      // The Moon edition keeps its stylised, un-graded look with MSAA.
      renderer.toneMapping = THREE.NoToneMapping;
      const p = pass(scene, camera, { samples: 4 });
      disposables.push(p);
      pipeline.outputNode = p;
      graph = { pipeline, disposables, scaled: [] };
      return;
    }
    renderer.toneMapping = THREE.NeutralToneMapping;
    const scenePass = pass(scene, camera, { samples: 0 });
    const targets = { output, normal: vec4(packNormalToRGB(normalView), 1), velocity: vec4(velocity, 0, 1) };
    if (q.gi) targets.albedo = diffuseColor;
    const outputs = mrt(targets);
    // Alpha-aware data buffers: solid surfaces replace, "ghostly" ones pass through.
    for (const name of ['normal', 'velocity']) outputs.setBlendMode(name, new THREE.BlendMode(THREE.NormalBlending));
    if (q.gi) outputs.setBlendMode('albedo', new THREE.BlendMode(THREE.MaterialBlending)); // respect transparency
    scenePass.setMRT(outputs);
    scenePass.setResolutionScale(engine.scale);
    scenePass.getTexture('normal').type = THREE.UnsignedByteType;
    if (q.gi) scenePass.getTexture('albedo').type = THREE.UnsignedByteType;
    disposables.push(scenePass);
    const scaled = [scenePass];

    const beauty = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const vel = scenePass.getTextureNode('velocity');
    const normal = sample((c) => unpackRGBToNormal(scenePass.getTextureNode('normal').sample(c)));

    let lit = beauty;
    if (q.gi) {
      const gi = ssgi(beauty, depth, normal, camera);
      gi.sliceCount.value = 1; // the upscaler accumulates the rest over frames
      gi.stepCount.value = 8;
      gi.radius.value = 7;
      gi.giIntensity.value = 5;
      gi.aoIntensity.value = 0.9;
      gi.thickness.value = 0.6;
      const albedo = scenePass.getTextureNode('albedo');
      const sky = step(0.99999, depth.sample(uv()).r);
      // The march is jittered over a 4x4 tile. Four bilinear taps average the tile,
      // skipping any that fall across a silhouette, so runners stay clean too.
      const tile = float(1.0).div(screenSize.mul(engine.scale)), here = depth.sample(uv()).r.oneMinus();
      let open = gi.getAONode().sample(uv()).r.mul(0.01), bounce = gi.getGINode().sample(uv()).rgb.mul(0.01), total = float(0.01);
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const c = uv().add(tile.mul(vec2(x, y)));
        const w = step(depth.sample(c).r.oneMinus().sub(here).abs().div(here.max(1e-6)), 0.06);
        open = open.add(gi.getAONode().sample(c).r.mul(w)); bounce = bounce.add(gi.getGINode().sample(c).rgb.mul(w)); total = total.add(w);
      }
      open = open.div(total); bounce = bounce.div(total);
      const composed = vec4(beauty.rgb.mul(open).add(albedo.rgb.mul(bounce)), 1);
      // March at the scene's internal resolution; the add-on assumes full size.
      const full = gi.setSize.bind(gi);
      gi.setSize = (w, h) => full(Math.max(1, Math.round(w * engine.scale)), Math.max(1, Math.round(h * engine.scale)));
      // mix(), not select(): a branch would leak its block context into the SSGI
      // material and three r186 then hoists variables forever (a frozen page).
      lit = mix(composed, beauty, sky);
      disposables.push(gi); engine.gi = gi;
    } else if (q.ao) {
      const occ = gtao(depth, normal, camera);
      occ.resolutionScale = 0.5;
      occ.radius.value = 0.7;
      occ.distanceExponent.value = 1.4;
      occ.scale.value = 1.15;
      occ.samples.value = 12;
      occ.useTemporalFiltering = true;
      const a = occ.getTextureNode().sample(uv()).r;
      // Occlusion tints warm, as light bouncing inside a coloured crevice does.
      const tint = mix(beauty.rgb.div(luminance(beauty.rgb).max(0.02)).mul(0.16).min(0.4), vec3(1), a);
      lit = vec4(beauty.rgb.mul(mix(tint, vec3(1), smoothstep(1.2, 6, luminance(beauty.rgb)))), beauty.a);
      disposables.push(occ);
    }
    let color = lit;
    if (lit !== beauty) {
      const composite = rtt(lit, null, null, { type: THREE.HalfFloatType, depthBuffer: false });
      composite.setResolutionScale?.(engine.scale);
      scaled.push(composite); disposables.push(composite);
      color = composite;
    }
    const resolved = taau(color, depth, vel, camera);
    resolved.currentFrameWeight = 0.06;
    const resolvedTex = resolved.getTextureNode();
    disposables.push(resolved);

    const glow = bloom(resolvedTex, 0.10, 0.5, 1.6);
    disposables.push(glow);
    // Contrast-adaptive sharpening restores the bite temporal upscaling softens;
    // clamping to the neighbourhood means it can never ring.
    const px = vec2(1).div(screenSize), at = (x, y) => resolvedTex.sample(uv().add(px.mul(vec2(x, y)))).rgb;
    const m = resolvedTex.sample(uv()).rgb.toVar(), n = at(0, -1).toVar(), s = at(0, 1).toVar(), e = at(1, 0).toVar(), w = at(-1, 0).toVar();
    const lo = min(m, min(min(n, s), min(e, w))), hi = max(m, max(max(n, s), max(e, w)));
    const crisp = clamp(m.add(m.mul(4).sub(n).sub(s).sub(e).sub(w).mul(0.42)), lo, hi);
    let c = crisp.add(glow.rgb);
    // Grade: gentle vignette and a whisper of contrast/saturation.
    const r = uv().sub(0.5).mul(vec2(1.05, 0.95)).length();
    c = c.mul(mix(1, 0.80, smoothstep(0.38, 0.86, r)));
    const l = luminance(c);
    c = mix(vec3(l), c, 1.08).max(0);
    // Dither hides 8-bit banding across the sky gradient.
    c = c.add(interleavedGradientNoise(screenCoordinate.xy).sub(0.5).div(420).mul(l.add(0.05)));
    pipeline.outputNode = vec4(c, 1);
    graph = { pipeline, disposables, scaled };
  }

  // ---- shaders, compiled in the background
  // A material met for the first time would freeze the page (and, through the graphics
  // process, the whole browser) while the driver compiles it. During engine.render() the
  // pipelines are requested asynchronously instead; three.js skips an object until its own
  // is ready. One-off renders (sky light, tyre marks, ripples) happen outside it and must
  // not be skipped, nor may the full-screen passes once there is a picture to lose.
  let rendering = false, warming = null, compiling = 0;
  const warmed = new WeakSet();
  if (engine.isWebGPU) {
    const { backend } = renderer, create = backend.createRenderPipeline;
    backend.createRenderPipeline = function (renderObject, promises = null) {
      if (promises || !rendering || (renderObject.object.isQuadMesh && !warming?.cover)) return create.call(this, renderObject, promises);
      const jobs = [];
      create.call(this, renderObject, jobs);
      for (const job of jobs) { compiling++; job.finally(() => { compiling--; }); }
    };
  }
  /** Bring everything under `roots` that has never been drawn into the picture a few
   *  objects per frame, off-camera ones too, so nothing is left to compile mid-race.
   *  Needs engine.render() to keep being called; resolves when the last shader is ready.
   *  `cover`: the canvas is hidden meanwhile. */
  engine.warm = async (roots, { cover = false, onProgress = () => {} } = {}) => {
    while (warming) await warming.done;
    const fresh = [];
    const visit = (o) => { // hidden branches wait until something shows them
      if (!o.visible) return;
      if ((o.isMesh || o.isSprite || o.isPoints || o.isLine) && !warmed.has(o)) { warmed.add(o); fresh.push([o, o.frustumCulled]); }
      o.children.forEach(visit);
    };
    roots.forEach(visit);
    if (!fresh.length) return;
    for (const [o] of fresh) o.visible = false;
    const job = warming = { cover, fresh, shown: 0, batch: 2, calm: 0, onProgress };
    job.done = new Promise((resolve) => { job.finish = resolve; });
    await job.done;
  };
  function warmStep(ms) {
    const job = warming, { fresh } = job, pace = job.cover ? 32 : 9; // nobody is watching the canvas yet, only the progress bar
    job.batch = Math.max(1, Math.min(24, ms < pace ? job.batch * 1.5 : ms > pace * 2 ? job.batch / 2 : job.batch));
    if (compiling < (job.cover ? 24 : 8)) for (let n = Math.floor(job.batch); n > 0 && job.shown < fresh.length; n--) {
      const [o] = fresh[job.shown++]; o.visible = true; o.frustumCulled = false;
    }
    job.onProgress(Math.max(0, job.shown - compiling) / fresh.length);
    job.calm = job.shown === fresh.length && !compiling ? job.calm + 1 : 0;
    if (job.calm < 3) return; // drawn whole, twice
    for (const [o, culled] of fresh) o.frustumCulled = culled;
    warming = null; job.finish();
  }
  Object.defineProperty(engine, 'warming', { get: () => warming !== null });

  let sunLight = null;
  engine.setScene = (nextScene, nextCamera, opts = {}) => {
    scene = nextScene; camera = nextCamera; photoreal = opts.photoreal !== false;
    const sun = sunLight = scene.getObjectByName?.('sun') ?? null;
    if (sun?.shadow && photoreal) sun.shadow.mapSize.setScalar(QUALITIES[engine.quality].shadow);
    buildGraph();
  };
  engine.setQuality = (name) => {
    if (!QUALITIES[name]) return;
    engine.quality = name;
    applySize();
    engine.scale = baseScale();
    if (scene) engine.setScene(scene, camera, { photoreal });
  };
  engine.setScale = (s) => {
    engine.scale = s;
    for (const p of graph?.scaled ?? []) p.setResolutionScale?.(s);
  };
  engine.setSize = (w, h) => { width = w; height = h; applySize(); engine.setScale(baseScale()); };
  let tick = 0;
  engine.render = () => {
    // On the fast tier the sun's shadow maps refresh every other frame: at
    // 120 fps that is an 8 ms lag, and it buys back about a millisecond.
    const every = (photoreal && QUALITIES[engine.quality].shadowEvery) || 1;
    if (sunLight?.shadow) { sunLight.shadow.autoUpdate = every === 1; if (every > 1 && tick++ % every === 0) sunLight.shadow.needsUpdate = true; }
    const began = performance.now();
    rendering = true;
    try { graph?.pipeline.render(); } finally { rendering = false; }
    if (warming) warmStep(performance.now() - began);
  };
  engine.outputSize = () => renderer.getDrawingBufferSize(new THREE.Vector2());
  return engine;
}

/** Holds the frame rate by stepping internal resolution, slowly and with
 *  hysteresis. The upscaler hides the change; nothing else about the look moves.
 *  Fewer pixels only help a busy GPU, so it leaves the picture alone when the
 *  processor is the slow one, and takes back any step that bought nothing. */
export const MIN_SCALE = { cinematic: 0.48, balanced: 0.46, speed: 0.42 };
export function createGovernor(engine) {
  let ema = 0, busy = 0, since = 0, warm = 0, recent = [], trial = null, hold = 0;
  return {
    get fps() { return ema ? 1 / ema : 0; },
    reset() { ema = busy = since = warm = hold = 0; recent = []; trial = null; },
    /** @param dt seconds since the last frame  @param work seconds of it spent in script */
    update(dt, work = 0) {
      if (dt <= 0 || dt > 0.25) return;
      if ((warm += dt) < 2.5) return; // shader compilation is not a trend
      // Frames arrive in whole refresh intervals, so the quickest ones reveal
      // the display's rate. Only the fast tier chases it beyond 60: the others
      // would give up their picture for frames nobody asked them for.
      recent.push(dt); if (recent.length > 240) recent.shift();
      ema = ema ? ema + (dt - ema) * 0.05 : dt; busy = busy ? busy + (work - busy) * 0.05 : work;
      since += dt; hold = Math.max(0, hold - dt);
      if (since < 1.6) return;
      const quickest = recent.slice().sort((a, b) => a - b)[Math.floor(recent.length * 0.08)];
      const target = engine.quality === 'speed' ? Math.min(1 / 58, quickest) : 1 / 58;
      const top = engine.baseScale(), floor = Math.min(top, MIN_SCALE[engine.quality] ?? 0.46);
      const settle = (scale) => { if (scale !== null) engine.setScale(scale); since = 0; ema = 0; busy = 0; };
      if (trial) {
        const { scale, was } = trial; trial = null;
        if (ema > was * 0.96 && ema > target * 1.1) { hold = 20; return settle(scale); }
      }
      if (ema > target * 1.18 && engine.scale > floor + 0.005 && !hold && busy < ema * 0.75) {
        trial = { scale: engine.scale, was: ema };
        settle(Math.max(floor, engine.scale - 0.08));
      } else if (engine.scale < top - 0.01 && since > 9 && (ema < target * 1.04 || busy > ema * 0.75)) settle(Math.min(top, engine.scale + 0.05));
    },
  };
}
