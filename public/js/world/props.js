// Countryside props: cottage, windmill, fence, grandstand, start gate, bunting,
// farm furniture and animals. Every builder returns { group, animate? } with the
// origin on the ground and +Z as the front. Static parts are baked into one mesh
// per shared material; nothing here touches the scene or adds lights.
import * as THREE from 'three/webgpu';
import {
  texture, attribute, vec2, vec3, float, mix, uv, uniform, time, sin, instanceIndex,
  positionLocal, positionGeometry, frontFacing, luminance, mx_noise_float, color,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { displaced } from '../engine/tsl.js';
import { pbr } from '../engine/textures.js';
import { dayUniforms } from '../engine/daylight.js';
import { season, snowed, SNOW } from '../engine/season.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const { clamp, smoothstep, lerp } = THREE.MathUtils;

export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- materials
// Colour comes from a per-vertex tint (the intended on-screen albedo), so one
// material serves every shade of wood, paint or stone and draw calls stay low.
const cache = {};
const tint = () => attribute('color', 'vec3');

// set: texture name; avg: the set's mean linear colour; contrast: how much of
// the photographed variation survives; hue: how much of its colour variation.
function textured(set, avg, { contrast = 1, hue = 0.4, normal = 1, rough = 1, ...extra } = {}) {
  const t = pbr(set);
  const m = new THREE.MeshStandardNodeMaterial(extra);
  const s = texture(t.map).rgb;
  const lum = avg[0] * 0.2126 + avg[1] * 0.7152 + avg[2] * 0.0722;
  const detail = mix(vec3(luminance(s).div(lum)), s.div(vec3(...avg)), hue);
  m.colorNode = tint().mul(mix(vec3(1), detail, contrast));
  m.normalMap = t.normalMap;
  m.normalScale.setScalar(normal);
  const arm = texture(t.arm);
  m.roughnessNode = arm.g.mul(rough).clamp(0.2, 1);
  m.aoNode = mix(float(1), arm.r, 0.8);
  return m;
}

function plain(roughness, metalness = 0, extra = {}) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness, metalness, ...extra });
  m.colorNode = tint();
  return m;
}

function glowing(strength, base, roughness) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness, metalness: 0 });
  m.colorNode = color(base);
  const flicker = mx_noise_float(positionLocal.mul(2.3)).mul(0.35).add(0.85);
  const lit = season.winter ? dayUniforms.night.mul(0.88).add(0.12) : dayUniforms.night; // short days: the lamps never quite go out
  m.emissiveNode = color(0xffa648).mul(lit).mul(flicker).mul(strength);
  return m;
}

const MAKERS = {
  wood: () => textured('planks', [0.125, 0.105, 0.08], { hue: 0.25, contrast: 0.85 }),
  bark: () => textured('bark', [0.14, 0.11, 0.08], { hue: 0.2, contrast: 0.8 }),
  stone: () => textured('rock', [0.34, 0.28, 0.22], { hue: 0.6, contrast: 0.9, normal: 1.3 }),
  plaster: () => textured('rock', [0.34, 0.28, 0.22], { hue: 0.1, contrast: 0.2, normal: 0.45, rough: 1.3 }),
  roof: () => textured('roof', [0.30, 0.115, 0.05], { hue: 0.3, contrast: 0.8, normal: 1.4 }),
  matte: () => plain(0.82),
  iron: () => plain(0.45, 0.65),
  glass: () => glowing(1.7, 0x26333d, 0.08),
  lantern: () => glowing(4.5, 0x8a7250, 0.2),
  animal: () => {
    const m = plain(0.8);
    m.roughnessNode = attribute('rough', 'float');
    return m;
  },
  // winter only
  snow: () => {
    const m = plain(0.9), blue = vec3(dayUniforms.haze).mul(vec3(0.05, 0.075, 0.11)); // light wanders about inside it
    m.emissiveNode = blue.mul(float(1).sub(dayUniforms.night.mul(0.8)));
    return m;
  },
  icicle: () => plain(0.06),
  gloss: () => plain(0.16, 0.35),
  bulb: () => {
    const m = plain(0.3), twinkle = sin(time.mul(1.9).add(positionGeometry.x.mul(5.1)).add(positionGeometry.y.mul(7.7)).add(positionGeometry.z.mul(3.3))).mul(0.35).add(0.75);
    m.emissiveNode = tint().mul(twinkle).mul(dayUniforms.night.mul(5.5).add(1.1));
    return m;
  },
  cloth: () => {
    const m = plain(0.9, 0, { side: THREE.DoubleSide });
    const weave = mx_noise_float(positionLocal.mul(9)).mul(0.08).add(1);
    m.colorNode = tint().mul(weave);
    return m;
  },
};

function mat(key) {
  if (!cache[key]) {
    cache[key] = MAKERS[key]();
    if (['wood', 'bark', 'stone', 'roof', 'matte', 'iron'].includes(key)) snowed(cache[key], key === 'roof' ? { from: 0.2, to: 0.6 } : undefined);
    cache[key].userData.shared = true;
  }
  return cache[key];
}

// Texture repeat, in world units, for box-projected UVs.
const TILE = { wood: 1.9, bark: 1.4, stone: 1.7, plaster: 2.6, roof: 4.2 };

// ---------------------------------------------------------------- geometry
/** Box with rounded edges and smooth bevel normals. */
export function bevelBox(w, h, d, r = Math.min(w, h, d) * 0.16) {
  r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  const g = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3);
  const p = g.attributes.position, n = g.attributes.normal;
  const half = [w / 2, h / 2, d / 2];
  const v = V(), c = V(), o = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (let k = 0; k < 3; k++) {
      const u = v.getComponent(k);
      const inner = half[k] - r;
      const s = Math.sign(u);
      v.setComponent(k, Math.abs(u) > 0.4 ? s * half[k] : s * inner);
      c.setComponent(k, clamp(v.getComponent(k), -inner, inner));
    }
    o.subVectors(v, c).normalize();
    n.setXYZ(i, o.x, o.y, o.z);
    o.multiplyScalar(r).add(c);
    p.setXYZ(i, o.x, o.y, o.z);
  }
  return g;
}

export function deform(g, fn) {
  const p = g.attributes.position, v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    fn(v);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// Planar UVs chosen per triangle. Narrow timbers are mapped inside a single
// board of the plank texture with the grain along their length.
function projectUVs(g, tile, scale, offset, strip) {
  const p = g.attributes.position;
  const uvs = new Float32Array(p.count * 2);
  g.computeBoundingBox();
  const size = g.boundingBox.getSize(V()), min = g.boundingBox.min;
  const long = size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2;
  const a = V(), b = V(), c = V(), n = V();
  for (let i = 0; i + 2 < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    n.subVectors(c, b).cross(a.clone().sub(b));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    const axis = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    let ua = axis === 0 ? 2 : 0, va = axis === 1 ? 2 : 1;
    if (strip && ua === long) [ua, va] = [va, ua];
    for (let k = 0; k < 3; k++) {
      const q = [a, b, c][k];
      let u = q.getComponent(ua) * scale / tile + offset[0];
      if (strip && ua !== long) {
        const f = (q.getComponent(ua) - min.getComponent(ua)) / Math.max(1e-5, size.getComponent(ua));
        u = (Math.floor(offset[0] * 9) + 0.12 + f * 0.76) / 9;
      }
      uvs[(i + k) * 2] = u;
      uvs[(i + k) * 2 + 1] = q.getComponent(va) * scale / tile + offset[1];
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();

/** Collects pieces and merges them into one mesh per material. */
export class Bake {
  constructor(seed = 1, scale = 1) {
    this.parts = new Map();
    this.rand = rng(seed);
    this.scale = scale;
  }

  add(key, geo, col, { p, r, q, uv: uvMode = 'box', rough } = {}) {
    // animals stay indexed (and untextured) to keep their vertex count low
    const animal = key === 'animal';
    let g = geo.index && !animal ? geo.toNonIndexed() : geo;
    if (animal) { g.deleteAttribute('uv'); uvMode = 'keep'; }
    g.morphAttributes = {};
    const count = g.attributes.position.count;
    if (uvMode === 'box') {
      const offset = [this.rand(), this.rand()];
      let strip = false;
      if (key === 'wood') {
        g.computeBoundingBox();
        const s = g.boundingBox.getSize(V()).toArray().sort((x, y) => x - y);
        strip = s[1] * this.scale < 0.75 && s[2] > s[1] * 2.2;
      }
      projectUVs(g, TILE[key] || 2, this.scale, offset, strip);
    }
    if (q) g.applyQuaternion(q);
    else if (r) g.applyQuaternion(_q.setFromEuler(_e.set(r[0], r[1], r[2])));
    if (p) g.translate(p[0], p[1], p[2]);
    if (col !== null) {
      const c = new THREE.Color(col), arr = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) c.toArray(arr, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }
    if (key === 'animal' && !g.attributes.rough) {
      g.setAttribute('rough', new THREE.BufferAttribute(new Float32Array(count).fill(rough ?? 0.82), 1));
    }
    if (!this.parts.has(key)) this.parts.set(key, []);
    this.parts.get(key).push(g);
    return g;
  }

  box(key, col, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0, bevel) {
    return this.add(key, bevelBox(w, h, d, bevel), col, { p: [x, y, z], r: [rx, ry, rz] });
  }

  /** A beam of section w x d running from a to b. */
  beam(key, col, a, b, w, d = w) {
    const A = V(...a), dir = V(...b).sub(A), len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize());
    const mid = A.addScaledVector(dir, 0.5);
    return this.add(key, bevelBox(w, len, d), col, { p: mid.toArray(), q });
  }

  rod(key, col, a, b, r0, r1 = r0, seg = 8) {
    const A = V(...a), dir = V(...b).sub(A), len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize());
    const mid = A.addScaledVector(dir, 0.5);
    return this.add(key, new THREE.CylinderGeometry(r1, r0, len, seg), col, { p: mid.toArray(), q });
  }

  build(group = new THREE.Group()) {
    for (const [key, list] of this.parts) {
      const geo = mergeGeometries(list);
      if (this.scale !== 1) geo.scale(this.scale, this.scale, this.scale);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat(key));
      mesh.name = key;
      mesh.castShadow = key !== 'glass' && key !== 'lantern';
      mesh.receiveShadow = true;
      group.add(mesh);
      for (const g of list) g.dispose();
    }
    this.parts.clear();
    return group;
  }
}

export const shade = (hex, k) => new THREE.Color(hex).multiplyScalar(k);
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
export const lathe = (profile, seg = 20) => new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);

