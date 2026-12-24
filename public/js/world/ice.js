// The frozen lake: black ice with fractures hanging at different depths, swept
// clear on the racing line and dusted with snow elsewhere, scored by every skate.
import * as THREE from 'three/webgpu';
import {
  uniform, texture, vec2, vec3, vec4, float, mix, smoothstep, clamp, max, abs, mod, floor, step, dot, length, normalize, reflect, pow,
  positionWorld, cameraPosition, cameraViewMatrix,
} from 'three/tsl';
import { dayUniforms } from '../engine/daylight.js';
import { noise, courseCoords, lampLight } from '../engine/tsl.js';
import { snowfield } from './snow.js';
import { LAKE_LEVEL, marchReflection, skyProbe } from './water.js';

/** Tileable fractures. R: long cracks, G: the fine web beside them, B: old skate arcs. */
function fractureTexture() {
  const S = 1024;
  if (typeof document === 'undefined') return new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = S;
  const g = canvas.getContext('2d'); let s = 91; const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
  const line = (pts, width, style) => { // drawn nine times, so that it wraps
    g.strokeStyle = style; g.lineWidth = width;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x + ox, y + oy) : g.moveTo(x + ox, y + oy))); g.stroke(); }
  };
  const crack = (x, y, a, length, width, depth) => {
    const pts = [[x, y]];
    for (let l = 0; l < length; l += 14) {
      a += (rnd() - 0.5) * 0.34; x += Math.cos(a) * 14; y += Math.sin(a) * 14; pts.push([x, y]);
      if (depth < 2 && rnd() < 0.10) crack(x, y, a + (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.8), length * (0.2 + rnd() * 0.3), width * 0.6, depth + 1);
    }
    const main = depth === 0;
    line(pts, width * 5, main ? 'rgba(42,0,0,1)' : 'rgba(0,30,0,1)'); // the bruised band beside it
    line(pts, width, main ? 'rgba(255,60,0,1)' : 'rgba(70,190,0,1)');
  };
  for (let i = 0; i < 7; i++) crack(rnd() * S, rnd() * S, rnd() * 6.3, 500 + rnd() * 500, 2.6, 0);
  for (let i = 0; i < 26; i++) crack(rnd() * S, rnd() * S, rnd() * 6.3, 80 + rnd() * 200, 1.3, 1);
  for (let i = 0; i < 110; i++) { // arcs
    const a0 = rnd() * 6.3, r = 160 + rnd() * 500, x = rnd() * S, y = rnd() * S, sweep = 0.25 + rnd() * 0.5;
    line(Array.from({ length: 14 }, (_, k) => { const a = a0 + sweep * k / 13; return [x + Math.cos(a) * r, y + Math.sin(a) * r]; }), 1.3, `rgba(0,0,${90 + Math.floor(rnd() * 130)},1)`);
  }
  const t = new THREE.CanvasTexture(canvas); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.userData = { shared: true };
  return t;
}

