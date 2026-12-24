// Rebuilds Mobu's surface from the product model.
//
//   node scripts/bake-mobu.mjs            (reads ref/, writes public/assets/models/mobu.glb)
//
// The source (ref/optimized-model-10-6k.glb) went through an optimiser: its triangles
// are irregular, the two sides differ, and there are lumps and nicks all over it.
// Smoothing triangles in place only spreads those around, so the shape is rebuilt:
//   1. sample it as a signed distance volume, eyes, tufts and drawstring removed;
//   2. average the volume with its mirror image: exact left/right symmetry;
//   3. blur away anything smaller than a real feature, then carve a clean smile line;
//   4. put plain legs where the shorts were (the shorts are a garment, built from the
//      silhouette measured here);
//   5. mesh the volume with an even grid, at two levels of detail.
import { readFile, writeFile } from 'node:fs/promises';
import { HEAD, WAIST, HEM, CORNER, smileLine, lipGuess, lipReach, LIP_EYE, armWeight } from '../public/js/mobu-landmarks.js';

const SOURCE = new URL('../ref/optimized-model-10-6k.glb', import.meta.url);
const TARGET = new URL('../public/assets/models/mobu.glb', import.meta.url);
const SCALE = 3.75 / 0.99551, FLOOR = 0.49698, AXIS_Z = 0.2; // file units → rig units
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smin = (a, b, k) => { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return lerp(b, a, h) - k * h * (1 - h); };

// ---------------------------------------------------------------- read and clean
const file = await readFile(SOURCE), bin = 28 + file.readUInt32LE(12), json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)));
const { attributes, indices } = json.meshes[0].primitives[0];
const at = (id, i, k) => { const a = json.accessors[id], v = json.bufferViews[a.bufferView]; return file.readFloatLE(bin + (v.byteOffset || 0) + (a.byteOffset || 0) + i * v.byteStride + k * 4); };
const P = [], ink = [], ids = new Map(), weld = [];
for (let i = 0; i < json.accessors[attributes.POSITION].count; i++) {
  const p = [0, 1, 2].map((k) => at(attributes.POSITION, i, k)), key = p.map((v) => Math.round(v * 1e5)).join();
  if (!ids.has(key)) { ids.set(key, P.length); P.push([p[0] * SCALE, (p[1] + FLOOR) * SCALE, p[2] * SCALE + AXIS_Z]); ink.push(at(attributes.COLOR_0, i, 0) < 0.16); }
  weld.push(ids.get(key));
}
const ia = json.accessors[indices], iv = json.bufferViews[ia.bufferView], T = [];
for (let i = 0; i < ia.count; i += 3) {
  const t = [0, 1, 2].map((k) => weld[file.readUInt16LE(bin + (iv.byteOffset || 0) + (ia.byteOffset || 0) + (i + k) * 2)]);
  if (new Set(t).size === 3) T.push(t);
}
const near = P.map(() => new Set());
for (const t of T) for (let k = 0; k < 3; k++) { near[t[k]].add(t[(k + 1) % 3]); near[t[(k + 1) % 3]].add(t[k]); }
const relax = (chosen, rounds) => { for (let n = 0; n < rounds; n++) { const next = chosen.map((i) => [0, 1, 2].map((k) => { let s = 0; for (const j of near[i]) s += P[j][k]; return s / near[i].size; })); chosen.forEach((i, m) => { P[i] = next[m]; }); } };
const grown = (list) => { const s = new Set(list); for (const i of list) for (const j of near[i]) s.add(j); return [...s]; };
const pick = (test) => P.flatMap((p, i) => (test(p, i) ? [i] : []));
const tufts = pick((p, i) => p[1] > 3.25 && (ink[i] || Math.hypot(p[0], p[1] - HEAD.y, p[2]) > HEAD.r + 0.06));
relax(tufts, 160);
for (const i of tufts) { const [x, y, z] = P[i], l = HEAD.r / Math.hypot(x, y - HEAD.y, z); P[i] = [x * l, HEAD.y + (y - HEAD.y) * l, z * l]; }
relax(grown(pick((p, i) => ink[i] && p[1] > 2.7 && p[1] < 3.1 && p[2] > 0.4)), 160); // painted eyes
relax(grown(pick((p, i) => ink[i] && p[1] < 1.3)), 160); // drawstring

