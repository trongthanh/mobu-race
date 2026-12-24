// The land: a rutted dirt oval pressed into a meadow, one material for all of it.
// Every blend is computed from world position, so the course, its crumbling
// verges, the start line and the pond shore meet without a visible seam.
import * as THREE from 'three/webgpu';
import {
  Fn, positionWorld, vec2, vec3, vec4, float, texture, mix, smoothstep, abs, length, atan, fract, floor,
  max, normalize, dot, cameraPosition, cameraViewMatrix, normalWorldGeometry, uniform, sin, time,
  attribute, uv, clamp, mod, cos, positionGeometry, step,
} from 'three/tsl';
import { pbr } from '../engine/textures.js';
import { dayUniforms } from '../engine/daylight.js';
import { season, SNOW } from '../engine/season.js';
import { LAKE_LEVEL, waterClock } from './water.js';
import { ghostly, noise, displaced, courseCoords, lampLight } from '../engine/tsl.js';

const TAU = Math.PI * 2;

/** Everything the shaders need to know about a course. Uniforms, not constants:
 *  a new track length then changes numbers instead of recompiling the land. */
export function courseUniforms() {
  const u = { pond: uniform(new THREE.Vector4(0, 0, 1, 1)), roadZ: uniform(0), flat: uniform(new THREE.Vector2(1, 1)), rise: uniform(0),
    lake: uniform(0), island: uniform(new THREE.Vector4(0, 0, 1, 1)) };
  return {
    ...u,
    set(L) {
      u.pond.value.set(L.pond.x, L.pond.z, L.pond.rx, L.pond.rz);
      u.roadZ.value = L.road.z0; u.flat.value.set(L.flatA, L.flatB); u.rise.value = L.RISE;
      u.lake.value = L.lake ? 1 : 0; if (L.lake) u.island.value.set(L.island.x, L.island.z, L.island.rx, L.island.rz);
    },
  };
}

/** Photographed turf re-graded to living green, broken by dry patches. */
function turfColour(grass, p, near, macro, meso) {
  const g1 = texture(grass.map, p.mul(0.42)).rgb, g2 = texture(grass.map, p.yx.mul(0.131)).rgb;
  const turf = mix(g2, g1, near.mul(0.6).add(0.2));
  const lum = dot(turf, vec3(0.3, 0.55, 0.15)).toVar();
  const lush = mix(vec3(0.25, 0.42, 0.075), vec3(0.40, 0.52, 0.12), smoothstep(0.25, 0.8, macro.r));
  const dry = vec3(0.70, 0.62, 0.30);
  const green = mix(lush, dry, smoothstep(0.58, 0.86, macro.g.mul(0.65).add(meso.r.mul(0.35))).mul(0.55));
  return green.mul(lum.mul(2.6).add(0.10)).mul(meso.g.mul(0.5).add(0.75));
}

