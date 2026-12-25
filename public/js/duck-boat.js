// The Lake Derby's craft: a moulded fibreglass duck pedal boat with Mobu aboard.
// He sits in the cockpit, feet on the cranks and hands on the bars, and turns
// the paddle wheel at the stern. The boat is one skinned mesh; Mobu is his usual
// self (wardrobe, faces, springs) in his `riding` pose.
//
// On the frozen lake the duck is a sled instead: the same moulding cut flat, on
// two runners, with a hole in its floor. Mobu's legs go through the hole and he
// runs on the ice, carrying the duck along with him.
//
// Units are metres. +Z is the bow, y = 0 is the waterline (or the ice, for the sled).
import * as THREE from 'three/webgpu';
import { attribute, positionGeometry, positionWorld, normalWorld, vec3, vec4, float, mix, smoothstep } from 'three/tsl';
import { smin, ellipsoid, capsule, sculpt, cut, clamp } from './engine/sculpt.js';
import { noise, lampLight } from './engine/tsl.js';
import { dayUniforms } from './engine/daylight.js';
import { clusterMesh, meshGeometry } from './engine/simplify.js';
import { createMobu } from './mobu.js';
import { costumeFromSeed } from './costumes.js';
import { waterAt, WATER_LEVEL } from './surface.js';
import { season } from './engine/season.js';
import { inSlices } from './engine/slices.js';

const { lerp, smoothstep: sstep } = THREE.MathUtils;
const TAU = Math.PI * 2;

/** Moulding colour and trim, picked from the racer's server seed. */
export const LIVERIES = [
  [0xffc21f, 0xe4483c], [0xf7f3e8, 0x2f7fc1], [0xf58fb0, 0xfff1e2], [0x7cc7e8, 0xffc53a],
  [0x8fd3a4, 0xf2703c], [0xf26a4b, 0xfff1dc], [0xb79be6, 0xffd257], [0xffe9a8, 0x2c9c8f],
];
const BONES = [ // name, parent, pivot
  ['hull', null, [0, 0, 0]], ['crank', 'hull', [0, 0.27, 0.34]],
  ['pedalL', 'crank', [-0.155, 0.27, 0.34]], ['pedalR', 'crank', [0.155, 0.27, 0.34]],
  ['bars', 'hull', [0, 0.40, 0.50]], ['wheel', 'hull', [0, 0.05, -1.00]], ['flag', 'hull', [0, 0.92, -0.74]],
];
const BONE = Object.fromEntries(BONES.map(([n], i) => [n, i]));
const CRANK = 0.066, PIVOT = Object.fromEntries(BONES.map(([n, , p]) => [n, p]));
/** Where Mobu's rig origin sits, and how large he is beside his track size. */
export const RIDER = { y: 0.255, z: -0.10, scale: 0.7 };
/** The sled: how high its floor rides, how much wider it is, and Mobu inside it. */
export const SLED = { lift: 0.35, wide: 1.2, rider: { y: 0.32, z: -0.04, scale: 0.62 }, runner: 0.50, stride: 0.26 };
const rigUnits = (rider) => 1 / (rider.scale * 0.5); // metres → his canonical units