// ---------------------------------------------------------------- lying snow
/** A soft slab of settled snow, centred on its own middle. */
export function drift(w, h, d, rand = Math.random) {
  const nx = Math.max(4, Math.min(26, Math.round(w / 0.16))), nz = Math.max(4, Math.min(14, Math.round(d / 0.16)));
  const g = new THREE.BoxGeometry(2, 2, 2, nx, 3, nz), a = rand() * 9, r = Math.min(w, d, h * 2.4) / 2;
  return deform(g, (v) => {
    const ex = Math.max(0, Math.abs(v.x) * w / 2 - (w / 2 - r)) / r, ez = Math.max(0, Math.abs(v.z) * d / 2 - (d / 2 - r)) / r;
    const edge = Math.sqrt(Math.max(0, 1 - Math.min(1, ex * ex + ez * ez))), up = (v.y + 1) / 2;
    const lump = 1 + 0.16 * Math.sin(v.x * w * 1.9 + a) * Math.cos(v.z * d * 2.3 + a * 2) + 0.08 * Math.sin(v.x * w * 5.3 + a * 3);
    const pinch = 1 - 0.10 * Math.max(ex, ez) * (1 - up) - 0.05 * Math.max(ex, ez);
    v.set(v.x * w / 2 * (ex > 0 ? pinch : 1), -h / 2 + up * h * (0.25 + 0.75 * edge) * lump, v.z * d / 2 * (ez > 0 ? pinch : 1));
  });
}
/** Snow heaped round the foot of something. */
export function mound(r, h, rand = Math.random) {
  const a = rand() * 9, g = new THREE.SphereGeometry(1, 22, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  return deform(g, (v) => { const th = Math.atan2(v.z, v.x), k = 1 + 0.10 * Math.sin(th * 3 + a) + 0.06 * Math.sin(th * 7 + a * 2); v.set(v.x * r * k, v.y * h * (1 + 0.12 * Math.sin(th * 2 + a)), v.z * r * k); });
}
/** Icicles along an edge; at(u) gives where each one hangs from. */
export function icicles(b, rand, n, at) {
  for (let i = 0; i < n; i++) {
    const u = (i + rand()) / n, cluster = 0.35 + 0.65 * Math.abs(Math.sin(u * 17 + n)), l = (0.05 + rand() ** 2 * 0.30) * cluster, [x, y, z] = at(u);
    b.add('icicle', new THREE.ConeGeometry(0.012 + l * 0.055, l, 6).rotateX(Math.PI), 0xb9d6e6, { p: [x, y - l / 2, z] });
  }
}

// ---------------------------------------------------------------- cottage
function flowers(b, x, y, z, width, rand) {
  b.box('wood', 0x6b4128, width, 0.14, 0.17, x, y, z);
  for (let i = 0; i < 26; i++) {
    const fx = x + (rand() - 0.5) * (width - 0.08), fz = z + (rand() - 0.4) * 0.14;
    const leaf = new THREE.IcosahedronGeometry(0.045 + rand() * 0.035, 0);
    leaf.scale(1, 0.6, 1);
    b.add('matte', leaf, pick(rand, [0x3f6b2a, 0x557f33, 0x315822]), {
      p: [fx, y + 0.08 + rand() * 0.07, fz], r: [rand(), rand() * 3, rand()],
    });
  }
  if (season.winter) { // fir and holly under a cap of snow
    for (let i = 0; i < 16; i++) b.add('matte', new THREE.IcosahedronGeometry(0.020, 0), 0xb4202a, { p: [x + (rand() - 0.5) * (width - 0.08), y + 0.10 + rand() * 0.07, z + 0.05 + rand() * 0.06] });
    b.add('snow', drift(width - 0.06, 0.08, 0.15, rand), new THREE.Color(...SNOW), { p: [x, y + 0.13, z - 0.02] }); return;
  }
  const bloom = pick(rand, [0xd8435a, 0xf0b03c, 0xe9e1f2, 0xc2479a]);
  for (let i = 0; i < 12; i++) {
    b.add('matte', new THREE.IcosahedronGeometry(0.028 + rand() * 0.016, 0), rand() < 0.8 ? bloom : 0xf4e6a0, {
      p: [x + (rand() - 0.5) * (width - 0.08), y + 0.14 + rand() * 0.08, z + 0.02 + rand() * 0.1], r: [rand(), rand(), 0],
    });
  }
}

// Window on a wall whose outward normal is rotated `yaw` from +Z.
function windowAt(b, x, y, z, yaw, rand, shutter, { w = 0.56, h = 0.62, box = true, shutters = true } = {}) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // local (lx, ly, lz) -> wall space
  const at = (lx, ly, lz) => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
  const part = (key, col, sx, sy, sz, lx, ly, lz, bevel) =>
    b.box(key, col, sx, sy, sz, ...at(lx, ly, lz), 0, yaw, 0, bevel);
  const cream = 0xe6dcc4;
  part('glass', null, w, h, 0.04, 0, 0, 0.005);
  for (const side of [-1, 1]) {
    part('matte', cream, 0.07, h + 0.12, 0.09, side * (w / 2 + 0.02), 0, 0.03);
    part('matte', cream, w + 0.12, 0.07, 0.09, 0, side * (h / 2 + 0.02), 0.03);
  }
  part('matte', cream, 0.035, h, 0.04, 0, 0, 0.035);
  part('matte', cream, w, 0.035, 0.04, 0, h * 0.08, 0.035);
  part('wood', 0x6d4a30, w + 0.26, 0.07, 0.16, 0, -h / 2 - 0.08, 0.07);
  part('wood', 0x5a3b26, w + 0.3, 0.1, 0.12, 0, h / 2 + 0.12, 0.04);
  if (shutters) {
    const sw = w / 2 + 0.01;
    for (const side of [-1, 1]) {
      const cx = side * (w / 2 + 0.08 + sw / 2);
      for (let i = 0; i < 3; i++) {
        part('wood', shade(shutter, 0.92 + rand() * 0.16), sw / 3 - 0.008, h + 0.08, 0.05, cx + (i - 1) * sw / 3, 0, 0.045);
      }
      for (const ly of [-h * 0.3, h * 0.3]) part('wood', shade(shutter, 0.8), sw - 0.02, 0.07, 0.035, cx, ly, 0.085);
    }
  }
  if (box) {
    const [fx, fy, fz] = at(0, -h / 2 - 0.19, 0.13);
    if (Math.abs(yaw) < 0.1) flowers(b, fx, fy, fz, w + 0.14, rand);
    else part('wood', 0x6b4128, w + 0.14, 0.12, 0.15, 0, -h / 2 - 0.17, 0.1);
  }
}

// Irregular course of dressed stones along a straight wall.
function stoneCourse(b, x0, x1, z, y, h, yaw, rand) {
  let x = x0;
  while (x < x1 - 0.05) {
    let w = 0.26 + rand() * 0.28;
    if (x1 - x - w < 0.2) w = x1 - x;
    const mid = x + w / 2;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const d = 0.18 + rand() * 0.06;
    b.box('stone', shade(pick(rand, [0x8f8578, 0xa0917c, 0x7d776e, 0x9a8a72]), 0.9 + rand() * 0.2),
      w - 0.025, h - 0.02, d, mid * c + z * s, y, -mid * s + z * c, 0, yaw, 0, 0.045);
    x += w;
  }
}

