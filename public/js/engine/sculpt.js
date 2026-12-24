// Sculpting with distance fields: blend simple solids into one smooth surface,
// mesh it, then cut garments and markings out of offset copies of it.
// Meshes here are plain { pos, nor, idx } arrays; no renderer is involved.
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const ramp = (v, a, b) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Smooth union: `k` is the width of the fillet between two solids. */
export function smin(a, b, k) {
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return b + (a - b) * h - k * h * (1 - h);
}
/** Ellipsoid at c with radii r, pitched about X by `tilt` (positive lifts +Z). */
export function ellipsoid(x, y, z, c, r, tilt = 0) {
  x -= c[0]; y -= c[1]; z -= c[2];
  if (tilt) { const s = Math.sin(tilt), k = Math.cos(tilt); [y, z] = [y * k - z * s, y * s + z * k]; }
  const k0 = Math.hypot(x / r[0], y / r[1], z / r[2]);
  if (k0 < 1e-4) return -Math.min(...r);
  return k0 * (k0 - 1) / Math.hypot(x / (r[0] * r[0]), y / (r[1] * r[1]), z / (r[2] * r[2]));
}
/** Tapered capsule from a to b. */
export function capsule(x, y, z, a, b, ra, rb = ra) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  x -= a[0]; y -= a[1]; z -= a[2];
  const t = clamp((x * bx + y * by + z * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return Math.hypot(x - bx * t, y - by * t, z - bz * t) - (ra + (rb - ra) * t);
}

const CORNERS = Array.from({ length: 8 }, (_, c) => [c & 1, c >> 1 & 1, c >> 2 & 1]);
const EDGES = [];
for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) EDGES.push([a, a | bit]);

/** Surface nets, then two Newton steps on to the true surface for clean normals. */
export function sculpt(field, min, max, cell) {
  const n = min.map((m, i) => Math.ceil((max[i] - m) / cell) + 1);
  const at = (i, j, k) => i + n[0] * (j + n[1] * k);
  const values = new Float32Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) values[at(i, j, k)] = field(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
  const id = new Int32Array(values.length).fill(-1), pos = [], nor = [], idx = [], v = new Float32Array(8);
  const e = cell * 0.15;
  const grad = (x, y, z) => [field(x + e, y, z) - field(x - e, y, z), field(x, y + e, z) - field(x, y - e, z), field(x, y, z + e) - field(x, y, z - e)].map((d) => d / (2 * e));
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    let inside = 0;
    for (let c = 0; c < 8; c++) { v[c] = values[at(i + CORNERS[c][0], j + CORNERS[c][1], k + CORNERS[c][2])]; if (v[c] < 0) inside++; }
    if (inside === 0 || inside === 8) continue;
    const p = [0, 0, 0]; let count = 0;
    for (const [a, b] of EDGES) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]); count++;
      for (let q = 0; q < 3; q++) p[q] += CORNERS[a][q] + (CORNERS[b][q] - CORNERS[a][q]) * t;
    }
    let x = min[0] + (i + p[0] / count) * cell, y = min[1] + (j + p[1] / count) * cell, z = min[2] + (k + p[2] / count) * cell;
    for (let s = 0; s < 2; s++) {
      const g = grad(x, y, z), d = field(x, y, z) / Math.max(0.1, g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
      x -= g[0] * d; y -= g[1] * d; z -= g[2] * d;
    }
    const g = grad(x, y, z), l = Math.hypot(...g) || 1;
    id[at(i, j, k)] = pos.length / 3; pos.push(x, y, z); nor.push(g[0] / l, g[1] / l, g[2] / l);
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
    const here = values[at(i, j, k)] < 0;
    if (here !== values[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !here);
    if (here !== values[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !here);
    if (here !== values[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !here);
  }
  return { pos, nor, idx };
}

/** Keep the part of a mesh where `keep(x, y, z) > 0`, with a clean cut edge.
 *  `rim` folds that edge inwards by so much, giving cloth a visible thickness. */
export function cut(mesh, keep, rim = 0) {
  const { pos: P, nor: N } = mesh, pos = [], nor = [], idx = [], moved = new Map(), split = new Map(), hem = [];
  const f = new Float32Array(P.length / 3);
  for (let i = 0; i < f.length; i++) f[i] = keep(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
  const old = (i) => {
    if (!moved.has(i)) { moved.set(i, pos.length / 3); pos.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); nor.push(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]); }
    return moved.get(i);
  };
  const between = (a, b) => {
    const key = a < b ? a * 1e6 + b : b * 1e6 + a;
    if (!split.has(key)) {
      // Find the true crossing: a straight guess leaves curved seams ragged.
      let lo = 0, hi = 1, t = 0.5; const up = f[a] > 0;
      for (let s = 0; s < 12; s++) { t = (lo + hi) / 2; const [x, y, z] = [0, 1, 2].map((q) => P[a * 3 + q] + (P[b * 3 + q] - P[a * 3 + q]) * t); if (keep(x, y, z) > 0 === up) lo = t; else hi = t; }
      const m = [0, 1, 2].map((q) => N[a * 3 + q] + (N[b * 3 + q] - N[a * 3 + q]) * t), l = Math.hypot(...m) || 1;
      split.set(key, pos.length / 3);
      for (let q = 0; q < 3; q++) { pos.push(P[a * 3 + q] + (P[b * 3 + q] - P[a * 3 + q]) * t); nor.push(m[q] / l); }
    }
    return split.get(key);
  };
  for (let i = 0; i < mesh.idx.length; i += 3) {
    const t = [mesh.idx[i], mesh.idx[i + 1], mesh.idx[i + 2]], inside = t.map((q) => f[q] > 0), n = inside.filter(Boolean).length;
    if (n === 0) continue;
    if (n === 3) { idx.push(...t.map(old)); continue; }
    const s = inside.indexOf(n === 1), a = t[s], b = t[(s + 1) % 3], c = t[(s + 2) % 3], ab = between(a, b), ac = between(a, c);
    if (n === 1) { idx.push(old(a), ab, ac); hem.push([ab, ac]); } else { idx.push(ab, old(b), old(c), ab, old(c), ac); hem.push([ac, ab]); }
  }
  if (rim) for (const [a, b] of hem) {
    const A = pos.slice(a * 3, a * 3 + 3), B = pos.slice(b * 3, b * 3 + 3), n = nor.slice(a * 3, a * 3 + 3), k = nor.slice(b * 3, b * 3 + 3);
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    let o = [n[1] * d[2] - n[2] * d[1], n[2] * d[0] - n[0] * d[2], n[0] * d[1] - n[1] * d[0]];
    const l = -(Math.hypot(...o) || 1); o = o.map((q) => q / l);
    const at = pos.length / 3;
    pos.push(...A, ...B, ...A.map((q, i) => q - n[i] * rim), ...B.map((q, i) => q - k[i] * rim));
    for (const m of [n, k, n, k]) { const r = m.map((q, i) => q * 0.35 + o[i]), w = Math.hypot(...r) || 1; nor.push(...r.map((q) => q / w)); }
    idx.push(at, at + 2, at + 1, at + 1, at + 2, at + 3);
  }
  return { pos, nor, idx };
}