// ---------------------------------------------------------------- the mould
const box = (x, y, z, c, h, r) => {
  const a = Math.abs(x - c[0]) - h[0] + r, b = Math.abs(y - c[1]) - h[1] + r, d = Math.abs(z - c[2]) - h[2] + r;
  return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(d, 0)) + Math.min(Math.max(a, b, d), 0) - r;
};
const well = (x, y, z) => box(x, y, z, [0, 0.46, 0.02], [0.335, 0.36, 0.45], 0.15);
const hole = (x, y, z) => box(x / SLED.wide, y, z, [0, 0.30, -0.015], [0.335, 0.60, 0.385], 0.13); // right through the floor
const sledHull = (x, y, z) => hull(x, y, z, SLED.wide, hole);
function hull(x, y, z, wide = 1, opening = well) {
  const headX = x, side = Math.abs(x); x /= wide;
  const ax = Math.abs(x);
  let d = ellipsoid(x, y, z, [0, 0.09, -0.06], [0.545, 0.35, 0.86]);
  d = smin(d, ellipsoid(x, y, z, [0, 0.15, 0.46], [0.42, 0.34, 0.42]), 0.16);
  d = smin(d, capsule(x, y, z, [0, 0.26, -0.72], [0, 0.56, -1.03], 0.17, 0.045), 0.16);
  // wings in relief, with three feather tips
  let w = ellipsoid(ax, y, z, [0.475, 0.20, -0.16], [0.085, 0.145, 0.27]);
  for (const [y1, z1] of [[0.31, -0.62], [0.215, -0.585], [0.13, -0.50]]) w = smin(w, capsule(ax, y, z, [0.47, 0.20, -0.2], [0.405, y1, z1], 0.085, 0.042), 0.02);
  d = smin(d, w, 0.025);
  // cockpit, with a rolled coaming and low sides so the pedalling shows
  if (wide > 1) d = -smin(-d, y, 0.05); // the sled's flat floor
  d = -smin(-d, Math.min(opening(headX, y, z), capsule(x, y, z, [-1, 0.50, 0.10], [1, 0.50, 0.10], 0.19)), 0.035);
  // the figurehead: kept low, so nobody's face is hidden behind it
  const neck = capsule(headX, y, z, [0, 0.30, 0.70], [0, 0.49, 0.80], 0.155, 0.135);
  let head = ellipsoid(headX, y, z, [0, 0.545, 0.835], [0.182, 0.165, 0.18]);
  head = smin(head, ellipsoid(side, y, z, [0.085, 0.50, 0.885], [0.095, 0.085, 0.10]), 0.06);
  head = smin(head, capsule(headX, y, z, [0, 0.70, 0.82], [0, 0.745, 0.77], 0.024, 0.008), 0.045);
  return smin(d, smin(neck, head, 0.05), 0.09);
}
const bill = (x, y, z) => {
  let d = ellipsoid(x, y, z, [0, 0.525, 1.045], [0.092, 0.034, 0.125], 0.10);
  d = smin(d, ellipsoid(x, y, z, [0, 0.537, 1.125], [0.098, 0.021, 0.062], 0.26), 0.03);
  d = smin(d, ellipsoid(x, y, z, [0, 0.558, 0.995], [0.050, 0.044, 0.06]), 0.04);
  const lower = ellipsoid(x, y, z, [0, 0.489, 1.03], [0.078, 0.024, 0.115], 0.06);
  return Math.min(Math.max(d, -(y - 0.512 - 0.5 * Math.max(0, z - 1.07))), lower);
};
const headZ = (x, y) => { let lo = 0.8, hi = 1.3; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (hull(x, y, m) < 0) lo = m; else hi = m; } return lo; };

