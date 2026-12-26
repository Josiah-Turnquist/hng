// Poses soldiers on foot with every weapon and item in the game, in every way
// they stand, move and change over, and measures what looks wrong:
//   - how deep any part of the gun is in his body, head, arms or legs, or (lying)
//     in the ground
//   - wrists and elbows bent, and forearms twisted, past what a man can do
//   - a hand off its place on the gun
//   - and with --motion, from one frame to the next: a joint or the gun leaping,
//     the gun turning all at once or shaking, a knee snapping straight, a hand
//     sliding along the gun faster than a hand would.
//
//   node tools/pose_check.mjs                       everything (a few minutes)
//   node tools/pose_check.mjs --motion
//   node tools/pose_check.mjs mp40 kar98k           only these
//   --state=crouch     only the states whose names hold this
//   --top=40           how many of the worst to print
//   --json=f.json      also write it all to a file
//   --against=f.json   compare the eye and the way the gun points with such a file
//   --by=gun|state|part
//
// A case is one weapon in one state; it counts as deep as its deepest moment,
// over two men of the army that carries it (different builds, gear and habits).
import * as THREE from 'three';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SoldierModel } from '../src/actors/soldierModel.js';
import { roleOf } from '../src/actors/soldierKit.js';
import { handFromGun, Xf } from '../src/actors/soldierArms.js';
import { B, BIND, gripCenter } from '../src/actors/soldierRig.js';
import { buildGun, MODELS } from '../src/weapons/models/index.js';
import { WEAPONS } from '../src/weapons/defs.js';
import { looseKit } from '../src/actors/soldierReload.js';
import { bodySurface } from './bodySurface.mjs';

const DEG = 180 / Math.PI;
const mats = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
// (As the game has them: src/game/soldierView.js.)
const KIND = { smg: 'smg', lmg: 'lmg', pistol: 'pistol', revolver: 'pistol', launcher: 'launcher', grenade: 'grenade', melee: 'melee', binoculars: 'binoculars', firstaid: 'grenade', medkit: 'grenade', wrench: 'grenade' };
export const kindOf = (id) => KIND[WEAPONS[id].type] || 'rifle';
export const ALL = Object.keys(WEAPONS).filter((id) => MODELS[WEAPONS[id].model] || MODELS[id]);

