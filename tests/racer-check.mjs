import assert from 'node:assert/strict';
import { Box3 } from 'three';
import { createMobu, EXPRESSIONS } from '../public/js/mobu-racer.js';
import { costumeFromSeed } from '../public/js/costumes.js';

for (const lod of [0, 1]) {
  const racer = createMobu({ lod });
  const { lips, feet } = racer.rig.parts;
  const other = createMobu({ lod });
  const bounds = new Box3().setFromObject(racer.group, true);
  assert.ok(bounds.min.y >= 0.049 && bounds.max.y < 2.2);
  const widths = new Set();
  const lowerEdge = {}, profile = {};
  for (const name of Object.keys(EXPRESSIONS)) {
    racer.setExpression(name);
    racer.animate(1);
    const box = new Box3().setFromObject(lips, true);
    assert.ok(box.max.x > 0.48 && box.max.x < 0.66, name);
    widths.add(box.max.x);
    lowerEdge[name] = box.min.y;
    profile[name] = box.max.z;
    assert.equal(lips.morphTargetInfluences[lips.morphTargetDictionary[name]], 1);
    assert.equal(other.rig.parts.lips.morphTargetInfluences[0], 1);
  }
  assert.ok(widths.size > 2);
  // Opening the smile should compress the lower lip, not drag it down the chest.
  for (const name of ['delighted', 'laughing', 'surprised']) {
    assert.ok(Math.abs(profile[name] - profile.content) < 0.01, name + " keeps a rounded profile");
    assert.ok(lowerEdge[name] >= lowerEdge.content - 0.025, name);
  }
  racer.setExpression(null);
  racer.setCelebrating(true);
  racer.animate(1);
  assert.equal(lips.morphTargetInfluences[lips.morphTargetDictionary.delighted], 1);
  racer.setCelebrating(false);
  for (let i = 0; i < 32; i++) {
    racer.setCostume(costumeFromSeed(i));
    racer.animate(i/10, 1, { distance:i/5, surprise:i/32 });
    racer.group.updateMatrixWorld(true);
    racer.group.traverse(o => assert.ok(o.matrixWorld.elements.every(Number.isFinite)));
    assert.ok(Math.abs(feet[0].position.z + feet[1].position.z - 0.07) < 1e-6);
  }
}
console.log('PASS: racer proportions, independent expressions, outfits and stride at both detail levels');
