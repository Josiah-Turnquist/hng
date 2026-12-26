// Checks every hand a soldier can make: does each thumb and finger stay where a
// person's can go?
//
//   node tools/hand_check.mjs              every weapon, both views
//   node tools/hand_check.mjs kar98k mp40  only these
//   WORST=40 node tools/hand_check.mjs     how many of the worst to print (20)
//   BY=1 node tools/hand_check.mjs         what goes wrong where: totals by view,
//                                          hand, stance and action (BY=gun: by weapon)
//
// Poses the real soldier (and the player's own arms) with each weapon, standing,
// kneeling, lying and aiming, and every 60th of a second through each action.
// In each moment, in the hand's own frame:
//   thumb root: how far it stands off the palm's plane and how far across or open;
//   thumb bend: 80 degrees at most, no more than 10 backward, little to the side;
//   fingers: 0 to 100 degrees at the root (15 back is allowed), 0 to 135 at the
//     middle one (it stands for the last two knuckles together, 170 in a tight fist);
//   inside: a thumb or finger in the palm, in another finger, or behind the hand;
//   jump: a joint that turns more than 35 degrees from one moment to the next.
// Each is told as how far over its limit it is, in degrees or millimetres.
import * as THREE from 'three';
import { HAND_JOINTS, FINGER_BONES, FINGER_NAMES } from '../src/actors/soldierRig.js';
import { handMesh } from '../src/actors/handMesh.js';
import { SoldierModel } from '../src/actors/soldierModel.js';
import { buildGun, MODELS } from '../src/weapons/models/index.js';
import { WEAPONS } from '../src/weapons/defs.js';

const DEG = 180 / Math.PI;
const FOUR = ['index', 'middle', 'ring', 'pinky'];
export const LIMITS = {
  off: [0, 55], // the thumb's root out of the palm's plane
  across: 46, // ... toward the little finger from where it lies at rest
  open: 45, // ... and away from the index
  bend: [-10, 80], // the thumb's other joint
  side: 15, // ... sideways, which a thumb cannot
  root: [-15, 101], // a finger's root knuckle
  middle: [-1, 135],
  spread: 26,
  inside: 4, // mm of flesh that may meet flesh
  jump: 35, // degrees in a 60th of a second
};

const J = Object.fromEntries(FINGER_NAMES.map((f) => [f, HAND_JOINTS[f].map((p) => new THREE.Vector3(...p))]));
const R = { thumb: [0.0105, 0.0085], index: [0.0088, 0.0075], middle: [0.009, 0.0078], ring: [0.0086, 0.0074], pinky: [0.0078, 0.0068] };
// The palm's inner side and back over its breadth, from the hand's own skin (5 mm squares).
const CELL = 0.005;
const PALM = new Map();
{
  const M = handMesh();
  for (let i = 0; i < M.count; i++) {
    if (M.part[i]) continue;
    const [x, y, z] = M.positions.subarray(i * 3, i * 3 + 3);
    if (y > -0.03 || y < -0.09) continue;
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) {
        const k = `${Math.round(y / CELL) + a},${Math.round(z / CELL) + b}`;
        const c = PALM.get(k) || PALM.set(k, [1, -1]).get(k);
        c[0] = Math.min(c[0], x);
        c[1] = Math.max(c[1], x);
      }
  }
}
// How far (mm) a ball of flesh lies in the palm, or behind the hand.
function inPalm(p, r) {
  if (p.z < -0.026 || p.z > 0.034 || p.y > -0.035 || p.y < -0.086) return 0;
  const c = PALM.get(`${Math.round(p.y / CELL)},${Math.round(p.z / CELL)}`);
  return c ? (p.x + r - c[0]) * 1000 : 0;
}

const _r = new THREE.Vector3(),
  _s = new THREE.Vector3();
// The nearest two stretches a-b and c-d come (m).
function apart(a, b, c, d) {
  let best = 9;
  for (let i = 0; i <= 8; i++) {
    _r.lerpVectors(a, b, i / 8);
    _s.subVectors(d, c);
    const t = Math.min(1, Math.max(0, _s.dot(_v.subVectors(_r, c)) / _s.lengthSq()));
    best = Math.min(best, _r.distanceTo(_s.multiplyScalar(t).add(c)));
  }
  return best;
}
const _v = new THREE.Vector3();

const D0 = J.thumb[1].clone().sub(J.thumb[0]).normalize(); // the thumb's root bone at rest
const P0 = J.thumb[3].clone().sub(J.thumb[1]).normalize(); // the rest of it
const NAIL = new THREE.Vector3(0.5, 0, -0.85).addScaledVector(D0, -D0.dot(new THREE.Vector3(0.5, 0, -0.85))).normalize();
const EDGE = new THREE.Vector3().crossVectors(D0, NAIL);
const REST = Math.atan2(-D0.z, -D0.y);
const REST_SIDE = Math.asin(P0.dot(EDGE));