export function createCottage({ scale = 1.7, roof = 0xb5533c, seed = 3 } = {}) {
  const b = new Bake(seed, scale);
  const rand = rng(seed * 977 + 11);
  const plaster = pick(rand, [0xe9dcc0, 0xeadfca, 0xe3cfae, 0xe6d8c6]);
  const shutter = pick(rand, [0x3f6f66, 0x4d6b8a, 0x6f7f45, 0x8a4636]);
  const timber = 0x5b3a25;
  const hw = 1.75, hd = 1.42, base = 0.32, eave = 2.14, ridge = 3.44;

  // plinth
  b.box('stone', 0x6d665c, hw * 2 - 0.06, base, hd * 2 - 0.06, 0, base / 2, 0);
  for (let row = 0; row < 2; row++) {
    const y = 0.085 + row * 0.165;
    stoneCourse(b, -hw - 0.1, hw + 0.1, hd + 0.03, y, 0.165, 0, rand);
    stoneCourse(b, -hw - 0.1, hw + 0.1, hd + 0.03, y, 0.165, Math.PI, rand);
    stoneCourse(b, -hd, hd, hw + 0.03, y, 0.165, Math.PI / 2, rand);
    stoneCourse(b, -hd, hd, hw + 0.03, y, 0.165, -Math.PI / 2, rand);
  }

  // walls and gables
  b.box('plaster', plaster, hw * 2, eave - base, hd * 2, 0, (eave + base) / 2, 0, 0, 0, 0, 0.03);
  const gable = new THREE.Shape();
  gable.moveTo(-hd, 0); gable.lineTo(hd, 0); gable.lineTo(0, ridge - eave - 0.04); gable.closePath();
  for (const sx of [-1, 1]) {
    const g = new THREE.ExtrudeGeometry(gable, { depth: 0.12, bevelEnabled: false });
    g.rotateY(Math.PI / 2);
    b.add('plaster', g, plaster, { p: [sx * (hw - 0.06) - 0.06, eave, 0] });
  }

  // timber frame
  const out = 0.025;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.box('wood', timber, 0.17, eave - base, 0.17, sx * (hw - 0.04), (eave + base) / 2, sz * (hd - 0.04));
  }
  for (const sz of [-1, 1]) {
    const z = sz * (hd + out);
    b.box('wood', timber, hw * 2 + 0.06, 0.13, 0.08, 0, base + 0.06, z);
    b.box('wood', timber, hw * 2 + 0.06, 0.15, 0.09, 0, eave - 0.06, z);
    for (const sx of [-1, 1]) {
      b.beam('wood', timber, [sx * 0.52, base, z], [sx * 0.52, eave, z], 0.11, 0.07);
      b.beam('wood', timber, [sx * 1.68, base + 0.1, z], [sx * 1.4, eave - 0.1, z], 0.085, 0.055);
    }
    if (sz < 0) b.box('wood', timber, hw * 2, 0.09, 0.07, 0, 1.12, z);
  }
  for (const sx of [-1, 1]) {
    const x = sx * (hw + out);
    b.box('wood', timber, 0.08, 0.13, hd * 2, x, base + 0.06, 0);
    b.box('wood', timber, 0.09, 0.14, hd * 2 + 0.06, x, eave - 0.03, 0);
    for (const sz of [-1, 1]) {
      b.beam('wood', timber, [x, base, sz * 0.5], [x, eave, sz * 0.5], 0.07, 0.11);
      b.beam('wood', timber, [x, base + 0.1, sz * 1.34], [x, eave - 0.1, sz * 0.62], 0.055, 0.085);
    }
    b.beam('wood', timber, [x, eave, 0], [x, ridge - 0.1, 0], 0.07, 0.1);
    b.box('wood', timber, 0.07, 0.09, 1.36, x, 2.72, 0);
  }

  // tiled roof: overlapping courses give a stepped, thick silhouette
  const run = 1.86, slope = (ridge - eave) / hd;
  const pitch = Math.atan(slope);
  const length = run / Math.cos(pitch);
  const courses = 8, step = length / courses;
  for (const sz of [-1, 1]) {
    const dir = V(0, -Math.sin(pitch), sz * Math.cos(pitch));
    const nrm = V(0, Math.cos(pitch), sz * Math.sin(pitch));
    for (let i = 0; i < courses; i++) {
      const c = V(0, ridge + 0.02, 0).addScaledVector(dir, (i + 0.5) * step).addScaledVector(nrm, 0.085);
      const g = bevelBox(4.2, 0.07, step * 1.22, 0.02);
      projectUVs(g, TILE.roof, scale, [rand(), (courses - i) * step * scale / TILE.roof], false);
      g.rotateX(sz * (pitch - 0.045));
      b.add('roof', g, shade(roof, 0.9 + rand() * 0.18), { p: c.toArray(), uv: 'keep' });
    }
    // boarding under the tiles
    const mid = V(0, ridge - 0.01, 0).addScaledVector(dir, length / 2);
    b.box('wood', 0x6a4830, 4.08, 0.08, length, 0, mid.y, mid.z, sz * pitch, 0, 0, 0.015);
    for (const sx of [-1, 1]) {
      // barge boards
      b.beam('wood', 0x4f3120, [sx * 2.08, ridge + 0.04, 0], [sx * 2.08, ridge + 0.04 - run * slope, sz * run], 0.09, 0.19);
    }
    for (let i = 0; i < 9; i++) {
      const x = -1.68 + i * 0.42;
      const end = V(x, ridge - 0.12, 0).addScaledVector(dir, length - 0.05);
      b.beam('wood', timber, [x, end.y + 0.22 * slope, end.z - sz * 0.22], end.toArray(), 0.08, 0.1);
    }
  }
  for (let i = 0; i < 17; i++) {
    const g = new THREE.CylinderGeometry(0.11, 0.125, 0.27, 10);
    g.rotateZ(Math.PI / 2);
    b.add('roof', g, shade(roof, 0.75 + rand() * 0.2), { p: [-2 + i * 0.25, ridge + 0.15, 0] });
  }

  if (season.winter) { // a season's worth of snow, slumped over the eaves, and icicles
    for (const sz of [-1, 1]) {
      const dir = V(0, -Math.sin(pitch), sz * Math.cos(pitch)), nrm = V(0, Math.cos(pitch), sz * Math.sin(pitch));
      const c = V(0, ridge + 0.05, 0).addScaledVector(dir, length * 0.485).addScaledVector(nrm, 0.19);
      const g = drift(4.24, 0.21, length * 1.0, rand);
      g.rotateX(sz * pitch); b.add('snow', g, new THREE.Color(...SNOW), { p: c.toArray() });
      const eaveAt = V(0, ridge - 0.02, 0).addScaledVector(dir, length * 0.985);
      icicles(b, rand, 34, (u) => [(u - 0.5) * 4.0, eaveAt.y + 0.08, eaveAt.z]);
    }
    b.add('snow', drift(4.2, 0.2, 0.42, rand), new THREE.Color(...SNOW), { p: [0, ridge + 0.27, 0] });
    b.add('snow', drift(0.52, 0.13, 0.52, rand), new THREE.Color(...SNOW), { p: [0.98, 4.18, -0.55] });
    b.add('snow', drift(1.0, 0.1, 0.24, rand), new THREE.Color(...SNOW), { p: [0, base + 1.52, hd + 0.08] });
  }

  // chimney
  const cx = 0.98, cz = -0.55;
  for (let i = 0; i < 10; i++) {
    const y = 2.4 + i * 0.17;
    b.box('stone', shade(pick(rand, [0x93816e, 0xa8876c, 0x86786a]), 0.9 + rand() * 0.2),
      0.4 + rand() * 0.035, 0.165, 0.4 + rand() * 0.035, cx, y, cz, 0, (rand() - 0.5) * 0.05, 0, 0.03);
  }
  b.box('stone', 0x71695f, 0.54, 0.09, 0.54, cx, 4.09, cz);
  for (const dx of [-0.1, 0.1]) b.add('matte', lathe([[0.075, 0], [0.06, 0.1], [0.055, 0.2], [0.075, 0.23], [0.045, 0.23], [0.04, 0.1]], 10), 0x8f4a30, { p: [cx + dx, 4.12, cz] });

  // door with frame, panels, hood and step
  const dz = hd + 0.04, door = pick(rand, [0x6b4126, 0x49604f, 0x7d3a2c, 0x3f5670]);
  for (let i = 0; i < 4; i++) b.box('wood', shade(door, 0.9 + rand() * 0.2), 0.165, 1.28, 0.07, -0.255 + i * 0.17, base + 0.66, dz);
  for (const y of [0.55, 1.02, 1.45]) b.box('wood', shade(door, 0.75), 0.66, 0.08, 0.035, 0, y, dz + 0.045);
  for (const sx of [-1, 1]) b.box('wood', 0x54341f, 0.1, 1.42, 0.14, sx * 0.4, base + 0.7, dz + 0.01);
  b.box('wood', 0x54341f, 0.96, 0.12, 0.16, 0, base + 1.42, dz + 0.02);
  b.add('matte', new THREE.TorusGeometry(0.05, 0.013, 6, 14), 0x1f1b18, { p: [0.2, 0.98, dz + 0.085] });
  b.box('matte', 0x1f1b18, 0.22, 0.035, 0.02, -0.2, 1.33, dz + 0.07);
  b.box('matte', 0x1f1b18, 0.22, 0.035, 0.02, -0.2, 0.68, dz + 0.07);
  b.box('stone', 0x948b7e, 1.08, 0.16, 0.48, 0, 0.08, hd + 0.36);
  b.box('stone', 0xa39a8c, 0.9, 0.16, 0.26, 0, 0.23, hd + 0.23);
  // windows
  for (const sx of [-1, 1]) {
    windowAt(b, sx * 1.11, 1.3, hd + 0.02, 0, rand, shutter, { w: 0.5 });
    windowAt(b, sx * 1.1, 1.35, -hd - 0.02, Math.PI, rand, shutter, { box: false, shutters: false });
    windowAt(b, sx * (hw + 0.03), 1.3, 0, sx * Math.PI / 2, rand, shutter, { w: 0.5 });
    windowAt(b, sx * (hw + 0.02), 2.48, 0.3, sx * Math.PI / 2, rand, shutter, { w: 0.3, h: 0.3, box: false, shutters: false });
  }
  const group = b.build();
  group.name = 'countryside-house';
  return { group };
}

// ---------------------------------------------------------------- windmill
export function createWindmill({ seed = 8 } = {}) {
  const b = new Bake(seed);
  const rand = rng(seed + 100);

  // stone foot
  const rBase = 1.32, rTop = 1.1, rows = 8, rh = 0.28;
  b.rod('stone', 0x6b655b, [0, 0, 0], [0, rows * rh, 0], rBase - 0.12, rTop - 0.12, 20);
  for (let j = 0; j < rows; j++) {
    const r = lerp(rBase, rTop, (j + 0.5) / rows), n = 15;
    for (let i = 0; i < n; i++) {
      const a = (i + (j % 2) * 0.5 + rand() * 0.12) / n * Math.PI * 2;
      b.box('stone', shade(pick(rand, [0x928776, 0xa39480, 0x7f786d, 0x9d8a70]), 0.9 + rand() * 0.2),
        2 * Math.PI * r / n - 0.035, rh - 0.025, 0.22,
        Math.sin(a) * (r - 0.07), (j + 0.5) * rh, Math.cos(a) * (r - 0.07), 0, a, 0, 0.06);
    }
  }
  const y0 = rows * rh, y1 = 5.45, r0 = 1.06, r1 = 0.68;
  // octagonal weather-boarded tower, one face toward +Z
  const sides = 8, chord = (r) => 2 * r * Math.sin(Math.PI / sides);
  for (let i = 0; i < sides; i++) {
    const a = i / sides * Math.PI * 2;
    for (let k = 0; k < 5; k++) {
      const u = (k - 2) / 5;
      const pt = (r, y) => {
        const ap = r * Math.cos(Math.PI / sides), t = u * chord(r);
        return [Math.sin(a) * ap + Math.cos(a) * t, y, Math.cos(a) * ap - Math.sin(a) * t];
      };
      const w = chord((r0 + r1) / 2) / 5 + 0.012;
      const g = bevelBox(w, 1, 0.07, 0.014);
      deform(g, (v) => { v.x *= lerp(chord(r0), chord(r1), v.y + 0.5) / 5 / w * 1.02; });
      const A = V(...pt(r0, y0)), dir = V(...pt(r1, y1)).sub(A), len = dir.length();
      g.scale(1, len, 1);
      const out = V(Math.sin(a), 0, Math.cos(a));
      const yAxis = dir.normalize();
      const xAxis = V().crossVectors(yAxis, out).normalize();
      const q = new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(xAxis, yAxis, V().crossVectors(xAxis, yAxis)));
      b.add('wood', g, shade(0x9b7350, 0.82 + rand() * 0.32), { p: A.addScaledVector(dir, len / 2).toArray(), q });
    }
    const c = a + Math.PI / sides;
    b.beam('wood', 0x59402c, [Math.sin(c) * (r0 + 0.02), y0, Math.cos(c) * (r0 + 0.02)],
      [Math.sin(c) * (r1 + 0.02), y1, Math.cos(c) * (r1 + 0.02)], 0.11);
  }
  for (const y of [y0 + 0.02, 3.9, y1]) {
    const r = lerp(r0, r1, (y - y0) / (y1 - y0));
    b.add('wood', new THREE.CylinderGeometry(r + 0.07, r + 0.09, 0.14, sides).rotateY(Math.PI / sides), 0x4f3826, { p: [0, y, 0] });
  }

  // boat-shaped tiled cap
  const cap = lathe([[1.0, 0], [0.9, 0.12], [0.78, 0.42], [0.58, 0.8], [0.32, 1.12], [0.06, 1.32], [0, 1.34]], 20);
  cap.scale(1, 1, 1.12);
  const capUV = cap.attributes.uv;
  for (let i = 0; i < capUV.count; i++) capUV.setXY(i, capUV.getX(i) * 1.5, capUV.getY(i) * 0.4);
  b.add('roof', cap, 0x8e4a34, { p: [0, y1 + 0.04, 0], uv: 'keep' });
  b.add('wood', new THREE.CylinderGeometry(1.03, 0.96, 0.1, 20).scale(1, 1, 1.12), 0x4c3524, { p: [0, y1 + 0.06, 0] });
  b.rod('iron', 0x2a2724, [0, y1 + 1.3, 0], [0, y1 + 1.75, 0], 0.035, 0.015, 8);
  b.add('iron', new THREE.SphereGeometry(0.08, 10, 8), 0x2a2724, { p: [0, y1 + 1.45, 0] });

  // door, step and lit windows
  const dz = rBase - 0.02;
  for (let i = 0; i < 4; i++) b.box('wood', shade(0x6a4428, 0.9 + rand() * 0.25), 0.19, 1.3, 0.1, -0.3 + i * 0.2, 0.75, dz);
  for (const sx of [-1, 1]) b.box('wood', 0x4a2f1d, 0.12, 1.45, 0.22, sx * 0.46, 0.76, dz - 0.02);
  b.box('wood', 0x4a2f1d, 1.14, 0.15, 0.26, 0, 1.52, dz - 0.02);
  for (const y of [0.45, 1.15]) b.box('iron', 0x25221f, 0.6, 0.06, 0.02, -0.06, y, dz + 0.065);
  b.box('stone', 0x958c7e, 1.2, 0.14, 0.45, 0, 0.07, dz + 0.22);
  for (const [a, y] of [[0, 3.1], [Math.PI / 2, 3.7], [-Math.PI / 2, 2.9], [Math.PI, 3.4]]) {
    const r = lerp(r0, r1, (y - y0) / (y1 - y0)) * Math.cos(Math.PI / sides) + 0.035;
    windowAt(b, Math.sin(a) * r, y, Math.cos(a) * r, a, rand, 0x46685f, { w: 0.34, h: 0.42, box: false, shutters: false });
  }
  const group = b.build();

  // sails
  const hubY = 5.72, hubZ = 1.34;
  const axle = new Bake(seed + 1);
  axle.rod('wood', 0x4a3424, [0, hubY, 0.6], [0, hubY, hubZ + 0.05], 0.14, 0.12, 12);
  axle.build(group);

  const s = new Bake(seed + 2);
  s.add('wood', new THREE.CylinderGeometry(0.26, 0.26, 0.24, 14).rotateX(Math.PI / 2), 0x56391f, { p: [0, 0, 0.02] });
  s.add('wood', new THREE.SphereGeometry(0.13, 12, 8), 0x3a2818, { p: [0, 0, 0.16] });
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    const rz = (x, y, z) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];
    s.beam('wood', 0x6b4a30, rz(0, 0.1, 0.05), rz(0, 2.95, 0.05), 0.11, 0.09);
    for (const x of [0.34, 0.66]) s.beam('wood', 0xb1906a, rz(x, 0.62, 0.035), rz(x, 2.9, 0.035), 0.04);
    for (let i = 0; i < 9; i++) {
      const y = 0.62 + i * 0.285;
      s.beam('wood', 0xb1906a, rz(-0.14, y, 0.04), rz(0.68, y, 0.04), 0.04);
    }
    const sail = new THREE.PlaneGeometry(0.6, 2.18, 6, 16);
    deform(sail, (v) => {
      const billow = Math.cos(v.x / 0.6 * Math.PI) * 0.07 * (0.7 + 0.3 * Math.sin((v.y + 1.09) * 11));
      const px = v.x + 0.36, py = v.y + 1.76;
      v.set(...rz(px, py, -0.01 - billow));
    });
    s.add('cloth', sail, 0xd9ccae, { uv: 'keep' });
  }
  const hub = s.build();
  hub.position.set(0, hubY, hubZ);
  group.add(hub);
  group.name = 'countryside-windmill';
  return { group, animate: (t) => { hub.rotation.z = t * 0.55; } };
}

