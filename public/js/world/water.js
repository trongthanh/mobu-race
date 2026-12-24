// The lake: waves shared with the boats' buoyancy, a ripple simulation that
// carries every wake, and a surface that refracts what lies beneath and
// ray-marches reflections of what stands above.
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, Break, attribute, uniform, texture, uv, screenUV, vec2, vec3, vec4, float, int, mix, smoothstep, clamp, max, min, abs, mod, fract, exp, sin, cos, step,
  dot, length, normalize, reflect, positionLocal, positionGeometry, positionWorld, positionView, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, cameraProjectionMatrixInverse,
  viewportSharedTexture, viewportDepthTexture, getViewPosition, getScreenPosition, interleavedGradientNoise, screenCoordinate, pmremTexture,
} from 'three/tsl';
import { WAVES } from '../surface.js';
import { dayUniforms } from '../engine/daylight.js';
import { displaced, ghostly, noise } from '../engine/tsl.js';

/** Mean height of the photoreal lake: just below the turf that surrounds it. */
export const LAKE_LEVEL = -0.12;
/** The race clock, so boats, lilies and waves agree on every screen. */
export const waterClock = uniform(0);

/** (height above LAKE_LEVEL, d/dx, d/dz) of the travelling waves. */
export const waveAt = Fn(([p]) => {
  const sum = vec3(0).toVar();
  for (const [kx, kz, speed, amp] of WAVES) {
    const a = p.x.mul(kx).add(p.y.mul(kz)).sub(waterClock.mul(speed)), slope = cos(a).mul(amp);
    sum.addAssign(vec3(sin(a).mul(amp), slope.mul(kx), slope.mul(kz)));
  }
  return sum;
});

// ---------------------------------------------------------------- ripples
/** A square of water that follows the camera, integrated on the GPU. The texture
 *  wraps, so moving the window never moves the ripples already in it.
 *  Channels: height, previous height, foam. */
