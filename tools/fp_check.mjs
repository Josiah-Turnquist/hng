// Checks the player's own view: do the gun and the hands look real, in every
// weapon and through all it can do?
//
//   node tools/fp_check.mjs                every weapon, all it can do
//   node tools/fp_check.mjs kar98k mp40    only these
//   ACTS=reload,bolt node tools/fp_check.mjs   only these actions (fp_scene.mjs)
//   WORST=60 node tools/fp_check.mjs       how many of the worst to print (30)
//
// The game's own ViewModel is run a 60th of a second at a time (fp_scene.mjs)
// and each moment is measured:
//   inside     how deep the hands' skin goes into the gun's solid shape (mm)
//   off part   how far the nearest hand is from the part being worked: the
//              magazine, bolt handle, cocking handle, cover, clip or slide (mm)
//   nothing    a step in which something is put into the gun by hand, and nothing
//              is seen in the hand (counted once a step)
//   picture    a gun that has left the picture, or gun and arms that fill it (%)
//   wrist      how far a wrist that is seen is bent (degrees): the forearm and
//              the hand it comes to
//   at a wall  how far ahead of the eye the gun still reaches at a wall (cm)
//   leap       the gun, a hand or a part moving faster than hands can (cm or
//              degrees in one 60th of a second)
// Each is told as how far it is over what is let pass (LIMITS).
import * as THREE from 'three';
import { gunShape, handSkinPoints } from './gunShape.mjs';
import { looseJob } from '../src/weapons/models/rounds.js';
import { ownArms, WEAPON_IDS } from './fp_scene.mjs';

export const LIMITS = {
  inside: 4, // mm
  part: 6, // mm
  wrist: 62, // degrees
  least: 0.4, // % of the picture the gun must fill
  most: 50, // % gun and arms may fill together; working a bolt while aiming:
  mostAimedBolt: 28,
  wall: 55, // cm ahead of the eye
  gunStep: 4.5, // cm in a frame, the gun
  gunTurn: 9, // degrees in a frame
  handStep: 7.5, // cm in a frame, a wrist (4.5 m/s)
  handTurn: 30, // degrees in a frame
  partStep: 4, // cm in a frame, a part along the gun
};

// The gun's solid shape, once per model: the frame, and each moving part in its own space.
const MOVING = ['bolt', 'opRod', 'mag', 'clip', 'cylinder', 'cover', 'rocket', 'warhead'];
const shapes = new Map();
// What he loads it with (models/rounds.js) is measured like a part of its own,
// not as part of the gun.
const movingOf = (gun) => ({ ...Object.fromEntries(MOVING.filter((n) => gun.parts[n]).map((n) => [n, gun.parts[n]])), ...(gun.loose?.items || {}) });
export function shapesOf(gun, def) {
  let s = shapes.get(gun.root);
  if (s) return s;
  const an = gun.anchors;
  const moving = MOVING.filter((n) => gun.parts[n]);
  const loose = gun.loose;
  if (loose) gun.root.remove(loose.root);
  const z1 = Math.max(an.gripR.z + 0.14, 0.12),
    z0 = Math.min((an.gripL?.z ?? 0) - 0.16, (an.magWell?.z ?? 0) - 0.14, (an.chargingHandle ?? an.boltHandle)?.z - 0.1 || 0, -0.3);
  const tube = def.type === 'launcher';
  const h = 0.0025;
  s = { body: gunShape(gun, [-0.13, -0.2, z0], [0.1, 0.13, z1], h, { skip: ['sling', 'bipod', 'pin', 'spoon', 'hammer', ...moving], tube }), parts: {} };
  if (loose) gun.root.add(loose.root), loose.root.updateMatrixWorld(true);
  for (const [n, p] of Object.entries(movingOf(gun))) {
    // (In the part's own space, where it stands at rest.)
    const keep = [p.position.clone(), p.quaternion.clone(), p.parent];
    p.scale.set(1, 1, 1);
    p.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const inv = new THREE.Matrix4().copy(p.matrixWorld).invert(),
      m = new THREE.Matrix4(),
      v = new THREE.Vector3();
    p.traverse((o) => {
      if (!o.isMesh) return;
      m.multiplyMatrices(inv, o.matrixWorld);
      const at = o.geometry.attributes.position;
      for (let i = 0; i < at.count; i++) box.expandByPoint(v.fromBufferAttribute(at, i).applyMatrix4(m));
    });
    if (box.isEmpty()) continue;
    // (A long bolt with its handle: only what is near where hands go.)
    if (n === 'bolt') box.min.z = Math.max(box.min.z, box.max.z - 0.3);
    s.parts[n] = gunShape({ root: p, parts: {} }, box.min.clone().subScalar(0.008).toArray(), box.max.clone().addScalar(0.008).toArray(), h, { skip: [] });
    p.position.copy(keep[0]);
  }
  shapes.set(gun.root, s);
  return s;
}
// Metres from a point to a shape, also from outside its box.
function distanceTo(S, x, y, z) {
  let d2 = 0;
  const p = [x, y, z];
  for (let k = 0; k < 3; k++) {
    const o = p[k] < S.lo[k] ? S.lo[k] - p[k] : p[k] > S.hi[k] ? p[k] - S.hi[k] : 0;
    d2 += o * o;
  }
  return d2 > 0 ? Math.sqrt(d2) + Math.max(0, S.at(x, y, z)) : S.at(x, y, z);
}

