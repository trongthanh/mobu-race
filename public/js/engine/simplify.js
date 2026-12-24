// Vertex clustering: collapse a mesh onto a grid for viewing from afar. Vertices
// only merge with neighbours of the same colour and bone, so stripes, lips and
// limbs keep their edges.
import * as THREE from 'three';

/** @param parts [{ pos, nor, col, surf, surfSize, si, sw, idx, cell }] plain arrays;
 *  cell is the grid size, or a function giving it for a bone index */
export function clusterMesh(parts) {
  const pos = [], nor = [], col = [], surf = [], si = [], sw = [], idx = [];
  let surfSize = 1;
  for (const p of parts) {
    surfSize = p.surfSize ?? 1;
    const n = p.pos.length / 3, cells = new Map(), to = new Uint32Array(n), base = pos.length / 3, first = [], sum = [];
    for (let i = 0; i < n; i++) {
      const hue = (k) => Math.round(Math.min(3, p.col[i * 3 + k]) * 12);
      let heavy = 0; for (let k = 1; k < 4; k++) if (p.sw[i * 4 + k] > p.sw[i * 4 + heavy]) heavy = k;
      const cell = typeof p.cell === 'function' ? p.cell(p.si[i * 4 + heavy]) : p.cell, q = (k) => Math.round(p.pos[i * 3 + k] / cell);
      const key = `${q(0)},${q(1)},${q(2)},${hue(0)},${hue(1)},${hue(2)},${p.si[i * 4 + heavy]}`;
      let id = cells.get(key);
      if (id === undefined) { id = first.length; cells.set(key, id); first.push(i); sum.push([0, 0, 0, 0, 0, 0, 0]); }
      const s = sum[id]; for (let k = 0; k < 3; k++) { s[k] += p.pos[i * 3 + k]; s[k + 3] += p.nor[i * 3 + k]; } s[6]++;
      to[i] = id;
    }
    first.forEach((i, id) => {
      const s = sum[id], l = Math.hypot(s[3], s[4], s[5]), flat = l < 0.2 * s[6];
      pos.push(s[0] / s[6], s[1] / s[6], s[2] / s[6]);
      for (let k = 0; k < 3; k++) { nor.push(flat ? p.nor[i * 3 + k] : s[k + 3] / l); col.push(p.col[i * 3 + k]); }
      for (let k = 0; k < surfSize; k++) surf.push(p.surf[i * surfSize + k]);
      for (let k = 0; k < 4; k++) { si.push(p.si[i * 4 + k]); sw.push(p.sw[i * 4 + k]); }
    });
    const seen = new Set();
    for (let i = 0; i < p.idx.length; i += 3) {
      const a = to[p.idx[i]], b = to[p.idx[i + 1]], c = to[p.idx[i + 2]]; if (a === b || b === c || a === c) continue;
      const lo = Math.min(a, b, c), turn = lo === a ? [a, b, c] : lo === b ? [b, c, a] : [c, a, b], key = turn.join();
      if (seen.has(key)) continue; seen.add(key); idx.push(base + a, base + b, base + c);
    }
  }
  return { pos, nor, col, surf, surfSize, si, sw, idx };
}

export function meshGeometry(meshes) {
  const g = new THREE.BufferGeometry(), all = (k) => (meshes.length === 1 ? meshes[0][k] : meshes.flatMap((m) => m[k]));
  g.setAttribute('position', new THREE.Float32BufferAttribute(all('pos'), 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(all('nor'), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(all('col'), 3)); g.setAttribute('surf', new THREE.Float32BufferAttribute(all('surf'), meshes[0].surfSize));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(all('si'), 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(all('sw'), 4));
  let base = 0; const idx = []; for (const m of meshes) { for (const i of m.idx) idx.push(base + i); base += m.pos.length / 3; }
  g.setIndex(idx); return g;
}
