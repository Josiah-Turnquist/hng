// A living man hit: for a quarter of a second his body gives away from the shot
// and comes back. The shoulder on that side goes back for a hit in the arm or
// chest, the hips give for one in the leg, and he ducks from one to the head.
//
// Laid over the pose once it is made (SoldierModel.update), and only on the
// bones that are drawn: the pose itself, and with it his hit zones, his eye, the
// muzzle and where the gun points, are as if nothing had happened. On his feet
// the arms and the gun go with his chest as one piece, so his hands stay where
// they hold it; lying or sitting his hands (and the gun, or the wheel) stay where
// they are and his shoulders move behind them.
//
//   flinch(model, { zone, side, x, z })   // zone: 'chest' | 'arm' | 'leg' | 'head'; side: 1 right, -1 left;
//                                         // x, z: the way the shot went (world)
//   model.flinch                          // the one under way, or null (soldierModel.js calls its lay)
import * as THREE from 'three';
import { B, BIND, PARENT, BODY_BONES, Pose, ModelPose, setModelRotation, frameRotation } from './soldierRig.js';

export const FLINCH_TIME = 0.28; // s: the whole of it
const GIVE = 0.07; // s: of it, until he has given all the way
const GIVE_MOVING = 0.11; // (and as he gets in or out, when his arms are already on their way somewhere)
const SEAT = 0.12; // s: getting in or out in the middle of it, how long his hands take to stay behind or go with him

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const AX = new THREE.Vector3(1, 0, 0),
  AY = new THREE.Vector3(0, 1, 0),
  AZ = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion(),
  _q1 = new THREE.Quaternion(),
  _v = new THREE.Vector3();

// How far each part of him goes, as one list of numbers so that a second hit
// can take over from wherever the first has him.
const TILT_X = 0, // the chest over to the right and
  TILT_Z = 1, // to the back (rad)
  YAW = 2, // and turned, + to the left (rad)
  HIP_X = 3, // the hips to the right and
  HIP_Z = 4, // to the back (m),
  DROP = 5, // down (m),
  ROLL = 6, // and over to the right (rad)
  NOD = 7, // the head down (rad)
  LEG_L = 8, // lying: this leg drawn out to its side (rad)
  LEG_R = 9,
  N = 10;

function give({ zone, side }, x, z, to) {
  to.fill(0);
  if (zone === 'leg') {
    to[HIP_X] = 0.05 * x;
    to[HIP_Z] = 0.05 * z;
    to[DROP] = 0.06;
    to[ROLL] = 0.1 * side;
    to[TILT_X] = 0.05 * side;
    to[TILT_Z] = -0.07;
    to[side < 0 ? LEG_L : LEG_R] = 0.14;
  } else if (zone === 'head') {
    to[TILT_X] = 0.05 * x;
    to[TILT_Z] = -0.12;
    to[DROP] = 0.045;
    to[NOD] = 0.4;
  } else {
    const arm = zone === 'arm';
    to[TILT_X] = (arm ? 0.1 : 0.16) * x;
    to[TILT_Z] = (arm ? 0.08 : 0.15) * z;
    // (Struck to one side of his middle he is turned by it.)
    to[YAW] = -(arm ? 0.32 : 0.22) * side * z;
  }
}

export function flinch(model, hit) {
  // The way the shot went, as he faces.
  _v.set(hit.x, 0, hit.z).applyQuaternion(_q.copy(model.root.quaternion).invert());
  const l = Math.hypot(_v.x, _v.z) || 1;
  const was = model.flinch,
    f = (model.flinch ||= new Flinch());
  f.from.set(f.now);
  if (!was) f.sits = -1;
  f.t = 0;
  f.reach = 1;
  const mount = model.anim?.mount;
  f.give = mount && mount.t < mount.T ? GIVE_MOVING : GIVE;
  give(hit, _v.x / l, _v.z / l, f.to);
}

// (Worked in one man at a time.)
const P = new Pose(),
  M = new ModelPose();

class Flinch {
  constructor() {
    this.t = 0;
    this.reach = 1; // how much of it his arms let him do
    this.give = GIVE;
    this.sits = -1; // how far he counts as sitting (0..1; -1: not known yet)
    this.from = new Float64Array(N);
    this.to = new Float64Array(N);
    this.now = new Float64Array(N);
  }

