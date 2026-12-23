// Mobu — the racer. Reference: ref/mobu.jpg (see ref/MOBU.md).
//
// One continuous sculpted skin on a real skeleton (mobu-sculpt.js), a mouth
// that opens, grins, puckers and frowns (mobu-mouth.js), eyes that look around,
// and an outfit batched into a single skinned draw. A whole dressed racer is
// four draw calls. Motion is procedural: gait, springs and an expression mixer.
//
// Authored in canonical units (3.75 tall, feet at y = 0) under a root that is
// scaled as ONE unit to fit the track.
import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, SpriteNodeMaterial } from 'three/webgpu';
import {
  attribute, positionGeometry, vec3, vec4, float, mix, smoothstep,
  mx_noise_float, sin, fwidth, max, dot, pow, normalWorld, positionWorld, cameraPosition,
} from 'three/tsl';
import {
  MOBU_PALETTE, radiusAt, HEAD_Y, EYE_Y, EYE_X, LEG_X,
  ARM_UPPER, ARM_FORE, ARM_CURL, ARM_OUT_ROT,
} from './rig.js';
import { BONES, faceZ, mobuSkinGeometry, tuftGeometry, garmentWeights, packWeights, SKIN_MORPHS } from './mobu-sculpt.js';
import { applyCostume } from './costumes.js';
import { mouthGeometry, MOUTH_MORPHS } from './mobu-mouth.js';
import { createCarriedLantern } from './lanterns.js';
import { dayUniforms } from './engine/daylight.js';
import { tagged, lampLight } from './engine/tsl.js';

// World-scale factor: the canonical rig is 3.75 tall, the track was built
// around a ~1.8-unit mobu (lane width 1.1). Scale the whole rig, never parts.
export const MOBU_SCALE = 0.5;
const GROUND_Y = 0.05; // lanePoint() returns y = 0.05; rig feet are at local 0
export const MOBU_SPRITE_Y = 2.1;

const { clamp, lerp, smoothstep: sstep } = THREE.MathUtils;
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- materials
// Soft-touch vinyl: a broad satin highlight, a faint orange-peel, and light
// that bleeds through thin parts (hands, lip edges) when the sun is behind.
const translucency = (albedo, amount, tint = [1.0, 0.66, 0.35]) => {
  const view = cameraPosition.sub(positionWorld).normalize();
  const through = pow(max(dot(view.negate(), dayUniforms.sunDir), 0), 3).mul(float(1).sub(max(dot(normalWorld, view), 0)).pow(1.5));
  const wrap = smoothstep(-0.55, 0.35, dot(normalWorld, dayUniforms.sunDir)).mul(smoothstep(0.55, -0.1, dot(normalWorld, dayUniforms.sunDir)));
  // Vinyl scatters light internally: shade goes warm orange, never olive.
  const warm = albedo.mul(vec3(...tint));
  const fill = warm.mul(smoothstep(0.6, -0.5, dot(normalWorld, dayUniforms.sunDir))).mul(0.42);
  return warm.mul(vec3(dayUniforms.sunColor)).mul(through.mul(0.9).add(wrap.mul(0.5))).add(fill).mul(amount).mul(float(1).sub(dayUniforms.night.mul(0.9)))
    .add(albedo.mul(lampLight(positionWorld, normalWorld))); // and warm lamplight after dark
};
let materials = null;
function mobuMaterials() {
  if (materials) return materials;
  const skin = new MeshPhysicalNodeMaterial({ roughness: 0.46, metalness: 0 });
  const p = positionGeometry;
  const base = vec3(...new THREE.Color(MOBU_PALETTE.bodyBase).toArray());
  // Feet pick up the track: broken, dusty scuffs that fade out up the ankle.
  const grime = smoothstep(0.42, 0.02, p.y.add(mx_noise_float(p.mul(7)).mul(0.16))).mul(0.62);
  const albedo = mix(base, vec3(0.42, 0.27, 0.15), grime).mul(mx_noise_float(p.mul(3.1)).mul(0.025).add(1));
  skin.colorNode = vec4(albedo, 1);
  skin.roughnessNode = float(0.44).add(mx_noise_float(p.mul(26)).mul(0.045)).add(grime.mul(0.4));
  skin.clearcoat = 0.12; skin.clearcoatRoughness = 0.38;
  skin.specularIntensity = 0.75;
  skin.emissiveNode = translucency(albedo, 0.42);

  const lips = new MeshPhysicalNodeMaterial({ roughness: 0.46, metalness: 0 });
  const lipColor = attribute('color', 'vec3');
  lips.colorNode = vec4(lipColor, 1);
  lips.clearcoat = 0.08; lips.clearcoatRoughness = 0.3; lips.specularIntensity = 0.6;
  lips.emissiveNode = translucency(lipColor, 0.24, [1.0, 0.95, 0.7]);

  const eyes = new MeshPhysicalNodeMaterial({ roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05 });
  eyes.colorNode = vec4(attribute('color', 'vec3'), 1);

  const cloth = new MeshPhysicalNodeMaterial({ side: THREE.DoubleSide, metalness: 0 });
  const dye = attribute('color', 'vec3'), surf = attribute('surf', 'float');
  // Woven canvas: warp and weft fade out before they can alias.
  const w = p.mul(150), detail = smoothstep(1.4, 0.35, max(fwidth(w.x), max(fwidth(w.y), fwidth(w.z))));
  const weave = sin(w.x.add(w.z)).mul(sin(w.y)).mul(0.5).add(0.5);
  const isCloth = smoothstep(0.55, 0.75, surf);
  cloth.colorNode = vec4(dye.mul(mix(1, weave.mul(0.22).add(0.86), detail.mul(isCloth))).mul(mx_noise_float(p.mul(4)).mul(0.05).add(1)), 1);
  cloth.roughnessNode = surf;
  cloth.emissiveNode = dye.mul(lampLight(positionWorld, normalWorld));
  cloth.sheen = 0.35; cloth.sheenRoughness = 0.55; cloth.sheenColor = new THREE.Color(0.9, 0.85, 0.75);
  for (const m of [skin, lips, eyes, cloth]) m.userData.shared = true;
  materials = { skin, lips, eyes, cloth };
  return materials;
}

