// Meadow vegetation: procedurally grown trees, bushes, wildflowers and rocks.
// Everything is instanced; near trees cost two draws per variant, far trees one.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cos, dot, float, max, mix, normalize, normalViewGeometry,
  normalWorldGeometry, positionGeometry, positionLocal, positionWorld, select, sin, smoothstep,
  texture, time, uv, vec3, vec4,
} from 'three/tsl';
import { dayUniforms } from '../engine/daylight.js';
import { displaced, noise } from '../engine/tsl.js';
import { season, snowed, SNOW } from '../engine/season.js';
import { waveAt, LAKE_LEVEL } from './water.js';
import { pbr } from '../engine/textures.js';

const { lerp, clamp } = THREE.MathUtils;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const TAU = Math.PI * 2;

/** Deterministic PRNG (mulberry32). */
function prng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + next() * (hi - lo);
  next.unit = () => {
    const y = next() * 2 - 1, p = next() * TAU, r = Math.sqrt(1 - y * y);
    return V(Math.cos(p) * r, y, Math.sin(p) * r);
  };
  return next;
}

// ---------------------------------------------------------------- textures
// Leaf clusters are painted light so that a per-tree tint sets the species colour.

function paintLeaf(g, x, y, len, wid, angle, hue, light, serrate = 0) {
  g.save();
  g.translate(x, y); g.rotate(angle);
  const half = (side) => {
    for (let i = 1; i <= 10; i++) {
      const t = side > 0 ? i / 10 : 1 - i / 10;
      const w = Math.sin(Math.PI * Math.pow(t, 0.8)) * wid * (1 + serrate * ((i % 2) - 0.5));
      g.lineTo(t * len, w * side);
    }
  };
  g.beginPath(); g.moveTo(0, 0); half(1); half(-1); g.closePath();
  const grad = g.createLinearGradient(0, -wid, 0, wid);
  grad.addColorStop(0, `hsl(${hue} 46% ${light + 7}%)`);
  grad.addColorStop(0.5, `hsl(${hue} 48% ${light}%)`);
  grad.addColorStop(0.52, `hsl(${hue - 4} 50% ${light - 11}%)`);
  grad.addColorStop(1, `hsl(${hue} 46% ${light - 4}%)`);
  g.fillStyle = grad; g.fill();
  g.strokeStyle = `hsl(${hue - 12} 45% ${light + 16}% / 0.8)`;
  g.lineWidth = Math.max(1, wid * 0.11);
  g.beginPath(); g.moveTo(0, 0); g.lineTo(len * 0.9, 0); g.stroke();
  g.lineWidth = Math.max(0.6, wid * 0.05);
  for (let i = 1; i < 5; i++) {
    for (const s of [-1, 1]) {
      g.beginPath(); g.moveTo(len * i * 0.17, 0); g.lineTo(len * (i * 0.17 + 0.16), s * wid * 0.62); g.stroke();
    }
  }
  g.restore();
}

function paintBroadCluster(g, S, seed, { count, len, wid, serrate }) {
  const r = prng(seed), c = S / 2;
  g.strokeStyle = 'hsl(40 30% 30%)'; g.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + r() * 0.5;
    g.lineWidth = S * 0.008;
    g.beginPath(); g.moveTo(c, c);
    g.quadraticCurveTo(c + Math.cos(a + 0.3) * S * 0.15, c + Math.sin(a + 0.3) * S * 0.15, c + Math.cos(a) * S * 0.3, c + Math.sin(a) * S * 0.3);
    g.stroke();
  }
  for (let i = 0; i < count; i++) {
    const depth = i / count; // later leaves sit on top and are lighter
    const a = r() * TAU, d = Math.sqrt(r()) * (S * 0.47 - len * S);
    const dir = a + r.range(-1.1, 1.1), l = len * S * r.range(0.75, 1.15);
    paintLeaf(g, c + Math.cos(a) * d, c + Math.sin(a) * d, l, wid * S * r.range(0.85, 1.15), dir,
      r.range(62, 96), lerp(34, 74, depth) + r.range(-7, 10), serrate);
  }
}

/** Winter crowns: a spray of bare twigs, each with a line of rime along its top. */
function paintTwigs(g, S, seed, leaves = 0) {
  const r = prng(seed), c = S / 2; g.lineCap = 'round';
  const strokes = [];
  const grow = (x, y, a, l, w) => {
    const n = 4; let px = x, py = y;
    for (let i = 0; i < n; i++) {
      a += r.range(-0.22, 0.22); const qx = px + Math.cos(a) * l / n, qy = py + Math.sin(a) * l / n;
      if (Math.hypot(qx - c, qy - c) > S * 0.48) return; strokes.push([px, py, qx, qy, w * (1 - i / n * 0.4)]);
      if (w > S * 0.0036 && r() < 0.85) grow(qx, qy, a + (r() < 0.5 ? -1 : 1) * r.range(0.35, 0.95), l * r.range(0.45, 0.7), w * 0.62);
      px = qx; py = qy;
    }
  };
  for (let i = 0; i < 11; i++) grow(c + r.range(-0.1, 0.1) * S, c + r.range(-0.1, 0.1) * S, (i / 11) * TAU + r.range(-0.2, 0.2), S * r.range(0.32, 0.46), S * 0.0125);
  for (const [x, y, u, v, w] of strokes) { g.strokeStyle = `hsl(${r.range(18, 32)} ${r.range(12, 24)}% ${r.range(24, 40)}%)`; g.lineWidth = Math.max(2.2, w); g.beginPath(); g.moveTo(x, y); g.lineTo(u, v); g.stroke(); }
  for (const [x, y, u, v, w] of strokes) if (r() < 0.72) { g.strokeStyle = `hsl(210 30% ${r.range(86, 97)}%)`; g.lineWidth = Math.max(1.6, w * 0.7); g.beginPath(); g.moveTo(x, y - w * 0.35); g.lineTo(u, v - w * 0.35); g.stroke(); }
  for (let i = 0; i < leaves; i++) { const a = r() * TAU, d = Math.sqrt(r()) * S * 0.38; paintLeaf(g, c + Math.cos(a) * d, c + Math.sin(a) * d, S * 0.075, S * 0.026, r() * TAU, r.range(20, 32), r.range(38, 56), 0.4); }
}

function paintPineSprig(g, S, seed) {
  const r = prng(seed);
  g.lineCap = 'round';
  const sprig = (x0, y0, x1, y1, needle, n) => {
    g.strokeStyle = 'hsl(30 30% 34%)'; g.lineWidth = S * 0.012;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    const axis = Math.atan2(y1 - y0, x1 - x0);
    for (let i = 0; i < n; i++) {
      const t = i / n, x = lerp(x0, x1, t), y = lerp(y0, y1, t);
      for (const s of [-1, 1]) {
        const a = axis + s * r.range(0.55, 1.15), l = needle * r.range(0.7, 1.15) * (1 - t * 0.35);
        g.strokeStyle = `hsl(${r.range(92, 125)} ${r.range(24, 42)}% ${r.range(44, 76)}%)`;
        g.lineWidth = S * r.range(0.007, 0.011);
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
      }
    }
  };
  // The sprig runs along +x of the canvas: card u is the distance out along the bough.
  const c = S / 2;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const x = S * (0.1 + i * 0.22);
      sprig(x, c, x + S * 0.22, c + s * S * (0.3 - i * 0.055), S * 0.12, 22);
    }
  }
  sprig(S * 0.02, c, S * 0.88, c, S * 0.14, 60);
}

