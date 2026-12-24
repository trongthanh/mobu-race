// What people put out in the snow: a decorated fir, snowmen, a sleigh of
// parcels, candy canes, and the little banks that edge the skating rink.
import * as THREE from 'three/webgpu';
import { Bake, rng, deform, drift, mound, garland, ribbon } from './props.js';
import { SNOW } from '../engine/season.js';

const white = () => new THREE.Color(...SNOW), V = (...a) => new THREE.Vector3(...a);
const lerp = THREE.MathUtils.lerp;
const packed = (r, seed, wide = 24) => { // a ball rolled by hand
  const g = new THREE.SphereGeometry(r, wide, Math.round(wide * 0.7));
  return deform(g, (v) => { const n = Math.sin(v.x / r * 3.1 + seed) * Math.sin(v.y / r * 2.7 + seed * 2) * Math.sin(v.z / r * 3.7); v.multiplyScalar(1 + 0.035 * n + 0.010 * Math.sin(v.x / r * 11 + v.y / r * 9)); });
};

/** Lights, baubles, tinsel and a star for the pine in vegetation.js (4.55 tall). */
export function createTreeTrim({ scale = 1, seed = 5 } = {}) {
  const b = new Bake(seed, scale), rand = rng(seed);
  const reach = (y) => lerp(1.36, 0.16, Math.max(0, Math.min(1, (y - 0.75) / 3.45)) ** 0.95);
  const spiral = (turns, n, phase, out = 1) => Array.from({ length: n }, (_, i) => { const u = i / (n - 1), y = lerp(0.78, 4.15, u), a = u * turns * Math.PI * 2 + phase, r = reach(y) * out; return [Math.sin(a) * r, y - 0.05 + 0.05 * Math.sin(a * 6), Math.cos(a) * r]; });
  const bulbs = [0xffb347, 0xffc46b, 0xff5a3c, 0xffd08a, 0x58c4ff, 0x86e07c];
  spiral(9, 210, 0).forEach((p, i) => b.add('bulb', new THREE.SphereGeometry(0.030, 7, 5), bulbs[i % bulbs.length], { p }));
  b.add('gloss', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spiral(6, 90, 1.5, 0.98).map((p) => V(...p))), 260, 0.020, 5), 0xd8a537);
  const colours = [0xb4202a, 0xd9a02f, 0xb4202a, 0xe8eef2, 0x2d6fa8];
  for (let i = 0; i < 58; i++) {
    const y = lerp(0.8, 3.9, (i + rand() * 0.8) / 58), a = i * 2.39996, r = reach(y) * 0.99, s = lerp(0.085, 0.05, y / 4);
    b.add('gloss', new THREE.SphereGeometry(s, 14, 10), colours[i % colours.length], { p: [Math.sin(a) * r, y - 0.09, Math.cos(a) * r] });
    b.add('gloss', new THREE.CylinderGeometry(s * 0.2, s * 0.2, s * 0.3, 7), 0xd9a02f, { p: [Math.sin(a) * r, y - 0.09 + s * 1.05, Math.cos(a) * r] });
  }
  const star = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, r = i % 2 ? 0.11 : 0.27; star[i ? 'lineTo' : 'moveTo'](Math.sin(a) * r, Math.cos(a) * r); } star.closePath();
  b.add('bulb', new THREE.ExtrudeGeometry(star, { depth: 0.03, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.035, bevelSegments: 2 }), 0xffc24a, { p: [0, 4.78, -0.02] });
  // parcels round the foot
  for (let i = 0; i < 9; i++) { const a = i / 9 * 6.283 + rand() * 0.4, r = 0.95 + rand() * 0.45; parcel(b, rand, Math.sin(a) * r, 0, Math.cos(a) * r, 0.24 + rand() * 0.2, rand() * 3); }
  const group = b.build(); group.name = 'tree-trim'; return { group };
}