export function createIce({ marks }) {
  const marches = uniform(17, 'int'), cracks = fractureTexture();
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, metalness: 0 }); m.depthWrite = true;
  const p = positionWorld.xz.toVar('iceAt'), eye = cameraPosition.sub(positionWorld), dist = length(eye).toVar(), V = eye.div(dist).toVar();
  const near = smoothstep(60, 8, dist).toVar(), far = smoothstep(10, 90, dist);
  const macro = noise(p.mul(0.013)).toVar(), meso = noise(p.mul(0.075)).toVar(), fine = noise(p.mul(0.53)).toVar();
  const c = courseCoords(p).toVar(), d = abs(c.x);

  // --- where the snow still lies: everywhere but the swept course, and in wisps there
  const swept = smoothstep(5.35, 4.70, d.add(meso.a.sub(0.5).mul(0.9))).toVar();
  const lying = smoothstep(0.45, 0.62, macro.r.mul(0.45).add(meso.g.mul(0.40)).add(fine.r.mul(0.15)).add(smoothstep(4.6, 6.4, c.x).mul(0.35)));
  const wisps = noise(vec2(p.x.mul(0.05).add(p.y.mul(0.03)), p.y.mul(0.24).sub(p.x.mul(0.14)))).b; // blown streaks
  const dust = mix(lying, smoothstep(0.60, 0.92, wisps.mul(0.7).add(fine.g.mul(0.3))).mul(0.55), swept).toVar();
  const field = snowfield(p, near);

  // --- into the ice: the deeper a flaw lies, the more it slides against the surface
  const slide = V.xz.div(V.y.max(0.22)).negate();
  const layer = (depth, scale, turn) => { const q = p.add(slide.mul(depth)); return texture(cracks, vec2(q.x.mul(turn).add(q.y.mul(0.6)), q.y.mul(turn).sub(q.x.mul(0.6))).mul(scale)); };
  const top = texture(cracks, p.mul(0.085)), mid = layer(0.10, 0.071, 0.8), low = layer(0.30, 0.049, 0.8);
  const shards = top.r.add(top.g.mul(0.6)).add(mid.r.mul(0.55)).add(mid.g.mul(0.35)).add(low.r.mul(0.28)).mul(mix(0.35, 1, near)).clamp(0, 1);
  const bubbles = smoothstep(0.70, 0.80, noise(p.add(slide.mul(0.16)).mul(0.9)).a.mul(noise(p.add(slide.mul(0.16)).mul(0.21)).b).mul(1.55)).mul(0.35).mul(near);
  const thickness = noise(p.add(slide.mul(0.4)).mul(0.035)).g;
  const deep = mix(vec3(0.010, 0.048, 0.075), vec3(0.060, 0.185, 0.235), smoothstep(0.25, 0.8, thickness)).toVar();
  // --- skates: what this race has cut, and what older ones left
  const cut = marks.sample(p).mul(smoothstep(40, 20, dist)).toVar(), scored = max(cut, top.b.mul(0.24).mul(near)).toVar();
  const white = clamp(shards.mul(0.72).add(bubbles).add(scored.mul(0.85)), 0, 1).toVar();
  // --- lines sprayed under a skin of ice
  const onLine = smoothstep(0.42, 0.40, abs(p.x)).mul(step(0, p.y)).mul(smoothstep(4.82, 4.80, d));
  const check = mod(floor(p.x.div(0.4)).add(floor(c.x.div(0.4))), 2);
  const edge = smoothstep(0.075, 0.05, abs(d.sub(4.50))), blue = vec3(0.03, 0.20, 0.55), red = vec3(0.62, 0.05, 0.06);
  const mid2 = smoothstep(0.045, 0.03, abs(c.x)).mul(step(0.42, abs(p.x).add(step(p.y, 0)))); // a red centre line, broken into dashes
  const dashes = step(0.5, mod(c.y.div(3), 1));
  const painted = mix(mix(mix(deep, blue, edge.mul(0.72)), red, mid2.mul(dashes).mul(0.42)), mix(vec3(0.02, 0.03, 0.05), vec3(0.78, 0.84, 0.90), check), onLine.mul(0.86));

  const iced = mix(painted, vec3(0.66, 0.78, 0.86), white.mul(0.80));
  const col = mix(iced, field.col, dust).toVar();
  const skin = vec3(noise(p.mul(0.19)).r.sub(0.5), 0, noise(p.mul(0.23)).g.sub(0.5)).mul(0.035).add(vec3(fine.r.sub(0.5), 0, fine.g.sub(0.5)).mul(0.012).mul(near)); // ice is never quite flat
  const N = normalize(vec3(0, 1, 0).add(skin)).toVar('iceNormal');
  m.colorNode = vec4(col, 1);
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(vec3(0, 1, 0).add(mix(skin, field.bend, dust))), 0)).xyz);
  m.roughnessNode = float(0.92); // the polish is all in the mirror below

  // --- the mirror
  const r0 = reflect(V.negate(), normalize(mix(N, vec3(0, 1, 0), far.mul(0.6)))), R = normalize(vec3(r0.x, abs(r0.y).max(0.015), r0.z)).toVar('iceMirror');
  const seen = marchReflection(R, marches).toVar('iceSeen'), probe = skyProbe(R, mix(0.10, 0.25, far));
  const light = float(1).sub(dayUniforms.night);
  const woods = smoothstep(0.15, 0.03, R.y.add(noise(vec2(R.x, R.z).mul(0.9)).g.sub(0.5).mul(0.11)));
  const heavens = mix(probe.node.min(3.2), vec3(0.32, 0.37, 0.43).mul(vec3(dayUniforms.haze)).mul(light.mul(0.75).add(0.25)), woods.mul(0.75));
  const glare = pow(max(dot(R, dayUniforms.sunDir), 0), 900).mul(light).mul(9).mul(float(1).sub(woods));
  const mirrored = mix(heavens.add(vec3(dayUniforms.sunColor).mul(glare)), seen.rgb, seen.a);
  const fresnel = float(0.045).add(float(0.955).mul(float(1).sub(max(dot(V, N), 0)).pow(5))).mul(mix(1, 0.75, far));
  const polish = fresnel.mul(float(1).sub(dust.mul(0.97))).mul(float(1).sub(white.mul(0.55))).toVar();
  const within = deep.mul(vec3(dayUniforms.haze)).mul(0.55).mul(float(1).sub(dust)).mul(light.mul(0.9).add(0.1)); // daylight coming back out of the ice
  m.emissiveNode = mirrored.mul(polish).add(within).add(col.mul(vec3(dayUniforms.haze)).mul(0.05).mul(dust))
    .add(vec3(dayUniforms.sunColor).mul(field.glint).mul(dust).mul(1.5)).add(col.mul(lampLight(positionWorld, vec3(0, 1, 0))).mul(0.8));

  const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 128).rotateX(-Math.PI / 2), m);
  mesh.name = 'ice'; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.position.y = LAKE_LEVEL; mesh.renderOrder = -1;
  return {
    mesh,
    place(rx, rz) { mesh.scale.set(rx, 1, rz); },
    setEnvironment: probe.set,
    setDetail(q) { marches.value = { cinematic: 24, balanced: 17, speed: 11 }[q] ?? 17; },
  };
}

/** The farm pond, frozen over: the same ice without the mirror's cost. */
export function frozenPondMaterial(course) {
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, metalness: 0 });
  const p = positionWorld.xz, e = length(p.sub(course.pond.xy).div(course.pond.zw)), near = float(0.7);
  const field = snowfield(p, near), dust = smoothstep(0.46, 0.62, noise(p.mul(0.09)).g.mul(0.6).add(noise(p.mul(0.5)).r.mul(0.4)).add(smoothstep(0.75, 1.05, e).mul(0.4)));
  const flaw = texture(fractureTexture(), p.mul(0.11));
  m.colorNode = vec4(mix(mix(vec3(0.03, 0.10, 0.14), vec3(0.62, 0.74, 0.82), flaw.r.mul(0.7).add(flaw.g.mul(0.4)).add(flaw.b.mul(0.25)).clamp(0, 1)), field.col, dust), 1);
  m.roughnessNode = mix(0.10, 0.9, dust); m.opacityNode = smoothstep(1.13, 1.02, e); m.envMapIntensity = 1.2;
  return m;
}