/** Canvas painting → texture whose mip chain keeps alpha-test coverage, so
 *  distant crowns do not thin out, and whose transparent texels carry leaf
 *  colour rather than black. */
function cutoutTexture(paint) {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  paint(g, S);
  let data = new Uint8Array(g.getImageData(0, 0, S, S).data.buffer);
  const mean = [0, 0, 0]; let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 200) { for (let k = 0; k < 3; k++) mean[k] += data[i + k]; n++; }
  }
  for (let k = 0; k < 3; k++) mean[k] /= n || 1;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 8) for (let k = 0; k < 3; k++) data[i + k] = mean[k];
  }
  const coverage = (d, scale) => {
    let hit = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] * scale >= 128) hit++;
    return hit / (d.length / 4);
  };
  const target = coverage(data, 1);
  const mipmaps = [{ data, width: S, height: S }];
  let prev = data; // unscaled chain, so that alpha rescaling does not compound
  for (let w = S / 2; w >= 1; w /= 2) {
    const next = new Uint8Array(w * w * 4);
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        let a = 0, wsum = 0; const rgb = [0, 0, 0];
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const s = ((y * 2 + dy) * w * 2 + x * 2 + dx) * 4;
          const weight = prev[s + 3] + 1;
          a += prev[s + 3]; wsum += weight;
          for (let k = 0; k < 3; k++) rgb[k] += prev[s + k] * weight;
        }
        for (let k = 0; k < 3; k++) next[o + k] = rgb[k] / wsum;
        next[o + 3] = a / 4;
      }
    }
    prev = next;
    let lo = 0.5, hi = 6;
    for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (coverage(next, m) < target) lo = m; else hi = m; }
    const out = next.slice();
    for (let i = 3; i < out.length; i += 4) out[i] = Math.min(255, out[i] * hi);
    mipmaps.push({ data: out, width: w, height: w });
  }
  const t = new THREE.DataTexture(data, S, S);
  t.mipmaps = mipmaps;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function birchBarkTexture() {
  const S = 256, canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const g = canvas.getContext('2d'), r = prng(91);
  g.fillStyle = '#bdb6a4'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(255,252,240,0.35)' : 'rgba(120,112,98,0.18)';
    g.fillRect(r() * S, r() * S, r.range(4, 30), r.range(1, 4));
  }
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(42,36,30,${r.range(0.45, 0.9)})`;
    g.beginPath(); g.ellipse(r() * S, r() * S, r.range(3, i < 8 ? 34 : 16), r.range(1, i < 8 ? 9 : 3), 0, 0, TAU); g.fill();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------------------------------------------------------------- geometry

class Builder {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.f = []; this.i = []; }
  vert(p, n, u, v, c, flutter = 0) {
    this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.uv.push(u, v);
    this.c.push(c[0], c[1], c[2]); this.f.push(flutter);
    return this.p.length / 3 - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('flutter', new THREE.Float32BufferAttribute(this.f, 1));
    g.setIndex(this.i);
    return g;
  }

  /** Tapered tube along `pts`; returns nothing. radii matches pts. */
  tube(pts, radii, sides, { flare = 0, tint = [1, 1, 1], uvScale = 1, forceUv = null } = {}) {
    let side = V(1, 0, 0), len = 0, prevRing = null;
    const uRepeat = Math.max(1, Math.round(radii[0] * TAU * uvScale));
    for (let k = 0; k < pts.length; k++) {
      const dir = pts[Math.min(k + 1, pts.length - 1)].clone().sub(pts[Math.max(k - 1, 0)]).normalize();
      side.sub(dir.clone().multiplyScalar(side.dot(dir)));
      if (side.lengthSq() < 1e-4) side.set(0, 0, 1).sub(dir.clone().multiplyScalar(dir.z));
      side.normalize();
      const other = dir.clone().cross(side);
      if (k) len += pts[k].distanceTo(pts[k - 1]);
      const ring = [];
      const low = flare ? Math.pow(clamp(1 - pts[k].y / 0.45, 0, 1), 2) : 0;
      for (let j = 0; j <= sides; j++) {
        const a = (j / sides) * TAU;
        const nrm = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a));
        const lobes = 1 + low * flare * (0.6 + 0.6 * Math.max(0, Math.sin(a * 5 + 1.3)));
        const p = pts[k].clone().addScaledVector(nrm, radii[k] * lobes);
        const u = forceUv ? forceUv[0] : (j / sides) * uRepeat, v = forceUv ? forceUv[1] : len * uvScale;
        ring.push(this.vert(p, nrm, u, v, tint));
      }
      if (prevRing) {
        for (let j = 0; j < sides; j++) {
          this.tri(prevRing[j], prevRing[j + 1], ring[j]);
          this.tri(prevRing[j + 1], ring[j + 1], ring[j]);
        }
      }
      prevRing = ring;
    }
  }

  /** A textured quad with half-axes ax/ay; `normalAt` gives the shading normal. */
  card(centre, ax, ay, normalAt, tint, flutter = 1) {
    const ids = [];
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = centre.clone().addScaledVector(ax, sx).addScaledVector(ay, sy);
      ids.push(this.vert(p, normalAt(p), (sx + 1) / 2, (sy + 1) / 2, tint, flutter));
    }
    this.tri(ids[0], ids[1], ids[2]); this.tri(ids[0], ids[2], ids[3]);
  }
}

/** A bent path from `from` heading `dir`, curving toward `bend`. */
function path(r, from, dir, length, segments, bend, wobble) {
  const pts = [from.clone()], d = dir.clone().normalize(), p = from.clone();
  for (let k = 1; k <= segments; k++) {
    d.addScaledVector(bend, 1 / segments).addScaledVector(r.unit(), wobble).normalize();
    p.addScaledVector(d, length / segments);
    pts.push(p.clone());
  }
  return pts;
}
const taper = (pts, r0, r1) => pts.map((_, k) => lerp(r0, r1, k / (pts.length - 1)));
const along = (pts, t) => {
  const f = t * (pts.length - 1), k = Math.min(pts.length - 2, Math.floor(f));
  return { p: pts[k].clone().lerp(pts[k + 1], f - k), d: pts[k + 1].clone().sub(pts[k]).normalize() };
};

/** One clump of leaf cards, shaded as part of a crown centred on `crown`. */
function clump(b, r, centre, radius, count, size, crown, radii) {
  const hueShift = r.range(-1, 1);
  for (let i = 0; i < count; i++) {
    const off = r.unit().multiplyScalar(radius * Math.pow(r(), 0.4));
    off.y *= 0.75;
    const p = centre.clone().add(off);
    const out = p.clone().sub(crown).divide(radii);
    const reach = clamp(out.length(), 0, 1.3);
    const local = off.clone().divideScalar(radius);
    // Dark at the heart and underside, bright on the outer upper shell.
    const ao = clamp(0.18 + 0.62 * reach * reach + 0.2 * local.y + 0.12 * out.y, 0.22, 1);
    const jitter = r.range(0.86, 1.12);
    const tint = [ao * jitter * (1 + 0.07 * hueShift), ao * jitter, ao * jitter * (1 - 0.1 * hueShift)];
    const face = out.clone().normalize().multiplyScalar(0.8).add(r.unit()).normalize();
    const ax = face.clone().cross(r.unit()).normalize();
    const ay = face.clone().cross(ax).normalize();
    const s = size * r.range(0.75, 1.2) * 0.5;
    const normalAt = (q) => q.clone().sub(crown).divide(radii).normalize()
      .multiplyScalar(0.55).add(q.clone().sub(centre).divideScalar(radius).multiplyScalar(0.65)).add(V(0, 0.2, 0)).normalize();
    b.card(p, ax.multiplyScalar(s), ay.multiplyScalar(s), normalAt, tint, 1);
  }
}

/** Oak and birch: trunk → limbs → boughs, with leaf clumps on the bough ends. */
function broadleaf(seed, o) {
  const r = prng(seed), wood = new Builder(), leaves = new Builder();
  const crown = V(0, o.crownY, 0), radii = V(o.crownR, o.crownH, o.crownR);
  const tips = [];
  const trunk = path(r, V(0, -0.2, 0), V(r.range(-0.06, 0.06), 1, r.range(-0.06, 0.06)), o.trunk + 0.2, 7, V(), 0.05);
  wood.tube(trunk, taper(trunk, o.radius, o.radius * 0.66), 10, { flare: 0.7, uvScale: 1.1 });
  const top = trunk[trunk.length - 1];
  const leader = path(r, top, V(0, 1, 0), o.crownY + o.crownH * 0.55 - o.trunk, 5, V(), 0.12);
  wood.tube(leader, taper(leader, o.radius * 0.66, 0.02), 6, { uvScale: 1.1 });
  tips.push(leader[leader.length - 1]);

  for (let i = 0; i < o.limbs; i++) {
    const a = i * 2.39996 + r.range(-0.35, 0.35);
    const h = i / (o.limbs - 1);
    const start = along(h < 0.45 ? trunk : leader, h < 0.45 ? 0.72 + h * 0.6 : (h - 0.45) * 1.1).p;
    const rise = lerp(o.rise[0], o.rise[1], h);
    const dir = V(Math.cos(a), rise, Math.sin(a)).normalize();
    // Reach to the crown shell so the silhouette follows the species' shape.
    const goal = V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(o.crownR * lerp(0.95, 0.55, h)).add(V(0, lerp(o.crownY - o.crownH * 0.35, o.crownY + o.crownH * 0.6, h), 0));
    const length = Math.max(0.6, goal.distanceTo(start) * r.range(0.9, 1.08));
    const toward = goal.clone().sub(start).normalize().lerp(dir, 0.45);
    const limb = path(r, start, toward, length, 6, V(0, o.bend, 0), 0.14);
    const r0 = o.radius * lerp(0.46, 0.3, h);
    wood.tube(limb, taper(limb, r0, 0.018), 6, { uvScale: 1.2 });
    tips.push(limb[limb.length - 1]);
    for (let j = 0; j < o.boughs; j++) {
      const at = along(limb, lerp(0.35, 0.88, (j + r() * 0.6) / o.boughs));
      const out = at.d.clone().add(r.unit().multiplyScalar(0.95)).add(V(0, 0.25, 0)).normalize();
      const bough = path(r, at.p, out, length * r.range(0.3, 0.55), 4, V(0, o.bend * 0.7, 0), 0.18);
      wood.tube(bough, taper(bough, r0 * 0.42, 0.01), 4, { uvScale: 1.4 });
      tips.push(bough[bough.length - 1]);
      const twig = along(bough, 0.5);
      const t = path(r, twig.p, twig.d.clone().add(r.unit()).normalize(), length * 0.22, 2, V(), 0.2);
      wood.tube(t, taper(t, r0 * 0.18, 0.006), 3, { uvScale: 1.4 });
      tips.push(t[t.length - 1]);
    }
  }
  const per = Math.round(o.cards / tips.length);
  for (const tip of tips) clump(leaves, r, tip, o.clump * r.range(0.8, 1.2), per, o.leaf, crown, radii);
  return { wood: wood.geometry(), leaves: leaves.geometry(), height: o.crownY + o.crownH };
}

const SPECIES = {
  oak: { trunk: 1.35, radius: 0.24, crownY: 2.95, crownR: 1.75, crownH: 1.4, limbs: 9, boughs: 3, rise: [0.35, 1.4], bend: 0.35, clump: 0.44, cards: 1300, leaf: 0.46 },
  birch: { trunk: 1.7, radius: 0.098, crownY: 3.05, crownR: 0.95, crownH: 1.55, limbs: 12, boughs: 3, rise: [0.8, 1.9], bend: -0.55, clump: 0.34, cards: 800, leaf: 0.29 },
};

function pine(seed) {
  const r = prng(seed), wood = new Builder(), leaves = new Builder();
  const H = 4.55;
  const trunk = path(r, V(0, -0.2, 0), V(0, 1, 0), H + 0.1, 10, V(), 0.012);
  wood.tube(trunk, trunk.map((_, k) => lerp(0.17, 0.012, k / 10)), 8, { flare: 0.6, uvScale: 1.2 });
  const tiers = 15;
  for (let t = 0; t < tiers; t++) {
    const h = t / (tiers - 1);
    const y = lerp(0.75, H - 0.38, h) + r.range(-0.07, 0.07);
    const reach = lerp(1.45, 0.22, Math.pow(h, 0.95));
    const n = h < 0.75 ? 7 : 5;
    for (let i = 0; i < n; i++) {
      const a = t * 1.7 + (i / n) * TAU + r.range(-0.3, 0.3);
      const len = reach * r.range(0.8, 1.12);
      const dir = V(Math.cos(a), lerp(-0.12, 0.45, h), Math.sin(a)).normalize();
      const from = V(0, y + r.range(-0.08, 0.08), 0);
      const pts = path(r, from, dir, len, 3, V(0, 0.22, 0), 0.06);
      wood.tube(pts, taper(pts, lerp(0.045, 0.018, h), 0.006), 3, { uvScale: 1.5 });
      // Two roofed halves of needles along the bough, drooping either side.
      const tipDir = pts[3].clone().sub(from);
      const axis = tipDir.clone().normalize();
      const across = axis.clone().cross(UP).normalize();
      const mid = from.clone().addScaledVector(tipDir, 0.56);
      const half = tipDir.length() * 0.58;
      const width = Math.max(0.16, len * 0.34);
      const ao = lerp(0.62, 1, h) * r.range(0.85, 1.12);
      const normalAt = (q) => {
        const radial = V(q.x, 0, q.z);
        const dist = radial.length() / Math.max(0.2, reach);
        return radial.normalize().multiplyScalar(0.35 + dist * 0.45).add(V(0, 0.75, 0)).normalize();
      };
      for (const s of [-1, 1]) {
        const ay = across.clone().multiplyScalar(s * width * 0.5).add(V(0, -width * 0.2, 0));
        const c = mid.clone().addScaledVector(ay, 0.55);
        const ids = [];
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const p = c.clone().addScaledVector(axis, sx * half).addScaledVector(ay, sy * 0.9);
          const inner = sx < 0 ? 0.55 : 1;
          ids.push(leaves.vert(p, normalAt(p), (sx + 1) / 2, 0.5 + s * sy * 0.45, [ao * inner, ao * inner, ao * inner], 0.5));
        }
        leaves.tri(ids[0], ids[1], ids[2]); leaves.tri(ids[0], ids[2], ids[3]);
      }
      // A hanging tuft breaks up the flat tier when seen from the side.
      const ax = axis.clone().multiplyScalar(half * 0.7);
      const down = V(0, width * 0.55, 0);
      leaves.card(mid.clone().add(V(0, -width * 0.18, 0)), ax, down, normalAt, [ao * 0.66, ao * 0.66, ao * 0.66], 0.5);
    }
  }
  for (let i = 0; i < 5; i++) { // leader
    const a = (i / 5) * Math.PI;
    leaves.card(V(0, H - 0.18, 0), V(0, 0.36, 0), V(Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14),
      (q) => V(q.x, 0.4, q.z).normalize(), [1, 1, 1], 0.5);
  }
  return { wood: wood.geometry(), leaves: leaves.geometry(), height: H };
}

/** Far trees: one mesh, a few big cards. uv.x < 0 marks the opaque trunk. */
function farBroadleaf() {
  const r = prng(501), b = new Builder();
  const crown = V(0, 2.95, 0), radii = V(1.75, 1.4, 1.75);
  b.tube([V(0, -0.2, 0), V(0, 1.4, 0), V(0, 2.8, 0)], [0.24, 0.18, 0.05], 5, { tint: [0.16, 0.11, 0.08], forceUv: [-1, 0] });
  clump(b, r, crown, 0.9, 14, 1.2, crown, radii);
  for (let i = 0; i < 11; i++) {
    const a = i * 2.39996, y = -0.75 + (i / 10) * 1.6;
    const ring = Math.sqrt(Math.max(0.15, 1 - (y / 1.25) ** 2));
    clump(b, r, V(Math.cos(a) * ring * 1.2, 2.95 + y * 0.95, Math.sin(a) * ring * 1.2), 0.6, 8, 0.85, crown, radii);
  }
  return b.geometry();
}

function farPine() {
  const r = prng(502), b = new Builder();
  b.tube([V(0, -0.2, 0), V(0, 2, 0), V(0, 4.1, 0)], [0.17, 0.11, 0.02], 4, { tint: [0.13, 0.09, 0.07], forceUv: [-1, 0] });
  for (let t = 0; t < 8; t++) {
    const h = t / 7, y = lerp(0.95, 4.1, h), reach = lerp(1.4, 0.34, h);
    for (let i = 0; i < 5; i++) {
      const a = t * 1.1 + (i / 5) * TAU + r.range(-0.25, 0.25);
      const out = V(Math.cos(a), 0, Math.sin(a));
      const ax = out.clone().multiplyScalar(reach * 0.56).add(V(0, -reach * 0.17, 0));
      const ay = V(-out.z, 0.0, out.x).multiplyScalar(reach * 0.42).add(V(0, reach * 0.16, 0));
      const ao = lerp(0.6, 1, h) * r.range(0.85, 1.1);
      b.card(out.clone().multiplyScalar(reach * 0.48).add(V(0, y, 0)), ax, ay,
        (q) => V(q.x, 0.8, q.z).normalize(), [ao, ao, ao], 0.3);
    }
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI;
    b.card(V(0, 4.2, 0), V(0, 0.42, 0), V(Math.cos(a) * 0.22, 0, Math.sin(a) * 0.22), (q) => V(q.x, 0.4, q.z).normalize(), [1, 1, 1], 0.3);
  }
  return b.geometry();
}

function bush() {
  const r = prng(77), b = new Builder();
  const crown = V(0, 0.2, 0), radii = V(0.75, 0.65, 0.75);
  clump(b, r, V(0, 0.42, 0), 0.46, 60, 0.3, crown, radii);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.39996, d = r.range(0.35, 0.58);
    clump(b, r, V(Math.cos(a) * d, r.range(0.18, 0.55), Math.sin(a) * d), r.range(0.24, 0.34), 22, 0.25, crown, radii);
  }
  return b.geometry();
}

/** A tuft of three blooms; `petal` marks what takes the per-instance colour. */
function flowerTuft() {
  const r = prng(33), b = new Builder(), petal = [];
  const add = (p, n, c, isPetal, flutter = 0) => { petal.push(isPetal); return b.vert(p, n, 0, 0, c, flutter); };
  const stemC = [0.09, 0.17, 0.035], leafC = [0.11, 0.22, 0.045];
  const blade = (from, to, width, colour) => {
    const side = to.clone().sub(from).cross(r.unit()).normalize().multiplyScalar(width);
    const mid = from.clone().lerp(to, 0.5).add(V(r.range(-0.03, 0.03), 0.02, r.range(-0.03, 0.03)));
    const n = V(r.range(-0.3, 0.3), 1, r.range(-0.3, 0.3)).normalize();
    const a = add(from.clone().sub(side), n, colour, 0), c = add(from.clone().add(side), n, colour, 0);
    const d = add(mid.clone().sub(side), n, colour, 0, 0.3), e = add(mid.clone().add(side), n, colour, 0, 0.3);
    const tip = add(to, n, colour, 0, 0.6);
    b.tri(a, c, d); b.tri(c, e, d); b.tri(d, e, tip);
  };
  for (let s = 0; s < 3; s++) {
    const a = (s / 3) * TAU + r.range(-0.4, 0.4), lean = s ? r.range(0.07, 0.14) : 0.02;
    const head = V(Math.cos(a) * lean, s ? r.range(0.2, 0.3) : 0.37, Math.sin(a) * lean);
    blade(V(Math.cos(a) * 0.02, -0.03, Math.sin(a) * 0.02), head, 0.008, stemC);
    const nrm = V(head.x * 2 + r.range(-0.2, 0.2), 1, head.z * 2 + r.range(-0.2, 0.2)).normalize();
    const u = nrm.clone().cross(V(1, 0, 0)).normalize(), w = nrm.clone().cross(u);
    const R = r.range(0.055, 0.075), P = 7;
    const at = (ang, d, lift) => head.clone().addScaledVector(u, Math.cos(ang) * d).addScaledVector(w, Math.sin(ang) * d).addScaledVector(nrm, lift);
    for (let i = 0; i < P; i++) {
      const ang = (i / P) * TAU;
      const base = add(at(ang, 0.008, 0), nrm, [0.75, 0.75, 0.75], 1, 0.6);
      const l = add(at(ang - 0.36, R * 0.72, R * 0.22), nrm, [1, 1, 1], 1, 0.6);
      const tip = add(at(ang, R, R * 0.28), nrm, [1, 1, 1], 1, 0.6);
      const rt = add(at(ang + 0.36, R * 0.72, R * 0.22), nrm, [1, 1, 1], 1, 0.6);
      b.tri(base, l, tip); b.tri(base, tip, rt);
    }
    const eye = [0.75, 0.42, 0.02];
    const mid = add(at(0, 0, R * 0.34), nrm, eye, 0, 0.6);
    const ring = Array.from({ length: 6 }, (_, i) => add(at((i / 6) * TAU, R * 0.3, R * 0.1), nrm, [0.5, 0.25, 0.01], 0, 0.6));
    for (let i = 0; i < 6; i++) b.tri(mid, ring[i], ring[(i + 1) % 6]);
  }
  for (let i = 0; i < 9; i++) {
    const a = i * 2.39996, d = r.range(0.07, 0.17);
    blade(V(Math.cos(a) * 0.015, -0.03, Math.sin(a) * 0.015), V(Math.cos(a) * d, r.range(0.07, 0.2), Math.sin(a) * d), r.range(0.012, 0.019), leafC);
  }
  const g = b.geometry();
  g.setAttribute('petal', new THREE.Float32BufferAttribute(petal, 1));
  return g;
}

/** A stand of cattails: arching blades round a few stems with brown heads. */
function reedClump() {
  const r = prng(61), b = new Builder();
  const strip = (from, height, lean, dir, width, colour, bendUp = 1) => {
    const side = V(-Math.sin(dir), 0, Math.cos(dir)), out = V(Math.cos(dir), 0, Math.sin(dir)); let prev = null;
    for (let k = 0; k <= 5; k++) {
      const t = k / 5, w = width * (1 - t ** 2.2) + 0.0015, p = from.clone().addScaledVector(out, lean * t * t).add(V(0, height * t * (1 - 0.16 * bendUp * t * t * lean * 2), 0));
      const n = V(out.x * 0.5, 0.75, out.z * 0.5).normalize(), c = colour.map((v) => v * lerp(0.55, 1.15, t));
      const row = [b.vert(p.clone().addScaledVector(side, -w), n, 0, 0, c, t * 0.5), b.vert(p.clone().addScaledVector(side, w), n, 0, 0, c, t * 0.5)];
      if (prev) { b.tri(prev[0], prev[1], row[0]); b.tri(prev[1], row[1], row[0]); } prev = row;
    }
  };
  for (let i = 0; i < 26; i++) {
    const a = i * 2.39996, d = 0.05 + 0.26 * Math.sqrt(r()), root = V(Math.cos(a) * d, -0.05, Math.sin(a) * d);
    strip(root, r.range(0.75, 1.35), r.range(0.10, 0.42), a + r.range(-0.5, 0.5), r.range(0.011, 0.018), i % 6 === 0 ? [0.36, 0.30, 0.10] : [0.12 + r() * 0.07, 0.24 + r() * 0.07, 0.05]);
  }
  for (let i = 0; i < 5; i++) {
    const a = i * 2.1, d = r.range(0.04, 0.2), h = r.range(1.15, 1.55), top = V(Math.cos(a) * (d + 0.07), h, Math.sin(a) * (d + 0.07)), root = V(Math.cos(a) * d, -0.05, Math.sin(a) * d);
    const at = (t) => root.clone().lerp(top, t);
    b.tube([root, at(0.5), top], [0.008, 0.007, 0.005], 4, { tint: [0.19, 0.27, 0.09], forceUv: [0, 0] });
    b.tube([at(0.80), at(0.815), at(0.92), at(0.935)], [0.004, 0.024, 0.024, 0.004], 7, { tint: [0.17, 0.075, 0.028], forceUv: [0, 0] });
  }
  const g = b.geometry(); g.setAttribute('petal', new THREE.Float32BufferAttribute(new Float32Array(b.p.length / 3), 1));
  return g;
}
/** Overlapping lily pads, each notched, veined and turned up at the rim. */
function lilyPads() {
  const r = prng(19), b = new Builder();
  for (const [x, z, R] of [[0, 0, 0.27], [0.36, 0.16, 0.20], [-0.27, 0.30, 0.22], [0.10, -0.38, 0.17], [-0.36, -0.17, 0.15]]) {
    const notch = r.range(0, TAU), hue = r.range(0.85, 1.15), N = 22, lift = r.range(0.004, 0.016);
    const mid = b.vert(V(x, lift + 0.004, z), UP, 0, 0, [0.20 * hue, 0.34 * hue, 0.09]); let prev = null;
    for (let i = 0; i <= N; i++) {
      const a = notch + 0.17 + i / N * (TAU - 0.34), vein = i % 2 ? 0.84 : 1.06, w = 1 + 0.03 * Math.sin(a * 5 + x * 9), row = [];
      for (const [t, y, k] of [[0.55, 0.002, 1], [0.93, 0.003, 0.92], [1, 0.020, 1.3]]) {
        const c = Math.cos(a), s = Math.sin(a), red = t === 1 ? 0.07 : 0;
        row.push(b.vert(V(x + c * R * t * w, lift + y, z + s * R * t * w), V(-c * (t === 1 ? 0.6 : 0.05), 1, -s * (t === 1 ? 0.6 : 0.05)).normalize(), 0, 0, [(0.115 * vein * k + red) * hue, 0.245 * vein * k * hue, 0.055 * k]));
      }
      if (prev) { b.tri(mid, row[0], prev[0]); for (let q = 0; q < 2; q++) { b.tri(prev[q], row[q], row[q + 1]); b.tri(prev[q], row[q + 1], prev[q + 1]); } }
      prev = row;
    }
  }
  const g = b.geometry(); g.setAttribute('petal', new THREE.Float32BufferAttribute(new Float32Array(b.p.length / 3), 1));
  return g;
}
/** An open lotus: three whorls of cupped petals about a golden heart. */
function lotusBloom() {
  const b = new Builder(), petal = [];
  for (const [count, len, wide, rise, turn, lo] of [[9, 0.165, 0.050, 0.35, 0, 0.92], [8, 0.150, 0.048, 0.85, 0.35, 0.98], [6, 0.115, 0.040, 1.18, 0.1, 1.05]]) for (let i = 0; i < count; i++) {
    const a = i / count * TAU + turn, out = V(Math.cos(a), 0, Math.sin(a)), side = V(-out.z, 0, out.x); let prev = null;
    for (let k = 0; k <= 4; k++) {
      const t = k / 4, w = wide * Math.sin(Math.PI * Math.min(0.97, 0.12 + t * 0.86)) ** 0.8, e = rise * (0.75 + 0.45 * t), p = out.clone().multiplyScalar(0.02 + Math.cos(e) * len * t).add(V(0, 0.035 + Math.sin(e) * len * t, 0));
      const n = out.clone().multiplyScalar(-Math.sin(e)).add(V(0, Math.cos(e), 0)).normalize(), c = lerp(1.0, 0.72, t) * lo, tint = [Math.min(1.1, c * 1.05), lerp(1, 0.52, t) * lo, lerp(1, 0.70, t) * lo];
      const row = [-1, 0, 1].map((q) => { petal.push(1); return b.vert(p.clone().addScaledVector(side, q * w).addScaledVector(n, Math.abs(q) * w * 0.35), n.clone().addScaledVector(side, -q * 0.45).normalize(), 0, 0, tint, 0.15 * t); });
      if (prev) for (let q = 0; q < 2; q++) { b.tri(prev[q], prev[q + 1], row[q]); b.tri(prev[q + 1], row[q + 1], row[q]); }
      prev = row;
    }
  }
  const before = b.p.length / 3; b.tube([V(0, 0.03, 0), V(0, 0.065, 0), V(0, 0.075, 0)], [0.016, 0.030, 0.004], 9, { tint: [0.85, 0.52, 0.05], forceUv: [0, 0] });
  for (let i = before; i < b.p.length / 3; i++) petal.push(0);
  const g = b.geometry(); g.setAttribute('petal', new THREE.Float32BufferAttribute(petal, 1));
  return g;
}

function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const s = (t) => t * t * (3 - 2 * t);
  const xf = s(x - xi), yf = s(y - yi), zf = s(z - zi);
  const h = (a, b, c) => {
    let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1103515245);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const face = (k) => lerp(lerp(h(xi, yi, k), h(xi + 1, yi, k), xf), lerp(h(xi, yi + 1, k), h(xi + 1, yi + 1, k), xf), yf);
  return lerp(face(zi), face(zi + 1), zf);
}

function rock(seed) {
  const r = prng(seed);
  const g = new THREE.IcosahedronGeometry(1, 5); // non-indexed
  const pos = g.attributes.position;
  const cuts = Array.from({ length: 11 }, () => ({ n: r.unit(), d: r.range(0.66, 0.92) }));
  const shape = (p) => {
    const d = p.clone().normalize();
    const f = (k, o) => noise3(d.x * k + seed + o, d.y * k + o, d.z * k + o) - 0.5;
    const q = d.clone().multiplyScalar(1 + f(1.4, 0) * 0.55 + f(3.1, 7) * 0.22);
    for (const c of cuts) { const over = q.dot(c.n) - c.d; if (over > 0) q.addScaledVector(c.n, -over * 0.93); }
    q.multiplyScalar(1 + f(7, 19) * 0.09 + f(15, 29) * 0.035);
    q.y *= 0.72;
    if (q.y < -0.28) q.y = -0.28 + (q.y + 0.28) * 0.2;
    q.y += 0.2; // rest slightly buried
    return q;
  };
  const p = V();
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, ...shape(p.fromBufferAttribute(pos, i)).toArray());
  // Box-projected UVs per face, and a crease-preserving blend of smooth and flat normals.
  const smooth = new Map(), key = (v) => `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
  const tri = [V(), V(), V()], faces = [];
  for (let i = 0; i < pos.count; i += 3) {
    tri.forEach((v, k) => v.fromBufferAttribute(pos, i + k));
    const n = tri[1].clone().sub(tri[0]).cross(tri[2].clone().sub(tri[0]));
    faces.push(n);
    for (const v of tri) { const k = key(v); if (!smooth.has(k)) smooth.set(k, V()); smooth.get(k).add(n); }
  }
  const uvs = new Float32Array(pos.count * 2), nrm = new Float32Array(pos.count * 3), col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 3) {
    const fn = faces[i / 3].clone().normalize();
    const ax = Math.abs(fn.x), ay = Math.abs(fn.y), az = Math.abs(fn.z);
    for (let k = 0; k < 3; k++) {
      p.fromBufferAttribute(pos, i + k);
      const [u, v] = ax > ay && ax > az ? [p.z * -Math.sign(fn.x), p.y] : ay > az ? [p.x, -p.z * Math.sign(fn.y)] : [p.x * Math.sign(fn.z), p.y];
      uvs.set([u * 0.75, v * 0.75], (i + k) * 2);
      const sn = smooth.get(key(p)).clone().normalize().lerp(fn, 0.45).normalize();
      nrm.set(sn.toArray(), (i + k) * 3);
      const shade = clamp(0.45 + (p.y + 0.05) * 1.1, 0.4, 1);
      col.set([shade, shade, shade], (i + k) * 3);
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// ---------------------------------------------------------------- materials

/** Whole-plant sway plus leaf flutter. iData = (x, z, scale, height at s=1). */
function windNode(sway, flutterAmp) {
  const d = attribute('iData', 'vec4');
  const phase = d.x.mul(0.37).add(d.y.mul(0.23));
  const h = positionGeometry.y.div(d.w).clamp(0, 1.2);
  const bend = h.mul(h).mul(d.z).mul(sway);
  const gust = sin(time.mul(0.31).add(phase.mul(0.2))).mul(0.4).add(0.8);
  const x = sin(time.mul(1.15).add(phase)).add(sin(time.mul(2.3).add(phase.mul(1.7))).mul(0.3)).mul(gust);
  const z = cos(time.mul(0.85).add(phase.mul(1.3))).mul(0.6);
  let offset = vec3(x, 0, z).mul(bend);
  if (flutterAmp) {
    const q = dot(positionGeometry, vec3(7.1, 11.3, 13.7));
    const f = vec3(sin(time.mul(4.7).add(q)), sin(time.mul(5.9).add(q.mul(1.3))), sin(time.mul(3.9).add(q.mul(2.1))));
    offset = offset.add(f.mul(attribute('flutter', 'float')).mul(d.z).mul(flutterAmp).mul(gust));
  }
  return displaced(positionLocal.add(offset));
}

/** Light coming through thin leaves: strongest looking toward the sun. */
function transmission(albedo) {
  const view = normalize(positionWorld.sub(cameraPosition));
  const toward = max(dot(view, dayUniforms.sunDir), 0).pow(4).mul(0.42);
  const behind = max(dot(normalWorldGeometry, dayUniforms.sunDir).negate(), 0).mul(0.2);
  const day = float(1).sub(dayUniforms.night);
  return albedo.mul(vec3(1.15, 1.1, 0.55)).mul(vec3(dayUniforms.sunColor)).mul(toward.add(behind)).mul(day.mul(day));
}

function foliageMaterial(map, { sway = 0.05, far = false, laden = 0 } = {}) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.92, metalness: 0, vertexColors: true });
  const t = texture(map, uv());
  const tint = attribute('iTint', 'vec3');
  const solid = uv().x.lessThan(-0.5);
  let rgb = far ? select(solid, vec3(1), t.rgb.mul(tint)) : t.rgb.mul(tint);
  if (laden) { // snow lies along the boughs, heaviest where they face the sky
    const p = positionWorld, clot = noise(p.xz.mul(0.31).add(p.y.mul(0.43))).r.mul(0.65).add(noise(p.xz.mul(1.7).add(p.y.mul(1.1))).g.mul(0.35));
    const cover = smoothstep(0.50, 0.68, clot.add(normalWorldGeometry.y.mul(0.22)).add(t.g.mul(0.10)).add(laden - 0.5)).toVar();
    const white = mix(rgb, vec3(...SNOW).mul(1.12), cover.mul(0.94)); rgb = far ? select(solid, rgb, white) : white;
  }
  m.colorNode = vec4(rgb, far ? select(solid, float(1), t.a) : t.a);
  m.alphaTest = 0.5;
  // Bent normals are authored per vertex; do not flip them on back faces.
  m.normalNode = normalViewGeometry;
  m.emissiveNode = season.winter ? rgb.mul(attribute('color', 'vec3')).mul(vec3(dayUniforms.haze)).mul(vec3(0.05, 0.07, 0.10)) : transmission(rgb.mul(attribute('color', 'vec3')));
  m.envMapIntensity = 0.8;
  m.positionNode = windNode(sway, far ? 0 : 0.016);
  return m;
}

