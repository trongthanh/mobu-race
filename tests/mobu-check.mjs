// Headless checks for the mobu rig — the MOBU.md §10 invariants, asserted
// (not eyeballed). Run: node tests/mobu-check.mjs
import assert from 'node:assert';
import * as THREE from 'three';
import { createMobu, disposeRig, EXPRESSIONS } from '../public/js/mobu.js';
import { separatorY, MOUTH_MORPHS } from '../public/js/mobu-mouth.js';
import { SKIN_MORPHS, tuftGeometry } from '../public/js/mobu-sculpt.js';
import { boxingPoint } from '../public/js/mobu-shorts.js';
import { radiusAt, ARM_LEN, HEAD_Y } from '../public/js/rig.js';
import { WARDROBE, SLOT_KEYS, normalizeCostume, randomCostume, costumeFromSeed, applyCostume } from '../public/js/costumes.js';

function boxOf(obj) {
  const box = new THREE.Box3().setFromObject(obj);
  assert.ok(Number.isFinite(box.min.x) && Number.isFinite(box.max.y), `${obj.name || obj.type} has a finite box`);
  return box;
}

/** Lowest skinned vertex: the feet are part of one skinned body, so measure them there. */
function lowestSkin(rig) {
  const v = new THREE.Vector3(), { skin } = rig.parts, n = skin.geometry.attributes.position.count;
  let low = Infinity;
  for (let i = 0; i < n; i++) low = Math.min(low, skin.getVertexPosition(i, v).applyMatrix4(skin.matrixWorld).y);
  return low;
}

function checkFinite(obj, label) {
  obj.traverse((o) => {
    if (o.matrix) {
      const e = o.matrix.elements;
      for (const v of e) assert.ok(Number.isFinite(v), `${label}: non-finite matrix element`);
    }
  });
}

