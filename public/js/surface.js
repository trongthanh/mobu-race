// Shared surface sampling: water geometry, buoyancy and wake heights use the
// same waves and clock. Cosmetic motion never changes authoritative progress.
import * as THREE from 'three';
import { season } from './engine/season.js';

/** Travelling waves: [x wavenumber, z wavenumber, angular speed, amplitude].
 *  The photoreal lake evaluates the same table on the GPU. */
export const WAVES = [[0.62, 0.28, 1.65, 0.025], [-0.34, 0.81, 1.2, 0.016], [1.7, 1.1, 2.4, 0.006]];
/** Mean height of the stylised lake, which lies on top of its valley floor. */
export const WATER_LEVEL = 0.16;

export function waterAt(x, z, t, level = WATER_LEVEL) {
  let height = level, dx = 0, dz = 0;
  if (season.winter) return { height, dx, dz }; // frozen
  for (const [kx, kz, speed, amp] of WAVES) {
    const a = x * kx + z * kz - t * speed, slope = amp * Math.cos(a);
    height += amp * Math.sin(a); dx += slope * kx; dz += slope * kz;
  }
  return { height, dx, dz };
}

export function createLakeGeometry(a, b) {
  const positions = [], indices = [];
  const rings = 40, segments = 128;
  for (let r = 0; r <= rings; r++) {
    for (let j = 0; j <= segments; j++) {
      const angle = j / segments * Math.PI * 2;
      // Local XY, rotated onto world XZ by the course mesh.
      positions.push(a * r / rings * Math.sin(angle), b * r / rings * Math.cos(angle), 0);
      if (r && j) {
        const k = r * (segments + 1) + j;
        indices.push(k, k - 1, k - segments - 1, k - 1, k - segments - 2, k - segments - 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // The animated surface remains in this conservative bound.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.max(a, b) + 1);
  return geometry;
}

// Fixed-size, world-space effect pool. Trails stay where they were shed, rather
// than rotating with a duck or dragging a dust cloud around a corner.
export function createSurfaceTrail(scene, lake, seed) {
  const count = lake ? 18 : 14;
  const geometry = lake
    ? new THREE.RingGeometry(0.92, 1, 20, 1, Math.PI * 0.08, Math.PI * 0.84)
    : new THREE.IcosahedronGeometry(1, 0);
  const particles = Array.from({ length: count }, () => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color: season.winter ? 0xf4f9ff : lake ? 0xd7f6ed : 0xc7a477, transparent: true, opacity: 0, depthWrite: false,
      side: THREE.DoubleSide,
    }));
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, born: -Infinity, speed: 0, side: 1 };
  });
  let cursor = 0, lastEmit = -Infinity, lastTime = null;
  function update(t, position, heading, speed, phase = 0) {
    if (lastTime !== null && (t < lastTime || t - lastTime > 0.5)) {
      for (const p of particles) p.born = -Infinity;
      lastEmit = t;
    }
    lastTime = t;
    const interval = lake ? 0.105 : 0.14;
    if (speed > 0.2 && t - lastEmit >= interval) {
      const p = particles[cursor++ % count];
      p.born = t; p.speed = Math.min(speed, 14);
      p.side = Math.sin(phase) >= 0 ? 1 : -1;
      const behind = lake ? 0.65 : 0.12;
      p.mesh.position.set(position.x - Math.sin(heading) * behind + Math.cos(heading) * p.side * (lake ? 0 : 0.22),
        lake ? waterAt(position.x, position.z, t).height + 0.012 : 0.08,
        position.z - Math.cos(heading) * behind - Math.sin(heading) * p.side * (lake ? 0 : 0.22));
      p.mesh.rotation.set(lake ? -Math.PI / 2 : 0, 0, lake ? -heading : seed + cursor);
      lastEmit = t;
    }
    for (const p of particles) {
      const age = t - p.born, life = lake ? 1.8 : 0.7;
      p.mesh.visible = age >= 0 && age < life;
      if (!p.mesh.visible) continue;
      const k = age / life;
      if (lake) {
        p.mesh.position.y = waterAt(p.mesh.position.x, p.mesh.position.z, t).height + 0.014;
        p.mesh.scale.set(0.65 + age * 0.65, 0.5 + age * (0.7 + p.speed * 0.07), 1);
      } else {
        p.mesh.position.y = 0.08 + age * 0.38;
        p.mesh.scale.setScalar(0.045 + k * 0.2);
      }
      p.mesh.material.opacity = (lake ? 0.3 : 0.22) * (1 - k) ** 2 * Math.min(1, p.speed / 2);
    }
  }
  function dispose() {
    geometry.dispose();
    for (const p of particles) { scene.remove(p.mesh); p.mesh.material.dispose(); }
  }
  return { update, dispose };
}
