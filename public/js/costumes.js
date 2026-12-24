// Mobu wardrobe — mix-and-match costumes built as SHELLS on the rig surface.
// Rules carried over from ref/MOBU.md §8:
//   - a garment is a shell on the body's own surface: at every angle θ and
//     height y its radius is fitAt(y) + gap, so it follows the egg;
//   - nothing may cross LIP_FLOOR across the grin's angular span;
//   - no high edge (collar) may come forward of the mobu's sides.
// A costume spec is plain JSON, one [itemId, paletteIndex] pair per slot:
//   { pants: ['classic', 0], top: ['none', 0], head: ['none', 0], face: ['none', 0] }
import * as THREE from 'three';
import { boxingLeg, boxingPatchPoint } from './mobu-shorts.js';
import {
  sharedMat, lathe, radiusAt, tubeBetween,
  HEAD_Y, HEAD_R, EYE_X, EYE_Y, LEG_X, MOBU_PALETTE,
  LIP_Y, LIP_THETA, LIP_CURL, LIP_LOW_DY, LIP_FUSE,
} from './rig.js';

export const SLOT_KEYS = ['pants', 'top', 'head', 'face'];

// Slot 0 is the signature shorts orange from the reference product shot.
export const CLOTH_COLORS = [
  0xffb008, 0xe4574c, 0xf472b6, 0xb98cf7, 0x8ab6f9, 0x5fc9c2,
  0x9bd45f, 0xf9d976, 0xf7a81c, 0xfff4e0, 0x8a5a33, 0x495867,
];

export const DEFAULT_COSTUME = {
  pants: ['classic', 0],
  top: ['none', 0],
  head: ['none', 0],
  face: ['none', 0],
};

// The body being dressed. A rig may bring its own measurements (`rig.fit`, see
// FIT in mobu-model.js); without them garments follow the canonical egg.
const EGG = { radius: radiusAt, headY: HEAD_Y, headR: HEAD_R, eyeX: EYE_X, eyeY: EYE_Y, legZ: 1, sleeve: null, shorts: null };
let fit = EGG, coarse = false, tucked = false; // coarse: winter woollies for a big field. // tucked: a closed top hides the drawstring
const fitAt = (y, th = 0) => fit.radius(y, th);
const onBody = (y, th, off = 0) => { const r = fitAt(y, th) + off; return new THREE.Vector3(r * Math.sin(th), y, r * Math.cos(th)); };

function shade(hex, f) {
  return new THREE.Color(hex).multiplyScalar(f).getHex();
}

// ---------------------------------------------------------------- shells
/**
 * A garment shell wrapped over the egg: rows from yTop down to yBot, columns
 * from a0 to a1 (θ, 0 = front +Z). top(θ) lowers the top edge locally
 * (necklines), hem(θ) raises the bottom edge (crotch notch), flare widens the
 * radius toward the hem, minR keeps a wide hem clear of the legs. Vertices
 * outside the edges clamp onto them.
 */
function shell({
  yTop, yBot, top = null, hem = null, a0 = 0, a1 = Math.PI * 2,
  gap = 0.05, rows = 9, cols = 26, minR = 0, flare = 0, material = null,
}) {
  const hemAt = hem || (() => yBot);
  const topAt = top || (() => yTop);
  // minR may be a number or a function of the row (0 = top, 1 = hem); the
  // tapered form keeps the shorts hugging the egg instead of reading as a box
  // while still clearing the legs at the hem.
  const minRAt = typeof minR === 'function' ? minR : () => minR;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= rows; i++) {
    const v = i / rows; // 0 at the top, 1 at the hem
    const y = yTop + (yBot - yTop) * v;
    for (let j = 0; j <= cols; j++) {
      const th = a0 + (a1 - a0) * (j / cols);
      const yc = Math.max(Math.min(y, topAt(th)), hemAt(th));
      const r = Math.max(minRAt(v), fitAt(yc, th) + (typeof gap === 'function' ? gap(yc, th) : gap) + flare * v);
      pos.push(r * Math.sin(th), yc, r * Math.cos(th));
    }
  }
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j, b = a + 1, c = a + cols + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  return mesh;
}

function drawstring(y) {
  const g = new THREE.Group();
  const ink = sharedMat(MOBU_PALETTE.ink, { roughness: 0.6 });
  if (fit.shorts) { // a soft bow: two drooping loops, two tails and a knot
    const z = fitAt(1.2) + 0.075;
    const cord = (points, w) => g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 14, w, 7), ink));
    for (const s of [-1, 1]) {
      cord([[0, 1.215, z], [s * 0.08, 1.235, z + 0.03], [s * 0.17, 1.185, z + 0.025], [s * 0.2, 1.115, z - 0.005], [s * 0.13, 1.135, z + 0.015], [0, 1.205, z + 0.01]], 0.027);
      cord([[0, 1.21, z], [s * 0.04, 1.14, z + 0.03], [s * 0.065, 1.05, z - 0.01]], 0.028);
    }
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), ink);
    knot.position.set(0, 1.212, z + 0.02); g.add(knot);
    return g;
  }
  const r = fitAt(y) + 0.105;
  for (const sx of [-1, 1]) {
    const string_ = tubeBetween(
      new THREE.Vector3(sx * 0.05, y + 0.02, r),
      new THREE.Vector3(sx * 0.17, y - 0.13, r + 0.03),
      0.026, ink);
    g.add(string_);
  }
  g.add(tubeBetween(new THREE.Vector3(0, y, r + 0.01), new THREE.Vector3(0.035, y - 0.19, r + 0.025), 0.025, ink));
  return g;
}

/** A rounded white blob decal with a tick inside, stuck to the shell.
 *  Built in a local frame where +Z faces outward, then glued to the surface. */