// ---------------------------------------------------------------- pieces
/** Any three.js geometry as a plain mesh. */
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler();
function solid(geometry, [x, y, z] = [0, 0, 0], [rx, ry, rz] = [0, 0, 0], [sx, sy, sz] = [1, 1, 1]) {
  geometry.applyMatrix4(M.compose(new THREE.Vector3(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
  const a = geometry.attributes, n = a.position.count;
  const out = { pos: [...a.position.array], nor: [...a.normal.array], idx: geometry.index ? [...geometry.index.array] : Array.from({ length: n }, (_, i) => i) };
  geometry.dispose();
  return out;
}
const tube = (points, r, seg, sides = 8) => solid(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), seg, r, sides));

const PAINT = { cream: 0xfff0d6, bill: 0xf5821e, ink: 0x17110f, white: 0xffffff, steel: 0xb9bfc4, rubber: 0x24211f, blush: 0xff8a7a, lamp: 0xffd9a0 };
/** Everything but the colours: [mesh, colour name, bone, roughness, metalness, glow]. */
const kits = new Map();
function kit(lod, sled) {
  const steps = kitWork(lod, sled);
  while (!kits.has(lod + 2 * sled)) steps.next();
  return kits.get(lod + 2 * sled);
}
const kitting = new Map(); // half-built ones: see prepareDuckBoats()
function kitWork(lod, sled) {
  const key = lod + 2 * sled;
  if (!kitting.has(key)) kitting.set(key, makeKit(lod, sled));
  return kitting.get(key);
}
function* makeKit(lod, sled) {
  const list = [], seg = lod ? 10 : 22;
  const add = (mesh, colour, bone = 'hull', rough = 0.2, metal = 0, glow = 0) => list.push([mesh, colour, bone, rough, metal, glow]);
  yield;
  const shell = sculpt(sled ? sledHull : hull, sled ? [-0.74, -0.06, -1.14] : [-0.62, -0.34, -1.14], [sled ? 0.74 : 0.62, 0.82, 1.10], lod ? 0.055 : 0.034);
  yield;
  // Paint lines are cut into the moulding, so they stay crisp at any distance.
  const inside = (x, y, z) => 0.012 - (sled ? hole : well)(x, y, z), sheer = (z) => 0.075 + 0.05 * z * z;
  const outside = cut(shell, (...p) => -inside(...p));
  add(cut(shell, inside), 'cream', 'hull', 0.42);
  add(cut(outside, (x, y, z) => y - sheer(z) - 0.022), 'body');
  add(cut(outside, (x, y, z) => 0.022 - Math.abs(y - sheer(z))), 'trim');
  add(cut(outside, (x, y, z) => sheer(z) - 0.022 - y), 'cream');
  yield;
  add(sculpt(bill, [-0.13, 0.44, 0.88], [0.13, 0.63, 1.24], lod ? 0.026 : 0.017), 'bill');
  for (const s of [-1, 1]) {
    const z = headZ(s * 0.088, 0.592);
    add(solid(new THREE.SphereGeometry(1, seg, seg), [s * 0.088, 0.592, z - 0.010], [-0.2, s * 0.42, 0], [0.036, 0.044, 0.022]), 'ink', 'hull', 0.08);
    add(solid(new THREE.SphereGeometry(1, 8, 6), [s * 0.088 - 0.010, 0.609, z + 0.009], [0, 0, 0], [0.011, 0.013, 0.006]), 'white', 'hull', 0.2);
    add(solid(new THREE.SphereGeometry(1, seg, 8), [s * 0.140, 0.520, headZ(s * 0.140, 0.520) - 0.006], [0, s * 0.85, 0], [0.032, 0.021, 0.012]), 'blush', 'hull', 0.3);
    add(solid(new THREE.SphereGeometry(1, 6, 5), [s * 0.022, 0.586, 1.028], [0.5, 0, 0], [0.006, 0.005, 0.012]), 'ink');
  }
  if (!sled) {
  yield;
  // bench, cushion and a low back that leaves his outfit in view
  const cushion = (x, y, z) => box(x, y, z, [0, 0.385, -0.17], [0.27, 0.045, 0.19], 0.04) + 0.006 * Math.cos(x * 58);
  const back = (x, y, z) => box(x, y - (z + 0.40) * -0.8, z, [0, 0.50, -0.40], [0.26, 0.11, 0.035], 0.034) + 0.005 * Math.cos(x * 58);
  const fine = lod ? 0.045 : 0.028;
  yield;
  add(sculpt(cushion, [-0.32, 0.30, -0.40], [0.32, 0.46, 0.06], fine), 'trim', 'hull', 0.6);
  yield;
  add(sculpt(back, [-0.32, 0.32, -0.52], [0.32, 0.68, -0.30], fine), 'trim', 'hull', 0.6);
  add(solid(new THREE.BoxGeometry(0.44, 0.24, 0.26), [0, 0.225, -0.18]), 'cream', 'hull', 0.4);
  yield;
  // steering column and bars that sweep back to his flippers
  add(tube([[0, 0.12, 0.42], [0, 0.40, 0.50]], 0.022, 2), 'steel', 'hull', 0.25, 1);
  add(tube([[0, 0.38, 0.495], [0, 0.60, 0.515], [0, 0.655, 0.50]], 0.017, 6), 'steel', 'bars', 0.25, 1);
  const bars = [[-0.468, 0.738, -0.05], [-0.478, 0.738, 0.09], [-0.40, 0.722, 0.31], [-0.20, 0.675, 0.46], [0, 0.655, 0.50], [0.20, 0.675, 0.46], [0.40, 0.722, 0.31], [0.478, 0.738, 0.09], [0.468, 0.738, -0.05]];
  add(tube(bars, 0.015, lod ? 18 : 40), 'steel', 'bars', 0.22, 1);
  for (const s of [-1, 1]) add(tube([[s * 0.466, 0.738, -0.07], [s * 0.478, 0.739, 0.08]], 0.025, 3, 10), 'rubber', 'bars', 0.75);
  add(solid(new THREE.SphereGeometry(0.034, seg, 10), [0.10, 0.70, 0.50], [0, 0, 0], [1, 0.8, 1]), 'brass', 'bars', 0.2, 1); // a bell
  yield;
  // cranks: axle, two arms, two pedals that stay level
  const [, cy, cz] = PIVOT.crank;
  add(tube([[-0.13, cy, cz], [0.13, cy, cz]], 0.016, 1), 'steel', 'crank', 0.3, 1);
  add(solid(new THREE.CylinderGeometry(0.05, 0.05, 0.02, seg), [0, cy, cz], [0, 0, Math.PI / 2]), 'trim', 'crank', 0.3);
  for (const s of [-1, 1]) {
    add(solid(new THREE.BoxGeometry(0.016, CRANK + 0.03, 0.026), [s * 0.10, cy + s * CRANK / 2, cz]), 'steel', 'crank', 0.3, 1);
    add(solid(new THREE.BoxGeometry(0.115, 0.022, 0.085), [s * 0.155, cy + s * CRANK, cz]), 'rubber', s < 0 ? 'pedalL' : 'pedalR', 0.8);
  }
  add(tube([[0, 0.08, cz], [0, cy, cz]], 0.024, 2), 'steel', 'hull', 0.35, 1);
  yield;
  // stern paddle wheel: two hoops, eight boards, half under water
  const [, wy, wz] = PIVOT.wheel, R = 0.20;
  for (const s of [-1, 1]) {
    add(solid(new THREE.TorusGeometry(R * 0.78, 0.012, 6, lod ? 14 : 28), [s * 0.17, wy, wz], [0, Math.PI / 2, 0]), 'steel', 'wheel', 0.3, 1);
    add(tube([[s * 0.21, 0.13, -0.70], [s * 0.21, wy + 0.01, wz]], 0.018, 2), 'steel', 'hull', 0.35, 1);
  }
  add(tube([[-0.22, wy, wz], [0.22, wy, wz]], 0.016, 1), 'steel', 'wheel', 0.3, 1);
  for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; add(solid(new THREE.BoxGeometry(0.35, 0.085, 0.014), [0, wy + Math.cos(a) * R * 0.80, wz + Math.sin(a) * R * 0.80], [a, 0, 0]), 'trim', 'wheel', 0.4); }
  } else {
    yield;
    // two runners that curl up at the bow, each on three posts
    const ice = -SLED.lift, soft = lod ? 16 : 40;
    for (const s of [-1, 1]) {
      const x = s * SLED.runner, line = [[x, ice + 0.045, -0.86], [x, ice + 0.034, -0.5], [x, ice + 0.034, 0.15], [x, ice + 0.036, 0.60], [x * 0.98, ice + 0.095, 0.88], [x * 0.92, ice + 0.24, 1.01], [x * 0.80, ice + 0.43, 0.95], [x * 0.62, ice + 0.48, 0.78]];
      add(tube(line, 0.026, soft, lod ? 6 : 10), 'trim', 'hull', 0.28);
      add(solid(new THREE.BoxGeometry(0.014, 0.032, 1.42), [x, ice + 0.016, -0.13]), 'steel', 'hull', 0.16, 1);
      for (const z of [-0.60, -0.08, 0.44]) add(tube([[x, ice + 0.04, z], [x * 0.93, 0.05, z * 0.94]], 0.021, 2), 'steel', 'hull', 0.3, 1);
    }
    for (const z of [-0.60, 0.52]) add(tube([[-SLED.runner, ice + 0.05, z], [0, ice + 0.075, z], [SLED.runner, ice + 0.05, z]], 0.014, 6), 'steel', 'hull', 0.3, 1);
    yield;
    // a saddle at the back of the hole to perch on, and a hoop to hold
    add(sculpt((x, y, z) => box(x, y, z, [0, 0.115, -0.335], [0.30, 0.045, 0.10], 0.04) + 0.006 * Math.cos(x * 58), [-0.35, 0.04, -0.47], [0.35, 0.19, -0.20], lod ? 0.045 : 0.028), 'trim', 'hull', 0.6);
    const hoop = [[-0.414, 0.398, 0.00], [-0.424, 0.398, 0.13], [-0.36, 0.41, 0.28], [-0.19, 0.44, 0.40], [0, 0.45, 0.43], [0.19, 0.44, 0.40], [0.36, 0.41, 0.28], [0.424, 0.398, 0.13], [0.414, 0.398, 0.00]];
    add(tube(hoop, 0.015, lod ? 18 : 40), 'steel', 'bars', 0.22, 1);
    for (const s of [-1, 1]) add(tube([[s * 0.413, 0.398, -0.02], [s * 0.424, 0.398, 0.11]], 0.024, 3, 10), 'rubber', 'bars', 0.75);
    add(tube([[0, 0.30, 0.50], [0, 0.45, 0.43]], 0.020, 2), 'steel', 'hull', 0.25, 1);
    yield;
    // dressed for it: a scarf about the neck and earmuffs
    const knit = (y, z, r, fat, tilt) => solid(new THREE.TorusGeometry(r, fat, 9, lod ? 20 : 34), [0, y, z], [Math.PI / 2 + tilt, 0, 0], [1, 1, 1.25]);
    add(knit(0.402, 0.775, 0.150, 0.046, -0.36), 'trim', 'hull', 0.92); add(knit(0.372, 0.768, 0.158, 0.038, -0.22), 'trim', 'hull', 0.92);
    for (const [x, l, a] of [[0.075, 0.20, 0.10], [0.125, 0.15, 0.24]]) { add(solid(new THREE.BoxGeometry(0.068, l, 0.026, 2, 5, 1), [x, 0.375 - l / 2, 0.930], [-0.10, 0.1, a]), 'trim', 'hull', 0.92); add(solid(new THREE.BoxGeometry(0.070, 0.030, 0.029), [x + a * 0.1, 0.375 - l * 0.72, 0.934], [-0.10, 0.1, a]), 'cream', 'hull', 0.92); }
    add(tube(Array.from({ length: 11 }, (_, i) => { const a = i / 10 * Math.PI; return [Math.cos(a) * 0.196, 0.55 + Math.sin(a) * 0.172, 0.805]; }), 0.013, lod ? 12 : 24, 6), 'steel', 'hull', 0.3, 1);
    for (const s of [-1, 1]) add(sculpt((x, y, z) => ellipsoid(x, y, z, [s * 0.200, 0.55, 0.805], [0.046, 0.074, 0.074]) + 0.004 * Math.sin(x * 130) * Math.sin(y * 120) * Math.sin(z * 125), [s * 0.2 - 0.07, 0.46, 0.71], [s * 0.2 + 0.07, 0.64, 0.90], lod ? 0.028 : 0.017), 'trim', 'hull', 0.92);
  }
  yield;
  // a pennant and a riding light, for the long evenings
  add(tube([[0, 0.30, -0.70], [0, 1.10, -0.74]], 0.009, 2, 6), 'steel', 'hull', 0.3, 1);
  add(solid(new THREE.SphereGeometry(0.034, seg, 10), [0, 1.125, -0.74]), 'lamp', 'hull', 0.25, 0, 1);
  add(solid(new THREE.ConeGeometry(0.044, 0.03, seg), [0, 1.168, -0.74]), 'steel', 'hull', 0.3, 1);
  const flag = new THREE.PlaneGeometry(0.30, 0.19, 10, 1), P = flag.attributes.position;
  for (let i = 0; i < P.count; i++) { const u = (P.getX(i) + 0.15) / 0.30; P.setXYZ(i, 0.035 * u * Math.sin(u * 5.5), 0.98 + P.getY(i) * (1 - 0.86 * u), -0.745 - u * 0.30); }
  flag.computeVertexNormals();
  add(solid(flag), 'trim', 'flag', 0.8);
  kits.set(lod + 2 * sled, list);
  return list;
}

