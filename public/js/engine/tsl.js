// Small TSL helpers shared by the photoreal materials.
import * as THREE from 'three/webgpu';
import { uv, velocity, mrt, vec4, reference, Fn, positionPrevious, texture, uniform, length, max, fract, atan, vec2, vec3, dot, smoothstep, float } from 'three/tsl';

const TAU = Math.PI * 2;

/** Displace vertices without lying to the temporal upscaler. Left alone, the
 *  velocity pass compares a displaced vertex with its undisplaced rest pose and
 *  smears everything that sways. Wind moves far less than a pixel per frame, so
 *  "where it is now" is the honest previous position. */
export const displaced = (node) => Fn(() => {
  const p = node.toVar();
  positionPrevious.assign(p);
  return p;
})();

/** Only the photoreal pass has motion buffers; the stylised editions draw straight
 *  to colour, where an extra output would be an invalid shader. */
export const motionBuffers = { active: false };
function onlyWithMotion(material, node) {
  Object.defineProperty(material, 'mrtNode', { configurable: true, enumerable: true, get: () => (motionBuffers.active ? node : null), set() {} });
  return material;
}

/** For dust and glows: composite their colour but leave the normal
 *  and motion buffers of whatever is behind them alone. Without this, even the
 *  invisible corners of a billboard would drag the temporal history around. */
let ghost = null;
export function ghostly(material) {
  ghost ??= mrt({ normal: vec4(0), velocity: vec4(0) }); // the pass blends these by alpha
  return onlyWithMotion(material, ghost);
}

/** Name tags are readable things that move with their racer, so their solid part
 *  carries its own motion; only the transparent corners pass through. */
export function tagged(material, map) {
  const solid = texture(map, uv()).a.greaterThan(0.3).select(float(1), float(0));
  return onlyWithMotion(material, mrt({ normal: vec4(0), velocity: vec4(velocity, 0, solid) }));
}

/** Nine bilinear comparisons: soft, and free of per-pixel noise, so the edge of
 *  a running shadow stays clean where temporal history cannot help it. */
export const softShadowFilter = Fn(({ depthTexture, shadowCoord, shadow, depthLayer }) => {
  const texel = vec2(1).div(reference('mapSize', 'vec2', shadow)).mul(reference('radius', 'float', shadow));
  const tap = (x, y) => {
    let d = texture(depthTexture, shadowCoord.xy.add(texel.mul(vec2(x, y))));
    if (depthTexture.isArrayTexture) d = d.depth(depthLayer);
    return d.compare(shadowCoord.z);
  };
  return tap(0, 0).mul(4)
    .add(tap(1, 0).add(tap(-1, 0)).add(tap(0, 1)).add(tap(0, -1)).mul(2))
    .add(tap(1, 1)).add(tap(-1, 1)).add(tap(1, -1)).add(tap(-1, -1)).div(16);
});

let noiseTex = null;
/** Tileable value noise, four independent octaves-worth of channels. */
export function noiseTexture() {
  if (noiseTex) return noiseTex;
  const N = 256, data = new Uint8Array(N * N * 4);
  let s = 1234567; const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let ch = 0; ch < 4; ch++) {
    const acc = new Float32Array(N * N);
    for (const [cells, amp] of [[8, 0.5], [16, 0.27], [32, 0.15], [64, 0.08]]) {
      const g = Float32Array.from({ length: cells * cells }, rnd);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const u = x / N * cells, v = y / N * cells, i = Math.floor(u), j = Math.floor(v);
        const f = (u - i) ** 2 * (3 - 2 * (u - i)), h = (v - j) ** 2 * (3 - 2 * (v - j));
        const at = (a, b) => g[(b % cells) * cells + a % cells];
        acc[y * N + x] += amp * ((at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - h) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * h);
      }
    }
    for (let i = 0; i < acc.length; i++) data[i * 4 + ch] = Math.max(0, Math.min(255, ((acc[i] - 0.5) * 1.7 + 0.5) * 255));
  }
  noiseTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter; noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.generateMipmaps = true; noiseTex.anisotropy = 4; noiseTex.needsUpdate = true;
  noiseTex.userData.shared = true;
  return noiseTex;
}
export const noise = (uvNode) => texture(noiseTexture(), uvNode);

// ---------------------------------------------------------------- lamplight
// Lamps stand at equal spacing around the oval, so the nearest one can be found
// arithmetically: every surface gets warm pools of light for the price of a few
// instructions instead of a dozen forward-shaded point lights.
export const lampField = {
  radii: uniform(new THREE.Vector2(29, 18)), length: uniform(150), count: uniform(12),
  lateral: uniform(-6.3), height: uniform(3.0), on: uniform(0),
};

/** Course coordinates of a world point: x = signed metres from the centre line
 *  (outwards positive), y = metres travelled around the oval. */
export const courseCoords = Fn(([p]) => {
  const r = lampField.radii;
  const k0 = length(p.div(r)), k1 = max(length(p.div(r.mul(r))), 1e-4);
  const lateral = k0.mul(k0.sub(1)).div(k1);
  const along = fract(atan(p.x.div(r.x), p.y.div(r.y)).div(TAU)).mul(lampField.length);
  return vec2(lateral, along);
});

/** Warm lamplight falling on a surface; add albedo × this to emissive. */
export const lampLight = Fn(([p, n]) => {
  const c = courseCoords(p.xz), gap = lampField.length.div(lampField.count);
  const da = fract(c.y.div(gap)).sub(0.5).mul(gap); // lamps sit mid-cell
  const toLamp = vec3(da.negate(), lampField.height.sub(p.y), lampField.lateral.sub(c.x));
  const d2 = dot(toLamp, toLamp);
  const up = max(n.y, 0).mul(toLamp.y).div(d2.sqrt()).mul(0.75).add(0.25);
  return vec3(1.0, 0.56, 0.24).mul(up).mul(float(5.2).div(d2.add(1.6))).mul(smoothstep(11, 4, d2.sqrt())).mul(lampField.on);
});