export function createRipples(renderer, { size = 54, cells = 768, sources = 256 } = {}) {
  const make = () => {
    const t = new THREE.RenderTarget(cells, cells, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: false });
    t.texture.minFilter = t.texture.magFilter = THREE.LinearFilter; return t;
  };
  let front = make(), back = make();
  const centre = uniform(new THREE.Vector2()), was = uniform(new THREE.Vector2()), px = 1 / cells;
  const state = texture(front.texture), view = texture(front.texture);

  const integrate = new THREE.NodeMaterial(); integrate.depthTest = integrate.depthWrite = false;
  integrate.fragmentNode = Fn(() => {
    const c = screenUV, at = (x, y) => state.sample(c.add(vec2(x * px, y * px)));
    const here = at(0, 0).toVar(), n = at(0, 1).toVar(), s = at(0, -1).toVar(), e = at(1, 0).toVar(), w = at(-1, 0).toVar();
    const diag = at(1, 1).add(at(-1, 1)).add(at(1, -1)).add(at(-1, -1));
    const ring = n.add(s).add(e).add(w);
    const lap = ring.r.mul(4).add(diag.r).sub(here.r.mul(20)).div(6);
    const next = here.r.mul(2).sub(here.g).add(lap.mul(0.34)).mul(0.991);
    const foam = mix(here.b, ring.b.mul(0.25), 0.16).mul(0.9885);
    // Which patch of lake does this texel stand for now, and did it a step ago?
    const p = mod(c.mul(size).sub(centre).add(size / 2), size).sub(size / 2);
    const edge = max(abs(p.x), abs(p.y)), old = p.add(centre).sub(was), kept = step(max(abs(old.x), abs(old.y)), size / 2);
    const calm = smoothstep(size / 2, size / 2 - 4, edge).mul(0.12).add(0.88).mul(kept);
    return vec4(clamp(next, -0.25, 0.25).mul(calm), clamp(here.r, -0.25, 0.25).mul(calm), foam.mul(calm), 1);
  })();
  const pass = new THREE.QuadMesh(integrate);

  // Hulls press the water down where they arrive and let it rise where they
  // left; that difference, step after step, is what builds a wake.
  const quad = new THREE.PlaneGeometry(2, 2), geo = new THREE.InstancedBufferGeometry(); geo.setIndex(quad.index); geo.setAttribute('position', quad.attributes.position);
  const A = new THREE.InstancedBufferAttribute(new Float32Array(sources * 4), 4).setUsage(THREE.DynamicDrawUsage), D = new THREE.InstancedBufferAttribute(new Float32Array(sources * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('travel', A); geo.setAttribute('press', D); geo.instanceCount = 0;
  const m = new THREE.NodeMaterial(); m.transparent = true; m.depthTest = m.depthWrite = false; m.side = THREE.DoubleSide;
  m.blending = THREE.CustomBlending; m.blendSrc = m.blendDst = m.blendSrcAlpha = m.blendDstAlpha = THREE.OneFactor;
  const move = attribute('travel', 'vec4'), push = attribute('press', 'vec4'), reach = 1.7, off = positionGeometry.xy.mul(reach);
  const spot = fract(move.xy.div(size)).mul(size).add(off).div(size); // sources near the seam are sent twice
  m.vertexNode = vec4(spot.x.mul(2).sub(1).add(push.w.mod(3).sub(1).mul(2)), float(1).sub(spot.y.mul(2)).sub(push.w.div(3).floor().sub(1).mul(2)), 0, 1);
  m.fragmentNode = Fn(() => {
    const q = off.toVarying(), s = sin(push.x), c = cos(push.x);
    const local = (d) => vec2(d.x.mul(c).sub(d.y.mul(s)), d.x.mul(s).add(d.y.mul(c))); // x abeam, y ahead
    const hull = (d) => { const l = local(d); return exp(dot(l.div(vec2(0.34, 0.66)), l.div(vec2(0.34, 0.66))).negate()); };
    const lift = hull(q.sub(move.zw.sub(move.xy))).sub(hull(q)).mul(push.y);
    const l = local(q), wash = exp(l.x.div(0.24).pow(2).add(l.y.add(1.02).div(0.24).pow(2)).negate()), bow = exp(abs(length(l.div(vec2(0.52, 0.98))).sub(1)).mul(-14)).mul(smoothstep(-0.2, 0.7, l.y));
    return vec4(lift, 0, wash.add(bow.mul(0.35)).mul(push.z), 0);
  })();
  const splash = new THREE.Mesh(geo, m); splash.frustumCulled = false;
  const stamp = new THREE.Scene(); stamp.add(splash); const lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const hulls = new Set(), STEP = 1 / 60; let debt = 0, n = 0, clean = true;
  const send = (x, z, ox, oz, heading, press, foam) => {
    const u = ((x / size) % 1 + 1) % 1 * size, v = ((z / size) % 1 + 1) % 1 * size;
    for (const i of [0, u < reach ? 1 : u > size - reach ? -1 : null]) for (const j of [0, v < reach ? 1 : v > size - reach ? -1 : null]) {
      if (i === null || j === null || n >= sources) continue;
      A.setXYZW(n, x, z, ox, oz); D.setXYZW(n, heading, press, foam, (i + 1) + 3 * (j + 1)); n++;
    }
  };
  return {
    /** Ripple (height, foam) and slope at a world position; fades at the window's edge. */
    sample: Fn(([p]) => {
      const c = p.div(size), d = p.sub(centre), inside = smoothstep(size / 2 - 0.5, size / 2 - 5, max(abs(d.x), abs(d.y)));
      const e = px * 1.25, here = view.sample(c).toVar();
      const slope = vec2(view.sample(c.add(vec2(e, 0))).r.sub(view.sample(c.sub(vec2(e, 0))).r), view.sample(c.add(vec2(0, e))).r.sub(view.sample(c.sub(vec2(0, e))).r)).div(2 * e * size);
      return vec4(slope, here.r, here.b).mul(inside);
    }),
    hull(seed) {
      const h = { x: 0, z: 0, ox: 0, oz: 0, heading: 0, speed: 0, live: false, phase: seed % 97 };
      hulls.add(h);
      return { set(x, z, heading, speed) { if (!h.live || Math.hypot(x - h.x, z - h.z) > 1.5) { h.ox = x; h.oz = z; h.live = true; } Object.assign(h, { x, z, heading, speed }); }, dispose: () => hulls.delete(h) };
    },
    step(dt, t, focus) {
      debt = Math.min(debt + dt, STEP * 2); if (debt < STEP) return;
      const steps = Math.floor(debt / STEP); debt -= steps * STEP;
      const target = renderer.getRenderTarget(), auto = renderer.autoClear, tone = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping;
      for (let k = 0; k < steps; k++) {
        was.value.copy(centre.value); centre.value.copy(focus); if (clean) { was.value.set(1e6, 1e6); clean = false; }
        n = 0;
        for (const h of hulls) if (h.live && Math.abs(h.x - focus.x) < size / 2 && Math.abs(h.z - focus.y) < size / 2) {
          const f = (k + 1) / steps, x = h.ox + (h.x - h.ox) * f, z = h.oz + (h.z - h.oz) * f, x0 = h.ox + (h.x - h.ox) * k / steps, z0 = h.oz + (h.z - h.oz) * k / steps;
          // A moored boat still breathes: its bobbing sends out faint rings.
          const idle = h.speed < 0.3 ? 0.03 * Math.sin(t * 2.6 + h.phase) : 0;
          send(x, z, x0 - idle * Math.sin(h.heading), z0 - idle * Math.cos(h.heading), h.heading, 0.17, Math.min(0.16, h.speed * 0.030));
        }
        geo.instanceCount = n; A.needsUpdate = D.needsUpdate = true;
        state.value = front.texture; renderer.autoClear = false;
        renderer.setRenderTarget(back); pass.render(renderer);
        if (n) renderer.render(stamp, lens);
        [front, back] = [back, front];
      }
      for (const h of hulls) { h.ox = h.x; h.oz = h.z; }
      view.value = front.texture;
      renderer.setRenderTarget(target); renderer.autoClear = auto; renderer.toneMapping = tone;
    },
  };
}

/** What a ray leaving the surface along R (world space) meets on screen: colour, and
 *  how far to trust it. Marches the depth buffer. */
export function marchReflection(R, marches) {
  const sceneAt = (c) => getViewPosition(c, viewportDepthTexture(c).r, cameraProjectionMatrixInverse);
  return Fn(() => {
    const o = positionView.toVar(), r = cameraViewMatrix.mul(vec4(R, 0)).xyz.toVar();
    const jitter = interleavedGradientNoise(screenCoordinate.xy.add(waterClock.mul(60).floor().mod(32).mul(5.588)));
    const growth = float(3.0).pow(float(4).div(float(marches))), t = float(0.10).toVar(), reach = float(0.22).mul(jitter.mul(0.8).add(0.6)).toVar();
    const hit = float(0).toVar(), lo = float(0).toVar(), hi = float(0).toVar();
    Loop({ start: int(0), end: marches, type: 'int', condition: '<' }, () => {
      lo.assign(t); t.addAssign(reach); reach.mulAssign(growth);
      const q = o.add(r.mul(t)).toVar();
      If(q.z.greaterThan(-0.3), () => { Break(); });
      const c2 = getScreenPosition(q, cameraProjectionMatrix).toVar();
      If(c2.x.lessThan(0).or(c2.x.greaterThan(1)).or(c2.y.lessThan(0)).or(c2.y.greaterThan(1)), () => { Break(); });
      const gap = sceneAt(c2).z.sub(q.z).toVar();
      If(gap.greaterThan(0).and(gap.lessThan(t.sub(lo).mul(1.4).add(0.25))), () => { hit.assign(1); hi.assign(t); Break(); });
    });
    const colour = vec4(0).toVar();
    If(hit.greaterThan(0.5), () => {
      Loop({ start: int(0), end: int(5), type: 'int', condition: '<', name: 'k' }, () => {
        const mid = lo.add(hi).mul(0.5).toVar(), q = o.add(r.mul(mid)).toVar();
        If(sceneAt(getScreenPosition(q, cameraProjectionMatrix)).z.greaterThan(q.z), () => { hi.assign(mid); }).Else(() => { lo.assign(mid); });
      });
      const c2 = getScreenPosition(o.add(r.mul(hi)), cameraProjectionMatrix).toVar(), rim = min(min(c2.x, c2.x.oneMinus()), min(c2.y, c2.y.oneMinus()));
      colour.assign(vec4(viewportSharedTexture(c2).rgb.min(12), smoothstep(0, 0.07, rim)));
    });
    return colour;
  })();
}
/** The sky as a mirror sees it. Give it the scene's environment with set(). */
export function skyProbe(R, level) {
  const sky = pmremTexture(new THREE.Texture(), vec3(0, 1, 0), float(0.05)); // replaced by set()
  const blank = sky.value; blank.isRenderTargetTexture = true; blank.isPMREMTexture = true; blank.image = { width: 768, height: 1024 };
  sky.uvNode = R; sky.levelNode = level;
  return { node: sky, set(t) { if (t) sky.value = t; } };
}

// ---------------------------------------------------------------- surface
export function createWater({ ripples }) {
  const span = uniform(new THREE.Vector2(1, 1)), marches = uniform(18, 'int');
  // A unit disc, denser near the rim, stretched to whatever lake is live.
  const rings = 56, segs = 176, pos = [], idx = [];
  for (let i = 0; i <= rings; i++) for (let j = 0; j <= segs; j++) { const r = i / rings, a = j / segs * Math.PI * 2; pos.push(Math.sin(a) * r, 0, Math.cos(a) * r); }
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) { const p = i * (segs + 1) + j, q = p + segs + 1; idx.push(p, q, p + 1, p + 1, q, q + 1); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); geo.setIndex(idx);

  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, metalness: 0 });
  m.depthWrite = true;
  m.positionNode = displaced(positionLocal.add(vec3(0, waveAt(positionLocal.xz.mul(span)).x, 0)));

  const p = positionWorld.xz, eye = cameraPosition.sub(positionWorld), dist = length(eye), V = eye.div(dist);
  // --- normal: long waves, wind ripples that thin out with distance, wakes
  const ripple = ripples.sample(p).toVar('ripple');
  const wind = vec2(waterClock.mul(0.016), waterClock.mul(0.011));
  const a = noise(p.mul(0.105).add(wind)), b = noise(p.mul(0.26).sub(wind.mul(1.35))), c = noise(p.mul(0.71).add(wind.yx.mul(2.6)));
  const gusts = smoothstep(0.32, 0.72, noise(p.mul(0.013).add(wind.mul(0.35))).r); // cat's-paws: breeze here, glass there
  const detail = vec2(a.r.add(b.g).sub(1), a.b.add(b.a).sub(1)).mul(0.085).add(vec2(c.r, c.g).sub(0.5).mul(0.075).mul(smoothstep(34, 8, dist))).mul(gusts.mul(0.75).add(0.35));
  const slope = waveAt(p).yz.add(detail).add(ripple.xy.mul(1.15).clamp(-0.55, 0.55)).toVar('slope');
  const N = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar('waterNormal');
  const far = smoothstep(10, 90, dist);
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(N, 0)).xyz);
  m.roughnessNode = mix(0.11, 0.26, far);

  const depthAt = (c2) => viewportDepthTexture(c2).r;
  const sceneAt = (c2) => getViewPosition(c2, depthAt(c2), cameraProjectionMatrixInverse);

  // --- below: bend the view, then let the water swallow light by the metre
  const below = Fn(() => {
    const tilt = cameraViewMatrix.mul(vec4(N.x, 0, N.z, 0)).xy;
    const bent = screenUV.add(vec2(tilt.x, tilt.y.negate()).mul(float(0.55).div(dist.max(2.5)))).clamp(0.002, 0.998).toVar();
    const straight = length(sceneAt(screenUV).sub(positionView));
    const behind = positionView.z.sub(sceneAt(bent).z).toVar();
    const where = mix(screenUV, bent, step(0.02, behind)).toVar(); // never bend something above water into it
    const thick = mix(straight, length(sceneAt(where).sub(positionView)), step(0.02, behind));
    return vec4(viewportSharedTexture(where).rgb, thick);
  })().toVar('below');
  const thick = below.w, light = float(1).sub(dayUniforms.night);
  const through = exp(vec3(1.15, 0.62, 0.86).mul(thick).negate());

  // --- above: march the reflected ray through the depth buffer
  const R = Fn(() => { const r = reflect(V.negate(), normalize(mix(N, vec3(0, 1, 0), far.mul(0.55)))); return normalize(vec3(r.x, abs(r.y).max(0.015), r.z)); })().toVar('reflected');
  const march = marchReflection(R, marches).toVar('marched');
  const probe = skyProbe(R, mix(0.06, 0.22, far)), sky = probe.node;
  // Off screen, a low ray would still meet the wooded rim of the valley.
  const woods = smoothstep(0.15, 0.03, R.y.add(noise(vec2(R.x, R.z).mul(0.9)).g.sub(0.5).mul(0.11)));
  const heavens = mix(sky.min(3.2), vec3(0.055, 0.085, 0.040).mul(light.mul(0.95).add(0.05)).add(vec3(dayUniforms.haze).mul(0.10)), woods.mul(0.8));
  const mirrored = mix(heavens, march.rgb, march.a);

  const fresnel = float(0.02).add(float(0.98).mul(float(1).sub(max(dot(V, N), 0)).pow(5))).mul(mix(1, 0.72, far)).toVar('fresnel');
  // --- foam: churned lace that breaks up as it ages, and a thin line ashore
  const lace = smoothstep(0.25, 0.75, noise(p.mul(1.15).add(slope.mul(0.10))).r.mul(0.5).add(noise(p.mul(3.1).add(slope.mul(0.2))).g.mul(0.5)));
  const lap = smoothstep(0.085, 0.0, thick.add(lace.sub(0.5).mul(0.10))).mul(0.30);
  const foam = clamp(smoothstep(lace.mul(0.95).add(0.12), lace.mul(0.95).add(0.50), ripple.w).mul(0.62).add(lap), 0, 0.9).toVar('foam');
  const milk = clamp(ripple.w.mul(0.35), 0, 0.4); // bubbles just under the surface

  // Lit part: silt and foam catch the sun and its shadows.
  const silt = mix(vec3(0.017, 0.046, 0.036), vec3(0.15, 0.24, 0.215), milk);
  const murk = float(1).sub(exp(thick.mul(-0.75)));
  m.colorNode = vec4(mix(silt.mul(murk.max(milk)), vec3(0.80, 0.84, 0.82), foam), 1);
  const ambient = vec3(dayUniforms.haze).mul(0.55);
  m.emissiveNode = mix(below.rgb.mul(through).add(silt.mul(murk).mul(ambient)), mirrored, fresnel).mul(float(1).sub(foam)).add(vec3(0.80, 0.84, 0.82).mul(foam).mul(ambient).mul(0.6));
  m.envNode = vec3(0); // the sky is already in `mirrored`

  const mesh = new THREE.Mesh(geo, m);
  mesh.name = 'lake'; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.position.y = LAKE_LEVEL; mesh.renderOrder = -1;
  return {
    mesh,
    place(rx, rz) { span.value.set(rx, rz); mesh.scale.set(rx, 1, rz); },
    setEnvironment: probe.set,
    setDetail(q) { marches.value = { cinematic: 24, balanced: 17, speed: 11 }[q] ?? 17; },
  };
}

