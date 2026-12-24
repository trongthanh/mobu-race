// The winter edition's switch. It is set once, before anything is built, and the
// material makers branch on it in JavaScript: the other editions compile exactly
// the shaders they always did.
import { texture, positionWorld, normalWorldGeometry, vec3, vec4, float, mix, smoothstep } from 'three/tsl';
import { noise } from './tsl.js';

export const season = { winter: false };

/** Fresh snow: never quite white, a little blue. */
export const SNOW = [0.80, 0.855, 0.925];

/** How much snow has settled here: upward faces, in broken patches. */
export const settled = (from = 0.42, to = 0.80, ragged = 0.55) => {
  const p = positionWorld;
  const n = noise(p.xz.mul(0.47).add(p.y.mul(0.31))).r.sub(0.5).mul(ragged).add(noise(p.xz.mul(2.3)).g.sub(0.5).mul(ragged * 0.5));
  return smoothstep(from, to, normalWorldGeometry.y.add(n));
};

/** Lay snow over a finished material. Returns it, for chaining. */
export function snowed(material, { from, to, ragged, amount = 1 } = {}) {
  if (!season.winter) return material;
  const cover = settled(from, to, ragged).mul(amount).toVar();
  const under = material.colorNode ?? (material.map ? vec3(material.color).mul(texture(material.map).rgb) : vec3(material.color));
  material.colorNode = vec4(mix(under.rgb ?? under, vec3(...SNOW), cover), 1);
  material.roughnessNode = mix(material.roughnessNode ?? float(material.roughness), 0.88, cover);
  return material;
}