// ---------------------------------------------------------------- fence
export function createFence(points, { seed = 5 } = {}) {
  const b = new Bake(seed), rand = rng(seed + 31);
  const posts = [];
  for (let i = 0; i < points.length; i++) {
    const a = V(points[i].x, points[i].y || 0, points[i].z);
    posts.push(a);
    const next = points[i + 1];
    if (!next) break;
    const c = V(next.x, next.y || 0, next.z);
    const n = Math.ceil(a.distanceTo(c) / 2.1);
    for (let k = 1; k < n; k++) posts.push(a.clone().lerp(c, k / n));
  }
  const tone = () => shade(pick(rand, [0x8d7358, 0x7c6651, 0x9a8064]), 0.88 + rand() * 0.24);
  const tops = posts.map((p) => {
    const h = 0.98 + rand() * 0.14, lean = [(rand() - 0.5) * 0.07, (rand() - 0.5) * 0.07];
    const g = bevelBox(0.16, h + 0.1, 0.16, 0.035);
    deform(g, (v) => {
      const top = v.y > h / 2 ? 0.85 : 1;
      v.x *= top; v.z *= top;
    });
    g.rotateY(rand() * 1.5);
    b.add('wood', g, tone(), { p: [p.x + lean[0] / 2, p.y + h / 2 - 0.05, p.z + lean[1] / 2], r: [lean[1], 0, -lean[0]] });
    return { p, lean, h };
  });
  for (let i = 1; i < tops.length; i++) {
    const A = tops[i - 1], B = tops[i];
    for (const y of [0.4, 0.76]) {
      const at = (q) => [q.p.x + q.lean[0] * y, q.p.y + y + (rand() - 0.5) * 0.08, q.p.z + q.lean[1] * y];
      const a = V(...at(A)), c = V(...at(B)), d = c.clone().sub(a).normalize();
      b.beam('wood', tone(), a.addScaledVector(d, -0.1).toArray(), c.addScaledVector(d, 0.1).toArray(), 0.12, 0.055);
    }
  }
  return { group: b.build() };
}

// ---------------------------------------------------------------- grandstand
export function createGrandstand({ rows = 3, width = 17.6, rowDepth = 2.4, seed = 12 } = {}) {
  const b = new Bake(seed), rand = rng(seed + 7);
  const len = width - 0.4;
  const tone = (base) => shade(base, 0.86 + rand() * 0.28);
  const spans = Math.max(2, Math.round(len / 2.2));
  // boards in three staggered lengths, so joints look built rather than extruded
  const board = (y, z, h, d, base, tilt = 0) => {
    const cuts = [0, 0.28 + rand() * 0.1, 0.62 + rand() * 0.1, 1];
    for (let i = 0; i < 3; i++) {
      const w = (cuts[i + 1] - cuts[i]) * len - 0.015;
      b.box('wood', tone(base), w, h, d, -len / 2 + (cuts[i] + cuts[i + 1]) / 2 * len, y, z, tilt, 0, 0, 0.018);
    }
  };
  for (let row = 0; row < rows; row++) {
    const z = row * rowDepth + 1.35;
    for (let k = -1; k <= 1; k++) board(0.465, z + k * 0.18, 0.07, 0.168, 0xa47a4e);
    board(0.77, z + 0.315, 0.16, 0.05, 0xa47a4e, 0.14);
    board(0.99, z + 0.347, 0.16, 0.05, 0xac8256, 0.14);
    for (let i = 0; i <= spans; i++) {
      const x = -len / 2 + 0.2 + i * (len - 0.4) / spans;
      b.beam('wood', 0x664529, [x, 0, z - 0.2], [x, 0.43, z - 0.17], 0.1);
      b.beam('wood', 0x664529, [x, 0, z + 0.27], [x, 1.05, z + 0.4], 0.1);
      b.box('wood', 0x5c3e25, 0.1, 0.09, 0.56, x, 0.39, z + 0.02);
      b.beam('wood', 0x5c3e25, [x, 0.08, z - 0.19], [x, 0.36, z + 0.28], 0.05);
      for (const dzz of [-0.18, 0.18]) b.add('iron', new THREE.SphereGeometry(0.022, 8, 5), 0x3a342e, { p: [x, 0.502, z + dzz] });
    }
  }
  const depth = rows * rowDepth - 0.3;
  for (const sx of [-1, 1]) {
    const x = sx * (width / 2 + 0.25);
    const n = rows * 2;
    for (let i = 0; i <= n; i++) {
      const z = 0.2 + i * depth / n;
      b.box('wood', tone(0x6f4d31), 0.13, 0.95, 0.13, x, 0.475, z);
      b.add('wood', new THREE.ConeGeometry(0.11, 0.08, 4).rotateY(Math.PI / 4), 0x5a3d26, { p: [x, 0.99, z] });
      if (i) {
        for (const y of [0.46, 0.82]) b.box('wood', tone(0x9a744c), 0.06, 0.11, depth / n, x, y, z - depth / n / 2);
      }
    }
  }
  const group = b.build();
  group.name = 'grandstand';
  return { group };
}

// ---------------------------------------------------------------- lanterns
/** Square glazed lantern, centred on (x, y, z); height about 0.5 * s. */
function lanternAt(b, x, y, z, s = 1) {
  const iron = 0x23211f;
  b.add('lantern', new THREE.CylinderGeometry(0.135 * s, 0.1 * s, 0.3 * s, 4).rotateY(Math.PI / 4), null, { p: [x, y, z] });
  for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    b.rod('iron', iron, [x + dx * 0.072 * s, y - 0.16 * s, z + dz * 0.072 * s], [x + dx * 0.098 * s, y + 0.16 * s, z + dz * 0.098 * s], 0.012 * s);
  }
  b.box('iron', iron, 0.18 * s, 0.035 * s, 0.18 * s, x, y - 0.17 * s, z);
  b.box('iron', iron, 0.24 * s, 0.03 * s, 0.24 * s, x, y + 0.165 * s, z);
  b.add('iron', new THREE.ConeGeometry(0.19 * s, 0.13 * s, 4).rotateY(Math.PI / 4), iron, { p: [x, y + 0.24 * s, z] });
  b.add('iron', new THREE.SphereGeometry(0.032 * s, 8, 6), iron, { p: [x, y + 0.32 * s, z] });
  b.add('iron', new THREE.ConeGeometry(0.05 * s, 0.09 * s, 8).rotateX(Math.PI), iron, { p: [x, y - 0.22 * s, z] });
}

function curve(b, key, col, pts, radius, seg = 24) {
  const path = new THREE.CatmullRomCurve3(pts.map((p) => V(...p)));
  return b.add(key, new THREE.TubeGeometry(path, seg, radius, 6, false), col);
}

export function createLampPost({ seed = 4 } = {}) {
  const b = new Bake(seed);
  const iron = 0x262624;
  b.add('stone', lathe([[0, 0], [0.34, 0], [0.33, 0.1], [0.26, 0.14], [0.22, 0.26], [0, 0.26]], 8), 0x8b8376);
  b.add('iron', lathe([[0.17, 0.24], [0.16, 0.34], [0.1, 0.4], [0.085, 0.62], [0.105, 0.66], [0.07, 0.72],
    [0.05, 1.7], [0.075, 1.74], [0.05, 1.79], [0.038, 2.66], [0.065, 2.7], [0.04, 2.74], [0.11, 2.82], [0, 2.82]], 12), iron);
  for (const s of [-1, 1]) {
    curve(b, 'iron', iron, [[s * 0.04, 2.36, 0], [s * 0.2, 2.45, 0], [s * 0.27, 2.62, 0], [s * 0.19, 2.72, 0], [s * 0.13, 2.65, 0], [s * 0.18, 2.6, 0]], 0.014);
  }
  b.rod('iron', iron, [-0.3, 2.5, 0], [0.3, 2.5, 0], 0.018);
  lanternAt(b, 0, 3.04, 0, 1.15);
  if (season.winter) {
    const rand = rng(seed + 50), white = new THREE.Color(...SNOW);
    b.add('snow', drift(0.34, 0.12, 0.34, rand), white, { p: [0, 3.36, 0] });
    b.add('snow', mound(0.47, 0.14, rand), white, { p: [0, 0.02, 0] });
    for (const s of [-1, 1]) { // a wreath on either side
      garland(b, rand, Array.from({ length: 15 }, (_, i) => { const a = i / 15 * Math.PI * 2; return [Math.sin(a) * 0.21, 2.18 + Math.cos(a) * 0.21, s * 0.07]; }), 0.062, 4);
      const g = new Bake(seed); ribbon(g, 0, 0, 0, 1.15);
      for (const [key, list] of g.parts) for (const q of list) { if (s < 0) q.rotateY(Math.PI); q.translate(0, 1.96, s * 0.12); if (!b.parts.has(key)) b.parts.set(key, []); b.parts.get(key).push(q); }
    }
  }
  const group = b.build();
  group.userData.lightPosition = V(0, 3.04, 0);
  group.name = 'lamp-post';
  return { group };
}