function blobDecal(theta, y, tickColor, legSide = 0, size = 1) {
  const g = new THREE.Group();
  const blob = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 10).rotateX(Math.PI / 2), sharedMat(0xfffdf2, { roughness: 0.8 }));
  blob.scale.set(0.185, 0.205, 0.025);
  blob.castShadow = true;
  g.add(blob);
  // Two rounded strokes, not a torus/C: the photo has unmistakable check marks.
  const points = [new THREE.Vector3(-0.095, -0.005, 0.029), new THREE.Vector3(-0.025, -0.073, 0.032), new THREE.Vector3(0.095, 0.093, 0.029)];
  const mat = sharedMat(tickColor, { roughness: 0.8 });
  for (let i = 1; i < points.length; i++) g.add(tubeBetween(points[i - 1], points[i], 0.025, mat, 10));
  const capGeo = new THREE.SphereGeometry(0.025, 8, 6);
  for (const point of points) {
    const cap = new THREE.Mesh(capGeo, mat);
    cap.position.copy(point);
    g.add(cap);
  }
  // Project every patch/tick vertex onto the SAME tapered shorts shell. A
  // rigid flat decal at fitAt(centreY) sinks into the minimum-radius hem.
  for (const mesh of g.children) {
    mesh.updateMatrix();
    const geometry = mesh.geometry.clone();
    geometry.applyMatrix4(mesh.matrix).scale(size, size, 1);
    const pos = geometry.attributes.position;
    const point = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      if (legSide && !fit.shorts) {
        boxingPatchPoint(legSide, theta, y, pos.getX(i), pos.getY(i), pos.getZ(i), point);
        pos.setXYZ(i, point.x, point.y, point.z);
        continue;
      }
      const yy = y + pos.getY(i);
      if (fit !== EGG) { // stuck to the measured cloth, or to the top worn over it
        const angle = theta + pos.getX(i) / fitAt(y, theta), r = fitAt(Math.max(yy, 0.64), angle) + (y > 1.3 ? 0.105 + pos.getZ(i) : 0.012 + pos.getZ(i) * 0.5);
        const cut = yy < 0.625 ? 0.09 : 0; // whatever hangs below the hem folds in behind the cloth
        pos.setXYZ(i, (r - cut) * Math.sin(angle), Math.max(yy, 0.62), (r - cut) * Math.cos(angle));
        continue;
      }
      const v = THREE.MathUtils.clamp((1.25 - yy) / (1.25 - 0.36), 0, 1);
      const shellR = y > 1.3 ? fitAt(yy) + 0.105 : Math.max(0.97 - 0.04 * v, fitAt(yy) + 0.05);
      const angle = theta + pos.getX(i) / shellR;
      const r = shellR + 0.009 + pos.getZ(i);
      pos.setXYZ(i, r * Math.sin(angle), yy, r * Math.cos(angle));
    }
    geometry.computeVertexNormals();
    mesh.geometry.dispose();
    mesh.geometry = geometry;
    mesh.position.set(0, 0, 0);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.set(1, 1, 1);
  }
  return g;
}

// Bake rigid same-material decorations together: ten tick patches should not
// cost sixty draw calls per racer. These meshes all move with the same garment.
function mergeGarment(group) {
  group.updateMatrixWorld(true);
  const batches = new Map(), disposable = new Set();
  group.traverse((mesh) => {
    if (!mesh.isMesh || mesh.userData.trouserLeg) return;
    let batch = batches.get(mesh.material);
    if (!batch) { batch = { positions: [], normals: [], indices: [] }; batches.set(mesh.material, batch); }
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const offset = batch.positions.length / 3;
    batch.positions.push(...geometry.attributes.position.array);
    batch.normals.push(...geometry.attributes.normal.array);
    const index = geometry.index;
    for (let i = 0; i < (index?.count ?? geometry.attributes.position.count); i++) {
      batch.indices.push(offset + (index ? index.getX(i) : i));
    }
    geometry.dispose();
    disposable.add(mesh.geometry);
  });
  for (const geometry of disposable) geometry.dispose();
  const legs = group.children.filter(mesh => mesh.userData.trouserLeg);
  group.clear();
  if (legs.length) group.add(...legs);
  for (const [material, batch] of batches) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(batch.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(batch.normals, 3));
    geometry.setIndex(batch.indices);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    group.add(mesh);
  }
  return group;
}

// ---------------------------------------------------------------- pants
/** A rolled waistband that follows the measured waist and hides the seam. */
function elastic(color) {
  const roll = [[1.155, -0.02], [1.165, 0.035], [1.19, 0.06], [1.23, 0.066], [1.27, 0.058], [1.297, 0.03], [1.305, -0.02]];
  const pos = [], idx = [], N = 48;
  for (const [y, gap] of roll) for (let j = 0; j <= N; j++) {
    const th = j / N * Math.PI * 2, r = (fitAt(1.2, th - 0.12) + fitAt(1.2, th) * 2 + fitAt(1.2, th + 0.12)) / 4 + gap;
    pos.push(r * Math.sin(th), y, r * Math.cos(th));
  }
  for (let i = 0; i < roll.length - 1; i++) for (let j = 0; j < N; j++) { const a = i * (N + 1) + j, c = a + N + 1; idx.push(a, a + 1, c, a + 1, c + 1, c); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  return new THREE.Mesh(geo, sharedMat(color));
}

/** The shorts he was modelled in, lifted off the product model. */
function modelShorts(rig, color, ticks) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(fit.shorts(rig.lod).clone(), sharedMat(color)));
  // The product's scattered ticks, mirrored so that he reads as symmetric.
  if (ticks) for (const [angle, y] of [[0.47, 0.88], [0.93, 0.95], [1.34, 0.82], [1.77, 0.95], [2.20, 0.82], [2.68, 0.91]]) {
    for (const side of [-1, 1]) g.add(blobDecal(side * angle, y, color, 0, 0.88)); // whole patches, clear of hem and waistband
  }
  if (!tucked) g.add(drawstring(1.2));
  g.add(elastic(color));
  return mergeGarment(g);
}
function classicShorts(rig, color) {
  if (fit.shorts) return modelShorts(rig, color, true);
  const g = new THREE.Group();
  const main = sharedMat(color);
  const cuff = sharedMat(shade(color, 0.86), { side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    g.add(boxingLeg(side, main), boxingLeg(side, cuff, true));
    for (const [angle, y] of [[1.4, 0.72], [0.55, 0.92], [-1.4, 0.72], [-0.55, 0.92], [0, 0.59]]) {
      g.add(blobDecal(angle, y, color, side));
    }
  }
  g.add(boxingWaistband(color));
  g.add(drawstring(1.13));
  return mergeGarment(g);
}

function boxingWaistband(color) {
  const profile = [
    [fitAt(1.12) + 0.057, 1.12], [fitAt(1.14) + 0.078, 1.14],
    [fitAt(1.27) + 0.078, 1.27], [fitAt(1.30) + 0.055, 1.30],
    [fitAt(1.30) + 0.036, 1.30], [fitAt(1.12) + 0.036, 1.12],
    [fitAt(1.12) + 0.057, 1.12],
  ];
  const mesh = new THREE.Mesh(lathe(profile, 48), sharedMat(color));
  mesh.castShadow = true;
  return mesh;
}

function plainShorts(rig, color) {
  if (fit.shorts) return modelShorts(rig, color, false);
  const g = new THREE.Group();
  for (const side of [-1, 1]) {
    g.add(boxingLeg(side, sharedMat(color)));
    g.add(boxingLeg(side, sharedMat(shade(color, 0.86), { side: THREE.DoubleSide }), true));
  }
  g.add(boxingWaistband(color), drawstring(1.13));
  return g;
}

function longPants(rig, color) {
  const g = new THREE.Group();
  g.add(shell({
    yTop: 1.25, yBot: 0.62,
    gap: fit.shorts ? 0.02 : 0.05, minR: (v) => (fit.shorts ? 0 : 0.97 - 0.03 * v), rows: 8, cols: 26, material: sharedMat(color),
  }));
  const cuffMat = sharedMat(shade(color, 0.72));
  for (const sx of [-1, 1]) {
    // leg tubes wrap the LEG (x = ±LEG_X, r 0.38), not the egg — flagged so
    // the shell check measures them against the limb instead
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.47, 0.32, 12), sharedMat(color));
    leg.position.set(sx * LEG_X, 0.46, 0); leg.scale.z = fit.legZ;
    leg.userData.limbWrap = LEG_X * sx;
    leg.castShadow = true;
    g.add(leg);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.455, 0.455, 0.07, 12), cuffMat);
    cuff.position.set(sx * LEG_X, 0.33, 0); cuff.scale.z = fit.legZ;
    cuff.userData.limbWrap = LEG_X * sx;
    cuff.castShadow = true;
    g.add(cuff);
  }
  return g;
}

