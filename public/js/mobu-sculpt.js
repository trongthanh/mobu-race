// Mobu's skin: ONE continuous surface sculpted as a signed-distance field, then
// meshed with surface nets. Body, head, arms and legs melt into each other the
// way moulded vinyl does, so the character can bend without showing a joint.
//
// Everything here runs once per level of detail; the whole cast shares the result.
import * as THREE from 'three';
import {
  BODY_C, BODY_DOWN, BODY_UP, HIP_R, HEAD_Y, HEAD_R, LEG_X, EYE_X, EYE_Y,
  SHOULDER_X, SHOULDER_Y, ARM_OUT_ROT, ARM_UPPER, ARM_FORE, ARM_CURL, ARM_R,
} from './rig.js';

const { smoothstep, clamp } = THREE.MathUtils;

/** Skeleton bind pose, in canonical rig units. Order is the skin-index order. */
export const BONES = [
  ['hips', null, [0, 1.0, 0]],
  ['chest', 'hips', [0, 1.16, 0]],
  ['head', 'chest', [0, 2.02, -0.06]],
  ['armL', 'chest', [-SHOULDER_X, SHOULDER_Y, 0.02]],
  ['foreL', 'armL', null],
  ['armR', 'chest', [SHOULDER_X, SHOULDER_Y, 0.02]],
  ['foreR', 'armR', null],
  ['legL', null, [-LEG_X, 0.82, 0]],
  ['legR', null, [LEG_X, 0.82, 0]],
  ['footL', null, [-LEG_X, 0.14, 0]],
  ['footR', null, [LEG_X, 0.14, 0]],
  ['tufts', 'head', [0, 3.36, -0.08]],
];
export const BONE = Object.fromEntries(BONES.map(([name], i) => [name, i]));

const armDir = [Math.sin(ARM_OUT_ROT), -Math.cos(ARM_OUT_ROT)];
const foreDir = [Math.sin(ARM_OUT_ROT + ARM_CURL), -Math.cos(ARM_OUT_ROT + ARM_CURL)];
export const ELBOW = [SHOULDER_X + armDir[0] * ARM_UPPER, SHOULDER_Y + armDir[1] * ARM_UPPER, 0.05];
export const HAND = [ELBOW[0] + foreDir[0] * ARM_FORE, ELBOW[1] + foreDir[1] * ARM_FORE, 0.09];

// ------------------------------------------------------------ distance field
function smin(a, b, k) {
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return b + (a - b) * h - k * h * (1 - h);
}
function ellipsoidSDF(x, y, z, rx, ry, rz) {
  const k0 = Math.hypot(x / rx, y / ry, z / rz);
  if (k0 < 1e-4) return -Math.min(rx, ry, rz);
  return k0 * (k0 - 1) / Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
}
function capsuleSDF(px, py, pz, a, b, ra, rb) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const x = px - a[0], y = py - a[1], z = pz - a[2];
  const t = clamp((x * bx + y * by + z * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return Math.hypot(x - bx * t, y - by * t, z - bz * t) - (ra + (rb - ra) * t);
}
const SHOULDER_IN = [SHOULDER_X - 0.2, SHOULDER_Y + 0.0, 0.02];

function parts(x, y, z) {
  const ax = Math.abs(x);
  // torso: the garment-fitting egg, clipped where the shorts always cover it
  let torso = ellipsoidSDF(x, y - BODY_C, z, HIP_R, y < BODY_C ? BODY_DOWN : BODY_UP, HIP_R);
  torso = -smin(-torso, y - 0.86, 0.12);
  const head = ellipsoidSDF(x, y - HEAD_Y, z, HEAD_R, HEAD_R, HEAD_R);
  // flipper arm: fat at the ribs, a round mitten at the tip
  const upper = capsuleSDF(ax, y, z, SHOULDER_IN, ELBOW, ARM_R * 1.02, ARM_R * 0.93);
  const fore = capsuleSDF(ax, y, z, ELBOW, HAND, ARM_R * 0.93, ARM_R * 0.90);
  const arm = smin(upper, fore, 0.16);
  // leg: a stout column that flares into a flat, slightly forward foot
  const column = capsuleSDF(ax, y, z, [LEG_X, 0.95, -0.01], [LEG_X, 0.36, 0], 0.37, 0.375);
  const foot = ellipsoidSDF(ax - LEG_X, y - 0.19, z - 0.05, 0.415, 0.25, 0.46);
  let leg = smin(column, foot, 0.14);
  leg = -smin(-leg, y, 0.045); // flat sole with a soft edge
  return { torso, head, arm, leg };
}
function field(x, y, z) {
  const p = parts(x, y, z);
  // A tight blend at the neck keeps the moulded crease seen in the rear views;
  // the shoulder blend is generous, so the arm grows out of the ribs.
  let d = smin(p.torso, p.head, 0.09);
  d = smin(d, p.arm, 0.17);
  return smin(d, p.leg, 0.06);
}
/** Front surface depth at (x, y): features are seated on the sculpt, not guessed. */
export function faceZ(x, y) {
  let lo = 0, hi = 1.4;
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (field(x, y, m) < 0) lo = m; else hi = m; }
  return lo;
}
function gradient(x, y, z, out) {
  const e = 0.006;
  out.set(
    field(x + e, y, z) - field(x - e, y, z),
    field(x, y + e, z) - field(x, y - e, z),
    field(x, y, z + e) - field(x, y, z - e),
  ).multiplyScalar(1 / (2 * e));
  return out;
}