/** Snowflakes printed on the winter banner. */
function flakes(ctx, w, h) {
  const rand = rng(77); ctx.strokeStyle = 'rgba(214,232,246,0.42)'; ctx.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const x = rand() * w, y = h * (0.16 + rand() * 0.68), r = h * (0.05 + rand() * 0.09); ctx.lineWidth = Math.max(2, r * 0.13);
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3 + i, c = Math.cos(a), s = Math.sin(a); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + c * r, y + s * r);
      for (const e of [-1, 1]) { const q = a + e * 0.75; ctx.moveTo(x + c * r * 0.6, y + s * r * 0.6); ctx.lineTo(x + c * r * 0.6 + Math.cos(q) * r * 0.32, y + s * r * 0.6 + Math.sin(q) * r * 0.32); }
      ctx.stroke();
    }
  }
}
const FIR = [0x1f4527, 0x2a5630, 0x183a22], LIGHTS = [0xffb347, 0xff4b3a, 0xffc46b, 0x4fc3ff, 0x7be07a];
/** Fir sprigs strung along points, with a light every few. */
export function garland(b, rand, points, size = 0.09, lights = 3) {
  points.forEach(([x, y, z], i) => {
    for (let k = 0; k < 3; k++) b.add('matte', new THREE.ConeGeometry(size * (0.55 + rand() * 0.3), size * 2.1, 5), pick(rand, FIR), { p: [x + (rand() - 0.5) * size, y + (rand() - 0.5) * size, z + (rand() - 0.5) * size], r: [rand() * 6, rand() * 6, rand() * 6] });
    if (i % lights === 0) b.add('bulb', new THREE.SphereGeometry(size * 0.30, 7, 5), LIGHTS[Math.floor(i / lights) % LIGHTS.length], { p: [x * 1.0 + size * 0.7 * Math.sign(x || 1), y, z + size * 0.5 * (rand() - 0.5)] });
  });
}
/** A ribbon bow facing +Z. */
export function ribbon(b, x, y, z, s = 1, col = 0xc0262d) {
  for (const e of [-1, 1]) {
    b.add('gloss', new THREE.TorusGeometry(0.07 * s, 0.026 * s, 6, 14).scale(1.25, 0.8, 1), col, { p: [x + e * 0.085 * s, y + 0.01 * s, z], r: [0, e * 0.35, e * 0.35] });
    b.box('gloss', col, 0.045 * s, 0.17 * s, 0.014 * s, x + e * 0.05 * s, y - 0.11 * s, z, 0.1, 0, e * 0.35, 0.005);
  }
  b.add('gloss', new THREE.SphereGeometry(0.038 * s, 10, 8), col, { p: [x, y, z + 0.015 * s] });
}

// ---------------------------------------------------------------- start gate
export function createStartGate({ halfWidth = 4.7, text = season.winter ? 'Mobu Winter Race' : 'Mobu Amazing Race', seed = 21 } = {}) {
  const b = new Bake(seed), rand = rng(seed + 3);
  for (const s of [-1, 1]) {
    const z = s * halfWidth;
    b.add('stone', lathe([[0, 0], [0.42, 0], [0.4, 0.2], [0.33, 0.25], [0.3, 0.4], [0.22, 0.44], [0, 0.44]], 9), 0x928a7c, { p: [0, 0, z] });
    b.add('wood', lathe([[0, 0.4], [0.2, 0.4], [0.21, 0.52], [0.15, 0.58], [0.19, 0.68], [0.155, 0.78],
      [0.145, 2.2], [0.135, 3.9], [0.17, 3.96], [0.125, 4.03], [0.13, 4.3], [0.2, 4.34], [0.2, 4.42], [0.08, 4.46],
      [0.1, 4.52], [0.13, 4.6], [0.1, 4.7], [0, 4.73]], 18), 0x8d5f3a, { p: [0, 0, z] });
    for (const [y0, n, r] of [[0.92, 6, 0.162], [2.78, 4, 0.152], [3.08, 3, 0.149], [4.1, 3, 0.146]]) {
      for (let i = 0; i < n; i++) {
        b.add('matte', new THREE.TorusGeometry(r, 0.025, 6, 20), shade(0xb99a66, 0.85 + rand() * 0.3),
          { p: [0, y0 + i * 0.047, z], r: [Math.PI / 2 + (rand() - 0.5) * 0.06, 0, 0] });
      }
    }
    // lashing from the post to each banner corner
    for (const [y, py] of [[4.16, 4.2], [3.06, 3.0]]) {
      curve(b, 'matte', 0xb99a66, [[0, py, z - s * 0.13], [0, (y + py) / 2 - 0.02, z - s * 0.3], [0, y, z - s * 0.46]], 0.018, 8);
    }
    // bracket and lantern hanging into the opening, visible from both sides
    const at = (d) => z - s * d;
    curve(b, 'iron', 0x262422, [[0, 2.62, at(0.12)], [0, 2.7, at(0.3)], [0, 2.66, at(0.42)], [0, 2.55, at(0.46)]], 0.022, 12);
    b.rod('iron', 0x262422, [0, 2.4, at(0.12)], [0, 2.68, at(0.34)], 0.014);
    b.rod('iron', 0x262422, [0, 2.56, at(0.46)], [0, 2.44, at(0.46)], 0.008);
    lanternAt(b, 0, 2.2, at(0.46), 0.85);
  }
  // header rail above the banner
  b.beam('wood', 0x72492c, [0, 4.38, -halfWidth - 0.28], [0, 4.38, halfWidth + 0.28], 0.13, 0.13);
  const len = halfWidth * 2 - 0.9;
  const ties = Math.round(len / 1.3);
  for (let i = 1; i < ties; i++) {
    const z = -len / 2 + i * len / ties;
    b.rod('matte', 0xb99a66, [0, 4.17, z], [0, 4.33, z], 0.012);
    b.add('matte', new THREE.TorusGeometry(0.095, 0.014, 5, 14), 0xb99a66, { p: [0, 4.38, z] });
  }
  if (season.winter) {
    const white = new THREE.Color(...SNOW);
    b.add('snow', drift(0.22, 0.13, halfWidth * 2 + 0.5, rand), white, { p: [0, 4.48, 0] });
    for (const s of [-1, 1]) b.add('snow', drift(0.42, 0.2, 0.42, rand), white, { p: [0, 4.79, s * halfWidth] });
    icicles(b, rand, 46, (u) => [0.03, 4.33, (u - 0.5) * (halfWidth * 2 - 0.4)]);
    // fir garlands wound up both posts, with lights in them
    for (const s of [-1, 1]) garland(b, rand, Array.from({ length: 34 }, (_, i) => { const a = i * 0.62, r = 0.20; return [Math.sin(a) * r, 0.75 + i * 0.105, s * halfWidth + Math.cos(a) * r]; }), 0.075);
  }
  const group = b.build();

  // cloth banner
  const H = 1.18;
  const geo = new THREE.PlaneGeometry(len, H, 80, 10);
  geo.rotateY(Math.PI / 2);
  geo.translate(0, 3.6, 0);
  const rest = geo.attributes.position.array.slice();
  const banner = new THREE.MeshStandardNodeMaterial({ roughness: 0.88, side: THREE.DoubleSide });
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = Math.round(2048 * H / len);
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mascot = new Image();
    const draw = () => {
      const { width: w, height: h } = canvas;
      ctx.fillStyle = season.winter ? '#1f4f7d' : '#b63d33'; ctx.fillRect(0, 0, w, h);
      if (season.winter) flakes(ctx, w, h);
      ctx.fillStyle = season.winter ? '#e8f1f8' : '#ecdcb6';
      ctx.fillRect(0, h * 0.045, w, h * 0.045);
      ctx.fillRect(0, h * 0.91, w, h * 0.045);
      ctx.strokeStyle = season.winter ? '#a9c9e2' : '#7b2720'; ctx.lineWidth = 3; ctx.setLineDash([12, 10]);
      for (const y of [0.135, 0.865]) { ctx.beginPath(); ctx.moveTo(0, h * y); ctx.lineTo(w, h * y); ctx.stroke(); }
      ctx.setLineDash([]);
      let left = w * 0.03;
      if (mascot.complete && mascot.naturalWidth) {
        const mh = h * 0.9, mw = mh * mascot.naturalWidth / mascot.naturalHeight;
        ctx.drawImage(mascot, left, (h - mh) / 2, mw, mh);
        left += mw + w * 0.02;
      } else left += h;
      const room = w * 0.97 - left;
      const font = (px) => `800 ${px}px 'Reddit Sans', 'Trebuchet MS', sans-serif`;
      ctx.font = font(100);
      const px = Math.min(h * 0.6, 100 * room / ctx.measureText(text).width);
      ctx.font = font(px);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = px * 0.14;
      ctx.strokeStyle = season.winter ? '#0f2c49' : '#59231a';
      ctx.fillStyle = '#fff1d8';
      ctx.strokeText(text, left + room / 2, h * 0.52);
      ctx.fillText(text, left + room / 2, h * 0.52);
      tex.needsUpdate = true;
    };
    mascot.onload = draw;
    mascot.src = '/mobu-race.png';
    draw();
    document.fonts?.ready.then(draw);
    // the back face reads mirrored unless u is flipped
    const at = vec2(frontFacing.select(uv().x, float(1).sub(uv().x)), uv().y);
    const weave = mx_noise_float(vec3(uv().mul(vec2(len * 40, H * 40)), 0)).mul(0.07).add(1);
    banner.colorNode = texture(tex, at).rgb.mul(weave);
    banner.emissiveNode = texture(tex, at).rgb.mul(dayUniforms.night).mul(0.07);
  }
  banner.userData.shared = true;
  const cloth = new THREE.Mesh(geo, banner);
  cloth.name = 'banner';
  cloth.castShadow = cloth.receiveShadow = true;
  group.add(cloth);
  const animate = (t) => {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = rest[i * 3 + 1], z = rest[i * 3 + 2];
      const along = Math.sin((z / len + 0.5) * Math.PI);
      const down = (4.19 - y) / H;
      p.setX(i, along * (0.03 + down * 0.07) * (Math.sin(z * 1.5 - t * 2.1) + 0.45 * Math.sin(z * 3.7 - t * 3.4 + y * 2)));
      p.setY(i, y - along * (1 - down) * 0.035 * Math.abs(Math.sin(z * Math.PI * ties / len)));
    }
    p.needsUpdate = true;
    geo.computeVertexNormals();
  };
  animate(0);
  group.name = 'start-gate';
  return { group, animate };
}

// ---------------------------------------------------------------- bunting
let pennantMat = null;
function pennantMaterial() {
  if (pennantMat) return pennantMat;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, side: THREE.DoubleSide });
  const phase = float(instanceIndex).mul(0.83);
  const hang = positionGeometry.y.negate();
  const gust = sin(time.mul(0.7).add(phase.mul(0.21))).mul(0.4).add(0.75);
  const swing = sin(time.mul(3.1).add(phase).add(hang.mul(5))).mul(0.6).add(0.45).mul(gust);
  m.positionNode = displaced(positionLocal.add(attribute('wind', 'vec3').mul(swing.mul(hang.mul(hang)).mul(1.1))));
  const weave = mx_noise_float(positionGeometry.mul(30)).mul(0.08).add(1);
  m.colorNode = attribute('iColor', 'vec3').mul(weave);
  m.emissiveNode = attribute('iColor', 'vec3').mul(dayUniforms.night).mul(0.05);
  m.userData.shared = true;
  return (pennantMat = m);
}