// The joints of a hand from its bones' turns: q(finger, 0 or 1) gives a
// quaternion as the pose has it; side -1 a left hand (told as a right one).
export function handAngles(q, side) {
  const Q = (f, i) => {
    const a = q(f, i);
    return side < 0 ? new THREE.Quaternion(a.x, -a.y, -a.z, a.w) : new THREE.Quaternion(a.x, a.y, a.z, a.w);
  };
  const out = { q: {}, at: {} };
  for (const f of FINGER_NAMES) {
    const q1 = Q(f, 0),
      q2 = Q(f, 1);
    out.q[f] = [q1, q2];
    const k = J[f][1].clone().sub(J[f][0]).applyQuaternion(q1).add(J[f][0]);
    const q12 = q1.clone().multiply(q2);
    out.at[f] = [J[f][0], k, J[f][2].clone().sub(J[f][1]).applyQuaternion(q12).add(k), J[f][3].clone().sub(J[f][1]).applyQuaternion(q12).add(k)];
    if (f === 'thumb') {
      const d = D0.clone().applyQuaternion(q1),
        p = P0.clone().applyQuaternion(q2);
      out.off = Math.asin(-d.x) * DEG;
      out.across = (REST - Math.atan2(-d.z, -d.y)) * DEG;
      out.bend = Math.atan2(-p.dot(NAIL), p.dot(D0)) * DEG;
      out.side = (Math.asin(Math.max(-1, Math.min(1, p.dot(EDGE)))) - REST_SIDE) * DEG;
    } else {
      const turn = (x) => (x > Math.PI ? x - 2 * Math.PI : x < -Math.PI ? x + 2 * Math.PI : x);
      out[f] = [turn(2 * Math.atan2(-q1.z, q1.w)), turn(2 * Math.atan2(-q2.z, q2.w)), turn(2 * Math.atan2(q1.x, q1.w))].map((x) => x * DEG);
    }
  }
  return out;
}

// What is wrong with a hand: [[kind, what, how far over, the number], ...]. was: the moment before.
export function handFaults(H, was = null) {
  const bad = [];
  const say = (kind, what, x, lo, hi, unit = ' deg') => {
    const over = x < lo ? lo - x : x > hi ? x - hi : 0;
    if (over > 0.5) bad.push([kind, `${what} ${x.toFixed(0)}${unit}`, over]);
  };
  const L = LIMITS;
  say('thumb root', 'thumb off the palm', H.off, ...L.off);
  say('thumb root', 'thumb across', H.across, -L.open, L.across);
  say('thumb bend', 'thumb bent', H.bend, ...L.bend);
  say('thumb bend', 'thumb bent sideways', H.side, -L.side, L.side);
  for (const f of FOUR) {
    say('finger bend', `${f} root`, H[f][0], ...L.root);
    say('finger bend', `${f} middle`, H[f][1], ...L.middle);
    say('finger bend', `${f} spread`, H[f][2], -L.spread, L.spread);
  }
  const T = H.at.thumb;
  let deep = 0;
  for (const [a, b, w, r] of [[1, 2, 0.5, 0.0095], [1, 2, 1, 0.009], [2, 3, 0.7, 0.008]]) deep = Math.max(deep, inPalm(_v.lerpVectors(T[a], T[b], w), r));
  say('thumb inside', 'thumb in the palm', deep, -99, L.inside, ' mm');
  for (const f of FOUR) {
    const F = H.at[f];
    say('finger inside', `${f} in the palm`, Math.max(0, inPalm(_v.lerpVectors(F[2], F[3], 0.6), 0.0065)), -99, L.inside, ' mm');
    let d = 0;
    for (const [i, j, r] of [[0, 1, R[f][0]], [1, 3, R[f][1]]]) {
      d = Math.max(d, R.thumb[1] + r - apart(T[1], T[3], F[i], F[j]));
      // (Its root bone is flesh of the palm near its start.)
      d = Math.max(d, R.thumb[0] + r - apart(_a.lerpVectors(T[0], T[1], 0.6), T[1], F[i], F[j]));
    }
    say('thumb inside', `thumb in the ${f}`, d * 1000, -99, L.inside, ' mm');
  }
  for (let a = 0; a < 3; a++)
    for (let b = a + 1; b < 4; b++) {
      const A = H.at[FOUR[a]],
        C = H.at[FOUR[b]];
      let d = 0;
      for (const [i, j, r] of [[0, 1, 0], [1, 3, 1]]) for (const [k, l, s] of [[0, 1, 0], [1, 3, 1]]) d = Math.max(d, R[FOUR[a]][r] + R[FOUR[b]][s] - apart(A[i], A[j], C[k], C[l]));
      say('finger inside', `${FOUR[a]} in the ${FOUR[b]}`, d * 1000, -99, L.inside, ' mm');
    }
  if (was) for (const f of FINGER_NAMES) for (const i of [0, 1]) say('jump', `${f} ${i ? 'middle' : 'root'} turned`, H.q[f][i].angleTo(was.q[f][i]) * DEG, 0, L.jump);
  return bad;
}
const _a = new THREE.Vector3();