const geometries = new Map(); // one per livery and detail: shared by every boat that wears it
function boatGeometry(livery, lod, sled) {
  const key = `${livery}/${lod}/${sled}`;
  if (geometries.has(key)) return geometries.get(key);
  const [body, trim] = LIVERIES[livery], colours = { ...PAINT, body, trim, brass: 0xe0a33a };
  const pos = [], nor = [], col = [], surf = [], si = [], sw = [], idx = [], c = new THREE.Color();
  for (const [mesh, colour, bone, rough, metal, glow] of kit(lod, sled)) {
    const start = pos.length / 3, n = mesh.pos.length / 3; c.set(colours[colour]);
    for (const v of mesh.pos) pos.push(v); for (const v of mesh.nor) nor.push(v); for (const i of mesh.idx) idx.push(start + i);
    for (let i = 0; i < n; i++) { col.push(c.r, c.g, c.b); surf.push(rough, metal, glow);  si.push(BONE[bone], 0, 0, 0); sw.push(1, 0, 0, 0); }
  }
  const g = new THREE.BufferGeometry(), set = (name, a, s) => g.setAttribute(name, new THREE.Float32BufferAttribute(a, s));
  set('position', pos, 3); set('normal', nor, 3); set('color', col, 3); set('surf', surf, 3); set('skinWeight', sw, 4);
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setIndex(idx);
  g.userData.shared = true;
  geometries.set(key, g);
  return g;
}