// ---------------------------------------------------------------- spray
/** Droplets thrown by the paddle wheels. One draw; they fly on the GPU. */
export function createSpray(size = 900) {
  const quad = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry(); geo.setIndex(quad.index);
  for (const k of ['position', 'uv', 'normal']) geo.setAttribute(k, quad.attributes[k]);
  const born = new THREE.InstancedBufferAttribute(new Float32Array(size * 4).fill(-99), 4).setUsage(THREE.DynamicDrawUsage), kick = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('born', born); geo.setAttribute('kick', kick); geo.instanceCount = size;
  const m = ghostly(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false })), B = attribute('born', 'vec4'), K = attribute('kick', 'vec4');
  const age = waterClock.sub(B.w), alive = step(0, age).mul(step(age, 0.75));
  const y = B.y.add(K.y.mul(age)).sub(age.mul(age).mul(4.9));
  m.positionNode = vec3(B.x.add(K.x.mul(age)), y, B.z.add(K.z.mul(age)));
  m.scaleNode = K.w.mul(age.mul(1.3).add(0.6)).mul(alive).mul(step(LAKE_LEVEL - 0.05, y));
  const lit = vec3(dayUniforms.sunColor).mul(float(1).sub(dayUniforms.night)).mul(0.75).add(vec3(dayUniforms.haze).mul(0.6));
  m.colorNode = vec3(0.90, 0.96, 1.0).mul(lit);
  m.opacityNode = smoothstep(0.5, 0.18, length(uv().sub(0.5))).mul(smoothstep(0.75, 0.25, age)).mul(0.55);
  const mesh = new THREE.Mesh(geo, m); mesh.name = 'spray'; mesh.frustumCulled = false; mesh.renderOrder = 5;
  let cursor = 0;
  return { mesh, emit(t, x, y0, z, vx, vy, vz, s) { const i = cursor++ % size; born.setXYZW(i, x, y0, z, t); kick.setXYZW(i, vx, vy, vz, s); born.needsUpdate = kick.needsUpdate = true; } };
}