export function createBunting(from, to, { sag = 0.9, seed = 9 } = {}) {
  const rand = rng(seed);
  const group = new THREE.Group();
  const point = (t) => from.clone().lerp(to, t).add(V(0, -sag * 4 * t * (1 - t), 0));
  const path = new THREE.CatmullRomCurve3(Array.from({ length: 17 }, (_, i) => point(i / 16)));
  const length = path.getLength();
  const b = new Bake(seed);
  b.add('matte', new THREE.TubeGeometry(path, 64, 0.016, 5, false), 0xa88a5c);
  if (season.winter) for (let i = 0, k = Math.floor(length / 0.36); i < k; i++) { // fairy lights between the pennants
    const p = path.getPointAt((i + 0.5) / k); b.add('bulb', new THREE.SphereGeometry(0.036, 7, 5).scale(1, 1.35, 1), LIGHTS[i % LIGHTS.length], { p: [p.x, p.y - 0.05, p.z] });
  }
  b.build(group);

  const n = Math.max(3, Math.floor(length / 0.44));
  const g = new THREE.PlaneGeometry(1, 1, 4, 5).toNonIndexed();
  deform(g, (v) => {
    const down = 0.5 - v.y;
    v.set(v.x * 0.31 * (1 - down * 0.97), -down * 0.38, Math.sin(v.x * 9) * 0.012 * down);
  });
  const colors = new Float32Array(n * 3), wind = new Float32Array(n * 3);
  const mesh = new THREE.InstancedMesh(g, pennantMaterial(), n);
  const palette = season.winter ? [0xb3252c, 0xeef3f7, 0x23563a, 0xd9a441, 0x8fbfe0, 0xeef3f7] : [0xc4493e, 0xe4b550, 0x4f9a93, 0x8a72b5, 0xd2702c, 0xe8dcc0];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.7) / (n + 0.4);
    const p = path.getPointAt(t), x = path.getTangentAt(t);
    const z = V().crossVectors(x, UP).normalize();
    const y = V().crossVectors(z, x);
    _m.makeBasis(x, y, z).setPosition(p);
    mesh.setMatrixAt(i, _m);
    new THREE.Color(palette[i % palette.length]).multiplyScalar(0.9 + rand() * 0.2).toArray(colors, i * 3);
    z.toArray(wind, i * 3);
  }
  g.setAttribute('iColor', new THREE.InstancedBufferAttribute(colors, 3));
  g.setAttribute('wind', new THREE.InstancedBufferAttribute(wind, 3));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  group.add(mesh);
  return { group };
}

// ---------------------------------------------------------------- hay, cart, barrel
let strawMat = null, baleGeo = null;
function baleGeometry() {
  if (baleGeo) return baleGeo;
  const rand = rng(77);
  const pos = [], col = [], nor = [];
  const straw = [0xc79f4a, 0xddba63, 0xa9822f, 0xe6cd83, 0x93742f].map((h) => new THREE.Color(h));
  const blade = (p, dir, n, len, w, c) => {
    const side = V().crossVectors(dir, n).normalize().multiplyScalar(w);
    const tip = p.clone().addScaledVector(dir, len);
    for (const q of [p.clone().add(side), p.clone().sub(side), tip]) {
      pos.push(q.x, q.y, q.z); nor.push(n.x, n.y, n.z); col.push(c.r, c.g, c.b);
    }
  };
  // core: rounded drum lying along X
  const core = lathe([[0, -0.47], [0.3, -0.47], [0.46, -0.455], [0.525, -0.4], [0.535, 0], [0.525, 0.4], [0.46, 0.455], [0.3, 0.47], [0, 0.47]], 36).toNonIndexed();
  core.rotateZ(Math.PI / 2);
  const cp = core.attributes.position, cn = core.attributes.normal;
  for (let i = 0; i < cp.count; i++) {
    pos.push(cp.getX(i), cp.getY(i), cp.getZ(i));
    nor.push(cn.getX(i), cn.getY(i), cn.getZ(i));
    col.push(0.36, 0.24, 0.072);
  }
  // wound straw on the barrel surface
  for (let i = 0; i < 1500; i++) {
    const a = rand() * Math.PI * 2, x = (rand() - 0.5) * 0.9;
    const n = V(0, Math.cos(a), Math.sin(a));
    const p = V(x, n.y * 0.538, n.z * 0.538);
    const dir = V((rand() - 0.5) * 0.55, -Math.sin(a), Math.cos(a)).addScaledVector(n, rand() * 0.16).normalize();
    blade(p, dir, n, 0.1 + rand() * 0.2, 0.007 + rand() * 0.006, pick(rand, straw));
  }
  // spiral on both cut ends, with a ragged fringe
  for (const s of [-1, 1]) {
    for (let i = 0; i < 520; i++) {
      const t = i / 520, a = t * Math.PI * 14 + rand() * 0.4, r = 0.04 + t * 0.47;
      const p = V(s * (0.475 + rand() * 0.012 - Math.max(0, r - 0.45) * 0.6), Math.cos(a) * r, Math.sin(a) * r);
      const dir = V(s * rand() * 0.2, -Math.sin(a) + (rand() - 0.5) * 0.5, Math.cos(a) + (rand() - 0.5) * 0.5).normalize();
      blade(p, dir, V(s, 0, 0), 0.08 + rand() * 0.1, 0.008 + rand() * 0.008, pick(rand, straw));
    }
  }
  // twine
  for (const x of [-0.22, 0.22]) {
    const t = new THREE.TorusGeometry(0.556, 0.014, 6, 40).rotateY(Math.PI / 2).translate(x, 0, 0).toNonIndexed();
    const tp = t.attributes.position, tn = t.attributes.normal;
    for (let i = 0; i < tp.count; i++) {
      pos.push(tp.getX(i), tp.getY(i), tp.getZ(i));
      nor.push(tn.getX(i), tn.getY(i), tn.getZ(i));
      col.push(0.16, 0.08, 0.035);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  g.userData.shared = true;
  return (baleGeo = g);
}

function strawMaterial() {
  if (strawMat) return strawMat;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.88, side: THREE.DoubleSide });
  const fibres = mx_noise_float(positionLocal.mul(vec3(9, 34, 34))).mul(0.28).add(1);
  m.colorNode = tint().mul(fibres);
  snowed(m);
  m.userData.shared = true;
  return (strawMat = m);
}

export function createHayBale() {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(baleGeometry(), strawMaterial());
  mesh.position.y = 0.545;
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  return { group };
}

function wheel(b, x, y, z, r, rand) {
  const rim = (radius, tube, key, col) =>
    b.add(key, new THREE.TorusGeometry(radius, tube, 6, 36).rotateY(Math.PI / 2), col, { p: [x, y, z] });
  rim(r - 0.07, 0.055, 'wood', 0x7a5231);
  rim(r - 0.012, 0.028, 'iron', 0x35302a);
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2 + 0.2;
    b.beam('wood', shade(0x93673d, 0.85 + rand() * 0.3), [x, y, z], [x, y + Math.cos(a) * (r - 0.08), z + Math.sin(a) * (r - 0.08)], 0.055, 0.05);
  }
  b.add('wood', new THREE.CylinderGeometry(0.1, 0.1, 0.2, 12).rotateZ(Math.PI / 2), 0x5c3d24, { p: [x, y, z] });
  b.add('iron', new THREE.CylinderGeometry(0.045, 0.045, 0.27, 10).rotateZ(Math.PI / 2), 0x35302a, { p: [x, y, z] });
}

export function createWoodenCart({ seed = 14 } = {}) {
  const b = new Bake(seed), rand = rng(seed + 1);
  const tone = (base = 0x9a6e43) => shade(base, 0.84 + rand() * 0.32);
  const r = 0.55, bed = 0.66;
  for (const s of [-1, 1]) {
    wheel(b, s * 0.72, r, -0.1, r, rand);
    // shafts run forward and rest on the ground
    b.beam('wood', tone(0x76502f), [s * 0.42, bed - 0.04, -0.7], [s * 0.42, bed - 0.04, 0.72], 0.09, 0.11);
    b.beam('wood', tone(0x76502f), [s * 0.42, bed - 0.04, 0.68], [s * 0.34, 0.05, 1.85], 0.08, 0.09);
    for (const z of [-0.78, -0.1, 0.58]) b.box('wood', tone(0x6a462a), 0.08, 0.52, 0.09, s * 0.56, bed + 0.23, z);
    for (const y of [bed + 0.14, bed + 0.36]) b.box('wood', tone(), 0.05, 0.17, 1.5, s * 0.54, y, -0.1);
  }
  b.rod('iron', 0x35302a, [-0.78, r, -0.1], [0.78, r, -0.1], 0.035);
  b.box('wood', tone(0x6a462a), 0.96, 0.1, 0.14, 0, r + 0.04, -0.1);
  for (let i = 0; i < 6; i++) b.box('wood', tone(), 0.165, 0.06, 1.5, -0.425 + i * 0.17, bed + 0.03, -0.1);
  for (const z of [-0.84, 0.64]) for (const y of [bed + 0.14, bed + 0.36]) b.box('wood', tone(), 1.06, 0.17, 0.045, 0, y, z);
  // sacks of grain
  for (const [x, z, s] of [[-0.2, -0.45, 1], [0.22, -0.3, 0.9], [0.02, 0.18, 0.95]]) {
    const sack = lathe([[0, 0], [0.2, 0.01], [0.26, 0.12], [0.23, 0.3], [0.1, 0.4], [0.055, 0.43], [0.1, 0.49], [0, 0.48]], 14);
    deform(sack, (v) => { v.x *= 1 + Math.sin(v.y * 17 + v.z * 9) * 0.07; v.z *= 1 + Math.sin(v.y * 13 + v.x * 11) * 0.07; });
    sack.scale(s, s, s);
    b.add('matte', sack, shade(0xb49a6c, 0.85 + rand() * 0.3), { p: [x, bed + 0.06, z], r: [(rand() - 0.5) * 0.2, rand() * 3, (rand() - 0.5) * 0.2] });
    b.add('matte', new THREE.TorusGeometry(0.066 * s, 0.014, 5, 12).rotateX(Math.PI / 2), 0x6d4a2c, { p: [x, bed + 0.06 + 0.43 * s, z] });
  }
  return { group: b.build() };
}

export function createBarrel({ seed = 6 } = {}) {
  const b = new Bake(seed), rand = rng(seed + 2);
  const H = 0.95, staves = 16;
  const radius = (y) => 0.3 + Math.sin(clamp(y / H, 0, 1) * Math.PI) * 0.085;
  for (let i = 0; i < staves; i++) {
    const a = i / staves * Math.PI * 2;
    const g = bevelBox(1, H, 0.05, 0.012);
    // add rows so the stave can bulge
    const tall = new THREE.BoxGeometry(1, H, 0.05, 3, 8, 1);
    deform(tall, (v) => {
      const y = v.y + H / 2, r = radius(y);
      const w = 2 * r * Math.sin(Math.PI / staves) * 0.965;
      const x = v.x * w;
      v.set(x, y, r - 0.025 + v.z - (Math.abs(v.x) > 0.4 ? 0.008 : 0));
    });
    g.dispose();
    b.add('wood', tall, shade(0x8f6038, 0.82 + rand() * 0.36), { r: [0, a, 0] });
  }
  b.add('wood', new THREE.CylinderGeometry(0.29, 0.29, 0.05, 24), 0x7a5130, { p: [0, H - 0.06, 0] });
  b.add('wood', new THREE.CylinderGeometry(0.29, 0.29, 0.05, 24), 0x5a3a22, { p: [0, 0.05, 0] });
  for (const y of [0.07, 0.25, 0.7, 0.88]) {
    b.add('iron', new THREE.CylinderGeometry(radius(y + 0.028) + 0.006, radius(y - 0.028) + 0.006, 0.055, 32, 1, true), 0x4a433b, { p: [0, y, 0] });
  }
  b.add('wood', new THREE.CylinderGeometry(0.035, 0.035, 0.05, 10).rotateX(Math.PI / 2), 0x3d2817, { p: [0, H * 0.5, radius(H / 2) + 0.01] });
  return { group: b.build() };
}

// ---------------------------------------------------------------- animals
/** Smooth tube through cross-sections [x, y, z, rx, ry]; ry lies along the
 *  section's "up", rx across. Ends are rounded off. */