// ---------------------------------------------------------------------------
// The states. Held ones settle and are then looked at over a second and a half;
// a change is looked at all the way through.
const go = (vz, vx = 0) => ({ localVelZ: vz, localVelX: vx, speed: Math.hypot(vz, vx) });
const at = (stance) => ({ stance, stanceBlend: stance });
export const STATES = {
  stand: {},
  'stand aim': { aiming: true },
  'stand walk': go(-1.5),
  'stand run': go(-3.7),
  'stand sprint': { ...go(-6.1), sprinting: true },
  'stand strafe left': go(0, -1.6),
  'stand strafe right': go(0, 1.6),
  'stand back': go(1.4),
  'stand aim walk': { aiming: true, ...go(-1.5) },
  'stand aim strafe left': { aiming: true, ...go(0, -1.3) },
  'stand aim strafe right': { aiming: true, ...go(0, 1.3) },
  'stand aim back': { aiming: true, ...go(1.2) },
  'stand aim lean left': { aiming: true, lean: -1 },
  'stand aim lean right': { aiming: true, lean: 1 },
  'stand aim up 35': { aiming: true, aimPitch: 0.61 },
  'stand aim up 65': { aiming: true, aimPitch: 1.13 },
  'stand aim down 35': { aiming: true, aimPitch: -0.61 },
  'stand aim down 60': { aiming: true, aimPitch: -1.05 },
  crouch: at(1),
  'crouch aim': { ...at(1), aiming: true },
  'crouch walk': { ...at(1), ...go(-0.9) },
  'crouch run': { ...at(1), ...go(-2.1) },
  'crouch strafe': { ...at(1), ...go(0, 1.3) },
  'crouch back': { ...at(1), ...go(1.2) },
  'crouch aim walk': { ...at(1), aiming: true, ...go(-1.3) },
  'crouch aim strafe': { ...at(1), aiming: true, ...go(0, -1.1) },
  'crouch aim lean left': { ...at(1), aiming: true, lean: -1 },
  'crouch aim lean right': { ...at(1), aiming: true, lean: 1 },
  'crouch aim up 50': { ...at(1), aiming: true, aimPitch: 0.87 },
  'crouch aim down 25': { ...at(1), aiming: true, aimPitch: -0.44 },
  'crouch aim down 50': { ...at(1), aiming: true, aimPitch: -0.87 },
  lie: at(2),
  'lie aim': { ...at(2), aiming: true },
  'lie crawl': { ...at(2), ...go(-0.85) },
  'lie crawl aside': { ...at(2), ...go(0, 0.6) },
  'lie crawl back': { ...at(2), ...go(0.55) },
  'lie aim crawl': { ...at(2), aiming: true, ...go(-0.5) },
  'lie aim up': { ...at(2), aiming: true, aimPitch: 0.55 },
  'lie aim down': { ...at(2), aiming: true, aimPitch: -0.2 },
  'lie aim down 35': { ...at(2), aiming: true, aimPitch: -0.61 },
  'lie aim down 25 over an edge': { ...at(2), aiming: true, aimPitch: -0.44, ground: (x, z) => Math.min(0, (z + 0.3) * 0.8) },
  'lie aim up a slope': { ...at(2), aiming: true, ground: (x, z) => Math.min(0.6, Math.max(0, -(z + 0.3) * 0.35)) },
};
// from, to, seconds the change of stance takes (src/actors/body.js), aiming
export const CHANGES = {
  'stand to crouch': [0, 1, 0.32],
  'crouch to stand': [1, 0, 0.32],
  'crouch to lying': [1, 2, 0.75],
  'lying to crouch': [2, 1, 0.75],
  'stand to lying': [0, 2, 1],
  'lying to stand': [2, 0, 1],
  'crouch to lying, aiming': [1, 2, 0.75, true],
  'lying to crouch, aiming': [2, 1, 0.75, true],
  'stand, takes aim': [0, 0, 0, 'on'],
  'stand, lowers it': [0, 0, 0, 'off'],
  'crouch, takes aim': [1, 1, 0, 'on'],
  'crouch, lowers it': [1, 1, 0, 'off'],
  'lying, takes aim': [2, 2, 0, 'on'],
  'lying, lowers it': [2, 2, 0, 'off'],
};
const BASE = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, sprinting: false, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, recoil: 0, action: null, actionT: 0, alive: true, deathT: 0, seated: false };
const soft = (t) => t * t * (3 - 2 * t);
// The state t seconds into a change.
export function changing([from, to, secs, aim], t) {
  const u = secs > 0 ? Math.min(1, Math.max(0, t / secs)) : 1;
  const b = u < 1 ? from + (to - from) * soft(u) : to;
  return { ...BASE, stance: to, stanceBlend: b, aiming: aim === 'on' ? t >= 0 : aim === 'off' ? t < 0 : !!aim };
}

// ---------------------------------------------------------------------------
// A soldier with a weapon, always the same one for the same numbers.
const bodies = new Map();
export function man(id, who = 0, { surface = true } = {}) {
  const def = WEAPONS[id];
  const army = ['US', 'GE', 'SU'].includes(def.faction) ? def.faction : 'US';
  const role = roleOf(def);
  const seed = [3, 8][who];
  const m = new SoldierModel(army, null, { seed, lod: 1, role });
  m.setGround(() => 0);
  m.anim.habit = [0.2, 0.8][who];
  m.anim.time = 1;
  m.arms._gripN = m.arms._holdN = 0;
  const gun = buildGun(MODELS[def.model] ? def.model : id, mats, { lod: 1 });
  looseKit(gun, mats); // (the clip or the rounds that go into it)
  m.setWeapon(gun, kindOf(id));
  let S = null;
  if (surface) {
    const key = `${army}|${role}|${who}`;
    if (!bodies.has(key)) bodies.set(key, bodySurface(m));
    S = bodies.get(key);
  }
  return { m, S, id, who };
}
const run = (m, s, secs, dt = 1 / 30) => {
  for (let i = Math.round(secs / dt); i > 0; i--) m.update(dt, s);
};