// ---------------------------------------------------------------- distance volume
const H = 0.04, NX = 89, NY = 101, NZ = 77, MIN = [-(NX - 1) / 2 * H, -0.24, -1.4], BAND = 0.32;
const id = (i, j, k) => i + NX * (j + NY * k), size = NX * NY * NZ;
function closest(p, a, b, c) { // squared distance, point to triangle
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  const to = (v, w) => { let s = 0; for (let k = 0; k < 3; k++) s += (ap[k] - ab[k] * v - ac[k] * w) ** 2; return s; };
  if (d1 <= 0 && d2 <= 0) return to(0, 0);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return to(1, 0);
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return to(d1 / (d1 - d3), 0);
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return to(0, 1);
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return to(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + d5 - d6); return to(1 - w, w); }
  const n = 1 / (va + vb + vc); return to(vb * n, vc * n);
}
const raw = new Float32Array(size).fill(BAND * BAND), crossings = new Map();
for (const t of T) {
  const [a, b, c] = t.map((i) => P[i]);
  const lo = [0, 1, 2].map((k) => Math.max(0, Math.ceil((Math.min(a[k], b[k], c[k]) - BAND - MIN[k]) / H)));
  const hi = [0, 1, 2].map((k) => Math.min([NX, NY, NZ][k] - 1, Math.floor((Math.max(a[k], b[k], c[k]) + BAND - MIN[k]) / H)));
  for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) {
    const d = closest([MIN[0] + i * H, MIN[1] + j * H, MIN[2] + k * H], a, b, c), n = id(i, j, k); if (d < raw[n]) raw[n] = d;
  }
  // inside/outside: where lines along x cross the surface (nudged off the vertices)
  const area = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]); if (Math.abs(area) < 1e-12) continue;
  for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) {
    const y = MIN[1] + j * H + 1.7e-5, z = MIN[2] + k * H + 2.3e-5;
    const v = ((y - a[1]) * (c[2] - a[2]) - (z - a[2]) * (c[1] - a[1])) / area, w = ((b[1] - a[1]) * (z - a[2]) - (b[2] - a[2]) * (y - a[1])) / area;
    if (v < 0 || w < 0 || v + w > 1) continue;
    const key = j + NY * k; (crossings.get(key) ?? crossings.set(key, []).get(key)).push([a[0] + (b[0] - a[0]) * v + (c[0] - a[0]) * w, Math.sign(area)]);
  }
}
for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) {
  const line = (crossings.get(j + NY * k) ?? []).sort((a, b) => a[0] - b[0]); let n = 0, wind = 0;
  for (let i = 0; i < NX; i++) {
    while (n < line.length && line[n][0] < MIN[0] + i * H) wind += line[n++][1];
    raw[id(i, j, k)] = Math.sqrt(raw[id(i, j, k)]) * (wind !== 0 ? -1 : 1);
  }
}
const even = new Float32Array(size);
for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) even[id(i, j, k)] = (raw[id(i, j, k)] + raw[id(NX - 1 - i, j, k)]) / 2;
function blur(src, sigma) {
  const r = Math.ceil(sigma * 3 / H), w = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-(((i - r) * H / sigma) ** 2) / 2)), total = w.reduce((a, b) => a + b);
  let from = src;
  for (const [axis, n] of [[0, NX], [1, NY], [2, NZ]]) {
    const to = new Float32Array(size);
    for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const c = [i, j, k], here = c[axis]; let s = 0;
      for (let q = -r; q <= r; q++) { c[axis] = clamp(here + q, 0, n - 1); s += from[id(c[0], c[1], c[2])] * w[q + r]; }
      to[id(i, j, k)] = s / total;
    }
    from = to;
  }
  return from;
}
const [soft, broad] = [0.075, 0.12].map((s) => blur(even, s));
const w3 = (t) => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];
function sample(grid, x, y, z) { // cubic B-spline: smooth gradients, so smooth shading
  const g = [x, y, z].map((v, k) => clamp((v - MIN[k]) / H, 1, [NX, NY, NZ][k] - 2.001)), f = g.map(Math.floor), [wx, wy, wz] = g.map((v, k) => w3(v - f[k]));
  let s = 0;
  for (let c = 0; c < 4; c++) for (let b = 0; b < 4; b++) { const w = wy[b] * wz[c]; for (let a = 0; a < 4; a++) s += grid[id(f[0] + a - 1, f[1] + b - 1, f[2] + c - 1)] * wx[a] * w; }
  return s;
}

