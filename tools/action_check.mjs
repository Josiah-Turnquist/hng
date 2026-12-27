// Poses soldiers in everything they do with their hands, as others see them:
// reloading, working a bolt, firing, throwing, striking, bandaging, using a kit,
// changing weapon and dying, every 60th of a second from start to end, and
// measures what looks wrong:
//   gun      any part of the weapon inside his body, head, arms or legs (cm)
//   ground   the weapon, or a hand or an elbow, in the ground (cm)
//   hand     a hand inside his body, head, legs or the other arm (cm)
//   arm      an elbow or a forearm inside his body, head or the other arm (cm)
//   grip     a working hand sunk into the weapon (cm)
//   held     the skin of his fingers or palm in the magazine he carries (cm)
//   off      a part of the weapon that moves with no hand on it, a magazine that
//            comes or goes with no hand on it, a reload in which no hand ever
//            gets to where the rounds go in, or a weapon nobody holds (cm)
//   joint    a wrist, forearm or elbow past what a man can do (degrees)
//   leap     a joint, the weapon or its magazine leaping from frame to frame (cm)
//
//   node tools/action_check.mjs                  everything (some minutes)
//   node tools/action_check.mjs mp40 kar98k      only these
//   --act=reload  --stance=lying  --kind=gun     only what holds this
//   --top=40      how many of the worst to print
//   --by=gun|stance   the totals by weapon or stance as well
//   --json=f.json
//
// A case is one weapon, one action, one stance. For each kind it counts the
// worst moment, past what is let go by (LET). The total is over all of them.
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ALL, man, gunPoints, wrist, kindOf } from './pose_check.mjs';
import { gunShape, handSkinPoints } from './gunShape.mjs';
import { B, BIND, FINGER_BONES, FINGER_NAMES, HAND_JOINTS, OFFSET, handPoint } from '../src/actors/soldierRig.js';
import { WEAPONS } from '../src/weapons/defs.js';
import { RELOAD_SPEED } from '../src/weapons/weapon.js';
import { buildGun, MODELS } from '../src/weapons/models/index.js';
import { throwActionT, WINDUP, SWING, FOLLOW } from '../src/game/throwing.js';

export { ALL };
const DEG = 180 / Math.PI;
export const LET = { gun: 1, ground: 1, hand: 1, arm: 2, grip: 0.8, held: 0.4, off: 2, joint: 0, leap: 0 };
const UNIT = { joint: ' deg', leap: ' cm a frame past the limit' };
const WRIST = 75,
  ELBOW = 152,
  TWIST = 150;
const LEAP = 7; // how much a joint's step may change from one frame to the next (cm)
const TURN = 14; // and the weapon's turn (degrees)

const BASE = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, sprinting: false, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, recoil: 0, action: null, actionT: 0, alive: true, deathT: 0, seated: false };
export const STANCES = {
  standing: {},
  walking: { localVelZ: -1.5, speed: 1.5 },
  running: { localVelZ: -3.7, speed: 3.7 },
  crouched: { stance: 1, stanceBlend: 1 },
  'crouched, walking': { stance: 1, stanceBlend: 1, localVelZ: -0.9, speed: 0.9 },
  lying: { stance: 2, stanceBlend: 2 },
};
const HIGH = ['standing', 'crouched', 'lying'];