function skirt(rig, color) {
  const g = new THREE.Group();
  g.add(shell({
    yTop: 1.25, yBot: 0.52, gap: 0.06, flare: 0.3,
    rows: 8, cols: 26, material: sharedMat(color),
  }));
  g.add(shell({
    yTop: 1.25, yBot: 1.15, gap: 0.065,
    rows: 2, cols: 26, material: sharedMat(shade(color, 0.72)),
  }));
  return g;
}

// ---------------------------------------------------------------- tops
const TANK_GAP = 0.095; // tops ride OUTSIDE the pants layer so they never z-fight

/** Top edge that tucks up BEHIND the grin: within the lip's ±66° sweep the
 *  edge rides just under the lower lip tube's centre line, so the lip's front
 *  bulk hides it (the garment's shell radius stays inside the tube's depth).
 *  Past the sweep it eases down behind the corner bulbs to the garment's full
 *  height over the shoulders and back. */
const LIP_SIN = Math.sin(LIP_THETA);
function lipNeckline(fullY) {
  return (th) => {
    const d = Math.abs(Math.atan2(Math.sin(th), Math.cos(th))); // |angle| from the front
    if (d >= 1.8) return fullY; // well behind the corner bulbs
    const u = Math.min(1, d / LIP_THETA);
    const s = (Math.sin(u * LIP_THETA) / LIP_SIN) ** 2;
    const tuck = LIP_Y + LIP_CURL * s - LIP_LOW_DY * (1 - LIP_FUSE * s) - 0.04;
    if (d <= LIP_THETA) return tuck;
    const t = Math.min(1, (d - LIP_THETA) / 0.65);
    const e = t * t * (3 - 2 * t);
    return tuck + (fullY - tuck) * e;
  };
}

function tankTop(rig, color) {
  const g = new THREE.Group();
  const mat = sharedMat(color, { side: THREE.DoubleSide });
  // sleeveless trunk covering, front edge tucked behind the lip
  g.add(shell({
    yTop: 2.2, yBot: 1.0, top: lipNeckline(2.2),
    gap: TANK_GAP, rows: 14, cols: 30, material: mat,
  }));
  return g;
}

/** A short sleeve tube around the arm's upper end. Parented to the ARM
 *  itself so it swings with every arm pose. */
function addSleeve(rig, color, length = 0.3, rTop = 0.385, rBot = 0.42) {
  let from = 0.01;
  if (fit.sleeve) { length += fit.sleeve.length - 0.3; ({ from, top: rTop, bottom: rBot } = fit.sleeve); }
  const sleeve = new THREE.Mesh(
    new THREE.CylinderGeometry(rTop, rBot, length, 10),
    sharedMat(color, { side: THREE.DoubleSide }));
  sleeve.position.y = -(from + length / 2); // arm-local: over the shoulder cap
  sleeve.castShadow = true;
  sleeve.userData.garment = 'top';
  for (const arm of [rig.parts.armL, rig.parts.armR]) arm.add(sleeve.clone());
}

function tee(rig, color) {
  const g = new THREE.Group();
  const mat = sharedMat(color, { side: THREE.DoubleSide });
  g.add(shell({
    yTop: 2.16, yBot: 0.98, top: lipNeckline(2.16),
    gap: TANK_GAP, rows: 14, cols: 30, material: mat,
  }));
  addSleeve(rig, color); // parented to the arms, not to this group
  return g;
}

const INK = MOBU_PALETTE.ink;

function shirt(rig, color) {
  const g = new THREE.Group();
  const mat = sharedMat(color, { side: THREE.DoubleSide });
  g.add(shell({
    yTop: 2.2, yBot: 0.94, top: lipNeckline(2.2),
    gap: TANK_GAP, rows: 14, cols: 30, material: mat,
  }));
  // collar band behind the shoulders only (never forward of the sides)
  g.add(shell({
    yTop: 2.36, yBot: 2.2, a0: Math.PI - 1.15, a1: Math.PI + 1.15,
    gap: 0.12, rows: 2, cols: 10,
    material: sharedMat(shade(color, 0.72), { side: THREE.DoubleSide }),
  }));
  addSleeve(rig, color);
  // three buttons down the chest, clear of the grin's overhang
  const ink = sharedMat(INK, { roughness: 0.6 });
  for (const y of [1.5, 1.28, 1.06]) {
    const btn = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), ink);
    btn.position.copy(onBody(y, 0, 0.16));
    btn.castShadow = true;
    g.add(btn);
  }
  return g;
}

function coat(rig, color) {
  const g = new THREE.Group();
  const mat = sharedMat(color, { side: THREE.DoubleSide });
  // open at the front: the shell skips a ±0.55 rad chest wedge so the pants
  // show through, then flares down past the shorts like a long coat. The
  // panel edges rise to the lip height like tall lapels.
  g.add(shell({
    yTop: 2.14, yBot: 0.5, top: lipNeckline(2.14),
    a0: 0.55, a1: Math.PI * 2 - 0.55,
    gap: 0.13, rows: 12, cols: 30, flare: 0.18, material: mat,
  }));
  addSleeve(rig, color, 0.44, 0.385, 0.4); // long sleeves
  return g;
}