// Points all over the gun, about a centimetre apart, part by part.
const clouds = new Map();
export function gunPoints(gun) {
  const key = gun.name;
  let C = clouds.get(key);
  if (!C) {
    const parts = gun.userData.parts || {};
    const nameOf = new Map(Object.entries(parts).map(([n, o]) => [o, n]));
    C = [];
    const cell = 0.01;
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      p = new THREE.Vector3();
    gun.traverse((o) => {
      if (!o.isMesh || !o.geometry?.attributes.position) return;
      let name = 'gun';
      for (let q = o; q && q !== gun; q = q.parent) if (q.name === 'loose') return; // (not of the gun)
      for (let q = o; q && q !== gun.parent; q = q.parent)
        if (nameOf.has(q)) {
          name = nameOf.get(q);
          break;
        }
      const pos = o.geometry.attributes.position,
        idx = o.geometry.index,
        n = idx ? idx.count : pos.count;
      const seen = new Set(),
        pts = [];
      for (let t = 0; t < n; t += 3) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, idx ? idx.getX(t + k) : t + k);
        const big = Math.max(v[0].distanceTo(v[1]), v[1].distanceTo(v[2]), v[2].distanceTo(v[0]));
        const s = Math.max(1, Math.ceil(big / cell));
        for (let i = 0; i <= s; i++)
          for (let j = 0; j <= s - i; j++) {
            p.set(0, 0, 0).addScaledVector(v[0], i / s).addScaledVector(v[1], j / s).addScaledVector(v[2], 1 - (i + j) / s);
            const c = `${Math.round(p.x / cell)},${Math.round(p.y / cell)},${Math.round(p.z / cell)}`;
            if (seen.has(c)) continue;
            seen.add(c);
            pts.push(p.x, p.y, p.z);
          }
      }
      C.push({ path: pathTo(gun, o), name: name === 'body' ? 'gun' : name, pts: Float32Array.from(pts) });
    });
    clouds.set(key, C);
  }
  return C;
}
function pathTo(root, o) {
  const p = [];
  for (; o !== root; o = o.parent) p.unshift(o.parent.children.indexOf(o));
  return p;
}
const _M = new THREE.Matrix4(),
  _G = new THREE.Matrix4(),
  _p = new THREE.Vector3(),
  _p2 = new THREE.Vector3(),
  _ONE = new THREE.Vector3(1, 1, 1),
  _x = new Xf();

// The deepest place of the gun in him and in the ground: { d, what }.
export function deepest({ m, S }, out = {}, floor = null) {
  S.pose(m);
  const G = m.arms.G;
  _G.compose(G.p, G.q, _ONE);
  let body = 0,
    where = '',
    ground = 0,
    what = '';
  for (const C of gunPoints(m.gun)) {
    let o = m.gun;
    _M.copy(_G);
    for (const i of C.path) {
      o = o.children[i];
      if (o.matrixAutoUpdate) o.updateMatrix();
      _M.multiply(o.matrix);
    }
    if (!o.visible) continue;
    const e = _M.elements,
      P = C.pts;
    for (let i = 0; i < P.length; i += 3) {
      const a = P[i],
        b = P[i + 1],
        c = P[i + 2];
      const y = e[1] * a + e[5] * b + e[9] * c + e[13];
      const under = floor ? floor(e[0] * a + e[4] * b + e[8] * c + e[12], e[2] * a + e[6] * b + e[10] * c + e[14]) - y : -y;
      if (under > ground) {
        ground = under;
        what = C.name;
      }
      const d = S.inside(e[0] * a + e[4] * b + e[8] * c + e[12], y, e[2] * a + e[6] * b + e[10] * c + e[14]);
      if (d > body) {
        body = d;
        where = `${C.name} in ${S.part}`;
      }
    }
  }
  out.body = body;
  out.where = where;
  out.ground = ground;
  out.under = `${what} in the ground`;
  return out;
}

