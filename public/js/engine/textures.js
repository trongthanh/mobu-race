// CC0 PBR sets (see assets/textures/ATTRIBUTION.md), loaded once and shared.
import * as THREE from 'three/webgpu';

const cache = new Map(), arriving = [];
/** Noisy normal maps that WebP's half-resolution colour would smear. */
export const JPEG = new Set(['mud_nor', 'grass_nor', 'bark_nor']);
export const textureFile = (name) => `${name}.${JPEG.has(name) ? 'jpg' : 'webp'}`;

/** Decoded away from the main thread: a 1k image costs it a dropped frame otherwise. */
async function fetchInto(t, file) {
  const url = `/assets/textures/${file}`, response = await fetch(url).catch(() => fetch(url)); // one more try on a dropped connection
  if (!response.ok) throw new Error(`${file} did not load (${response.status})`);
  t.image = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  t.needsUpdate = true;
}
/** Resolves once every texture asked for so far has arrived (or failed: it is only paint). */
export const texturesReady = () => Promise.all(arriving);

function load(file, srgb) {
  if (!cache.has(file)) {
    const t = new THREE.Texture();
    if (typeof document !== 'undefined') arriving.push(fetchInto(t, file).catch((e) => console.warn(e.message)));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.userData = { shared: true };
    cache.set(file, t);
  }
  return cache.get(file);
}

/** @param {'dirt'|'mud'|'grass'|'bark'|'planks'|'roof'|'rock'} name
 *  @returns {{map, normalMap, arm}} arm = R:AO G:roughness B:metalness */
export function pbr(name) {
  return { map: load(textureFile(`${name}_diff`), true), normalMap: load(textureFile(`${name}_nor`), false), arm: load(textureFile(`${name}_arm`), false) };
}
