// The photoreal Mobu dirt track. Returns the same contract as createWorld() in
// environment.js, and the same lanePoint()/oval maths, so race logic cannot
// tell the two apart.
import * as THREE from 'three/webgpu';
import { sin, cos, length, smoothstep, vec2, clamp } from 'three/tsl';
import { createDaylight, localHour } from '../engine/daylight.js';
import { lampField } from '../engine/tsl.js';
import { instanceProp, createInstancePool } from '../engine/bake.js';
import { courseUniforms, groundMaterial, createGrass, createPond, createDust } from './ground.js';
import { createVegetation } from './vegetation.js';
import * as props from './props.js';

const TAU = Math.PI * 2;
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pure course geometry; shared with tests, no renderer needed. */
export function dirtLayout(trackScale = 1) {
  const a = 26 * trackScale, b = 15 * trackScale, lanes = 8, laneWidth = 1.1;
  const shift = (lanes / 2 - 1) * laneWidth, aC = a + shift, bC = b + shift, half = lanes * laneWidth / 2;
  const N = 256, sums = [0];
  for (let i = 1, px = 0, pz = bC; i <= N; i++) {
    const g = i / N * TAU, x = aC * Math.sin(g), z = bC * Math.cos(g);
    sums.push(sums[i - 1] + Math.hypot(x - px, z - pz)); px = x; pz = z;
  }
  const total = sums[N];
  function lanePoint(progress, lateral = 0) {
    const s = (((progress % 1) + 1) % 1) * total;
    let lo = 0, hi = N;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sums[mid] < s) lo = mid + 1; else hi = mid; }
    const i = Math.max(0, lo - 1), g = (i + (sums[i + 1] > sums[i] ? (s - sums[i]) / (sums[i + 1] - sums[i]) : 0)) / N * TAU;
    const nx = bC * Math.sin(g), nz = aC * Math.cos(g), l = Math.hypot(nx, nz) || 1;
    return new THREE.Vector3(aC * Math.sin(g) + nx / l * lateral, 0.05, bC * Math.cos(g) + nz / l * lateral);
  }
  const outerA = aC + half + 0.6, outerB = bC + half + 0.6, innerA = aC - half - 0.6, innerB = bC - half - 0.6;
  const M = 16 + a * 0.15, flatA = a + M, flatB = b + M, RISE = 5.8 + a * 0.04;
  const roll = (x, z) => Math.sin(x * 0.043 + 1.7) * Math.cos(z * 0.037 - 0.6) + 0.55 * Math.sin(x * 0.012 - z * 0.017 + 3.4) + 0.3 * Math.sin((x + z) * 0.021 + 1.2);
  function groundHeight(x, z) {
    const e = Math.hypot(x / flatA, z / flatB);
    if (e <= 1) return 0;
    const t = Math.min(1, (e - 1) / 1.15), ridge = Math.min(1, Math.max(0, (Math.hypot(x, z) - 130) / 190));
    return t * t * (3 - 2 * t) * (RISE + roll(x, z)) + ridge * ridge * (3 - 2 * ridge) * (16 + 9 * Math.sin(Math.atan2(z, x) * 5 + 1) + 5 * roll(x * 0.8, z * 0.8));
  }
  const rx = Math.min(7, innerA * 0.3);
  return {
    a, b, aC, bC, lanes, laneWidth, half, innerA, innerB, outerA, outerB, outerZ: outerB + 0.7, flatA, flatB, RISE,
    length: total, lanePoint, groundHeight, roll,
    pond: { x: -innerA * 0.42, z: innerB * 0.1, rx, rz: rx * 0.62 }, road: { z0: outerB + 2.5 },
  };
}

function buntingPole() {
  const material = new THREE.MeshStandardMaterial({ color: 0x7a5434, roughness: 0.9 }); material.userData.shared = true;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 2.6, 8), material);
  pole.castShadow = true; pole.position.y = 1.3;
  const group = new THREE.Group(); group.name = 'bunting-pole'; group.add(pole);
  return { group };
}

/** Everything whose shape or place depends on the track length, built off-stage.
 *  A generator: each `yield` is a chance to let a frame through. Props that only
 *  move are made once (`prop`) and are placed when the layout goes live. */