/** Per-boat emitter with the same surface as createSurfaceTrail(). */
export function wake(ripples, spray, seed) {
  const hull = ripples.hull(seed); let last = -Infinity, prev = null, n = seed % 89;
  const rnd = () => { n++; const v = Math.sin(n * 12.9898 + seed % 1000) * 43758.5453; return v - Math.floor(v); };
  return {
    update(t, position, heading, speed) {
      hull.set(position.x, position.z, heading, speed);
      if (prev !== null && (t < prev || t - prev > 0.5)) last = t; prev = t;
      if (speed < 0.8 || t - last < 0.028) return; last = t;
      const s = Math.sin(heading), c = Math.cos(heading), power = Math.min(1, speed / 7), abeam = (rnd() - 0.5) * 0.36;
      spray.emit(t, position.x - s * 1.10 + c * abeam, LAKE_LEVEL + 0.10 + rnd() * 0.1, position.z - c * 1.10 - s * abeam,
        s * speed * 0.35 - s * rnd() * 1.4 + c * (rnd() - 0.5) * 1.1, 0.7 + rnd() * 1.6 * power, c * speed * 0.35 - c * rnd() * 1.4 - s * (rnd() - 0.5) * 1.1, 0.022 + rnd() * 0.045);
      if (rnd() < power * 0.45) { // and the bow wave, now and then
        const side = rnd() < 0.5 ? -1 : 1;
        spray.emit(t, position.x + s * 0.75 + c * side * 0.36, LAKE_LEVEL + 0.05, position.z + c * 0.75 - s * side * 0.36, s * speed * 0.7 + c * side * (0.5 + rnd()), 0.5 + rnd() * 0.7, c * speed * 0.7 - s * side * (0.5 + rnd()), 0.018 + rnd() * 0.03);
      }
    },
    dispose: () => hull.dispose(),
  };
}