const _r = new THREE.Quaternion(),
  _t = new THREE.Quaternion();
// How far the hand is bent off the line of the forearm, and twisted round it (degrees).
export function wrist(mp, fore, hand) {
  const axis = _p.copy(BIND[hand]).sub(BIND[fore]).normalize();
  _r.copy(mp.q[fore]).invert().multiply(mp.q[hand]);
  if (_r.w < 0) _r.set(-_r.x, -_r.y, -_r.z, -_r.w);
  const k = _r.x * axis.x + _r.y * axis.y + _r.z * axis.z;
  _t.set(axis.x * k, axis.y * k, axis.z * k, _r.w).normalize();
  const twist = Math.abs(2 * Math.atan2(k, _r.w)) * DEG;
  _r.multiply(_t.invert());
  return { bend: 2 * Math.acos(Math.min(1, Math.abs(_r.w))) * DEG, twist: twist > 180 ? 360 - twist : twist };
}
export const bendAt = (mp, a, b, c) => 180 - _p.copy(mp.p[a]).sub(mp.p[b]).angleTo(_p2.copy(mp.p[c]).sub(mp.p[b])) * DEG;
export const WRIST = 75,
  ELBOW = 152,
  TWIST = 150,
  OFF = 0.01,
  TRUNK = 0.1;
// How far an arm is inside his own trunk (m): the middle line of the arm, from half
// way down the upper arm to the wrist, against the middle of him from hips to neck
// (as wide again as he is wider than deep).
export function armInHim(mp, side) {
  const [S, E, H] = side < 0 ? [B.upperArmL, B.forearmL, B.handL] : [B.upperArmR, B.forearmR, B.handR];
  const hips = mp.p[B.hips],
    up = _up.copy(mp.p[B.neck]).sub(hips),
    flank = _fl.set(0.065, 0, 0).applyQuaternion(mp.q[B.chest]);
  let d = 0;
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    if (t < 0.4) _p.lerpVectors(mp.p[S], mp.p[E], 0.5 + t * 1.25);
    else _p.lerpVectors(mp.p[E], mp.p[H], (t - 0.4) / 0.6);
    _p.sub(hips);
    _p.addScaledVector(up, -Math.min(1, Math.max(0, _p.dot(up) / up.lengthSq())));
    _p.addScaledVector(flank, -Math.min(1, Math.max(-1, _p.dot(flank) / flank.lengthSq())));
    d = Math.max(d, TRUNK - _p.length());
  }
  return d;
}
const _up = new THREE.Vector3(),
  _fl = new THREE.Vector3();
// How far the left hand is from where it holds the gun (m), or 0 when it is not meant to.
export function handOff({ m }) {
  const A = m.arms;
  if (!A.info?.qLG || A.trail > 0.02 || A.holderOut !== 'right' || A.letGo > 0.02) return 0;
  // (By the palm: a hand that turns on the gun to spare its wrist is still on it.)
  handFromGun(A.G, A.qLGcur, A.tLGcur, _x);
  const palm = gripCenter(-1, 0.015, _p2).applyQuaternion(_x.q).add(_x.p);
  return palm.distanceTo(gripCenter(-1, 0.015, _p).applyQuaternion(m.mp.q[B.handL]).add(m.mp.p[B.handL]));
}