/** Mould the boats ahead of the first race on the water, in short turns. */
export function prepareDuckBoats(lod = 0, sled = season.winter ? 1 : 0) {
  return inSlices((function* () {
    if (!kits.has(lod + 2 * sled)) yield* kitWork(lod, sled);
    for (let livery = 0; livery < LIVERIES.length; livery++) { yield; boatGeometry(livery, lod, sled); }
  })(), 8);
}

/** The same boat for the back of a big field. */
function farBoat(livery, sled) {
  const key = `${livery}/far/${sled}`;
  if (!geometries.has(key)) {
    const g = boatGeometry(livery, 1, sled), A = g.attributes;
    const far = meshGeometry([clusterMesh([{ pos: A.position.array, nor: A.normal.array, col: A.color.array, surf: A.surf.array, surfSize: 3, si: A.skinIndex.array, sw: A.skinWeight.array, idx: g.index.array, cell: 0.032 }])]);
    far.userData.shared = true; geometries.set(key, far);
  }
  return geometries.get(key);
}
const ball = (x, y, z, rx, ry, rz) => new THREE.Matrix4().makeScale(rx, ry, rz).setPosition(x, y, z);
const HULL_SHADOW = [ball(0, 0.10, -0.04, 0.52, 0.32, 1.08), ball(0, 0.54, 0.86, 0.19, 0.24, 0.20), ball(0, 0.36, -0.98, 0.17, 0.22, 0.22)];