function* buildLayout(L, trackScale, ground, prop) {
  const { a, b, bC, innerA, innerB, outerA, outerB, outerZ, flatA, flatB, lanePoint, groundHeight, pond, road } = L;
  const group = new THREE.Group(), standing = [];
  const stand = (item, x, y, z, yaw = 0) => standing.push({ item, x, y, z, yaw });
  const dip = (x, z) => { const e = Math.hypot((x - pond.x) / pond.rx, (z - pond.z) / pond.rz); const t = Math.min(1, Math.max(0, (1.22 - e) / 0.6)); return 0.55 * t * t * (3 - 2 * t); };
  {
    const R = 430, rings = 150, segs = 168, pos = [], idx = [];
    for (let i = 0; i <= rings; i++) { if (i % 15 === 0) yield; for (let j = 0; j <= segs; j++) {
      const r = R * (i / rings) ** 1.7, g = j / segs * TAU, x = Math.cos(g) * r, z = Math.sin(g) * r;
      pos.push(x, groundHeight(x, z) - dip(x, z), z);
    } }
    for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
      const p = i * (segs + 1) + j, q = p + segs + 1;
      idx.push(p, p + 1, q, p + 1, q + 1, q);
    }
    yield;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); yield; geo.computeVertexNormals();
    const land = new THREE.Mesh(geo, ground); land.name = 'land'; land.receiveShadow = true; group.add(land);
  }
  { // The racing surface stands a hand's breadth proud, with banked, crumbling verges.
    const segs = 320, cross = [-6.4, -5.9, -5.5, -5.2, -4.9, -4.55, -4.1, -3, -1.5, 0, 1.5, 3, 4.1, 4.55, 4.9, 5.2, 5.5, 5.9, 6.4], pos = [], idx = [];
    const bump = rng(5), wob = Array.from({ length: 24 }, () => bump() * TAU);
    for (let i = 0; i <= segs; i++) { if (i % 40 === 0) yield; for (const d of cross) {
      const p = lanePoint(i / segs, d), g = i / segs * TAU, e = Math.abs(d);
      const crumble = 0.6 + 0.4 * Math.sin(g * 9 + wob[0]) * Math.sin(g * 23 + wob[1] + d);
      const y = e > 6.3 ? -0.03 : e > 5.8 ? 0.012 : 0.044 + (e > 4.7 ? 0.075 * Math.exp(-(((e - 5.2) / 0.3) ** 2)) * crumble : 0);
      pos.push(p.x, y, p.z);
    } }
    const w = cross.length;
    for (let i = 0; i < segs; i++) for (let j = 0; j < w - 1; j++) {
      const p = i * w + j, q = p + w; idx.push(p, p + 1, q, p + 1, q + 1, q);
    }
    yield;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); yield; geo.computeVertexNormals();
    if (geo.attributes.normal.getY(9) < 0) { geo.setIndex(idx.map((_, i) => idx[i - i % 3 + [0, 2, 1][i % 3]])); geo.computeVertexNormals(); }
    const track = new THREE.Mesh(geo, ground); track.name = 'dirt-track'; track.receiveShadow = true; group.add(track);
  }

  // ------------------------------------------------------------- lamps
  const lamps = Math.max(6, Math.round(L.length / 12.5));
  yield;
  group.add(instanceProp(prop('lamp', props.createLampPost).group, Array.from({ length: lamps }, (_, i) => {
    const p = lanePoint((i + 0.5) / lamps, -6.3), q = lanePoint((i + 0.5) / lamps + 0.004, -6.3);
    return { x: p.x, z: p.z, yaw: Math.atan2(q.x - p.x, q.z - p.z) };
  })));

  // ------------------------------------------------------------- the start
  yield;
  stand(prop('gate', () => props.createStartGate({ halfWidth: 5.35 })), -0.45, 0, bC);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const poles = [];
  for (const s of [-1, 1]) {
    yield;
    const far = V(s * innerA * 0.66, 2.55, innerB * 0.62), near = V(s * 9.6, 2.55, outerZ + 8.6);
    poles.push({ x: far.x, z: far.z }, { x: near.x, z: near.z });
    group.add(props.createBunting(V(-0.45, 4.3, bC - 5.35), far, { sag: 0.9, seed: 9 + s }).group);
    group.add(props.createBunting(V(-0.45, 4.3, bC + 5.35), near, { sag: 0.7, seed: 19 + s }).group);
  }
  group.add(instanceProp(prop('bunting-pole', buntingPole).group, poles));
  yield;
  stand(prop('stand', () => props.createGrandstand({ rows: 3, width: 18.4 })), 0, 0, outerZ + 1.5, 0);

  // ------------------------------------------------------------- placement rules
  const rand = rng(42);
  const roadX = (z) => { const d = -z - road.z0; return Math.sin(d * 0.05) * 5 + Math.sin(d * 0.016 + 2) * 8; };
  const taken = [];
  const free = (x, z, r) => {
    const f = Math.hypot(x / (outerA + 2.2 + r), z / (outerB + 2.2 + r));
    if (f < 1) return false;
    if (z > outerZ - 1 && z < outerZ + 34 && Math.abs(x) < 13 + r) return false; // the grandstand and its cameras
    if (z < -road.z0 + 3 && Math.abs(x - roadX(z)) < 3 + r) return false;
    return taken.every((q) => Math.hypot(q.x - x, q.z - z) > q.r + r);
  };
  const put = (x, z, r) => { taken.push({ x, z, r }); return { x, y: groundHeight(x, z) - 0.04, z }; };

  // ------------------------------------------------------------- buildings
  const homes = [
    [-a * 1.35, -b * 1.5, 1.85, 0xb5533c], [a * 0.42, -Math.max(b * 1.95, outerB + 7), 1.7, 0x8b5a3c],
    [a * 2.45, -b * 2.4, 1.75, 0x9c4a35], [a * 1.7, b * 2.5, 1.7, 0xb5533c], [-a * 2.4, b * 1.9, 1.65, 0x7d5a48],
  ];
  for (const [i, [x0, z0, s, roof]] of homes.entries()) {
    yield;
    let x = x0, z = z0; for (let k = 0; k < 14 && !free(x, z, 4.2); k++) { x *= 1.07; z *= 1.07; }
    const home = prop(`home${i}`, () => props.createCottage({ scale: s, roof, seed: 3 + i })), p = put(x, z, 5);
    stand(home, p.x, p.y, p.z, Math.atan2(-x, -z));
  }
  yield;
  {
    const x = Math.cos(2.4) * 1.28 * flatA, z = Math.sin(2.4) * 1.28 * flatB, p = put(x, z, 4);
    stand(prop('mill', props.createWindmill), p.x, p.y, p.z, Math.atan2(-x, -z));
  }
  for (const [g0, g1] of [[-0.42, 0.42], [Math.PI - 0.42, Math.PI + 0.42]]) {
    yield;
    const pts = Array.from({ length: 13 }, (_, i) => { const g = g0 + (g1 - g0) * i / 12, x = Math.cos(g) * (outerA + 3), z = Math.sin(g) * (outerB + 3); return V(x, groundHeight(x, z), z); });
    group.add(props.createFence(pts).group);
  }
  const bales = [[0.42, 1.12], [0.47, 1.13], [2.62, 1.12], [3.7, 1.1], [5.45, 1.12], [5.5, 1.14]].map(([g, k]) => ({ x: Math.cos(g) * outerA * k * 1.12, z: Math.sin(g) * outerB * k * 1.2, yaw: g * 3 })).filter((p) => free(p.x, p.z, 0.8));
  bales.forEach((p) => put(p.x, p.z, 1)); if (bales.length) group.add(instanceProp(prop('bale', props.createHayBale).group, bales));
  yield;
  stand(prop('cart', props.createWoodenCart), -11.8, 0, outerZ + 2.2, 0.7);
  group.add(instanceProp(prop('barrel', props.createBarrel).group, [{ x: 11.4, z: outerZ + 1.6 }, { x: 12.1, z: outerZ + 2.1, yaw: 1 }, { x: 11.6, z: outerZ + 2.6, yaw: 2, s: 0.92 }]));

  // ------------------------------------------------------------- animals
  const herd = (name, make, spots) => { const ok = spots.map(([x, z], i) => ({ x, y: groundHeight(x, z), z, yaw: i * 2.4 + x, s: 0.9 + (i * 37 % 10) * 0.022 })); if (ok.length) group.add(instanceProp(prop(name, make).group, ok)); };
  const flock = [[-0.55, -0.42], [-0.12, 0.42], [0.06, -0.46]].map(([x, z]) => [x * innerA, z * innerB]);
  for (let i = 0; i < 90 && flock.length < 12; i++) { const g = rand() * TAU, e = 1.05 + rand() * 0.9, x = Math.cos(g) * e * flatA, z = Math.sin(g) * e * flatB; if (free(x, z, 1.2)) { flock.push([x, z]); put(x, z, 1); } }
  yield;
  herd('sheep', props.createSheep, flock);
  yield;
  herd('pig', props.createPig, [[0.42 * innerA, 0.16 * innerB], [0.5 * innerA, -0.26 * innerB], [a * 0.05, -b * 1.75 - 6]]);
  yield;
  herd('chicken', props.createChicken, [[0.24 * innerA, -0.34 * innerB], [0.28 * innerA, -0.28 * innerB], [-a * 1.17, -b * 1.63], [-a * 1.08, -b * 1.72], [a * 0.5, -outerB - 5.4]]);

  // ------------------------------------------------------------- planting
  yield;
  const trees = [], bushes = [], flowers = [], rocks = [];
  const mid = put(innerA * 0.08, -innerB * 0.02, 2); trees.push({ ...mid, y: 0, s: Math.min(1.05, 0.62 + trackScale * 0.3), yaw: 0.6, kind: 'oak' });
  const wood = (x, z) => L.roll(x * 1.9 + 60, z * 1.9 - 20); // copses and clearings
  for (let i = 0, k = 0; i < 1500 && k < 30; i++) {
    const g = rand() * TAU, e = 0.98 + rand() * 0.62, x = Math.cos(g) * e * flatA, z = Math.sin(g) * e * flatB;
    if (wood(x, z) < -0.15 || !free(x, z, 2.4)) continue;
    const q = rand(); trees.push({ ...put(x, z, 1.6), s: 0.85 + rand() * 0.55, yaw: rand() * TAU, kind: q < 0.42 ? 'oak' : q < 0.66 ? 'birch' : q < 0.9 ? 'pine' : 'autumn' }); k++;
  }
  for (let i = 0, k = 0; i < 9000 && k < 620; i++) {
    const g = rand() * TAU, r = (rand() ** 0.8) * 210 + flatA * 1.35, x = Math.cos(g) * r, z = Math.sin(g) * r;
    if (wood(x, z) < -0.1 + rand() * 0.45 || (z < 0 && Math.abs(x - roadX(z)) < 6)) continue;
    if (k % 100 === 0) yield;
    const q = rand(), high = groundHeight(x, z) > 16;
    trees.push({ x, y: groundHeight(x, z) - 0.15, z, s: 1.1 + rand() * 0.8, yaw: rand() * TAU, far: true, kind: high || q < 0.38 ? 'pine' : q < 0.78 ? 'oak' : q < 0.92 ? 'birch' : 'autumn' }); k++;
  }
  for (let i = 0, k = 0; i < 600 && k < 34; i++) {
    const g = rand() * TAU, e = 0.82 + rand() * 0.75, x = Math.cos(g) * e * flatA, z = Math.sin(g) * e * flatB;
    if (!free(x, z, 0.9)) continue; bushes.push({ ...put(x, z, 0.8), s: 0.6 + rand() * 0.7, yaw: rand() * TAU }); k++;
  }
  for (let i = 0; i < 22; i++) { // drifts of wild flowers
    const inside = i < 6, g = rand() * TAU, k = inside ? 0.35 + rand() * 0.45 : 1.12 + rand() * 0.5;
    const cx = Math.cos(g) * (inside ? innerA : outerA) * k, cz = Math.sin(g) * (inside ? innerB : outerB) * k, kind = ['daisy', 'buttercup', 'poppy', 'lavender', 'pink'][i % 5];
    for (let j = 0; j < 15; j++) {
      const r = rand() * 1.9, h = rand() * TAU, x = cx + Math.cos(h) * r, z = cz + Math.sin(h) * r;
      const o = Math.hypot(x / (outerA + 0.8), z / (outerB + 0.8)), n = Math.hypot(x / (innerA - 0.8), z / (innerB - 0.8));
      if ((o < 1 && n > 1) || Math.hypot((x - pond.x) / pond.rx, (z - pond.z) / pond.rz) < 1.4 || (z > outerZ && Math.abs(x) < 10)) continue;
      flowers.push({ x, y: groundHeight(x, z), z, s: 0.8 + rand() * 0.6, yaw: h, kind });
    }
  }
  for (let i = 0; i < 9; i++) { const g = i / 9 * TAU + rand() * 0.5; rocks.push({ x: pond.x + Math.cos(g) * pond.rx * 1.16, y: -0.08, z: pond.z + Math.sin(g) * pond.rz * 1.18, s: 0.25 + rand() * 0.4, yaw: rand() * TAU }); }
  for (let i = 0, k = 0; i < 200 && k < 16; i++) { const g = rand() * TAU, e = 0.8 + rand() * 0.9, x = Math.cos(g) * e * flatA, z = Math.sin(g) * e * flatB; if (!free(x, z, 0.7)) continue; rocks.push({ ...put(x, z, 0.6), s: 0.35 + rand() * 0.8, yaw: rand() * TAU }); k++; }
  yield;
  const plants = createVegetation({ trees, bushes, flowers, rocks }); group.add(plants.group);

  return { L, trackScale, group, standing, lamps };
}