// ---------------------------------------------------------------- the edge of the lips
// Seen from the middle of the mouth, the skin dips where lips meet face. Find that dip
// all the way round and fit one smooth closed curve to it (a short cosine series, so it
// is symmetric): the angle off straight ahead, for each direction around the mouth.
const lipEdge = (() => {
  const STEPS = 72, TERMS = 7, dips = [];
  for (let n = 0; n <= STEPS; n++) {
    const round = n / STEPS * Math.PI, reach = (off) => {
      const dir = [Math.sin(off) * Math.sin(round), -Math.sin(off) * Math.cos(round), Math.cos(off)];
      let far = 0.4; while (far < 2 && sample(soft, dir[0] * far, LIP_EYE.y + dir[1] * far, LIP_EYE.z + dir[2] * far) < 0) far += 0.004;
      return far;
    };
    let best = 9, low = 0; for (let off = 0.55; off < 1.62; off += 0.02) { const far = reach(off); if (far < best) { best = far; low = off; } }
    // The lowest point can lie a little past the fold itself: step back to the sharpest bend.
    let bend = -9, at = low; for (let off = low - 0.24; off < low + 0.06; off += 0.01) { const k = reach(off - 0.07) + reach(off + 0.07) - 2 * reach(off); if (k > bend) { bend = k; at = off; } }
    dips.push(at);
  }
  const terms = Array.from({ length: TERMS }, (_, k) => dips.reduce((sum, v, n) => sum + v * Math.cos(k * n / STEPS * Math.PI) * (n === 0 || n === STEPS ? 0.5 : 1), 0) * (k ? 2 : 1) / STEPS);
  if (process.argv.includes('--verbose')) console.log(dips.filter((_, n) => n % 6 === 0).map((v) => v.toFixed(2)).join(' '));
  console.log('lip edge, fit error', Math.max(...dips.map((v, n) => Math.abs(v - terms.reduce((sum, c, k) => sum + c * Math.cos(k * n / STEPS * Math.PI), 0)))).toFixed(3));
  terms[0] -= 0.035; // end inside the fold, never beyond it
  return terms;
})();