// ------------------------------------------------------------- surface nets
function mesh(cell) {
  const min = [-1.78, -0.07, -1.16], max = [1.78, 3.58, 1.16];
  const n = min.map((m, i) => Math.ceil((max[i] - m) / cell) + 1);
  const values = new Float32Array(n[0] * n[1] * n[2]);
  const at = (i, j, k) => i + n[0] * (j + n[1] * k);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    values[at(i, j, k)] = field(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
  }
  const id = new Int32Array(values.length).fill(-1), pos = [], index = [];
  const corners = [];
  for (let c = 0; c < 8; c++) corners.push([c & 1, c >> 1 & 1, c >> 2 & 1]);
  const edges = [];
  for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) {
    if (corners[a].reduce((s, v, i) => s + Math.abs(v - corners[b][i]), 0) === 1) edges.push([a, b]);
  }
  const g = new THREE.Vector3();
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    const v = corners.map(([a, b, c]) => values[at(i + a, j + b, k + c)]);
    let x = 0, y = 0, z = 0, count = 0;
    for (const [a, b] of edges) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]);
      x += corners[a][0] + (corners[b][0] - corners[a][0]) * t;
      y += corners[a][1] + (corners[b][1] - corners[a][1]) * t;
      z += corners[a][2] + (corners[b][2] - corners[a][2]) * t;
      count++;
    }
    if (!count) continue;
    x = min[0] + (i + x / count) * cell; y = min[1] + (j + y / count) * cell; z = min[2] + (k + z / count) * cell;
    // Newton steps pull the vertex exactly onto the sculpt.
    for (let s = 0; s < 3; s++) {
      const d = field(x, y, z); gradient(x, y, z, g);
      const l = Math.max(0.2, g.lengthSq());
      x -= g.x * d / l; y -= g.y * d / l; z -= g.z * d / l;
    }
    id[at(i, j, k)] = pos.length / 3;
    pos.push(x, Math.max(0, y), z);
  }
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c); else index.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
    const s = values[at(i, j, k)] < 0;
    if (s !== values[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
    if (s !== values[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s);
    if (s !== values[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
  }
  return { pos, index };
}

// ------------------------------------------------------------- skin weights
/** Four strongest [boneIndex, weight] influences for a rest-pose skin point. */
function skinWeights(x, y, z) {
  const p = parts(x, y, z), S = x < 0 ? 'L' : 'R', w = {};
  const core = Math.min(p.torso, p.head);
  const arm = smoothstep(core - p.arm, -0.07, 0.13);
  const leg = (1 - arm) * smoothstep(1.02 - y, 0, 0.34);
  const foot = leg * smoothstep(0.42 - y, 0, 0.24);
  const along = (Math.abs(x) - SHOULDER_X) * armDir[0] + (y - SHOULDER_Y) * armDir[1];
  const fore = arm * smoothstep(along, ARM_UPPER - 0.13, ARM_UPPER + 0.13);
  const rest = 1 - arm - leg;
  const head = rest * smoothstep(y, 1.84, 2.16);
  const chest = (rest - head) * smoothstep(y, 0.98, 1.42);
  w[`arm${S}`] = arm - fore; w[`fore${S}`] = fore;
  w[`leg${S}`] = leg - foot; w[`foot${S}`] = foot;
  w.head = head; w.chest = chest; w.hips = rest - head - chest;
  return w;
}
export function packWeights(w, skinIndex, skinWeight) {
  const list = Object.entries(w).filter(([, v]) => v > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = list.reduce((s, [, v]) => s + v, 0) || 1;
  for (let i = 0; i < 4; i++) {
    skinIndex.push(list[i] ? BONE[list[i][0]] : 0);
    skinWeight.push(list[i] ? list[i][1] / sum : 0);
  }
}

/** Garments reuse the body's own logic, so cloth bends with what is under it. */
export function garmentWeights(slot, x, y) {
  const S = x < 0 ? 'L' : 'R', O = x < 0 ? 'R' : 'L';
  if (slot === 'pants') {
    const leg = smoothstep(1.06 - y, 0, 0.5) * 0.86;
    const mix = 0.5 + 0.5 * smoothstep(Math.abs(x), 0, 0.2);
    return { hips: 1 - leg, [`leg${S}`]: leg * mix, [`leg${O}`]: leg * (1 - mix) };
  }
  if (slot === 'top') {
    const head = smoothstep(y, 1.9, 2.3) * 0.6;
    const chest = smoothstep(y, 0.96, 1.42);
    const leg = smoothstep(0.95 - y, 0, 0.5) * 0.4;
    return { head, chest: chest * (1 - head), hips: (1 - chest) * (1 - leg), [`leg${S}`]: (1 - chest) * leg };
  }
  return { head: 1 };
}

// ---------------------------------------------------------------- expression
export const SKIN_MORPHS = ['brow', 'cheek', 'puff', 'jaw'];
function skinMorph(name, x, y, z, normal, out) {
  const ax = Math.abs(x);
  let push = 0, drop = 0;
  if (z > 0.2 && y > 2.3) {
    if (name === 'brow') { // two heavy brows roll down over the eyes, pinched inward
      const line = EYE_Y + 0.105 + (ax - EYE_X) * 0.34;
      const m = Math.exp(-(((y - line) / 0.062) ** 2)) * Math.exp(-(((ax - EYE_X * 1.05) / 0.17) ** 2));
      push = 0.075 * m; drop = -0.035 * m;
    } else if (name === 'cheek') { // cheeks bunch up beneath smiling eyes
      push = 0.07 * Math.exp(-(((y - (EYE_Y - 0.19)) / 0.085) ** 2) - (((ax - 0.36) / 0.17) ** 2)); drop = push * 0.4;
    }
  }
  if (name === 'puff' && y > 1.0 && y < 2.0) push = 0.09 * Math.exp(-(((y - 1.45) / 0.3) ** 2)); // chest full of air
  if (name === 'jaw' && z > 0.1) { // hollow the face behind an open mouth
    const m = Math.exp(-((ax / 0.62) ** 4)) * smoothstep(y, 1.30, 1.62) * (1 - smoothstep(y, 2.42, 2.62));
    return out.set(0, 0, -0.42 * m * smoothstep(z, 0.1, 0.5));
  }
  return out.copy(normal).multiplyScalar(push).setY(normal.y * push + drop);
}

const cache = new Map();
/** Shared skin geometry. lod 0 = hero, 1 = large fields. */
export function mobuSkinGeometry(lod = 0) {
  if (cache.has(lod)) return cache.get(lod);
  const { pos, index } = mesh(lod ? 0.115 : 0.058);
  const count = pos.length / 3;
  const normal = new Float32Array(pos.length), skinIndex = [], skinWeight = [];
  const g = new THREE.Vector3(), m = new THREE.Vector3();
  const morphs = SKIN_MORPHS.map(() => new Float32Array(pos.length));
  for (let i = 0; i < count; i++) {
    const [x, y, z] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    gradient(x, y, z, g).normalize(); normal.set([g.x, g.y, g.z], i * 3);
    packWeights(skinWeights(x, y, z), skinIndex, skinWeight);
    SKIN_MORPHS.forEach((name, k) => { skinMorph(name, x, y, z, g, m); morphs[k].set([m.x, m.y, m.z], i * 3); });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  geo.setIndex(index);
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = morphs.map((a, i) => { const b = new THREE.BufferAttribute(a, 3); b.name = SKIN_MORPHS[i]; return b; });
  // Shading must follow the folds, so derive each target's normals from its shape.
  const scratch = new THREE.BufferGeometry(); scratch.setIndex(index);
  const normalsOf = (offset) => {
    const p = Float32Array.from(pos); if (offset) for (let i = 0; i < p.length; i++) p[i] += offset[i];
    scratch.setAttribute('position', new THREE.BufferAttribute(p, 3)); scratch.deleteAttribute('normal'); scratch.computeVertexNormals();
    return Float32Array.from(scratch.attributes.normal.array);
  };
  const base = normalsOf(null);
  geo.morphAttributes.normal = morphs.map((a) => { const nn = normalsOf(a); for (let i = 0; i < nn.length; i++) nn[i] -= base[i]; return new THREE.BufferAttribute(nn, 3); });
  geo.userData.shared = true;
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  cache.set(lod, geo);
  return geo;
}

/** Three crown tufts, authored in rig space so they can join the outfit batch. */
export function tuftGeometry() {
  const parts = [];
  for (const [x, z, h, splay] of [[-0.255, -0.02, 0.25, 0.3], [0, -0.1, 0.33, 0.02], [0.255, -0.02, 0.25, -0.3]]) {
    const geo = new THREE.SphereGeometry(1, 20, 16);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { // a soft lozenge, narrower where it roots
      const t = p.getY(i) * 0.5 + 0.5, w = 0.118 * (0.78 + 0.24 * t);
      p.setXYZ(i, p.getX(i) * w, (h * 0.5 + 0.12) * p.getY(i) + h * 0.5, p.getZ(i) * w);
    }
    const e = new THREE.Euler(-0.26, 0, splay, 'ZXY');
    geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(e).setPosition(x, 3.37 - Math.abs(x) * 0.17, z));
    geo.computeVertexNormals();
    parts.push(geo);
  }
  return parts;
}