// How a weapon is loaded, as its numbers have it.
export const feedOf = (id) => WEAPONS[id].feed;
const LOADS = new Set(['enbloc', 'stripper', 'box', 'drum', 'pan', 'belt', 'moon', 'gate', 'single', 'disposable']);
function reloadTime(id) {
  const r = WEAPONS[id].reload || {};
  return (r.empty ?? (r.boltOpen ?? 0.4) + (r.clip ?? (r.round ?? 0.6) * (WEAPONS[id].capacity || 5)) + (r.boltClose ?? 0.4)) / RELOAD_SPEED;
}
const over = (secs, f = (t) => t) => ({ secs, at: (t) => f(Math.min(1, t / secs)) });
// What he can do with a weapon: { name: { stances, secs, state(t) } }.
export function actionsOf(id) {
  const d = WEAPONS[id],
    kind = kindOf(id),
    out = {};
  const act = (name, stances, secs, state, tail = 0.5) => (out[name] = { stances, secs, state, tail });
  const plain = (action, o, x = {}) => (t) => (t < o.secs ? { action, actionT: o.at(t), ...x } : x);
  const all = Object.keys(STANCES);
  if (LOADS.has(d.feed)) {
    const o = over(reloadTime(id));
    act('reload', all, o.secs, plain('reload', o));
    act('reload, aimed before', HIGH, o.secs, (t) => (t < o.secs ? { action: 'reload', actionT: t / o.secs, aiming: false } : { aiming: true }));
  }
  if (d.bolt?.cycle) {
    const o = over(d.bolt.cycle);
    act('bolt', HIGH, o.secs, plain('bolt', o, { aiming: true }));
    act('bolt, not aiming', all, o.secs, plain('bolt', o));
  }
  if (!['grenade', 'melee', 'binoculars', 'firstaid', 'medkit', 'wrench'].includes(d.type)) {
    // (Three shots, a tenth of a second apart for what fires by itself.)
    const gap = ['smg', 'lmg', 'assault'].includes(d.type) ? 0.1 : 0.45;
    const kick = (x) => (t) => ({ ...x, recoil: Math.max(0, 1 - 6 * (Math.min(t, 2 * gap) % gap || t - Math.min(t, 2 * gap))) });
    act('fire', HIGH, 3 * gap, kick({ aiming: true }));
    act('fire from the hip', all, 3 * gap, kick({}));
  }
  {
    const secs = WINDUP + SWING + FOLLOW;
    const at = (t) => throwActionT(t < WINDUP ? { phase: 'windup', t } : t < WINDUP + SWING ? { phase: 'swing', t: t - WINDUP } : { phase: 'follow', t: t - WINDUP - SWING });
    if (d.type !== 'binoculars' && d.type !== 'melee' && !d.type.includes('kit') && !d.type.includes('aid') && d.type !== 'wrench') act('throw', all, secs, plain('throw', { secs, at }));
  }
  if (d.type === 'melee') {
    const o = over(d.attack.period);
    act('blow', all, o.secs, plain('melee', o, { meleeStyle: d.style, meleeHit: d.attack.hit / d.attack.period }));
  }
  {
    const o = over(3.2);
    act('bandage', ['standing', 'walking', 'crouched', 'lying'], o.secs, plain('bandage', o));
  }
  if (['firstaid', 'medkit', 'wrench'].includes(d.type)) {
    const o = over(3.2, d.type === 'wrench' ? (x) => 0.3 + 0.4 * (((x * 2.6) % 1) < 0.5 ? ((x * 2.6) % 1) * 2 : 2 - ((x * 2.6) % 1) * 2) : undefined);
    act('use', HIGH, o.secs, plain('use', o));
  }
  act('change weapon', HIGH, 0.6, () => ({}), 0);
  return out;
}

// ---------------------------------------------------------------------------
const _v = new THREE.Vector3(),
  _w = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _M = new THREE.Matrix4(),
  _G = new THREE.Matrix4(),
  ONE = new THREE.Vector3(1, 1, 1);
const clear = (s) => ({ own: new Set([B[`forearm${s}`], B[`upperArm${s}`], B[`shoulder${s}`]]), fore: new Set([B[`forearm${s}`]]) });
const MINE = { R: clear('R'), L: clear('L') };
const SIDES = [
  ['R', 1, 'right'],
  ['L', -1, 'left'],
];
// The flesh of a hand as balls: [x, y, z, radius] of the palm, and where each is
// on the fingers; the ones that touch what it holds come with their pads.
const PALM = [[-0.004, -0.03, 0.012, 0.014], [-0.004, -0.03, -0.012, 0.014], [-0.006, -0.06, 0.018, 0.013], [-0.006, -0.06, -0.012, 0.013], [-0.004, -0.083, 0.02, 0.01], [-0.004, -0.083, -0.018, 0.01]];
const FLESH = PALM.length + 15;
function handBalls(m, side, out) {
  const h = side > 0 ? B.handR : B.handL,
    fb = FINGER_BONES[side];
  const { p, q } = m.mp;
  let n = 0;
  const put = (x, y, z, r) => {
    const b = (out[n++] ||= { p: new THREE.Vector3(), r: 0 });
    b.p.set(side < 0 ? -x : x, y, z).applyQuaternion(q[h]).add(p[h]);
    b.r = r;
  };
  for (const [x, y, z, r] of PALM) put(x, y, z, r);
  for (const f of FINGER_NAMES) {
    const J = HAND_JOINTS[f];
    const flip = (a, o) => o.set(side < 0 ? -a[0] : a[0], a[1], a[2]);
    const q1 = m.pose.q[fb[f][0]],
      q2 = m.pose.q[fb[f][1]];
    const k = flip(J[1], new THREE.Vector3()).sub(flip(J[0], _w)).applyQuaternion(q1).add(flip(J[0], _w));
    const q12 = q1.clone().multiply(q2);
    const at = (i) => flip(J[i], new THREE.Vector3()).sub(flip(J[1], _w)).applyQuaternion(q12).add(k);
    for (const [v, r] of [[k, 0.009], [at(2), 0.008], [at(3), 0.007]]) {
      const b = (out[n++] ||= { p: new THREE.Vector3(), r: 0 });
      b.p.copy(v).applyQuaternion(q[h]).add(p[h]);
      b.r = r;
    }
  }
  return out;
}