// ---------------------------------------------------------------- the clean shape
/** Mobu as modelled, shorts included. */
function dressed(x, y, z) {
  const ax = Math.abs(x), off = Math.abs(y - smileLine(ax)), mouth = z > 0.6 ? 1 - smoothstep(ax, CORNER, CORNER + 0.22) : 0;
  const groove = mouth * (1 - smoothstep(off, 0.12, 0.26)); // …but not the ragged smile line
  const nape = (1 - smoothstep(z, -0.45, -0.3)) * smoothstep(y, 1.6, 1.75) * (1 - smoothstep(y, 2.1, 2.25)); // the nub on his neck
  let d = sample(soft, x, y, z);
  if (z > 0 && y > 1.4) { // one clean crease around the lips, wide enough for the mesh to follow
    const near = Math.exp(-((lipReach(lipEdge, x, y, z) / 0.11) ** 2)); d = lerp(d, sample(broad, x, y, z), near * 0.9) + 0.03 * near;
  }
  const heavy = Math.max(groove, nape * 0.8); if (heavy > 0) d = lerp(d, sample(broad, x, y, z) - 0.012, heavy);
  if (mouth > 0) d += mouth * (0.07 * Math.exp(-((off / 0.085) ** 2)) + 0.03 * Math.exp(-((off / 0.15) ** 2)));
  return d;
}
/** Mobu without his shorts: the trunk tapers in, and two plain legs carry on up. */
function bare(x, y, z) {
  const d = dressed(x, y, z); if (y > WAIST + 0.12) return d;
  const ax = Math.abs(x), belly = -smin(-(d + 0.1 * (1 - smoothstep(y, WAIST - 0.14, WAIST - 0.01))), y - 0.94, 0.1);
  // Legs and feet are modelled: a plain oval column on a rounded sole, a little longer at the toe.
  const toe = 1 - smoothstep(y, 0.15, 0.6), side = (Math.hypot((ax - 0.5) / 0.41, (z - 0.05 * toe) / (0.475 + 0.045 * toe)) - 1) * 0.43, R = 0.17;
  const leg = Math.min(Math.max(side, -y) + R, 0) + Math.hypot(Math.max(side + R, 0), Math.max(R - y, 0)) - R;
  return Math.min(belly, Math.max(leg, y - 0.98));
}
const field = bare;
const gradient = (f, x, y, z) => { const e = 0.012; return [f(x + e, y, z) - f(x - e, y, z), f(x, y + e, z) - f(x, y - e, z), f(x, y, z + e) - f(x, y, z - e)].map((v) => v / (2 * e)); };

