// Draw-call reduction for characters and scenery.
import * as THREE from 'three/webgpu';
import { attribute, positionWorld, normalWorld } from 'three/tsl';
import { lampLight } from './tsl.js';

/** Collapse a hierarchy of rigid coloured parts into one skinned mesh. `joints`
 *  are the groups the animation code moves; everything else is frozen into the
 *  nearest joint above it. The animation code keeps working untouched. */
export function bakeRigid(root, joints, { keep = () => false } = {}) {
  root.updateMatrixWorld(true);
  const bones = [root, ...joints], pos = [], nor = [], col = [], rough = [], si = [], sw = [], idx = [], gone = [];
  const m = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3(), n = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh || keep(o)) return;
    let joint = o; while (!bones.includes(joint)) joint = joint.parent;
    const b = bones.indexOf(joint), start = pos.length / 3;
    m.copy(joint.matrixWorld).invert().multiply(o.matrixWorld); nm.getNormalMatrix(m);
    const P = o.geometry.attributes.position, N = o.geometry.attributes.normal, c = o.material.color;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m); n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z); col.push(c.r, c.g, c.b); rough.push(o.material.roughness ?? 0.8);
      si.push(b, 0, 0, 0); sw.push(1, 0, 0, 0);
    }
    const I = o.geometry.index, flip = m.determinant() < 0;
    for (let i = 0; i < (I ? I.count : P.count); i += 3) {
      const t = [0, 1, 2].map((k) => start + (I ? I.getX(i + k) : i + k));
      if (flip) t.reverse(); idx.push(...t);
    }
    gone.push(o);
  });
  for (const o of gone) { o.removeFromParent(); if (!o.geometry.userData?.shared) o.geometry.dispose(); if (!o.material.userData?.shared) o.material.dispose(); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('surf', new THREE.Float32BufferAttribute(rough, 1));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  geo.setIndex(idx);
  const mesh = new THREE.SkinnedMesh(geo, rigidMaterial());
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), 1.6);
  mesh.castShadow = mesh.receiveShadow = true;
  root.add(mesh);
  // Vertices already live in joint space, so every inverse bind is identity.
  mesh.bind(new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())), new THREE.Matrix4());
  return mesh;
}
let rigid = null;
function rigidMaterial() {
  if (rigid) return rigid;
  rigid = new THREE.MeshStandardNodeMaterial({ vertexColors: true, metalness: 0 });
  rigid.roughnessNode = attribute('surf', 'float');
  rigid.emissiveNode = attribute('color', 'vec3').mul(lampLight(positionWorld, normalWorld)); // lamplit crowd at night
  rigid.userData.shared = true;
  return rigid;
}

/** Turn one finished prop into N instanced copies: draws stay constant. */
export function instanceProp(prop, placements) {
  prop.updateMatrixWorld(true);
  const group = new THREE.Group(); group.name = `${prop.name || 'prop'}-instances`;
  const at = placements.map(({ x, y = 0, z, yaw = 0, s = 1 }) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(s, s, s)));
  const m = new THREE.Matrix4();
  prop.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    const mesh = new THREE.InstancedMesh(o.geometry, o.material, at.length);
    at.forEach((q, i) => mesh.setMatrixAt(i, m.multiplyMatrices(q, o.matrixWorld)));
    mesh.castShadow = o.castShadow; mesh.receiveShadow = o.receiveShadow; mesh.name = o.name;
    mesh.computeBoundingSphere();
    group.add(mesh);
  });
  return group;
}

/** Keeps instanced meshes alive across course layouts. three.js ties compiled
 *  shaders to the individual InstancedMesh, so replacing one recompiles it;
 *  refilling one is just an upload. */
export function createInstancePool() {
  const pool = new Map();
  const padded = (a, cap) => {
    const array = new a.array.constructor(cap * a.itemSize); array.set(a.array.subarray(0, a.count * a.itemSize));
    return new THREE.InstancedBufferAttribute(array, a.itemSize);
  };
  const refill = (to, from) => { to.array.set(from.array.subarray(0, from.count * from.itemSize)); to.needsUpdate = true; };
  return {
    /** Swap every instanced mesh under `root` for its long-lived twin. */
    adopt(root) {
      const seen = new Map(), found = [];
      root.traverse((o) => { if (o.isInstancedMesh) found.push(o); });
      for (const next of found) {
        const base = `${next.parent.name}/${next.name}/${next.material.uuid}`, n = seen.get(base) ?? 0, key = `${base}/${n}`;
        seen.set(base, n + 1);
        const extra = Object.entries(next.geometry.attributes).filter(([, a]) => a.isInstancedBufferAttribute);
        let live = pool.get(key);
        if (live && live.instanceMatrix.count < next.count) { live.geometry.dispose(); live.dispose(); live = null; }
        if (live) {
          refill(live.instanceMatrix, next.instanceMatrix);
          for (const [name, a] of extra) refill(live.geometry.attributes[name], a);
        } else {
          const cap = Math.ceil(next.count * 1.6) + 8; // room for longer courses
          live = next;
          for (const [name, a] of extra) live.geometry.setAttribute(name, padded(a, cap));
          const count = next.count;
          live.instanceMatrix = padded(next.instanceMatrix, cap); live.count = count;
          pool.set(key, live);
        }
        live.count = next.count;
        const parent = next.parent;
        if (live !== next) { parent.remove(next); parent.add(live); live.boundingSphere = next.boundingSphere; }
      }
    },
  };
}
