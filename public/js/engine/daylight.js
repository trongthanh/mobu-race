// Time of day: one astronomical-ish model drives the sun/moon light, the
// Preetham sky, image-based lighting, aerial haze, exposure and every lamp.
import * as THREE from 'three/webgpu';
import {
  uniform, float, vec3, vec4, color, mix, smoothstep, positionWorld, cameraPosition, fog, Fn,
  exp, max, dot, normalize, positionLocal, time, hash, sin, attribute, clamp, uv, length,
} from 'three/tsl';
import { ghostly, softShadowFilter } from './tsl.js';
import { season } from './season.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';

const { clamp: clampN, lerp, smoothstep: sstep } = THREE.MathUtils;
const LATITUDE = 24 * Math.PI / 180;

/** Local wall-clock time as a decimal hour. */
export function localHour(date = new Date()) {
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

/** Sun direction for a decimal hour. East is +X, south is +Z (the grandstand).
 *  Noon elevation is capped: an overhead sun flattens every form in the scene. */
export function sunDirection(hour, date = new Date(), out = new THREE.Vector3()) {
  const start = Date.UTC(date.getFullYear(), 0, 0);
  const day = (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - start) / 864e5;
  const declination = -0.4093 * Math.cos((2 * Math.PI / 365) * (day + 10));
  const h = (hour - 12) * Math.PI / 12;
  const sinEl = Math.sin(LATITUDE) * Math.sin(declination) + Math.cos(LATITUDE) * Math.cos(declination) * Math.cos(h);
  const el = Math.min(Math.asin(clampN(sinEl, -1, 1)), season.winter ? 0.46 : 0.98); // a winter sun stays low
  const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(LATITUDE) - Math.tan(declination) * Math.cos(LATITUDE));
  // az: 0 = south, positive = west
  return out.set(-Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
}

const C = (hex) => new THREE.Color(hex);
const SUN_LOW = C(0xff8a3d), SUN_MID = C(0xffd3a0), SUN_HIGH = C(0xfff3e2), MOON = C(0x9fb8e8);
const HAZE_DAY = C(0xb9d2e6), HAZE_GOLD = C(0xe9b48a), HAZE_NIGHT = C(0x0d1626);
const FROST_DAY = C(0xc6d6e6), FROST_GOLD = C(0xe6bda6), FROST_NIGHT = C(0x141f36);

/** Uniforms shared by materials that must react to the time of day. */
export const dayUniforms = {
  sunDir: uniform(new THREE.Vector3(0.5, 0.6, 0.5)),
  sunColor: uniform(new THREE.Color(1, 1, 1)),
  haze: uniform(new THREE.Color(0.6, 0.7, 0.8)),
  night: uniform(0), // 0 full day → 1 full night: lamps, lit windows, stars
};

export function createDaylight(scene, renderer, { radius = 700, fogFar = 420 } = {}) {
  if (!renderer.library.getLightNodeClass?.(SunLight)) renderer.library.addLight(SunLightNode, SunLight);
  const U = dayUniforms, winter = season.winter;

  const sun = new SunLight(0xffffff, 3);
  sun.name = 'sun';
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.far = 95;
  sun.shadow.camera.near = 0.5;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 1.25;
  sun.shadow.filterNode = softShadowFilter;
  scene.add(sun);

  const sky = new SkyMesh();
  sky.scale.setScalar(radius * 2);
  sky.frustumCulled = false;
  sky.cloudCoverage.value = winter ? 0.60 : 0.46;
  sky.cloudDensity.value = winter ? 0.50 : 0.42;
  sky.cloudElevation.value = 0.5;
  sky.cloudScale.value = 0.00016;
  sky.renderOrder = -10;
  // Physical skies are HDR; keep the glow around the sun inside bloom range and
  // lay a blue-hour gradient under it so night is never a black void.
  const night = U.night;
  const nightSky = Fn(() => {
    const y = max(normalize(positionWorld.sub(cameraPosition)).y, 0);
    return mix(vec3(0.030, 0.045, 0.085), vec3(0.004, 0.009, 0.026), smoothstep(0, 0.6, y));
  })();
  const duskAmt = uniform(0), duskDir = uniform(new THREE.Vector3(1, 0, 0));
  const duskSky = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition)), y = max(dir.y, 0);
    const side = dot(dir, duskDir).mul(0.5).add(0.5);
    const low = mix(vec3(0.20, 0.13, 0.20), vec3(1.05, 0.40, 0.13), side.pow(2.5));
    const mid = mix(vec3(0.09, 0.10, 0.20), vec3(0.42, 0.20, 0.22), side.pow(2));
    return mix(mix(low, mid, smoothstep(0, 0.16, y)), vec3(0.035, 0.06, 0.16), smoothstep(0.08, 0.62, y));
  })();
  const baseSky = sky.material.colorNode;
  const skyGain = uniform(1);
  sky.material.colorNode = vec4(baseSky.rgb.mul(skyGain).min(28).add(nightSky.mul(night)).add(duskSky.mul(duskAmt)), 1);
  scene.add(sky);

  // ---- stars: one draw, twinkling, only composited after dusk
  const starCount = 1400, sp = new Float32Array(starCount * 3), ss = new Float32Array(starCount);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < starCount; i++) {
    const y = 0.04 + rnd() * 0.96, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - y * y);
    sp.set([Math.cos(a) * r * radius * 0.9, y * radius * 0.9, Math.sin(a) * r * radius * 0.9], i * 3);
    ss[i] = 0.35 + rnd() ** 6 * 2.4;
  }
  const starGeo = new THREE.PlaneGeometry(1, 1);
  const inst = new THREE.InstancedBufferGeometry().copy(starGeo);
  inst.instanceCount = starCount;
  inst.setAttribute('starPos', new THREE.InstancedBufferAttribute(sp, 3));
  inst.setAttribute('starSize', new THREE.InstancedBufferAttribute(ss, 1));
  const starMat = ghostly(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  starMat.positionNode = attribute('starPos', 'vec3');
  starMat.scaleNode = attribute('starSize', 'float').mul(radius * 0.0021);
  const twinkle = sin(time.mul(1.7).add(attribute('starPos', 'vec3').x)).mul(0.25).add(0.75);
  starMat.colorNode = vec3(0.85, 0.92, 1).mul(twinkle).mul(1.5);
  starMat.opacityNode = smoothstep(0.5, 0.1, length(uv().sub(0.5))).mul(night.pow(2));
  const stars = new THREE.Mesh(inst, starMat);
  stars.frustumCulled = false; stars.renderOrder = -9;
  scene.add(stars);

  // ---- moon disc
  const moonMat = ghostly(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, fog: false }));
  const d = length(uv().sub(0.5)).mul(2);
  const maria = hash(uv().mul(9).floor().dot(vec3(1, 13, 0).xy)).mul(0.12);
  moonMat.colorNode = vec3(1, 0.97, 0.9).mul(float(2.6).sub(maria)).mul(smoothstep(0.34, 0.30, d)).add(vec3(0.35, 0.48, 0.75).mul(exp(d.mul(-4.2)).mul(0.6)));
  moonMat.opacityNode = max(smoothstep(0.34, 0.30, d), exp(d.mul(-4.2)).mul(smoothstep(1, 0.6, d)).mul(0.8)).mul(night);
  const moonSprite = new THREE.Sprite(moonMat);
  moonSprite.scale.setScalar(radius * 0.19); moonSprite.renderOrder = -8;
  scene.add(moonSprite);

  // ---- aerial perspective: denser in the hollow, tinted toward the sun
  const viewVec = positionWorld.sub(cameraPosition);
  const dist = viewVec.length();
  const towardSun = max(dot(viewVec.div(dist), U.sunDir), 0).pow(6);
  const hazeColor = mix(vec3(U.haze), vec3(U.sunColor).mul(vec3(U.haze)).mul(1.6), towardSun.mul(0.55));
  const density = float(1.55 / fogFar);
  const heightFade = exp(max(positionWorld.y, 0).mul(-0.02)).mul(0.75).add(0.25);
  const hazeAmount = float(1).sub(exp(dist.mul(density).pow(1.45).negate())).mul(heightFade);
  scene.fogNode = fog(hazeColor, clamp(hazeAmount, 0, 0.96));

  // ---- image-based light from the same sky
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(sky.geometry, sky.material);
  envSky.scale.setScalar(100);
  envSky.frustumCulled = false;
  const bounce = new THREE.Mesh(new THREE.CircleGeometry(60, 24), new THREE.MeshBasicNodeMaterial());
  const bounceColor = uniform(new THREE.Color(0.1, 0.12, 0.05));
  bounce.material.colorNode = vec4(bounceColor, 1); bounce.material.fog = false;
  bounce.rotation.x = -Math.PI / 2; bounce.position.y = -3;
  envScene.add(envSky, bounce);
  let envTarget = null, envHour = NaN;

  const state = { hour: 12, elevation: 0.5, night: 0, sun, sky };
  const tmp = new THREE.Vector3(), col = new THREE.Color();

  function setHour(hour, { force = false } = {}) {
    hour = ((hour % 24) + 24) % 24;
    sunDirection(hour, undefined, tmp);
    const el = tmp.y;
    const nightAmt = 1 - sstep(el, -0.16, 0.06);
    const golden = sstep(el, -0.08, 0.04) * (1 - sstep(el, 0.12, 0.42));
    state.hour = hour; state.elevation = el; state.night = nightAmt;

    sky.sunPosition.value.copy(tmp);
    sky.turbidity.value = lerp(2.2, 5.5, golden);
    sky.rayleigh.value = lerp(1.15, 2.2, golden);
    sky.mieCoefficient.value = 0.004;
    sky.mieDirectionalG.value = 0.82;
    skyGain.value = lerp(0.62, 0.8, golden);

    duskAmt.value = sstep(el, -0.24, -0.02) * (1 - sstep(el, 0.0, 0.14)) * 0.85;
    duskDir.value.copy(tmp).setY(0).normalize();

    // The key light is the sun until it sets, then the moon takes over. They
    // cross-fade through a dim blue hour so the shadow direction never pops.
    const sunUp = sstep(el, -0.02, 0.10);
    if (el > -0.03) {
      sun.position.copy(tmp).setY(Math.max(tmp.y, 0.055)).normalize();
      col.copy(SUN_LOW).lerp(SUN_MID, sstep(el, 0.03, 0.22)).lerp(SUN_HIGH, sstep(el, 0.2, 0.6));
      sun.color.copy(col); sun.intensity = lerp(0, lerp(4.2, 5.2, sstep(el, 0.05, 0.5)), sunUp);
    } else {
      sun.position.set(-0.45, 0.72, 0.52).normalize();
      sun.color.copy(MOON); sun.intensity = 0.75 * sstep(-el, 0.03, 0.2);
    }
    moonSprite.position.set(-0.45, 0.42, -0.62).normalize().multiplyScalar(radius * 0.85);
    moonSprite.visible = stars.visible = nightAmt > 0.02;

    U.sunDir.value.copy(sun.position);
    U.sunColor.value.copy(sun.color);
    U.night.value = nightAmt;
    U.haze.value.copy(winter ? FROST_DAY : HAZE_DAY).lerp(winter ? FROST_GOLD : HAZE_GOLD, golden * (winter ? 0.6 : 0.85)).lerp(winter ? FROST_NIGHT : HAZE_NIGHT, nightAmt);
    const dayLevel = lerp(0.62, 0.9, sstep(el, 0, 0.5));
    U.haze.value.multiplyScalar(lerp(dayLevel, 1, nightAmt));
    bounceColor.value.setRGB(...(winter ? [0.42, 0.47, 0.55] : [0.16, 0.17, 0.08])).multiplyScalar(lerp(0.05, 1, 1 - nightAmt));

    // Eyes (and cameras) open up in twilight, before the lamps can carry the scene.
    const twilight = sstep(el, -0.30, 0.02) * (1 - sstep(el, 0.04, 0.22));
    renderer.toneMappingExposure = lerp(lerp(0.94, 1.08, golden), 1.9, nightAmt) * (1 + 0.55 * twilight);
    scene.environmentIntensity = lerp(lerp(0.50, 0.74, golden), 1.5, nightAmt);

    if (winter) { // a white world needs a smaller aperture, by day and under the moon
      renderer.toneMappingExposure *= lerp(0.70, 0.80, nightAmt); scene.environmentIntensity *= lerp(0.95, 0.85, nightAmt);
    }

    if (force || !(Math.abs(hour - envHour) < 0.04)) {
      envHour = hour;
      const disc = sky.showSunDisc.value; sky.showSunDisc.value = 0;
      const next = pmrem.fromScene(envScene, 0.015, 0.1, 200);
      sky.showSunDisc.value = disc;
      scene.environment = next.texture;
      envTarget?.dispose(); envTarget = next;
    }
  }

  function dispose() {
    U.night.value = 0;
    envTarget?.dispose(); pmrem.dispose(); sun.shadow.dispose?.();
    sky.material.dispose(); sky.geometry.dispose(); starMat.dispose(); inst.dispose(); moonMat.dispose();
  }
  return { state, setHour, dispose, sun, sky };
}