// ---------------------------------------------------------------------------
export const mats = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
const KIND = { atRifle: 'lmg', smg: 'smg', lmg: 'lmg', pistol: 'pistol', revolver: 'pistol', launcher: 'launcher', grenade: 'grenade', melee: 'melee', binoculars: 'binoculars' };
const still = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, alive: true, onGround: true };
const STANCES = { standing: {}, kneeling: { stance: 1, stanceBlend: 1 }, lying: { stance: 2, stanceBlend: 2 } };
const TIMES = { reload: 2.6, bolt: 1.2, throw: 1.4, bandage: 3, use: 3, melee: 0.8 };
const ACTS = { reload: ['standing', 'kneeling', 'lying'], bolt: ['standing', 'lying'], throw: ['standing'], bandage: ['standing'], use: ['standing'], melee: ['standing'] };

// Drives a soldier with a weapon and calls see(what, side, angles, before) for
// each hand in each moment.
export function watchSoldier(id, see, { acts = ACTS, stances = STANCES, next = null } = {}) {
  const def = id ? WEAPONS[id] : null;
  const m = new SoldierModel(def?.faction || 'US', null, { seed: 3, lod: 1 });
  if (id) m.setWeapon(buildGun(id, mats, { lod: 1 }), KIND[def.type] || 'rifle');
  m.setGround(() => 0);
  const was = {};
  const look = (what, on = true) => {
    for (const side of [1, -1]) {
      const fb = FINGER_BONES[side];
      const H = handAngles((f, i) => m.pose.q[fb[f][i]], side);
      if (on) see(what, side, H, was[side]);
      was[side] = H;
    }
  };
  const run = (s, n, what, each) => {
    for (let i = 0; i < n; i++) {
      m.update(1 / 60, { ...still, ...s, ...(each ? each(i / n) : null) });
      look(what + (each ? ` ${Math.round((100 * i) / n)}%` : ''), !!each || i === n - 1);
    }
  };
  for (const [name, st] of Object.entries(stances)) {
    m.update(1 / 60, { ...still, ...st });
    look('', false);
    run(st, 90, name);
    run({ ...st, aiming: true }, 40, `${name}, raising it`, () => null);
    run({ ...st, aiming: true }, 50, `${name}, aiming`);
    run(st, 40, `${name}, lowering it`, () => null);
    for (const [act, where] of Object.entries(acts)) {
      if (!where.includes(name)) continue;
      const aiming = act === 'bolt';
      run({ ...st, aiming }, 40, `${name}, before`);
      run({ ...st, aiming, action: act }, Math.round(TIMES[act] * 60), `${name}, ${act}`, (t) => ({ actionT: t }));
      run({ ...st, aiming }, 30, `${name}, after ${act}`, () => null);
    }
  }
  run({ localVelZ: -3.7, speed: 3.7 }, 60, 'running', () => null);
  run({ localVelZ: -6.1, speed: 6.1, sprinting: true }, 60, 'sprinting', () => null);
  if (!id) run({ seated: true, action: 'use' }, 60, 'driving', (t) => ({ actionT: t }));
  if (next) {
    // (The gun itself changes in one moment: the hands are looked at from the next on.)
    run({}, 40, 'before');
    m.setWeapon(buildGun(next, mats, { lod: 1 }), KIND[WEAPONS[next].type] || 'rifle');
    m.update(1 / 60, still);
    look('', false);
    run({}, 40, `changing to ${next}`, () => null);
  }
  m.dispose();
}

