// Mobu's body: the product model, prepared for acting.
//
// `assets/models/mobu.glb` is rebuilt from ref/optimized-model-10-6k.glb by
// scripts/bake-mobu.mjs, which makes it symmetric, irons out the optimiser's lumps
// and measures his silhouette. This module does the rest, once per level of detail:
//   - the smile groove is cut open, with a mouth and tongue behind it;
//   - every point gets bone weights and, around the face, expression shapes;
//   - shorts and tufts are built as separate pieces, and `FIT` tells the wardrobe
//     how to cut clothes to THIS body.
import * as THREE from 'three';
import { MOBU_PALETTE } from './rig.js';
import { inSlices } from './engine/slices.js';
import { HEAD, EYES, ARM, SHOULDER, WAIST, HEM, CORNER, smileLine, armWeight, lipReach } from './mobu-landmarks.js';

export { HEAD, EYES, ARM, smileLine };

const { smoothstep, clamp, lerp } = THREE.MathUtils;

// ---------------------------------------------------------------- the file
async function readModel() {
  const url = new URL('../assets/models/mobu.glb', import.meta.url);
  if (url.protocol === 'file:') { // headless checks
    const { readFile } = await import('node:fs/promises');
    const b = await readFile(url);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Mobu's model did not load (${response.status})`);
  return response.arrayBuffer();
}
/** Just enough glTF for the file our own script writes: tightly packed meshes. */
function parseModel(buffer) {
  const view = new DataView(buffer), jsonLength = view.getUint32(12, true), bin = 28 + jsonLength;
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
  const read = (id, Type, size) => { const a = json.accessors[id]; return new Type(buffer, bin + json.bufferViews[a.bufferView].byteOffset, a.count * size); };
  return {
    silhouette: json.asset.extras.silhouette, lipEdge: json.asset.extras.lipEdge,
    levels: json.meshes.map(({ primitives: [{ attributes, indices }] }) => ({ position: read(attributes.POSITION, Float32Array, 3), index: read(indices, Uint16Array, 1) })),
  };
}
const SOURCE = parseModel(await readModel());

/** Skeleton bind pose; the order is the skin-index order. */
export const BONES = [
  ['hips', null, [0, 1.0, 0]],
  ['chest', 'hips', [0, 1.16, 0]],
  ['head', 'chest', [0, 2.02, -0.04]],
  ['armL', 'chest', [-SHOULDER[0], SHOULDER[1], SHOULDER[2]]],
  ['foreL', 'armL', null],
  ['armR', 'chest', SHOULDER],
  ['foreR', 'armR', null],
  ['legL', null, [-0.5, 0.82, 0.02]],
  ['legR', null, [0.5, 0.82, 0.02]],
  ['footL', null, [-0.5, 0.14, 0.02]],
  ['footR', null, [0.5, 0.14, 0.02]],
  ['tufts', 'head', [0, 3.36, 0]],
  ['lips', 'head', [0, 2.35, 0.45]],
];
export const BONE = Object.fromEntries(BONES.map(([name], i) => [name, i]));

// ---------------------------------------------------------------- the fit
// The silhouette clothes are cut from: radius about the body axis, measured by the
// bake script with arms and lips taken away. One half is stored; he is symmetric.
const { y0: Y0, dy: DY, rows: TABLE } = SOURCE.silhouette;
function radius(y, th = 0) {
  const r = clamp((y - Y0) / DY, 0, TABLE.length - 1.001), i = Math.floor(r), half = TABLE[0].length - 1;
  const k = Math.min(half - 1e-6, Math.abs(Math.atan2(Math.sin(th), Math.cos(th))) / Math.PI * half), j = Math.floor(k);
  const row = (q) => lerp(TABLE[q][j], TABLE[q][j + 1], k - j);
  return lerp(row(i), row(i + 1), r - i);
}

/** > 0 on the lips, 0 along the smooth curve that bounds them. */
export const lipness = (x, y, z) => (z < 0 || y < 1.4 ? -1 : lipReach(SOURCE.lipEdge, x, y, z));
// Cheeks give with the lips; the chest under the lower lip stays put.
const lipWeight = (l, y) => lerp(smoothstep(l, -0.10, 0.12), smoothstep(l, -0.12, 0.03), smoothstep(y, 2.0, 2.3));

// ---------------------------------------------------------------- mesh tools
/** Split triangles so that edges run along level(p) = 0. Vertices already close
 *  to the line are moved onto it instead, which avoids slivers. */
function score(P, index, level, inside, snap) { // `level` must be y minus something
  const v = P.map((p) => { const l = level(p); if (inside(p) && Math.abs(l) < snap) { p[1] -= l; return 0; } return l; });
  const cuts = new Map(), out = [], outside = [];
  const cut = (a, b) => {
    const e = a < b ? a * 1e5 + b : b * 1e5 + a;
    if (!cuts.has(e)) { const t = v[a] / (v[a] - v[b]); const m = P[a].map((x, k) => lerp(x, P[b][k], t)); m[1] -= level(m); P.push(m); v.push(0); cuts.set(e, P.length - 1); }
    return cuts.get(e);
  };
  for (let i = 0; i < index.length; i += 3) {
    const t = [index[i], index[i + 1], index[i + 2]], s = t.map((j) => Math.sign(v[j]));
    if (!(s.includes(1) && s.includes(-1)) || !t.every((j) => inside(P[j]))) { outside.push(t); continue; }
    if (s.includes(0)) {
      const k = s.indexOf(0), [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]], m = cut(b, c);
      out.push(a, b, m, a, m, c);
    } else {
      const k = s.findIndex((x, j) => x !== s[(j + 1) % 3] && x !== s[(j + 2) % 3]);
      const [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]], m = cut(a, b), n = cut(a, c);
      out.push(a, m, n, m, b, c, m, c, n);
    }
  }
  while (outside.length) { // uncut triangles still take on the points added to a shared edge
    const t = outside.pop(), k = [0, 1, 2].find((q) => cuts.has(Math.min(t[q], t[(q + 1) % 3]) * 1e5 + Math.max(t[q], t[(q + 1) % 3])));
    if (k === undefined) { out.push(...t); continue; }
    const [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]], m = cut(a, b);
    outside.push([a, m, c], [m, b, c]);
  }
  return out;
}
function normalsOf(P, index, weld = null) {
  const n = P.map(() => [0, 0, 0]), at = (i) => (weld ? weld[i] : i);
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [P[index[i]], P[index[i + 1]], P[index[i + 2]]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const f = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (let k = 0; k < 3; k++) { const q = n[at(index[i + k])]; q[0] += f[0]; q[1] += f[1]; q[2] += f[2]; }
  }
  return P.map((_, i) => { const q = n[at(i)], l = Math.hypot(...q) || 1; return [q[0] / l, q[1] / l, q[2] / l]; });
}
function geometryOf(P, N, index) { // keeps only the vertices in use
  const map = new Map(), used = [];
  const idx = index.map((i) => { if (!map.has(i)) { map.set(i, used.length); used.push(i); } return map.get(i); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(used.flatMap((i) => P[i]), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(used.flatMap((i) => N[i]), 3));
  g.setIndex(idx); g.userData.shared = true;
  return { g, used };
}

// ---------------------------------------------------------------- weights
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
    const leg = smoothstep(1.06 - y, 0, 0.5) * 0.62;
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
function bodyWeights(x, y, z, lip) {
  const S = x < 0 ? 'L' : 'R', arm = armWeight(x, y, z) * (1 - lip), rest0 = 1 - arm;
  const along = (Math.abs(x) - SHOULDER[0]) * Math.sin(ARM.out) - (y - SHOULDER[1]) * Math.cos(ARM.out);
  const fore = arm * smoothstep(along, ARM.upper - 0.14, ARM.upper + 0.14);
  const leg = rest0 * smoothstep(1.02 - y, 0, 0.34), foot = leg * smoothstep(0.42 - y, 0, 0.24);
  const rest = rest0 - leg, skull = rest * Math.max(lip, smoothstep(y, 1.84, 2.16));
  const chest = (rest - skull) * smoothstep(y, 0.98, 1.42);
  return {
    [`arm${S}`]: arm - fore, [`fore${S}`]: fore, [`leg${S}`]: leg - foot, [`foot${S}`]: foot,
    lips: skull * lip, head: skull * (1 - lip), chest, hips: rest - skull - chest,
  };
}

// ---------------------------------------------------------------- expression
export const MOUTH_MORPHS = ['smile', 'open', 'pucker', 'frown', 'smirkL', 'smirkR', 'grit', 'puff', 'worry', 'laugh', 'joy', 'gasp'];
export const SKIN_MORPHS = ['brow', 'cheek'];
export const FACE_MORPHS = [...MOUTH_MORPHS, ...SKIN_MORPHS];
/** Whole mouths, each sculpted as one shape so its shading is exact. Lips are described
 *  as rings around the smile line; every sculpt says what those rings become. The hole
 *  reaches `a` sideways, `up` and `down`, the lips are `side` and `fat` thick around it, and
 *  the mouth line runs through y with a `bend` (> 0 smiles) that levels out at the cheeks.
 *  `over` and `under` fill each lip out from an ellipse (0) towards a rounded box. */
const SCULPTS = {
  frown: { a: 0.56, up: 0, down: 0, side: 0.36, fat: 0.40, y: 2.36, bend: -0.72, level: 1, over: 0.2, under: 0.5, z: 0.03 },
  worry: { a: 0.46, up: 0.07, down: 0.09, side: 0.42, fat: 0.38, y: 2.30, bend: -0.50, level: 1, over: 0.3, under: 0.5, z: 0.04 },
  laugh: { a: 0.68, up: 0.12, down: 0.48, side: 0.36, fat: 0.36, y: 2.22, bend: 0.44, level: 0.9, over: 0.35, under: 0.5, z: 0 },
  joy: { a: 0.60, up: 0.10, down: 0.33, side: 0.38, fat: 0.37, y: 2.23, bend: 0.48, level: 0.9, over: 0.35, under: 0.5, z: 0 },
  gasp: { a: 0.40, up: 0.26, down: 0.36, side: 0.42, fat: 0.36, y: 2.14, bend: 0.03, level: 0, over: 0, under: 0.05, z: 0.06 },
};
/** Elliptic coordinates about a closed smile that ends at x = ±c: how far out (0 on the line), and which way. */
function ringOf(c, x, y) {
  const ax = Math.abs(x), h = y - smileLine(ax), d = ax * ax + h * h - c * c;
  const out = Math.sqrt(Math.max(0, d + Math.hypot(d, 2 * c * h)) / 2) / c, cos = Math.min(1, ax / (c * Math.hypot(1, out)));
  return { out, cos, sin: Math.sqrt(1 - cos * cos) * Math.sign(h), h };
}
/** How far out the resting lips reach in each direction: a smooth fit to their outline. */
function outlineOf(c) {
  const N = 40, TERMS = 12, far = new Array(N + 1).fill(0), P = SOURCE.levels[0].position;
  for (let i = 0; i < P.length; i += 3) if (lipness(P[i], P[i + 1], P[i + 2]) > 0) {
    const { out, cos, sin } = ringOf(c, P[i], P[i + 1]), k = Math.round((Math.atan2(sin, cos) / Math.PI + 0.5) * N); far[k] = Math.max(far[k], out);
  }
  for (let k = 1; k < N; k++) if (!far[k]) far[k] = (far[k - 1] + far[k + 1]) / 2;
  const terms = Array.from({ length: TERMS }, (_, q) => far.reduce((s, v, k) => s + v * Math.cos(q * k / N * Math.PI) * (k % N ? 1 : 0.5), 0) * (q ? 2 : 1) / N);
  return (cos, sin) => { const w = Math.atan2(sin, cos) + Math.PI / 2; return terms.reduce((s, v, q) => s + v * Math.cos(q * w), 0); };
}
function sculpt({ a, up, down, side, fat, y: mid, bend, level, over, under, z }, x, y, half, { c, outline, filled }) {
  const ax = Math.abs(x), ring = ringOf(c, x, y), { cos, h } = ring, sin = Math.abs(h) < 1e-6 ? Math.sqrt(1 - cos * cos) * half : ring.sin;
  const far = ring.out / outline(cos, sin), t = far < 0.88 ? far : 0.88 + 0.12 * Math.tanh((far - 0.88) / 0.12), X = cos * (a + side * t);
  const full = sin > 0 ? over : under, tall = sin * (1 + full) / Math.sqrt(1 + full * (2 + full) * sin * sin) * ((sin > 0 ? up : down) + fat * t);
  const open = Math.min(1, (up + down) / 0.3);
  const roll = 0.16 * Math.max(0, 1 - t / 0.36) ** 2;
  const chin = 0.12 * Math.max(0, -sin) * t * smoothstep(t, 0.3, 1); // the lower lip hangs clear of the chest
  return [Math.sign(x) * (X - ax), mid + bend * X * X / (1 + level * X * X) + tall - y, z + chin + (filled - roll) * open];
}
/** Where a face point goes at full strength. `half`: +1 upper lip, −1 lower lip. */
function shape(name, [x, y, z], normal, lip, half, hold = lip, ring = null) {
  const ax = Math.abs(x), u = Math.min(1.25, ax / 0.95), side = Math.sign(x);
  const part = Math.max(0, 1 - (ax / CORNER) ** 2) ** 0.85;
  // Lips are fat: the crease travels the whole gap, the outer edge gives a little.
  const away = Math.abs(y - smileLine(x)), follow = lerp(1, half > 0 ? 0.45 : 0.72, smoothstep(away, 0.05, 0.5));
  const gape = (up, down) => (half > 0 ? up : -down) * part * follow * lip;
  if (SCULPTS[name]) return sculpt(SCULPTS[name], x, y, half, ring).map((v) => v * hold);
  const o = [0, 0, 0];
  switch (name) {
    case 'smile': o[0] = 0.075 * x; o[1] = 0.17 * u * u - 0.035; o[2] = -0.05 * u; break;
    case 'open': o[1] = gape(0.13, 0.42) / (lip || 1); o[0] = -0.05 * x; o[2] = half < 0 ? -0.09 * part : 0; break;
    case 'pucker': o[0] = -0.30 * x; o[1] = -0.16 * u * u + gape(0.03, 0.07); o[2] = 0.17 * (1 - 0.5 * u); break;
    case 'smirkL': case 'smirkR': {
      const on = name === 'smirkL' ? -1 : 1, s = smoothstep(side * on * ax, -0.15, 0.7);
      o[1] = 0.20 * u * s - 0.10 * u * (1 - s); o[0] = 0.07 * on * s * u; break;
    }
    case 'grit': o[0] = 0.07 * x; o[1] = -0.05 * u * u + gape(0.05, 0.07); o[2] = -0.02; break;
    case 'puff': { // cheeks full of air
      const m = 0.13 * smoothstep(u, 0.35, 0.9); return normal.map((v) => v * m * lip);
    }
    case 'brow': { // two heavy brows roll down over the eyes, pinched inward
      if (z < 0.3) return o;
      const line = EYES.y + 0.105 + (ax - EYES.x) * 0.34;
      const m = Math.exp(-(((y - line) / 0.062) ** 2) - ((ax - EYES.x) / 0.17) ** 2) * (1 - lip);
      return [normal[0] * 0.075 * m, normal[1] * 0.075 * m - 0.035 * m, normal[2] * 0.075 * m];
    }
    case 'cheek': { // cheeks bunch up beneath smiling eyes
      if (z < 0.3) return o;
      const m = 0.05 * Math.exp(-(((y - EYES.y + 0.11) / 0.06) ** 2) - ((ax - 0.36) / 0.17) ** 2) * (1 - lip);
      return [normal[0] * m, normal[1] * m + 0.4 * m, normal[2] * m];
    }
  }
  return o.map((v) => v * lip);
}

// ---------------------------------------------------------------- build
const built = new Map(), building = new Map();
/** { body, face, shorts, tufts }: shared geometry. lod 0 = hero, 1 = large fields. */
export function mobuModel(lod = 0) {
  const steps = work(lod);
  while (!built.has(lod)) steps.next();
  return built.get(lod);
}
/** The same model, built in short turns. Asking for it meanwhile just finishes the job. */
export async function prepareMobuModel(lod = 0) {
  if (!built.has(lod)) await inSlices(work(lod));
  return mobuModel(lod);
}
function work(lod) {
  if (!building.has(lod)) building.set(lod, build(lod));
  return building.get(lod);
}
function* build(lod) {
  const { position, index: triangles } = SOURCE.levels[lod], P = [];
  for (let i = 0; i < position.length; i += 3) P.push([position[i], position[i + 1], position[i + 2]]);
  const front = (p) => p[2] > 0.75 && Math.abs(p[0]) < CORNER + 0.1 && lipness(...p) > 0;
  const index = score(P, [...triangles], (p) => p[1] - smileLine(p[0]), front, lod ? 0.03 : 0.003);
  const onLine = (p) => front(p) && Math.abs(p[1] - smileLine(p[0])) < 1e-5;

  // The smile groove is cut for closed lips. Open ones roll in evenly all the way round
  // instead (see `sculpt`), starting from a membrane stretched over the groove.
  const nextTo = P.map(() => new Set());
  for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) { const a = index[i + k], b = index[i + (k + 1) % 3]; nextTo[a].add(b); nextTo[b].add(a); }
  const window = P.map(([x, y, z]) => (z < 0.2 ? 0 : (1 - smoothstep(Math.abs(y - smileLine(x)), 0.14, 0.26)) * (1 - smoothstep(Math.abs(x), CORNER + 0.12, CORNER + 0.26))));
  const grooved = P.flatMap((_, i) => (window[i] > 0 ? [i] : [])), over = P.map((p) => [...p]), around = grooved.map((i) => [...nextTo[i]]);
  for (let n = 0; n < (lod ? 60 : 240); n++) {
    const next = grooved.map((i, m) => {
      const near = around[m], p = P[i], o = over[i], w = window[i]; let x = 0, y = 0, z = 0;
      for (let q = 0; q < near.length; q++) { const r = over[near[q]]; x += r[0]; y += r[1]; z += r[2]; }
      return [lerp(o[0], lerp(p[0], x / near.length, w), 0.8), lerp(o[1], lerp(p[1], y / near.length, w), 0.8), lerp(o[2], lerp(p[2], z / near.length, w), 0.8)];
    });
    grooved.forEach((i, m) => { over[i] = next[m]; });
    if (n % 8 === 0) yield;
  }
  // The cut ends at the first point past CORNER: sculpt around that, or it sticks out as a spike.
  const c = P.reduce((m, p) => (onLine(p) && Math.abs(p[0]) >= CORNER ? Math.min(m, Math.abs(p[0])) : m), CORNER + 0.1), outline = outlineOf(c);
  const rings = P.map((p, i) => ({ c, outline, filled: Math.max(0, over[i][2] - p[2]) }));

  yield;
  // --- open the smile: the lower lip gets its own copy of the cut edge
  const stand = P.map((p) => lipness(...p));
  const lip = stand.map((l, i) => lipWeight(l, P[i][1])), half = P.map((p) => Math.sign(p[1] - smileLine(p[0])) || 1);
  const onCut = (i) => onLine(P[i]) && Math.abs(P[i][0]) < CORNER;
  const twin = new Map(), weld = P.map((_, i) => i), rims = [];
  const isLower = (t) => t.reduce((s, j) => s + P[j][1] - smileLine(P[j][0]), 0) < -1e-4; // a sliver lying on the line counts as upper
  const edge = (a, b) => (a < b ? a * 1e5 + b : b * 1e5 + a), sides = new Map();
  for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = index[i + k], b = index[i + (k + 1) % 3];
    if (onLine(P[a]) && onLine(P[b])) sides.set(edge(a, b), (sides.get(edge(a, b)) ?? 0) | (isLower(index.slice(i, i + 3)) ? 2 : 1));
  }
  for (let i = 0; i < index.length; i += 3) {
    const t = [index[i], index[i + 1], index[i + 2]], cut = t.map(onCut);
    if (!cut.includes(true)) continue;
    const lower = isLower(t);
    for (let k = 0; k < 3; k++) if ((cut[k] || cut[(k + 1) % 3]) && sides.get(edge(t[k], t[(k + 1) % 3])) === 3) rims.push([i + k, i + (k + 1) % 3]);
    if (lower) for (let k = 0; k < 3; k++) if (cut[k]) {
      const j = t[k];
      if (!twin.has(j)) { twin.set(j, P.length); P.push([...P[j]]); lip.push(lip[j]); stand.push(stand[j]); rings.push(rings[j]); half.push(-1); weld.push(j); }
      index[i + k] = twin.get(j);
    }
  }
  // paint: rgb + how much it replaces the lip colour. The groove is darkened per pixel
  // from `seam`, the distance to the smile line.
  const lipsShade = new THREE.Color(MOBU_PALETTE.lipsShade).toArray(), dark = new THREE.Color(MOBU_PALETTE.mouth).toArray();
  const paint = P.map((p, i) => [...lipsShade, 0]);
  const skinCount = P.length, skinIndexCount = index.length;

  yield;
  // --- the inside of the mouth: both rims roll back to a shared dark throat
  const linings = new Map(), home = P.map((_, i) => i), share = P.map(() => 1);
  const lining = (i, depth) => {
    const k = `${weld[i]}:${depth}:${depth === 2 ? 0 : half[i]}`;
    if (!linings.has(k)) {
      const [x, y, z] = P[i], back = [0, 0.13, 0.42][depth], sag = depth === 1 ? half[i] * 0.004 : 0;
      linings.set(k, P.length); P.push([x * (1 - 0.12 * depth), y + sag, z - back]);
      lip.push(1); half.push(half[i]); weld.push(P.length - 1); home.push(i); share.push(depth === 2 ? 0 : 0.92);
      paint.push([...(depth === 1 ? lipsShade.map((v, q) => lerp(v, dark[q], 0.45)) : dark), 1]);
    }
    return linings.get(k);
  };
  for (const [ka, kb] of rims) {
    const a = index[ka], b = index[kb]; let [p, q] = [a, b];
    for (const depth of [1, 2]) { const r = lining(a, depth), s = lining(b, depth); index.push(q, p, s, p, r, s); [p, q] = [r, s]; }
  }
  // --- tongue: folded behind the lower lip until the mouth opens
  const tongue = new THREE.SphereGeometry(1, 18, 10), tp = tongue.attributes.position, tongueStart = P.length;
  const pink = new THREE.Color(MOBU_PALETTE.tongue).toArray(), ball = [];
  for (let i = 0; i < tp.count; i++) {
    const [x, y, z] = [tp.getX(i), tp.getY(i), tp.getZ(i)]; ball.push([x, y, z]);
    P.push([x * 0.08, 2.08 + y * 0.03, 0.93 + z * 0.07]);
    lip.push(1); half.push(-1); weld.push(P.length - 1);
    const t = smoothstep(z, -0.5, 0.5); paint.push([...dark.map((v, k) => lerp(v, pink[k], t)), 0.98]); // 1 = the unlit inside, below that = wet
  }
  for (const i of tongue.index.array) index.push(i + tongueStart);
  tongue.dispose();

  // --- weights and expression shapes
  // Lips are the glossiest, most stretched part of him: even out their shading.
  yield;
  const beside = P.map(() => new Set()), soft = P.flatMap((_, i) => (i < skinCount && stand[i] > -0.3 ? [i] : []));
  for (let i = 0; i < skinIndexCount; i += 3) for (let k = 0; k < 3; k++) { const a = index[i + k], b = index[i + (k + 1) % 3]; beside[a].add(b); beside[b].add(a); }
  const closed = beside.slice(); // with the lips shut, both sides of the cut count
  for (const [a, b] of twin) closed[a] = closed[b] = new Set([...beside[a], ...beside[b]]);
  const apart = soft.map((i) => [...beside[i]]), together = soft.map((i) => [...closed[i]]);
  const shading = (Q, joined) => {
    const n = normalsOf(Q, index, joined);
    for (let round = 0; round < (lod ? 1 : 3); round++) {
      const next = soft.map((i, m) => {
        const all = (joined ? together : apart)[m], c = all.length; let x = n[i][0] * 2, y = n[i][1] * 2, z = n[i][2] * 2;
        for (let q = 0; q < c; q++) { const r = n[all[q]]; x += r[0] * 2 / c; y += r[1] * 2 / c; z += r[2] * 2 / c; }
        const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l];
      });
      soft.forEach((i, m) => { n[i] = next[m]; });
    }
    return n;
  };
  const N = shading(P, weld);
  const moves = [];
  for (const name of FACE_MORPHS) { yield; moves.push(P.map((p, i) => {
    if (i >= tongueStart) { // rises and spreads as the jaw drops
      const mouth = name === 'open' ? { a: 0.62, y: smileLine(0), down: 0.42 } : SCULPTS[name];
      if (!(mouth?.down > 0.2)) return name === 'pucker' ? [0, -0.05, 0] : [0, 0, 0];
      const [x, y, z] = ball[i - tongueStart], groove = -0.03 * Math.exp(-((x / 0.16) ** 2)) * Math.max(0, y);
      const big = Math.min(1, mouth.down / 0.4);
      return [x * 0.5 * mouth.a * big - p[0], mouth.y - mouth.down + 0.15 * big + (y * 0.12 + groove) * big - p[1], 0.92 + z * 0.24 * big - p[2]];
    }
    if (i < skinCount) return shape(name, p, N[i], lip[i], half[i], smoothstep(stand[i], -0.16, 0.0), rings[i]); // sculpts carry the whole lip, edge included
    let h = i, s = 1; while (h >= skinCount) { s *= share[h]; h = home[h]; }
    const m = shape(name, P[h], N[h], lip[h], half[h], 1, rings[h]);
    if (share[i]) return [m[0], m[1] * s, m[2]];
    const rest = shape(name, P[h], N[h], lip[h], 1, 1, rings[h]), other = shape(name, P[h], N[h], lip[h], -1, 1, rings[h]); // the throat stays midway
    return [m[0] * 0.8, (rest[1] + other[1]) / 2, 0];
  })); }
  yield;
  const moved = P.map((_, i) => moves.some((m) => Math.abs(m[i][0]) + Math.abs(m[i][1]) + Math.abs(m[i][2]) > 1e-4));
  const faceIndex = [], bodyIndex = [];
  for (let i = 0; i < index.length; i += 3) {
    const t = index.slice(i, i + 3); (i >= skinIndexCount || t.some((j) => moved[j]) ? faceIndex : bodyIndex).push(...t);
  }
  const dress = ({ g, used }) => {
    const si = [], sw = [];
    for (const i of used) packWeights(i >= skinCount ? { lips: 1 } : bodyWeights(...P[i], lip[i]), si, sw);
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    g.setAttribute('lip', new THREE.Float32BufferAttribute(used.map((i) => (i >= skinCount ? 1 : stand[i])), 1));
    g.setAttribute('seam', new THREE.Float32BufferAttribute(used.map((i) => (i >= skinCount ? 1 : Math.abs(P[i][1] - smileLine(P[i][0])) + 0.3 * smoothstep(Math.abs(P[i][0]), CORNER + 0.02, CORNER + 0.16))), 1));
    g.setAttribute('paint', new THREE.Float32BufferAttribute(used.flatMap((i) => paint[i]), 4));
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  };
  yield;
  const body = dress(geometryOf(P, N, bodyIndex)), cut = geometryOf(P, N, faceIndex), face = dress(cut);
  face.morphTargetsRelative = true;
  const named = (list, name) => { const a = new THREE.Float32BufferAttribute(list, 3); a.name = name; return a; };
  face.morphAttributes.position = moves.map((m, k) => named(cut.used.flatMap((i) => m[i]), FACE_MORPHS[k]));
  face.morphAttributes.normal = [];
  for (const [k, m] of moves.entries()) { // shading follows the folds
    yield;
    const Q = P.map((p, i) => [p[0] + m[i][0], p[1] + m[i][1], p[2] + m[i][2]]);
    const n = shading(Q, FACE_MORPHS[k] === 'open' || SCULPTS[FACE_MORPHS[k]]?.down ? null : weld);
    face.morphAttributes.normal.push(named(cut.used.flatMap((i) => [n[i][0] - N[i][0], n[i][1] - N[i][1], n[i][2] - N[i][2]]), FACE_MORPHS[k]));
  }

  const result = { body, face, shorts: shortsGeometry(lod), tufts: tuftGeometry(lod) };
  building.delete(lod); built.set(lod, result);
  return result;
}

