// The winter edition: its route, its wardrobe, the frozen lake and the duck
// sled. Run: node tests/winter-check.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three/webgpu';
import { season } from '../public/js/engine/season.js';
import { WARDROBE, costumeFromSeed, normalizeCostume } from '../public/js/costumes.js';
import { waterAt, WATER_LEVEL } from '../public/js/surface.js';
import { SLED, createDuckBoat } from '../public/js/duck-boat.js';
import { createMobu, disposeRig } from '../public/js/mobu.js';
import { createCrowdShadow } from '../public/js/crowd.js';
import { createWatcher } from '../public/js/visitors.js';

// --- the link works from both servers, and nobody else gets snow
const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
assert.match(await read('server/index.js'), /'\/winter', '\/winter\/'/, 'the Node server serves /winter');
assert.match(await read('scripts/build-pages.mjs'), /^ {2}winter: \{/m, 'and Pages builds it');
assert.equal(season.winter, false, 'winter is off until a page asks for it');
const isWinter = (slot, id) => WARDROBE[slot].find((w) => w.id === id).season === 'winter';
for (let i = 0; i < 3000; i++) { const c = costumeFromSeed(i * 7919); for (const slot in c) assert.ok(!isWinter(slot, c[slot][0]), 'no winter clothes in the everyday edition'); }

// --- the wardrobe: seeded, always warm, varied
const seen = { pants: new Set(), top: new Set(), head: new Set() };
for (let i = 0; i < 2000; i++) {
  const c = costumeFromSeed(i * 7919, true);
  assert.deepEqual(c, costumeFromSeed(i * 7919, true), 'every client dresses him the same'); assert.deepEqual(normalizeCostume(c), c);
  for (const slot in seen) { assert.ok(isWinter(slot, c[slot][0]), `a winter ${slot}`); seen[slot].add(c[slot][0]); }
}
for (const slot in seen) assert.equal(seen[slot].size, WARDROBE[slot].filter((w) => w.season).length, `every winter ${slot} turns up`);
const posed = (meshes) => { const box = new THREE.Box3(), v = new THREE.Vector3(); for (const m of meshes) for (let i = 0; i < m.geometry.attributes.position.count; i++) box.expandByPoint(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld)); return box; };
const visible = (group) => { const out = []; group.traverse((o) => { if (o.isMesh && o.visible) out.push(o); }); return out; };

season.winter = true;
for (const top of ['puffer', 'jumper', 'duffel']) for (const pants of ['snowpants', 'bootshorts']) {
  const mobu = createMobu({ costume: normalizeCostume({ pants: [pants, 1], top: [top, 4], head: ['bobble', 1] }) }), g = mobu.rig.outfit.geometry;
  for (const name of ['position', 'normal', 'color', 'skinWeight']) for (const v of g.attributes[name].array) assert.ok(Number.isFinite(v), `${top}: ${name}`);
  const W = g.attributes.skinWeight; for (let i = 0; i < W.count; i++) assert.ok(Math.abs(W.getX(i) + W.getY(i) + W.getZ(i) + W.getW(i) - 1) < 1e-3, 'weights add up');
  g.computeBoundingBox(); assert.ok(g.boundingBox.max.x > 1.5 && g.boundingBox.min.x < -1.5, 'both hands are in mittens'); assert.ok(g.boundingBox.min.y < 0.05 && g.boundingBox.min.y > -0.05, 'both feet are in boots');
  disposeRig(mobu.group);
}

// --- the lake is solid; the sled slides on it and Mobu's feet do the work
for (let i = 0; i < 40; i++) assert.deepEqual(waterAt(i * 1.7, i * -2.3, i), { height: WATER_LEVEL, dx: 0, dz: 0 }, 'ice does not wave');
const duck = createDuckBoat({ seed: 5, lod: 0, costume: costumeFromSeed(5, true), waterLevel: 0 }), reach = { L: [9, -9], R: [9, -9] }, lifted = { L: 0, R: 0 };
for (let i = 0; i <= 90; i++) {
  duck.animate(1 + i / 60, 1, { distance: i * 0.08 }); duck.group.updateMatrixWorld(true);
  if (i % 6) continue;
  const low = {}, floor = SLED.lift - 0.02;
  const skin = duck.rider.rig.outfit, v = new THREE.Vector3(), feet = { L: new THREE.Box3(), R: new THREE.Box3() }, names = skin.skeleton.bones.map((b) => b.name), I = skin.geometry.attributes.skinIndex, W = skin.geometry.attributes.skinWeight;
  for (let k = 0; k < I.count; k++) if (W.getX(k) > 0.8 && names[I.getX(k)].startsWith('foot')) feet[names[I.getX(k)].slice(-1)].expandByPoint(skin.getVertexPosition(k, v).applyMatrix4(skin.matrixWorld));
  for (const k of ['L', 'R']) { low[k] = feet[k].min.y; const z = (feet[k].min.z + feet[k].max.z) / 2; reach[k] = [Math.min(reach[k][0], z), Math.max(reach[k][1], z)]; lifted[k] = Math.max(lifted[k], low[k]); assert.ok(low[k] > -0.03, `a boot goes through the ice (${low[k].toFixed(3)})`); assert.ok(feet[k].min.x > -SLED.runner && feet[k].max.x < SLED.runner, 'his feet stay between the runners'); }
  assert.ok(Math.min(low.L, low.R) < 0.035, `one foot is always pushing (${Math.min(low.L, low.R).toFixed(3)})`); assert.ok(Math.min(low.L, low.R) < floor, 'and it is below the sled');
  const sled = posed(visible(duck.group).filter((m) => m.name === 'duck-boat')); assert.ok(Math.abs(sled.min.y) < 0.035, `the runners stay on the ice (${sled.min.y.toFixed(3)})`);
}
for (const k of ['L', 'R']) { assert.ok(reach[k][1] - reach[k][0] > 0.25, 'he takes real strides'); assert.ok(lifted[k] > 0.04, 'and picks his feet up'); }
disposeRig(duck.group);

// --- and the same from afar
for (const seed of [3, 9000]) {
  const racer = createDuckBoat({ seed, lod: 1, costume: costumeFromSeed(seed, true) });
  racer.animate(1, 0.8, { distance: 3 }); racer.animate(1.03, 0.8, { distance: 3.2 }); racer.group.updateMatrixWorld(true);
  const before = posed(visible(racer.group)); racer.setFar(true); racer.group.updateMatrixWorld(true); const after = posed(visible(racer.group));
  assert.equal(visible(racer.group).length, 2); assert.ok(before.min.distanceTo(after.min) < 0.09 && before.max.distanceTo(after.max) < 0.09, 'same outline');
  const shadow = createCrowdShadow(64), scene = new THREE.Scene(), box = new THREE.Box3(), m = new THREE.Matrix4(); scene.add(racer.group); shadow.set(scene, racer.shadowParts()); scene.updateMatrixWorld(true);
  const unit = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)); for (let i = 0; i < shadow.mesh.count; i++) { shadow.mesh.getMatrixAt(i, m); box.union(unit.clone().applyMatrix4(m)); }
  assert.ok(Math.abs(box.min.y - before.min.y) < 0.12, 'his shadow reaches the ice'); disposeRig(racer.group);
}
for (let i = 0; i < 12; i++) { const w = createWatcher({ seed: i * 991, baked: true }); w.animate(1, 1); assert.notEqual(w.group.userData.style.outfit, 'dress'); }
console.log('PASS: /winter is served, clothes are warm and seeded, the ice is solid and he runs the duck sled across it');