function barkMaterial(birchMap) {
  const bark = pbr('bark');
  const m = new THREE.MeshStandardNodeMaterial({ vertexColors: true, metalness: 0, roughness: 0.95 });
  if (birchMap) {
    m.map = birchMap;
    m.normalScale.set(0.35, 0.35);
  } else {
    m.map = bark.map;
    m.aoMap = bark.arm;
    m.roughnessMap = bark.arm;
    m.color.setRGB(1.05, 0.98, 0.9);
  }
  m.normalMap = bark.normalMap;
  m.positionNode = windNode(0.05, 0);
  return snowed(m, { from: 0.12, to: 0.5 });
}

function rockMaterial() {
  const set = pbr('rock'), grass = pbr('grass');
  const m = new THREE.MeshStandardNodeMaterial({ vertexColors: true, metalness: 0 });
  m.normalMap = set.normalMap;
  m.roughnessMap = set.arm;
  m.aoMap = set.arm;
  m.roughness = 1;
  const base = texture(set.map, uv()).rgb.mul(attribute('iTint', 'vec3'));
  const grain = texture(grass.map, uv().mul(2.3)).rgb;
  // Moss settles in broken patches on upward faces, frayed by the grain of both textures.
  const patch = sin(positionWorld.x.mul(5.3).add(sin(positionWorld.z.mul(4.1)).mul(2))).mul(sin(positionWorld.z.mul(6.7).add(positionWorld.y.mul(5))));
  const fray = grain.g.sub(0.15).mul(2.2).add(base.g.sub(0.2).mul(1.4));
  const moss = smoothstep(0.82, 1.08, normalWorldGeometry.y.add(patch.mul(0.32)).add(fray.mul(0.45)));
  if (season.winter) { m.colorNode = vec4(base, 1); m.roughnessNode = null; return snowed(m, { from: 0.25, to: 0.6 }); }
  m.colorNode = vec4(mix(base, grain.mul(vec3(0.75, 0.98, 0.45)), moss.mul(0.8)), 1);
  return m;
}

function flowerMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.8, metalness: 0, vertexColors: true });
  const rgb = mix(vec3(1), attribute('iTint', 'vec3'), attribute('petal', 'float'));
  m.colorNode = vec4(rgb, 1);
  m.normalNode = normalViewGeometry;
  m.emissiveNode = transmission(rgb.mul(attribute('color', 'vec3'))).mul(0.6);
  m.positionNode = windNode(0.05, 0.008);
  return m;
}

/** Afloat: each plant rides the wave under its own root and tips with it. */
function floatingMaterial(roughness) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness, metalness: 0, vertexColors: true });
  const root = attribute('iData', 'vec4').xy, w = waveAt(root), away = positionLocal.xz.sub(root);
  m.colorNode = vec4(mix(vec3(1), attribute('iTint', 'vec3'), attribute('petal', 'float')), 1);
  m.normalNode = normalViewGeometry;
  m.positionNode = displaced(positionLocal.add(vec3(0, w.x.add(dot(w.yz, away)), 0)));
  return m;
}

// ---------------------------------------------------------------- assembly

const TINTS = {
  oak: [0x7c9f44, 0x6f913d, 0x88a849, 0x648a42],
  birch: [0xa6bd58, 0xb4c361, 0x97b254],
  pine: [0x5e8c5a, 0x4f7e52, 0x6b9458],
  autumn: [0xf2a52a, 0xe8861f, 0xf6bc35, 0xd96a22],
  bush: [0x759e40, 0x88ad46, 0x648f44],
  rock: [0xd8d2c6, 0xbfbcb4, 0xcabfae],
  flower: { daisy: 0xf6f2e6, buttercup: 0xffc81e, poppy: 0xd8351f, lavender: 0x9a72d6, pink: 0xf08bb0 },
};
const BARE = { oak: [0xffffff, 0xeae2da, 0xf4eee8], birch: [0xfff4ec, 0xf2e2d8], autumn: [0xffe9d8, 0xf0d9c6] };
const tintsOf = (kind) => (season.winter && BARE[kind]) || TINTS[kind];
const FLOWER_KINDS = Object.keys(TINTS.flower);
const hash = (i, p) => { const v = Math.sin((p.x || 0) * 12.9898 + (p.z || 0) * 78.233 + i * 3.7) * 43758.5453; return v - Math.floor(v); };