const WRAPS = [[0xb4202a, 0xf0e6cf], [0x23563a, 0xd9a441], [0x2d6fa8, 0xf0f4f7], [0xe9e2d0, 0xb4202a], [0x6d3f86, 0xe3bd5a]];
function parcel(b, rand, x, y, z, s, yaw) {
  const [paper, tie] = WRAPS[Math.floor(rand() * WRAPS.length)], h = s * (0.6 + rand() * 0.5), w = s * (0.85 + rand() * 0.4), c = Math.cos(yaw), k = Math.sin(yaw);
  b.box('matte', paper, w, h, s, x, y + h / 2, z, 0, yaw, 0, 0.012);
  b.box('gloss', tie, w * 1.012, h * 1.012, s * 0.13, x, y + h / 2, z, 0, yaw, 0, 0.004);
  b.box('gloss', tie, w * 0.13, h * 1.012, s * 1.012, x, y + h / 2, z, 0, yaw, 0, 0.004);
  for (const e of [-1, 1]) b.add('gloss', new THREE.TorusGeometry(s * 0.12, s * 0.028, 5, 12).scale(1.2, 0.8, 1), tie, { p: [x + e * s * 0.12 * c, y + h + s * 0.07, z - e * s * 0.12 * k], r: [0, yaw, e * 0.4] });
}

export function createSnowman({ seed = 1, scarf = 0xb3252c, hat = 'top' } = {}) {
  const b = new Bake(seed), rand = rng(seed * 31 + 2), coal = 0x15161a;
  b.add('snow', packed(0.46, seed), white(), { p: [0, 0.38, 0] });
  b.add('snow', packed(0.335, seed + 3), white(), { p: [0, 0.99, 0] });
  b.add('snow', packed(0.245, seed + 5), white(), { p: [0, 1.46, 0] });
  b.add('snow', mound(0.72, 0.13, rand), white(), { p: [0, 0.05, 0] });
  for (const s of [-1, 1]) {
    b.add('matte', new THREE.SphereGeometry(0.029, 8, 6), coal, { p: [s * 0.083, 1.53, 0.225] });
    // stick arms with three twigs
    const from = [s * 0.29, 1.08, 0.02], to = [s * 0.74, 1.34 + s * 0.10, 0.12]; b.rod('bark', 0x4a3323, from, to, 0.020, 0.012, 6);
    for (const [dy, dz] of [[0.12, 0.05], [0.03, 0.11], [0.09, -0.08]]) b.rod('bark', 0x4a3323, to, [to[0] + s * 0.11, to[1] + dy, to[2] + dz], 0.010, 0.005, 5);
  }
  b.add('matte', new THREE.ConeGeometry(0.036, 0.25, 10).rotateX(Math.PI / 2), 0xe06a1d, { p: [0, 1.465, 0.345], r: [0.08, 0, 0] });
  for (let i = 0; i < 6; i++) { const a = (i - 2.5) * 0.21; b.add('matte', new THREE.SphereGeometry(0.016, 7, 5), coal, { p: [Math.sin(a) * 0.225, 1.375 + 0.045 * (a * a) * 4, Math.cos(a) * 0.225] }); }
  for (const y of [0.90, 1.02, 1.14]) b.add('matte', new THREE.SphereGeometry(0.030, 8, 6), coal, { p: [0, y, Math.sqrt(Math.max(0, 0.335 ** 2 - (y - 0.99) ** 2)) + 0.004] });
  // knitted scarf, with a tail that hangs down in front
  b.add('cloth', new THREE.TorusGeometry(0.215, 0.066, 10, 26).scale(1, 1, 0.75), scarf, { p: [0, 1.265, 0], r: [Math.PI / 2 + 0.06, 0, 0] });
  for (let i = 0; i < 7; i++) b.box('cloth', i % 2 ? 0xf0e8d8 : scarf, 0.125, 0.068, 0.035, 0.135, 1.215 - i * 0.063, 0.262 + 0.075 * Math.sin(Math.min(1, i / 3.4) * 1.57), 0.10, 0.4, 0.06, 0.012);
  if (hat === 'top') {
    b.add('matte', new THREE.CylinderGeometry(0.265, 0.265, 0.025, 26), 0x23242b, { p: [0, 1.645, -0.02], r: [-0.10, 0, 0.06] });
    b.add('matte', new THREE.CylinderGeometry(0.178, 0.165, 0.27, 24), 0x23242b, { p: [-0.008, 1.785, -0.035], r: [-0.10, 0, 0.06] });
    b.add('gloss', new THREE.CylinderGeometry(0.171, 0.170, 0.055, 24), scarf, { p: [0, 1.69, -0.024], r: [-0.10, 0, 0.06] });
    b.add('snow', drift(0.31, 0.07, 0.31, rand), white(), { p: [-0.016, 1.945, -0.05] });
  } else {
    b.add('cloth', new THREE.SphereGeometry(0.262, 22, 10, 0, 6.2832, 0, 1.25), scarf, { p: [0, 1.50, -0.012] });
    b.add('cloth', new THREE.TorusGeometry(0.245, 0.045, 8, 24), 0xf0e8d8, { p: [0, 1.60, -0.012], r: [Math.PI / 2, 0, 0] });
    b.add('snow', packed(0.075, 2, 12), 0xf0e8d8, { p: [0, 1.80, -0.012] });
  }
  const group = b.build(); group.name = 'snowman'; return { group };
}