  lay(m, dt, s) {
    this.t += Math.max(0, dt);
    if (this.t >= FLINCH_TIME || s.alive === false) return void (m.flinch = null);
    const up = smooth(this.t / this.give),
      back = 1 - smooth((this.t - this.give) / (FLINCH_TIME - this.give)),
      k = this.now;
    for (let i = 0; i < N; i++) k[i] = (this.from[i] + (this.to[i] - this.from[i]) * up) * back;
    // (Too far off to be seen.)
    if (m.arms.far) return;

    const O = m.mp, // as he is posed
      info = m.anim.info,
      sat = s.seated || s.ride ? 1 : 0,
      step = Math.max(0, dt) / SEAT,
      // (Not at once: his hands leapt after his shoulders as he got off.)
      sits = (this.sits = this.sits < 0 ? sat : Math.min(this.sits + step, Math.max(this.sits - step, sat))),
      lying = (1 - sits) * info.prone,
      feet = 1 - sits - lying,
      weld = m.arms.weld || 0;
    for (let i = 0; i < BODY_BONES; i++) P.q[i].copy(m.pose.q[i]);
    P.hips.copy(m.pose.hips);
    // The hips. (Crouched there is less further down to go, and on one knee they stay over it.)
    const hips = feet * (1 - (info.kneel || 0)),
      low = hips * (1 - 0.5 * info.crouch);
    P.hips.x += k[HIP_X] * hips;
    P.hips.z += k[HIP_Z] * hips;
    P.hips.y -= k[DROP] * low;
    P.q[B.hips].copy(O.q[B.hips]).premultiply(_q.setFromAxisAngle(AZ, -k[ROLL] * low));
    M.fk(P, B.hips, B.hips);
    // The chest: over and round, four tenths of it in the small of his back.
    const over = feet + 0.6 * sits,
      // His hands stay where they are when he lies or sits,
      held = sits + lying;
    for (let again = 0; ; again++) {
      // (Lying, up off the ground only: there is nowhere else for it to go.)
      const g = this.reach,
        tx = k[TILT_X] * over * g,
        tz = (k[TILT_Z] * over - k[DROP] * (feet - hips) + 0.27 * lying * Math.hypot(k[TILT_X], k[TILT_Z])) * g,
        turn = k[YAW] * (1 - 0.7 * lying - 0.15 * sits) * g;
      for (const [bone, part] of TORSO) {
        _q1.setFromAxisAngle(AY, turn * part).multiply(_q.setFromAxisAngle(AX, tz * part)).multiply(_q.setFromAxisAngle(AZ, -tx * part));
        setModelRotation(P, M, bone, _q1.multiply(O.q[bone]));
        M.fk(P, bone, bone);
      }
      M.fk(P, B.neck, B.handR);
      if (!held) break;
      let short = 0;
      for (const a of ARMS) {
        const h = a + 2;
        short = Math.max(short, limb(O, a, _v.copy(M.p[h]).lerp(O.p[h], held)));
        M.q[h].slerp(O.q[h], held);
        P.q[h].copy(M.q[a + 1]).invert().multiply(M.q[h]);
        const bent = wristBend(M, a + 1);
        if (bent > WRIST && bent > wristBend(O, a + 1) + 0.003) short = 1;
      }
      // (and with an arm at full stretch, or a wrist bent as far as one goes,
      // his shoulder can't go as far.)
      if (short < 0.002 || again === 5) break;
      this.reach *= 0.6;
      for (const a of ARMS) for (let i = a; i < a + 3; i++) P.q[i].copy(m.pose.q[i]);
    }
    // The head stays behind a little, unless his cheek is on the stock; ducking,
    // it goes down, or then off the stock to the side.
    // (Lying or sitting, where the rest of him has little way to go, any hit puts it down.)
    const nod = k[NOD] * (1 - 0.5 * lying) + 1.1 * held * Math.hypot(k[TILT_X], k[TILT_Z]);
    for (const [bone, part] of HEAD) {
      _q1.copy(M.q[bone]).slerp(O.q[bone], part * (1 - weld));
      _q1.premultiply(_q.setFromAxisAngle(AX, -nod * part * (1 - weld))).premultiply(_q.setFromAxisAngle(AZ, 0.6 * nod * part * weld));
      setModelRotation(P, M, bone, _q1);
      M.fk(P, bone, B.head);
    }
    // And his feet when he stands.
    if (hips > 0 && (k[DROP] || k[HIP_X] || k[HIP_Z]))
      for (const a of LEGS) {
        const f = a + 2;
        M.fk(P, a, a);
        limb(O, a, _v.copy(O.p[f]));
        M.q[f].copy(O.q[f]);
        P.q[f].copy(M.q[a + 1]).invert().multiply(M.q[f]);
      }
    if (lying > 0)
      for (const [a, i, side] of DRAWN)
        if (k[i]) {
          M.fk(P, a, a);
          setModelRotation(P, M, a, _q1.setFromAxisAngle(AY, side * k[i] * lying).multiply(M.q[a]));
        }

    const bones = m.bones;
    for (let i = 0; i < BODY_BONES; i++) bones[i].quaternion.copy(P.q[i]);
    bones[0].position.copy(P.hips);
    // A gun that is in neither hand: slung, it goes with his back.
    const gun = m.gun;
    if (gun && gun.parent === m.root && m.arms.holderOut === 'sling') {
      _q.copy(M.q[B.chest]).multiply(_q1.copy(O.q[B.chest]).invert());
      gun.position.sub(O.p[B.chest]).applyQuaternion(_q).add(M.p[B.chest]);
      gun.quaternion.premultiply(_q);
    }
  }
}
const TORSO = [
  [B.spine, 0.4],
  [B.chest, 1],
];
const WRIST = (74.5 * Math.PI) / 180; // (nearly) as far as a wrist bends (rad)
// How far the hand is bent off the line of the forearm (f: the forearm).
function wristBend(mp, f) {
  _d0.copy(BIND[f + 1]).sub(BIND[f]).normalize();
  return _d1.copy(_d0).applyQuaternion(_q.copy(mp.q[f]).invert().multiply(mp.q[f + 1])).angleTo(_d0);
}
const HEAD = [
  [B.neck, 0.5],
  [B.head, 1],
];
const ARMS = [B.upperArmL, B.upperArmR];
const LEGS = [B.thighL, B.thighR];
const DRAWN = [
  [B.thighL, LEG_L, -1],
  [B.thighR, LEG_R, 1],
];