// ---------------------------------------------------------------- the eyes
const EYE_MORPHS = ['happy', 'wide', 'squint', 'blinkL', 'blinkR'];
let eyeGeo = null;
/** Both ink eyes plus their catchlights, about the head centre. */
function eyesGeometry() {
  if (eyeGeo) return eyeGeo;
  const ball = new THREE.SphereGeometry(1, 22, 14), bp = ball.attributes.position;
  const dy = EYE_Y - HEAD_Y, dz = faceZ(EYE_X, EYE_Y);
  // how far the skin falls away from the eye centre at a local offset
  const fall = (side, x, y) => faceZ(side * EYE_X + x, EYE_Y + y) - dz;
  const pos = [], col = [], idx = [], morph = EYE_MORPHS.map(() => []), flat = EYE_MORPHS.map(() => []);
  const ink = new THREE.Color(MOBU_PALETTE.ink).multiplyScalar(0.55);
  for (const side of [-1, 1]) for (const glint of [false, true]) {
    const start = pos.length / 3;
    for (let i = 0; i < bp.count; i++) {
      const [a, b, c] = [bp.getX(i), bp.getY(i), bp.getZ(i)];
      const r = glint ? 0.0155 : 1;
      const x = glint ? -0.021 + a * r : a * 0.063, y = glint ? 0.026 + b * r : b * 0.070, z = glint ? 0.040 + c * 0.008 : c * 0.046;
      const cx = side * EYE_X, cz = dz - 0.004;
      pos.push(cx + x, dy + y, cz + z);
      const shade = glint ? 1 : 0; col.push(lerp(ink.r, 3, shade), lerp(ink.g, 3, shade), lerp(ink.b, 3, shade));
      const u = glint ? 0 : a;
      // Closed shapes hug the skin: a thin inked cord laid along the face.
      const cord = (X, Y, thick) => [X, Y + b * thick, fall(side, X, Y) + 0.03 + c * 0.034];
      const hide = [0, 0, -0.06];
      const lid = glint ? hide : cord(u * 0.098, 0.004 - 0.028 * (1 - u * u), 0.024 * (1 - 0.4 * u * u));
      const open = [x, y, z];
      const shape = {
        happy: glint ? hide : cord(u * 0.105, 0.070 * (1 - u * u) - 0.025, 0.034 * (1 - 0.4 * u * u)),
        wide: glint ? [x * 1.4, y * 1.4, z * 1.12] : [x * 1.36, y * 1.42, z * 1.12],
        squint: glint ? [x, 0.008 + b * 0.010, z * 0.95] : [x * 1.3, b * 0.042, z * 1.05],
        blinkL: side < 0 ? lid : open,
        blinkR: side > 0 ? lid : open,
      };
      EYE_MORPHS.forEach((name, k) => { const s = shape[name]; morph[k].push(s[0] - x, s[1] - y, s[2] - z);
        const closed = s !== open && name !== 'wide' ? 1 : 0; // flattened shapes face forward, not every way like a ball
        flat[k].push(-a * closed * 0.8, -b * closed * 0.6, (1 - c) * closed); });
    }
    for (const i of ball.index.array) idx.push(start + i);
  }
  eyeGeo = new THREE.BufferGeometry();
  eyeGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  eyeGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  eyeGeo.setIndex(idx); eyeGeo.computeVertexNormals();
  eyeGeo.morphTargetsRelative = true;
  eyeGeo.morphAttributes.position = morph.map((m, k) => { const b = new THREE.Float32BufferAttribute(m, 3); b.name = EYE_MORPHS[k]; return b; });
  eyeGeo.morphAttributes.normal = flat.map((m) => new THREE.Float32BufferAttribute(m, 3));
  eyeGeo.userData.shared = true;
  ball.dispose();
  return eyeGeo;
}