/** A red sleigh with its load; nose towards +X. */
export function createSleigh({ seed = 6 } = {}) {
  const b = new Bake(seed), rand = rng(seed + 9), red = 0x9c1f26, gold = 0xd8a441;
  const curve = (pts, r, key, col, seg = 30) => b.add(key, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => V(...p))), seg, r, 7), col);
  for (const s of [-1, 1]) {
    curve([[-1.15, 0.06, s * 0.42], [-0.4, 0.03, s * 0.42], [0.7, 0.04, s * 0.42], [1.12, 0.20, s * 0.42], [1.24, 0.48, s * 0.42], [1.08, 0.62, s * 0.42], [0.95, 0.50, s * 0.42]], 0.028, 'gloss', gold);
    for (const x of [-0.75, 0.0, 0.62]) b.rod('gloss', gold, [x, 0.05, s * 0.42], [x * 0.94, 0.36, s * 0.36], 0.020);
    // sides: a swept profile, extruded
    const side = new THREE.Shape(); side.moveTo(-1.02, 0.36); side.lineTo(0.62, 0.36); side.quadraticCurveTo(1.02, 0.42, 1.05, 0.86); side.quadraticCurveTo(0.86, 0.66, 0.52, 0.66); side.quadraticCurveTo(-0.10, 0.62, -0.36, 0.84); side.quadraticCurveTo(-0.62, 1.16, -1.16, 1.20); side.quadraticCurveTo(-1.22, 0.70, -1.02, 0.36);
    b.add('gloss', new THREE.ExtrudeGeometry(side, { depth: 0.05, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2, curveSegments: 14 }), red, { p: [0, 0, s * 0.40 - 0.025] });
    curve([[1.05, 0.88, s * 0.40], [0.84, 0.69, s * 0.40], [0.50, 0.68, s * 0.40], [-0.08, 0.64, s * 0.40], [-0.38, 0.86, s * 0.40], [-0.66, 1.17, s * 0.40], [-1.18, 1.22, s * 0.40]], 0.024, 'gloss', gold);
  }
  b.box('wood', 0x6d4528, 1.72, 0.06, 0.80, -0.20, 0.385, 0);
  b.box('gloss', red, 0.06, 0.84, 0.80, -1.09, 0.78, 0, 0, 0, 0.10); b.box('gloss', red, 0.06, 0.52, 0.80, 0.92, 0.60, 0, 0, 0, -0.42);
  for (let i = 0; i < 11; i++) parcel(b, rand, -0.72 + (i % 4) * 0.38 + rand() * 0.06, 0.41 + Math.floor(i / 4) * 0.27, (rand() - 0.5) * 0.36, 0.30 + rand() * 0.12, rand() * 3);
  garland(b, rand, Array.from({ length: 16 }, (_, i) => [-1.13, 1.23, (i / 15 - 0.5) * 0.86]), 0.065, 3);
  ribbon(b, 0, 0, 0, 1.2);
  const group = b.build(); group.name = 'sleigh'; return { group };
}