/** The lake's basin: turf, a muddy rim, then a pebbled bed under moving caustics. */
export function lakeBedMaterial() {
  const mud = pbr('mud'), grass = pbr('grass'), rock = pbr('rock');
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const p = positionWorld.xz.toVar(), dist = length(positionWorld.sub(cameraPosition)).toVar(), near = smoothstep(70, 12, dist).toVar();
  const macro = noise(p.mul(0.011)).toVar(), meso = noise(p.mul(0.083)).toVar(), fine = noise(p.mul(0.61)).toVar();
  const up = positionWorld.y.sub(LAKE_LEVEL).add(fine.b.sub(0.5).mul(0.07)).add(meso.a.sub(0.5).mul(0.07)).toVar(); // ragged height above water
  const turf = turfColour(grass, p, near, macro, meso);
  const soil = texture(mud.map, p.mul(0.44)).rgb.mul(vec3(1.02, 0.90, 0.72));
  const stones = texture(rock.map, p.mul(0.52)).rgb, pebbled = smoothstep(0.42, 0.66, meso.b.mul(0.6).add(fine.r.mul(0.4)));
  const bed = mix(soil.mul(0.85), stones.mul(vec3(0.62, 0.60, 0.50)), pebbled.mul(0.8)).toVar();
  const silted = mix(bed, vec3(0.075, 0.095, 0.045), smoothstep(-0.15, -1.1, positionWorld.y.sub(LAKE_LEVEL)).mul(0.75)); // weed and silt in the deep
  const grown = smoothstep(0.050, 0.115, up).toVar(), wet = smoothstep(0.075, 0.0, up).toVar();
  const col = mix(silted.mul(mix(1, 0.52, wet)), turf, grown).toVar();
  // Sunlight focused by the ripples overhead: two drifting nets, kept where they cross.
  const net = (q, k) => { const v = noise(q); return smoothstep(0.075, 0, abs(v.r.sub(v.g)).mul(k)); };
  const drift = vec2(waterClock.mul(0.012), waterClock.mul(0.009));
  const focus = net(p.mul(0.135).add(drift), 0.55).mul(net(p.mul(0.171).sub(drift.yx), 0.5));
  const submerged = smoothstep(0.02, -0.10, positionWorld.y.sub(LAKE_LEVEL)), sun = max(dayUniforms.sunDir.y, 0).mul(float(1).sub(dayUniforms.night));
  const caustic = focus.mul(submerged).mul(sun).mul(0.95);
  m.colorNode = vec4(col, 1);
  const nTex = mix(mix(texture(mud.normalMap, p.mul(0.44)).xy, texture(rock.normalMap, p.mul(0.52)).xy, pebbled), texture(grass.normalMap, p.mul(0.42)).xy, grown).mul(2).sub(1);
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(normalWorldGeometry.add(vec3(nTex.x, 0, nTex.y).mul(near.mul(0.9).add(0.12)))), 0)).xyz);
  m.roughnessNode = mix(float(0.92), float(0.30), wet.mul(float(1).sub(grown)));
  m.emissiveNode = col.mul(vec3(dayUniforms.sunColor)).mul(caustic).add(col.mul(lampLight(positionWorld, vec3(0, 1, 0))));
  return m;
}