function loft(sections, { radial = 24, steps = 8 } = {}) {
  const cr = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
  const rings = [];
  for (let i = 0; i < sections.length - 1; i++) {
    const s = [sections[Math.max(0, i - 1)], sections[i], sections[i + 1], sections[Math.min(sections.length - 1, i + 2)]];
    for (let k = i ? 1 : 0; k <= steps; k++) rings.push(s[1].map((_, c) => cr(s[0][c], s[1][c], s[2][c], s[3][c], k / steps)));
  }
  const cap = (end, prev, sign) => {
    const d = V(end[0] - prev[0], end[1] - prev[1], end[2] - prev[2]).normalize();
    const size = Math.min(end[3], end[4]) * 0.8;
    const list = [];
    const count = Math.max(4, steps);
    for (let k = 1; k <= count; k++) {
      const a = k / count * Math.PI / 2, f = Math.cos(a) + 0.002;
      const e = size * Math.sin(a);
      list.push([end[0] + d.x * e, end[1] + d.y * e, end[2] + d.z * e, end[3] * f, end[4] * f]);
    }
    return sign < 0 ? list.reverse() : list;
  };
  const all = [...cap(rings[0], rings[1], -1), ...rings, ...cap(rings.at(-1), rings.at(-2), 1)];
  const pos = [], idx = [];
  const side = V(), up = V(), tan = V();
  for (let i = 0; i < all.length; i++) {
    const a = all[Math.max(0, i - 1)], c = all[Math.min(all.length - 1, i + 1)], s = all[i];
    tan.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]).normalize();
    // bodies run along Z and legs along Y: pick a reference that is not parallel
    const ref = Math.abs(tan.y) > 0.8 ? V(0, 0, tan.y > 0 ? -1 : 1) : UP;
    side.crossVectors(ref, tan).normalize();
    up.crossVectors(tan, side);
    for (let j = 0; j <= radial; j++) {
      const th = (j % radial) / radial * Math.PI * 2;
      const x = Math.cos(th) * s[3], y = Math.sin(th) * s[4];
      pos.push(s[0] + side.x * x + up.x * y, s[1] + side.y * x + up.y * y, s[2] + side.z * x + up.z * y);
    }
  }
  const row = radial + 1;
  for (let i = 0; i < all.length - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * row + j, c = a + row;
      idx.push(a, a + 1, c, a + 1, c + 1, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let i = 0; i < all.length; i++) {
    const a = i * row, z = a + radial;
    const v = V().fromBufferAttribute(n, a).add(V().fromBufferAttribute(n, z)).normalize();
    n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(z, v.x, v.y, v.z);
  }
  return g;
}

// Per-vertex colour from a function, for mottling and countershading.
function paint(g, fn) {
  const p = g.attributes.position, arr = new Float32Array(p.count * 3), v = V(), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    fn(v, c);
    c.toArray(arr, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
const wobble = (v, f) => Math.sin(v.x * f + v.y * f * 0.7) * Math.sin(v.y * f * 1.3 + v.z * f * 0.9) * Math.sin(v.z * f * 1.1 - v.x * f * 0.6);

const fur = (b, g, col, opts) => b.add('animal', g, col, { uv: 'keep', ...opts });
const skin = (b, sections, col, opts) => {
  const g = loft(sections, opts);
  g.deleteAttribute('uv');
  return fur(b, g, col, opts);
};
function ball(b, col, r, p, { s = [1, 1, 1], rot, rough, seg = 12 } = {}) {
  const g = new THREE.SphereGeometry(r, seg, Math.max(6, seg - 4));
  g.deleteAttribute('uv');
  g.scale(...s);
  return fur(b, g, col, { p, r: rot, rough });
}
function eye(b, x, y, z, r) {
  const s = Math.sign(x);
  ball(b, 0xcdb98c, r * 1.15, [x - s * r * 0.3, y, z], { rough: 0.4, seg: 10 });
  ball(b, 0x14100d, r, [x, y, z + r * 0.1], { rough: 0.08, seg: 10 });
  ball(b, 0xffffff, r * 0.22, [x + s * r * 0.6, y + r * 0.45, z + r * 0.72], { rough: 0.1, seg: 6 });
}

// Displace a smooth body into tight curls; crevices are shaded darker.
function fleece(g, { spacing, depth, seed, base }) {
  const cell = spacing * 0.8;
  const rand = rng(seed);
  const p = g.attributes.position, n = g.attributes.normal;
  const seeds = [];
  const v = V();
  const order = Array.from({ length: p.count }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const i of order) {
    v.fromBufferAttribute(p, i);
    if (seeds.every((s) => s.distanceToSquared(v) > spacing ** 2)) seeds.push(v.clone());
  }
  const arr = new Float32Array(p.count * 3), c = new THREE.Color();
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let best = Infinity, k = 0;
    for (let j = 0; j < seeds.length; j++) {
      const d = seeds[j].distanceToSquared(v);
      if (d < best) { best = d; k = j; }
    }
    const h = Math.sqrt(Math.max(0, 1 - best / (cell * cell)));
    const curl = wobble(v, 150) * 0.25;
    const lift = (h + curl * h) * depth;
    out[i * 3] = v.x + n.getX(i) * lift; out[i * 3 + 1] = v.y + n.getY(i) * lift; out[i * 3 + 2] = v.z + n.getZ(i) * lift;
    c.set(base).multiplyScalar(0.48 + h * 0.55 + curl * 0.2 + ((k * 37) % 11) / 110);
    c.toArray(arr, i * 3);
  }
  p.array.set(out);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.computeVertexNormals();
  return g;
}

let sheepKit = null;
function sheepGeometry() {
  if (sheepKit) return sheepKit;
  const body = loft([
    [0, 0.56, -0.43, 0.14, 0.15], [0, 0.56, -0.3, 0.27, 0.25], [0, 0.54, -0.05, 0.29, 0.26],
    [0, 0.55, 0.17, 0.27, 0.25], [0, 0.6, 0.33, 0.17, 0.18],
  ], { radial: 72, steps: 14 });
  body.deleteAttribute('uv');
  fleece(body, { spacing: 0.064, depth: 0.042, seed: 41, base: 0xe4d9c3 });
  const tail = loft([[0, 0.66, -0.43, 0.08, 0.08], [0, 0.55, -0.52, 0.06, 0.06]], { radial: 32, steps: 10 });
  tail.deleteAttribute('uv');
  fleece(tail, { spacing: 0.045, depth: 0.024, seed: 42, base: 0xe4d9c3 });
  const puff = (radius, scale, opts) => {
    const g = new THREE.SphereGeometry(radius, 40, 28);
    g.deleteAttribute('uv');
    g.scale(...scale);
    g.computeVertexNormals();
    return fleece(g, opts);
  };
  const cap = puff(0.078, [1.1, 0.7, 1], { spacing: 0.032, depth: 0.018, seed: 43, base: 0xe8dec9 });
  // wool over the neck, tilted from the shoulders up to the poll
  const collar = puff(0.115, [1, 0.92, 1.35], { spacing: 0.05, depth: 0.028, seed: 44, base: 0xe0d4bd });
  collar.rotateX(-0.75).translate(0, 0.045, 0.045);
  return (sheepKit = { body, tail, cap, collar });
}

// head dips on its own schedule; ears flick in short bursts
function animalAnimate({ body, head, ears, seed, dip = 1, tilt = 0, chew = true }) {
  const rand = rng(seed + 500);
  const offset = rand() * 20, rate = 0.085 + rand() * 0.04;
  return (t) => {
    const u = ((t + offset) * rate) % 1;
    const graze = smoothstep(u, 0.08, 0.22) * (1 - smoothstep(u, 0.62, 0.76));
    head.rotation.x = graze * dip + tilt + (chew ? Math.sin((t + offset) * 7) * 0.035 * graze : 0) + Math.sin(t * 0.9 + offset) * 0.025;
    head.rotation.y = (1 - graze) * Math.sin(t * 0.31 + offset) * 0.3;
    body.scale.y = 1 + Math.sin(t * 2.1 + offset) * 0.007;
    body.scale.x = 1 + Math.sin(t * 2.1 + offset) * 0.01;
    const flick = Math.pow(Math.max(0, Math.sin(t * 1.3 + offset)), 30);
    ears?.forEach((e, i) => { e.rotation.z = (i ? -1 : 1) * flick * 0.55 * Math.sin(t * 28); });
  };
}

function pivot(parent, x, y, z) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

export function createSheep({ seed = 1 } = {}) {
  const rand = rng(seed * 53 + 2);
  const kit = sheepGeometry();
  const group = new THREE.Group();
  const face = pick(rand, [0x3b302a, 0x463931, 0x2f2826, 0xa8927a]);
  const hoof = 0x1d1815;

  const b = new Bake(seed);
  b.add('animal', kit.body.clone(), null, { uv: 'keep' });
  b.add('animal', kit.tail.clone(), null, { uv: 'keep' });
  for (const [x, z] of [[-0.15, 0.2], [0.15, 0.2], [-0.16, -0.26], [0.16, -0.26]]) {
    const back = z < 0 ? -0.035 : 0.01;
    skin(b, [[x, 0.45, z, 0.075, 0.085], [x, 0.29, z + back, 0.042, 0.048], [x, 0.17, z + back * 0.4, 0.033, 0.036], [x, 0.06, z + 0.01, 0.034, 0.036]], face, { radial: 12, steps: 4 });
    skin(b, [[x, 0.065, z + 0.015, 0.042, 0.048], [x, 0.025, z + 0.03, 0.05, 0.058]], hoof, { radial: 12, steps: 2, rough: 0.4 });
  }
  const body = b.build();
  group.add(body);

  const head = pivot(group, 0, 0.64, 0.29);
  const h = new Bake(seed + 1);
  h.add('animal', kit.collar.clone(), null, { uv: 'keep' });
  skin(h, [[0, 0.08, 0.08, 0.085, 0.09], [0, 0.16, 0.16, 0.1, 0.11], [0, 0.14, 0.25, 0.083, 0.088], [0, 0.085, 0.33, 0.055, 0.052], [0, 0.06, 0.37, 0.048, 0.04]], face, { radial: 24, steps: 6 });
  for (const s of [-1, 1]) {
    eye(h, s * 0.084, 0.17, 0.235, 0.022);
    ball(h, 0x171210, 0.011, [s * 0.024, 0.07, 0.402], { seg: 8 });
    ball(h, face, 0.035, [s * 0.078, 0.194, 0.232], { s: [0.8, 0.4, 1], rot: [0, 0, -s * 0.3] });
  }
  h.box('animal', 0x1e1512, 0.055, 0.007, 0.012, 0, 0.038, 0.398);
  for (const g of h.parts.get('animal')) if (!g.attributes.rough) g.setAttribute('rough', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(0.75), 1));
  h.add('animal', kit.cap.clone(), null, { uv: 'keep', p: [0, 0.248, 0.15] });
  h.build(head);

  const ears = [-1, 1].map((s) => {
    const e = pivot(head, s * 0.088, 0.19, 0.15);
    const eb = new Bake(seed + 2);
    skin(eb, [[0, 0, 0, 0.022, 0.018], [s * 0.07, -0.01, 0, 0.042, 0.017], [s * 0.145, -0.05, 0.008, 0.014, 0.008]], face, { radial: 12, steps: 5 });
    skin(eb, [[s * 0.035, -0.002, 0.012, 0.012, 0.008], [s * 0.08, -0.016, 0.016, 0.025, 0.008], [s * 0.125, -0.038, 0.012, 0.008, 0.005]], 0x9d6a5e, { radial: 10, steps: 4 });
    eb.build(e);
    return e;
  });
  group.name = 'countryside-sheep';
  return { group, animate: animalAnimate({ body, head, ears, seed, dip: 1.42 }) };
}