// One case: { id, state, d (m), what, other: [[what, how much over]] }.
export function check(id, state, { men = [0, 1], cache = null } = {}) {
  const c = { id, state, d: 0, what: '', bad: {} };
  const bad = (what, over) => {
    if (over > (c.bad[what] || 0)) c.bad[what] = over;
  };
  const D = {};
  for (const who of men) {
    const M = cache?.[who] || man(id, who);
    const { m } = M,
      { mp } = m,
      floor = STATES[state]?.ground || null;
    m.setGround(floor || (() => 0));
    const look = () => {
      deepest(M, D, floor);
      if (D.body > c.d) (c.d = D.body), (c.what = D.where), (c.who = who);
      // (On his feet, a long barrel aimed at the ground in front of him goes into it.)
      if (D.ground > c.d && m.anim.sm.stance > 0.7 && (m.anim.sm.pitch > -0.3 || m.anim.info.prone > 0.9)) (c.d = D.ground), (c.what = D.under), (c.who = who);
      for (const [s, f, h, u] of [
        ['right', B.forearmR, B.handR, B.upperArmR],
        ['left', B.forearmL, B.handL, B.upperArmL],
      ]) {
        const w = wrist(mp, f, h);
        bad(`${s} wrist bent`, w.bend - WRIST);
        bad(`${s} forearm twisted`, w.twist - TWIST);
        bad(`${s} elbow folded`, bendAt(mp, u, f, h) - ELBOW);
        bad(`${s} arm in his own body (mm)`, armInHim(mp, s === 'left' ? -1 : 1) * 1000);
      }
      bad('left hand off the gun (mm)', (handOff(M) - OFF) * 1000);
      // (Over the ground there really is under it.)
      const low = Math.min(...[mp.p[B.forearmL], mp.p[B.forearmR]].map((e) => e.y - (floor ? floor(e.x, e.z) : 0)));
      if (low < 0.03) bad('elbow in the ground (mm)', (0.03 - low) * 1000);
    };
    m.anim.time = 1 + who * 3;
    if (STATES[state]) {
      const s = { ...BASE, ...STATES[state] };
      run(m, s, 1.8);
      if (s.aiming) {
        m.update(0, s);
        (c.eye ||= [])[who] = m.eyeWorld.toArray();
        (c.aim ||= [])[who] = m.aimDir.toArray();
      }
      const n = s.speed > 0 ? 12 : 4;
      for (let i = 0; i < n; i++) {
        run(m, s, s.speed > 0 ? 0.1 : 0.4);
        look();
      }
    } else {
      const K = CHANGES[state];
      run(m, changing(K, -1), 1.8);
      const T = K[2] + 0.55,
        n = Math.round(T * 30);
      for (let i = 1; i <= n; i++) {
        m.update(1 / 30, changing(K, i / 30));
        if (i % 2 === 0) look();
      }
    }
  }
  return c;
}

// ---------------------------------------------------------------------------
// From frame to frame. Each run is a list of [seconds, state or change].
const s0 = (n) => ({ ...BASE, ...STATES[n] });
export const RUNS = {
  'stand, walk, run, stop': [[1, s0('stand')], [1.5, s0('stand walk')], [2, s0('stand run')], [1.2, s0('stand')]],
  'stand, sprint, stop': [[0.7, s0('stand')], [3, s0('stand sprint')], [1.2, s0('stand')]],
  'walk aiming, run, aim': [[1.2, s0('stand aim walk')], [1.5, s0('stand run')], [1.2, s0('stand aim')]],
  'sprint, take aim': [[2, s0('stand sprint')], [1, s0('stand aim')]],
  'strafing both ways': [[1.2, s0('stand strafe left')], [1.2, s0('stand strafe right')], [1.2, s0('stand back')], [0.8, s0('stand')]],
  'crouch about': [[0.6, s0('crouch')], [1.5, s0('crouch run')], [1.2, s0('crouch strafe')], [1, s0('crouch')], [1, s0('crouch aim')], [1.2, s0('crouch aim walk')], [1, s0('crouch aim')]],
  crawl: [[0.6, s0('lie')], [2.4, s0('lie crawl')], [1, s0('lie')], [1, s0('lie aim')], [1, s0('lie')]],
  ...Object.fromEntries(Object.entries(CHANGES).map(([n, K]) => [n, [[1.2, (t) => changing(K, t - 1.2)], [K[2] + 0.9, (t) => changing(K, t)]]])),
};
const JOINTS = [['head', B.head], ['right shoulder', B.upperArmR], ['left shoulder', B.upperArmL], ['right elbow', B.forearmR], ['left elbow', B.forearmL], ['right hand', B.handR], ['left hand', B.handL], ['hips', B.hips], ['right knee', B.shinR], ['left knee', B.shinL], ['right foot', B.footR], ['left foot', B.footL]];
const LEAP = (n) => (n.endsWith('elbow') || n === 'left hand' ? 0.07 : 0.05);
const GUN_TURN = 9, // the most the gun's turning changes from frame to frame (degrees)
  SHAKE = 0.004, // to and fro within three frames (m)
  KNEE = 14, // a knee's bend: the most its speed changes from frame to frame (degrees)
  SLIDE = 3; // a hand along the gun (m/s)