// ---------------------------------------------------------------- even meshing
// Around the mouth the grid is bent so that one row of vertices runs exactly along
// the smile: the game cuts there, and a straight cut needs no slivers.
const LINE = 2.215;
const bend = ([x, y, z]) => [x, y + (smileLine(Math.min(Math.abs(x), 0.86)) - LINE) * smoothstep(z, 0.35, 0.7) * (1 - smoothstep(Math.abs(y - LINE), 0.12, 1.05)), z];
function mesh(cell) { // surface nets on a grid that is symmetric about x = 0
  const half = Math.ceil(1.72 / cell), row = Math.ceil(LINE / cell + 2), n = [half * 2 + 1, row + Math.ceil(1.4 / cell), Math.ceil(2.6 / cell)], min = [-half * cell, LINE - (row + 0.5) * cell, -1.18];
  const cellId = (i, j, k) => i + n[0] * (j + n[1] * k), v = new Float32Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i <= half; i++) {
    const p = bend([min[0] + i * cell, min[1] + j * cell, min[2] + k * cell]);
    let d = sample(even, ...p); if (Math.abs(d) < 0.27) d = field(...p); else if (p[1] < WAIST + 0.12) d = field(...p);
    v[cellId(i, j, k)] = v[cellId(2 * half - i, j, k)] = d;
  }
  const corner = Array.from({ length: 8 }, (_, c) => [c & 1, c >> 1 & 1, c >> 2 & 1]), edges = [];
  for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) if (corner[a].reduce((s, q, i) => s + Math.abs(q - corner[b][i]), 0) === 1) edges.push([a, b]);
  const seat = new Int32Array(v.length).fill(-1), pos = [];
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < half; i++) {
    const c = corner.map(([a, b, d]) => v[cellId(i + a, j + b, k + d)]), s = [0, 0, 0]; let count = 0;
    for (const [a, b] of edges) if ((c[a] < 0) !== (c[b] < 0)) { const t = c[a] / (c[a] - c[b]); for (let q = 0; q < 3; q++) s[q] += lerp(corner[a][q], corner[b][q], t); count++; }
    if (!count) continue;
    const p = bend(s.map((q, a) => min[a] + ([i, j, k][a] + q / count) * cell)), smile = j === row && p[2] > 0.75 && Math.abs(p[0]) < CORNER + 0.09;
    for (let r = 0; r < 4; r++) { const d = field(...p), g = gradient(field, ...p), l = Math.max(0.3, g[0] ** 2 + g[1] ** 2 + g[2] ** 2); for (let q = 0; q < 3; q++) p[q] -= clamp(g[q] * d / l, -cell / 2, cell / 2); }
    if (smile) { p[0] = min[0] + (i + 0.5) * cell; p[1] = smileLine(p[0]); for (let r = 0; r < 6; r++) p[2] -= clamp(field(...p) / Math.max(0.4, gradient(field, ...p)[2]), -0.02, 0.02); }
    p[0] = Math.min(p[0], -0.02 * cell); p[1] = Math.max(0, p[1]);
    seat[cellId(i, j, k)] = pos.length; pos.push(p);
    seat[cellId(2 * half - 1 - i, j, k)] = pos.length; pos.push([-p[0], p[1], p[2]]);
  }
  const index = [];
  const quad = (a, b, c, d, flip) => { // mirrored quads get mirrored diagonals
    if (pos[a][0] + pos[b][0] + pos[c][0] + pos[d][0] > 0) [a, b, c, d] = [b, c, d, a];
    if (flip) index.push(a, c, b, a, d, c); else index.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
    const s = v[cellId(i, j, k)] < 0, w = (a, b, c) => seat[cellId(i - a, j - b, k - c)];
    if (s !== v[cellId(i + 1, j, k)] < 0) quad(w(0, 1, 1), w(0, 0, 1), w(0, 0, 0), w(0, 1, 0), !s);
    if (s !== v[cellId(i, j + 1, k)] < 0) quad(w(1, 0, 1), w(1, 0, 0), w(0, 0, 0), w(0, 0, 1), !s);
    if (s !== v[cellId(i, j, k + 1)] < 0) quad(w(1, 1, 0), w(0, 1, 0), w(0, 0, 0), w(1, 0, 0), !s);
  }
  // Points that met on the smile line become one; triangles they flattened go.
  const seen = new Map(), to = pos.map((p) => { const key = p.map((q) => Math.round(q * 2e3)).join(); if (!seen.has(key)) seen.set(key, seen.size); return seen.get(key); });
  const merged = []; pos.forEach((p, i) => { merged[to[i]] ??= p; });
  const kept = []; for (let i = 0; i < index.length; i += 3) { const t = index.slice(i, i + 3).map((q) => to[q]); if (new Set(t).size === 3) kept.push(...t); }
  // Smoothing lifts the soles a little: stand him back on y = 0, easing out by the ankle.
  const sole = merged.reduce((m, p) => Math.min(m, p[1]), Infinity);
  for (const p of merged) p[1] -= sole * (1 - smoothstep(p[1], 0.05, 0.5));
  return { pos: merged, index: kept };
}