// ---------------------------------------------------------------- loose pieces
/** Rows of [x, y, z] rings joined into a sheet; the last column meets the first. */
function sheet(rows) {
  const n = rows[0].length, idx = [], P = rows.flat();
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n, c = a + n, d = b + n;
    if ((j < n / 2) === (i % 2 === 0)) idx.push(a, c, b, b, c, d); else idx.push(a, c, d, a, d, b);
  }
  return geometryOf(P, normalsOf(P, idx), idx).g;
}
/** The shorts he was modelled in: his silhouette from hem to waist, with a rolled hem. */
function shortsGeometry(lod) {
  const cols = lod ? 48 : 96, steps = lod ? 7 : 14, rows = [];
  const ring = (y, at, off) => rows.push(Array.from({ length: cols }, (_, j) => {
    const th = j / cols * Math.PI * 2, r = radius(at, th) + off; return [r * Math.sin(th), y, r * Math.cos(th)];
  }));
  for (let i = 0; i <= steps; i++) { const y = lerp(WAIST - 0.01, HEM + 0.03, i / steps); ring(y, y, 0.012); }
  for (const [y, off] of [[HEM + 0.008, 0.004], [HEM, -0.018], [HEM + 0.008, -0.042], [HEM + 0.07, -0.055]]) ring(y, HEM + 0.03, off);
  return sheet(rows);
}
/** Three rounded tufts: a tall one between two that lean out, as on the toy. */
function tuftGeometry(lod) {
  const P = [], idx = [], ball = new THREE.SphereGeometry(1, lod ? 10 : 20, lod ? 8 : 16), q = ball.attributes.position;
  for (const [x, y, tall, wide, lean] of [[-0.265, 3.30, 0.37, 0.1, 0.24], [0, 3.36, 0.39, 0.112, 0], [0.265, 3.30, 0.37, 0.1, -0.24]]) {
    const start = P.length;
    for (let i = 0; i < q.count; i++) {
      const h = q.getY(i) * wide + (q.getY(i) > 0 ? tall - wide : 0), up = clamp(h / tall, 0, 1), girth = wide * lerp(0.86, 1.04, up); // a finger, fuller near the tip
      const [a, b, c] = [q.getX(i) * girth, h, q.getZ(i) * girth];
      P.push([x + a * Math.cos(lean) - b * Math.sin(lean), y + a * Math.sin(lean) + b * Math.cos(lean), c - 0.02 - 0.05 * up]);
    }
    for (const i of ball.index.array) idx.push(i + start);
  }
  ball.dispose();
  return geometryOf(P, normalsOf(P, idx), idx).g;
}