export function groundMaterial(course) {
  const road = { z0: course.roadZ };
  const dirt = pbr('dirt'), mud = pbr('mud'), grass = pbr('grass');
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const pondU = course.pond;

  const layers = () => {
    const p = positionWorld.xz.toVar();
    const dist = length(positionWorld.sub(cameraPosition)).toVar();
    const near = smoothstep(70, 12, dist).toVar();
    const macro = noise(p.mul(0.011)).toVar(), meso = noise(p.mul(0.083)).toVar(), fine = noise(p.mul(0.61)).toVar();
    const c = courseCoords(p).toVar();
    const d = abs(c.x).toVar();

    // --- grass
    const grassCol = turfColour(grass, p, near, macro, meso);

    // --- dirt: compacted racing line, loose clods thrown to the verges
    const along = vec2(c.y.mul(0.028), c.x.mul(0.55));
    const ruts = noise(along).r.mul(0.6).add(noise(along.mul(vec2(2, 2.7)).add(0.37)).g.mul(0.4)).toVar();
    const d1 = texture(dirt.map, p.mul(0.36)).rgb, d2 = texture(dirt.map, p.yx.mul(0.117).add(0.3)).rgb;
    const packed = mix(d2, d1, near.mul(0.5).add(0.25)).mul(vec3(1.06, 0.93, 0.80));
    const loose = texture(mud.map, p.mul(0.44)).rgb.mul(vec3(1.10, 0.93, 0.76));
    const looseAmt = smoothstep(2.7, 5.1, d.add(meso.b.sub(0.5).mul(2.6))).mul(0.8).add(smoothstep(0.60, 0.80, ruts).mul(0.42)).clamp(0, 1).toVar();
    const damp = smoothstep(0.62, 0.86, macro.b.mul(0.55).add(meso.a.mul(0.45))).toVar();
    const dirtCol = mix(packed, loose, looseAmt).mul(mix(0.72, 1.16, smoothstep(0.22, 0.75, ruts))).mul(mix(1, 0.58, damp)).toVar();

    // chalk: a checkered start line and two edge lines, scuffed by the racers
    const onLine = smoothstep(0.42, 0.40, abs(p.x)).mul(step(0, p.y)).mul(smoothstep(4.82, 4.80, d));
    const check = mod(floor(p.x.div(0.4)).add(floor(c.x.div(0.4))), 2);
    const worn = smoothstep(0.24, 0.52, fine.r.mul(0.6).add(meso.r.mul(0.4)));
    const edge = smoothstep(0.065, 0.045, abs(d.sub(4.62))).mul(smoothstep(0.42, 0.62, fine.g.mul(0.5).add(meso.g.mul(0.5)))).mul(0.55);
    const chalk = onLine.mul(worn.mul(0.55).add(0.4)).toVar();
    const painted = mix(mix(dirtCol, mix(vec3(0.045, 0.04, 0.038), vec3(0.86, 0.83, 0.76), check), chalk), vec3(0.80, 0.76, 0.68), edge.mul(float(1).sub(onLine)));

    // --- where dirt gives way to turf: an irregular, tufted border
    const ragged = fine.b.sub(0.5).mul(1.0).add(meso.a.sub(0.5).mul(1.5));
    const course = smoothstep(5.75, 5.05, d.add(ragged.mul(0.8))).toVar();
    // --- the road north
    const wander = sin(p.y.negate().sub(road.z0).mul(0.05)).mul(5).add(sin(p.y.negate().sub(road.z0).mul(0.016).add(2)).mul(8));
    const roadD = abs(p.x.sub(wander)).add(ragged.mul(0.9));
    const roadM = smoothstep(1.95, 1.15, roadD).mul(step(p.y, road.z0.negate().add(1.5))).mul(0.9);
    const centreTuft = smoothstep(0.42, 0.12, abs(p.x.sub(wander))).mul(meso.r).mul(0.8);
    // --- the pond's shore
    const pe = length(p.sub(pondU.xy).div(pondU.zw));
    const shore = smoothstep(1.42, 1.08, pe.add(ragged.mul(0.14))).toVar();
    const wet = smoothstep(1.24, 1.0, pe).toVar();

    const bare = max(course, max(roadM.mul(float(1).sub(centreTuft)), shore)).toVar();
    const soil = mix(mix(painted, loose.mul(0.9), max(roadM.mul(0.5), shore)), loose.mul(vec3(0.36, 0.36, 0.33)), wet);
    const col = mix(grassCol, soil, bare);

    // --- normals and roughness, faded before they can shimmer
    const nTex = mix(mix(texture(grass.normalMap, p.mul(0.42)).xy, texture(dirt.normalMap, p.mul(0.36)).xy, bare), texture(mud.normalMap, p.mul(0.44)).xy, bare.mul(max(looseAmt, shore))).mul(2).sub(1);
    const n = normalize(normalWorldGeometry.add(vec3(nTex.x, 0, nTex.y).mul(near.mul(0.9).add(0.12))));
    const arm = mix(texture(grass.arm, p.mul(0.42)).rg, texture(mud.arm, p.mul(0.44)).rg, bare);
    const rough = mix(arm.y.mul(0.35).add(0.65), 0.34, max(wet, damp.mul(course).mul(0.55)));
    return { col, n, rough, ao: mix(1, arm.x, near) };
  };
  const n = layers();
  m.colorNode = vec4(n.col, 1);
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(n.n, 0)).xyz);
  m.roughnessNode = n.rough;
  m.aoNode = n.ao;
  m.emissiveNode = n.col.mul(lampLight(positionWorld, vec3(0, 1, 0)));
  return m;
}

// ---------------------------------------------------------------- grass
/** A dense meadow that follows the camera: a fixed budget of tufts wraps around
 *  the viewer, and each tuft reads its own ground from the course equations. */
