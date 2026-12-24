// World studio: view one asset under the real engine and any time of day.
//   /world-lab.html?module=/js/world/props.js&item=house&time=16.5&yaw=30&dist=9&height=2.5&look=1.2&q=balanced
// A module takes part by exporting LAB = { name: () => Object3D | { group, animate(t) } }.
import * as THREE from 'three/webgpu';
import { createEngine } from './engine/pipeline.js';
import { createDaylight, localHour } from './engine/daylight.js';
import { season } from './engine/season.js';
import { pbr } from './engine/textures.js';

const P = new URLSearchParams(location.search);
const num = (k, d) => (P.has(k) ? Number(P.get(k)) : d);
if (P.has('winter')) season.winter = true;
const engine = await createEngine({ trackTimestamp: P.has('gpu') });
const course = P.has('course') ? (await import('./world/course.js')).createCourse({ trackScale: num('course', 1), raceType: P.has('lake') ? 'lake' : 'mobu', renderer: engine.renderer, hour: num('time', localHour()) }) : null;
const scene = course ? course.scene : new THREE.Scene();
const camera = new THREE.PerspectiveCamera(num('fov', 35), innerWidth / innerHeight, 0.1, 2000);
const day = course ? course.day : createDaylight(scene, engine.renderer);
if (!course) day.setHour(num('time', localHour()));
if (!course && !P.has('nofloor')) {
  const g = pbr(P.get('floor') || (season.winter ? 'snow' : 'grass'));
  const geo = new THREE.PlaneGeometry(400, 400); geo.attributes.uv.array.forEach((v, i, a) => { a[i] = v * 130; });
  const floor = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: g.map, normalMap: g.normalMap, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
}
const items = [];
if (P.has('module')) {
  const mod = await import(P.get('module'));
  const names = (P.get('item') || Object.keys(mod.LAB)[0]).split(',');
  const gap = num('gap', 4);
  for (const [i, name] of names.entries()) {
    const r = await mod.LAB[name]();
    const item = r.isObject3D ? { group: r } : r;
    item.group.position.x += (i - (names.length - 1) / 2) * gap;
    scene.add(item.group); items.push(item); if (P.has('lake')) item.group.position.z += num('z', 0);
  }
  document.querySelector('#bar').textContent = `${names.join(', ')} · ${Object.keys(mod.LAB).join(' ')}`;
}
let yaw = num('yaw', 30) * Math.PI / 180, dist = num('dist', 9), height = num('height', 2.5);
addEventListener('pointermove', (e) => { if (e.buttons) { yaw -= e.movementX * 0.006; height = Math.max(0.2, height + e.movementY * 0.03); } });
addEventListener('wheel', (e) => { dist = Math.max(1, dist * (1 + e.deltaY * 0.001)); }, { passive: true });
function size() { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); engine.setSize(innerWidth, innerHeight); }
addEventListener('resize', size); size();
engine.setScene(scene, camera);
engine.setQuality(P.get('q') || 'balanced');
course?.setDetail(P.get('q') || 'balanced');
if (P.has('scale')) engine.setScale(num('scale', 1));
let frames = 0;
engine.renderer.setAnimationLoop((ms) => {
  const t = P.has('freeze') ? num('freeze', 0) : ms / 1000;
  camera.position.set(num('x', 0) + Math.sin(yaw) * dist, height, num('z', 0) + Math.cos(yaw) * dist);
  camera.lookAt(num('x', 0), num('look', 1.2), num('z', 0));
  course?.animate(t, camera);
  for (const i of items) i.animate?.(t);
  engine.render();
  window.__frames = ++frames;
  if (P.has('gpu') && frames % 10 === 0) engine.renderer.resolveTimestampsAsync('render').then((v) => { if (frames > 60) (window.__gpu ??= []).push(engine.renderer.info.render.timestamp); });
});
window.__lab = { engine, course, scene, camera, day, THREE, stats: () => ({ draws: engine.renderer.info.render.drawCalls, tris: engine.renderer.info.render.triangles, frames }) };
