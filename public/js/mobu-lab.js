import * as THREE from 'three/webgpu';
import { costumeFromSeed } from './costumes.js';

// Preview the alternate racer with /mobu-lab.html?model=experimental.
const { createMobu, EXPRESSIONS } = new URLSearchParams(location.search).get('model') === 'experimental'
  ? await import('./mobu-racer.js')
  : await import('./mobu.js');

const viewport = document.querySelector('#viewport');
const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1;
viewport.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xfaf7ef);
const camera = new THREE.PerspectiveCamera(25, 1, 0.1, 50);
camera.position.set(0, 1.65, 7.4);
camera.lookAt(0, 0.98, 0);
scene.add(new THREE.HemisphereLight(0xffffff, 0xffe5b3, 1.75));
const key = new THREE.DirectionalLight(0xfff6e3, 2.8);
key.position.set(-2, 5, 6);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -3, right: 3, top: 4, bottom: -3 });
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.025;
key.shadow.radius = 6;
key.shadow.intensity = 0.48;
scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.65);
fill.position.set(3, 2, -3);
scene.add(fill);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ color: 0x8b7050, opacity: 0.14 }));
floor.rotation.x = -Math.PI / 2;
floor.position.y = 0.048;
floor.receiveShadow = true;
scene.add(floor);
const mobu = createMobu();
scene.add(mobu.group);
const pose = document.querySelector('#pose');
const smile = document.querySelector('#smile');
const yaw = document.querySelector('#yaw');
const face = document.querySelector('#face');
for (const name of Object.keys(EXPRESSIONS)) face.add(new Option(name[0].toUpperCase() + name.slice(1), name));
face.addEventListener('change', () => mobu.setExpression(face.value || null));
smile.addEventListener('input', () => {
  mobu.setSmile(Number(smile.value));
  document.querySelector('#smile-value').textContent = `${Math.round(Number(smile.value) * 100)}%`;
});
const canvas = renderer.domElement;
const defaultPitch = Math.atan2(1.65 - 1.04, 6.5);
let pitch = defaultPitch;
let drag = null;

function updateView() {
  const radius = Math.hypot(6.5, 0.61) * Math.max(1, 4.95 / (6.5 * camera.aspect));
  camera.position.set(0, 1.04 + radius * Math.sin(pitch), radius * Math.cos(pitch));
  camera.lookAt(0, 1.04, 0);
}

canvas.addEventListener('pointerdown', event => {
  if (drag || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw: Number(yaw.value), pitch };
});
canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const degrees = drag.yaw + (event.clientX - drag.x) * 0.5;
  yaw.value = ((degrees + 180) % 360 + 360) % 360 - 180;
  pitch = THREE.MathUtils.clamp(drag.pitch + (event.clientY - drag.y) * 0.008, -1.55, 1.55);
  updateView();
});
canvas.addEventListener('lostpointercapture', event => {
  if (drag?.id === event.pointerId) drag = null;
});
document.querySelectorAll('[data-yaw]').forEach(button => button.addEventListener('click', () => {
  yaw.value = button.dataset.yaw;
  pitch = defaultPitch;
  updateView();
}));
document.querySelector('#outfit').addEventListener('change', (event) => {
  const id = event.target.value;
  mobu.setCostume(id === 'seeded' ? costumeFromSeed(423) : { pants: [id, 0] });
});
new ResizeObserver(() => {
  const { width, height } = viewport.getBoundingClientRect();
  renderer.setSize(width, height);
  camera.aspect = width / height;
  updateView();
  camera.updateProjectionMatrix();
}).observe(viewport);
renderer.setAnimationLoop((ms) => {
  mobu.setHeading(Number(yaw.value) * Math.PI / 180);
  mobu.setCelebrating(pose.value === 'celebrate');
  mobu.animate(pose.value === 'rest' ? 1 : ms / 1000, pose.value === 'run' ? 1 : 0, { ready: pose.value === 'ready', still: pose.value === 'rest' });
  renderer.render(scene, camera);
});