// The solid shape of a gun without what moves on it, once for each.
const shapes = new Map();
const MOVES = ['mag', 'magazine', 'bolt', 'cover', 'clip', 'rocket', 'warhead', 'cylinder', 'opRod', 'pin'];
function shapeOf(gun) {
  let S = shapes.get(gun.name);
  if (!S) {
    const lo = [9, 9, 9],
      hi = [-9, -9, -9];
    for (const C of gunPoints(gun)) for (let i = 0; i < C.pts.length; i++) (lo[i % 3] = Math.min(lo[i % 3], C.pts[i] - 0.03)), (hi[i % 3] = Math.max(hi[i % 3], C.pts[i] + 0.03));
    // (Only as far as hands go: the middle of it.)
    lo[2] = Math.max(lo[2], -0.75);
    lo[1] = Math.max(lo[1], -0.4);
    const spare = buildGun(gun.userData.id0, PLAIN, { lod: 1 });
    S = { lo, hi, at: gunShape(spare, lo, hi, 0.004, { skip: ['sling', 'bipod', ...MOVES] }).at };
    shapes.set(gun.name, S);
  }
  return S;
}
// The magazine by itself, where it sits in the gun, once for each gun.
const mags = new Map();
function magOf(gun) {
  let S = mags.get(gun.name);
  if (!S) {
    const only = new THREE.Group(),
      spare = buildGun(gun.userData.id0, PLAIN, { lod: 1 });
    const o = (spare.root || spare).userData.parts.mag;
    o.position.set(0, 0, 0);
    o.quaternion.identity();
    only.add(o);
    const box = new THREE.Box3().setFromObject(only).expandByScalar(0.006),
      lo = box.min.toArray(),
      hi = box.max.toArray();
    S = { lo, hi, at: gunShape({ root: only, parts: {} }, lo, hi, 0.0025, { skip: [] }).at };
    mags.set(gun.name, S);
  }
  return S;
}
// How deep (m) the skin of a hand is in the magazine as it is now.
const skinBones = [];
function handInMag(m, G, side) {
  const S = magOf(m.gun),
    o = m.gun.userData.parts.mag;
  const put = (b, p, q) => (skinBones[b] = { p, q, matrixWorld: new THREE.Matrix4().compose(p, q, ONE) });
  const h = side > 0 ? B.handR : B.handL,
    fore = side > 0 ? B.forearmR : B.forearmL;
  put(h, m.mp.p[h], m.mp.q[h]);
  put(fore, m.mp.p[fore], m.mp.q[fore]);
  for (const f of FINGER_NAMES) {
    let a = skinBones[h];
    for (const b of FINGER_BONES[side][f]) {
      put(b, OFFSET[b].clone().applyQuaternion(a.q).add(a.p), a.q.clone().multiply(m.pose.q[b]));
      a = skinBones[b];
    }
  }
  _M.compose(G.p, G.q, ONE).multiply(_G.compose(o.position, o.quaternion, ONE)).invert();
  const K = handSkinPoints(skinBones, side);
  let deep = 0;
  for (let i = 0; i < K.count; i++) {
    _v.set(K.p[i * 3], K.p[i * 3 + 1], K.p[i * 3 + 2]).applyMatrix4(_M);
    if (_v.x < S.lo[0] || _v.y < S.lo[1] || _v.z < S.lo[2] || _v.x > S.hi[0] || _v.y > S.hi[1] || _v.z > S.hi[2]) continue;
    deep = Math.max(deep, -S.at(_v.x, _v.y, _v.z));
  }
  return deep;
}
const PLAIN = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
const cloudOf = (gun, name) => gunPoints(gun).filter((C) => C.name === name);

