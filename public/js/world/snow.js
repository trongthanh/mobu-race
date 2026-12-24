// Winter ground: a snowfield, a trodden racing oval, falling snow, and the marks
// that feet and skates leave behind. Used only by the winter edition.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, uniform, texture, uv, screenUV, vec2, vec3, vec4, float, mix, smoothstep, clamp, max, abs, mod, step, exp, sin, floor, fract,
  dot, length, normalize, positionGeometry, positionWorld, cameraPosition, cameraViewMatrix, normalWorldGeometry,
} from 'three/tsl';
import { pbr } from '../engine/textures.js';
import { dayUniforms } from '../engine/daylight.js';
import { SNOW } from '../engine/season.js';
import { ghostly, noise, courseCoords, lampLight } from '../engine/tsl.js';
import { LAKE_LEVEL } from './water.js';

// ---------------------------------------------------------------- marks
/** What feet and blades have pressed into the surface: a square of memory that
 *  follows the camera. The texture wraps, so moving it never moves a mark. */
export function createMarks(renderer, { size = 54, cells = 2048, strokes = 512 } = {}) {
  const target = new THREE.RenderTarget(cells, cells, { depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: false });
  target.texture.minFilter = target.texture.magFilter = THREE.LinearFilter;
  const centre = uniform(new THREE.Vector2()), was = uniform(new THREE.Vector2(1e6, 1e6));
  const blended = (src, dst) => { const m = new THREE.NodeMaterial(); m.transparent = true; m.depthTest = m.depthWrite = false; m.side = THREE.DoubleSide; m.blending = THREE.CustomBlending; m.blendSrc = m.blendSrcAlpha = src; m.blendDst = m.blendDstAlpha = dst; return m; };
  // Ground that has only now come into the window starts clean.
  const wipe = blended(THREE.ZeroFactor, THREE.SrcColorFactor);
  wipe.fragmentNode = Fn(() => {
    const p = mod(screenUV.mul(size).sub(centre).add(size / 2), size).sub(size / 2), old = p.add(centre).sub(was);
    return vec4(step(max(abs(old.x), abs(old.y)), size / 2));
  })();
  const wiper = new THREE.QuadMesh(wipe);
  const quad = new THREE.PlaneGeometry(2, 2), geo = new THREE.InstancedBufferGeometry(); geo.setIndex(quad.index); geo.setAttribute('position', quad.attributes.position);
  const A = new THREE.InstancedBufferAttribute(new Float32Array(strokes * 4), 4).setUsage(THREE.DynamicDrawUsage), B = new THREE.InstancedBufferAttribute(new Float32Array(strokes * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('ends', A); geo.setAttribute('pen', B); geo.instanceCount = 0;
  const ink = blended(THREE.OneFactor, THREE.OneFactor), ends = attribute('ends', 'vec4'), pen = attribute('pen', 'vec4');
  const along = ends.zw.sub(ends.xy), len = length(along), dir = along.div(len.max(1e-4)), side = vec2(dir.y.negate(), dir.x);
  const g = positionGeometry.xy, half = len.mul(0.5).add(pen.x.mul(1.5));
  const spot = fract(ends.xy.div(size)).mul(size).add(along.mul(0.5)).add(dir.mul(g.x).mul(half)).add(side.mul(g.y).mul(pen.x.mul(1.5))).div(size);
  ink.vertexNode = vec4(spot.x.mul(2).sub(1).add(pen.z.mul(2)), float(1).sub(spot.y.mul(2)).sub(pen.w.mul(2)), 0, 1);
  ink.fragmentNode = Fn(() => {
    const q = vec2(g.x.mul(half), g.y.mul(pen.x.mul(1.5))).toVarying(), l = len.toVarying(), w = pen.x.toVarying();
    const d = length(vec2(max(abs(q.x).sub(l.mul(0.5)), 0), q.y)).div(w);
    return vec4(smoothstep(1.4, 0.5, d).mul(pen.y.toVarying()));
  })();
  const drawing = new THREE.Mesh(geo, ink); drawing.frustumCulled = false;
  const page = new THREE.Scene(); page.add(drawing); const lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let n = 0;
  return {
    size,
    /** Press a line of the given half-width from one point to another. */
    stroke(x0, z0, x1, z1, width, strength) {
      if (Math.abs(x0 - centre.value.x) > size / 2 || Math.abs(z0 - centre.value.y) > size / 2) return;
      const u = ((x0 / size) % 1 + 1) % 1 * size, v = ((z0 / size) % 1 + 1) % 1 * size;
      for (const i of [0, u < 1 ? 1 : u > size - 1 ? -1 : null]) for (const j of [0, v < 1 ? 1 : v > size - 1 ? -1 : null]) {
        if (i === null || j === null || n >= strokes) continue;
        A.setXYZW(n, x0, z0, x1, z1); B.setXYZW(n, width, strength, i, j); n++;
      }
    },
    /** Commit the frame's strokes; `focus` is where the camera is looking. */
    flush(focus) {
      const before = renderer.getRenderTarget(), auto = renderer.autoClear, tone = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = false; renderer.setRenderTarget(target);
      if (was.value.x > 1e5 || Math.hypot(focus.x - centre.value.x, focus.y - centre.value.y) > 0.5) {
        if (was.value.x < 1e5) was.value.copy(centre.value);
        centre.value.copy(focus); wiper.render(renderer); was.value.copy(focus);
      }
      if (n) { geo.instanceCount = n; A.needsUpdate = B.needsUpdate = true; renderer.render(page, lens); n = 0; }
      renderer.setRenderTarget(before); renderer.autoClear = auto; renderer.toneMapping = tone;
    },
    forget() { was.value.set(1e6, 1e6); n = 0; },
    /** 0 untouched … 1 deeply marked. */
    sample: (p) => { const d = p.sub(centre); return texture(target.texture, p.div(size)).r.mul(smoothstep(size / 2 - 0.5, size / 2 - 4, max(abs(d.x), abs(d.y)))); },
  };
}

// ---------------------------------------------------------------- the snowfield
/** Lying snow at p: { col, bend (normal offset), glint }. */
export function snowfield(p, near) {
  const set = pbr('snow');
  const grain = texture(set.map, p.mul(0.37)).rgb, lum = dot(grain, vec3(0.3, 0.55, 0.15)).div(0.36);
  const nTex = texture(set.normalMap, p.mul(0.37)).xy.mul(2).sub(1).mul(near.mul(0.85).add(0.10));
  // The wind has combed it into low drifts, all lying the same way.
  const q = vec2(p.x.mul(0.86).add(p.y.mul(0.5)), p.y.mul(0.86).sub(p.x.mul(0.5))), comb = (o) => noise(q.add(o).mul(vec2(0.030, 0.105))).r.add(noise(q.add(o).mul(vec2(0.10, 0.31))).g.mul(0.28));
  const here = comb(vec2(0, 0)), slope = vec2(comb(vec2(0.35, 0)).sub(here), comb(vec2(0, 0.35)).sub(here)).mul(near.mul(0.9).add(1.0).negate());
  const bend = vec3(nTex.x.add(slope.x.mul(0.86).sub(slope.y.mul(0.5))), 0, nTex.y.add(slope.x.mul(0.5).add(slope.y.mul(0.86))));
  const hollow = smoothstep(0.35, 0.75, here);
  const col = vec3(...SNOW).mul(mix(1, lum, near.mul(0.30).add(0.08))).mul(mix(vec3(0.93, 0.965, 1.0), vec3(1.02, 1.01, 0.995), hollow));
  // Single crystals that catch the sun as you move past them.
  const eye = normalize(cameraPosition.sub(positionWorld)), shift = eye.xz.mul(0.35);
  const glint = noise(p.mul(3.7).add(shift)).a.mul(noise(p.mul(2.9).sub(shift)).b), spark = smoothstep(0.60, 0.72, glint).mul(near.mul(near)).mul(float(1).sub(dayUniforms.night));
  return { col, bend, glint: spark };
}
/** Light that has wandered about inside the snow comes out blue. */
const innerLight = (col) => col.mul(vec3(dayUniforms.haze)).mul(vec3(0.045, 0.070, 0.105)).mul(float(1).sub(dayUniforms.night.mul(0.75)));

function finish(m, { col, n, rough, glint, ao = float(1) }) {
  m.colorNode = vec4(col, 1);
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz);
  m.roughnessNode = rough; m.aoNode = ao;
  m.emissiveNode = innerLight(col).add(vec3(dayUniforms.sunColor).mul(glint).mul(1.5)).add(col.mul(lampLight(positionWorld, vec3(0, 1, 0))).mul(0.8));
  return m;
}

/** Meadow, racing oval, road and pond shore under snow: one material, as in summer. */
export function snowGroundMaterial(course, marks) {
  const dirt = pbr('dirt'), mud = pbr('mud'), m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const p = positionWorld.xz.toVar(), dist = length(positionWorld.sub(cameraPosition)).toVar(), near = smoothstep(60, 8, dist).toVar();
  const macro = noise(p.mul(0.011)).toVar(), meso = noise(p.mul(0.083)).toVar(), fine = noise(p.mul(0.61)).toVar();
  const c = courseCoords(p).toVar(), d = abs(c.x).toVar();
  const field = snowfield(p, near);
  // --- where the wind has thinned it, last year's grass shows through
  const thin = smoothstep(0.66, 0.84, macro.g.mul(0.55).add(meso.r.mul(0.45))).mul(smoothstep(0.42, 0.70, fine.r.mul(0.7).add(fine.g.mul(0.3))));
  const meadow = mix(field.col, vec3(0.30, 0.245, 0.135).mul(fine.b.add(0.5)), thin.mul(0.62));

  // --- the oval: snow packed hard by racing, worn through to the dirt in the ruts
  const along = vec2(c.y.mul(0.028), c.x.mul(0.55));
  const ruts = noise(along).r.mul(0.6).add(noise(along.mul(vec2(2, 2.7)).add(0.37)).g.mul(0.4)).toVar();
  const soil = mix(texture(dirt.map, p.mul(0.36)).rgb, texture(mud.map, p.mul(0.44)).rgb, 0.4).mul(vec3(0.62, 0.55, 0.50));
  const churn = noise(vec2(c.y.mul(0.11), c.x.mul(0.21))).toVar();
  const worn = smoothstep(0.54, 0.74, ruts.mul(0.62).add(churn.r.mul(0.22)).add(fine.g.mul(0.24))).mul(smoothstep(4.7, 3.4, d)).toVar();
  const stained = smoothstep(0.30, 0.78, ruts.mul(0.7).add(meso.b.mul(0.3))).mul(smoothstep(5.0, 3.6, d));
  const packed = field.col.mul(mix(vec3(0.90, 0.92, 0.95), vec3(0.66, 0.61, 0.56), stained.mul(0.72)));
  const glaze = smoothstep(0.60, 0.80, macro.b.mul(0.5).add(meso.a.mul(0.5))).mul(smoothstep(4.6, 3.8, d)).mul(float(1).sub(worn)).toVar(); // polished patches
  const trod = marks.sample(p).mul(smoothstep(26, 14, dist)).toVar();
  const lane = mix(mix(packed, vec3(0.52, 0.63, 0.72), glaze.mul(0.55)), soil, worn.mul(0.86)).mul(float(1).sub(trod.mul(0.30))).toVar();
  // dye, as on a ski piste: blue edges and a chequered line
  const onLine = smoothstep(0.42, 0.40, abs(p.x)).mul(step(0, p.y)).mul(smoothstep(4.82, 4.80, d));
  const check = mod(floor(p.x.div(0.4)).add(floor(c.x.div(0.4))), 2), scuff = smoothstep(0.20, 0.50, fine.r.mul(0.6).add(meso.r.mul(0.4)));
  const edge = smoothstep(0.10, 0.05, abs(d.sub(4.58))).mul(smoothstep(0.30, 0.55, fine.g.mul(0.5).add(meso.g.mul(0.5)))).mul(0.80);
  const dyed = mix(mix(lane, mix(vec3(0.045, 0.06, 0.09), vec3(0.86, 0.89, 0.93), check), onLine.mul(scuff.mul(0.45).add(0.5))), vec3(0.035, 0.19, 0.52), edge.mul(float(1).sub(onLine)));
  const ragged = fine.b.sub(0.5).add(meso.a.sub(0.5));
  const onTrack = smoothstep(5.25, 4.75, d.add(ragged.mul(0.45))).toVar();

  // --- the road north: two wheel tracks
  const wander = sin(p.y.negate().sub(course.roadZ).mul(0.05)).mul(5).add(sin(p.y.negate().sub(course.roadZ).mul(0.016).add(2)).mul(8));
  const off = abs(p.x.sub(wander)), wheel = smoothstep(0.42, 0.18, abs(off.sub(0.72)).add(ragged.mul(0.25))).mul(step(p.y, course.roadZ.negate().add(1.5))).toVar();
  const col = mix(mix(meadow, mix(field.col.mul(0.80), soil, smoothstep(0.4, 0.7, fine.r).mul(0.75)), wheel), dyed, onTrack);
  const grit = texture(dirt.normalMap, p.mul(0.36)).xy.mul(2).sub(1).mul(near);
  const bend = mix(field.bend, vec3(grit.x, 0, grit.y).mul(0.55).add(field.bend.mul(0.6)), max(onTrack.mul(0.8), wheel)).mul(float(1).sub(glaze.mul(onTrack).mul(0.75)));
  // the pressed prints have edges
  const e = 0.035, dent = vec2(marks.sample(p.add(vec2(e, 0))).sub(marks.sample(p.sub(vec2(e, 0)))), marks.sample(p.add(vec2(0, e))).sub(marks.sample(p.sub(vec2(0, e))))).mul(smoothstep(20, 9, dist)).mul(0.55);
  return finish(m, {
    col, n: normalize(normalWorldGeometry.add(bend).add(vec3(dent.x, 0, dent.y))),
    rough: mix(mix(0.90, 0.30, glaze.mul(onTrack)), 0.95, max(worn.mul(onTrack), thin)),
    glint: field.glint.mul(float(1).sub(onTrack.mul(0.8))).mul(float(1).sub(thin)),
  });
}

/** The lake's basin in winter: snow down to an icy foot, with dark stones at the rim. */
export function snowBedMaterial() {
  const rock = pbr('rock'), m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const p = positionWorld.xz.toVar(), near = smoothstep(60, 8, length(positionWorld.sub(cameraPosition))).toVar(), meso = noise(p.mul(0.083)), fine = noise(p.mul(0.61));
  const field = snowfield(p, near), up = positionWorld.y.sub(LAKE_LEVEL).add(fine.b.sub(0.5).mul(0.07)).add(meso.a.sub(0.5).mul(0.07));
  const foot = smoothstep(0.075, 0.0, up), stones = texture(rock.map, p.mul(0.52)).rgb.mul(vec3(0.60, 0.64, 0.68));
  const bare = foot.mul(smoothstep(0.45, 0.65, meso.b.mul(0.5).add(fine.r.mul(0.5))));
  const col = mix(mix(field.col, vec3(0.50, 0.62, 0.72), foot.mul(0.6)), stones, bare);
  return finish(m, { col, n: normalize(normalWorldGeometry.add(field.bend)), rough: mix(0.9, 0.35, foot), glint: field.glint.mul(float(1).sub(foot)) });
}

// ---------------------------------------------------------------- falling snow
/** A light shower that wraps round the viewer. One draw, no per-frame work. */
export function createSnowfall({ count = 8200, box = [32, 14, 32] } = {}) {
  const quad = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry(); geo.setIndex(quad.index);
  for (const k of ['position', 'uv', 'normal']) geo.setAttribute(k, quad.attributes[k]);
  let s = 4321; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647), seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) seeds.set([rnd() * box[0], rnd() * box[1], rnd() * box[2], rnd()], i * 4);
  geo.setAttribute('flake', new THREE.InstancedBufferAttribute(seeds, 4)); geo.instanceCount = count;
  const centre = uniform(new THREE.Vector3()), now = uniform(0), size = vec3(...box), F = attribute('flake', 'vec4');
  const m = ghostly(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, fog: false }));
  const fall = F.w.mul(0.45).add(0.62), wob = now.mul(F.w.mul(1.3).add(0.8)).add(F.w.mul(40));
  const drift = vec3(now.mul(0.55).add(sin(wob).mul(0.22)), now.mul(fall).negate(), now.mul(0.22).add(sin(wob.mul(0.83).add(1.7)).mul(0.22)));
  const at = mod(F.xyz.add(drift).sub(centre), size).sub(size.mul(0.5)).add(centre);
  m.positionNode = at;
  const away = length(at.sub(cameraPosition)), rim = length(at.sub(centre).div(size.mul(0.5)));
  // Never thinner than a pixel or so: a speck that small would only flicker.
  m.scaleNode = max(F.w.mul(F.w).mul(0.040).add(0.024), away.mul(0.0027));
  const lit = vec3(dayUniforms.sunColor).mul(float(1).sub(dayUniforms.night)).mul(0.85).add(vec3(dayUniforms.haze).mul(1.15)).add(dayUniforms.night.mul(0.10));
  m.colorNode = vec3(0.95, 0.97, 1).mul(lit.add(lampLight(positionWorld, vec3(0, 1, 0)).mul(0.9)));
  const soft = smoothstep(0.5, 0.12, length(uv().sub(0.5)));
  m.opacityNode = soft.mul(smoothstep(1.0, 0.75, rim).toVarying()).mul(smoothstep(0.7, 2.2, away).toVarying()).mul(0.85);
  const mesh = new THREE.Mesh(geo, m); mesh.name = 'snowfall'; mesh.frustumCulled = false; mesh.renderOrder = 6;
  const look = new THREE.Vector3();
  return {
    mesh, setDensity(k) { geo.instanceCount = Math.round(count * k); },
    update(t, camera) { now.value = t % 3600; if (camera) { camera.getWorldDirection(look); centre.value.copy(camera.position).addScaledVector(look, box[0] * 0.42); } },
  };
}