/** One course per page. relayout() changes its length; the sky, lights, grass,
 *  props and every compiled shader stay. */
export function createDirtWorld({ trackScale = 1, renderer, hour = localHour() } = {}) {
  const scene = new THREE.Scene();
  scene.userData.edition = 'classic';
  const day = createDaylight(scene, renderer, { radius: 620, fogFar: 430 });
  const course = courseUniforms(), ground = groundMaterial(course), pondMesh = createPond(course), pool = createInstancePool();
  ground.userData.shared = pondMesh.material.userData.shared = true;
  scene.add(pondMesh);
  const made = new Map();
  const prop = (name, make) => { if (!made.has(name)) made.set(name, make()); return made.get(name); };

  // The same land, in shader form, for grass roots.
  const terrain = (p) => {
    const e = length(p.div(course.flat));
    const roll = sin(p.x.mul(0.043).add(1.7)).mul(cos(p.y.mul(0.037).sub(0.6))).add(sin(p.x.mul(0.012).sub(p.y.mul(0.017)).add(3.4)).mul(0.55)).add(sin(p.x.add(p.y).mul(0.021).add(1.2)).mul(0.3));
    return smoothstep(0, 1, clamp(e.sub(1).div(1.15), 0, 1)).mul(roll.add(course.rise)).sub(0.015);
  };
  const grass = createGrass({ course, terrain });
  scene.add(grass.mesh);
  // Two real lights so faces model properly under the gate lanterns at night.
  const gateLights = [-4.7, 4.7].map((d) => {
    const l = new THREE.PointLight(0xffa552, 0, 17, 1.7); l.userData.d = d; scene.add(l); return l;
  });
  const dust = createDust(scene);

  let live = null, pending = null;
  const begin = (scale) => (pending?.scale === scale ? pending : (pending = { scale, steps: buildLayout(dirtLayout(scale), scale, ground, prop), result: null }));
  /** Work on a layout until `budget` ms have passed; true once it is complete. */
  function advance(job, budget = Infinity) {
    const until = performance.now() + budget;
    while (!job.result) {
      const { done, value } = job.steps.next();
      if (done) job.result = value; else if (performance.now() > until) return false;
    }
    return true;
  }

  function setHour(h, opts) {
    day.setHour(h, opts);
    lampField.on.value = day.state.night;
    for (const l of gateLights) l.intensity = 15 * day.state.night;
  }

  const world = {
    scene, day, setHour, photoreal: true,
    get trackScale() { return live?.trackScale; },
    createTrail: (seed) => dust.trail(seed),
    setDetail(q) { grass.setDensity({ cinematic: 1, balanced: 0.8, speed: 0.35 }[q] ?? 1); },
    animate(t, camera) {
      dust.update(t); if (camera) grass.follow(camera);
      for (const { item } of live.standing) item.animate?.(t);
    },
    /** Build a layout in the gaps between frames. Resolves true when it is ready
     *  to go live, false if another length was asked for meanwhile. */
    async prepare(scale) {
      if (live?.trackScale === scale) { pending = null; return true; }
      const job = begin(scale);
      while (!advance(job, 5)) {
        await new Promise((r) => { setTimeout(r, 12); });
        if (pending !== job) return live?.trackScale === scale;
      }
      return true;
    },
    /** Go live now, finishing whatever preparation is still outstanding. */
    relayout(scale) {
      if (live?.trackScale === scale) return;
      const job = begin(scale); advance(job); pending = null;
      const old = live, { L, group, standing, lamps } = job.result;
      live = job.result;
      if (old) scene.remove(old.group);
      pool.adopt(group);
      for (const { item, x, y, z, yaw } of standing) { item.group.position.set(x, y, z); item.group.rotation.y = yaw; group.add(item.group); }
      scene.add(group);
      course.set(L); pondMesh.userData.place(L.pond);
      lampField.radii.value.set(L.aC, L.bC); lampField.length.value = L.length; lampField.count.value = lamps; lampField.lateral.value = -6.3;
      for (const l of gateLights) l.position.set(0.4, 2.35, L.bC + l.userData.d);
      Object.assign(world, { group, lanePoint: L.lanePoint, groundHeight: L.groundHeight, track: { a: L.a, b: L.b, laneWidth: L.laneWidth, lanes: L.lanes, length: L.length, outerZ: L.outerZ } });
      // Only the land, fences and bunting lines were specific to the old length.
      old?.group.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && !o.geometry.userData.shared) o.geometry.dispose(); });
    },
    dispose() { day.dispose?.(); },
  };
  world.relayout(trackScale);
  setHour(hour, { force: true });
  return world;
}