// How far the nearest ball of either hand is from a part as it lies now (m).
function handTo(gun, name, G, hands) {
  let best = 9;
  for (const C of cloudOf(gun, name)) {
    let o = gun;
    _M.compose(G.p, G.q, ONE);
    for (const i of C.path) {
      o = o.children[i];
      o.updateMatrix();
      _M.multiply(o.matrix);
    }
    _G.copy(_M).invert();
    for (const H of hands)
      for (const b of H) {
        _v.copy(b.p).applyMatrix4(_G);
        for (let i = 0; i < C.pts.length; i += 3) best = Math.min(best, Math.hypot(C.pts[i] - _v.x, C.pts[i + 1] - _v.y, C.pts[i + 2] - _v.z) - b.r);
      }
  }
  return best;
}
// Where the rounds go in, gun space.
function feedPoint(m, id) {
  const a = m.gun.userData.anchors,
    p = m.gun.userData.parts;
  if (a.magWell) return a.magWell;
  if (a.clipGuide) return a.clipGuide;
  if (p.cylinder) return a.ejectionPort;
  if (p.rocket) return new THREE.Vector3(0, 0, new THREE.Box3().setFromObject(buildGun(m.gun.userData.id0, PLAIN, { lod: 1 }).root).max.z);
  return a.ejectionPort || null;
}
const NEXT = { pistol: 'kar98k', other: 'm1911a1' };

const JOINTS = [['head', B.head], ['right elbow', B.forearmR], ['left elbow', B.forearmL], ['right hand', B.handR], ['left hand', B.handL], ['hips', B.hips], ['right knee', B.shinR], ['left knee', B.shinL], ['right foot', B.footR], ['left foot', B.footL]];