// Details are curved patches, cut from the same egg profile as the garment.
function clothPatch(g, color, yTop, yBot, a0 = 0, a1 = Math.PI * 2, gap = 0.125) {
  const narrow = coarse && a1 - a0 < 1; // a strip needs no more than this
  g.add(shell({ yTop, yBot, a0, a1, gap, rows: narrow ? 1 : 3, cols: narrow ? 4 : 32,
    material: sharedMat(color, { side: THREE.DoubleSide }) }));
}
function stripedTop(rig, color) {
  const g = tee(rig, color);
  for (const y of [1.12, 1.40, 1.68]) clothPatch(g, 0xfff4e0, y + 0.10, y);
  return g;
}
function overalls(rig, color) {
  const g = tankTop(rig, 0xfff4e0);
  clothPatch(g, color, 1.58, 1.0);
  for (const th of [-0.38, 0.38, Math.PI - 0.38, Math.PI + 0.38]) {
    clothPatch(g, color, 1.98, 1.48, th - 0.075, th + 0.075, 0.13);
  }
  clothPatch(g, shade(color, 0.77), 1.46, 1.20, -0.23, 0.23, 0.15);
  for (const th of [-0.38, 0.38]) {
    const button = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 6), sharedMat(0xf9d976));
    button.position.copy(onBody(1.58, th, 0.18)); g.add(button);
  }
  return g;
}
function varsity(rig, color) {
  const g = tee(rig, color);
  // Cream sleeves contrast with the jacket, not a second coincident sleeve.
  for (const arm of [rig.parts.armL, rig.parts.armR]) {
    for (const child of arm.children) if (child.userData.garment === 'top') child.material = sharedMat(0xfff4e0, { side: THREE.DoubleSide });
  }
  clothPatch(g, 0xfff4e0, 1.12, 1.01);
  clothPatch(g, 0xfff4e0, 1.86, 1.12, -0.045, 0.045);
  g.add(blobDecal(0.48, 1.52, color));
  return g;
}
function raceJersey(rig, color) {
  const g = tankTop(rig, color);
  for (const th of [-1.4, 1.4]) clothPatch(g, 0xfff4e0, 2.05, 1.0, th - 0.12, th + 0.12);
  clothPatch(g, 0xfff4e0, 1.64, 1.22, -0.28, 0.28, 0.135);
  clothPatch(g, INK, 1.56, 1.29, -0.045, 0.045, 0.15); // racing number 1
  return g;
}
function chefJacket(rig, color) {
  const g = shirt(rig, 0xfff4e0);
  clothPatch(g, color, 1.13, 0.98);
  for (const th of [-0.24, 0.24]) for (const y of [1.35, 1.62]) {
    const button = new THREE.Mesh(new THREE.SphereGeometry(0.046, 8, 6), sharedMat(INK));
    button.position.copy(onBody(y, th, 0.16)); g.add(button);
  }
  return g;
}

// ---------------------------------------------------------------- head
// Hats perch on the CROWN, clear of the eyes: the eye dots top out at
// EYE_Y + 0.1, so every rim/band sits at ~3.1 and hugs the narrower skull
// above them.
const clearY = () => fit.eyeY + 0.12;
/** Skull radius at height y, for rings and bands. */
const skullAt = (y) => Math.sqrt(Math.max(0, fit.headR ** 2 - (y - fit.headY) ** 2));

/** Skullcap dome whose rim sits at rimY (just above the eyes). */
function domeAbove(rimY, radius, color) {
  const dome_ = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 16, 8, 0, Math.PI * 2, 0, Math.acos((rimY - fit.headY) / radius)),
    sharedMat(color));
  dome_.position.y = fit.headY;
  dome_.castShadow = true;
  return dome_;
}

function cap(rig, color) {
  const g = new THREE.Group();
  g.add(domeAbove(clearY(), fit.headR + 0.06, color));
  // a long visor hovering over the eye tops, reaching well past the dome
  const brim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.68, 0.055, 12, 1, false, -0.95, 1.9),
    sharedMat(shade(color, 0.85)));
  brim.position.set(0, clearY() + 0.01, 0.45);
  brim.rotation.x = -0.1;
  brim.castShadow = true;
  g.add(brim);
  const button = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), sharedMat(shade(color, 0.85)));
  button.position.set(0, fit.headY + fit.headR + 0.06, 0);
  g.add(button);
  return g;
}

function beanie(rig, color) {
  const g = new THREE.Group();
  const R = fit.headR + 0.08;
  const rimY = clearY() + 0.02;
  g.add(domeAbove(rimY, R, color));
  // rolled band hugging the dome's rim radius at that height
  const rimR = R * Math.sin(Math.acos((rimY - fit.headY) / R));
  const band = new THREE.Mesh(
    new THREE.TorusGeometry(rimR, 0.075, 8, 20),
    sharedMat(shade(color, 0.72)));
  band.rotation.x = Math.PI / 2;
  band.position.y = rimY;
  band.castShadow = true;
  g.add(band);
  const pom = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), sharedMat(0xfffdf2, { roughness: 0.8 }));
  pom.position.set(0, fit.headY + R + 0.1, -0.05);
  pom.castShadow = true;
  g.add(pom);
  return g;
}

function bow(rig, color) {
  const g = new THREE.Group();
  const mat = sharedMat(color);
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), mat);
  knot.position.set(0, 3.22, -0.5);
  knot.castShadow = true;
  g.add(knot);
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), mat);
    wing.scale.set(0.24, 0.14, 0.1);
    wing.position.set(sx * 0.23, 3.25, -0.52);
    wing.rotation.y = sx * -0.5;
    wing.castShadow = true;
    g.add(wing);
  }
  return g;
}

function headband(rig, color) {
  const g = new THREE.Group();
  // a slim ring hugging the skull just above the eye dots
  const band = new THREE.Mesh(new THREE.TorusGeometry(fit === EGG ? 0.68 : skullAt(clearY() + 0.09) + 0.02, 0.05, 8, 32), sharedMat(color));
  band.rotation.x = Math.PI / 2;
  band.rotation.z = 0.1;
  band.position.y = clearY() + 0.09;
  band.castShadow = true;
  g.add(band);
  return g;
}