// Which part a step has a hand at, and where it is taken to be: a part of the
// gun, or a place on it that has no part of its own.
export function workedAt(gun, step, u) {
  const P = gun.parts,
    A = gun.anchors;
  if (!step) return null;
  const L = gun.loose;
  if (L?.steps[step]) {
    const job = looseJob(L, step, u);
    if (!job) return null;
    if (job === 'loadBolt') return u > 0.65 && u < 0.85 ? 'bolt' : null;
    if (job === 'crane') return step === 'cylinderOut' ? (u > 0.5 ? 'cylinder' : null) : u > 0.4 && u < 0.8 ? 'cylinder' : null;
    if (job === 'rocket') return u > 0.3 && u < 0.6 ? 'rocket' : null;
    if (job === 'rocketPush') return u > 0.73 && u < 0.82 ? 'rocket' : null;
    if (job === 'moon') return u > 0.18 && u < 0.42 ? 'moon' : u > 0.68 && u < 0.91 ? 'moon2' : null;
    if (job === 'shell') return u > 0.24 && u < 0.48 ? 'round' : null;
    return /clip/i.test(job) ? (u > 0.25 && u < 0.8 ? 'clip' : null) : step === 'round' && u > 0.4 && u < 0.88 ? 'round' : null;
  }
  if (step.startsWith('mag') && step !== 'magOut' && P.mag) return u > 0.25 ? 'mag' : null;
  if (step === 'magOut' && P.mag) return u > 0.2 && u < 0.85 ? 'mag' : null;
  if (/^bolt(Up|Back|Forward|Down|Open|Close)$/.test(step) && A.boltHandle && P.bolt) return u > 0.35 || !/Up|Open|Close/.test(step) ? 'bolt' : null;
  if (step === 'charge' && (P.opRod || P.bolt)) return u > 0.3 && u < 0.7 ? (P.opRod ? 'opRod' : 'bolt') : null;
  if (step.startsWith('cover') && P.cover) return u > 0.35 && u < 0.8 ? 'cover' : null;
  if (step === 'clipIn' && P.clip) return u > 0.25 && u < 0.8 ? 'clip' : null;
  return null;
}

// How much of the picture the gun, and gun and arms together, fill (%), on a coarse grid.
const GW = 64,
  GH = 36;
const paint = new Uint8Array(GW * GH);
const _A = new THREE.Vector4(),
  _P = new THREE.Matrix4();
