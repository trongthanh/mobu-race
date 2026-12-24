import assert from 'node:assert/strict';
import * as THREE from 'three';
import { waterAt, createLakeGeometry, createSurfaceTrail } from '../public/js/surface.js';
import { createDuckBoat, LIVERIES } from '../public/js/duck-boat.js';
import { LAKE_LEVEL } from '../public/js/world/water.js';
import { createMobu, disposeRig } from '../public/js/mobu.js';
import { costumeFromSeed, COSTUME_LOOKS, normalizeCostume } from '../public/js/costumes.js';

for (let i = 0; i < 1000; i++) {
  const x = Math.sin(i) * 90, z = Math.cos(i * 3) * 60, t = i / 11;
  const wave = waterAt(x, z, t), e = 0.0001;
  assert.ok(wave.height > 0.11 && wave.height < 0.21, 'water never exposes the y=0 terrain');
  assert.ok(Math.abs(wave.dx - (waterAt(x + e, z, t).height - waterAt(x - e, z, t).height) / (2 * e)) < 1e-6);
  assert.ok(Math.abs(wave.dz - (waterAt(x, z + e, t).height - waterAt(x, z - e, t).height) / (2 * e)) < 1e-6);
}
const geometry = createLakeGeometry(32, 21);
assert.ok(geometry.attributes.position.count > 4000, 'lake has interior tessellation');
const positions = geometry.attributes.position, index = geometry.index;
const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
for (let i = 0; i < index.count; i += 3) {
  a.fromBufferAttribute(positions, index.getX(i)); b.fromBufferAttribute(positions, index.getX(i + 1)); c.fromBufferAttribute(positions, index.getX(i + 2));
  assert.ok(b.sub(a).cross(c.sub(a)).z >= -1e-7, 'lake front faces point up after rotation');
}
geometry.dispose();
for (let seed = 0; seed < 256; seed++) assert.deepEqual(normalizeCostume(costumeFromSeed(seed)), costumeFromSeed(seed));
assert.ok(COSTUME_LOOKS.length >= 8);
assert.equal(LIVERIES.length, 8);
// The Lake Derby: Mobu, in his own clothes, riding a duck-shaped pedal boat.
{
  const paint = (boat) => boat.rig.mesh.geometry.attributes.color.array, at = new THREE.Vector3();
  for (const [seed, level, lod] of [[0, LAKE_LEVEL, 0], [7, LAKE_LEVEL, 1], [1234567, undefined, 1]]) {
    const costume = costumeFromSeed(seed), boat = createDuckBoat({ seed, lod, costume, waterLevel: level }), twin = createDuckBoat({ seed, lod, costume, waterLevel: level });
    assert.deepEqual(paint(boat), paint(twin), 'a seed always paints the same boat, for every viewer'); disposeRig(twin.group);
    let mobus = 0; boat.group.traverse((o) => { mobus += o === boat.rider.group ? 1 : 0; });
    assert.equal(mobus, 1, 'Mobu is aboard');
    assert.ok(boat.rider.rig.parts.handR && boat.rider.rig.parts.handL, 'with hands for the handlebars');
    for (const speed of [0, 0.3, 1]) for (const t of [0, 0.3, 2, 30]) {
      boat.group.position.set(8, 0, 12); boat.setHeading(1.2); boat.setCelebrating(t === 30);
      boat.animate(t, speed, { distance: t * 4, acceleration: 2, turn: 0.1 });
      assert.ok(Math.abs(boat.group.position.y - waterAt(8, 12, t, level).height) < 1e-9, 'the waterline rides the wave');
      boat.group.updateMatrixWorld(true);
      boat.group.traverse((o) => assert.ok(o.matrixWorld.elements.every(Number.isFinite)));
      boat.rider.group.getWorldPosition(at);
      assert.ok(Math.hypot(at.x - 8, at.z - 12) < 0.4 && at.y > boat.group.position.y, 'he stays in his seat, above the water');
    }
    disposeRig(boat.group);
  }
}
const mobu = createMobu({ lod: 1 });
const lowest = [];
for (let i = 0; i < 100; i++) {
  mobu.animate(i / 30, 0.8, { distance: i / 10, turn: 0.2 });
  mobu.group.updateMatrixWorld(true);
  let low = Infinity;
  const { skin } = mobu.rig.parts, v = new THREE.Vector3();
  for (let k = 0; k < skin.geometry.attributes.position.count; k++) low = Math.min(low, skin.getVertexPosition(k, v).applyMatrix4(skin.matrixWorld).y);
  assert.ok(low >= 0.049, `running feet do not sink below dirt (${low.toFixed(3)})`);
  lowest.push(low);
}
assert.ok(lowest.filter(y => y < 0.056).length > 25, 'a planted foot supports the stride, between the hops');
const scene = new THREE.Scene();
for (const lake of [false, true]) {
  const trail = createSurfaceTrail(scene, lake, 42);
  const poolSize = scene.children.length;
  for (let i = 0; i < 300; i++) trail.update(i / 60, new THREE.Vector3(i / 10, 0, 3), 1.5, 6, i / 10);
  assert.equal(scene.children.length, poolSize, 'trail pool is bounded');
  trail.update(10, new THREE.Vector3(), 0, 0);
  assert.ok(scene.children.every(o => !o.visible), 'trails expire at rest');
  trail.dispose(); assert.equal(scene.children.length, 0);
}
disposeRig(mobu.group);
console.log('PASS: shared wave normals, buoyancy, Mobu aboard his duck pedal boat, seeded looks and liveries, planted feet, bounded trails');