/** Front surface depth of the face at (x, y): eyes are seated on the model. */
export function faceZ(x, y) { const th = Math.atan2(x, 0.74), r = radius(y, th); return Math.sqrt(Math.max(0, r * r - x * x)); }

// ---------------------------------------------------------------- second skins
const layers = new Map(), furry = (a, b, c) => 1 + 0.035 * Math.sin(a * 7 + b * 5) * Math.sin(b * 9 + c * 6) + 0.02 * Math.sin(c * 12 + a * 11);
/** Mittens, sleeves and boots: a patch of the body itself, lifted off the skin,
 *  so they bend exactly as the limb beneath them does. */
export function skinLayer(lod, name) {
  const key = `${name}/${lod}`; if (layers.has(key)) return layers.get(key);
  const G = mobuModel(lod).body, A = G.attributes, I = G.index.array, P = [], N = [], idx = [], si = [], sw = [], made = new Map();
  const at = (i) => [A.position.getX(i), A.position.getY(i), A.position.getZ(i)], bones = (i) => { for (let k = 0; k < 4; k++) { si.push(A.skinIndex.array[i * 4 + k]); sw.push(A.skinWeight.array[i * 4 + k]); } };
  const spec = {
    mittens: { axis: 0, lo: 1.19, hi: 9, lift: () => 0.05 },
    sleeves: { axis: 0, lo: 0.90, hi: 1.24, lift: () => 0.055 },
    puffs: { axis: 0, lo: 0.90, hi: 1.24, lift: (p) => 0.045 + 0.055 * Math.abs(Math.sin((Math.abs(p[0]) - 0.90) / 0.113 * Math.PI)) ** 0.6 },
    boots: { axis: 1, lo: -1, hi: 0.36, lift: () => 0.05 }, soles: { axis: 1, lo: -1, hi: 0.075, lift: () => 0.075 },
  }[name];
  if (spec) {
    const inside = (p) => { const v = Math.abs(p[spec.axis]); return v > spec.lo && v < spec.hi && (spec.axis === 1 || armWeight(...p) > 0.02); };
    const vertex = (i) => {
      if (made.has(i)) return made.get(i);
      const p = at(i), n = [A.normal.getX(i), A.normal.getY(i), A.normal.getZ(i)], q = [...p], v = clamp(Math.abs(p[spec.axis]), Math.max(0, spec.lo), spec.hi);
      q[spec.axis] = spec.axis === 0 ? Math.sign(p[0]) * v : v;
      const up = spec.lift(q); made.set(i, P.length / 3);
      P.push(q[0] + n[0] * up, Math.max(name === 'soles' ? 0 : -1, q[1] + n[1] * up * (spec.axis === 1 ? 0.2 : 1)), q[2] + n[2] * up); N.push(...n); bones(i);
      return made.get(i);
    };
    for (let i = 0; i < I.length; i += 3) { const t = [I[i], I[i + 1], I[i + 2]]; if (t.some((j) => inside(at(j)))) idx.push(...t.map(vertex)); }
  } else { // fur trims and thumbs: loose shapes, each carried whole by the bit of him it sits on
    const piece = (g, place, on) => {
      const s = P.length / 3, q = g.attributes.position, sum = new Map(); // one shared weight: a trim is not torn apart by a bend
      for (let j = 0; j < A.position.count; j++) if (on(at(j))) for (let k = 0; k < 4; k++) { const b = A.skinIndex.array[j * 4 + k]; sum.set(b, (sum.get(b) ?? 0) + A.skinWeight.array[j * 4 + k]); }
      const top = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 4), total = top.reduce((n, [, w]) => n + w, 0);
      for (let i = 0; i < q.count; i++) {
        const p = place(q.getX(i), q.getY(i), q.getZ(i)); P.push(...p); N.push(0, 1, 0);
        for (let k = 0; k < 4; k++) { si.push(top[k]?.[0] ?? 0); sw.push((top[k]?.[1] ?? 0) / total); }
      }
      for (const i of g.index.array) idx.push(i + s); g.dispose();
    };
    const ring = () => new THREE.TorusGeometry(1, 0.2, lod ? 6 : 10, lod ? 18 : 40), S = [-1, 1];
    if (name === 'wristFur') for (const s of S) piece(ring(), (x, y, z) => { const f = furry(x, y, z); return [s * (1.205 + z * 0.30 * f), 1.70 + y * 0.345 * f, -0.055 + x * 0.285 * f]; }, (p) => p[0] * s > 1.15 && p[0] * s < 1.26 && p[1] > 1.2);
    if (name === 'ankleFur') for (const s of S) piece(ring(), (x, y, z) => { const f = furry(x, y, z); return [s * 0.50 + x * 0.435 * f, 0.345 + z * 0.33 * f, 0.02 + y * 0.555 * f]; }, (p) => p[0] * s > 0 && p[1] > 0.28 && p[1] < 0.42);
    if (name === 'thumbs') for (const s of S) piece(new THREE.SphereGeometry(1, 12, 8), (x, y, z) => [s * (1.30 + x * 0.085), 1.98 + y * 0.125, 0.10 + z * 0.095], (p) => p[0] * s > 1.24 && p[1] > 1.2);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4)); g.setIndex(idx); g.computeVertexNormals();
  layers.set(key, g); return g;
}

/** What the wardrobe needs to know about the body it is dressing. */
export const FIT = {
  radius, headY: HEAD.y, headR: HEAD.r, eyeX: EYES.x, eyeY: EYES.y, legZ: 1.3,
  sleeve: { from: 0.09, length: 0.33, top: 0.37, bottom: 0.38 },
  shorts: (lod) => mobuModel(lod).shorts, layer: skinLayer,
};