// ---------------------------------------------------------------- smooth lips
// The lips stretch further than anything else on him, and their crease is about as
// narrow as a grid cell. Close up they get four triangles for one, then every level is
// faired: ripples between neighbouring points go, the shape stays.
const onSmile = (p) => p[2] > 0.75 && Math.abs(p[0]) < CORNER + 0.09 && Math.abs(p[1] - smileLine(p[0])) < 1e-6;
const reachOf = (p) => (p[2] < 0 || p[1] < 1.4 ? -1 : lipReach(lipEdge, ...p));
function refine({ pos, index }) {
  const reach = pos.map(reachOf), middle = new Map(), out = [], edge = (a, b) => (a < b ? a * 1e5 + b : b * 1e5 + a);
  const split = (a, b) => {
    const e = edge(a, b); if (middle.has(e)) return;
    const p = pos[a].map((v, k) => (v + pos[b][k]) / 2);
    if (onSmile(pos[a]) && onSmile(pos[b])) p[1] = smileLine(p[0]);
    middle.set(e, pos.length); pos.push(p);
  };
  for (let i = 0; i < index.length; i += 3) { const t = index.slice(i, i + 3); if (t.some((j) => reach[j] > -0.04)) for (let k = 0; k < 3; k++) split(t[k], t[(k + 1) % 3]); }
  for (let i = 0; i < index.length; i += 3) {
    const t = index.slice(i, i + 3), m = t.map((a, k) => middle.get(edge(a, t[(k + 1) % 3]))), n = m.filter((v) => v !== undefined).length;
    if (n === 0) out.push(...t);
    else if (n === 3) out.push(t[0], m[0], m[2], t[1], m[1], m[0], t[2], m[2], m[1], ...m);
    else { // on the border: fan out from a split edge
      const k = n === 1 ? m.findIndex((v) => v !== undefined) : (m.findIndex((v) => v === undefined) + 1) % 3, [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]], [ab, bc] = [m[k], m[(k + 1) % 3]];
      if (n === 1) out.push(a, ab, c, ab, b, c); else out.push(ab, b, bc, a, ab, bc, a, bc, c);
    }
  }
  return { pos, index: out };
}
function fair({ pos, index }, rounds) {
  const around = pos.map(() => new Set()), free = pos.map((p) => smoothstep(reachOf(p), -0.16, -0.04));
  for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) { const a = index[i + k], b = index[i + (k + 1) % 3]; around[a].add(b); around[b].add(a); }
  const name = ([x, y, z]) => [x, y, z].map((v) => Math.round(v * 1e4) + 0).join(), named = new Map(pos.map((p, i) => [name(p), i]));
  const mirror = pos.map((p, i) => named.get(name([-p[0], p[1], p[2]])) ?? i);
  const line = pos.map(onSmile), list = pos.flatMap((_, i) => (free[i] > 0 ? [i] : []));
  for (let n = 0; n < rounds * 2; n++) { // in, then slightly further out: no shrinking
    const step = n % 2 ? -0.52 : 0.5, next = list.map((i) => {
      const s = [0, 0, 0]; for (const j of around[i]) for (let k = 0; k < 3; k++) s[k] += pos[j][k];
      return pos[i].map((v, k) => (line[i] && k < 2 ? v : v + (s[k] / around[i].size - v) * step * free[i]));
    });
    list.forEach((i, m) => { pos[i] = next[m]; });
  }
  const even = list.map((i) => { const [p, q] = [pos[i], pos[mirror[i]]]; return mirror[i] === i ? p : [(p[0] - q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]; });
  list.forEach((i, m) => { pos[i] = even[m]; }); // the middle quads have one diagonal each: undo their pull
  return { pos, index };
}