// One case: { id, act, stance, bad: { kind: { over, what, at } } }.
export function checkAction(id, act, stance, { who = 0, M = null, kinds = null, every = 2, trace = null, more = null } = {}) {
  M ||= man(id, who);
  const { m, S } = M,
    { mp } = m;
  m.gun.userData.id0 ||= MODELS[WEAPONS[id].model] ? WEAPONS[id].model : id;
  const A = actionsOf(id)[act],
    base = { ...BASE, ...STANCES[stance] };
  const out = { id, act, stance, who, bad: {} };
  let t = 0,
    T = 0;
  const say = (kind, d, what) => {
    const o = d - LET[kind];
    if (o > (out.bad[kind]?.over || 0)) out.bad[kind] = { over: o, what, at: +T.toFixed(2) };
  };
  const dt = 1 / 60;
  const first = act.includes('aimed before') ? { aiming: true } : { ...A.state(0), action: null, recoil: 0 };
  m.anim.time = 1 + who * 3;
  for (let i = 0; i < 90; i++) m.update(1 / 30, { ...base, ...first });
  let gunNow = m.gun;
  if (act === 'change weapon') {
    const n = kindOf(id) === 'pistol' ? NEXT.pistol : NEXT.other;
    M.next ||= buildGun(n, PLAIN, { lod: 1 });
    gunNow = M.next.root || M.next;
    gunNow.userData.id0 = n;
    m.setWeapon(M.next, kindOf(n));
  }
  const hands = { R: [], L: [] };
  const hist = [];
  const parts = {};
  let feedAt = 9,
    looseWas = new Set();
  const feed = act.startsWith('reload') ? feedPoint(m, id) : null;
  const fast = act === 'throw' || act === 'blow' ? 1.7 : 1;
  const n = Math.round((A.secs + A.tail) / dt);
  for (let i = 1; i <= n; i++) {
    t = i * dt;
    T = t / A.secs;
    m.update(dt, { ...base, ...A.state(t), ...more }); // (more: whatever else he does at it)
    const G = m.arms.G;
    for (const [s, side] of SIDES) handBalls(m, side, hands[s]);
    const both = [hands.R, hands.L];
    // What moves on the gun moves in a hand (but a bolt that flies forward by itself).
    const P = m.gun?.userData.parts || {};
    const doing = t < A.secs;
    if (act.startsWith('reload') || act.startsWith('bolt'))
      for (const name of MOVES) {
        const o = P[name];
        if (!o) continue;
        const now = { p: o.position.clone(), q: o.quaternion.clone(), v: o.visible && m.gun.visible, g: m.gun.visible };
        const was = parts[name];
        parts[name] = now;
        if (!was) continue;
        const moved = now.p.distanceTo(was.p) + 0.03 * now.q.angleTo(was.q);
        if (now.g !== was.g) continue; // (the whole weapon comes or goes)
        if (now.v !== was.v) {
          const seen = o.visible;
          o.visible = true;
          say('off', 100 * handTo(m.gun, name, G, both), `the ${name} ${now.v ? 'comes' : 'goes'} with no hand on it`);
          o.visible = seen;
        } else if (now.v && moved > 0.0012 && doing) {
          const flies = name === 'bolt' && now.p.z < was.p.z && !P.bolt.userData.turns && now.q.angleTo(was.q) < 1e-3 && !m.gun.userData.anchors.boltHandle;
          if (!flies) say('off', 100 * handTo(m.gun, name, G, both), `the ${name} moves with no hand on it`);
        }
        if (was.last && now.v && was.v && was.lv) say('leap', 100 * _v.copy(now.p).addScaledVector(was.p, -2).add(was.last).length() - LEAP, `the ${name} leaps`);
        now.last = was.p;
        now.lv = was.v;
      }
    // The magazine in his hand, on its way out of the gun and in again.
    if (act.startsWith('reload') && doing && i % 5 === 0 && P.mag?.visible && m.gun.visible) {
      const rest = m.arms.info?.rest?.mag;
      if (rest && P.mag.position.distanceTo(rest.p) > 0.02) say('held', 100 * Math.max(...SIDES.map(([, side]) => handInMag(m, G, side))), 'his fingers in the magazine he holds');
    }
    // The clip or round he puts in: it comes in his hand, and is gone when he is done.
    const loose = m.gun?.children.find((o) => o.name === 'loose');
    if (act.startsWith('reload') && loose) {
      const up = loose.visible ? loose.children.filter((o) => o.visible) : [];
      let draws = 0;
      for (const o of up) {
        o.traverse((x) => (draws += x.isMesh ? 1 : 0));
        if (!doing) say('off', 9, `the ${o.name} still to be seen when he is done`);
        if (looseWas.has(o.name) || o.name === 'strip') continue; // (the empty strip was there under the rounds)
        _M.compose(G.p, G.q, ONE);
        const at = new THREE.Box3().setFromObject(o, true); // (the gun's own space: it is in no scene here)
        _G.copy(m.gun.matrixWorld).invert().premultiply(_M);
        at.applyMatrix4(_G);
        say('off', 100 * Math.min(...both.flat().map((b) => at.distanceToPoint(b.p) - b.r)), `the ${o.name} comes with no hand on it`);
      }
      out.draws = Math.max(out.draws || 0, draws);
      out.loose = (out.loose || 0) + (up.length ? 1 : 0);
      looseWas = new Set(up.map((o) => o.name));
    }
    if (feed && doing) {
      G.point(feed, _w);
      for (const H of both) for (const b of H) feedAt = Math.min(feedAt, b.p.distanceTo(_w) - b.r);
    }
    // Leaps.
    const now = { p: JOINTS.map(([, b]) => mp.p[b].clone()), g: G.p.clone(), q: G.q.clone(), seen: m.gun?.visible !== false, held: m.arms.holderOut };
    hist.push(now);
    if (hist.length > 3) hist.shift();
    if (hist.length === 3) {
      const [a, b, c] = hist;
      JOINTS.forEach(([name], j) => say('leap', 100 * _v.copy(c.p[j]).addScaledVector(b.p[j], -2).add(a.p[j]).length() - LEAP * (name.includes('hand') || name.includes('elbow') ? fast : 1), `${name} leaps`));
      if (a.seen && b.seen && c.seen) {
        say('leap', 100 * _v.copy(c.g).addScaledVector(b.g, -2).add(a.g).length() - LEAP * fast, 'the gun leaps');
        const turn = Math.abs(c.q.angleTo(b.q) - b.q.angleTo(a.q)) * DEG;
        say('leap', (turn - TURN * fast) * 0.5, `the gun turns at once`);
      }
    }
    for (const [s, , side] of SIDES) {
      const w = wrist(mp, B[`forearm${s}`], B[`hand${s}`]);
      say('joint', w.bend - WRIST, `${side} wrist bent`);
      say('joint', w.twist - TWIST, `${side} forearm twisted`);
      const e = 180 - _v.copy(mp.p[B[`upperArm${s}`]]).sub(mp.p[B[`forearm${s}`]]).angleTo(_w.copy(mp.p[B[`hand${s}`]]).sub(mp.p[B[`forearm${s}`]])) * DEG;
      say('joint', e - ELBOW, `${side} elbow folded`);
    }
    if (i % every && !trace) continue;
    S.pose(m);
    const down = m.anim.info.prone > 0.5;
    // The gun in him and in the ground.
    if (m.gun && m.gun.visible) {
      _G.compose(G.p, G.q, ONE);
      for (const C of gunPoints(m.gun)) {
        if (C.name === 'sling') continue;
        let o = m.gun,
          seen = true;
        _M.copy(_G);
        for (const k of C.path) {
          o = o.children[k];
          o.updateMatrix();
          _M.multiply(o.matrix);
          seen &&= o.visible;
        }
        if (!seen) continue;
        const e = _M.elements,
          K = C.pts;
        let deep = 0,
          where = '',
          low = 0;
        for (let k = 0; k < K.length; k += 3) {
          const y = e[1] * K[k] + e[5] * K[k + 1] + e[9] * K[k + 2] + e[13];
          low = Math.max(low, -y);
          const d = S.inside(e[0] * K[k] + e[4] * K[k + 1] + e[8] * K[k + 2] + e[12], y, e[2] * K[k] + e[6] * K[k + 1] + e[10] * K[k + 2] + e[14]);
          if (d > deep) (deep = d), (where = S.part);
        }
        say('gun', deep * 100, `${C.name} in ${where}`);
        if (down || low > 0.05) say('ground', low * 100, `${C.name} in the ground`);
      }
    }
    // Hands and arms in him, in the gun and in the ground.
    for (const [s, , side] of SIDES) {
      const X = MINE[s];
      let deep = 0,
        where = '';
      for (const b of hands[s]) {
        const d = S.inside(b.p.x, b.p.y, b.p.z, X.fore);
        if (d > 0 && d + b.r > deep) (deep = d + b.r), (where = S.part);
        say('ground', (b.r - b.p.y) * 100, `${side} hand in the ground`);
      }
      say('hand', deep * 100, `${side} hand in ${where}`);
      say('ground', (0.03 - mp.p[B[`forearm${s}`]].y) * 100, `${side} elbow in the ground`);
      deep = 0;
      for (const [a, b, from, to, r] of [
        [`forearm${s}`, `hand${s}`, 0, 0.85, 0.03],
        [`upperArm${s}`, `forearm${s}`, 0.7, 0.9, 0.035],
      ])
        for (let k = 0; k <= 4; k++) {
          _v.lerpVectors(mp.p[B[a]], mp.p[B[b]], from + ((to - from) * k) / 4);
          const d = S.inside(_v.x, _v.y, _v.z, X.own);
          if (d > 0 && d + r > deep) (deep = d + r), (where = S.part);
        }
      say('arm', deep * 100, `${side} arm in ${where}`);
      if (m.gun?.visible) {
        const D = shapeOf(m.gun);
        _q.copy(G.q).invert();
        let sunk = 0;
        for (const b of hands[s]) {
          _v.copy(b.p).sub(G.p).applyQuaternion(_q);
          if (_v.x < D.lo[0] || _v.y < D.lo[1] || _v.z < D.lo[2] || _v.x > D.hi[0] || _v.y > D.hi[1] || _v.z > D.hi[2]) continue;
          sunk = Math.max(sunk, b.r - D.at(_v.x, _v.y, _v.z));
        }
        // (At rest on it a hand's flesh gives by a few millimetres: LET.)
        if (doing && !/change|fire/.test(act)) say('grip', sunk * 100, `${side} hand in the gun`);
      }
    }
    // Somebody holds it.
    if (m.gun?.visible && doing && m.arms.holderOut !== 'sling' && !/change|bandage|use/.test(act)) {
      let near = 9;
      for (const C of gunPoints(m.gun)) {
        if (C.name === 'sling' || C.name === 'bipod' || (MOVES.includes(C.name) && !(C.name === 'mag' && act === 'throw'))) continue; // (a drum is what he holds it by)
        _q.copy(G.q).invert();
        for (const H of both)
          for (const b of H) {
            _v.copy(b.p).sub(G.p).applyQuaternion(_q);
            for (let k = 0; k < C.pts.length && near > 0.005; k += 6) near = Math.min(near, Math.hypot(C.pts[k] - _v.x, C.pts[k + 1] - _v.y, C.pts[k + 2] - _v.z) - b.r);
          }
      }
      say('off', near * 100, 'nobody holds the gun');
    }
    trace?.(t / A.secs, m, out);
  }
  T = 0;
  if (feed) say('off', feedAt * 100, 'no hand ever gets to where the rounds go in');
  if (act === 'change weapon') m.setWeapon(M.gun0, kindOf(id));
  if (kinds) for (const k of Object.keys(out.bad)) if (!kinds.includes(k)) delete out.bad[k];
  return out;
}