export function createGrass({ course, terrain, count = 26000, half = 30 }) {
  const road = { z0: course.roadZ };
  // One tuft: seven curved blades, three segments each.
  const pos = [], bend = [], idx = [];
  let s = 99; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let b = 0; b < 7; b++) {
    const a = b / 7 * TAU + rnd() * 0.8, r = 0.03 + rnd() * 0.13, yaw = rnd() * TAU, h = 0.55 + rnd() * 0.45, lean = 0.12 + rnd() * 0.30, w = 0.0125 + rnd() * 0.006;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r, dx = Math.cos(yaw), dz = Math.sin(yaw), start = pos.length / 3;
    for (let k = 0; k <= 3; k++) {
      const t = k / 3, ww = w * (1 - t * t * 0.96);
      const lx = -dz * lean * t * t * h, lz = dx * lean * t * t * h;
      for (const e of [-1, 1]) { pos.push(cx + dx * ww * e + lx, t * h * (1 - lean * 0.3 * t), cz + dz * ww * e + lz); bend.push(t, e, b / 7); }
      if (k) { const q = start + k * 2; idx.push(q - 2, q - 1, q, q - 1, q + 1, q); }
    }
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('blade', new THREE.Float32BufferAttribute(bend, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) seed.set([rnd() * half * 2, rnd() * half * 2, rnd(), rnd()], i * 4);
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = count;

  const centre = uniform(new THREE.Vector2());
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0, roughness: 0.95 });
  const sd = attribute('seed', 'vec4'), blade = attribute('blade', 'vec3');
  const size = half * 2;
  const rootXZ = mod(sd.xy.sub(centre), vec2(size)).sub(half).add(centre).toVar();
  const macro = noise(rootXZ.mul(0.011)).level(0), meso = noise(rootXZ.mul(0.083)).level(0);

  const position = Fn(() => {
    const p = rootXZ;
    const away = length(p.sub(centre)).div(half);
    const c = courseCoords(p);
    const ragged = meso.a.sub(0.5).mul(1.6).add(sd.z.sub(0.5).mul(1.1));
    // Beside the dirt it grows on both sides; round the lake, only ashore and on the island.
    const isle = length(p.sub(course.island.xy).div(course.island.zw));
    const ashore = max(smoothstep(6.1, 7.1, c.x.add(ragged.mul(0.55))), smoothstep(0.86, 0.72, isle.add(ragged.mul(0.05))));
    const offCourse = mix(smoothstep(4.95, 6.1, abs(c.x).add(ragged)), ashore, course.lake);
    const wander = sin(p.y.negate().sub(road.z0).mul(0.05)).mul(5).add(sin(p.y.negate().sub(road.z0).mul(0.016).add(2)).mul(8));
    const offRoad = max(smoothstep(1.3, 2.2, abs(p.x.sub(wander)).add(ragged.mul(0.4))), step(road.z0.negate().add(1.5), p.y));
    const offPond = smoothstep(1.16, 1.36, length(p.sub(course.pond.xy).div(course.pond.zw)).add(ragged.mul(0.06)));
    const grow = offCourse.mul(offRoad).mul(offPond).mul(smoothstep(1, 0.80, away));
    const tall = mix(0.17, 0.46, smoothstep(0.25, 0.75, meso.g.mul(0.6).add(macro.a.mul(0.4)))).mul(sd.w.mul(0.6).add(0.7)).mul(smoothstep(4.8, 8.0, abs(c.x)).mul(0.45).add(0.55));
    // In winter only the tallest stalks stand clear of the snow, in scattered tussocks.
    const h = season.winter ? tall.mul(grow).mul(smoothstep(0.50, 0.72, meso.r.mul(0.6).add(sd.w.mul(0.32)))).mul(0.85) : tall.mul(grow);
    const a = sd.z.mul(TAU), ca = cos(a), sa = sin(a), g = positionGeometry;
    // Blades fatten with distance so the meadow never dissolves into sparkle.
    const eye = length(vec3(p.x, 0, p.y).sub(cameraPosition));
    const wide = mix(1.0, 3.4, smoothstep(5, 38, eye));
    const spread = float(0.75).add(tall.mul(1.1));
    const lx = g.x.mul(ca).sub(g.z.mul(sa)).mul(spread).mul(wide), lz = g.x.mul(sa).add(g.z.mul(ca)).mul(spread).mul(wide);
    // Wind arrives as rolling fronts, with a quick shiver on the tips.
    const front = noise(p.mul(0.018).sub(vec2(time.mul(0.034), time.mul(0.012)))).level(0).r;
    const sway = front.sub(0.35).mul(0.95).add(sin(time.mul(3.1).add(p.x.mul(1.7)).add(p.y)).mul(0.055));
    const t2 = blade.x.mul(blade.x);
    const push = sway.mul(t2).mul(h);
    return vec3(p.x.add(lx.mul(grow)).add(push), terrain(p).add(g.y.mul(h)).sub(abs(push).mul(0.35)).sub(float(1).sub(step(0.02, grow)).mul(2)), p.y.add(lz.mul(grow)).add(push.mul(0.35)));
  })();
  m.positionNode = displaced(position);

  const lush = mix(vec3(0.115, 0.205, 0.030), vec3(0.195, 0.265, 0.055), smoothstep(0.25, 0.8, macro.r));
  const dry = vec3(0.34, 0.29, 0.11);
  const tone = mix(lush, dry, smoothstep(0.58, 0.86, macro.g.mul(0.65).add(meso.r.mul(0.35))).mul(0.55).add(step(0.93, blade.z.add(sd.w.mul(0.5))).mul(0.3))).toVarying('grassTone');
  const root = blade.x.toVarying('grassT');
  const straw = mix(vec3(0.36, 0.28, 0.145), vec3(...SNOW), root.mul(root).mul(0.75)); // dead stalks with frosted tips
  const albedo = season.winter ? straw.mul(sd.w.mul(0.3).add(0.85).toVarying('grassV')) : tone.mul(mix(0.42, 1.65, root)).mul(sd.w.mul(0.35).add(0.82).toVarying('grassV'));
  m.colorNode = vec4(albedo, 1);
  // Lit mostly as the ground beneath it, which keeps a million blades calm.
  const nrm = normalize(vec3(sin(sd.z.mul(TAU)).mul(0.28).add(blade.y.mul(0.22)), 1, cos(sd.z.mul(TAU)).mul(0.28))).toVarying('grassN');
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(nrm, 0)).xyz);
  const view = normalize(positionWorld.sub(cameraPosition));
  const glow = max(dot(view, dayUniforms.sunDir), 0).pow(3).mul(root).mul(0.6).mul(float(1).sub(dayUniforms.night));
  m.emissiveNode = albedo.mul(vec3(dayUniforms.sunColor)).mul(vec3(1.0, 1.05, 0.5)).mul(glow).add(albedo.mul(lampLight(positionWorld, vec3(0, 1, 0))));
  m.aoNode = mix(0.45, 1, root);
  const mesh = new THREE.Mesh(geo, m);
  mesh.name = 'meadow'; mesh.frustumCulled = false; mesh.receiveShadow = true;
  const dir = new THREE.Vector3();
  return {
    mesh,
    /** Keep the patch where the camera is looking, not under its feet. */
    follow(camera) {
      camera.getWorldDirection(dir);
      const flat = Math.hypot(dir.x, dir.z) || 1, reach = half * (0.25 + 0.38 * flat);
      centre.value.set(camera.position.x + dir.x / flat * reach, camera.position.z + dir.z / flat * reach);
    },
    setDensity(k) { geo.instanceCount = Math.max(1, Math.round(count * k * (season.winter ? 0.55 : 1))); },
  };
}

