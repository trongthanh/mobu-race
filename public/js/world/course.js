// The photoreal valley and its two courses: the Mobu dirt track and the Lake
// Derby. Returns the same contract as createWorld() in environment.js, and the
// same lanePoint()/oval maths, so race logic cannot tell them apart.
import * as THREE from 'three/webgpu';
import { sin, cos, length, smoothstep, float, step, clamp } from 'three/tsl';
import { createDaylight, localHour } from '../engine/daylight.js';
import { lampField } from '../engine/tsl.js';
import { sceneClock } from '../engine/clock.js';
import { season } from '../engine/season.js';
import { instanceProp, createInstancePool } from '../engine/bake.js';
import { courseUniforms, groundMaterial, lakeBedMaterial, createGrass, createPond, createDust } from './ground.js';
import { createVegetation } from './vegetation.js';
import { LAKE_LEVEL, waterClock, createRipples, createWater, createSpray, wake } from './water.js';
import { createQuay, createStaging, createLampPile, createRowboat } from './lakeside.js';
import { snowGroundMaterial, snowBedMaterial, createMarks, createSnowfall, winterTrail } from './snow.js';
import { createIce, frozenPondMaterial } from './ice.js';
import * as winterProps from './winter-props.js';
import * as props from './props.js';
import { breathe } from '../engine/slices.js';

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
export function courseLayout(trackScale = 1) {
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

/** The same oval as a lake. Adds the shoreline, the bed and an island. */
export function lakeLayout(trackScale = 1) {
  const L = courseLayout(trackScale), { aC, bC, innerA, innerB } = L;
  const island = { x: 0, z: 0, rx: Math.min(13, innerA * 0.36), rz: Math.min(7, innerB * 0.40) };
  /** Metres outwards from the centre line, and the bearing round the oval. */
  const lateral = (x, z) => { const k0 = Math.hypot(x / aC, z / bC), k1 = Math.hypot(x / (aC * aC), z / (bC * bC)) || 1e-4; return k0 * (k0 - 1) / k1; };
  /** Where the water meets the land: straight by the quay, wandering elsewhere. */
  const shore = (g) => { const quay = Math.exp(-((Math.atan2(Math.sin(g), Math.cos(g)) / 0.42) ** 4)); return 5.45 + (1 - quay) * (0.42 + 0.30 * Math.sin(5 * g + 1) + 0.20 * Math.sin(11 * g + 2.4) + 0.12 * Math.sin(23 * g)); };
  const deepen = (s) => LAKE_LEVEL - 1.7 * (1 - Math.exp(-s * 0.36));
  function bedHeight(x, z, d = lateral(x, z), g = Math.atan2(x / aC, z / bC)) {
    const s = d - shore(g), ei = Math.hypot((x - island.x) / island.rx, (z - island.z) / island.rz);
    const bank = s >= 1.5 ? 0 : s >= 0 ? LAKE_LEVEL * (1 - Math.sin(s / 1.5 * Math.PI / 2)) : deepen(-s);
    const isle = ei < 1 ? LAKE_LEVEL + 0.75 * (1 - ei * ei) : deepen((ei - 1) * island.rz * 1.6);
    return Math.max(bank, isle);
  }
  return { ...L, lake: true, island, lateral, shore, bedHeight, pond: { x: 9999, z: 9999, rx: 1, rz: 1 } };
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
function* buildLayout(L, key, { ground, bed }, prop) {
  const { trackScale, lake } = key, winter = season.winter;
  const { a, b, bC, innerA, innerB, outerA, outerB, outerZ, flatA, flatB, lanePoint, groundHeight, pond, road } = L;
  const group = new THREE.Group(), standing = [];
  const stand = (item, x, y, z, yaw = 0) => standing.push({ item, x, y, z, yaw });
  const dip = lake ? (x, z) => (L.lateral(x, z) < 7 ? 3 : 0) : (x, z) => { const e = Math.hypot((x - pond.x) / pond.rx, (z - pond.z) / pond.rz); const t = Math.min(1, Math.max(0, (1.22 - e) / 0.6)); return 0.55 * t * t * (3 - 2 * t); };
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
  if (lake) { // The basin: rings in to the island, then fine rows across the shore.
    const segs = 320, pos = [], idx = [], rows = [];
    for (let i = 0; i <= 34; i++) rows.push([-3, i / 34]);
    for (let d = -2.2; d < 3.4; d += 0.8) rows.push([d, 1]);
    for (let d = 3.4; d < 8.05; d += 0.22) rows.push([d, 1]);
    rows.push([8.6, 1], [9.1, 1]);
    const line = Array.from({ length: segs + 1 }, (_, j) => { const g = j / segs * TAU, nx = bC * Math.sin(g), nz = L.aC * Math.cos(g), l = Math.hypot(nx, nz); return [g, L.aC * Math.sin(g), bC * Math.cos(g), nx / l, nz / l]; });
    for (const [i, [d, k]] of rows.entries()) { if (i % 6 === 0) yield; for (const [g, x0, z0, nx, nz] of line) {
      const x = (x0 + nx * d) * k, z = (z0 + nz * d) * k;
      pos.push(x, d > 9 ? -0.05 : L.bedHeight(x, z, k < 1 ? undefined : d, g) + (d > 6.9 ? 0.012 : 0), z);
    } }
    const w = segs + 1;
    for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < segs; j++) { const p = i * w + j, q = p + w; idx.push(p, q, p + 1, p + 1, q, q + 1); }
    yield;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); yield; geo.computeVertexNormals();
    const basin = new THREE.Mesh(geo, bed); basin.name = 'lake-bed'; basin.receiveShadow = true; group.add(basin);
  } else { // The racing surface stands a hand's breadth proud, with banked, crumbling verges.
    const segs = 320, cross = [-6.4, -5.9, -5.5, -5.2, -4.9, -4.55, -4.1, -3, -1.5, 0, 1.5, 3, 4.1, 4.55, 4.9, 5.2, 5.5, 5.9, 6.4], pos = [], idx = [];
    const bump = rng(5), wob = Array.from({ length: 24 }, () => bump() * TAU);
    for (let i = 0; i <= segs; i++) { if (i % 40 === 0) yield; for (const d of cross) {
      const p = lanePoint(i / segs, d), g = i / segs * TAU, e = Math.abs(d);
      const crumble = 0.6 + 0.4 * Math.sin(g * 9 + wob[0]) * Math.sin(g * 23 + wob[1] + d);
      const y = e > 6.3 ? -0.03 : e > 5.8 ? 0.012 : 0.044 + (e > 4.7 ? (winter ? 0.17 : 0.075) * Math.exp(-(((e - (winter ? 5.35 : 5.2)) / (winter ? 0.34 : 0.3)) ** 2)) * crumble : 0); // winter: ploughed banks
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
  const posts = Array.from({ length: lamps }, (_, i) => {
    const p = lanePoint((i + 0.5) / lamps, -6.3), q = lanePoint((i + 0.5) / lamps + 0.004, -6.3);
    return { x: p.x, z: p.z, yaw: Math.atan2(q.x - p.x, q.z - p.z) };
  });
  group.add(instanceProp(prop('lamp', props.createLampPost).group, posts));
  if (lake) group.add(instanceProp(prop('lamp-pile', createLampPile).group, posts)); // they march round the inside, standing in the water

  // ------------------------------------------------------------- the start
  yield;
  stand(prop('gate', () => props.createStartGate({ halfWidth: 5.35 })), -0.45, 0, bC);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const poles = [];
  for (const s of [-1, 1]) {
    yield;
    const far = V(s * innerA * 0.66, 2.55, innerB * 0.62), near = V(s * 9.6, 2.55, outerZ + 8.6);
    poles.push(...(lake ? [] : [{ x: far.x, z: far.z }]), { x: near.x, z: near.z });
    if (!lake) group.add(props.createBunting(V(-0.45, 4.3, bC - 5.35), far, { sag: 0.9, seed: 9 + s }).group);
    group.add(props.createBunting(V(-0.45, 4.3, bC + 5.35), near, { sag: 0.7, seed: 19 + s }).group);
  }
  group.add(instanceProp(prop('bunting-pole', buntingPole).group, poles));
  if (lake) { stand(prop('staging', createStaging), -0.45, 0, bC - 5.35); stand(prop('quay', createQuay), 0, 0, bC + 5.02); }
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
  if (lake || winter) bales.length = 0;
  bales.forEach((p) => put(p.x, p.z, 1)); if (bales.length) group.add(instanceProp(prop('bale', props.createHayBale).group, bales));
  yield;
  if (winter) { // the festive corner, either side of the stand
    stand(prop('sleigh', winterProps.createSleigh), -12.1, 0, outerZ + 1.9, 0.35);
    stand(prop('snowman-a', () => winterProps.createSnowman({ seed: 1 })), -10.35, 0, outerZ + 0.55, 0.15 + Math.PI);
    stand(prop('snowman-b', () => winterProps.createSnowman({ seed: 4, scarf: 0x2d6fa8, hat: 'wool' })), 10.4, 0, outerZ + 0.7, Math.PI - 0.3);
    const across = lanePoint(0.965, -7.6), over = lanePoint(0.03, -7.4);
    if (!lake) { stand(prop('snowman-c', () => winterProps.createSnowman({ seed: 7, scarf: 0x23563a, hat: 'wool' })), over.x, 0, over.z, 0.2); stand(prop('snowman-d', () => winterProps.createSnowman({ seed: 9, scarf: 0xd08a22 })), across.x, 0, across.z, -0.2); }
    const canes = []; for (let i = -7; i <= 7; i++) if (i) for (const side of [-1, 1]) { const u = i * 2.1 / L.length, p = lanePoint(u, side * (lake ? 5.0 : 5.45)); if (lake && side > 0) continue; canes.push({ x: p.x, y: lake ? LAKE_LEVEL : 0.1, z: p.z, yaw: i > 0 ? 0 : Math.PI, s: 0.92 + (i * i % 3) * 0.06 }); }
    group.add(instanceProp(prop('cane', winterProps.createCandyCane).group, canes));
  } else stand(prop('cart', props.createWoodenCart), -11.8, 0, outerZ + 2.2, 0.7);
  group.add(instanceProp(prop('barrel', props.createBarrel).group, [{ x: 11.4, z: outerZ + 1.6 }, { x: 12.1, z: outerZ + 2.1, yaw: 1 }, { x: 11.6, z: outerZ + 2.6, yaw: 2, s: 0.92 }]));

  // ------------------------------------------------------------- animals
  const herd = (name, make, spots) => { const ok = spots.map(([x, z], i) => ({ x, y: groundHeight(x, z), z, yaw: i * 2.4 + x, s: 0.9 + (i * 37 % 10) * 0.022 })); if (ok.length) group.add(instanceProp(prop(name, make).group, ok)); };
  const flock = lake ? [] : [[-0.55, -0.42], [-0.12, 0.42], [0.06, -0.46]].map(([x, z]) => [x * innerA, z * innerB]);
  for (let i = 0; i < 90 && flock.length < 12; i++) { const g = rand() * TAU, e = 1.05 + rand() * 0.9, x = Math.cos(g) * e * flatA, z = Math.sin(g) * e * flatB; if (free(x, z, 1.2)) { flock.push([x, z]); put(x, z, 1); } }
  yield;
  herd('sheep', props.createSheep, flock);
  yield;
  if (!winter) herd('pig', props.createPig, [...(lake ? [[a * 0.16, -b * 1.75 - 7]] : [[0.42 * innerA, 0.16 * innerB], [0.5 * innerA, -0.26 * innerB]]), [a * 0.05, -b * 1.75 - 6]]);
  yield;
  if (!winter) herd('chicken', props.createChicken, [...(lake ? [] : [[0.24 * innerA, -0.34 * innerB], [0.28 * innerA, -0.28 * innerB]]), [-a * 1.17, -b * 1.63], [-a * 1.08, -b * 1.72], [a * 0.5, -outerB - 5.4]]);

  // ------------------------------------------------------------- planting
  yield;
  const trees = [], bushes = [], flowers = [], rocks = [];
  const reeds = [], lilies = [], lotus = [], floats = [];
  const mid = lake ? { x: L.island.rx * 0.12, z: -L.island.rz * 0.08 } : put(innerA * 0.08, -innerB * 0.02, 2);
  trees.push({ ...mid, y: lake ? L.bedHeight(mid.x, mid.z) - 0.05 : 0, s: Math.min(1.05, 0.62 + trackScale * 0.3) * (winter ? 1.25 : 1), yaw: 0.6, kind: winter ? 'pine' : 'oak', variant: winter ? 0 : undefined });
  if (winter) { const top = trees[0], size = Math.round(top.s * 100) / 100; stand(prop(`trim${size}`, () => winterProps.createTreeTrim({ scale: size })), top.x, top.y, top.z, 0.6); }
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
  if (lake) { // ------------------------------------------------ the water garden
    const { island } = L, isle = (g, e) => { const x = island.x + Math.cos(g) * island.rx * e, z = island.z + Math.sin(g) * island.rz * e; return { x, z, y: L.bedHeight(x, z) }; };
    for (let i = 0; i < 5; i++) bushes.push({ ...isle(i * 1.3 + 0.6, 0.45 + 0.2 * rand()), s: 0.45 + rand() * 0.45, yaw: rand() * TAU });
    if (trackScale > 0.8) trees.push({ ...isle(2.9, 0.5), s: 0.6, yaw: 2, kind: 'birch' }, { ...isle(5.6, 0.55), s: 0.5, yaw: 4, kind: 'birch' });
    for (let i = 0; i < 40; i++) flowers.push({ ...isle(rand() * TAU, 0.35 + rand() * 0.42), s: 0.8 + rand() * 0.5, yaw: rand() * TAU, kind: ['buttercup', 'daisy', 'pink'][i % 3] });
    for (let i = 0; i < 7; i++) { const g = i * 0.9 + rand() * 0.4; rocks.push({ ...isle(g, 0.98 + rand() * 0.1), s: 0.25 + rand() * 0.45, yaw: rand() * TAU }); }
    for (let i = 0; i < 26; i++) { const g = Math.floor(i / 5) * 1.31 + rand() * 0.42; reeds.push({ ...isle(g, 0.97 + rand() * 0.16), s: 0.6 + rand() * 0.4, yaw: rand() * TAU }); }
    yield;
    // Reeds stand in beds round the shore, thick in the middle and thin at the ends.
    const beds = Math.max(9, Math.round(L.length / 11));
    for (let k = 0; k < beds; k++) {
      const at0 = (k + 0.2 + rand() * 0.6) / beds, wide = 0.010 + rand() * 0.016, n = 10 + Math.floor(rand() * 16);
      for (let i = 0; i < n; i++) {
        const u = at0 + (rand() + rand() - 1) * wide, g0 = lanePoint(u, 0), g = Math.atan2(g0.x / L.aC, g0.z / bC), p = lanePoint(u, L.shore(g) + (rand() + rand() - 1.35) * 0.75);
        if (p.z > 0 && Math.abs(p.x) < 13.5) continue; // keep the quay and its view clear
        reeds.push({ x: p.x, z: p.z, y: L.bedHeight(p.x, p.z), s: 0.62 + rand() * 0.45, yaw: rand() * TAU });
      }
    }
    for (let i = 0; i < 46; i++) { // stones half awash
      const u = rand(), g0 = lanePoint(u, 0), g = Math.atan2(g0.x / L.aC, g0.z / bC), p = lanePoint(u, L.shore(g) + rand() * 0.9 - 0.45); if (p.z > 0 && Math.abs(p.x) < 11.5) continue;
      rocks.push({ x: p.x, z: p.z, y: L.bedHeight(p.x, p.z) - 0.03, s: 0.14 + rand() ** 2 * 0.5, yaw: rand() * TAU });
    }
    yield;
    // Lily pads are the lane rails: clusters along both edges, broken here and there.
    const rail = Math.round(L.length / 1.25);
    for (const side of [-1, 1]) for (let i = 0; i < rail; i++) {
      const u = (i + rand() * 0.5) / rail, gap = Math.sin(i * 0.53 + side * 2) + Math.sin(i * 0.21 + side); if (gap > 1.25) continue;
      const p = lanePoint(u, side * (4.78 + (rand() - 0.35) * (side < 0 ? 0.5 : 0.3))); if (Math.abs(p.x) < 1.3 && p.z > 0) continue;
      lilies.push({ x: p.x, z: p.z, y: 0, s: 0.72 + rand() * 0.38, yaw: rand() * TAU });
      if (i % 3 === 0) lotus.push({ x: p.x + 0.12, z: p.z + 0.1, y: 0.0, s: 0.85 + rand() * 0.5, yaw: rand() * TAU });
    }
    for (let k = 0; k < 9; k++) { // gardens on the still water inside the loop
      const g = k / 9 * TAU + rand() * 0.4, e = 0.62 + rand() * 0.22, cx = Math.cos(g) * innerA * e, cz = Math.sin(g) * innerB * e, n = 5 + Math.floor(rand() * 7);
      for (let i = 0; i < n; i++) { const q = i * 2.39996, d = 0.55 * Math.sqrt(i), x = cx + Math.cos(q) * d, z = cz + Math.sin(q) * d; if (Math.hypot((x - island.x) / island.rx, (z - island.z) / island.rz) < 1.15 || L.lateral(x, z) > -5.4) continue; lilies.push({ x, z, y: 0, s: 0.8 + rand() * 0.55, yaw: rand() * TAU }); if (rand() < 0.42) lotus.push({ x: x + 0.1, z, y: 0, s: 1 + rand() * 0.6, yaw: rand() * TAU }); }
    }
    if (winter) { // the rink's banks, with fir tops for markers
      const bank = lilies.map((q, i) => ({ ...q, y: LAKE_LEVEL - 0.02, s: 0.75 + q.s * 0.45, yaw: q.yaw }));
      group.add(instanceProp(prop('berm', winterProps.createBerm).group, bank), instanceProp(prop('marker', winterProps.createMarker).group, bank.filter((_, i) => i % 9 === 4).map((q) => ({ ...q, s: 0.9 + (q.s % 0.3) }))));
    }
    for (let z = bC - 4.55; z <= bC + 4.75; z += 0.30) floats.push({ x: 0, z, y: 0, s: 1, yaw: 0 });
    stand(prop('rowboat-a', createRowboat), -island.rx * 1.12 - 1.1, LAKE_LEVEL, island.rz * 0.35, 0.35);
    stand(prop('rowboat-b', () => createRowboat({ paint: 0x4a87a6, seed: 73 })), island.rx * 0.95 + 1.4, LAKE_LEVEL, -island.rz * 0.72, -0.9);
  }
  yield;
  for (let i = lake ? 6 : 0; i < 22; i++) { // drifts of wild flowers
    const inside = i < 6, g = rand() * TAU, k = inside ? 0.35 + rand() * 0.45 : 1.12 + rand() * 0.5;
    const cx = Math.cos(g) * (inside ? innerA : outerA) * k, cz = Math.sin(g) * (inside ? innerB : outerB) * k, kind = ['daisy', 'buttercup', 'poppy', 'lavender', 'pink'][i % 5];
    for (let j = 0; j < 15; j++) {
      const r = rand() * 1.9, h = rand() * TAU, x = cx + Math.cos(h) * r, z = cz + Math.sin(h) * r;
      const o = Math.hypot(x / (outerA + 0.8), z / (outerB + 0.8)), n = Math.hypot(x / (innerA - 0.8), z / (innerB - 0.8));
      if ((o < 1 && n > 1) || Math.hypot((x - pond.x) / pond.rx, (z - pond.z) / pond.rz) < 1.4 || (z > outerZ && Math.abs(x) < 10)) continue;
      flowers.push({ x, y: groundHeight(x, z), z, s: 0.8 + rand() * 0.6, yaw: h, kind });
    }
  }
  if (!lake) for (let i = 0; i < 9; i++) { const g = i / 9 * TAU + rand() * 0.5; rocks.push({ x: pond.x + Math.cos(g) * pond.rx * 1.16, y: -0.08, z: pond.z + Math.sin(g) * pond.rz * 1.18, s: 0.25 + rand() * 0.4, yaw: rand() * TAU }); }
  for (let i = 0, k = 0; i < 200 && k < 16; i++) { const g = rand() * TAU, e = 0.8 + rand() * 0.9, x = Math.cos(g) * e * flatA, z = Math.sin(g) * e * flatB; if (!free(x, z, 0.7)) continue; rocks.push({ ...put(x, z, 0.6), s: 0.35 + rand() * 0.8, yaw: rand() * TAU }); k++; }
  yield;
  const plants = createVegetation({ trees, bushes, flowers, rocks, reeds, lilies, lotus, floats }); group.add(plants.group);

  return { L, key, group, standing, lamps };
}

const sameCourse = (p, q) => Boolean(p && q) && p.trackScale === q.trackScale && p.lake === q.lake;

/** One valley per page. relayout() changes the course or its length; the sky,
 *  lights, grass, props and every compiled shader stay. */
export function createCourse({ trackScale = 1, raceType = 'mobu', renderer, hour = localHour(), deferred = false } = {}) {
  const scene = new THREE.Scene();
  const winter = season.winter; scene.userData.edition = winter ? 'winter' : 'classic';
  const day = createDaylight(scene, renderer, { radius: 620, fogFar: winter ? 330 : 430 });
  const course = courseUniforms(), marks = winter ? createMarks(renderer) : null, ground = winter ? snowGroundMaterial(course, marks) : groundMaterial(course), pondMesh = createPond(course, winter ? frozenPondMaterial(course) : null), pool = createInstancePool();
  const bed = winter ? snowBedMaterial() : lakeBedMaterial(), ripples = winter ? null : createRipples(renderer), lake = winter ? createIce({ marks }) : createWater({ ripples }), spray = createSpray();
  const snowfall = winter ? createSnowfall() : null; if (snowfall) scene.add(snowfall.mesh);
  bed.userData.shared = lake.mesh.material.userData.shared = true;
  ground.userData.shared = pondMesh.material.userData.shared = true;
  scene.add(pondMesh, lake.mesh, spray.mesh);
  const made = new Map();
  const prop = (name, make) => { if (!made.has(name)) made.set(name, make()); return made.get(name); };

  // The same land, in shader form, for grass roots.
  const terrain = (p) => {
    const e = length(p.div(course.flat));
    const roll = sin(p.x.mul(0.043).add(1.7)).mul(cos(p.y.mul(0.037).sub(0.6))).add(sin(p.x.mul(0.012).sub(p.y.mul(0.017)).add(3.4)).mul(0.55)).add(sin(p.x.add(p.y).mul(0.021).add(1.2)).mul(0.3));
    const isle = length(p.sub(course.island.xy).div(course.island.zw)), mound = float(LAKE_LEVEL + 0.75).sub(isle.mul(isle).mul(0.75));
    return smoothstep(0, 1, clamp(e.sub(1).div(1.15), 0, 1)).mul(roll.add(course.rise)).add(mound.mul(step(isle, 1)).mul(course.lake)).sub(0.015);
  };
  const grass = createGrass({ course, terrain });
  scene.add(grass.mesh);
  // Two real lights so faces model properly under the gate lanterns at night.
  const gateLights = [-4.7, 4.7].map((d) => {
    const l = new THREE.PointLight(0xffa552, 0, 17, 1.7); l.userData.d = d; scene.add(l); return l;
  });
  const dust = createDust(scene, winter ? { size: 1500, tint: [0.95, 0.98, 1.04], density: 0.34 } : undefined);

  let live = null, pending = null;
  const keyFor = (scale, type) => ({ trackScale: scale, lake: type === 'lake' });
  const begin = (key) => (sameCourse(pending?.key, key) ? pending : (pending = { key, steps: buildLayout(key.lake ? lakeLayout(key.trackScale) : courseLayout(key.trackScale), key, { ground, bed }, prop), result: null }));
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
    lake.setEnvironment(scene.environment);
  }

  const focus = new THREE.Vector2(), look = new THREE.Vector3(); let lastFrame = 0;
  const world = {
    scene, day, setHour, photoreal: true, waterLevel: LAKE_LEVEL,
    get trackScale() { return live?.key.trackScale; },
    get raceType() { return live?.key.lake ? 'lake' : 'mobu'; },
    createTrail: (seed, racer) => (winter ? winterTrail({ marks, powder: dust, seed, racer, level: live.key.lake ? LAKE_LEVEL : 0.05 }) : live.key.lake ? wake(ripples, spray, seed) : dust.trail(seed)),
    setDetail(q) { grass.setDensity({ cinematic: 1, balanced: 0.8, speed: 0.35 }[q] ?? 1); lake.setDetail(q); snowfall?.setDensity({ cinematic: 1, balanced: 0.8, speed: 0.5 }[q] ?? 1); },
    animate(t, camera) {
      dust.update(t); if (camera) grass.follow(camera);
      const now = sceneClock.now() / 1000, dt = now - lastFrame; lastFrame = now;
      snowfall?.update(now, camera);
      if (live.key.lake || winter) {
        waterClock.value = t;
        if (camera) { // simulate the water in front of the lens
          camera.getWorldDirection(look); const down = Math.min(26, camera.position.y / Math.max(0.12, -look.y)), flat = Math.hypot(look.x, look.z) || 1, ahead = Math.min(22, down * flat);
          focus.set(camera.position.x + look.x / flat * ahead, camera.position.z + look.z / flat * ahead);
        }
        if (winter) marks.flush(focus); else ripples.step(dt, t, focus);
      }
      for (const { item } of live.standing) item.animate?.(t);
    },
    /** Build a layout in the gaps between frames. Resolves true when it is ready
     *  to go live, false if another length was asked for meanwhile. */
    async prepare(scale, type = world.raceType, { budget = 5, rest = 12 } = {}) {
      const key = keyFor(scale, type);
      if (sameCourse(live?.key, key)) { pending = null; return true; }
      const job = begin(key);
      while (!advance(job, budget)) {
        await breathe(rest);
        if (pending !== job) return sameCourse(live?.key, key);
      }
      return true;
    },
    /** Go live now, finishing whatever preparation is still outstanding. */
    relayout(scale, type = world.raceType) {
      const key = keyFor(scale, type);
      if (sameCourse(live?.key, key)) return;
      const job = begin(key); advance(job); pending = null;
      const old = live, { L, group, standing, lamps } = job.result;
      live = job.result;
      if (old) scene.remove(old.group);
      pool.adopt(group);
      for (const { item, x, y, z, yaw } of standing) { item.group.position.set(x, y, z); item.group.rotation.y = yaw; group.add(item.group); }
      scene.add(group);
      course.set(L); pondMesh.userData.place(L.pond);
      pondMesh.visible = !key.lake; dust.mesh.visible = winter || !key.lake; lake.mesh.visible = key.lake; spray.mesh.visible = key.lake && !winter; marks?.forget();
      lake.place(L.aC + 6.9, L.bC + 6.9);
      lampField.radii.value.set(L.aC, L.bC); lampField.length.value = L.length; lampField.count.value = lamps; lampField.lateral.value = -6.3;
      for (const l of gateLights) l.position.set(0.4, 2.35, L.bC + l.userData.d);
      Object.assign(world, { group, lanePoint: L.lanePoint, groundHeight: L.groundHeight, track: { a: L.a, b: L.b, laneWidth: L.laneWidth, lanes: L.lanes, length: L.length, outerZ: L.outerZ } });
      // Only the land, fences and bunting lines were specific to the old length.
      old?.group.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && !o.geometry.userData.shared) o.geometry.dispose(); });
    },
    dispose() { day.dispose?.(); },
  };
  if (!deferred) world.relayout(trackScale, raceType); // else the caller prepares it, then calls relayout()
  setHour(hour, { force: true });
  return world;
}