function fillTri(tri, value, both) {
  // (Clipped at the near plane.)
  const poly = [];
  for (let i = 0; i < 3; i++) {
    const a = tri[i],
      b = tri[(i + 1) % 3];
    const ia = a[3] > 0.012,
      ib = b[3] > 0.012;
    if (ia) poly.push(a);
    if (ia !== ib) {
      const t = (0.012 - a[3]) / (b[3] - a[3]);
      poly.push([0, 1, 2, 3].map((k) => a[k] + (b[k] - a[k]) * t));
    }
  }
  if (poly.length < 3) return;
  const q = poly.map((p) => [((p[0] / p[3]) * 0.5 + 0.5) * GW, (0.5 - (p[1] / p[3]) * 0.5) * GH]);
  for (let i = 1; i + 1 < q.length; i++) {
    const [a, b, c] = [q[0], q[i], q[i + 1]];
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))),
      x1 = Math.min(GW - 1, Math.ceil(Math.max(a[0], b[0], c[0]))),
      y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))),
      y1 = Math.min(GH - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-9 || (!both && area > 0)) continue; // (the far sides of things are not drawn)
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        if (paint[y * GW + x] >= value) continue;
        const px = x + 0.5,
          py = y + 0.5;
        const w0 = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area,
          w1 = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area;
        if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) paint[y * GW + x] = value;
      }
  }
}
export function covered(vm, cam) {
  paint.fill(0);
  _P.multiplyMatrices(vm.camera.projectionMatrix, _A.set(0, 0, 0, 0) && new THREE.Matrix4().copy(cam.matrixWorld).invert());
  const draw = (mesh, at, value) => {
    const both = [mesh.material].flat()[0].side === THREE.DoubleSide;
    const idx = mesh.geometry.index,
      n = idx ? idx.count : mesh.geometry.attributes.position.count;
    const pts = new Array(mesh.geometry.attributes.position.count);
    const get = (i) => (pts[i] ||= _A.set(...at(i), 1).applyMatrix4(_P).toArray());
    for (let i = 0; i < n; i += 3) fillTri([get(idx ? idx.getX(i) : i), get(idx ? idx.getX(i + 1) : i + 1), get(idx ? idx.getX(i + 2) : i + 2)], value, both);
  };
  const v = new THREE.Vector3();
  if (vm.gun.root.visible)
    vm.gun.root.traverseVisible((o) => {
      if (o.isMesh) draw(o, (i) => v.fromBufferAttribute(o.geometry.attributes.position, i).applyMatrix4(o.matrixWorld).toArray(), 2);
    });
  const m = vm.fpArms.mesh;
  vm.fpArms.root.updateMatrixWorld(true);
  m.skeleton.update();
  draw(m, (i) => m.applyBoneTransform(i, v.fromBufferAttribute(m.geometry.attributes.position, i)).applyMatrix4(m.matrixWorld).toArray(), 1);
  let gun = 0,
    all = 0;
  for (const x of paint) {
    if (x === 2) gun++;
    if (x) all++;
  }
  return { gun: (100 * gun) / paint.length, all: (100 * all) / paint.length };
}