/** A candy cane as tall as Mobu's shoulder. */
export function createCandyCane({ height = 1.05, seed = 2 } = {}) {
  const b = new Bake(seed), r = 0.052, top = height - 0.17, N = 60, rings = [];
  for (let i = 0; i <= N; i++) { const l = i / N * (top + 0.17 * Math.PI * 1.05); rings.push(l < top ? [0, l, 0, 0] : [0.17 - 0.17 * Math.cos((l - top) / 0.17), top + 0.17 * Math.sin((l - top) / 0.17), 0, (l - top) / 0.17]); }
  const pos = [], nor = [], idx = [], col = [], sides = 14, a = new THREE.Color(0xf2f4f4), c = new THREE.Color(0xc01f2b);
  rings.forEach(([x, y, , bend], i) => { for (let j = 0; j <= sides; j++) {
    const t = j / sides * 6.2832, n = [-Math.cos(t) * Math.cos(bend), Math.cos(t) * Math.sin(bend), Math.sin(t)], l = i / N * (top + 0.56);
    pos.push(x + n[0] * r, y + n[1] * r, n[2] * r); nor.push(...n);
    const k = ((l * 4.4 + t / 6.2832) % 1 + 1) % 1 < 0.46 ? c : a; col.push(k.r, k.g, k.b);
  } });
  for (let i = 0; i < N; i++) for (let j = 0; j < sides; j++) { const p = i * (sides + 1) + j, q = p + sides + 1; idx.push(p, p + 1, q, p + 1, q + 1, q); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); g.setIndex(idx);
  b.add('gloss', g, null, { uv: 'keep' });
  b.add('gloss', new THREE.SphereGeometry(r, 12, 8), 0xf2f4f4, { p: [rings[N][0], rings[N][1], 0] });
  ribbon(b, 0, top * 0.70, r + 0.012, 0.85, 0x23563a);
  b.add('snow', mound(0.24, 0.11, rng(seed)), white(), { p: [0, 0.03, 0] });
  const group = b.build(); group.name = 'candy-cane'; return { group };
}

/** One shovelful of the bank that edges the rink. */
export function createBerm() {
  const b = new Bake(3), g = new THREE.SphereGeometry(1, 26, 12, 0, 6.2832, 0, 1.75);
  deform(g, (v) => { const n = Math.sin(v.x * 3.3) * Math.sin(v.z * 3.9 + 1) * 0.14 + Math.sin(v.x * 5.2 + v.z * 4.4) * 0.05; v.set(v.x * 0.62 * (1 + n), v.y * 0.17 * (1 + n * 2.2), v.z * 0.36 * (1 + n)); });
  b.add('snow', g, white()); const group = b.build(); group.name = 'berm'; return { group };
}
/** A fir top stuck in the snow, the old way to mark a road across ice. */
export function createMarker({ seed = 8 } = {}) {
  const b = new Bake(seed), rand = rng(seed);
  b.rod('bark', 0x4a3323, [0, 0, 0], [0, 0.55, 0], 0.014, 0.006, 5);
  for (let t = 0; t < 5; t++) for (let i = 0; i < 6; i++) { const y = 0.14 + t * 0.10, r = 0.17 * (1 - t / 5.6), a = i / 6 * 6.283 + t; b.add('matte', new THREE.ConeGeometry(0.036, r * 1.25, 4), [0x1f4527, 0x2a5630, 0x356338][Math.floor(rand() * 3)], { p: [Math.sin(a) * r * 0.55, y - 0.015, Math.cos(a) * r * 0.55], r: [Math.cos(a) * 1.85, 0, -Math.sin(a) * 1.85] }); }
  const group = b.build(); group.name = 'marker'; return { group };
}

export const LAB = {
  trim: () => createTreeTrim(), snowman: () => createSnowman(), snowgirl: () => createSnowman({ seed: 4, scarf: 0x2d6fa8, hat: 'wool' }),
  sleigh: () => createSleigh(), cane: () => createCandyCane(), berm: () => createBerm(), marker: () => createMarker(),
};