const SLED_SHADOW = [ball(0, 0.15, -0.04, 0.62, 0.16, 1.02), ball(0, 0.54, 0.86, 0.19, 0.24, 0.20), ball(-SLED.runner, 0.03 - SLED.lift, 0, 0.03, 0.03, 0.95), ball(SLED.runner, 0.03 - SLED.lift, 0, 0.03, 0.03, 0.95)];

let paint = null;
/** Gel coat: one glossy material for every boat, so a field compiles once. */
function gelcoat() {
  if (paint) return paint;
  paint = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const s = attribute('surf', 'vec3'), p = positionGeometry, base = attribute('color', 'vec3');
  const wear = noise(p.xz.mul(0.9).add(p.y.mul(0.7))).r.sub(0.5);
  // Splash-wet near the waterline, with a faint tide mark.
  const wet = season.winter ? float(0) : smoothstep(0.16, 0.02, p.y.add(wear.mul(0.10)));
  const colour = base.mul(wear.mul(0.10).add(1)).mul(mix(vec3(1), vec3(0.74, 0.78, 0.74), wet));
  paint.colorNode = vec4(colour, 1);
  paint.roughnessNode = mix(s.x.add(wear.mul(0.10)), float(0.08), wet.mul(0.7)).clamp(0.05, 1);
  paint.metalnessNode = s.y;
  paint.emissiveNode = colour.mul(lampLight(positionWorld, normalWorld)).add(vec3(1.0, 0.62, 0.28).mul(s.z).mul(dayUniforms.night.mul(5).add(0.12)));
  paint.userData.shared = true;
  return paint;
}

// ---------------------------------------------------------------- the craft
/** @param waterLevel mean height of the water it floats on
 *  @param lod 0 hero, 1 for big fields */