// ---------------------------------------------------------------------------
// Dying: shot from one side or the other, standing, crouched, lying or running,
// on the level and on slopes; then lying still. What of him is in the ground
// (cm), and his gun in him or in the ground, once he has come to rest.
export const SLOPES = { level: [0, 0], 'a slope ahead': [0, -0.45], 'a slope behind': [0, 0.45], 'a slope aside': [0.45, 0], 'a steep slope': [-0.5, 0.45] };
const DEATHS = [
  ['standing', [0, 1]],
  ['standing', [1, 0.2]],
  ['standing', [0, -1]],
  ['running', [0.2, 1]],
  ['crouched', [-1, 0.3]],
  ['lying', [0, 1]],
];
let skin = null;
function skinPoints(S) {
  // Every surface cube of him, with the bone it goes with.
  if (S.skin) return S.skin;
  const N = [92, 206, 76],
    o = [];
  const at = (x, y, z) => x + y * N[0] + z * N[0] * N[1];
  for (let z = 1; z < N[2] - 1; z++)
    for (let y = 1; y < N[1] - 1; y++)
      for (let x = 1; x < N[0] - 1; x++) {
        const i = at(x, y, z);
        if (!S.solid[i] || S.label[i] === 255 || (x + y + z) % 3) continue;
        if (S.solid[i - 1] && S.solid[i + 1] && S.solid[i - N[0]] && S.solid[i + N[0]] && S.solid[i - N[0] * N[1]] && S.solid[i + N[0] * N[1]]) continue;
        o.push([S.label[i], new THREE.Vector3((x + 0.5) * 0.01 - 0.46, (y + 0.5) * 0.01 - 0.03, (z + 0.5) * 0.01 - 0.38)]);
      }
  return (S.skin = o);
}
const BONES = Object.keys(B);
export function checkDeath(id, slope, k, { who = 0, secs = 5 } = {}) {
  const M = man(id, who),
    { m, S } = M,
    { mp } = m;
  const [stance, [hx, hz]] = DEATHS[k],
    [gx, gz] = SLOPES[slope];
  const ground = (x, z) => gx * x + gz * z;
  m.setGround(ground);
  const out = { id, act: 'dying', stance: `${stance}, ${slope}`, who, bad: {} };
  let T = 0;
  const say = (kind, d, what) => {
    const o = d - LET[kind];
    if (o > (out.bad[kind]?.over || 0)) out.bad[kind] = { over: o, what, at: +T.toFixed(2) };
  };
  const s = { ...BASE, ...STANCES[stance] };
  for (let i = 0; i < 40; i++) m.update(1 / 30, s);
  const steep = Math.hypot(1, gx, gz);
  const hist = [];
  const n = Math.round(secs * 60);
  for (let i = 0; i < n; i++) {
    T = i / 60;
    m.update(1 / 60, { ...s, alive: false, deathT: T, hitDir: { x: hx, z: hz } });
    hist.push(JOINTS.map(([, b]) => mp.p[b].clone()));
    if (hist.length > 3) hist.shift();
    if (hist.length === 3) JOINTS.forEach(([name], j) => say('leap', 100 * _v.copy(hist[2][j]).addScaledVector(hist[1][j], -2).add(hist[0][j]).length() - LEAP, `${name} leaps`));
  }
  S.pose(m);
  for (const [b, p] of skinPoints(S)) {
    mp.point(b, p, _v);
    say('ground', (100 * (ground(_v.x, _v.z) - _v.y)) / steep, `his ${BONES[b]} in the ground`);
  }
  for (const [s, side] of SIDES) {
    for (const b of handBalls(m, side, [])) say('ground', (100 * (ground(b.p.x, b.p.z) + b.r - b.p.y)) / steep, `his hand${s} in the ground`);
    let deep = 0,
      where = '';
    for (let j = 0; j <= 4; j++) {
      _v.lerpVectors(mp.p[B[`forearm${s}`]], mp.p[B[`hand${s}`]], j / 5);
      const d = S.inside(_v.x, _v.y, _v.z, MINE[s].own);
      if (d > 0 && d + 0.03 > deep) (deep = d + 0.03), (where = S.part);
    }
    say('arm', deep * 100, `arm${s} in ${where}`);
  }
  if (m.gun?.visible) {
    const G = m._gunXf;
    _G.compose(G.p, G.q, ONE);
    for (const C of gunPoints(m.gun)) {
      if (C.name === 'sling') continue;
      let o = m.gun;
      _M.copy(_G);
      for (const j of C.path) (o = o.children[j]), o.updateMatrix(), _M.multiply(o.matrix);
      for (let j = 0; j < C.pts.length; j += 3) {
        _v.fromArray(C.pts, j).applyMatrix4(_M);
        const d = S.inside(_v.x, _v.y, _v.z);
        if (d > 0) say('gun', d * 100, `${C.name} in ${S.part}`);
        say('ground', (100 * (ground(_v.x, _v.z) - _v.y)) / steep, `${C.name} in the ground`);
      }
    }
  }
  m.dispose();
  return out;
}
export const deathCount = DEATHS.length;

