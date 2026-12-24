// Keeps a big field affordable. A dressed racer is several skinned draws, twice
// more per shadow cascade; past a hundred racers the processor, not the GPU,
// runs out first. So in a crowd:
//   · every racer's shadow comes from one shared instanced draw of soft shapes
//     that follow his bones, hat and all;
//   · only racers near the lens keep the full rig (see setFar in mobu.js);
//   · only the leaders and the nearest racers wear a name tag.
import * as THREE from 'three/webgpu';

export const CROWD = { near: 14, nearPixels: 120, tags: 12, leaders: 3 };

// ---------------------------------------------------------------- shadows
/** One instanced caster for the whole page: replacing it would recompile. */
export function createCrowdShadow(capacity = 2048) {
  const material = new THREE.MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false });
  material.userData.shared = true;
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), material, capacity);
  mesh.name = 'crowd-shadow'; mesh.castShadow = true; mesh.receiveShadow = false; mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.count = 0; mesh.visible = false;
  let casters = [];
  const m = new THREE.Matrix4();
  // Runs inside the scene's own matrix pass, after the racers before it have
  // posed, so nothing is computed twice.
  mesh.updateMatrixWorld = () => {
    let n = 0;
    for (const { bone, local } of casters) { if (n === mesh.instanceMatrix.count) break; m.multiplyMatrices(bone.matrixWorld, local); mesh.setMatrixAt(n++, m); }
    mesh.count = n;
    if (n) { mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, n * 16); mesh.instanceMatrix.needsUpdate = true; }
  };
  return {
    mesh,
    set(scene, list) { casters = list; mesh.visible = list.length > 0; mesh.removeFromParent(); if (list.length) scene.add(mesh); },
  };
}

// ---------------------------------------------------------------- selection
/** Which racers deserve the full rig: the nearest few that are big on screen.
 *  Those already chosen are favoured a little, so nobody flickers at the edge. */
export function pickNear(items, limits = CROWD) {
  return new Set(items.filter((r) => r.pixels * (r.near ? 1.2 : 1) >= limits.nearPixels)
    .sort((a, b) => b.pixels * (b.near ? 1.15 : 1) - a.pixels * (a.near ? 1.15 : 1)).slice(0, limits.near).map((r) => r.id));
}
/** Which tags to show: leaders first, then the nearest, never one over another. */
export function pickTags(items, leaders, limits = CROWD) {
  const rank = (r) => { const i = leaders.indexOf(r.id); return i >= 0 && i < limits.leaders ? 1e6 - i : r.pixels * (r.tagged ? 1.25 : 1); };
  const taken = [], out = new Set();
  for (const r of items.filter((q) => q.onScreen).sort((a, b) => rank(b) - rank(a))) {
    if (out.size >= limits.tags) break;
    const { x, y, w, h } = r.tag;
    if (taken.some((t) => Math.abs(t.x - x) < (t.w + w) / 2 && Math.abs(t.y - y) < (t.h + h) / 2)) continue;
    taken.push(r.tag); out.add(r.id);
  }
  return out;
}

export function createCrowd() {
  let shadow = null, racers = [], due = 0;
  const v = new THREE.Vector3();
  return {
    /** Take charge of a field, or of nobody (an empty list lets go). */
    set(scene, list, { shadows }) {
      racers = list; due = 0;
      const casters = shadows ? list.flatMap((r) => r.character.shadowParts()) : [];
      if (casters.length) shadow ??= createCrowdShadow();
      if (casters.length > (shadow?.mesh.instanceMatrix.count ?? 0)) shadow = createCrowdShadow(casters.length);
      shadow?.set(scene, casters);
      for (const r of list) {
        if (shadows) r.group.traverse((o) => { if (o.isMesh) o.castShadow = false; });
        r.sprite.material.opacity = 0; r.sprite.visible = false; r.near = null; r.far = false; r.tagged = false;
      }
    },
    update(now, dt, camera, width, height, leaders) {
      if (!racers.length) return;
      if (now >= due || now < due - 1) {
        due = now + 0.15;
        camera.updateMatrixWorld();
        const focal = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
        const items = racers.map((r) => {
          v.copy(r.group.position); v.y += r.sprite.position.y;
          const k = focal / Math.max(0.1, camera.position.distanceTo(v)); v.project(camera);
          const onScreen = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
          return { id: r.id, near: r.near, tagged: r.tagged, pixels: onScreen || r.near === null ? k * 1.9 : k * 0.4, onScreen, tag: { x: v.x * width / 2, y: v.y * height / 2, w: r.sprite.scale.x * k, h: r.sprite.scale.y * k } };
        });
        const near = pickNear(items), tags = pickTags(items, leaders);
        for (const r of racers) {
          r.near = near.has(r.id); r.tagged = tags.has(r.id);
        }
      }
      // The first time a racer goes far his light version has to be built: a few
      // per frame, so creating a big race does not stall.
      const until = performance.now() + 3;
      for (const r of racers) if (r.near !== null && r.far !== !r.near) { r.far = !r.near; r.character.setFar(r.far); if (performance.now() > until) break; }
      for (const { sprite, tagged } of racers) {
        const o = THREE.MathUtils.clamp(sprite.material.opacity + (tagged ? 1 : -1) * dt * 5, 0, 1);
        sprite.material.opacity = o; sprite.visible = o > 0.02;
      }
    },
  };
}
