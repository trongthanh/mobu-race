// Timber at the water's edge: the quay before the grandstand, the staging that
// carries the start gate, lantern piles, and a pair of clinker rowing boats.
import * as THREE from 'three/webgpu';
import { Bake, rng, shade, lathe } from './props.js';
import { waterAt } from '../surface.js';
import { LAKE_LEVEL } from './water.js';

const PLANK = 0xa98a63, POST = 0x5d4a37, TARRED = 0x3a2f27;

/** A driven pile: tarred and weedy below, capped above. */
function pile(b, x, z, top, r = 0.11, foot = -1.9) {
  b.add('wood', new THREE.CylinderGeometry(r * 0.92, r, top - LAKE_LEVEL - 0.12, 12).translate(0, (top + LAKE_LEVEL + 0.12) / 2, 0), POST, { p: [x, 0, z] });
  b.add('wood', new THREE.CylinderGeometry(r * 1.02, r * 1.06, LAKE_LEVEL + 0.12 - foot, 12).translate(0, (LAKE_LEVEL + 0.12 + foot) / 2, 0), 0x2b2e1e, { p: [x, 0, z] });
}
function deck(b, rand, w, d, y, cx = 0, cz = 0) {
  const n = Math.round(w / 0.19);
  for (let i = 0; i < n; i++) b.box('wood', shade(PLANK, 0.80 + rand() * 0.36), w / n - 0.012, 0.055, d + (rand() - 0.5) * 0.05, cx - w / 2 + (i + 0.5) * w / n, y - 0.028 + (rand() - 0.5) * 0.006, cz, 0, 0, 0, 0.01);
  for (const s of [-1, 0, 1]) b.box('wood', TARRED, w - 0.1, 0.14, 0.11, cx, y - 0.125, cz + s * (d / 2 - 0.18));
}
/** The quay: front edge at z = 0, running back towards +Z. */
export function createQuay({ width = 21, depth = 1.9, seed = 31 } = {}) {
  const b = new Bake(seed), rand = rng(seed), y = 0.075;
  deck(b, rand, width, depth, y, 0, depth / 2);
  b.box('wood', shade(POST, 1.1), width + 0.1, 0.17, 0.09, 0, y - 0.10, -0.03);
  const n = Math.round(width / 2.6);
  for (let i = 0; i <= n; i++) {
    const x = -width / 2 + 0.12 + i * (width - 0.24) / n, tall = i % 2 === 0 && Math.abs(x) > 2;
    pile(b, x, -0.06, tall ? 0.42 : y - 0.02, 0.105); if (i % 2) pile(b, x, depth * 0.55, y - 0.06, 0.10);
    if (tall) for (let k = 0; k < 3; k++) b.add('matte', new THREE.TorusGeometry(0.108, 0.018, 6, 16), shade(0xc6ab7a, 0.9 + rand() * 0.2), { p: [x, 0.27 + k * 0.034, -0.06], r: [Math.PI / 2, 0, 0] });
    if (i % 2 && Math.abs(x) > 1.5) b.add('matte', new THREE.TorusGeometry(0.17, 0.072, 10, 20), 0x1d1c1b, { p: [x + 0.5, -0.05, -0.15], r: [0.08, 0, 0] }); // a tyre for a fender
  }
  for (const x of [-7.4, 6.7]) { // coiled line
    for (let k = 0; k < 4; k++) b.add('matte', new THREE.TorusGeometry(0.19 - k * 0.026, 0.022, 6, 22), shade(0xc6ab7a, 0.85 + rand() * 0.25), { p: [x, y + 0.02 + k * 0.012, 0.42], r: [Math.PI / 2, 0, 0] });
  }
  const group = b.build(); group.name = 'quay'; return { group };
}
/** A square staging for the far post of the start gate. */
export function createStaging({ size = 1.5, seed = 41 } = {}) {
  const b = new Bake(seed), rand = rng(seed), h = size / 2 - 0.12;
  deck(b, rand, size, size, 0.0);
  for (const x of [-h, h]) for (const z of [-h, h]) pile(b, x, z, 0.26, 0.10);
  const group = b.build(); group.name = 'staging'; return { group };
}
/** What a lamp post stands on, out in the water. */
export function createLampPile({ seed = 51 } = {}) {
  const b = new Bake(seed);
  b.add('stone', lathe([[0, 0.05], [0.40, 0.05], [0.43, 0], [0.45, -0.12], [0.52, -0.7], [0.60, -1.9]], 12), 0x857d6f);
  b.add('stone', lathe([[0.455, 0.0], [0.47, -0.10], [0.475, -0.2]], 12), 0x4a5236);
  const group = b.build(); group.name = 'lamp-pile'; return { group };
}
/** Clinker-built rowing boat, afloat; bow towards +Z. */
export function createRowboat({ paint = 0xb95f3f, seed = 61 } = {}) {
  const b = new Bake(seed), rand = rng(seed), L = 1.45, STRAKES = 6;
  const beam = (u) => 0.56 * (1 - Math.max(0, u) ** 2.6) * (1 - 0.32 * Math.max(0, -u) ** 2.2), sheer = (u) => 0.34 + 0.15 * Math.max(0, u) ** 2 + 0.05 * u * u, keel = (u) => -0.14 + 0.13 * Math.max(0, u) ** 4;
  const at = (u, v, side, inset = 0) => { const a = v * Math.PI / 2, x = Math.sin(a) ** 0.72 * (beam(u) - inset), y = keel(u) + inset + (sheer(u) - keel(u) - inset) * (1 - Math.cos(a) ** 1.25 * 1); return [side * x, y, u * L + 0.09 * Math.max(0, u) ** 3 * v]; };
  for (const side of [-1, 1]) for (let s = 0; s < STRAKES; s++) for (const [inset, flip, col] of [[0, side > 0, s === STRAKES - 1 ? 0xf1e4cb : paint], [0.022, side < 0, 0x9a7146]]) {
    const pos = [], idx = [], N = 26, lapOut = inset ? 0 : 0.012;
    for (let i = 0; i <= N; i++) { const u = -1 + 2 * i / N; for (const [v, k] of [[s / STRAKES, 1], [(s + 1) / STRAKES, 0]]) { const p = at(u, v, side, inset); pos.push(p[0] + side * lapOut * k, p[1], p[2]); } }
    for (let i = 0; i < N; i++) { const a = i * 2, t = [a, a + 1, a + 2, a + 1, a + 3, a + 2]; idx.push(...(flip ? t.reverse() : t)); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    b.add('wood', g, shade(col, 0.9 + rand() * 0.2));
  }
  b.box('wood', shade(paint, 0.8), beam(-1) * 2 + 0.02, sheer(-1) - keel(-1), 0.05, 0, (sheer(-1) + keel(-1)) / 2, -L, 0, 0, 0, 0.012); // transom
  for (const side of [-1, 1]) for (let i = 0; i < 12; i++) { const u = -1 + i / 6, q = u + 1 / 6, a = at(u, 1, side), c = at(q, 1, side); b.beam('wood', 0x7b5535, a, c, 0.05, 0.035); }
  for (const u of [-0.62, -0.05, 0.48]) b.box('wood', shade(PLANK, 0.85 + rand() * 0.2), beam(u) * 1.86, 0.035, 0.21, 0, 0.17, u * L, 0, 0, 0, 0.01);
  for (const s of [-1, 1]) { b.rod('wood', 0xc49a63, [s * 0.18, 0.225, -1.15], [s * 0.26, 0.235, 0.75], 0.019); b.box('wood', 0xc49a63, 0.13, 0.018, 0.42, s * 0.275, 0.235, 0.94, 0, s * 0.045, 0); }
  const craft = b.build(), group = new THREE.Group(); group.name = 'rowboat'; craft.rotation.order = 'YXZ'; group.add(craft);
  return { group, animate(t) {
    const w = waterAt(group.position.x, group.position.z, t, 0), s = Math.sin(group.rotation.y), c = Math.cos(group.rotation.y);
    craft.position.y = w.height; craft.rotation.set(-(w.dx * s + w.dz * c) * 1.4, 0.03 * Math.sin(t * 0.3 + group.position.x), (w.dx * c - w.dz * s) * 1.8);
  } };
}
