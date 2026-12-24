import * as T from 'three';
import { applyCostume } from './costumes.js';
import { createCarriedLantern } from './lanterns.js';

const { sin, cos, PI, sqrt, exp, abs } = Math;
const clamp = x => T.MathUtils.clamp(x, 0, 1);
const smooth = T.MathUtils.smoothstep;

// Corner lift, opening, width, eye height, tilt, closed-eye arc.
export const EXPRESSIONS = {
  content:    [0.31, 0,    1,    1,    0,     0],
  delighted:  [0.36, 0.17, 1,    1.05, 0,     0],
  surprised:  [0.04, 0.27, 0.81, 1.32, 0,     0],
  determined: [0.2,  0,    0.98, 0.83, 0.23,  0],
  worried:    [0.01, 0.1,  0.92, 1.17, -0.28, 0],
  laughing:   [0.33, 0.245, 1,    1,    0,     1],
  sleepy:     [0.16, 0,    0.96, 1,    0,    -1],
  sad:        [-0.1, 0,    0.94, 1.08, -0.36, 0],
};

function node(parent, x = 0, y = 0, z = 0) {
  const n = new T.Group();
  parent.add(n);
  n.position.set(x, y, z);
  return n;
}

function mesh(parent, geometry, material) {
  const m = new T.Mesh(geometry, material);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}

// Closed transverse rings. Wrap the indices so the normals meet at the back.
function sweep(rows, sides, point) {
  const g = new T.BufferGeometry(), vertices = [], indices = [];
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j < sides; j++) {
      vertices.push(...point(i / rows, j * 2 * PI / sides));
      if (!i) continue;
      const a = i * sides + j, b = i * sides + (j + 1) % sides;
      indices.push(a - sides, a, b, a - sides, b, b - sides);
    }
  }
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Sweep the whole cheek-to-cheek silhouette. The front folds inward along
// a short arc, with extra samples inside the fold to expose the oral cavity.
function lipsGeometry(lod) {
  const colors = [], orange = new T.Color(0xff6000), inside = new T.Color(0x790e13);
  function shape(lift, gap, width, paint = false) {
    return sweep(lod ? 32 : 64, lod ? 40 : 80, (u, angle) => {
      const x = sin((u - 0.5) * PI), r = sqrt(1 - abs(x)**3.4);
      const a = angle > PI ? angle - 2*PI : angle;
      const theta = a - 0.86*sin(a);
      const h = sin(theta);
      const reach = 1 - smooth(abs(x), 0.69, 0.81);
      const fold = abs(a) < PI/2 ? reach * exp(-((h / 0.235) ** 2)) : 0;
      // Keep the corners full. The crease can bend more than the outer
      // contour, so a happy face doesn't pull the chin into a point.
      const lower = smooth(-h, 0, 0.9);
      const bend = x*x*(1.65 - 0.65*x*x);
      const aperture = width < 0.85 ? 0.47 : 0.74;
      const opening = gap * Math.max(0, 1 - (x / aperture)**2)**1.5;
      // Stretch the crease within a rounded cross-section. Fade linearly
      // towards each pole so the lower contour never folds back on itself.
      const split = Math.tanh(h*24) * (1 - abs(h));
      const y = 2.105 + lift * bend * (1 - 0.38*lower)
        + r*(0.465*h + 0.045*(1 - abs(h)))
        + opening*(0.5*split - 0.075*(1 - abs(h)));
      // Both rolls share one depth envelope, with a shallow inset at the seam.
      const z = 0.815 - 0.345*x*x + r*(0.455*cos(theta) - 0.055*fold);
      if (paint) colors.push(...orange.clone().lerp(inside, reach * smooth(fold, 0.96, 1)).toArray());
      return [1.16*x*width, y, z];
    });
  }
  const g = shape(...EXPRESSIONS.content.slice(0, 3), true);
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  g.morphAttributes.position = [];
  g.morphAttributes.normal = [];
  for (const [name, values] of Object.entries(EXPRESSIONS)) {
    const target = shape(...values.slice(0, 3));
    for (const key of ['position', 'normal']) {
      target.attributes[key].name = name;
      g.morphAttributes[key].push(target.attributes[key]);
    }
  }
  return g;
}