function brimmedHat(rig, color) {
  const g = new THREE.Group();
  g.add(domeAbove(clearY() + 0.05, fit.headR + 0.07, color));
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 1.02, 0.065, 24), sharedMat(color));
  brim.position.y = clearY() + 0.05; g.add(brim);
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.05, 8, 24), sharedMat(shade(color, 0.65)));
  band.rotation.x = Math.PI / 2; band.position.y = clearY() + 0.12; g.add(band);
  return g;
}
function chefHat(rig, color) {
  const g = new THREE.Group();
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.67, 0.76, 0.30, 24), sharedMat(0xfff4e0));
  band.position.y = 3.28; g.add(band);
  for (const x of [-0.36, 0, 0.36]) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(0.37, 16, 10), sharedMat(0xfff4e0));
    puff.position.set(x, 3.55 + (x === 0 ? 0.09 : 0), 0); puff.scale.z = 1.5; g.add(puff);
  }
  return g;
}
function crown(rig, color) {
  const g = new THREE.Group();
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.76, 0.20, 24, 1, true), sharedMat(0xf9d976, { side: THREE.DoubleSide }));
  band.position.y = 3.22; g.add(band);
  for (let i = 0; i < 7; i++) {
    const th = i * Math.PI * 2 / 7;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.34, 4), sharedMat(0xf9d976));
    tip.position.set(Math.sin(th) * 0.65, 3.49, Math.cos(th) * 0.65); g.add(tip);
    const gem = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), sharedMat(color));
    gem.position.set(Math.sin(th) * 0.76, 3.24, Math.cos(th) * 0.76); g.add(gem);
  }
  return g;
}
function mushroomHat(rig, color) {
  const g = new THREE.Group();
  const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), sharedMat(color, { side: THREE.DoubleSide }));
  cap.scale.set(1.07, 0.57, 1.07); cap.position.y = 3.16; g.add(cap);
  for (let i = 0; i < 7; i++) {
    const th = i * 2.4, r = i === 0 ? 0 : 0.68;
    const patch = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), sharedMat(0xfff4e0));
    patch.position.set(Math.sin(th) * r, 3.16 + 0.57 * Math.sqrt(1 - (r / 1.07) ** 2), Math.cos(th) * r);
    patch.scale.y = 0.3; g.add(patch);
  }
  return g;
}

// ---------------------------------------------------------------- face
/** Point on the head SPHERE (not the egg) at height y, angle θ, pushed out by off. */
function headPoint(y, theta, off = 0) {
  const dy = y - fit.headY;
  const r = Math.sqrt(Math.max(0, fit.headR * fit.headR - dy * dy)) + off;
  return new THREE.Vector3(r * Math.sin(theta), y, r * Math.cos(theta));
}

function glasses(rig, color) {
  const g = new THREE.Group();
  const ink = sharedMat(MOBU_PALETTE.ink, { roughness: 0.6 });
  for (const sx of [-1, 1]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.032, 6, 14), ink);
    ring.position.set(sx * fit.eyeX, fit.eyeY, 0.76);
    ring.castShadow = true;
    g.add(ring);
    const temple = tubeBetween(
      new THREE.Vector3(sx * (fit.eyeX + 0.15), fit.eyeY, 0.72),
      new THREE.Vector3(sx * 0.68, fit.eyeY - 0.02, 0.36),
      0.025, ink);
    g.add(temple);
  }
  g.add(tubeBetween(
    new THREE.Vector3(-fit.eyeX + 0.13, fit.eyeY + 0.03, 0.78),
    new THREE.Vector3(fit.eyeX - 0.13, fit.eyeY + 0.03, 0.78),
    0.025, ink));
  return g;
}

function freckles(rig, color) {
  const g = new THREE.Group();
  const ink = sharedMat(MOBU_PALETTE.ink, { roughness: 0.6 });
  const spots = [[0.4, fit.eyeY + 0.02], [0.55, fit.eyeY - 0.02], [0.33, fit.eyeY - 0.05]];
  for (const sx of [-1, 1]) {
    for (const [th, y] of spots) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.026, 6, 5), ink);
      dot.position.copy(headPoint(y, sx * th, 0.005));
      g.add(dot);
    }
  }
  return g;
}

function blush(rig, color) {
  const g = new THREE.Group();
  const mat = sharedMat(0xf2909f, { roughness: 0.8 });
  for (const sx of [-1, 1]) {
    const patch = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), mat);
    patch.scale.set(0.11, 0.07, 0.045);
    const p = headPoint(fit.eyeY - 0.02, sx * 0.58, 0.01);
    patch.position.copy(p);
    patch.lookAt(p.clone().multiplyScalar(2));
    g.add(patch);
  }
  return g;
}

// ---------------------------------------------------------------- winter
const FUR = 0xfff6e8, fluffy = (color = FUR) => sharedMat(color, { roughness: 0.94 });
/** Layers cut from his own skin (mobu-model.js) hang on a pivot of their own. */
function layer(rig, slot, name, color, finish = 0.86) {
  if (!fit.layer || !rig.attach.back) return;
  const mesh = new THREE.Mesh(fit.layer(rig.lod, name).clone(), sharedMat(color));
  mesh.userData.garment = slot; mesh.userData.finish = finish; mesh.castShadow = true;
  (slot === 'pants' ? rig.attach.waist : rig.attach.back).add(mesh);
}
const boots = (rig, color) => { layer(rig, 'pants', 'boots', color, 0.6); layer(rig, 'pants', 'soles', 0x3a3431, 0.75); layer(rig, 'pants', 'ankleFur', FUR, 0.94); };
const mittens = (rig, color) => { layer(rig, 'top', 'mittens', color); layer(rig, 'top', 'thumbs', color); layer(rig, 'top', 'wristFur', FUR, 0.94); };
function snowPants(rig, color) { const g = longPants(rig, color); boots(rig, shade(color, 0.5)); return g; }
function bootShorts(rig, color) { const g = classicShorts(rig, color); boots(rig, 0x8a5a33); return g; }

/** A chunky scarf that dips under the grin, one end hanging in front. */
function scarf(g, color, stripe = FUR) {
  const neck = lipNeckline(2.2), N = coarse ? 28 : 64, M = coarse ? 6 : 10, pos = [], idx = [];
  const wrap = (a, turn, fat) => {
    for (let i = 0; i <= N; i++) for (let j = 0; j <= M; j++) {
      const th = i / N * Math.PI * 2, u = j / M * Math.PI * 2, y0 = Math.min(neck(th) - 0.14, 2.02) + a + turn * Math.sin(th + 0.6), fold = 1 + 0.10 * Math.sin(u * 3 + th * 2);
      const y = y0 + Math.cos(u) * 0.115 * fat * fold, r = fitAt(y0, th) + 0.150 + Math.sin(u) * 0.085 * fat * fold; pos.push(r * Math.sin(th), y, r * Math.cos(th));
    }
  };
  wrap(0, 0.02, 1); wrap(-0.10, -0.045, 0.85);
  for (const s of [0, (N + 1) * (M + 1)]) for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const a = s + i * (M + 1) + j, c = a + M + 1; idx.push(a, a + 1, c, a + 1, c + 1, c); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, sharedMat(color)));
  for (let k = 0; k < 6; k++) clothPatch(g, k % 2 ? stripe : color, 1.86 - k * 0.092, 1.765 - k * 0.092, 0.27, 0.56, 0.225 - k * 0.004);
  if (!coarse) for (let k = 0; k < 5; k++) clothPatch(g, color, 1.31, 1.23, 0.285 + k * 0.057, 0.315 + k * 0.057, 0.20);
}
const trunk = (g, color, yBot, gap, finish, extra = {}) => { const m = shell({ yTop: 2.16, yBot, top: lipNeckline(2.16), gap, rows: 14, cols: coarse ? 26 : 40, material: sharedMat(color, { side: THREE.DoubleSide }), ...extra }); if (finish) m.userData.finish = finish; g.add(m); return m; };