export function createPig({ seed = 1 } = {}) {
  const rand = rng(seed * 71 + 5);
  const group = new THREE.Group();
  const base = new THREE.Color(pick(rand, [0xd99a8e, 0xcf8f80, 0xdda597]));
  const patch = new THREE.Color(0x76544a), belly = new THREE.Color(0xe3b0a0), mud = new THREE.Color(0x6b4a33);
  const hide = (g) => paint(g, (v, c) => {
    c.copy(base).lerp(belly, clamp((0.42 - v.y) * 2.5, 0, 0.7));
    c.lerp(patch, smoothstep(wobble(v, 7 + (seed % 3)), 0.22, 0.45) * 0.55);
    c.lerp(mud, smoothstep(0.2 + wobble(v, 17) * 0.09 - v.y, -0.02, 0.1) * 0.75);
    c.multiplyScalar(1 + wobble(v, 55) * 0.09);
  });
  const piece = (b, sections, opts = {}) => {
    const g = loft(sections, opts);
    g.deleteAttribute('uv');
    hide(g);
    return b.add('animal', g, null, { uv: 'keep', rough: 0.62 });
  };

  const b = new Bake(seed);
  piece(b, [[0, 0.5, -0.49, 0.13, 0.13], [0, 0.49, -0.37, 0.27, 0.27], [0, 0.45, -0.12, 0.3, 0.285],
    [0, 0.45, 0.12, 0.285, 0.275], [0, 0.49, 0.31, 0.24, 0.25], [0, 0.5, 0.4, 0.17, 0.18]], { radial: 36, steps: 8 });
  for (const [x, z] of [[-0.18, 0.24], [0.18, 0.24], [-0.19, -0.3], [0.19, -0.3]]) {
    const back = z < 0 ? -0.02 : 0;
    piece(b, [[x, 0.38, z, 0.11, 0.13], [x, 0.21, z + back, 0.066, 0.072], [x, 0.07, z + back * 0.5, 0.047, 0.05]], { radial: 14, steps: 5 });
    for (const s of [-1, 1]) {
      skin(b, [[x + s * 0.024, 0.07, z + back * 0.5 + 0.01, 0.028, 0.038], [x + s * 0.029, 0.022, z + back * 0.5 + 0.028, 0.029, 0.04]], 0x3e2b22, { radial: 10, steps: 2, rough: 0.35 });
    }
  }
  const tail = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30, a = t * Math.PI * 4;
    tail.push(V(Math.sin(a) * 0.045 * Math.min(1, t * 3), 0.57 + Math.cos(a) * 0.045 * Math.min(1, t * 3) - t * 0.03, -0.51 - t * 0.14));
  }
  const curl = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tail), 40, 0.016, 7, false);
  curl.deleteAttribute('uv');
  fur(b, curl, base.getHex(), { rough: 0.6 });
  const body = b.build();
  group.add(body);

  const head = pivot(group, 0, 0.52, 0.34);
  const h = new Bake(seed + 1);
  piece(h, [[0, 0, 0, 0.19, 0.2], [0, 0.01, 0.13, 0.19, 0.19], [0, -0.025, 0.24, 0.12, 0.115], [0, -0.055, 0.32, 0.09, 0.082]], { radial: 28, steps: 7 });
  const snout = new THREE.CylinderGeometry(0.096, 0.09, 0.05, 24).rotateX(Math.PI / 2);
  snout.deleteAttribute('uv');
  snout.scale(1.08, 0.93, 1);
  fur(h, snout, 0xc9786e, { p: [0, -0.058, 0.352], rough: 0.45 });
  const lip = new THREE.TorusGeometry(0.087, 0.012, 8, 28);
  lip.deleteAttribute('uv');
  lip.scale(1.08, 0.93, 1);
  fur(h, lip, 0xd2877b, { p: [0, -0.058, 0.376], rough: 0.5 });
  for (const s of [-1, 1]) {
    ball(h, 0x4a241f, 0.022, [s * 0.034, -0.055, 0.377], { s: [0.75, 1.25, 0.25], rot: [0, 0, s * 0.25] });
    eye(h, s * 0.135, 0.06, 0.202, 0.022);
    ball(h, base.getHex(), 0.034, [s * 0.128, 0.09, 0.2], { s: [1, 0.42, 1], rot: [0, s * 0.6, -s * 0.35] });
  }
  h.box('animal', 0x6d342d, 0.075, 0.009, 0.016, 0, -0.128, 0.32, 0.35, 0, 0);
  h.build(head);
  const ears = [-1, 1].map((s) => {
    const e = pivot(head, s * 0.11, 0.14, 0.05);
    const eb = new Bake(seed + 2);
    piece(eb, [[0, -0.02, 0, 0.065, 0.028], [s * 0.04, 0.085, 0.015, 0.072, 0.018], [s * 0.066, 0.13, 0.075, 0.035, 0.012], [s * 0.074, 0.12, 0.125, 0.008, 0.006]], { radial: 16, steps: 5 });
    eb.build(e);
    return e;
  });
  group.name = 'countryside-pig';
  return { group, animate: animalAnimate({ body, head, ears, seed, dip: 0.72 }) };
}

export function createChicken({ seed = 1 } = {}) {
  const rand = rng(seed * 29 + 9);
  const group = new THREE.Group();
  const kinds = [
    { body: 0xe6dcc6, neck: 0xeee7d6, tail: 0xd9cdb4 },
    { body: 0x9a4f26, neck: 0xbc7030, tail: 0x23342c },
    { body: 0xb58a54, neck: 0xcfa062, tail: 0x5d3d24 },
  ];
  const k = kinds[Math.abs(seed) % 3];
  const beak = 0xd59a33, red = 0xb4291f;
  const feathers = (g, col) => {
    const c0 = new THREE.Color(col);
    return paint(g, (v, c) => c.copy(c0).multiplyScalar(1 + wobble(v, 46) * 0.3 + wobble(v, 90) * 0.12));
  };
  const plume = (b, sections, col, opts = {}) => {
    const g = loft(sections, opts);
    g.deleteAttribute('uv');
    feathers(g, col);
    return b.add('animal', g, null, { uv: 'keep', rough: 0.7 });
  };

  const b = new Bake(seed);
  plume(b, [[0, 0.39, -0.2, 0.045, 0.05], [0, 0.31, -0.11, 0.13, 0.12], [0, 0.265, 0.02, 0.16, 0.15],
    [0, 0.29, 0.12, 0.13, 0.135], [0, 0.36, 0.17, 0.07, 0.08]], k.body, { radial: 28, steps: 7 });
  for (const s of [-1, 1]) {
    // wing with three layered flight feathers
    plume(b, [[s * 0.12, 0.33, 0.09, 0.035, 0.055], [s * 0.164, 0.3, -0.01, 0.028, 0.085], [s * 0.125, 0.31, -0.13, 0.016, 0.045], [s * 0.085, 0.34, -0.21, 0.005, 0.012]], shade(k.body, 0.82), { radial: 16, steps: 5 });
    for (let i = 0; i < 3; i++) {
      plume(b, [[s * 0.172, 0.29 - i * 0.026, 0.01, 0.008, 0.017], [s * (0.14 - i * 0.012), 0.285 - i * 0.016, -0.14, 0.007, 0.019], [s * 0.09, 0.3 - i * 0.012, -0.23, 0.003, 0.006]], shade(k.tail, i % 2 ? 1 : 0.85), { radial: 8, steps: 4 });
    }
    // thighs, shanks, toes
    plume(b, [[s * 0.07, 0.19, 0.0, 0.052, 0.06], [s * 0.072, 0.12, 0.012, 0.024, 0.027]], k.body, { radial: 12, steps: 4 });
    b.rod('animal', beak, [s * 0.072, 0.13, 0.012], [s * 0.072, 0.018, 0.022], 0.013, 0.015, 8);
    for (const [dx, dz] of [[-0.04, 0.062], [0, 0.082], [0.04, 0.062], [0, -0.045]]) {
      b.rod('animal', beak, [s * 0.072, 0.022, 0.022], [s * 0.072 + dx, 0.008, 0.022 + dz], 0.011, 0.005, 6);
    }
  }
  for (let i = 0; i < 9; i++) {
    const u = (i - 4) / 4, lift = 0.14 * (1 - Math.abs(u) * 0.55) + rand() * 0.03;
    plume(b, [[u * 0.03, 0.34, -0.15, 0.012, 0.028], [u * 0.075, 0.39 + lift * 0.55, -0.24, 0.007, 0.036], [u * 0.1, 0.38 + lift, -0.31 - (1 - Math.abs(u)) * 0.03, 0.004, 0.009]], shade(k.tail, 0.85 + rand() * 0.3), { radial: 10, steps: 5 });
  }
  const body = b.build();
  group.add(body);

  const head = pivot(group, 0, 0.33, 0.11);
  const h = new Bake(seed + 1);
  plume(h, [[0, -0.01, 0, 0.085, 0.09], [0, 0.08, 0.055, 0.056, 0.058], [0, 0.15, 0.08, 0.044, 0.046], [0, 0.19, 0.095, 0.052, 0.052], [0, 0.188, 0.13, 0.034, 0.034]], k.neck, { radial: 20, steps: 6 });
  const top = new THREE.ConeGeometry(0.022, 0.07, 12).rotateX(Math.PI / 2 + 0.12);
  top.deleteAttribute('uv');
  fur(h, top, beak, { p: [0, 0.183, 0.182], rough: 0.35 });
  const low = new THREE.ConeGeometry(0.014, 0.045, 10).rotateX(Math.PI / 2 + 0.35);
  low.deleteAttribute('uv');
  fur(h, low, 0xb58028, { p: [0, 0.162, 0.168], rough: 0.4 });
  for (let i = 0; i < 4; i++) ball(h, red, 0.022 - Math.abs(i - 1.3) * 0.003, [0, 0.245 - Math.abs(i - 1.3) * 0.007, 0.13 - i * 0.027], { s: [0.4, 1.25, 0.85], rough: 0.55 });
  for (const s of [-1, 1]) {
    ball(h, red, 0.019, [s * 0.012, 0.138, 0.145], { s: [0.55, 1.35, 0.7], rough: 0.55 });
    ball(h, red, 0.022, [s * 0.038, 0.186, 0.12], { s: [0.45, 0.9, 0.95], rough: 0.55 });
    eye(h, s * 0.044, 0.2, 0.128, 0.0105);
  }
  h.build(head);
  group.name = 'countryside-chicken';
  return { group, animate: animalAnimate({ body, head, seed, dip: 1.75, chew: false }) };
}

// ---------------------------------------------------------------- studio
export const LAB = {
  cottage: () => createCottage(),
  windmill: () => createWindmill(),
  fence: () => createFence(Array.from({ length: 4 }, (_, i) => {
    const a = -0.45 + i * 0.3;
    return { x: Math.sin(a) * 9, y: 0, z: (Math.cos(a) - 1) * 9 };
  })),
  grandstand: () => createGrandstand(),
  gate: () => createStartGate({ halfWidth: 5 }),
  bunting: () => createBunting(V(-4, 3.6, 0), V(4, 2, 0)),
  hay: () => createHayBale(),
  lamp: () => createLampPost(),
  cart: () => createWoodenCart(),
  barrel: () => createBarrel(),
  sheep: () => createSheep({ seed: 1 }),
  pig: () => createPig({ seed: 2 }),
  chicken: () => createChicken({ seed: 1 }),
};