const PARTS = ['palm', 'thumb', 'index', 'middle', 'ring', 'pinky'];
// Goes through what a weapon can do and tells what is wrong: say(kind, text, how
// far over, frame).
export function lookAtWeapon(own, id, say, { acts, picture = 6 } = {}) {
  let was = null,
    n = 0,
    seen = 0,
    hand = {};
  const _p = new THREE.Vector3(),
    _i = new THREE.Matrix4();
  own.play(
    id,
    (f) => {
      const { vm, cam, def } = f;
      const gun = vm.gun,
        bones = vm.fpArms.bones;
      vm.fpArms.root.updateMatrixWorld(true);
      const shown = gun.root.visible && vm.swap > 0.3;
      const now = { gp: gun.root.position.clone().sub(cam.position), gq: gun.root.quaternion.clone(), hands: {}, parts: {}, shown };
      for (const side of [1, -1]) {
        const b = bones[side > 0 ? 12 : 8];
        now.hands[side] = { p: b.position.clone().sub(cam.position), q: b.quaternion.clone() };
      }
      const own = movingOf(gun);
      for (const [k, p] of Object.entries(own)) if (k !== 'strip' && gun.parts[k] && p.visible) now.parts[k] = p.position.clone();
      if (f.look) {
        seen++;
        const at = f.what + (f.step ? ` ${Math.round(100 * Math.min(1, f.u))}%` : '');
        const over = (kind, text, x) => x > 0 && say(kind, text, x, { ...f, at });
        // Leaps.
        if (was && was.shown && shown) {
          over('leap', 'the gun moved', now.gp.distanceTo(was.gp) * 100 - LIMITS.gunStep);
          over('leap', 'the gun turned', (now.gq.angleTo(was.gq) * 57.3 - LIMITS.gunTurn) / 5);
          for (const side of [1, -1]) {
            const H = now.hands[side],
              W = was.hands[side];
            // (One that is well below the picture may go as it likes.)
            const low = (h) => -h.p.y / Math.max(0.05, -h.p.z) > 0.9;
            if (low(H) && low(W)) continue;
            over('leap', `the ${side > 0 ? 'right' : 'left'} hand moved`, H.p.distanceTo(W.p) * 100 - LIMITS.handStep);
            over('leap', `the ${side > 0 ? 'right' : 'left'} hand turned`, (H.q.angleTo(W.q) * 57.3 - LIMITS.handTurn) / 5);
          }
          for (const k of Object.keys(now.parts)) if (was.parts[k]) over('leap', `the ${k} moved`, now.parts[k].distanceTo(was.parts[k]) * 100 - LIMITS.partStep);
        }
        // Wrists, those in the picture.
        if (shown)
          for (const side of [1, -1]) {
            const h = bones[side > 0 ? 12 : 8],
              fa = bones[side > 0 ? 11 : 7];
            _p.copy(h.position).project(vm.camera);
            if (Math.abs(_p.x) > 1.05 || Math.abs(_p.y) > 1.05 || _p.z > 1) continue;
            const b = _p.copy(h.position).sub(fa.position).angleTo(new THREE.Vector3(0, -1, 0).applyQuaternion(h.quaternion));
            over('wrist', `the ${side > 0 ? 'right' : 'left'} wrist bent`, b * 57.3 - LIMITS.wrist);
          }
        // Hands in the gun, and at the part being worked.
        const type = def.type;
        const part = workedAt(gun, f.step, f.u);
        if (shown && type !== 'binoculars') {
          const S = shapesOf(gun, def);
          let near = 1;
          for (const side of [1, -1]) {
            const skin = handSkinPoints(bones, side);
            const deep = {};
            for (const [k, shape] of [['body', S.body], ...Object.entries(S.parts)]) {
              const o = k === 'body' ? gun.root : own[k];
              if (!o.visible || (o.parent !== gun.root && !o.parent?.visible)) continue;
              _i.copy(o.matrixWorld).invert();
              const e = _i.elements;
              const { p, part: of, count } = skin;
              for (let i = 0; i < count; i++) {
                const x = p[i * 3],
                  y = p[i * 3 + 1],
                  z = p[i * 3 + 2];
                const gx = e[0] * x + e[4] * y + e[8] * z + e[12],
                  gy = e[1] * x + e[5] * y + e[9] * z + e[13],
                  gz = e[2] * x + e[6] * y + e[10] * z + e[14];
                const out = gx < shape.lo[0] || gy < shape.lo[1] || gz < shape.lo[2] || gx > shape.hi[0] || gy > shape.hi[1] || gz > shape.hi[2];
                if (k === part) {
                  const d = out ? distanceTo(shape, gx, gy, gz) : shape.at(gx, gy, gz);
                  if (d < near) near = d;
                }
                if (out) continue;
                const d = shape.at(gx, gy, gz);
                if (d < 0) {
                  const F = PARTS[of[i]];
                  if (!(deep[F]?.d < d)) deep[F] = { d, k };
                }
              }
            }
            for (const [F, { d, k }] of Object.entries(deep)) over('inside', `the ${side > 0 ? 'right' : 'left'} ${F} in the ${k === 'body' ? 'gun' : k}`, -d * 1000 - LIMITS.inside);
          }
          if (part && own[part]?.visible) over('off part', `no hand on the ${part}`, near * 1000 - LIMITS.part);
        }
        // Something in the hand that loads.
        if (/^(clip|round|clipIn|load|moonIn|magIn)$/.test(f.step || '')) {
          const at = `${f.act} ${f.step}`;
          if (f.u < 0.1 && hand.at !== at) hand = { at, some: false };
          else if (f.u < 0.1) hand.some = false;
          if (part && own[part]?.visible) hand.some = true;
          if (f.u >= 0.95 && hand.some === false) over('nothing', 'nothing in the hand that loads it', 1), (hand.some = null);
        }
        // The picture.
        const type2 = type === 'grenade' || type === 'melee';
        if (n % picture === 0 && gun.root.visible && vm.swap >= 1 && (f.act !== 'land' || f.u > 0)) {
          const c = covered(vm, cam);
          if (!type2) over('picture', `the gun out of the picture (${c.gun.toFixed(1)}%)`, (LIMITS.least - c.gun) * 40);
          // (With the sights at the eye the gun is where it must be, however much it
          // hides: only the bolt being worked is held to a share of the picture.)
          const bolting = f.act === 'aimedBolt' && (/Back|Forward/.test(f.step) || (f.step === 'boltUp' && f.u > 0.7));
          const most = bolting ? LIMITS.mostAimedBolt : f.act === 'aim' || f.act === 'aimedBolt' ? 100 : LIMITS.most;
          over('picture', `the picture filled (${c.all.toFixed(0)}%)`, c.all - most);
        }
        if (f.what === 'at a wall' && f.u > 0.6) {
          let far = 0;
          for (const a of ['muzzle', 'gripL']) if (gun.anchors[a]) far = Math.max(far, -_p.copy(gun.anchors[a]).applyMatrix4(gun.root.matrixWorld).sub(cam.position).z);
          over('at a wall', 'the gun into the wall', far * 100 - LIMITS.wall);
        }
      }
      n++;
      was = now;
    },
    acts,
  );
  return seen;
}