function puffer(rig, color) {
  const g = new THREE.Group(), other = color === 0xe4574c ? 0x495867 : 0xe4574c;
  trunk(g, color, 0.96, (y) => 0.085 + 0.07 * Math.abs(Math.sin((y - 0.96) / 0.2 * Math.PI)) ** 0.6, 0.42, { rows: coarse ? 20 : 42 });
  const zip = shell({ yTop: 1.8, yBot: 0.97, a0: -0.028, a1: 0.028, gap: 0.165, rows: 8, cols: 2, material: sharedMat(shade(color, 0.5), { side: THREE.DoubleSide }) }); g.add(zip);
  layer(rig, 'top', 'puffs', color, 0.42); mittens(rig, other); scarf(g, other);
  return g;
}
function jumper(rig, color) {
  const g = new THREE.Group(); trunk(g, color, 0.96, TANK_GAP);
  clothPatch(g, FUR, 1.64, 1.60, 0, Math.PI * 2, 0.112); clothPatch(g, FUR, 1.30, 1.26, 0, Math.PI * 2, 0.112); clothPatch(g, shade(color, 0.72), 1.04, 0.95, 0, Math.PI * 2, 0.115);
  const flake = sharedMat(FUR), n = rig.lod ? 9 : 14;
  for (let i = 0; i < n; i++) { // a row of knitted snowflakes
    const th = i / n * Math.PI * 2;
    for (let k = 0; k < 3; k++) {
      const a = k * Math.PI / 3, bar = new THREE.BoxGeometry(0.038, 0.22, 0.02), q = bar.attributes.position;
      for (let v = 0; v < q.count; v++) { const x = q.getX(v) * Math.cos(a) - q.getY(v) * Math.sin(a), y = 1.45 + q.getX(v) * Math.sin(a) + q.getY(v) * Math.cos(a), r = fitAt(y, th) + 0.112 + q.getZ(v), t = th + x / fitAt(1.45, th); q.setXYZ(v, r * Math.sin(t), y, r * Math.cos(t)); }
      bar.computeVertexNormals(); g.add(new THREE.Mesh(bar, flake));
    }
  }
  layer(rig, 'top', 'sleeves', color); mittens(rig, FUR); scarf(g, FUR, color);
  return g;
}
function duffel(rig, color) {
  const g = new THREE.Group(), trim = shade(color, 0.7);
  trunk(g, color, 0.74, 0.13, null, { flare: 0.08 });
  clothPatch(g, trim, 1.86, 0.75, -0.045, 0.045, 0.20); clothPatch(g, FUR, 0.86, 0.74, 0, Math.PI * 2, 0.225);
  for (const y of [1.12, 1.36, 1.60]) { // horn toggles on rope
    const peg = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.13, 4, 8), sharedMat(0x8a5a33)); peg.position.copy(onBody(y, 0, 0.225)); peg.rotation.z = Math.PI / 2; g.add(peg);
    for (const s of [-1, 1]) clothPatch(g, FUR, y + 0.018, y - 0.018, Math.min(s * 0.07, s * 0.27), Math.max(s * 0.07, s * 0.27), 0.212);
  }
  layer(rig, 'top', 'sleeves', color); mittens(rig, trim); scarf(g, color === 0xe4574c ? 0x9bd45f : 0xe4574c);
  return g;
}