// ---------------------------------------------------------------------------
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2);
  const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')).map(([k, v]) => [k, v ?? true]));
  const words = args.filter((a) => !a.startsWith('--'));
  const ids = ALL.filter((id) => !words.length || words.includes(id));
  const t0 = performance.now(),
    all = [];
  const kinds = opt.kind ? opt.kind.split(',') : null;
  for (const id of ids) {
    const M = man(id, 0);
    M.gun0 = M.m.gun;
    for (const [act, A] of Object.entries(actionsOf(id))) {
      if (opt.act && !act.includes(opt.act)) continue;
      for (const st of A.stances) if (!opt.stance || st.includes(opt.stance)) all.push(checkAction(id, act, st, { M, kinds }));
    }
    M.m.dispose();
    if (opt.progress) process.stderr.write(`${id} ${((performance.now() - t0) / 1000).toFixed(0)}s\n`);
  }
  // (Dying: with one weapon of each shape.)
  if (!opt.act || 'dying'.includes(opt.act))
    for (const id of ['kar98k', 'mp40', 'mg42', 'm1911a1', 'panzerschreck'].filter((id) => ids.includes(id)))
      for (const slope of Object.keys(SLOPES)) for (let k = 0; k < deathCount; k++) if (!opt.stance || `${DEATHS[k][0]}, ${slope}`.includes(opt.stance)) all.push(checkDeath(id, slope, k, { who: k % 2 }));
  report(all, opt, t0, ids);
}
function report(all, opt, t0, ids) {
  const top = Number(opt.top || 40);
  const list = all.flatMap((c) => Object.entries(c.bad).filter(([k]) => !opt.kind || opt.kind.split(',').includes(k)).map(([kind, b]) => ({ ...c, kind, ...b })));
  // (Degrees count for a tenth of a centimetre each.)
  const size = (x) => (x.kind === 'joint' ? x.over / 10 : x.over);
  list.sort((a, b) => size(b) - size(a));
  for (const x of list.slice(0, top)) console.log(`${x.over.toFixed(1).padStart(6)}${UNIT[x.kind] || ' cm'}  ${x.id}, ${x.act}, ${x.stance} at ${x.at}: ${x.what}`);
  const sums = (title, key, L = list) => {
    const T = new Map();
    for (const x of L) {
      const k = key(x),
        t = T.get(k) || T.set(k, [0, 0, 0]).get(k);
      t[0] += size(x);
      t[1] = Math.max(t[1], x.over);
      t[2]++;
    }
    console.log(`\n${title}: total, worst, cases`);
    for (const [k, t] of [...T].sort((a, b) => b[1][0] - a[1][0]).slice(0, 70)) console.log(`${t[0].toFixed(0).padStart(7)} ${t[1].toFixed(1).padStart(6)} ${String(t[2]).padStart(5)}  ${k}`);
  };
  sums('by kind', (x) => x.kind);
  sums('by action', (x) => x.act.split(',')[0]);
  sums('by action and kind', (x) => `${x.act}: ${x.kind}`);
  if (opt.by === 'gun') sums('by weapon', (x) => x.id);
  if (opt.by === 'stance') sums('by stance', (x) => x.stance);
  if (opt.by === 'what') sums('by what', (x) => `${x.act}: ${x.what}`);
  console.log(`\nALL: ${list.reduce((n, x) => n + size(x), 0).toFixed(0)} in ${all.length} cases of ${ids.length} weapons (${all.filter((c) => !Object.keys(c.bad).length).length} with nothing wrong); ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  if (opt.json) writeFileSync(opt.json, JSON.stringify(all));
}