function flipper(side, lod) {
  // The upper edge dips before rounding back up into the mitten.
  return sweep(lod ? 16 : 32, lod ? 16 : 32, (u, a) => {
    const t = sin(PI*(u-0.5)), radius = sqrt(1-t*t);
    const rise = 0.19*smooth(t, 0, 1) + 0.09*smooth(-t, 0, 1);
    return [side*(0.304 + 0.48*t), rise - 0.055 + radius*0.30*sin(a), side*radius*0.32*cos(a)];
  });
}

const shapes = new Map();
function geometryFor(lod) {
  if (!shapes.has(lod)) {
    const sphere = new T.SphereGeometry(1, lod ? 20 : 48, lod ? 14 : 32);
    const torso = sphere.clone(), foot = sphere.clone();
    for (const g of [torso, foot]) {
      const p = g.attributes.position;
      for (let i=0; i<p.count; i++) {
        const y = p.getY(i);
        if (g === torso && y < 0) p.setY(i, y*0.42);
        if (g === foot) p.setY(i, Math.sign(y)*abs(y)**0.63);
      }
      g.computeVertexNormals();
    }
    const eyelid = sweep(16, 8, (u, a) => {
      const x = sin(PI*(u-0.5)), radius = 0.021*sqrt(1-x**6);
      return [0.081*x, 0.026 - 0.047*x*x + radius*sin(a), radius*cos(a)];
    });
    shapes.set(lod, { eyelid, sphere, torso, foot, lips:lipsGeometry(lod), arms:[flipper(-1,lod),flipper(1,lod)] });
  }
  return shapes.get(lod);
}

