// Mobu's mouth: one closed surface made of two plump lip lobes, a real cavity
// between them, and a tongue. The lobes press into each other when shut, which
// is what draws the soft dark smile line; pulling them apart opens the mouth.
//
// Every expression is a morph target of the same topology, built by the same
// sculpting function, so any mix of them stays smooth.
import * as THREE from 'three';
import { MOBU_PALETTE, LIP_Y } from './rig.js';

const COLS = 44, CAPS = 7, ARC = 13;
const { lerp, clamp, smoothstep } = THREE.MathUtils;

export const MOUTH_MORPHS = ['smile', 'open', 'pucker', 'frown', 'smirkL', 'smirkR', 'grit', 'puff'];
const REST = Object.fromEntries(MOUTH_MORPHS.map((k) => [k, 0]));

export const MOUTH = {
  halfWidth: 0.80,   // sweep half width; the corner bulbs add END_R each side
  curl: 0.44,        // how far the corners ride up at rest
  z: 1.03, wrap: 0.47, // how far the lips stand off the face, and wrap back to the cheeks
  upperR: 0.262, lowerR: 0.292, endR: 0.375,
};

/** Height of the smile line across u ∈ [−1, 1]. */
export function separatorY(u, e = REST) {
  const a = Math.abs(u);
  const curl = MOUTH.curl + 0.13 * e.smile - 0.50 * e.frown - 0.16 * e.pucker - 0.06 * e.grit
    + (u < 0 ? e.smirkL : e.smirkR) * 0.17 - (u < 0 ? e.smirkR : e.smirkL) * 0.10;
  return LIP_Y - 0.115 + curl * (0.86 * a * a + 0.14 * a ** 4) + 0.03 * e.frown;
}