// ---------------------------------------------------------------- pond
export function createPond(course, material = null) {
  const m = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, roughness: 0.06, transparent: true });
  const p = positionWorld.xz;
  const a = noise(p.mul(0.11).add(vec2(time.mul(0.011), time.mul(0.007)))), b = noise(p.mul(0.27).sub(vec2(time.mul(0.016), time.mul(0.010))));
  const slope = vec2(a.r.add(b.g).sub(1), a.b.add(b.a).sub(1)).mul(0.085);
  const n = normalize(vec3(slope.x, 1, slope.y));
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz);
  const e = length(p.sub(course.pond.xy).div(course.pond.zw));
  const deep = smoothstep(1.02, 0.55, e);
  const view = normalize(cameraPosition.sub(positionWorld));
  const fresnel = float(1).sub(max(dot(view, n), 0)).pow(4);
  m.colorNode = vec4(mix(vec3(0.075, 0.085, 0.045), vec3(0.012, 0.045, 0.042), deep), 1);
  m.opacityNode = clamp(smoothstep(1.13, 0.98, e).mul(mix(0.55, 0.93, deep)).add(fresnel.mul(smoothstep(1.12, 1.04, e))), 0, 0.98);
  m.specularIntensity = 1; m.ior = 1.33;
  m.envMapIntensity = 1.3;
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(1.14, 72), material ?? m);
  mesh.name = 'pond'; mesh.rotation.x = -Math.PI / 2; mesh.receiveShadow = true;
  mesh.userData.place = ({ x, z, rx, rz }) => { mesh.scale.set(rx, rz, 1); mesh.position.set(x, -0.07, z); };
  return mesh;
}