// { what: { worst, n } } for one weapon over one run.
export function motion(id, name, { who = 0, fps = 60, M = null } = {}) {
  M ||= man(id, who, { surface: false });
  const { m } = M,
    { mp } = m,
    A = m.arms;
  const out = {};
  const bad = (what, over, limit) => {
    if (!(over > limit)) return;
    const o = (out[what] ||= { worst: 0, n: 0, limit, at: 0 });
    o.n++;
    if (over > o.worst) (o.worst = over), (o.at = time);
  };
  const dt = 1 / fps;
  // (Slower machines see bigger steps: the limits are for sixty frames a second.)
  const hist = [];
  let time = 0;
  const vel = { localVelX: 0, localVelZ: 0 };
  const list = RUNS[name];
  const first = list[0][1];
  run(m, typeof first === 'function' ? first(0) : { ...first, speed: 0, localVelX: 0, localVelZ: 0, sprinting: false }, 1.2);
  for (const [secs, st] of list)
    for (let i = 1; i <= Math.round(secs * fps); i++) {
      const s = { ...(typeof st === 'function' ? st(i * dt) : st) };
      // (He gathers speed as in the game: src/actors/body.js.)
      const most = (s.stance === 2 ? 6 : s.speed > 0 ? 11 : 14) * dt;
      for (const k of ['localVelX', 'localVelZ']) s[k] = vel[k] = vel[k] + Math.max(-most, Math.min(most, s[k] - vel[k]));
      s.speed = Math.hypot(s.localVelX, s.localVelZ);
      m.update(dt, s);
      time += dt;
      const now = { p: JOINTS.map(([, b]) => mp.p[b].clone()), knee: [bendAt(mp, B.thighR, B.shinR, B.footR), bendAt(mp, B.thighL, B.shinL, B.footL)], q: A.G.q.clone(), g: A.G.p.clone(), muzzle: A.info ? A.G.point(A.info.anchors.muzzle, new THREE.Vector3()) : new THREE.Vector3(), hold: null };
      if (A.info?.qLG && !(A.trail > 0.02) && !(A.letGo > 0.02)) now.hold = mp.p[B.handL].clone().sub(A.G.p).applyQuaternion(A.G.q.clone().invert());
      hist.push(now);
      if (hist.length > 4) hist.shift();
      if (hist.length < 3) continue;
      const [a, b, c] = hist.slice(-3);
      JOINTS.forEach(([n], j) => bad(`${n} leaps (cm)`, 100 * _p.copy(c.p[j]).addScaledVector(b.p[j], -2).add(a.p[j]).length(), 100 * LEAP(n)));
      bad('gun leaps (cm)', 100 * _p.copy(c.g).addScaledVector(b.g, -2).add(a.g).length(), 5);
      bad('muzzle leaps (cm)', 100 * _p.copy(c.muzzle).addScaledVector(b.muzzle, -2).add(a.muzzle).length(), 9);
      const t1 = turned(a.q, b.q),
        t2 = turned(b.q, c.q);
      bad('gun turns at once (degrees)', t1.sub(t2).length() * DEG, GUN_TURN);
      ['right', 'left'].forEach((s, k) => bad(`${s} knee snaps (degrees)`, Math.abs(c.knee[k] - 2 * b.knee[k] + a.knee[k]), KNEE));
      if (c.hold && b.hold) bad('left hand slides along the gun (m/s)', c.hold.distanceTo(b.hold) * fps, SLIDE);
      if (hist.length === 4) {
        // Shaking: out, back and out again.
        const [z] = hist;
        const v1 = _p.copy(a.muzzle).sub(z.muzzle),
          v2 = _p2.copy(b.muzzle).sub(a.muzzle),
          v3 = c.muzzle.clone().sub(b.muzzle);
        if (v1.dot(v2) < 0 && v2.dot(v3) < 0) bad('gun shakes (mm)', 1000 * Math.min(v1.length(), v2.length(), v3.length()), 1000 * SHAKE);
      }
    }
  return out;
}
const turned = (a, b) => {
  const q = b.clone().multiply(a.clone().invert());
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  const s = Math.hypot(q.x, q.y, q.z);
  return new THREE.Vector3(q.x, q.y, q.z).multiplyScalar(s > 1e-9 ? (2 * Math.atan2(s, q.w)) / s : 2);
};