function sculpt(e) {
  const positions = [], colors = [], indices = [], rings = [];
  const c = new THREE.Vector3(), t = new THREE.Vector3(), front = new THREE.Vector3(), up = new THREE.Vector3(), p = new THREE.Vector3();
  const lip = new THREE.Color(MOBU_PALETTE.lips), deep = new THREE.Color(MOBU_PALETTE.mouth), inner = new THREE.Color(MOBU_PALETTE.lipsShade);
  const tint = new THREE.Color();
  const half = MOUTH.halfWidth * (1 + 0.075 * e.smile - 0.40 * e.pucker - 0.05 * e.frown + 0.07 * e.grit);
  const stand = MOUTH.z + 0.13 * e.pucker + 0.02 * e.open - 0.03 * e.smile;
  const pathAt = (u, out) => out.set(
    half * u * (1 + 0.05 * (u < 0 ? e.smirkL : e.smirkR) * u * u),
    separatorY(u, e),
    stand - MOUTH.wrap * (1 - 0.28 * e.pucker) * u * u,
  );
  const ahead = new THREE.Vector3(), behind = new THREE.Vector3();
  const frame = (u) => {
    pathAt(u, c); pathAt(u + 0.01, ahead); pathAt(u - 0.01, behind);
    t.subVectors(ahead, behind).normalize();
    front.set(-t.z, 0, t.x).normalize(); up.crossVectors(front, t).normalize();
  };
  // One section, starting in the cavity, over the upper lobe, behind, under the
  // lower lobe and back into the cavity. Row colours never change: the inside of
  // the mouth is simply hidden while the lobes are pressed together.
  function ring(u, capAngle = 0, side = 0) {
    frame(u);
    const k = side ? Math.cos(capAngle) : 1, a = Math.abs(u);
    const endR = MOUTH.endR * (1 + 0.24 * e.puff + 0.07 * e.smile - 0.18 * e.pucker - 0.05 * e.grit);
    if (side) c.addScaledVector(t, side * endR * Math.sin(capAngle));
    const b = smoothstep(a, 0.52, 1.0);
    const fat = 1 + 0.17 * e.pucker - 0.06 * e.smile - 0.05 * e.grit;
    const slim = 1 - 0.10 * e.open;
    let rU = lerp(MOUTH.upperR * fat * slim, endR * 0.90, b), rL = lerp(MOUTH.lowerR * fat * slim, endR * 0.93, b);
    // Lobe centres sit a little closer than their radii: the overlap IS the crease.
    let dU = lerp(rU * 0.80, endR * 0.09, b), dL = lerp(rL * 0.80, endR * 0.07, b);
    const mouthShape = Math.max(0, 1 - (a / 0.93) ** 2.4) ** 0.8;
    const gap = mouthShape * (0.62 * e.open + 0.10 * e.grit + 0.20 * e.pucker * Math.max(0, 1 - a * 1.5));
    dU += gap * 0.30; dL += gap * 0.70;
    rU *= k; rL *= k; dU *= k; dL *= k;
    const depth = 1 + 0.16 * (1 - b); // lips are deeper than tall at the centre
    const zU = -0.01 * (1 - b) + 0.015 * e.frown, zL = 0.02 * (1 - b) - gap * 0.10 + 0.05 * e.frown * (1 - b);
    const cavityZ = lerp(-0.155, 0, b) * k, midY = (dU - dL) * 0.5;
    rings.push(positions.length / 3);
    const put = (y, z, wet) => {
      p.copy(c).addScaledVector(up, y).addScaledVector(front, z);
      positions.push(p.x, p.y, p.z);
      tint.copy(lip);
      if (wet > 0) tint.lerp(inner, Math.min(1, wet * 2)).lerp(deep, clamp(wet * 2 - 1, 0, 1));
      colors.push(tint.r, tint.g, tint.b);
    };
    const fade = side ? 0 : smoothstep(1 - a, 0.0, 0.16);
    const start = -1.75, sweep = Math.PI - start; // from the underside of the upper lobe round to its back
    put(midY + gap * 0.16, cavityZ, fade);
    for (let i = 0; i < ARC; i++) {
      const s = i / (ARC - 1), phi = start + sweep * (s < 0.62 ? s * 0.9 : 0.558 + (s - 0.62) * 1.1632);
      put(dU + Math.sin(phi) * rU, zU * k + Math.cos(phi) * rU * depth, fade * smoothstep(-0.72 - phi, 0, 0.9));
    }
    for (let i = 0; i < ARC; i++) {
      const s = 1 - i / (ARC - 1), phi = start + sweep * (s < 0.62 ? s * 0.9 : 0.558 + (s - 0.62) * 1.1632);
      put(-dL - Math.sin(phi) * rL, zL * k + Math.cos(phi) * rL * depth, fade * smoothstep(-0.72 - phi, 0, 0.9));
    }
    put(midY - gap * 0.16, cavityZ, fade);
  }
  const SIDES = ARC * 2 + 2;
  const pole = (u, s) => {
    frame(u); const endR = MOUTH.endR * (1 + 0.24 * e.puff + 0.07 * e.smile - 0.18 * e.pucker - 0.05 * e.grit);
    p.copy(c).addScaledVector(t, s * endR); positions.push(p.x, p.y, p.z); colors.push(lip.r, lip.g, lip.b);
  };
  pole(-1, -1);
  for (let k = CAPS; k >= 1; k--) ring(-1, k / (CAPS + 0.6) * Math.PI / 2, -1);
  for (let i = 0; i <= COLS; i++) ring(-1 + 2 * i / COLS);
  for (let k = 1; k <= CAPS; k++) ring(1, k / (CAPS + 0.6) * Math.PI / 2, 1);
  const end = positions.length / 3;
  pole(1, 1);
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < SIDES; j++) {
    const a = rings[i] + j, b = rings[i] + (j + 1) % SIDES, d = rings[i + 1] + j, f = rings[i + 1] + (j + 1) % SIDES;
    indices.push(a, d, b, b, d, f);
  }
  for (let j = 0; j < SIDES; j++) {
    const next = (j + 1) % SIDES, last = rings.at(-1);
    indices.push(0, rings[0] + j, rings[0] + next, end, last + next, last + j);
  }
  const lipVertices = positions.length / 3;

  // Tongue: folded away inside the lower lobe until the mouth opens.
  const tongue = new THREE.SphereGeometry(1, 20, 12), tp = tongue.attributes.position;
  const pink = new THREE.Color(MOBU_PALETTE.tongue), dark = new THREE.Color(MOBU_PALETTE.mouth);
  const o = clamp(e.open, 0, 1), size = 0.25 + 0.75 * o, baseY = separatorY(0, e) - 0.27 - 0.10 * o;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), y = tp.getY(i), z = tp.getZ(i);
    const groove = -0.022 * Math.exp(-((x / 0.16) ** 2)) * Math.max(0, y);
    positions.push(x * 0.30 * size, baseY + (y * 0.12 + groove) * size + 0.05 * x * x * size, 0.90 + z * 0.26 * size + 0.07 * o);
    tint.copy(dark).lerp(pink, smoothstep(z, -0.5, 0.5)); colors.push(tint.r, tint.g, tint.b);
  }
  for (const i of tongue.index.array) indices.push(i + lipVertices);
  tongue.dispose();

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.userData.lipVertices = lipVertices;
  return geometry;
}

let cached = null;
/** Shared by the whole cast; only morph influences differ per racer. */
export function mouthGeometry() {
  if (cached) return cached;
  const base = sculpt(REST);
  const relative = (target, name) => {
    const out = {};
    for (const key of ['position', 'normal']) {
      const a = Float32Array.from(target.attributes[key].array), b = base.attributes[key].array;
      for (let i = 0; i < a.length; i++) a[i] -= b[i];
      out[key] = new THREE.BufferAttribute(a, 3); out[key].name = name;
    }
    target.dispose();
    return out;
  };
  const targets = MOUTH_MORPHS.map((name) => relative(sculpt({ ...REST, [name]: 1 }), name));
  base.morphTargetsRelative = true;
  base.morphAttributes.position = targets.map((x) => x.position);
  base.morphAttributes.normal = targets.map((x) => x.normal);
  base.userData.shared = true;
  base.computeBoundingBox(); base.computeBoundingSphere();
  cached = base;
  return base;
}