// ---------------------------------------------------------------- dust
/** One draw for every racer's kicked-up dust. Puffs age on the GPU; the CPU only
 *  writes a slot when a foot lands. */
export function createDust(scene, { size = 640, tint = [0.62, 0.45, 0.30], density = 0.24 } = {}) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry(); geo.setIndex(quad.index);
  geo.setAttribute('position', quad.attributes.position); geo.setAttribute('uv', quad.attributes.uv); geo.setAttribute('normal', quad.attributes.normal);
  const born = new THREE.InstancedBufferAttribute(new Float32Array(size * 4).fill(-99), 4).setUsage(THREE.DynamicDrawUsage);
  const kick = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('born', born); geo.setAttribute('kick', kick); geo.instanceCount = size;
  const now = uniform(0);
  const m = ghostly(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }));
  const B = attribute('born', 'vec4'), K = attribute('kick', 'vec4');
  const age = now.sub(B.w).div(1.25), k = clamp(age, 0, 1);
  const ease = float(1).sub(float(1).sub(k).pow(2.4));
  m.positionNode = B.xyz.add(vec3(K.x.mul(ease), K.y.mul(ease), K.z.mul(ease)));
  m.scaleNode = mix(0.14, 0.95, ease).mul(K.w).mul(step(0, age)).mul(step(age, 1));
  const q = uv().sub(0.5), puff = noise(uv().mul(0.16).add(vec2(fract(B.x.mul(3.1)), fract(B.z.mul(2.7)))).add(k.mul(0.02))).r;
  const alpha = smoothstep(0.5, 0.12, length(q).add(puff.sub(0.5).mul(0.42)));
  const lit = vec3(dayUniforms.sunColor).mul(float(1).sub(dayUniforms.night)).mul(0.62).add(vec3(dayUniforms.haze).mul(0.45));
  m.colorNode = vec3(...tint).mul(lit.mul(0.7).add(lampLight(positionWorld, vec3(0, 1, 0)).mul(0.6)));
  m.opacityNode = alpha.mul(float(1).sub(k).pow(1.6)).mul(smoothstep(0, 0.05, k)).mul(density);
  const mesh = new THREE.Mesh(geo, m);
  mesh.name = 'dust'; mesh.frustumCulled = false; mesh.renderOrder = 5;
  scene.add(mesh);
  let cursor = 0;
  function emit(t, x, z, vx, vy, vz, scale, y = 0.07) {
    const i = cursor++ % size;
    born.setXYZW(i, x, y, z, t); kick.setXYZW(i, vx, vy, vz, scale);
    born.needsUpdate = kick.needsUpdate = true;
  }
  /** Per-racer emitter with the same surface as createSurfaceTrail(). */
  function trail(seed = 0) {
    let last = -Infinity, prev = null, n = seed % 97;
    return {
      update(t, position, heading, speed) {
        if (prev !== null && (t < prev || t - prev > 0.5)) last = t;
        prev = t;
        if (speed <= 0.4) return;
        const step = 0.17 / Math.min(1.9, 0.6 + speed * 0.12);
        if (t - last < step) return;
        last = t; n++;
        const j = Math.sin(n * 12.99 + seed) * 0.5, side = n % 2 ? 1 : -1, back = 0.15 + speed * 0.055;
        const s = Math.sin(heading), c = Math.cos(heading);
        emit(t, position.x - s * 0.15 + c * side * 0.2, position.z - c * 0.15 - s * side * 0.2,
          -s * back + c * j * 0.4, 0.16 + Math.abs(j) * 0.35, -c * back - s * j * 0.4, 0.5 + Math.min(0.75, speed * 0.07));
      },
      dispose() {},
    };
  }
  return { mesh, trail, emit, update: (t) => { now.value = t; } };
}