export function createDuckBoat({ seed = 1, lod = 0, costume = null, waterLevel = WATER_LEVEL, sled = season.winter } = {}) {
  sled = sled ? 1 : 0; const lift = sled ? SLED.lift : 0, RIDE = sled ? SLED.rider : RIDER, toRig = rigUnits(RIDE);
  const group = new THREE.Group(), craft = new THREE.Group();
  craft.rotation.order = 'YXZ'; group.add(craft);
  const bones = BONES.map(([name]) => { const b = new THREE.Bone(); b.name = name; return b; }), B = {};
  BONES.forEach(([name, parent, p], i) => {
    const at = parent ? PIVOT[parent] : [0, 0, 0];
    bones[i].position.set(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
    (parent ? bones[BONE[parent]] : craft).add(bones[i]); B[name] = bones[i];
  });
  // The pedals hang on the ends of their cranks.
  B.pedalL.position.y = -CRANK; B.pedalR.position.y = CRANK;
  const livery = (seed >>> 8) % LIVERIES.length;
  const mesh = new THREE.SkinnedMesh(boatGeometry(livery, lod, sled), gelcoat());
  mesh.name = 'duck-boat'; mesh.castShadow = mesh.receiveShadow = true;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.45, 0), 1.6);
  group.add(mesh);
  const inverse = BONES.map(([name, , p]) => new THREE.Matrix4().makeTranslation(-p[0], -(p[1] + (name === 'pedalL' ? -CRANK : name === 'pedalR' ? CRANK : 0)), -p[2]));
  mesh.bind(new THREE.Skeleton(bones, inverse), new THREE.Matrix4());

  let farMesh = null;
  function setFar(on) {
    if (on && !farMesh) { farMesh = new THREE.SkinnedMesh(farBoat(livery, sled), gelcoat()); farMesh.name = 'duck-boat-far'; farMesh.receiveShadow = true; farMesh.boundingSphere = mesh.boundingSphere; group.add(farMesh); farMesh.bind(mesh.skeleton, mesh.bindMatrix); }
    if (farMesh) farMesh.visible = on;
    mesh.visible = !on; rider.setFar(on);
  }
  const shadowParts = () => [...(sled ? SLED_SHADOW : HULL_SHADOW).map((local) => ({ bone: craft, local })), ...rider.shadowParts()];

  const rider = createMobu({ lod, costume, riding: true }), seat = new THREE.Group();
  seat.position.set(0, RIDE.y - lift, RIDE.z); seat.scale.setScalar(RIDE.scale); seat.add(rider.group); craft.add(seat);
  group.userData.livery = livery;

  let heading = 0, celebrating = false, last = null, surge = 0, steer = 0, turned = 0, before = null;
  // Where the sled touches the ice: two runners, and the feet that push it.
  const blades = [-1, 1].flatMap((side) => [{ side, x: side * SLED.runner, z: -0.4, press: 0.1, down: true }, { side, x: side * 0.14, z: 0, press: 0, down: false, scuff: true }]);
  const phase = (seed >>> 0) / 4294967296 * TAU, feet = [new THREE.Vector3(), new THREE.Vector3()];
  function animate(t, speed = 0, motion = {}) {
    const jumped = last === null || t < last || t - last > 0.5, dt = jumped ? 1 : t - last; last = t;
    const effort = clamp(speed, 0, 1), ease = (rate) => 1 - Math.exp(-dt * rate);
    const wave = waterAt(group.position.x, group.position.z, t, waterLevel);
    const s = Math.sin(heading), c = Math.cos(heading), along = wave.dx * s + wave.dz * c, across = wave.dx * c - wave.dz * s;
    const push = clamp(motion.acceleration || 0, -6, 6), victory = celebrating && speed <= 0.02;

    // Cranks are geared to the ground covered, with a floor so nobody sits idle
    // on the line: a slow warm-up turn, then real work.
    const distance = motion.distance;
    if (jumped) turned = distance !== undefined ? distance * 2.6 : phase;
    else turned += distance !== undefined && before !== null ? clamp(distance - before, 0, 1) * 2.6 : dt * speed * 9;
    before = distance ?? null;
    const phi = turned + phase + (effort < 0.02 ? Math.sin(t * 0.9 + phase) * 0.35 : 0);
    B.crank.rotation.x = phi; B.pedalL.rotation.x = B.pedalR.rotation.x = -phi;
    B.wheel.rotation.x = -phi * 1.5; // geared up, throwing water astern

    surge += (sstep(push, 0.5, 3) * effort - surge) * ease(4);
    steer += (clamp((motion.turn || 0) * 2.2, -0.5, 0.5) - steer) * ease(6);
    B.bars.rotation.y = steer * 0.6;
    const rock = Math.sin(phi) * (0.012 + 0.030 * effort); // each push rocks the boat
    group.rotation.y = heading;
    group.position.y = wave.height;
    craft.position.y = Math.sin(phi * 2) * effort * 0.007 + (victory ? Math.abs(Math.sin(t * 5.5)) * 0.022 : 0);
    craft.rotation.set(-along - effort * 0.040 - surge * 0.06 + Math.sin(phi * 2 + 0.7) * effort * 0.010,
      Math.sin(phi) * effort * 0.018, across + rock - (motion.turn || 0) * 0.40 + (victory ? Math.sin(t * 5.5) * 0.055 : 0));
    B.flag.rotation.set(0, Math.sin(t * (3 + effort * 7) + phase) * (0.35 - 0.15 * effort) + (1 - effort) * 0.5, 0.05 * Math.sin(t * 5.3 + phase));

    // Tell Mobu where his feet are, in his own units.
    for (const [i, side] of [[0, -1], [1, 1]]) {
      feet[i].set(side * 0.155, PIVOT.crank[1] + side * Math.cos(phi) * CRANK + 0.011 - RIDER.y, PIVOT.crank[2] + side * Math.sin(phi) * CRANK - RIDER.z).multiplyScalar(toRig);
    }
    if (sled) { // he runs through the floor: each foot sweeps back along the ice, then swings forward
      const run = turned * 1.35 + phase, going = sstep(effort, 0.01, 0.25), hop = victory ? Math.sin(t * 9) : 0, step = Math.sin(run * 2);
      for (const [i, side] of [[0, -1], [1, 1]]) {
        const a = run + (side < 0 ? Math.PI : 0), up = Math.max(0, -Math.sin(a)), toe = Math.max(0, -Math.cos(a)), y = going * up * 0.10 + Math.max(0, side * hop) * 0.07;
        feet[i].set(side * 0.135, y - RIDE.y, going * SLED.stride * Math.cos(a) - 0.01).multiplyScalar(toRig);
        const b = blades[i * 2 + 1]; b.z = RIDE.z + feet[i].z / toRig; b.down = going > 0.1 && up === 0 && toe > 0.4; b.press = toe * effort;
      }
      // The runners stay on the ice; the pushes come through as small tugs and a sway.
      craft.position.set(0, lift + (victory ? Math.abs(hop) * 0.03 : 0), step * 0.018 * going);
      craft.rotation.set((-surge * 0.012 + 0.004 * step) * going, Math.sin(run) * 0.030 * going - (motion.turn || 0) * 0.25, clamp(-(motion.turn || 0) * 0.05 + Math.sin(run) * 0.008 * going, -0.03, 0.03) + (victory ? hop * 0.02 : 0));
      rider.animate(t, speed, { ...motion, phase, ride: { feet, phi: run, steer, effort, surge, run: going } });
      return;
    }
    rider.animate(t, speed, { ...motion, phase, ride: { feet, phi, steer, effort, surge } });
  }
  animate(0, 0); last = null;
  return {
    group, animate, rider, setFar, shadowParts, rig: { bones: B, mesh },
    ...(sled ? { blades: () => blades, mouth: { y: 1.00, z: 0.28 } } : {}),
    setHeading: (h) => { heading = h; },
    setCelebrating: (on) => { celebrating = !!on; rider.setCelebrating(on); },
    setExpression: rider.setExpression,
  };
}

export const LAB = { sled: () => { const b = createDuckBoat({ seed: 1, waterLevel: 0, costume: costumeFromSeed(3, true) }); return { group: b.group, animate: (t) => b.animate(t, 0.8, { distance: t * 4 }) }; }, boats: () => {
  const all = new THREE.Group(), list = LIVERIES.map((_, i) => { const b = createDuckBoat({ seed: i * 256 + 1, waterLevel: 0 }); b.group.position.x = (i - 3.5) * 1.5; all.add(b.group); return b; });
  return { group: all, animate: (t) => list.forEach((b) => b.animate(t, 0.7)) };
} };