// Painted leaves, tree models and materials never change between courses.
const kit = new Map();
const share = (o) => { o.userData = { ...o.userData, shared: true }; return o; };
const once = (key, make) => { if (!kit.has(key)) kit.set(key, make()); return kit.get(key); };

export function createVegetation({ trees = [], bushes = [], flowers = [], rocks = [], reeds = [], lilies = [], lotus = [], floats = [] } = {}) {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const geometries = new Set(), meshes = [];
  const lazy = (key, make) => once(key, () => share(make()));
  const tex = (key, make) => lazy(`tex:${key}`, make);
  if (season.winter) { flowers = []; lilies = []; lotus = []; floats = []; trees = trees.map((p, i) => (p.kind !== 'pine' && hash(i, p) < 0.5 ? { ...p, kind: 'pine' } : p)); }
  const leafTex = season.winter ? {
    oak: () => tex('oak', () => cutoutTexture((g, S) => paintTwigs(g, S, 11))),
    birch: () => tex('birch', () => cutoutTexture((g, S) => paintTwigs(g, S, 23, 5))),
    pine: () => tex('pine', () => cutoutTexture((g, S) => paintPineSprig(g, S, 41))),
    bush: () => tex('bush', () => cutoutTexture((g, S) => paintBroadCluster(g, S, 11, { count: 88, len: 0.155, wid: 0.045, serrate: 0.3 }))),
  } : {
    oak: () => tex('oak', () => cutoutTexture((g, S) => paintBroadCluster(g, S, 11, { count: 88, len: 0.155, wid: 0.045, serrate: 0.3 }))),
    birch: () => tex('birch', () => cutoutTexture((g, S) => paintBroadCluster(g, S, 23, { count: 90, len: 0.12, wid: 0.042, serrate: 0.14 }))),
    pine: () => tex('pine', () => cutoutTexture((g, S) => paintPineSprig(g, S, 41))),
  };

  /** One InstancedMesh; `items` carry {p, tint:number, height, sx}. */
  function instances(name, geometry, material, items, { cast = true } = {}) {
    // Attributes are shared with sibling meshes; the instance data is per batch.
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(geometry.attributes)) g.setAttribute(k, a);
    g.setIndex(geometry.index);
    const data = new Float32Array(items.length * 4), tints = new Float32Array(items.length * 3);
    const mesh = new THREE.InstancedMesh(g, material, items.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    items.forEach(({ p, tint, height, sx = 1, i }, n) => {
      const s = p.s ?? 1;
      q.setFromAxisAngle(UP, p.yaw ?? 0);
      mesh.setMatrixAt(n, m.compose(V(p.x, p.y ?? 0, p.z), q, V(s * sx, s, s * sx)));
      data.set([p.x, p.z, s, height], n * 4);
      c.setHex(tint).multiplyScalar(0.9 + hash(i, p) * 0.2);
      tints.set([c.r, c.g, c.b], n * 3);
    });
    g.setAttribute('iData', new THREE.InstancedBufferAttribute(data, 4));
    g.setAttribute('iTint', new THREE.InstancedBufferAttribute(tints, 3));
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    geometries.add(g); meshes.push(mesh);
    group.add(mesh);
  }

  const pick = (list, i, p) => list[Math.floor(hash(i, p) * list.length) % list.length];
  const batches = new Map();
  const push = (key, item) => { if (!batches.has(key)) batches.set(key, []); batches.get(key).push(item); };
  const seen = {};
  trees.forEach((p, i) => {
    const kind = TINTS[p.kind] ? p.kind : 'oak';
    const tint = pick(tintsOf(kind), i + 1, p);
    if (p.far) {
      if (kind === 'pine') push('far:pine', { p, i, tint, height: 4.5 });
      else push('far:broad', { p, i, tint, height: 4.4, sx: kind === 'birch' ? 0.66 : 1 });
      return;
    }
    const shape = kind === 'autumn' ? 'oak' : kind; // autumn shares oak's geometry and draws
    const variant = p.variant ?? (seen[shape] = (seen[shape] ?? -1) + 1) % 2;
    push(`${shape}:${variant}`, { p, i, tint, height: 4.4 });
  });

  for (const [key, items] of batches) {
    const [shape, variant] = key.split(':');
    if (shape === 'far') {
      const isPine = variant === 'pine';
      const g = lazy(`geo:${key}`, isPine ? farPine : farBroadleaf);
      const mat = lazy(`far:${key}`, () => foliageMaterial(leafTex[isPine ? 'pine' : 'oak'](), { far: true, laden: season.winter ? (isPine ? 0.50 : 0.46) : 0 }));
      instances(`far-${variant}`, g, mat, items, { cast: false });
      continue;
    }
    const tree = once(`tree:${key}`, () => (shape === 'pine' ? pine(301 + Number(variant) * 17) : broadleaf((shape === 'oak' ? 101 : 211) + Number(variant) * 7, SPECIES[shape])));
    for (const it of items) it.height = tree.height;
    const bark = lazy(`bark:${shape === 'birch'}`, () => barkMaterial(shape === 'birch' ? tex('birchBark', birchBarkTexture) : null));
    const foliage = lazy(`leaf:${shape}`, () => foliageMaterial(leafTex[shape](), { sway: shape === 'birch' ? 0.08 : shape === 'pine' ? 0.04 : 0.05, laden: season.winter ? (shape === 'pine' ? 0.44 : 0.36) : 0 }));
    instances(`${key}-wood`, tree.wood, bark, items);
    instances(`${key}-leaves`, tree.leaves, foliage, items);
  }

  if (bushes.length) {
    const g = lazy('geo:bush', bush);
    instances('bushes', g, lazy('leaf:bush', () => foliageMaterial((leafTex.bush ?? leafTex.oak)(), { sway: 0.035, laden: season.winter ? 0.5 : 0 })),
      bushes.map((p, i) => ({ p, i, tint: pick(TINTS.bush, i, p), height: 0.9 })));
  }
  if (flowers.length) {
    const g = lazy('geo:flower', flowerTuft);
    // Unspecified kinds come in drifts of one colour, the way meadows seed.
    instances('flowers', g, lazy('flower', flowerMaterial), flowers.map((p, i) => {
      const drift = Math.floor(noise3(p.x * 0.35 + 9, 3, p.z * 0.35 + 9) * 2.4 * FLOWER_KINDS.length) % FLOWER_KINDS.length;
      return { p, i, tint: TINTS.flower[p.kind] ?? TINTS.flower[FLOWER_KINDS[drift]], height: 0.4 };
    }), { cast: false });
  }
  if (reeds.length) instances('reeds', lazy('geo:reed', reedClump), lazy('reed', () => { const m = flowerMaterial(); m.positionNode = windNode(0.13, 0.012); if (season.winter) m.colorNode = vec4(vec3(3.1, 1.35, 3.3), 1); return m; }),
    reeds.map((p, i) => ({ p, i, tint: 0xffffff, height: 1.3 })));
  const afloat = (name, list, make, roughness, tints) => list.length && instances(name, lazy(`geo:${name}`, make), lazy(name, () => floatingMaterial(roughness)),
    list.map((p, i) => ({ p: { ...p, y: LAKE_LEVEL + (p.y ?? 0) }, i, tint: tints[i % tints.length], height: 1 })), { cast: name !== 'lilies' });
  afloat('lilies', lilies, lilyPads, 0.62, [0xffffff]);
  afloat('lotus', lotus, lotusBloom, 0.62, [0xffb3cc, 0xfff0ea, 0xff9dbd]);
  // Black and white corks on a line mark the finish across the water.
  afloat('corks', floats, () => {
    const g = new THREE.SphereGeometry(0.085, 14, 10); g.translate(0, 0.01, 0); const n = g.attributes.position.count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3)); g.setAttribute('petal', new THREE.Float32BufferAttribute(new Float32Array(n).fill(1), 1)); return g;
  }, 0.35, [0xf4efe2, 0x1c1a1a]);
  if (rocks.length) {
    const mat = lazy('rock', rockMaterial);
    const variants = [[], []];
    rocks.forEach((p, i) => variants[i % 2].push({ p, i, tint: pick(TINTS.rock, i, p), height: 1 }));
    variants.forEach((items, v) => {
      if (!items.length) return;
      const g = lazy(`geo:rock${v}`, () => rock(5 + v * 8));
      instances(`rocks-${v}`, g, mat, items);
    });
  }

  return {
    group,
    animate() {}, // wind runs on the TSL clock
    dispose() {
      for (const m of meshes) m.dispose();
      for (const g of geometries) g.dispose();
      // Models, materials and textures belong to the kit and stay.
      group.removeFromParent();
      group.clear();
    },
  };
}

