// Where things are on the product model. Shared by the game (mobu-model.js) and by
// the script that rebuilds the surface (scripts/bake-mobu.mjs): run that again
// after changing anything here.
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const smoothstep = (x, a, b) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// Canonical rig units: 3.75 tall, soles at y = 0, body axis at x = z = 0.
export const HEAD = { y: 2.55, r: 0.87 };
export const EYES = { x: 0.205, y: 2.945 };
export const ARM = { out: 1.79, upper: 0.37, fore: 0.27, curl: 0.42 };
export const SHOULDER = [0.84, 1.58, 0];
export const WAIST = 1.275, HEM = 0.60, CORNER = 0.76; // top and bottom of the shorts; half width of the smile line
export const smileLine = (x) => 2.215 + 0.53 * x * x;

/** The point inside the mouth from which the edge of the lips is measured. */
export const LIP_EYE = { y: 2.25, z: 0.25 };
/** > 0 on the lips, 0 along their edge, in rig units. `terms` is the curve the bake fitted. */
export function lipReach(terms, x, y, z) {
  const up = y - LIP_EYE.y, out = Math.hypot(x, up), round = Math.atan2(Math.abs(x), -up);
  let edge = 0; for (let k = 0; k < terms.length; k++) edge += terms[k] * Math.cos(k * round);
  return (edge - Math.atan2(out, z - LIP_EYE.z)) * 0.9;
}
/** Roughly > 0 on the lips: a first guess, used while measuring the body behind them. */
export function lipGuess(x, y, z) {
  if (z < 0.2 || y < 1.6 || y > 3) return -1;
  const head = Math.hypot(x, y - HEAD.y, z) / HEAD.r;
  const rx = lerp(1.02, 0.79, smoothstep(y, 1.7, 2.2)), rz = lerp(0.93, 0.77, smoothstep(y, 1.75, 2.2));
  return Math.min(head, Math.hypot(x / rx, z / rz), 1 + (z - 0.2)) - 1.05;
}
/** 1 on the arms, 0 on the trunk. */
export function armWeight(x, y, z) {
  const ax = Math.abs(x);
  return smoothstep(ax, 0.86, 1.10) * smoothstep(y, 1.24, 1.42) * (1 - smoothstep(y, 2.12, 2.2)) * (1 - smoothstep(z, 0.30, 0.42));
}