// ---------------------------------------------------------------- silhouette
const Y0 = 0.2, DY = 0.06, ROWS = 56, HALF = 24;
/** Outermost skin or cloth along a ray from the body axis (the shorts are hollow). */
function outermost(y, dx, dz) {
  let best = 0;
  for (const t of T) {
    const [a, b, c] = t.map((i) => P[i]); if (Math.min(a[1], b[1], c[1]) > y || Math.max(a[1], b[1], c[1]) < y) continue;
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const px = -dz * f[1], py = dz * f[0] - dx * f[2], pz = dx * f[1], D = e[0] * px + e[1] * py + e[2] * pz; if (Math.abs(D) < 1e-12) continue;
    const s = [-a[0], y - a[1], -a[2]], u = (s[0] * px + s[1] * py + s[2] * pz) / D; if (u < 0 || u > 1) continue;
    const q = [s[1] * e[2] - s[2] * e[1], s[2] * e[0] - s[0] * e[2], s[0] * e[1] - s[1] * e[0]], v = (dx * q[0] + dz * q[2]) / D; if (v < 0 || u + v > 1) continue;
    const r = (f[0] * q[0] + f[1] * q[1] + f[2] * q[2]) / D, x = dx * r, z = dz * r;
    if (r > best && lipGuess(x, y, z) < -0.02 && armWeight(x, y, z) < 0.12) best = r;
  }
  return best;
}
let rows = Array.from({ length: ROWS }, (_, r) => Array.from({ length: HALF + 1 }, (_, k) => {
  const y = Math.max(HEM + 0.03, Y0 + r * DY) + 1.3e-5, th = k / HALF * Math.PI + 1.1e-5;
  const sides = [-1, 1].map((s) => outermost(y, s * Math.sin(th), Math.cos(th))).filter((v) => v > 0);
  return sides.length ? sides.reduce((a, b) => a + b) / sides.length : 0;
}));
rows = rows.map((row) => row.map((v, k) => { // bridge what arms and lips covered
  if (v) return v; let i = k, j = k; while (i >= 0 && !row[i]) i--; while (j <= HALF && !row[j]) j++;
  return i < 0 ? row[j] ?? 0 : j > HALF ? row[i] : lerp(row[i], row[j], (k - i) / (j - i));
}));
for (let n = 0; n < 3; n++) rows = rows.map((row, r) => row.map((v, k) => (v * 4 + row[Math.abs(k - 1)] + row[HALF - Math.abs(HALF - k - 1)] + rows[Math.max(0, r - 1)][k] + rows[Math.min(ROWS - 1, r + 1)][k]) / 8));

// ---------------------------------------------------------------- write
const chunks = [], views = [], accessors = [], meshes = []; let offset = 0;
const put = (array, extra) => { const b = Buffer.from(array.buffer), pad = Buffer.alloc((4 - b.length % 4) % 4); views.push({ buffer: 0, byteOffset: offset, byteLength: b.length }); chunks.push(b, pad); offset += b.length + pad.length; accessors.push({ bufferView: views.length - 1, ...extra }); return accessors.length - 1; };
for (const [name, cell] of [['Mobu', 0.05], ['Mobu, light', 0.094]]) {
  const { pos, index } = cell < 0.06 ? fair(refine(mesh(cell)), 40) : fair(mesh(cell), 4), bound = (f) => [0, 1, 2].map((k) => Math.fround(pos.reduce((m, p) => f(m, p[k]), pos[0][k])));
  if (pos.length > 65535) throw new Error('too many vertices for short indices');
  meshes.push({ name, primitives: [{
    attributes: { POSITION: put(new Float32Array(pos.flat()), { componentType: 5126, count: pos.length, type: 'VEC3', min: bound(Math.min), max: bound(Math.max) }) },
    indices: put(new Uint16Array(index), { componentType: 5123, count: index.length, type: 'SCALAR' }) }] });
  console.log(`${name}: ${pos.length} vertices, ${index.length / 3} triangles`);
}
const doc = { asset: { version: '2.0', generator: 'mobu-race scripts/bake-mobu.mjs', extras: { lipEdge: lipEdge.map((v) => Math.round(v * 1e5) / 1e5), silhouette: { y0: Y0, dy: DY, rows: rows.map((r) => r.map((v) => Math.round(v * 1e3) / 1e3)) } } },
  scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Mobu', mesh: 0 }], meshes, accessors, bufferViews: views, buffers: [{ byteLength: offset }] };
let head = Buffer.from(JSON.stringify(doc)); head = Buffer.concat([head, Buffer.alloc((4 - head.length % 4) % 4, 0x20)]);
const top = Buffer.alloc(20), mid = Buffer.alloc(8);
top.write('glTF', 0); top.writeUInt32LE(2, 4); top.writeUInt32LE(28 + head.length + offset, 8); top.writeUInt32LE(head.length, 12); top.write('JSON', 16);
mid.writeUInt32LE(offset, 0); mid.write('BIN\0', 4);
await writeFile(TARGET, Buffer.concat([top, head, mid, ...chunks]));
console.log(`wrote ${TARGET.pathname} (${((28 + head.length + offset) / 1024).toFixed(0)} KB)`);