// An arm or a leg (its first bone, a) whose upper end has moved, bent so that its
// lower end is at T: from how it was posed (O), the joint in its middle staying on
// the same side, and each bone turned no more than that takes. Returns how far
// short of T it stops (m).
const _u0 = new THREE.Vector3(),
  _u1 = new THREE.Vector3(),
  _p0 = new THREE.Vector3(),
  _p1 = new THREE.Vector3(),
  _n0 = new THREE.Vector3(),
  _n1 = new THREE.Vector3(),
  _d0 = new THREE.Vector3(),
  _d1 = new THREE.Vector3();
function limb(O, a, T) {
  const b = a + 1,
    c = a + 2,
    A = M.p[a];
  const l1 = O.p[b].distanceTo(O.p[a]),
    l2 = O.p[c].distanceTo(O.p[b]);
  _u0.copy(O.p[c]).sub(O.p[a]).normalize();
  _p0.copy(O.p[b]).sub(O.p[a]);
  _p0.addScaledVector(_u0, -_p0.dot(_u0));
  // (Quite straight: the way the joint would bend.)
  if (_p0.lengthSq() < 1e-6) _p0.set(0, 0, a >= B.thighL ? -1 : 1).applyQuaternion(O.q[a]);
  _u1.copy(T).sub(A);
  const all = _u1.length(),
    d = Math.min((l1 + l2) * 0.9998, Math.max(Math.abs(l1 - l2) + 0.01, all));
  _u1.normalize();
  _p1.copy(_p0).addScaledVector(_u1, -_p0.dot(_u1)).normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d),
    out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  _n0.crossVectors(_u0, _p0);
  _n1.crossVectors(_u1, _p1);
  // The middle joint, and the lower end.
  M.p[b].copy(A).addScaledVector(_u1, along).addScaledVector(_p1, out);
  M.p[c].copy(A).addScaledVector(_u1, d);
  for (const [i, j] of [[a, b], [b, c]]) {
    frameRotation(_d0.copy(O.p[j]).sub(O.p[i]), _n0, _d1.copy(M.p[j]).sub(M.p[i]), _n1, _q);
    M.q[i].copy(_q).multiply(O.q[i]);
    P.q[i].copy(M.q[PARENT[i]]).invert().multiply(M.q[i]);
  }
  return Math.max(0, all - d);
}