/** A fluffy ball. */
function pompom(g, x, y, z, r, color = FUR) {
  const geo = new THREE.SphereGeometry(r, coarse ? 9 : 14, coarse ? 7 : 11), q = geo.attributes.position;
  for (let i = 0; i < q.count; i++) { const [a, b, c] = [q.getX(i) / r, q.getY(i) / r, q.getZ(i) / r], f = 1 + 0.09 * Math.sin(a * 11 + b * 4) * Math.sin(b * 13 + c * 5) + 0.05 * Math.sin(c * 19 + a * 7); q.setXYZ(i, a * r * f, b * r * f, c * r * f); }
  geo.computeVertexNormals(); const m = new THREE.Mesh(geo, fluffy(color)); m.position.set(x, y, z); g.add(m);
}
function hatBand(g, color, y, r, fat, mat = null) {
  const geo = new THREE.TorusGeometry(r, fat, coarse ? 5 : 9, coarse ? 20 : 40), q = geo.attributes.position; // ribbed, or furred
  for (let i = 0; i < q.count; i++) { const [a, b, c] = [q.getX(i), q.getY(i), q.getZ(i)], f = 1 + (mat ? 0.022 * Math.sin(a * 23 + c * 40) * Math.sin(b * 27) : 0.012 * Math.cos(Math.atan2(b, a) * 40)); q.setXYZ(i, a * f, b * f, c * 1.45 * f); }
  geo.computeVertexNormals(); const m = new THREE.Mesh(geo, mat ?? sharedMat(color)); m.rotation.x = Math.PI / 2; m.position.y = y; g.add(m);
}
/** A dome drawn up from its rim, as knitted hats are, and its radius at any height. */
function tallDome(g, color, rim, R, tall) {
  const dome = domeAbove(rim, R, color); dome.geometry.translate(0, fit.headY - rim, 0).scale(1, tall, 1); dome.geometry.computeVertexNormals(); dome.position.y = rim; g.add(dome);
  return { at: (y) => rimOf(rim + (y - rim) / tall, R), top: rim + (fit.headY + R - rim) * tall };
}
const rimOf = (y, R) => Math.sqrt(Math.max(0, R * R - (y - fit.headY) ** 2));
function bobbleHat(rig, color) {
  const g = new THREE.Group(), R = fit.headR + 0.085, rim = clearY() + 0.03;
  const dome = tallDome(g, color, rim, R, 1.5);
  hatBand(g, shade(color, 0.72), rim + 0.02, rimOf(rim, R) + 0.012, 0.072);
  for (const [y, c] of [[rim + 0.17, FUR], [rim + 0.25, shade(color, 0.72)], [rim + 0.33, FUR]]) hatBand(g, c, y, dome.at(y) - 0.004, 0.020);
  pompom(g, 0, dome.top + 0.13, -0.03, 0.185);
  return g;
}
function trapperHat(rig, color) {
  const g = new THREE.Group(), R = fit.headR + 0.08, rim = clearY() + 0.03;
  tallDome(g, color, rim, R, 1.25); hatBand(g, FUR, rim + 0.03, rimOf(rim, R), 0.095, fluffy());
  for (const s of [-1, 1]) { // furry flaps over where his ears would be
    for (const [k, col, out] of [[1, 0, 0], [0.86, 1, 0.05]]) {
      const geo = new THREE.SphereGeometry(1, 14, 10), m = new THREE.Mesh(geo, col ? sharedMat(color) : fluffy());
      m.scale.set(0.085, 0.285 * k, 0.215 * k); m.position.copy(headPoint(2.83, s * 1.72, 0.045 + out)); m.rotation.y = s * -0.15; m.rotation.z = s * 0.16; g.add(m);
    }
  }
  return g;
}
function santaHat(rig) {
  const g = new THREE.Group(), R = fit.headR + 0.08, rim = clearY() + 0.03, r0 = rimOf(rim, R), pos = [], idx = [], N = coarse ? 9 : 14, M = coarse ? 14 : 22, red = 0xc4242c;
  for (let i = 0; i <= N; i++) { // the cone flops over to one side
    const u = i / N, bend = Math.max(0, u - 0.30) / 0.70, a = bend * 2.3, r = Math.max(0.05, r0 * (1 - u) ** 0.8 * (1 + 0.25 * Math.sin(u * Math.PI)));
    const cx = 0.02 + 0.42 * (1 - Math.cos(a)) * 0.9, cy = rim + u * 0.56 + (bend ? 0.20 * Math.sin(a) - 0.16 * bend : 0), cz = -0.03 - 0.22 * bend;
    for (let j = 0; j <= M; j++) { const t = j / M * Math.PI * 2; pos.push(cx + Math.sin(t) * r * Math.cos(a * 0.8), cy - Math.sin(t) * r * Math.sin(a * 0.8), cz + Math.cos(t) * r); }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const a = i * (M + 1) + j, c = a + M + 1; idx.push(a, a + 1, c, a + 1, c + 1, c); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, sharedMat(red, { side: THREE.DoubleSide }))); tallDome(g, red, rim, R, 1.1); hatBand(g, FUR, rim + 0.02, r0, 0.098, fluffy());
  const k = pos.length - 3 * (M + 1) / 2; pompom(g, pos[3 * Math.floor(k / 3)] ?? 0.8, pos[3 * Math.floor(k / 3) + 1] - 0.06, pos[3 * Math.floor(k / 3) + 2], 0.145);
  return g;
}
function earmuffs(rig, color) {
  const g = new THREE.Group(), y = fit.eyeY - 0.12, R = fit.headR + 0.05, from = Math.asin((y - fit.headY) / R);
  const arc = Array.from({ length: 17 }, (_, i) => { const a = from + (Math.PI - 2 * from) * i / 16; return new THREE.Vector3(R * Math.cos(a), fit.headY + R * Math.sin(a), -0.19); });
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc), 32, 0.035, 8), sharedMat(shade(color, 0.6))));
  for (const s of [-1, 1]) { pompom(g, s * (R * Math.cos(from) + 0.02), y, -0.16, 0.225, color); }
  return g;
}

// ---------------------------------------------------------------- catalog
export const WARDROBE = {
  pants: [
    { id: 'classic', label: 'Boxing shorts', build: classicShorts },
    { id: 'plain', label: 'Plain shorts', build: plainShorts },
    { id: 'pants', label: 'Long pants', build: longPants },
    { id: 'skirt', label: 'Skirt', build: skirt },
    { id: 'snowpants', label: 'Snow pants and boots', build: snowPants, season: 'winter' },
    { id: 'bootshorts', label: 'Boxing shorts and boots', build: bootShorts, season: 'winter' },
  ],
  top: [
    { id: 'none', label: 'Nothing', build: null },
    { id: 'shirt', label: 'Shirt', build: shirt },
    { id: 'tee', label: 'T-shirt', build: tee },
    { id: 'tank', label: 'Trunk top', build: tankTop },
    { id: 'coat', label: 'Long coat', build: coat },
    { id: 'striped', label: 'Breton stripes', build: stripedTop },
    { id: 'overalls', label: 'Pocket overalls', build: overalls },
    { id: 'varsity', label: 'Varsity jacket', build: varsity },
    { id: 'jersey', label: 'Racing jersey', build: raceJersey },
    { id: 'chef', label: 'Chef jacket', build: chefJacket },
    { id: 'puffer', label: 'Puffer jacket', build: puffer, season: 'winter' },
    { id: 'jumper', label: 'Snowflake jumper', build: jumper, season: 'winter' },
    { id: 'duffel', label: 'Duffel coat', build: duffel, season: 'winter' },
  ],
  head: [
    { id: 'none', label: 'Bare', build: null },
    { id: 'cap', label: 'Cap', build: cap, hidesTufts: true },
    { id: 'beanie', label: 'Beanie', build: beanie, hidesTufts: true },
    { id: 'bow', label: 'Bow', build: bow },
    { id: 'headband', label: 'Headband', build: headband },
    { id: 'brimmed', label: 'Adventure hat', build: brimmedHat, hidesTufts: true },
    { id: 'chef', label: 'Chef toque', build: chefHat, hidesTufts: true },
    { id: 'crown', label: 'Party crown', build: crown, hidesTufts: true },
    { id: 'mushroom', label: 'Mushroom cap', build: mushroomHat, hidesTufts: true },
    { id: 'bobble', label: 'Bobble hat', build: bobbleHat, hidesTufts: true, season: 'winter' },
    { id: 'trapper', label: 'Trapper hat', build: trapperHat, hidesTufts: true, season: 'winter' },
    { id: 'santa', label: 'Santa hat', build: santaHat, hidesTufts: true, season: 'winter' },
    { id: 'earmuffs', label: 'Earmuffs', build: earmuffs, season: 'winter' },
  ],
  face: [
    { id: 'none', label: 'Plain', build: null },
    { id: 'glasses', label: 'Glasses', build: glasses },
    { id: 'freckles', label: 'Freckles', build: freckles },
    { id: 'blush', label: 'Blush', build: blush },
  ],
};

export function itemOf(slot, id) {
  return WARDROBE[slot].find((w) => w.id === id) || WARDROBE[slot][0];
}

