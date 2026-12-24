// Big fields: distant racers, shared shadows, name tags and the resolution
// governor. Run: node tests/crowd-check.mjs
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { createMobu, disposeRig } from '../public/js/mobu.js';
import { createDuckBoat } from '../public/js/duck-boat.js';
import { costumeFromSeed } from '../public/js/costumes.js';
import { CROWD, createCrowdShadow, pickNear, pickTags } from '../public/js/crowd.js';
import { createGovernor, MIN_SCALE } from '../public/js/engine/pipeline.js';

const visible = (group) => { const out = []; group.traverse((o) => { if (o.isMesh && o.visible) out.push(o); }); return out; };
const triangles = (meshes) => meshes.reduce((n, m) => n + m.geometry.index.count / 3, 0);
const posed = (meshes) => { const box = new THREE.Box3(), v = new THREE.Vector3(); for (const m of meshes) for (let i = 0; i < m.geometry.attributes.position.count; i++) box.expandByPoint(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld)); return box; };

for (const [name, make, draws] of [
  ['Mobu', (seed) => createMobu({ lod: 1, costume: costumeFromSeed(seed) }), 1],
  ['pedal boat', (seed) => createDuckBoat({ seed, lod: 1, costume: costumeFromSeed(seed) }), 2],
]) for (const seed of [3, 77, 154, 9000]) {
  const racer = make(seed);
  racer.group.position.set(5, 0, 9); racer.animate(1, 0.8, { distance: 3 }); racer.animate(1.03, 0.8, { distance: 3.2 }); racer.group.updateMatrixWorld(true);
  const full = visible(racer.group), before = posed(full), cost = triangles(full);
  racer.setFar(true); racer.group.updateMatrixWorld(true);
  const far = visible(racer.group), after = posed(far);
  assert.equal(far.length, draws, `${name}: a distant racer is ${draws} draw(s)`);
  assert.ok(triangles(far) < cost * 0.62, `${name}: and far lighter (${triangles(far)} of ${cost})`);
  assert.ok(before.min.distanceTo(after.min) < 0.09 && before.max.distanceTo(after.max) < 0.09, `${name}: with the same outline in the same pose`);
  // The shadow stand-ins cover the same space he does.
  const shadow = createCrowdShadow(64), scene = new THREE.Scene(); scene.add(racer.group); shadow.set(scene, racer.shadowParts()); scene.updateMatrixWorld(true);
  const box = new THREE.Box3(), m = new THREE.Matrix4(), unit = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
  assert.ok(shadow.mesh.count >= 10);
  for (let i = 0; i < shadow.mesh.count; i++) { shadow.mesh.getMatrixAt(i, m); assert.ok(m.elements.every(Number.isFinite)); box.union(unit.clone().applyMatrix4(m)); }
  assert.ok(box.min.distanceTo(before.min) < 0.5 && box.max.distanceTo(before.max) < 0.5, `${name}: his shadow is his size, where he is`);
  shadow.set(scene, []); assert.equal(shadow.mesh.parent, null); assert.equal(shadow.mesh.visible, false);
  racer.setFar(false); assert.equal(visible(racer.group).length, full.length, 'and he can come back');
  disposeRig(racer.group);
}

const field = Array.from({ length: 100 }, (_, i) => ({ id: `r${i}`, pixels: 300 - i * 2, onScreen: i !== 1, near: false, tagged: false, tag: { x: (i % 10) * 40, y: Math.floor(i / 10) * 9, w: 60, h: 20 } }));
assert.equal(pickNear(field).size, CROWD.near); assert.ok(pickNear(field).has('r0'));
assert.equal(pickNear(field.map((r) => ({ ...r, pixels: 40 }))).size, 0, 'nobody is near from up high');
const tags = pickTags(field, ['r99', 'r1']);
assert.ok(tags.has('r99') && !tags.has('r1'), 'the leader is always named, unless off screen');
assert.ok(tags.size <= CROWD.tags);
const shown = field.filter((r) => tags.has(r.id));
for (const a of shown) for (const b of shown) if (a !== b) assert.ok(Math.abs(a.tag.x - b.tag.x) >= 60 || Math.abs(a.tag.y - b.tag.y) >= 20, 'no tag covers another');

// The governor trades pixels for speed only when that is a real trade.
const run = (quality, cost, seconds = 60, top = 0.6) => {
  const engine = { quality, scale: top, baseScale: () => top, setScale(s) { this.scale = s; } }, g = createGovernor(engine); let low = top;
  for (let t = 0; t < seconds;) { const [frame, work] = cost(engine.scale); g.update(frame, work); t += frame; low = Math.min(low, engine.scale); }
  return { end: engine.scale, low };
};
assert.equal(run('balanced', () => [0.0203, 0.0170]).low, 0.6, 'a busy processor never costs the picture anything');
const stuck = run('balanced', () => [0.024, 0.005]); assert.ok(stuck.low >= 0.51 && stuck.end >= 0.51, 'a step that buys nothing is taken back, not repeated');
const gpu = run('balanced', (s) => [0.030 * (s / 0.6) ** 2, 0.004]); assert.ok(gpu.end < 0.56 && gpu.low >= MIN_SCALE.balanced - 1e-9, 'a busy GPU does get fewer pixels, down to a floor');
assert.equal(run('balanced', () => [Math.random() < 0.5 ? 0.0083 : 0.0166, 0.004]).low, 0.6, 'a 120 Hz screen does not make Balanced chase 120');
console.log('PASS: distant racers keep their outline, shared shadows fit, tags never overlap, resolution drops only when it helps');