// ---------------------------------------------------------------- trails
/** Per-racer emitter, with the same surface as createSurfaceTrail(): powder from
 *  the feet or shavings from a sled's runners, prints and cuts, and breath on the air. */
export function winterTrail({ marks, powder, seed = 0, racer = null, level = 0.05 }) {
  let last = -Infinity, prev = null, n = seed % 97, breath = 0; const held = [];
  const rnd = () => { n++; const v = Math.sin(n * 12.9898 + seed % 1000) * 43758.5453; return v - Math.floor(v); };
  return {
    update(t, position, heading, speed) {
      if (prev !== null && (t < prev || t - prev > 0.5)) { last = t; breath = t; held.length = 0; }
      const first = prev === null; prev = t; if (first) breath = t + rnd() * 1.5;
      const s = Math.sin(heading), c = Math.cos(heading), skates = racer?.blades?.();
      if (t > breath) { // a cloud at the lips, quicker and thinner the harder he works
        const mouth = racer?.mouth ?? { y: 1.10, z: 0.52 }; breath = t + (speed > 1 ? 0.42 + rnd() * 0.25 : 1.9 + rnd() * 1.2);
        for (let k = 0; k < 2; k++) powder.emit(t, position.x + s * mouth.z, position.z + c * mouth.z, s * (speed * 0.45 + 0.28 + k * 0.1), 0.12 + rnd() * 0.08, c * (speed * 0.45 + 0.28 + k * 0.1), 0.26 + rnd() * 0.10, position.y + mouth.y);
      }
      if (skates) {
        for (const [i, b] of skates.entries()) {
          const x = position.x + c * b.x + s * b.z, z = position.z - s * b.x + c * b.z, was = held[i];
          if (b.scuff) { // a boot digging in
            if (b.down && rnd() < 0.10 + b.press * 0.35) powder.emit(t, x, z, -s * (0.6 + rnd() * speed * 0.18) + c * (rnd() - 0.5) * 0.5, 0.2 + rnd() * 0.5, -c * (0.6 + rnd() * speed * 0.18) - s * (rnd() - 0.5) * 0.5, 0.18 + rnd() * 0.24, level + 0.05);
            continue;
          }
          if (!b.down) { held[i] = null; continue; }
          if (was && Math.hypot(x - was[0], z - was[1]) < 1.5) { if (Math.hypot(x - was[0], z - was[1]) < 0.015) continue; marks.stroke(was[0], was[1], x, z, 0.019 + b.press * 0.012, 0.42 + b.press * 0.4); }
          held[i] = [x, z];
          if (speed > 1 && rnd() < 0.05 + b.press * 0.3) powder.emit(t, x - s * 0.15, z - c * 0.15, -s * speed * 0.08 + c * b.side * b.press * (0.7 + rnd()), 0.15 + rnd() * 0.45, -c * speed * 0.08 - s * b.side * b.press * (0.7 + rnd()), 0.16 + rnd() * 0.22, level + 0.05);
        }
        return;
      }
      if (speed <= 0.4) return;
      const gap = 0.17 / Math.min(1.9, 0.6 + speed * 0.12); if (t - last < gap) return; last = t;
      const side = n++ % 2 ? 1 : -1, j = rnd() - 0.5, back = 0.15 + speed * 0.055, fx = position.x + c * side * 0.22, fz = position.z - s * side * 0.22;
      marks.stroke(fx - s * 0.05, fz - c * 0.05, fx + s * 0.07, fz + c * 0.07, 0.085, 0.55);
      powder.emit(t, fx - s * 0.15, fz - c * 0.15, -s * back + c * j * 0.4, 0.16 + Math.abs(j) * 0.4, -c * back - s * j * 0.4, 0.45 + Math.min(0.75, speed * 0.07));
    },
    dispose() {},
  };
}