export function colorOf(slot, spec) {
  const ci = (spec && Array.isArray(spec[slot]) ? Number(spec[slot][1]) : 0) || 0;
  return CLOTH_COLORS[((ci % CLOTH_COLORS.length) + CLOTH_COLORS.length) % CLOTH_COLORS.length];
}

// ---------------------------------------------------------------- spec utils
export function normalizeCostume(raw) {
  const out = {};
  for (const slot of SLOT_KEYS) {
    const v = raw && typeof raw === 'object' ? raw[slot] : null;
    const id = Array.isArray(v) && typeof v[0] === 'string' ? v[0] : DEFAULT_COSTUME[slot][0];
    const safeId = WARDROBE[slot].some((w) => w.id === id) ? id : DEFAULT_COSTUME[slot][0];
    const ci = Number(Array.isArray(v) ? v[1] : NaN);
    const safeCi = Number.isFinite(ci) ? Math.trunc(ci) : DEFAULT_COSTUME[slot][1];
    out[slot] = [safeId, ((safeCi % CLOTH_COLORS.length) + CLOTH_COLORS.length) % CLOTH_COLORS.length];
  }
  return out;
}

export const COSTUME_LOOKS = [
  ['plain', 'overalls', 'brimmed', 'freckles'],
  ['classic', 'jersey', 'headband', 'none'],
  ['pants', 'chef', 'chef', 'blush'],
  ['pants', 'coat', 'crown', 'blush'],
  ['plain', 'shirt', 'brimmed', 'freckles'],
  ['skirt', 'striped', 'mushroom', 'blush'],
  ['classic', 'varsity', 'cap', 'none'],
  ['plain', 'striped', 'beanie', 'none'],
  ['plain', 'varsity', 'bow', 'glasses'],
];
// Keep the skirt look as an occasional accent, not a third of the cast.
const LOOK_WEIGHTS = [1, 1, 1, 1, 1, 0.3, 1, 1, 1];
const PANTS_PICKS = ['classic', 'classic', 'classic', 'classic', 'plain', 'plain', 'plain', 'plain', 'pants', 'pants', 'pants', 'skirt'];
function weightedLook(rng) {
  let pick = rng() * LOOK_WEIGHTS.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < LOOK_WEIGHTS.length; i++) {
    pick -= LOOK_WEIGHTS[i];
    if (pick < 0) return COSTUME_LOOKS[i];
  }
  return COSTUME_LOOKS.at(-1);
}

/** Coordinated silhouettes with palette variation; lower wear is ~96% pants
 * or shorts, with a rare skirt in both coordinated and mix-and-match looks. */
const EVERYDAY = Object.fromEntries(SLOT_KEYS.map((slot) => [slot, WARDROBE[slot].filter((w) => !w.season)]));
/** Dressed for the snow: always a warm top, a hat or muffs, and boots. */
export function winterCostume(rng = Math.random) {
  const pick = (list) => list[Math.floor(rng() * list.length)], main = pick([1, 4, 5, 6, 3, 7, 8, 2, 11, 9]), other = pick([1, 4, 5, 11, 9, 7, 3].filter((c) => c !== main));
  const legs = rng() < 0.55 ? ['snowpants', pick([11, 10, 4, 1])] : ['bootshorts', pick([0, 1, 4, 6])];
  return { pants: legs, top: [pick(['puffer', 'puffer', 'jumper', 'jumper', 'duffel']), main], head: [pick(['bobble', 'bobble', 'bobble', 'trapper', 'trapper', 'santa', 'earmuffs', 'earmuffs']), other], face: [pick(['blush', 'blush', 'none', 'freckles', 'glasses']), 0] };
}
export function randomCostume(rng = Math.random) {
  const look = weightedLook(rng);
  const primary = Math.floor(rng() * 9);
  const secondary = (primary + 4) % 9;
  const coordinated = rng() < 0.85;
  const colors = [secondary, primary, look[2] === 'brimmed' ? 7 : primary, 0];
  return Object.fromEntries(SLOT_KEYS.map((slot, i) => [slot, [
    coordinated ? look[i] : slot === 'pants' ? PANTS_PICKS[Math.floor(rng() * PANTS_PICKS.length)] : EVERYDAY[slot][Math.floor(rng() * EVERYDAY[slot].length)].id,
    colors[i],
  ]]));
}

/** Deterministic PRNG (mulberry32) — the fallback when a racer arrives
 *  without costume data, so every client derives the SAME outfit. */
export function costumeFromSeed(seed, winter = false) {
  let a = seed >>> 0;
  const rng = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return winter ? winterCostume(rng) : randomCostume(rng);
}

export function costumeSeedFromText(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------- applying
function clearGarments(pivot, slot) {
  for (const child of pivot.children.slice()) {
    if (child.userData?.garment !== slot) continue;
    pivot.remove(child);
    child.traverse((o) => {
      if (o.isMesh) o.geometry.dispose();
    });
  }
}

/** Build the outfit described by spec onto the rig. Safe to call repeatedly. */
export function applyCostume(rig, rawSpec) {
  const spec = normalizeCostume(rawSpec);
  fit = rig.fit ?? EGG; coarse = rig.lod === 1;
  tucked = spec.top[0] !== 'none' && spec.top[0] !== 'coat';
  let headHidesTufts = false;
  for (const slot of SLOT_KEYS) {
    const pivot =
      slot === 'pants' ? rig.attach.hips :
      slot === 'top' ? rig.attach.chest :
      slot === 'head' ? rig.attach.head : rig.attach.face;
    clearGarments(pivot, slot);
    // tee sleeves are parented to the arms so they swing with them — sweep
    // those too when the top slot changes
    if (slot === 'top') {
      clearGarments(rig.parts.armL, slot);
      clearGarments(rig.parts.armR, slot);
      if (rig.attach.back) clearGarments(rig.attach.back, slot);
    }
    if (slot === 'pants' && rig.attach.waist) clearGarments(rig.attach.waist, slot);
    const [id, ci] = spec[slot];
    const item = itemOf(slot, id);
    // Glasses' rings would poke through a hat's dome (they reach past it by
    // design, to stay visible around the eyes) — skip them under such a hat.
    const hidden = slot === 'face' && headHidesTufts && item.id === 'glasses';
    if (item.build && !hidden) {
      const garment = item.build(rig, CLOTH_COLORS[ci]);
      garment.userData.garment = slot;
      pivot.add(garment);
    }
    if (slot === 'head') {
      headHidesTufts = !!item.hidesTufts;
      rig.parts.tufts.visible = !item.hidesTufts;
    }
  }
}