// ---------------------------------------------------------------------------
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2);
  const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')).map(([k, v]) => [k, v ?? true]));
  const words = args.filter((a) => !a.startsWith('--'));
  const ids = ALL.filter((id) => !words.length || words.includes(id));
  const top = Number(opt.top || 30);
  const t0 = performance.now();
  if (opt.motion) {
    const names = Object.keys(RUNS).filter((n) => !opt.state || n.includes(opt.state));
    const all = [];
    for (const id of ids)
      for (const who of [0, 1]) {
        for (const name of names) {
          const M = man(id, who, { surface: false });
          for (const [what, o] of Object.entries(motion(id, name, { who, M }))) all.push({ id, who, name, what, ...o });
          M.m.dispose();
        }
      }
    // (The same thing on many weapons is one line: its worst.)
    const same = new Map();
    for (const c of all) {
      const k = `${c.name}|${c.what}`,
        o = same.get(k);
      if (!o) same.set(k, { ...c, cases: 1 });
      else {
        const n = o.n + c.n;
        if (c.worst > o.worst) Object.assign(o, c);
        o.n = n;
        o.cases++;
      }
    }
    for (const c of [...same.values()].sort((a, b) => b.worst / b.limit - a.worst / a.limit).slice(0, top)) console.log(`${c.worst.toFixed(1).padStart(6)}  ${c.name}: ${c.what}; ${c.n} frames, ${c.cases} men; worst ${c.id} (${c.who}) at ${c.at.toFixed(2)} s`);
    const kinds = {};
    for (const c of all) {
      const k = (kinds[c.what] ||= { frames: 0, cases: 0, worst: 0 });
      k.frames += c.n;
      k.cases++;
      k.worst = Math.max(k.worst, c.worst);
    }
    console.log('\nby kind: frames, cases, worst');
    for (const [k, v] of Object.entries(kinds).sort((a, b) => b[1].frames - a[1].frames)) console.log(`${String(v.frames).padStart(6)} ${String(v.cases).padStart(5)} ${v.worst.toFixed(1).padStart(7)}  ${k}`);
    console.log(`\n${all.reduce((n, c) => n + c.n, 0)} frames that jar, ${ids.length} weapons, ${names.length} runs, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
    if (opt.json) writeFileSync(opt.json, JSON.stringify(all));
  } else {
    const names = [...Object.keys(STATES), ...Object.keys(CHANGES)].filter((n) => !opt.state || n.includes(opt.state));
    const all = [];
    for (const id of ids) {
      const cache = [man(id, 0), man(id, 1)];
      for (const state of names) all.push(check(id, state, { cache }));
      for (const M of cache) M.m.dispose();
    }
    const cm = (d) => (d * 100).toFixed(1).padStart(5);
    all.sort((a, b) => b.d - a.d);
    console.log(`deepest (cm):`);
    for (const c of all.slice(0, top)) console.log(`${cm(c.d)}  ${c.id}, ${c.state} (${c.who}): ${c.what}`);
    const sums = (key, title) => {
      const T = {};
      for (const c of all) {
        const t = (T[key(c)] ||= [0, 0, 0, 0]);
        t[0] += c.d * 100;
        t[1] = Math.max(t[1], c.d * 100);
        if (c.d > 0.02) t[2]++;
        if (c.d > 0.05) t[3]++;
      }
      console.log(`\n${title}: all added up, deepest (cm), over 2 cm, over 5 cm`);
      for (const [k, t] of Object.entries(T).sort((a, b) => b[1][0] - a[1][0]).slice(0, Math.max(top, 20))) console.log(`${t[0].toFixed(0).padStart(6)} ${t[1].toFixed(1).padStart(5)} ${String(t[2]).padStart(4)} ${String(t[3]).padStart(4)}  ${k}`);
    };
    if (opt.by === 'gun') sums((c) => c.id, 'by weapon');
    else if (opt.by === 'state') sums((c) => c.state, 'by state');
    else sums((c) => c.what.replace(/(\w+)[LR]$/, '$1'), 'by kind');
    const bad = {};
    for (const c of all) for (const [w, over] of Object.entries(c.bad)) (bad[w] ||= []).push([over, `${c.id}, ${c.state}`]);
    console.log('\nbent, twisted or off the gun: cases, the worst past the limit');
    for (const [w, L] of Object.entries(bad)) {
      L.sort((a, b) => b[0] - a[0]);
      console.log(`${String(L.length).padStart(5)}  ${w}: ${L.slice(0, 4).map(([o, n]) => `${o.toFixed(0)} (${n})`).join(', ')}`);
    }
    const over = (x) => all.filter((c) => c.d > x).length;
    console.log(`\nALL: ${all.reduce((n, c) => n + c.d * 100, 0).toFixed(0)} cm in ${all.length} cases; over 1 cm ${over(0.01)}, over 2 cm ${over(0.02)}, over 5 cm ${over(0.05)}; deepest ${cm(all[0].d)} cm; ${((performance.now() - t0) / 1000).toFixed(0)} s`);
    if (opt.json) writeFileSync(opt.json, JSON.stringify(all));
    if (opt.against) {
      const was = new Map(JSON.parse(readFileSync(opt.against)).map((c) => [`${c.id}|${c.state}`, c]));
      let eye = [0],
        aim = [0];
      for (const c of all) {
        const w = was.get(`${c.id}|${c.state}`);
        // (Standing still, and with something he aims.)
        if (STATES[c.state]?.speed || ['melee', 'grenade'].includes(kindOf(c.id))) continue;
        c.eye?.forEach((e, i) => {
          if (!w?.eye?.[i]) return;
          const d = Math.abs(e[1] - w.eye[i][1]) * 1000;
          if (d > eye[0]) eye = [d, `${c.id}, ${c.state}`];
          const a = Math.acos(Math.min(1, c.aim[i].reduce((n, x, k) => n + x * w.aim[i][k], 0))) * DEG;
          if (a > aim[0]) aim = [a, `${c.id}, ${c.state}`];
        });
      }
      console.log(`against ${opt.against}: the eye up or down by up to ${eye[0].toFixed(2)} mm (${eye[1]}), the gun's direction by up to ${aim[0].toFixed(3)} degrees (${aim[1]})`);
    }
  }
}