// ---------------------------------------------------------------- outfit batch
/** Collapse everything Mobu wears into one skinned, vertex-coloured mesh. */
function bakeOutfit(rig) {
  const pos = [], nor = [], col = [], surf = [], idx = [], si = [], sw = [];
  const v = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Matrix4(), nm = new THREE.Matrix3(), c = new THREE.Color();
  const push = (geometry, matrix, colour, rough, weights) => {
    const start = pos.length / 3, P = geometry.attributes.position, N = geometry.attributes.normal;
    nm.getNormalMatrix(matrix);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(matrix); n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z); col.push(colour.r, colour.g, colour.b); surf.push(rough);
      packWeights(weights(v), si, sw);
    }
    const index = geometry.index, flip = matrix.determinant() < 0;
    const total = index ? index.count : P.count;
    for (let i = 0; i < total; i += 3) {
      const t = [0, 1, 2].map((k) => start + (index ? index.getX(i + k) : i + k));
      if (flip) t.reverse(); idx.push(...t);
    }
  };
  rig.root.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4();
  const collect = (parent, slot, rest, weights) => {
    inverse.copy(parent.matrixWorld).invert();
    for (const child of parent.children.slice()) {
      if (child.userData.garment !== slot) continue;
      child.traverse((o) => {
        if (!o.isMesh) return;
        m.multiplyMatrices(inverse, o.matrixWorld); if (rest) m.premultiply(rest);
        const limb = o.userData.limbWrap;
        const cloth = slot === 'pants' || slot === 'top' || (slot === 'head' && o.material.roughness < 0.55);
        const inky = o.material.color.getHex() === MOBU_PALETTE.ink;
        push(o.geometry, m, c.copy(o.material.color), inky ? 0.5 : cloth ? 0.86 : o.material.roughness,
          limb !== undefined ? () => ({ [limb < 0 ? 'legL' : 'legR']: 1 }) : weights);
        o.geometry.dispose();
      });
      parent.remove(child);
    }
  };
  collect(rig.attach.hips, 'pants', null, (q) => garmentWeights('pants', q.x, q.y));
  collect(rig.attach.chest, 'top', null, (q) => garmentWeights('top', q.x, q.y));
  collect(rig.parts.armL, 'top', rig.armRest[0], () => ({ armL: 1 }));
  collect(rig.parts.armR, 'top', rig.armRest[1], () => ({ armR: 1 }));
  collect(rig.attach.head, 'head', null, () => ({ head: 1 }));
  collect(rig.attach.face, 'face', null, () => ({ head: 1 }));
  if (rig.parts.tufts.visible) {
    const ink = new THREE.Color(MOBU_PALETTE.ink);
    for (const g of tuftGeometry()) { push(g, new THREE.Matrix4(), ink, 0.42, () => ({ tufts: 1 })); g.dispose(); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('surf', new THREE.Float32BufferAttribute(surf, 1));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  geo.setIndex(idx);
  return geo;
}

// ---------------------------------------------------------------- expressions
/** Named faces. Channels are the mouth/eye/skin morphs plus gaze offsets. */
export const EXPRESSIONS = {
  calm: { smile: 0.10 },
  grin: { smile: 0.85, cheek: 0.7, squint: 0.15 },
  delighted: { smile: 0.9, open: 0.75, cheek: 1, happy: 1 },
  laugh: { smile: 0.75, open: 1, cheek: 1, happy: 1, puff: 0.1 },
  determined: { smile: 0.1, grit: 0.7, brow: 1, squint: 0.35 },
  strain: { grit: 1, brow: 0.9, squint: 0.75, puff: 0.35, frown: 0.25 },
  pant: { open: 0.62, smile: 0.25, cheek: 0.2 },
  worried: { frown: 0.85, wide: 0.55, open: 0.12 },
  shocked: { pucker: 0.4, open: 0.95, wide: 1 },
  smirk: { smirkR: 1, smile: 0.35, brow: 0.35, squint: 0.3 },
  whistle: { pucker: 1, cheek: 0.2 },
  puffed: { puff: 1, pucker: 0.35, squint: 0.3 },
  sad: { frown: 1, squint: 0.25 },
};
const CHANNELS = [...new Set([...MOUTH_MORPHS, ...EYE_MORPHS, ...SKIN_MORPHS.filter((k) => k !== 'jaw'), 'lookX', 'lookY'])];

function spring(stiffness, damping) {
  let x = 0, v = 0;
  return {
    get x() { return x; },
    reset(value = 0) { x = value; v = 0; },
    step(target, dt) { // semi-implicit, sub-stepped so a slow frame cannot explode
      const n = Math.max(1, Math.ceil(dt / 0.012)), h = dt / n;
      for (let i = 0; i < n; i++) { v += ((target - x) * stiffness - v * damping) * h; x += v * h; }
      return x;
    },
  };
}

// ---------------------------------------------------------------- the rig
export function createMobu(opts = {}) {
  const mats = mobuMaterials();
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  const root = new THREE.Group();
  root.scale.setScalar(MOBU_SCALE);
  group.add(root);

  // --- skeleton in bind pose
  const bones = {}, list = [];
  for (const [name, parent, at] of BONES) {
    const bone = new THREE.Bone(); bone.name = name;
    const side = name.endsWith('L') ? -1 : 1;
    if (name.startsWith('fore')) bone.position.set(0, -ARM_UPPER, 0.03);
    else {
      const p = parent ? BONES.find((b) => b[0] === parent)[2] : [0, 0, 0];
      bone.position.set(at[0] - p[0], at[1] - p[1], at[2] - p[2]);
    }
    if (name.startsWith('leg')) { bone.updateMatrix(); bone.matrixAutoUpdate = false; }
    if (name.startsWith('arm')) { bone.rotation.order = 'YXZ'; bone.rotation.z = side * ARM_OUT_ROT; }
    (parent ? bones[parent] : root).add(bone);
    bones[name] = bone; list.push(bone);
  }
  const bind = Object.fromEntries(BONES.map(([name, , at]) => [name, at]));
  const rest = Object.fromEntries(list.map((b) => [b.name, b.position.clone()]));
  const armRest = [bones.armL, bones.armR].map((arm) => {
    const m = new THREE.Matrix4().makeRotationZ(arm.rotation.z); return m.setPosition(...bind[arm.name]);
  });
  const hands = [-1, 1].map((side) => {
    const hand = new THREE.Group();
    hand.position.set(side * Math.sin(ARM_CURL) * ARM_FORE, -Math.cos(ARM_CURL) * ARM_FORE, 0.04);
    bones[side < 0 ? 'foreL' : 'foreR'].add(hand);
    return hand;
  });
  // Garment builders work in absolute rig coordinates: each pivot cancels its bone.
  const attach = {};
  for (const [name, bone] of [['hips', 'hips'], ['waist', 'hips'], ['chest', 'chest'], ['neck', 'chest'], ['back', 'chest'], ['head', 'head'], ['face', 'head']]) {
    attach[name] = new THREE.Group();
    attach[name].position.set(...bind[bone]).negate();
    bones[bone].add(attach[name]);
  }

  // --- meshes
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(list);
  const bounds = new THREE.Sphere(new THREE.Vector3(0, 1.8, 0), 3.1);
  const skinned = (geometry, material, name) => {
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.name = name; mesh.castShadow = mesh.receiveShadow = true;
    mesh.boundingSphere = bounds;
    root.add(mesh); mesh.updateMatrixWorld(true); mesh.bind(skeleton);
    return mesh;
  };
  const skin = skinned(mobuSkinGeometry(opts.lod ? 1 : 0), mats.skin, 'mobu-skin');

  const lipsPivot = new THREE.Group(); // jowls lag behind the skull on a spring
  lipsPivot.name = 'lips-pivot';
  attach.face.parent.add(lipsPivot);
  const lips = new THREE.Mesh(mouthGeometry(), mats.lips);
  lips.name = 'sculpted-smile'; lips.castShadow = lips.receiveShadow = true;
  lips.position.set(...bind.head).negate();
  lipsPivot.add(lips);

  const eyes = new THREE.Mesh(eyesGeometry(), mats.eyes);
  eyes.name = 'eyes'; eyes.castShadow = false;
  eyes.position.set(0, HEAD_Y - bind.head[1], -bind.head[2]);
  eyes.rotation.order = 'YXZ';
  bones.head.add(eyes);

  const rig = {
    root, upper: bones.hips, attach, bones, skeleton, armRest, radiusAt,
    parts: { skin, lips, eyes, tufts: bones.tufts, armL: bones.armL, armR: bones.armR, handL: hands[0], handR: hands[1], legL: bones.legL, legR: bones.legR, footL: bones.footL, footR: bones.footR },
    outfit: null,
  };
  function setCostume(spec) {
    applyCostume(rig, spec);
    const geometry = bakeOutfit(rig);
    if (rig.outfit) { rig.outfit.geometry.dispose(); rig.outfit.geometry = geometry; }
    else {
      const saved = list.map((b) => [b, b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
      rig.outfit = skinned(geometry, mats.cloth, 'mobu-outfit');
      rig.outfit.bindMatrix.copy(skin.bindMatrix); rig.outfit.bindMatrixInverse.copy(skin.bindMatrixInverse);
      for (const [b, p, q, s] of saved) { b.position.copy(p); b.quaternion.copy(q); b.scale.copy(s); }
    }
  }
  setCostume(opts.costume ?? null); // pass it here to dress him once, not twice

  const carriedLantern = Number.isFinite(opts.lanternSeed) ? createCarriedLantern(opts.lanternSeed) : null;
  if (carriedLantern) hands[1].add(carriedLantern.group);

  // ------------------------------------------------------------- animation
  let heading = 0, celebrating = false, smile = 0, manual = null;
  let lastT = null, lastDistance = null, gait = 0, exertion = 0;
  const face = Object.fromEntries(CHANNELS.map((k) => [k, 0]));
  const goal = { ...face };
  const bounce = spring(190, 13), jowl = spring(230, 11), tuftX = spring(260, 9), tuftZ = spring(260, 9), belly = spring(170, 10);
  const lean = spring(60, 13), roll = spring(70, 13), crouch = spring(110, 15);
  let runBlend = 0, cheerBlend = 0, prevHipY = 0;

  function setSmile(value) { smile = Number.isFinite(value) ? clamp(value, 0, 1) : 0; }
  /** Pin a named face (or a channel map); null hands control back to the mixer. */
  function setExpression(value) { manual = value ? (typeof value === 'string' ? EXPRESSIONS[value] ?? null : value) : null; }

  const add = (expression, weight) => { if (weight > 0) for (const k in expression) goal[k] += expression[k] * weight; };

  function mixFace(t, dt, s, cheering, motion, seed) {
    for (const k of CHANNELS) goal[k] = 0;
    const slot = Math.floor((t + seed * 1.7) / 2.8), roll01 = Math.abs(Math.sin(slot * 12.9898 + seed * 78.233) * 43758.5453) % 1;
    if (manual) add(manual, 1);
    else if (cheering) {
      const beat = Math.sin(t * 3.1 + seed);
      add(EXPRESSIONS.laugh, clamp(0.5 + beat, 0, 1)); add(EXPRESSIONS.delighted, clamp(0.5 - beat, 0, 1));
    } else if (s > 0.04) {
      // Racing faces come from the race itself: position, effort and fatigue.
      const effort = clamp(s * 0.8 + Math.max(0, motion.acceleration || 0) * 0.12, 0, 1.2);
      const mood = motion.mood ?? 'chase';
      const breath = 0.5 + 0.5 * Math.sin(gait * TAU);
      if (mood === 'lead') { add(EXPRESSIONS.grin, 0.75); add(EXPRESSIONS.pant, 0.55 + 0.25 * breath); if (roll01 > 0.72) add(EXPRESSIONS.smirk, 0.5); }
      else if (mood === 'behind') { add(EXPRESSIONS.worried, roll01 < 0.4 ? 0.8 : 0.25); add(roll01 < 0.4 ? EXPRESSIONS.pant : EXPRESSIONS.strain, 0.4 + 0.5 * effort); }
      else if (roll01 < 0.45) add(EXPRESSIONS.determined, 0.95);
      else if (roll01 < 0.75) { add(EXPRESSIONS.pant, 0.8 + 0.35 * breath); add(EXPRESSIONS.determined, 0.35); }
      else add(EXPRESSIONS.strain, 0.9);
      if (motion.surprise > 0) { for (const k of CHANNELS) goal[k] *= 1 - motion.surprise; add(EXPRESSIONS.shocked, motion.surprise); }
      goal.lookX += Math.sin(t * 0.9 + seed * 3) * 0.10 + (motion.look || 0);
    } else if (exertion > 0.25) { // just finished: catch your breath
      add(EXPRESSIONS.pant, 0.75 + 0.45 * Math.sin(t * 7)); add(EXPRESSIONS.grin, 0.25);
    } else if (motion.ready) {
      add(EXPRESSIONS.determined, 0.9); goal.lookY += 0.05;
    } else {
      const quiet = [EXPRESSIONS.calm, EXPRESSIONS.grin, EXPRESSIONS.calm, EXPRESSIONS.smirk, EXPRESSIONS.whistle, EXPRESSIONS.calm, EXPRESSIONS.puffed, EXPRESSIONS.grin][Math.floor(roll01 * 8)];
      add(quiet, 0.8);
      const glance = Math.floor((t + seed * 5) / 1.9), g = Math.sin(glance * 91.7 + seed * 13);
      goal.lookX += Math.abs(g) > 0.45 ? g * 0.30 : 0; goal.lookY += Math.sin(glance * 37.3 + seed) * 0.05;
    }
    if (smile > 0) { goal.smile = Math.max(goal.smile, smile); goal.cheek = Math.max(goal.cheek, smile * 0.7); }
    // Blinks: quick, seeded, sometimes doubled; never while the eyes are arches.
    const period = 3.4 + (seed % 1) * 1.6, b = (((t + seed * 2.3) % period) + period) % period;
    const blink = Math.max(b < 0.16 ? Math.sin(b / 0.16 * Math.PI) : 0, roll01 > 0.6 && b > 0.24 && b < 0.38 ? Math.sin((b - 0.24) / 0.14 * Math.PI) : 0);
    for (const k of CHANNELS) {
      const rate = k === 'lookX' || k === 'lookY' ? 22 : goal[k] > face[k] ? 13 : 8;
      face[k] += (goal[k] - face[k]) * (dt > 0 ? 1 - Math.exp(-rate * dt) : 1);
    }
    MOUTH_MORPHS.forEach((k, i) => { lips.morphTargetInfluences[i] = clamp(face[k], 0, 1.15); });
    const lid = blink * (1 - clamp(face.happy, 0, 1)), arch = clamp(face.happy, 0, 1);
    const eye = { happy: arch, wide: face.wide * (1 - arch) * (1 - lid), squint: face.squint * (1 - arch) * (1 - lid), blinkL: lid, blinkR: lid };
    EYE_MORPHS.forEach((k, i) => { eyes.morphTargetInfluences[i] = clamp(eye[k], 0, 1); });
    SKIN_MORPHS.forEach((k, i) => { skin.morphTargetInfluences[i] = clamp(k === 'jaw' ? face.open * 1.4 + face.pucker * 0.3 : face[k], 0, 1); });
    eyes.rotation.set(-face.lookY, face.lookX * 0.22, 0);
  }

  const legs = [[bones.legL, bones.footL, -1], [bones.legR, bones.footR, 1]];
  const foot = new THREE.Vector3(), hip = new THREE.Vector3(), aim = new THREE.Vector3();
  const LEG_BIND = bind.legL[1] - bind.footL[1];

  function animate(t, speed = 0, motion = {}) {
    let dt = lastT === null ? 0 : t - lastT;
    const jumped = lastT === null || dt < 0 || dt > 0.4;
    if (jumped) { dt = 0; for (const x of [bounce, jowl, tuftX, tuftZ, belly, lean, roll, crouch]) x.reset(); }
    lastT = t;
    const s = Math.max(0, speed), v = s * 7;
    const seed = (motion.phase ?? opts.phase ?? 0) + 0.137;
    const ease = (rate) => (jumped ? 1 : 1 - Math.exp(-rate * dt));
    const cheering = celebrating && s <= 0.02;
    runBlend += ((s > 0.02 ? 1 : 0) - runBlend) * ease(9);
    cheerBlend += ((cheering ? 1 : 0) - cheerBlend) * ease(6);
    exertion += ((s > 0.25 ? 1 : 0) - exertion) * (s > 0.25 ? ease(0.6) : ease(0.16));
    const run = sstep(s, 0.05, 0.75);

    // --- gait clock: driven by ground covered, so feet never skate when pacing changes
    const stride = lerp(0.78, 1.78, run);
    const travelled = motion.distance !== undefined && lastDistance !== null && !jumped ? motion.distance - lastDistance : v * dt;
    if (motion.distance !== undefined) lastDistance = motion.distance;
    if (jumped) gait = (motion.distance ?? t * 1.8) / stride + seed;
    else gait += clamp(travelled, 0, 1.2) / stride;
    const f = gait * TAU;
    const duty = lerp(0.62, 0.34, run), reach = Math.min(0.62, stride * duty / (2 * MOBU_SCALE));

    const air = -Math.cos(2 * (f - duty * Math.PI)); // −1 mid-stance … +1 mid-flight
    const step = Math.sin(f);

    // --- shared secondary clocks
    const breathRate = lerp(1.9, 7.5, exertion * (1 - runBlend));
    const breath = Math.sin(t * breathRate + seed * 4) * lerp(0.35, 1, exertion);
    const sway = Math.sin(t * 1.15 + seed * 5);
    crouch.step(motion.ready && !cheering ? 1 : 0, dt);

    // --- celebration: a loop of hop–twist–shimmy with real anticipation
    const beat = (t * 1.75 + seed) % 1, bar = Math.floor(t * 1.75 + seed) % 8;
    const hop = beat < 0.28 ? 0 : Math.sin((beat - 0.28) / 0.72 * Math.PI);
    const squat = beat < 0.28 ? Math.sin(beat / 0.28 * Math.PI) : 0;
    const big = bar === 3 || bar === 7;
    const hopHeight = hop * (big ? 0.62 : 0.34) * cheerBlend;

    // --- hips and spine
    const bob = runBlend * (air * lerp(0.03, 0.075, run) + 0.02 + 0.035 * run);
    const idle = 1 - Math.max(runBlend, cheerBlend);
    const hipTarget = bob - 0.10 * squat * cheerBlend - 0.13 * crouch.x * idle;
    const hipY = hipTarget;
    const accel = dt > 0 ? clamp((hipY + hopHeight / MOBU_SCALE - prevHipY) / dt, -4, 4) : 0;
    prevHipY = hipY + hopHeight / MOBU_SCALE;

    const B = bones;
    const hipX = (0.05 * sway * idle) + 0.045 * step * runBlend + 0.09 * Math.sin(t * 5.5) * cheerBlend;
    B.hips.position.set(hipX, rest.hips.y + hipY, 0.03 * runBlend);
    lean.step(runBlend * (0.07 + 0.15 * run) + clamp((motion.acceleration || 0) * 0.02, -0.12, 0.14) * runBlend + 0.17 * crouch.x * idle, dt);
    roll.step(-(motion.turn || 0) * 1.25, dt);
    B.hips.rotation.set(lean.x * 0.45 - 0.06 * cheerBlend, 0.15 * step * runBlend * lerp(0.6, 1, run) + 0.16 * Math.sin(t * 5.5) * cheerBlend,
      roll.x * 0.5 + 0.045 * step * runBlend - 0.035 * sway * idle + 0.09 * Math.sin(t * 5.5) * cheerBlend);
    // Squash and stretch conserve volume.
    bounce.step(runBlend * air * lerp(0.02, 0.055, run) - 0.10 * squat * cheerBlend + 0.05 * hop * cheerBlend - 0.05 * crouch.x * idle, dt);
    const stretch = 1 + (jumped ? 0 : bounce.x), girth = 1 / Math.sqrt(stretch);
    B.hips.scale.set(girth, stretch, girth);
    belly.step(-accel * 0.012, dt);
    const inhale = 1 + 0.014 * breath * (1 - runBlend * 0.6) + clamp(belly.x, -0.05, 0.05);
    B.chest.position.copy(rest.chest);
    B.chest.scale.set(inhale, 1, 1 + (inhale - 1) * 1.6);
    B.chest.rotation.set(lean.x * 0.55 - 0.02 * breath * idle, -0.27 * step * runBlend * lerp(0.6, 1, run) - 0.10 * Math.sin(t * 5.5) * cheerBlend,
      roll.x * 0.5 - 0.05 * step * runBlend + 0.03 * sway * idle);

    // --- head: stays level and looks where he is going; overlaps the body by a beat
    const lookYaw = face.lookX * 0.75;
    B.head.position.copy(rest.head); B.head.position.y += 0.012 * breath * idle;
    B.head.scale.set(1 / inhale, 1, 1 / (1 + (inhale - 1) * 1.6));
    B.head.rotation.set(-lean.x * 0.72 - face.lookY * 0.8 + 0.045 * Math.sin(2 * f + 0.9) * runBlend - 0.10 * hop * cheerBlend + 0.07 * squat * cheerBlend + 0.03 * Math.sin(t * 0.9 + seed) * idle,
      lookYaw + 0.10 * step * runBlend + 0.05 * Math.sin(t * 0.55 + seed * 2) * idle,
      -roll.x * 0.55 + 0.045 * Math.sin(f + 0.5) * runBlend + 0.05 * Math.sin(t * 0.8 + seed * 3) * idle + 0.11 * Math.sin(t * 5.5 + 0.5) * cheerBlend);
    jowl.step(-accel * 0.020, dt);
    const wobble = clamp(jowl.x, -0.09, 0.09);
    lipsPivot.position.set(0, wobble, 0);
    lipsPivot.rotation.set(-wobble * 0.9, 0.03 * step * runBlend, 0.03 * Math.sin(f - 0.7) * runBlend);
    lipsPivot.scale.set(1 - wobble * 0.35, 1 + wobble * 0.5, 1);
    tuftX.step(-accel * 0.05 - 0.28 * run * runBlend, dt); tuftZ.step(-0.18 * step * runBlend + 0.06 * sway * idle, dt);
    B.tufts.position.copy(rest.tufts);
    B.tufts.rotation.set(clamp(tuftX.x, -0.5, 0.4), 0, clamp(tuftZ.x, -0.35, 0.35));

    // --- arms: a loose pump from the shoulder, elbow trailing
    for (const [i, arm, fore, side] of [[0, B.armL, B.foreL, -1], [1, B.armR, B.foreR, 1]]) {
      const swing = side * step, late = side * Math.sin(f - 0.6);
      const wave = Math.sin(t * 7 + i * 1.9), hang = 0.14;
      const z = ARM_OUT_ROT
        - runBlend * (0.52 + 0.10 * air) - idle * (hang - 0.05 * breath - 0.03 * sway * side) - 0.28 * crouch.x * idle
        + cheerBlend * (0.50 + 0.30 * wave * (bar < 4 || big ? 1 : -side) + 0.12 * hop);
      arm.position.copy(rest[arm.name]);
      // Euler YXZ: raise about Z first, then swing the raised arm fore/aft about Y.
      arm.rotation.set(0.20 * runBlend * late, -side * ((0.10 + 0.78 * lerp(0.55, 1, run) * swing) * runBlend + 0.12 * idle) + 0.30 * crouch.x * idle, side * z);
      fore.rotation.set(0, -side * (0.30 * runBlend + 0.35 * late * runBlend), side * ((0.45 + 0.22 * late) * runBlend + 0.06 * sway * idle + (0.18 + 0.30 * Math.sin(t * 7 + i * 1.9 - 0.8)) * cheerBlend));
    }

    // --- legs: feet are placed first, legs reach for them
    for (const [i, [leg, shoe, side]] of legs.entries()) {
      const cycle = (((gait + i * 0.5) % 1) + 1) % 1;
      let z = 0, y = 0, pitch = 0;
      if (cycle < duty) {
        const k = cycle / duty; z = reach * (1 - 2 * k);
        pitch = -0.22 * (1 - sstep(k, 0, 0.22)) * run + 0.60 * sstep(k, 0.68, 1) * lerp(0.4, 1, run);
      } else {
        const k = (cycle - duty) / (1 - duty), e = k * k * (3 - 2 * k);
        z = reach * (2 * e - 1); y = Math.sin(k * Math.PI) * lerp(0.20, 0.42, run) * (1 - 0.25 * k);
        pitch = lerp(0.60 * lerp(0.4, 1, run), -0.22 * run, e) + 0.35 * Math.sin(k * Math.PI) * (1 - k) * run;
      }
      z *= runBlend; y *= runBlend; pitch *= runBlend;
      if (cheerBlend > 0) { y += 0.13 * hop * cheerBlend * (i ? 1 : 0.6); pitch += 0.35 * hop * cheerBlend; z += -0.12 * hop * cheerBlend * (big ? 1 : 0.4); }
      if (idle > 0.5 && !motion.ready) { // an impatient toe tap now and then
        const tap = (t * 0.21 + seed + i * 0.5) % 1; if (tap < 0.16) pitch -= Math.max(0, Math.sin(tap / 0.16 * Math.PI * 6)) * 0.20 * idle;
      }
      // Rolling over toe or heel lifts the ankle; the sole edge stays on the dirt.
      const clearance = pitch > 0 ? Math.sin(pitch) * 0.42 : Math.sin(-pitch) * 0.36;
      foot.set(side * (LEG_X + 0.05 * crouch.x * idle - 0.06 * run * runBlend), rest.footL.y + y + clearance + 0.004, z + (side < 0 ? 0.10 : -0.06) * crouch.x * idle);
      shoe.position.copy(foot); shoe.rotation.set(pitch, side * 0.06, 0);
      hip.set(side * LEG_X + hipX, bind.legL[1] + hipY * 0.9, 0.02 * runBlend);
      aim.subVectors(foot, hip); const length = aim.length();
      // Stubby legs lean by SHEARING towards the foot. A rotation would swing the
      // broad shorts hem down through the ground on every stride.
      const swell = 1 + 0.35 * (1 - clamp(length / LEG_BIND, 0.5, 1));
      leg.position.copy(hip);
      leg.matrix.set(
        swell, -aim.x / LEG_BIND, 0, hip.x,
        0, -aim.y / LEG_BIND, 0, hip.y,
        0, -aim.z / LEG_BIND, swell, hip.z,
        0, 0, 0, 1);
      leg.matrixWorldNeedsUpdate = true;
    }

    group.position.y = GROUND_Y + hopHeight;
    group.rotation.y = heading + (big ? hop * 0.5 * Math.sin(bar) : 0) * cheerBlend + 0.05 * sway * idle;
    mixFace(t, dt, s, cheering, motion, seed);

    if (carriedLantern) {
      // Hold the bamboo handle gently forward instead of swinging it through
      // the body; counter-rotate at the hand so the lantern hangs upright.
      B.armR.rotation.set(-0.28, 0, cheering ? 1.1 : 1.37);
      B.foreR.rotation.set(0, 0, 0);
      carriedLantern.group.quaternion.copy(B.armR.quaternion).invert();
      carriedLantern.animate(t);
    }
  }

  return {
    group, animate, setSmile, setExpression, setCostume, rig, face,
    setHeading: (h) => { heading = h; }, setCelebrating: (on) => { celebrating = !!on; },
  };
}

/** Free a removed rig's GPU buffers. Materials cached in rig.js are shared
 *  across the whole cast and are skipped (`userData.shared`). Shared
 *  spectator fake-shadow geometry is skipped for the same reason. */
export function disposeRig(rootObj) {
  rootObj.traverse((o) => {
    if (o.isSkinnedMesh) o.skeleton.dispose();
    if (o.isMesh || o.isSprite) {
      // Every THREE.Sprite in the page shares one quad: destroying it with one
      // name tag would pull it out from under all the others.
      if (o.geometry && !o.isSprite && !o.geometry.userData?.shared) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        if (m.map && !m.map.userData?.shared) m.map.dispose();
        if (!m.userData?.shared) m.dispose();
      }
    }
  });
}

// Keep the public character-builder API stable; spectators are a separate cast.
export { createWatcher } from './visitors.js';

// ---------------------------------------------------------------- name sprite
export function makeNameSprite(text, opts = {}) {
  const height = opts.height || 0.35;
  const fontSize = opts.fontSize || 48;
  const bg = opts.background || 'rgba(50, 35, 20, 0.65)';
  const fg = opts.color || '#fffdf5';
  const padding = opts.padding !== undefined ? opts.padding : 18;

  const pad = Math.ceil(fontSize * 0.5);
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const font = `800 ${fontSize}px 'Reddit Sans', 'Trebuchet MS', sans-serif`;
  ctx.font = font;
  const metrics = ctx.measureText(text);
  const textW = Math.ceil(metrics.width);

  c.width = Math.max(64, _pow2ish(textW + pad * 2));
  c.height = Math.max(32, _pow2ish(fontSize + pad * 2));

  const ctx2 = c.getContext('2d');
  ctx2.font = font;
  // rounded rect bg
  const r = c.height * 0.35;
  const w = c.width;
  const h = c.height;
  ctx2.fillStyle = bg;
  ctx2.beginPath();
  ctx2.moveTo(r, 0);
  ctx2.arcTo(w, 0, w, h, r);
  ctx2.arcTo(w, h, 0, h, r);
  ctx2.arcTo(0, h, 0, 0, r);
  ctx2.arcTo(0, 0, w, 0, r);
  ctx2.closePath();
  ctx2.fill();

  ctx2.fillStyle = fg;
  ctx2.textAlign = 'center';
  ctx2.textBaseline = 'middle';
  ctx2.fillText(text, w / 2, h / 2 + fontSize * 0.05);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;

  const spriteMat = tagged(new SpriteNodeMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    fog: false,
  }), tex);
  const sprite = new THREE.Sprite(spriteMat);
  const scale = height / h;
  sprite.scale.set(w * scale, height, 1);
  sprite.center.set(0.5, 0);
  return sprite;
}

function _pow2ish(n) {
  // nearest power of two, but don't shrink below n
  let p = 32;
  while (p < n) p *= 2;
  return p;
}