// The player's own arms.
const STEPS = ['boltOpen', 'boltBack', 'boltForward', 'clip', 'round', 'clipIn', 'boltRelease', 'magOut', 'magIn', 'charge', 'coverOpen', 'load', 'moonIn', 'coverClose'];
let own = null;
export async function ownView() {
  if (own) return own;
  const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {}, data: new Uint8ClampedArray(16) })), set: (t, k, v) => ((t[k] = v), true) });
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
  const { ViewModel } = await import('../src/weapons/viewmodel.js');
  const { Atmosphere } = await import('../src/ballistics/atmosphere.js');
  const vm = new ViewModel({ get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) }, 'US', null);
  const cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.01, 30);
  cam.position.set(0, 1.6, 0);
  cam.updateMatrixWorld();
  return (own = { vm, cam, atm: new Atmosphere(0, 15) });
}
const own0 = { aiming: false, sprinting: false, speed: 0, onGround: true, stance: 0, lookDelta: [0, 0], sway: { yaw: 0, pitch: 0 }, blocked: false, light: 1, sunDir: new THREE.Vector3(0.4, 0.8, 0.3).normalize(), sunColor: new THREE.Color(1, 1, 1), sunIntensity: 3, ambient: 1 };
export async function watchOwn(id, see, steps = STEPS) {
  const { vm, cam, atm } = await ownView();
  vm.stopAction();
  vm.setWeapon(WEAPONS[id], atm);
  const was = {};
  const look = (what, on) => {
    for (const side of [1, -1]) {
      const fb = FINGER_BONES[side];
      const b = vm.fpArms.bones;
      const hand = b[side > 0 ? 12 : 8].quaternion.clone().invert();
      const H = handAngles((f, i) => (i ? b[fb[f][0]].quaternion.clone().invert().multiply(b[fb[f][1]].quaternion) : hand.clone().multiply(b[fb[f][0]].quaternion)), side);
      if (on) see(what, side, H, was[side]);
      was[side] = H;
    }
  };
  const run = (c, n, what, all) => {
    for (let i = 0; i < n; i++) {
      vm.update(1 / 60, cam, { ...own0, ...c });
      look(what, all || i === n - 1);
    }
  };
  vm.update(1 / 60, cam, own0);
  look('', false);
  run({}, 90, 'at the hip');
  run({ aiming: true }, 60, 'aiming', true);
  run({}, 40, 'at the hip', true);
  // A whole reload, one step straight after another, and back.
  for (const n of steps) {
    vm.playStep(n, 0.5);
    run({}, 30, n, true);
  }
  vm.stopAction();
  run({}, 40, 'after the reload', true);
  if (WEAPONS[id].type === 'grenade' && vm.startThrow) {
    vm.startThrow();
    run({}, 60, 'throwing', true);
  }
}

if (process.argv[1]?.endsWith('hand_check.mjs')) {
  const ids = process.argv.slice(2);
  const all = ids.length ? ids : [...Object.keys(WEAPONS).filter((id) => MODELS[id]), null];
  const worst = new Map(); // one line for each gun, hand and fault: its worst moment
  const total = {};
  let hands = 0,
    wrong = 0;
  const by = new Map();
  const seer = (view, id) => (what, side, H, was) => {
    hands++;
    const bad = handFaults(H, was);
    if (bad.length) wrong++;
    for (const [kind, text, over] of bad) {
      const t = (total[kind] ||= { n: 0, over: 0, view: {} });
      t.n++;
      t.over += over;
      const where = `${view}, ${side > 0 ? 'right' : 'left'}, ${process.env.BY === 'gun' ? id : what.replace(/ \d+%/, '')}: ${text.replace(/ -?\d+ (deg|mm)/, '')}`;
      const b = by.get(where) || by.set(where, { n: 0, over: 0, most: 0 }).get(where);
      b.n++;
      b.over += over;
      b.most = Math.max(b.most, over);
      const key = `${view} ${id} ${side} ${kind} ${text.replace(/-?\d+ (deg|mm)/, '')}`;
      if (!(worst.get(key)?.over > over)) worst.set(key, { over, line: `${view}  ${id || 'empty hands'}, ${side > 0 ? 'right' : 'left'} hand, ${what}: ${text}, ${over.toFixed(0)} over`, n: 0 });
      worst.get(key).n++;
    }
  };
  for (let i = 0; i < all.length; i++) {
    watchSoldier(all[i], seer('outside', all[i]), { next: all[i] ? 'm1911a1' : null });
    if (all[i]) await watchOwn(all[i], seer('own view', all[i]));
  }
  for (const w of [...worst.values()].sort((a, b) => b.over - a.over).slice(0, Number(process.env.WORST || 20))) console.log(w.line);
  console.log('');
  if (process.env.BY) {
    console.log('faults, over in all, the most, where');
    for (const [k, b] of [...by].sort((a, c) => c[1].over - a[1].over).slice(0, Number(process.env.WORST || 40))) console.log(`${String(b.n).padStart(6)} ${b.over.toFixed(0).padStart(6)} ${b.most.toFixed(1).padStart(5)}  ${k}`);
    console.log('');
  }
  for (const [k, t] of Object.entries(total)) console.log(`${k.padEnd(14)} ${String(t.n).padStart(7)} faults, ${(t.over / t.n).toFixed(1)} over on average`);
  console.log(`TOTAL ${wrong} hands of ${hands} looked at are wrong (${((100 * wrong) / hands).toFixed(1)}%), ${Object.values(total).reduce((a, t) => a + t.over, 0).toFixed(0)} over in all`);
}