function main() {
  // ---- build a bare mobu (with his classic shorts)
  const mobu = createMobu();
  const { rig, group } = mobu;

  // Measure in CANONICAL units: undo the world-scale on the rig root.
  rig.root.scale.setScalar(1);
  rig.root.updateMatrixWorld(true);

  // 1-3. the grin vs the head, measured on the sculpted skin
  const { skin, lips } = rig.parts;
  const lipBox = new THREE.Box3().setFromBufferAttribute(lips.geometry.attributes.position);
  const skinPos = skin.geometry.attributes.position;
  let headW = 0, headZ = 0, torsoW = 0;
  for (let i = 0; i < skinPos.count; i++) {
    const x = Math.abs(skinPos.getX(i)), y = skinPos.getY(i);
    if (y > HEAD_Y - 0.1) { headW = Math.max(headW, x * 2); headZ = Math.max(headZ, skinPos.getZ(i)); }
    if (y > 0.8 && y < 1.1) torsoW = Math.max(torsoW, x * 2);
  }
  const lipW = lipBox.max.x - lipBox.min.x;
  assert.ok(lipW / headW >= 1.05 && lipW / headW <= 1.40, `lips wider than the head, reference ratio (got ${(lipW / headW).toFixed(2)})`);
  assert.ok(lipBox.max.z > headZ, `grin protrudes past the head (${lipBox.max.z.toFixed(2)} vs ${headZ.toFixed(2)})`);
  assert.ok(torsoW > headW, `pear, not lollipop: torso ${torsoW.toFixed(2)} > head ${headW.toFixed(2)}`);
  console.log(`grin: width ${lipW.toFixed(2)} (${(lipW / headW).toFixed(2)}x head), torso ${torsoW.toFixed(2)} vs head ${headW.toFixed(2)} — OK`);

  // Skin and mouth are closed surfaces with consistent winding.
  const checkClosed = (geometry, label, vertices = Infinity) => { // `vertices`: only the surface built from the first n
    const index = geometry.index.array.filter((_, i, all) => all[i - i % 3] < vertices), edges = new Map();
    for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) {
      const a = index[i + k], b = index[i + (k + 1) % 3], key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const e = edges.get(key) ?? { n: 0, w: 0 };
      e.n++; e.w += a < b ? 1 : -1; edges.set(key, e);
    }
    let bad = 0;
    for (const e of edges.values()) if (e.n !== 2 || e.w !== 0) bad++;
    assert.equal(bad, 0, `${label}: closed, consistently wound (${bad} bad edges)`);
  };
  checkClosed(lips.geometry, 'mouth', lips.geometry.userData.lipVertices); // the tongue's hidden root is open
  checkClosed(skin.geometry, 'skin');

  // Every vertex is fully weighted to real bones; every face shape is finite.
  const { skinIndex, skinWeight } = skin.geometry.attributes;
  for (let i = 0; i < skinPos.count; i++) {
    const sum = skinWeight.getX(i) + skinWeight.getY(i) + skinWeight.getZ(i) + skinWeight.getW(i);
    assert.ok(Math.abs(sum - 1) < 0.02, `skin weights sum to 1 (got ${sum})`);
    for (const v of [skinIndex.getX(i), skinIndex.getY(i), skinIndex.getZ(i), skinIndex.getW(i)]) assert.ok(v >= 0 && v < skin.skeleton.bones.length, 'bone exists');
  }
  const checkMorphs = (mesh, names, label) => {
    const morphs = mesh.geometry.morphAttributes;
    assert.equal(morphs.position.length, names.length, `${label}: one target per channel`);
    names.forEach((name, k) => {
      assert.equal(morphs.position[k].count, mesh.geometry.attributes.position.count, `${label}/${name} keeps topology`);
      let change = 0;
      for (const v of morphs.position[k].array) { assert.ok(Number.isFinite(v), `${label}/${name} finite`); change = Math.max(change, Math.abs(v)); }
      assert.ok(change > 0.015, `${label}/${name} visibly moves the face (${change.toFixed(3)})`);
    });
  };
  checkMorphs(lips, MOUTH_MORPHS, 'mouth');
  checkMorphs(skin, SKIN_MORPHS, 'skin');
  assert.ok(separatorY(1) > separatorY(0), 'the resting separator already smiles');

  // Expressions settle, differ from one another, and never leave bounds.
  const settle = (m, from = 0) => { for (let i = 0; i <= 90; i++) m.animate(from + i / 30, 0); };
  const faces = new Set();
  for (const name of Object.keys(EXPRESSIONS)) {
    mobu.setExpression(name); settle(mobu);
    const pose = [...lips.morphTargetInfluences, ...skin.morphTargetInfluences];
    for (const v of pose) assert.ok(Number.isFinite(v) && v > -0.35 && v < 1.6, `${name}: bounded influence ${v}`);
    faces.add(pose.map((v) => v.toFixed(1)).join());
  }
  assert.ok(faces.size >= Object.keys(EXPRESSIONS).length - 1, `expressions are distinct (${faces.size})`);
  mobu.setExpression(null);
  const smile = MOUTH_MORPHS.indexOf('smile');
  for (const [input, lo, hi] of [[-1, -0.1, 0.3], [2, 0.7, 1.3], [NaN, -0.1, 0.3]]) {
    mobu.setSmile(input); settle(mobu);
    const got = lips.morphTargetInfluences[smile];
    assert.ok(got >= lo && got <= hi, `setSmile(${input}) is bounded (got ${got.toFixed(2)})`);
  }
  mobu.setSmile(0); settle(mobu);
  console.log(`face: closed mouth + skin, ${MOUTH_MORPHS.length + SKIN_MORPHS.length} shapes, ${faces.size} distinct expressions — OK`);

  // 4-5. grounded feet, canonical height
  // (bind-pose vertices: a skinned mesh's bounding box is padded by its morphs)
  const bind = new THREE.Box3().setFromBufferAttribute(skinPos);
  const tuftTop = Math.max(...tuftGeometry().map((g) => new THREE.Box3().setFromBufferAttribute(g.attributes.position).max.y));
  assert.ok(Math.abs(bind.min.y) < 0.03, `soles at y=0 (min.y ${bind.min.y.toFixed(3)})`);
  const top = Math.max(bind.max.y, tuftTop);
  assert.ok(Math.abs(top - 3.75) < 0.3, `height ~3.75 (top ${top.toFixed(2)})`);
  console.log(`rig: y ${bind.min.y.toFixed(3)}..${top.toFixed(2)}, feet grounded — OK`);

  // 6. tufts
  assert.ok(tuftGeometry().length === 3 && rig.parts.tufts.visible, 'tufts are worn by default');

  // 7. every pose × several times produces finite transforms
  for (const speed of [0, 0.5, 1]) {
    for (const t of [0, 0.37, 1.2, 5.7]) {
      mobu.animate(t, speed);
      group.updateMatrixWorld(true);
      checkFinite(group, `pose(speed=${speed}, t=${t})`);
      const low = lowestSkin(rig);
      assert.ok(low >= 0.049, `foot stays above dirt at t=${t} speed=${speed} (${low.toFixed(3)})`);
    }
  }
  console.log('poses: finite transforms at rest/run speeds — OK');

  // 7b. the celebrate pose loops finite and above ground too (and hands off
  // cleanly once celebrating turns off)
  mobu.setCelebrating(true);
  for (const t of [0, 0.37, 1.2, 5.7]) {
    mobu.animate(t, 0);
    group.updateMatrixWorld(true);
    checkFinite(group, `celebrate(t=${t})`);
    assert.ok(lowestSkin(rig) >= 0.049, `celebrate keeps the rig above the ground at t=${t}`);
  }
  settle(mobu, 6);
  assert.ok(lips.morphTargetInfluences[smile] >= 0.5, 'winner smiles');
  assert.ok(rig.parts.eyes.morphTargetInfluences[0] > 0.5, 'winner has happy eyes');
  mobu.setCelebrating(false);
  settle(mobu, 10);
  assert.ok(rig.parts.eyes.morphTargetInfluences[0] < 0.2, 'idle restores dot eyes');
  console.log('celebrate pose: finite transforms, grounded, expressive, resets cleanly — OK');

  // 8. the egg profile is one smooth silhouette: no pinched neck
  let minWidth = Infinity;
  for (let y = 0.8; y <= 2.2; y += 0.05) minWidth = Math.min(minWidth, radiusAt(y));
  assert.ok(minWidth > 0.6, `no pinched neck between hips and head (min radius ${minWidth.toFixed(2)})`);

  // Both leg lofts join at exactly the same crotch seam, but NOT at the hems.
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI / 2 + Math.PI * i / 16;
    const left = boxingPoint(-1, a, 0), right = boxingPoint(1, a, 0);
    assert.ok(left.distanceTo(right) < 1e-6, 'boxing legs share a continuous crotch seam');
  }
  assert.ok(boxingPoint(1, Math.PI, 1).x - boxingPoint(-1, Math.PI, 1).x >= 0.039, 'boxing hems remain separated');

  // 9. every wardrobe item builds, stays near the egg's surface, keeps the
  // rig finite — mix every slot with every other slot at least once.
  let items = 0;
  {
  const mobu = createMobu(), { rig, group } = mobu; // fresh: garments are measured in the bind pose
  rig.root.scale.setScalar(1);
  for (const slot of SLOT_KEYS) {
    for (const item of WARDROBE[slot]) {
      items++;
      const spec = normalizeCostume({ [slot]: [item.id, items % 12] });
      applyCostume(rig, spec);
      group.updateMatrixWorld(true);
      checkFinite(group, `costume ${slot}=${item.id}`);
      // body-hugging layers (pants/top) must be SHELLS on the egg, not boxes
      if ((slot === 'pants' || slot === 'top') && item.build) {
        const pivot = slot === 'pants' ? rig.attach.hips : rig.attach.chest;
        const garment = pivot.children.find((c) => c.userData?.garment === slot);
        assert.ok(garment, `${slot}=${item.id} attached to its pivot`);
        rig.root.updateMatrixWorld(true);
        const v = new THREE.Vector3();
        garment.traverse((o) => {
          if (!o.isMesh || !o.geometry?.attributes?.position) return;
          const pos = o.geometry.attributes.position;
          const limbX = o.userData?.limbWrap; // leg tubes wrap the limb, not the egg
          for (let i = 0; i < pos.count; i++) {
            v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(o.matrixWorld);
            if (limbX !== undefined) {
              const d = Math.hypot(v.x - limbX, v.z);
              if (d < 0.06) continue; // cap-centre vertices sit on the axis
              assert.ok(
                Math.abs(d - 0.38) <= 0.12,
                `${slot}=${item.id}: limb vertex at y=${v.y.toFixed(2)} is ${d.toFixed(2)} from the leg axis (r 0.38)`,
              );
              continue;
            }
            const dist = Math.hypot(v.x, v.z);
            const ref = radiusAt(v.y);
            if (o.userData.trouserLeg) {
              // Inner trouser seams must come INSIDE the old egg silhouette;
              // that is the deliberate split between two legs, not a box.
              assert.ok(dist - ref <= 0.52, 'boxing legs keep a fitted outer silhouette');
              assert.ok(Math.abs(v.x) < 1.12 && Math.abs(v.z) < 1.12, 'boxing legs stay inside hip envelope');
              if (v.y < 0.50) assert.ok(v.x * o.userData.trouserLeg > 0.008, 'each hem stays on its own side: two separate openings');
              continue;
            }
            // ~0.36 of clearance is the spec's rule; the wide shorts hem
            // (which must clear the legs) is allowed a little more.
            assert.ok(
              Math.abs(dist - ref) <= (slot === 'top' ? 0.4 : 0.52),
              `${slot}=${item.id}: vertex at y=${v.y.toFixed(2)} is ${dist.toFixed(2)} from the axis (egg ${ref.toFixed(2)}) — box, not shell`,
            );
          }
        });
      }
      // sleeves (tagged garment='top' but parented to the arms) must hug the
      // arm segment so they swing with it without floating
      if (slot === 'top') {
        const v = new THREE.Vector3();
        const q = new THREE.Quaternion();
        for (const arm of [rig.parts.armL, rig.parts.armR]) {
          group.updateMatrixWorld(true);
          const pivot = new THREE.Vector3().setFromMatrixPosition(arm.matrixWorld);
          const dir = new THREE.Vector3(0, -1, 0).applyQuaternion(arm.getWorldQuaternion(q)).normalize();
          arm.traverse((o) => {
            if (!o.isMesh || o.userData?.garment !== 'top') return;
            const pos = o.geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) {
              v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(o.matrixWorld);
              const t = Math.min(ARM_LEN, Math.max(0, v.clone().sub(pivot).dot(dir)));
              const d = v.distanceTo(pivot.clone().addScaledVector(dir, t));
              if (d < 0.06) continue; // cap-centre vertices sit on the axis
              assert.ok(
                Math.abs(d - 0.31) <= 0.13,
                `${slot}=${item.id}: sleeve vertex is ${d.toFixed(2)} from the arm axis (r 0.31)`,
              );
            }
          });
        }
      }
    }
  }
  // restore tufts in case a hat hid them, then a couple of random outfits
  applyCostume(rig, normalizeCostume(null));
  for (let i = 0; i < 8; i++) {
    applyCostume(rig, randomCostume());
    group.updateMatrixWorld(true);
    checkFinite(group, `random costume ${i}`);
  }
  assert.ok(items >= 16, `wardrobe coverage (built ${items} items)`);

  disposeRig(group);
  }

  // 10. deterministic fallback costumes: same seed -> same outfit, stable ids
  const a = costumeFromSeed(1234);
  const b = costumeFromSeed(1234);
  assert.deepStrictEqual(a, b, 'costumeFromSeed is deterministic');
  for (const slot of SLOT_KEYS) {
    assert.ok(WARDROBE[slot].some((w) => w.id === a[slot][0]), `seeded ${slot} id is a real item`);
  }

  // Skirts remain possible but are rare in BOTH branches of the seeded picker.
  let skirts = 0;
  const samples = 5000;
  for (let seed = 0; seed < samples; seed++) {
    if (costumeFromSeed(seed).pants[0] === 'skirt') skirts++;
  }
  assert.ok(skirts / samples > 0.015 && skirts / samples < 0.065, `skirts stay rare, not absent (${skirts}/${samples})`);
  console.log(`lower wear: ${((1 - skirts / samples) * 100).toFixed(1)}% pants/shorts, ${((skirts / samples) * 100).toFixed(1)}% skirts — OK`);

  // 11. cleanup works without throwing
  disposeRig(group);
  console.log(`wardrobe: ${items} items built, shells follow the egg — OK`);
  console.log('PASS');
}

try {
  main();
} catch (err) {
  console.error('FAIL:', err && err.stack ? err.stack : err);
  process.exit(1);
}