if (process.argv[1]?.endsWith('fp_check.mjs')) {
  const own = await ownArms();
  own.zeroed = true;
  const ids = process.argv.slice(2);
  const all = ids.length ? ids : WEAPON_IDS;
  const acts = process.env.ACTS ? process.env.ACTS.split(',') : undefined;
  const worst = new Map(),
    total = {};
  let seen = 0;
  for (const id of all) {
    let mine = 0;
    seen += lookAtWeapon(
      own,
      id,
      (kind, text, x, f) => {
        const t = (total[kind] ||= { n: 0, over: 0 });
        t.n++;
        t.over += x;
        mine += x;
        const key = `${id}|${kind}|${text.replace(/\(.*\)/, '')}|${f.act}|${f.step || ''}`;
        const w = worst.get(key);
        if (!w) worst.set(key, { x, n: 1, line: `${kind.padEnd(9)} ${id}, ${f.at}: ${text}` });
        else {
          w.n++;
          if (x > w.x) (w.x = x), (w.line = `${kind.padEnd(9)} ${id}, ${f.at}: ${text}`);
        }
      },
      { acts },
    );
    if (process.env.EACH) console.log(`${id}: ${mine.toFixed(0)}`);
    shapes.clear();
  }
  const by = process.env.KIND;
  const unit = { inside: 'mm', 'off part': 'mm', wrist: 'degrees', picture: '%', 'at a wall': 'cm', leap: 'cm', nothing: '' };
  // (Worst first, no more than a few lines of one kind when all are asked for.)
  for (const w of [...worst.values()].filter((w) => !by || w.line.startsWith(by)).sort((a, b) => b.x - a.x).slice(0, Number(process.env.WORST || 30))) console.log(`${w.line}, ${w.x.toFixed(1)} ${unit[w.line.slice(0, 9).trim()]} over (${w.n} moments)`);
  console.log('');
  for (const [k, t] of Object.entries(total)) console.log(`${k.padEnd(10)} ${String(t.n).padStart(7)} faults, ${(t.over / t.n).toFixed(1)} over on average, ${t.over.toFixed(0)} in all`);
  console.log(`TOTAL ${Object.values(total).reduce((a, t) => a + t.over, 0).toFixed(0)} over in all, ${Object.values(total).reduce((a, t) => a + t.n, 0)} faults in ${seen} moments`);
}