// ---------------------------------------------------------------- studio

const at = (x, z, s = 1, extra = {}) => ({ x, y: 0, z, s, yaw: x * 1.7 + z, ...extra });
const oneTree = (kind, extra) => () => createVegetation({ trees: [at(0, 0, 1, { kind, ...extra })] });

export const LAB = {
  oak: oneTree('oak'),
  birch: oneTree('birch'),
  pine: oneTree('pine'),
  autumn: oneTree('autumn', { variant: 1 }),
  oakFar: oneTree('oak', { far: true }),
  bush: () => createVegetation({ bushes: [at(0, 0, 1)] }),
  flowers: () => {
    const r = prng(5);
    return createVegetation({ flowers: Array.from({ length: 90 }, () => at(r.range(-1.6, 1.6), r.range(-1.4, 1.4), r.range(0.8, 1.25))) });
  },
  rocks: () => createVegetation({ rocks: [at(0, 0, 0.8), at(1.2, 0.5, 0.35), at(-1, 0.7, 0.22), at(-1.3, -0.4, 0.5)] }),
  /** The whole-scene budget: 110 trees, 26 bushes, 300 flowers, 30 rocks. */
  forest: () => {
    const r = prng(12), kinds = ['oak', 'oak', 'birch', 'pine', 'pine', 'autumn'];
    const spread = (n, x, z0, z1, s0, s1, extra = () => ({})) => Array.from({ length: n }, (_, i) =>
      at(r.range(-x, x), r.range(z0, z1), r.range(s0, s1), extra(i)));
    return createVegetation({
      trees: [
        ...spread(40, 24, -30, -6, 0.8, 1.2, (i) => ({ kind: kinds[i % kinds.length] })),
        ...spread(70, 60, -85, -45, 0.85, 1.35, (i) => ({ kind: kinds[i % kinds.length], far: true })),
      ],
      bushes: spread(26, 14, -10, 3, 0.6, 1.1),
      flowers: spread(300, 9, -5, 8, 0.8, 1.3),
      rocks: spread(30, 14, -10, 6, 0.12, 0.6),
    });
  },
};