export function createMobu({ costume, lod = 0, lanternSeed } = {}) {
  const group = new T.Group(), root = node(group, 0, 0.05);
  root.scale.setScalar(0.54);
  const body = node(root), headPivot = node(body, 0, 2.22), head = node(headPivot, 0, -2.22);
  const skin = new T.MeshStandardMaterial({ color: 0xffc313, roughness: 0.52 });
  const black = new T.MeshStandardMaterial({ color: 0x241c21, roughness: 0.4 });
  const geometry = geometryFor(lod);
  function oval(parent, material, x, y, z, w, h, d, shape = geometry.sphere) {
    const m = mesh(parent, shape, material);
    m.position.set(x,y,z);
    m.scale.set(w,h,d);
    return m;
  }
  oval(body, skin, 0, 1.24, 0, 1.035, 1.14, 1.025, geometry.torso);
  oval(head, skin, 0, 2.59, 0, 0.89, 0.87, 0.87);
  const tufts = node(head);
  for (const s of [-1,0,1]) {
    oval(tufts, black, s*0.26, 3.52-abs(s)*0.075, 0, 0.114, 0.23, 0.118).rotation.z = -s*0.29;
  }
  const lips = mesh(head, geometry.lips, new T.MeshStandardMaterial({ vertexColors:true, roughness:0.47 }));
  const attach = { hips:node(body), chest:node(body), head:node(head), face:node(head, 0, 0, 0.145) };
  const parts = { lips, tufts };
  const shine = new T.MeshBasicMaterial({ color: 0xfff5da });
  const limbs = [-1,1].map(s => {
    const socket = node(head, s*0.207, 2.81, 0.819);
    socket.rotation.y = s*0.23;
    const eye = oval(socket, black, 0, 0, 0, 0.064, 0.067, 0.053);
    const glint = oval(eye, shine, -0.27, 0.36, 0.88, 0.19, 0.19, 0.1);
    glint.castShadow = glint.receiveShadow = false;
    const lid = mesh(socket, geometry.eyelid, black);
    lid.position.z = 0.024;
    const arm = node(body, s*0.72, 1.73);
    mesh(arm, geometry.arms[(s+1)/2], skin);
    const hand = node(arm, s*0.62, 0.08, 0);
    const suffix = s > 0 ? 'R' : 'L';
    parts['arm'+suffix] = arm;
    parts['hand'+suffix] = hand;
    const foot = oval(root, skin, s*0.47, 0.32, 0.035, 0.424, 0.32, 0.54, geometry.foot);
    return { s, eye, lid, arm, foot };
  });
  parts.feet = limbs.map(limb => limb.foot);
  const rig = { attach, parts, root, lod };
  const setCostume = spec => applyCostume(rig, spec);
  setCostume(costume);
  const carrier = lanternSeed == null ? null : createCarriedLantern(lanternSeed);
  if (carrier) parts.handR.add(carrier.group);
  let cheering = false, face = null, smile = 0;
  function animate(t, speed = 0, motion = {}) {
    const run = clamp(speed), phase = motion.phase ?? 0;
    const beat = (motion.distance == null ? t*13 : motion.distance*4.6) + phase;
    const stride = run*sin(beat), breath = sin(t*3 + phase);
    const jump = cheering ? 0.38*Math.max(0,sin(t*9)) : 0;
    const bounce = jump + run*0.095*cos(beat)**2;
    body.position.y = bounce + 0.014*breath - (motion.ready ? 0.09 : 0);
    body.rotation.z = -(motion.turn || 0)*0.5 + (cheering ? 0.09*sin(t*9) : stride*0.035);
    body.rotation.x = motion.ready ? 0.17 : run*0.09;
    headPivot.rotation.x = -body.rotation.x*0.8 + 0.022*breath;
    headPivot.rotation.y = -stride*0.09;
    const auto = cheering ? 'delighted' : motion.ready ? 'determined'
      : motion.mood === 'behind' ? 'worried' : motion.mood === 'lead' ? 'delighted'
      : run ? 'determined' : 'content';
    const surprise = face ? 0 : clamp(motion.surprise ?? 0);
    const weights = lips.morphTargetInfluences;
    weights.fill(0);
    weights[lips.morphTargetDictionary[face || auto]] = (1-smile)*(1-surprise);
    weights[lips.morphTargetDictionary.delighted] += smile*(1-surprise);
    weights[lips.morphTargetDictionary.surprised] += surprise;
    let height = 0, tilt = 0, arc = 0;
    for (const [name, i] of Object.entries(lips.morphTargetDictionary)) {
      height += weights[i]*EXPRESSIONS[name][3];
      arc += weights[i]*EXPRESSIONS[name][5];
      tilt += weights[i]*EXPRESSIONS[name][4];
    }
    const blink = smooth(abs((t+phase)%3.7 - 2.8), 0, 0.1);
    for (const {s, eye, lid, arm, foot} of limbs) {
      const closed = Math.max(abs(arc), 1-blink);
      eye.visible = closed < 0.98;
      eye.scale.y = 0.067*height*(1-closed);
      lid.visible = closed > 0.1;
      lid.scale.set(closed, arc > 0 ? closed : -closed, 1);
      eye.rotation.z = s*tilt;
      arm.rotation.z = s*(cheering ? 0.8 + 0.22*breath : -0.48*run + 0.035*breath);
      arm.rotation.y = stride*0.78 - s*(motion.ready ? -0.6 : 0.12);
      foot.position.z = 0.035 + s*stride*0.43;
      foot.position.y = 0.32 + jump + run*0.27*Math.max(0,s*cos(beat));
    }
    if (carrier) {
      carrier.group.quaternion.copy(parts.armR.quaternion).invert();
      carrier.animate(t);
    }
  }
  animate(0);
  return { group, rig, animate, setCostume,
    setHeading(yaw) { group.rotation.y = yaw; },
    setCelebrating(value) { cheering = value; },
    setExpression(value) { face = Object.hasOwn(EXPRESSIONS,value) ? value : null; },
    setSmile(value) { smile = clamp(value); },
  };
}
