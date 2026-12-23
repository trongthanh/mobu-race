// The photoreal dirt course must share its racing line with the rules, and the
// sun must follow the clock. Run: node tests/daylight-check.mjs
import assert from 'node:assert/strict';
import { sunDirection, localHour } from '../public/js/engine/daylight.js';
import * as THREE from 'three';
import { createInstancePool } from '../public/js/engine/bake.js';
import { dirtLayout } from '../public/js/world/dirt-world.js';

const day = new Date(2026, 8, 21);
const up = (h) => sunDirection(h, day).y;
assert.ok(up(12) > 0.7, 'high sun at noon');
assert.ok(up(0) < -0.5 && up(22) < 0, 'below the horizon at night');
assert.ok(up(5) < 0 && up(7) > 0 && up(17) > 0 && up(19) < 0, 'rises and sets around six');
assert.ok(sunDirection(8, day).x * sunDirection(16, day).x < 0, 'crosses the sky');
for (let h = 0; h < 24; h += 0.25) assert.ok(Math.abs(sunDirection(h, day).length() - 1) < 1e-6);
assert.equal(localHour(new Date(2026, 0, 1, 13, 30)), 13.5);
for (const scale of [0.5, 0.7, 1, 1.05, 2]) {
  const layout = dirtLayout(scale);
  assert.deepEqual(JSON.stringify(layout), JSON.stringify(dirtLayout(scale)), 'layout is deterministic: every viewer sees the same course');
}
// Changing the course refills long-lived instanced meshes instead of replacing
// them: a replacement would recompile its shaders and freeze the page.
{
  const pool = createInstancePool(), box = new THREE.BoxGeometry(), material = new THREE.MeshBasicMaterial();
  const lay = (n) => { const root = new THREE.Group(), m = new THREE.InstancedMesh(box, material, n); m.name = 'sheep'; for (let i = 0; i < n; i++) m.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i + n, 0, 0)); root.add(m); pool.adopt(root); return root.children[0]; };
  const first = lay(10), version = first.instanceMatrix.version, second = lay(14), third = lay(4), m = new THREE.Matrix4();
  assert.ok(first === second && second === third, 'same mesh across layouts');
  third.getMatrixAt(3, m); assert.equal(m.elements[12], 7, 'new positions are in place');
  assert.equal(third.count, 4); assert.ok(third.instanceMatrix.version > version, 'and are uploaded');
  const grown = lay(400); assert.equal(grown.count, 400); assert.ok(grown.instanceMatrix.count >= 400, 'capacity grows when it must');
}

console.log('PASS: sun follows the clock, course layout is deterministic, course changes reuse their meshes');
