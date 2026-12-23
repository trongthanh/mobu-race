// CC0 PBR sets (see assets/textures/ATTRIBUTION.md), loaded once and shared.
import * as THREE from 'three/webgpu';

const cache = new Map();
const loader = typeof document === 'undefined' ? null : new THREE.TextureLoader();

function load(file, srgb) {
  if (!cache.has(file)) {
    const t = loader ? loader.load(`/assets/textures/${file}`) : new THREE.Texture();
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
  return { map: load(`${name}_diff.jpg`, true), normalMap: load(`${name}_nor.jpg`, false), arm: load(`${name}_arm.jpg`, false) };
}
