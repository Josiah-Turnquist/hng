// Weapon handling for the soldier: where the gun is (shouldered, low ready,
// port arms when sprinting, pistols, grenades), the right hand holding the grip,
// the left hand reaching the support grip by two-bone IK, recoil, and the
// reload / bolt / throw / bandage / use gestures.
import * as THREE from 'three';
import { B, BIND, LEN, PALM_X, solveTwoBone, setModelRotation, quatFromAxes, poseHand, gripCenter } from './soldierRig.js';
import { clamp, lerp, smooth, yawOf, AX, AY, AZ, qAxis, outward, TAU } from './soldierAnim.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _q3 = new THREE.Quaternion(),
  _v = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _v3 = new THREE.Vector3(),
  _m = new THREE.Matrix4();
// (Scratch for turning the shooting hand round the grip.)
const _rc = new THREE.Vector3(),
  _ra = new THREE.Vector3(),
  _rq = new THREE.Quaternion(),
  _rf = new THREE.Vector3(),
  _rd = new THREE.Vector3(),
  _rh = new THREE.Vector3(),
  _gu = new THREE.Vector3(),
  _gp = new THREE.Vector3(),
  _gq = new THREE.Vector3(),
  _ge = new THREE.Vector3(),
  _gf = new THREE.Vector3();

// A transform (rotation + position), model space.
export class Xf {
  constructor() {
    this.q = new THREE.Quaternion();
    this.p = new THREE.Vector3();
  }
  copy(o) {
    this.q.copy(o.q);
    this.p.copy(o.p);
    return this;
  }
  lerp(o, t) {
    if (t <= 0) return this;
    if (t >= 1) return this.copy(o);
    this.q.slerp(o.q, t);
    this.p.lerp(o.p, t);
    return this;
  }
  // Place so that local point `anchor` lands on model point `at`.
  placeAnchor(anchor, at) {
    this.p.copy(anchor).applyQuaternion(this.q).negate().add(at);
    return this;
  }
  point(local, out) {
    return out.copy(local).applyQuaternion(this.q).add(this.p);
  }
}

// Precompute how the hands hold a gun model. kind: rifle|smg|lmg|pistol|launcher|grenade|melee|binoculars.
// (A close-combat weapon's handle runs along its length, through the fist:
// its model gives gripRake, about 90 degrees.)
export function weaponInfo(gun, kind) {
  const a = gun.userData?.anchors || gun.anchors || {};
  const meta = gun.userData?.meta || gun.meta || {};
  const parts = gun.userData?.parts || gun.parts || {};
  const get = (n, d) => (a[n] ? a[n].clone() : d ? V(...d) : null);
  // (Kits and the wrench are held like a grenade: in the fist, nothing at the shoulder.)
  const pistolLike = kind === 'pistol' || kind === 'grenade' || kind === 'melee' || kind === 'binoculars' || kind === 'kit' || kind === 'wrench';
  const anchors = {
    gripR: get('gripR', pistolLike ? [0, -0.05, 0.02] : [0, -0.045, 0.07]),
    gripL: get('gripL', null),
    shoulder: get('shoulder', null),
    muzzle: get('muzzle', [0, 0, kind === 'pistol' ? -0.12 : -0.8]),
    rearSight: get('rearSight', null),
    frontSight: get('frontSight', null),
    boltHandle: get('boltHandle', null) || get('chargingHandle', null),
    clipGuide: get('clipGuide', null),
    magWell: get('magWell', null),
    trigger: get('trigger', [0, -0.05, 0]),
    eyepiece: get('scopeEye', null), // (binoculars: held to the eyes there)
  };
  if (!anchors.shoulder && !pistolLike) anchors.shoulder = V(0, -0.08, 0.3);
  // Right hand: the grip runs down and back through the fist.
  const rake = meta.gripRake ?? (kind === 'rifle' ? 0.9 : kind === 'grenade' ? 0 : kind === 'melee' ? Math.PI / 2 : 0.42);
  const g = V(0, -Math.cos(rake), Math.sin(rake)).normalize();
  const Xh = V(1, 0, 0),
    Zh = g.clone(),
    Yh = new THREE.Vector3().crossVectors(Zh, Xh);
  const qHG = quatFromAxes(Xh, Yh, Zh, new THREE.Quaternion()).invert();
  // The grip lies against the palm: its center sits its radius in front of it
  // (rifle wrist ~3.8 cm thick, pistol and SMG grips ~3 x 5 cm; est.).
  const gripRadius = meta.gripRadius ?? (kind === 'pistol' ? 0.015 : kind === 'smg' ? 0.017 : kind === 'grenade' ? 0.016 : kind === 'melee' ? 0.014 : 0.019);
  const tHG = gripCenter(1, gripRadius).sub(anchors.gripR.clone().applyQuaternion(qHG));
  // Left hand: under the fore-end (cupped), around a vertical front grip, or
  // (a launcher without one: bazooka M1A1, Panzerfaust) cupping the tube itself,
  // its anchor lying under the tube near the bore line (meta.foregrip: 'vertical'
  // | 'tube' | 'fore' overrides the guess).
  let qLG = null,
    tLG = null,
    leftGrip = null;
  let foreRadius = meta.foreRadius ?? (kind === 'smg' ? 0.018 : 0.021);
  // An upright front grip leans forward by vertRake (rad from vertical) and is
  // vertRadius thick; binoculars give theirs (each half held round its length).
  const vertRake = meta.foregripRake ?? 0.3,
    vertRadius = meta.foregripRadius ?? 0.017;
  if (anchors.gripL) {
    const gl0 = anchors.gripL;
    const off = Math.hypot(gl0.x, gl0.y);
    const tube = meta.foregrip === 'tube' || (kind === 'launcher' && !meta.foregrip && off < 0.085);
    const vertical = !tube && (meta.foregrip === 'vertical' || kind === 'pistol' || kind === 'launcher');
    leftGrip = tube ? 'tube' : vertical ? 'vertical' : 'fore';
    // Tube radius: from the gun when given, else the anchor's depth under the
    // bore less a hand's half thickness (est. 3.5 cm), 2.5 to 5 cm.
    if (tube) foreRadius = meta.foreRadius ?? Math.min(0.05, Math.max(0.025, off - 0.035));
    let H;
    let palm;
    if (vertical) {
      const gl = V(0, -Math.cos(vertRake), Math.sin(vertRake));
      H = quatFromAxes(V(1, 0, 0), new THREE.Vector3().crossVectors(gl, V(1, 0, 0)), gl, new THREE.Quaternion());
      palm = gripCenter(-1, vertRadius);
    } else {
      // Fore-end lying across the palm, the fingers curling up its right side
      // and the thumb along its left: the palm faces up and a little right.
      const fingers = V(0.86, -0.1, -0.5).normalize(); // wrist -> knuckles
      const Y = fingers.clone().negate();
      const X = V(0.3, 0.95, 0.05);
      X.addScaledVector(Y, -X.dot(Y)).normalize();
      const Z = new THREE.Vector3().crossVectors(X, Y);
      H = quatFromAxes(X, Y, Z, new THREE.Quaternion());
      palm = gripCenter(-1, foreRadius);
    }
    qLG = H.invert();
    // The held cylinder's center: the anchor, or for a tube the bore line there.
    const center = tube ? V(0, 0, gl0.z) : gl0;
    tLG = palm.sub(center.clone().applyQuaternion(qLG));
  }
  return {
    gun,
    kind,
    ...supportHolds(anchors, leftGrip, foreRadius, parts, kind),
    gripRadius,
    gripAxis: g, // the grip's slope through gripR (gun space: down and back)
    foreRadius,
    vertRake,
    vertRadius,
    leftGrip,
    straightPull: !a.boltHandle,
    anchors,
    meta,
    parts,
    qHG,
    tHG,
    qLG,
    tLG,
    shouldered: !!anchors.shoulder && !pistolLike,
    boltPart: parts.bolt || null,
    magPart: parts.magazine || parts.mag || null,
    boltRest: parts.bolt ? { p: parts.bolt.position.clone(), q: parts.bolt.quaternion.clone() } : null,
  };
}

// How the support hand cups what it holds (a fore-end, a launcher's tube, a
// magazine or its housing, the rim of a drum): a round part of radius r whose
// middle is at c and which runs along axis (gun space); n0: the way the palm
// faces at rest; th and al: the least, the greatest and the best roll of the
// hand round the part and turn along it (rad); slide: how far back along it
// the hand may move to be in easy reach (m). hold: the usual one. front: for
// the machine guns whose anchor is on the butt, as they are held lying behind
// the bipod: the barrel jacket, where the hand goes when he is on his feet.
// (The gun models put the anchor on the underside of the wood, about 1.5 cm
// below its middle, and a fore-end is about 3.4 cm thick there: measured on
// all of them.)
function supportHolds(an, leftGrip, foreRadius, parts, kind) {
  const L = an.gripL;
  if (!L || leftGrip === 'vertical' || kind === 'grenade') return { hold: null, front: null };
  const D = Math.PI / 180;
  const under = (x, y, z, r, slide = 0) => ({ c: V(x, y, z), r, axis: V(0, 0, -1), n0: V(0, 1, 0), th: [5 * D, 45 * D, 22 * D], al: [0, 36 * D, 24 * D], slide });
  if (leftGrip === 'tube') return { hold: under(0, 0, L.z, foreRadius, 0.08), front: null };
  if (L.z > 0.1) return { hold: under(L.x, L.y - 0.013, L.z, 0.018), front: under(0, -0.004, -0.31, 0.026, 0.06) };
  const well = an.magWell;
  if (well && L.y <= -0.055 && Math.abs(well.z - L.z) < 0.03) {
    const mag = parts.magazine || parts.mag;
    const box = mag ? partBox(mag) : null;
    const size = box ? box.getSize(new THREE.Vector3()) : null;
    if (size && size.z > 0.11 && size.y > 0.11 && kind === 'smg') {
      // A drum: cupped from below and in front, the fingers up its right face.
      const R = size.z / 2,
        r = 0.026,
        a = 50 * D;
      const m = box.getCenter(new THREE.Vector3());
      return { hold: { c: V(m.x, m.y - Math.cos(a) * (R - r), m.z - Math.sin(a) * (R - r)), r, axis: V(0, Math.sin(a), -Math.cos(a)), n0: V(0, Math.cos(a), Math.sin(a)), th: [0, 40 * D, 20 * D], al: [0, 36 * D, 20 * D], slide: 0 }, front: null };
    }
    // A box magazine or its housing: the palm against its left side, the
    // fingers round its front, the thumb up along it.
    return { hold: upright(L), front: null };
  }
  const back = well ? well.z - 0.085 : an.gripR.z - 0.16;
  return { hold: under(L.x, L.y + 0.013, L.z, 0.0195, clamp(back - L.z, 0, 0.2)), front: null };
}
// A part's bounds in the gun's own space, wherever the gun is.
function partBox(part) {
  const box = new THREE.Box3(),
    b = new THREE.Box3();
  part.traverse((o) => {
    if (!o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    b.copy(o.geometry.boundingBox);
    for (let q = o; q && q.parent; q = q.parent) {
      q.updateMatrix();
      b.applyMatrix4(q.matrix);
      if (q === part) break;
    }
    box.union(b);
  });
  return box;
}
const upright = (c, r = 0.02) => ({ c: c.clone(), r, axis: V(0, 1, 0), n0: V(1, 0, 0), th: [-0.35, 0.7, 0.17], al: [-0.17, 0.5, 0.17], slide: 0 });
// A part lies in the cup of the palm, 6 cm from the wrist, sunk 4 mm into the
// flesh (as in first person: soldierFP.js).
const FORE_Y = -0.06,
  FORE_CUP = 0.004;

// Hand transform that holds the gun (gun transform G) -> wrist position + rotation.
export function handFromGun(G, qHandGun, tHandGun, out) {
  out.q.copy(G.q).multiply(_q.copy(qHandGun).invert());
  out.p.copy(tHandGun).applyQuaternion(out.q).negate().add(G.p);
  return out;
}
export function gunFromHand(H, qHandGun, tHandGun, out) {
  out.q.copy(H.q).multiply(qHandGun);
  out.p.copy(tHandGun).applyQuaternion(H.q).add(H.p);
  return out;
}

const env = (t, a = 0.12, b = 0.86) => smooth(0, a, t) * (1 - smooth(b, 1, t));
// Piecewise path through keyframes [[t, value]] with smoothstep between them.
function keys(t, ks, out) {
  if (t <= ks[0][0]) return out.copy(ks[0][1]);
  for (let i = 0; i < ks.length - 1; i++) {
    const [t0, a] = ks[i],
      [t1, b] = ks[i + 1];
    if (t <= t1) return out.copy(a).lerp(b, smooth(t0, t1, t));
  }
  return out.copy(ks[ks.length - 1][1]);
}

// A close-combat weapon in the right hand, chest frame (m; rad: pitch raising
// the point, yaw turning it left, roll): carried low with the point up and
// forward; a thrust drawn back (cock) and driven out (out); a swing raised over
// the shoulder (raise), brought down in front (strike) and followed through low
// to the left (follow). The blow lands at the action's `hit` fraction.
const MELEE_KEYS = {
  carry: { stab: [0.2, -0.27, -0.24, 0.85, 0.2, -0.3], swing: [0.2, -0.27, -0.2, 1.1, 0.1, -0.2] },
  cock: [0.23, -0.17, -0.06, 0.25, 0.1, -0.1],
  out: [0.06, 0.0, -0.5, 0.0, 0.05, 0],
  raise: [0.25, 0.3, 0.04, 1.95, -0.3, -0.4],
  strike: [0.05, 0.04, -0.48, 0.1, 0.4, 0.7],
  follow: [-0.12, -0.3, -0.34, -0.8, 0.6, 0.9],
};
const _mk = [new Xf(), new Xf()];

// How a long gun is carried when it is not aimed (see _gunPose): turn and rise
// of the barrel and roll about it (rad), and the grip's place in front of the
// chest (m from the middle of the chest; x to his right, y up, z behind).
const CARRY = {
  rifle: {
    ready: { turn: 0.72, rise: -0.26, roll: 0, x: 0.16, y: -0.17, z: -0.22 },
    crouch: { turn: 0.5, rise: -0.04, roll: 0, x: 0.16, y: -0.11, z: -0.19 },
    easy: { turn: 1.15, rise: 0.42, roll: 0.1, x: 0.13, y: -0.27, z: -0.19 },
    easy2: { turn: 0.95, rise: -0.42, roll: 0, x: 0.15, y: -0.21, z: -0.23 },
    port: { turn: 1.1, rise: 0.55, roll: 0, x: 0.14, y: -0.17, z: -0.2 },
    hip: { turn: 0.05, rise: 0, roll: 0, x: 0.17, y: -0.12, z: -0.16 },
  },
  smg: {
    ready: { turn: 0.6, rise: -0.35, roll: 0, x: 0.14, y: -0.1, z: -0.2 },
    crouch: { turn: 0.45, rise: -0.1, roll: 0, x: 0.14, y: -0.1, z: -0.22 },
    easy: { turn: 0.9, rise: -0.42, roll: 0, x: 0.14, y: -0.2, z: -0.18 },
    easy2: { turn: 1.1, rise: 0.25, roll: 0.05, x: 0.12, y: -0.22, z: -0.2 },
    port: { turn: 1.05, rise: 0.5, roll: 0, x: 0.13, y: -0.14, z: -0.22 },
    hip: { turn: 0.05, rise: 0, roll: 0, x: 0.16, y: -0.1, z: -0.18 },
  },
  lmg: {
    ready: { turn: 0.7, rise: -0.12, roll: 0, x: 0.18, y: -0.2, z: -0.12 },
    crouch: { turn: 0.5, rise: 0, roll: 0, x: 0.17, y: -0.15, z: -0.16 },
    easy: { turn: 1.05, rise: 0.12, roll: 0, x: 0.15, y: -0.25, z: -0.17 },
    easy2: { turn: 0.9, rise: -0.16, roll: 0, x: 0.16, y: -0.21, z: -0.16 },
    port: { turn: 1.1, rise: 0.42, roll: 0, x: 0.15, y: -0.18, z: -0.2 },
    hip: { turn: 0.05, rise: 0, roll: 0, x: 0.18, y: -0.16, z: -0.12 },
  },
};
function carryMix(out, k, w) {
  for (const n in k) out[n] = w >= 1 ? k[n] : (out[n] || 0) + (k[n] - (out[n] || 0)) * w;
  return out;
}

const ARM_R = [B.upperArmR, B.forearmR, B.handR],
  ARM_L = [B.upperArmL, B.forearmL, B.handL];
const ELBOW_UP = 0.055, // the elbow's middle above the ground when it rests on it (m)
  ELBOW_STEP = 0.1;

export class SoldierArms {
  constructor(anim) {
    this.anim = anim;
    this.info = null;
    this.G = new Xf(); // gun, model space (final)
    this.Gt = new Xf(); // desired gun
    this.handR = new Xf();
    this.handL = new Xf();
    this.gripRoll = null; // the shooting hand's turn round the grip (rad), eased
    this.gripSwing = 0; // and the elbow's swing round the shoulder-wrist line
    this._gripBest = { roll: 0, swing: 0 };
    this._qHG = new THREE.Quaternion();
    this._tHG = new THREE.Vector3();
    // The gun's place in the support hand as it holds it now, and the hand's
    // roll round the part it holds and turn along it (rad), eased.
    this.qLGcur = new THREE.Quaternion();
    this.tLGcur = new THREE.Vector3();
    this.holdTh = null;
    this.holdAl = 0;
    this._holdBest = { th: 0, al: 0 };
    this.frontK = 1; // 1: a machine gun held by its barrel jacket, 0: by the butt
    this.hot = 0; // just fired: the gun kept up at the hip
    this.trail = 0; // sprinting with the rifle in one hand
    this.easy = 0; // standing easy, the rifle across the body
    this.tmp = new Xf();
    this.tmp2 = new Xf();
    this.holder = 'right';
    this.sight = { p: new THREE.Vector3(), d: new THREE.Vector3() };
    this.weld = 0;
    this.gunVisible = true;
    this.released = false; // grenade left the hand during a throw
    // Finger curls per hand (current and target): fingers, index, thumb.
    this.fingers = { [1]: [0.35, 0.3, 0.25, 0], [-1]: [0.35, 0.3, 0.25, 0] };
    this.fingerT = { [1]: [0.35, 0.3, 0.25, 0], [-1]: [0.35, 0.3, 0.25, 0] };
  }

  // Set a hand's grip target: c fingers, i index, t thumb (0 open .. 1 closed),
  // wrap: radius of a grip the fingers close round (0 = none).
  grip(side, c, i = c, t = c, wrap = 0) {
    const g = this.fingerT[side];
    g[0] = c;
    g[1] = i;
    g[2] = t;
    g[3] = wrap;
  }
  // Ease the fingers toward their targets and write them to the pose.
  applyFingers(pose, dt) {
    const k = dt > 0 ? 1 - Math.exp(-18 * Math.min(dt, 0.1)) : 1;
    for (const side of [1, -1]) {
      const f = this.fingers[side],
        g = this.fingerT[side];
      for (let n = 0; n < 3; n++) f[n] += (g[n] - f[n]) * k;
      f[3] = g[3];
      poseHand(pose, side, f[0], f[1], f[2], 0, f[3], side < 0 && f[3] > 0 && this.cupped ? this._cup : undefined);
    }
  }

  setWeapon(info) {
    this.holdTh = null;
    this.gripRoll = null;
    this.gripSwing = 0;
    if (this.info?.boltPart && this.info.boltRest) {
      this.info.boltPart.position.copy(this.info.boltRest.p);
      this.info.boltPart.quaternion.copy(this.info.boltRest.q);
    }
    this.info = info;
  }

  // chest-frame point -> model
  cp(x, y, z, out) {
    const mp = this.anim.mp;
    return out.set(x, y, z).applyQuaternion(mp.q[B.chest]).add(mp.p[B.chest]);
  }
  chestYaw() {
    const mp = this.anim.mp;
    const prone = this.anim.info.prone;
    _v.set(0, 0, -1).applyQuaternion(mp.q[B.chest]);
    _v2.set(0, 1, 0).applyQuaternion(mp.q[B.chest]);
    return prone > 0.5 ? yawOf(_v2.x, _v2.z) : yawOf(_v.x, _v.z);
  }

  // How he carries the gun when he is not aiming, eased between: standing easy
  // (a while after he last moved or fired), running (port arms), just fired
  // from the hip (kept up for a second and a half).
  _carryState(dt, s) {
    const anim = this.anim,
      sm = anim.sm;
    dt = Math.min(dt, 0.1);
    const g = anim.g;
    const up = 1 - anim.info.prone;
    this.port = up * (1 - anim.info.crouch) * Math.max(g ? g.run : 0, sm.sprint) * sm.moving;
    this.hotT = s.recoil > 0.3 ? 1.5 : Math.max(0, (this.hotT || 0) - dt);
    this.hot += ((this.hotT > 0 ? 1 : 0) - this.hot) * (1 - Math.exp(-(this.hotT > 0 ? 20 : 4) * dt));
    this.easy = (sm.relax || 0) * up;
    // (He looks down at a reload or a bandage, and up again before it is done.)
    const a = s.action;
    anim.lookDown = a === 'reload' || a === 'bandage' ? env(clamp(s.actionT || 0, 0, 1), 0.16, 0.7) : 0;
    // Running flat out, some men trail the rifle in the right hand at its
    // balance, the other arm pumping (from the bare man's swing: _swingArm).
    const trail = this.info.kind === 'rifle' && this.info.anchors.gripL && anim.habit < 0.45 && !a && this.hotT <= 0 && !s.aiming ? sm.sprint * up * (1 - anim.info.crouch) : 0;
    this.trail += (smooth(0.35, 0.95, trail) - this.trail) * (1 - Math.exp(-7 * dt));
    if (this.trail < 0.002) this.trail = 0;
    this.frontK += ((anim.info.prone > 0.5 && !(sm.crawl > 0.5) ? 0 : 1) - this.frontK) * (1 - Math.exp(-6 * dt));
    if (Math.abs(this.frontK - Math.round(this.frontK)) < 0.002) this.frontK = Math.round(this.frontK);
  }

  // Desired gun transform without actions.
  _gunPose(s, out) {
    const info = this.info,
      an = info.anchors,
      anim = this.anim,
      sm = anim.sm,
      mp = anim.mp;
    const aim = sm.aim,
      prone = anim.info.prone,
      seated = anim.info.seated;
    const cy = this.chestYaw();
    const A = this.tmp,
      L = this.tmp2;
    A.q.setFromAxisAngle(AY, sm.yaw).multiply(qAxis(_q, AX, sm.pitch));
    // Small breathing sway on the aimed weapon.
    const t = anim.time;
    A.q.multiply(qAxis(_q, AX, Math.sin(t * 1.3) * 0.004)).multiply(qAxis(_q, AY, Math.sin(t * 0.9 + 1) * 0.004));
    if (info.kind === 'pistol') {
      const eye = this.cp(0.035, 0.4, -0.06, _v3);
      _v.set(0, 0, -1).applyQuaternion(A.q);
      _v2.copy(eye).addScaledVector(_v, 0.56).add(_v3.set(0.01, -0.07, 0));
      A.placeAnchor(an.gripR, _v2);
      L.q.setFromAxisAngle(AY, cy + 0.15).multiply(qAxis(_q, AX, -0.85));
      L.placeAnchor(an.gripR, this.cp(0.09, -0.06, -0.3, _v));
    } else if (info.kind === 'melee') {
      this._meleePose(s, an, L);
      A.copy(L);
    } else if (info.kind === 'binoculars') {
      // In use (aiming): up at the eyes, looking where he looks. Otherwise in
      // both hands in front of the chest, tipped down a little.
      const eye = this.cp(0, 0.42, -0.1, _v3);
      _v.set(0, 0, -1).applyQuaternion(A.q);
      A.placeAnchor(an.eyepiece || an.gripR, _v2.copy(eye).addScaledVector(_v, 0.015));
      L.q.setFromAxisAngle(AY, cy).multiply(qAxis(_q, AX, -0.35));
      L.placeAnchor(an.eyepiece || an.gripR, this.cp(0, 0.1, -0.3, _v));
    } else if (info.kind === 'grenade') {
      A.q.copy(mp.q[B.chest]).multiply(qAxis(_q, AX, 0.4));
      A.placeAnchor(an.gripR, this.cp(0.24, 0.3, 0.06, _v));
      L.q.copy(mp.q[B.chest]);
      L.placeAnchor(an.gripR, this.cp(0.15, -0.04, -0.24, _v));
    } else {
      const launcher = info.kind === 'launcher',
        lmg = info.kind === 'lmg';
      // (Aimed: the butt in the pocket of the shoulder, inside the joint.)
      const pocket = launcher ? this.cp(0.15, 0.29, 0.0, _v) : this.cp(0.105, 0.168, -0.1, _v);
      A.placeAnchor(an.shoulder, pocket);
      if (launcher) {
        L.q.setFromAxisAngle(AY, cy + 0.1).multiply(qAxis(_q, AX, -0.12));
        L.placeAnchor(an.shoulder, this.cp(0.17, 0.27, 0.02, _v));
      } else {
        // How he carries it when he is not aiming: the barrel turned left
        // across him by turn and raised by rise (rad), the grip at x, y, z in
        // front of the chest. On the move at the ready, the butt under the
        // right elbow; standing easy, the rifle across the belly; running, at
        // port arms, the barrel up past the left shoulder; just fired, at the
        // hip, pointing where he looks.
        const C = this._carry || (this._carry = { turn: 0, rise: 0, x: 0, y: 0, z: 0 });
        const K = lmg ? CARRY.lmg : info.kind === 'smg' ? CARRY.smg : CARRY.rifle;
        carryMix(C, K.ready, 1);
        carryMix(C, K.crouch, anim.info.crouch);
        carryMix(C, anim.habit < 0.5 ? K.easy : K.easy2, this.easy);
        carryMix(C, K.port, this.port || 0);
        carryMix(C, K.hip, this.hot);
        // The stride in it: it rides up and down and swings a little with each
        // step, a moment after the body.
        const g = anim.g || { run: 0, sprint: 0 };
        const mv = sm.moving * (1 - prone) * (0.35 * smooth(0.2, 1.4, sm.speed) + 0.65 * g.run);
        const ph = anim.phase * TAU - 0.5;
        const swing = Math.cos(ph) * mv,
          bob = Math.cos(2 * ph + 0.8) * mv;
        const breathe = Math.sin(t * 1.6 - 0.5);
        L.q.setFromAxisAngle(AY, cy + C.turn + 0.07 * swing);
        L.q.multiply(qAxis(_q, AX, C.rise + 0.05 * bob + 0.006 * breathe + this.hot * sm.pitch)).multiply(qAxis(_q, AZ, C.roll + 0.05 * swing));
        L.placeAnchor(an.gripR, this.cp(C.x + 0.018 * swing, C.y + 0.016 * bob + 0.003 * breathe, C.z, _v));
      }
    }
    // Prone and not aiming: rifle lies forward in the hands.
    if (prone > 0.01) {
      const P = this.tmp4 || (this.tmp4 = new Xf());
      const fy = cy;
      P.q.setFromAxisAngle(AY, fy + 0.15).multiply(qAxis(_q, AX, -0.04));
      const cw = Math.sin(anim.crawlPhase * TAU) * anim.sm.crawl;
      _v2.set(0.12, 0.13, -0.45 + 0.08 * cw).applyAxisAngle(AY, fy);
      P.placeAnchor(an.gripR, _v2);
      L.lerp(P, prone);
    }
    // Seated, not aiming: across the lap.
    if (seated > 0.01) {
      const P = this.tmp4 || (this.tmp4 = new Xf());
      P.q.setFromAxisAngle(AY, 1.15).multiply(qAxis(_q, AX, 0.05));
      P.placeAnchor(an.gripR, _v2.set(0.15, 0.24, -0.22));
      L.lerp(P, seated);
    }
    out.copy(L).lerp(A, aim);
    // Recoil: kick back and up around the shoulder.
    const r = s.recoil || 0;
    if (r > 0) {
      const pivot = info.shouldered ? out.point(an.shoulder, _v3) : out.point(an.gripR, _v3);
      _q2.copy(out.q).multiply(qAxis(_q, AX, 0.1 * r));
      out.q.copy(_q2);
      out.placeAnchor(info.shouldered ? an.shoulder : an.gripR, pivot);
      out.p.add(_v.set(0, 0.006, 0.045).applyQuaternion(out.q).multiplyScalar(r));
    }
    this.anim.bladeAngle = info.shouldered ? (info.kind === 'launcher' ? 0.45 : 0.72) : 0;
    return out;
  }

  // A close-combat weapon: carried, or in a blow (action 'melee', actionT 0..1,
  // meleeStyle 'stab' | 'swing', meleeHit the fraction where it lands).
  _meleePose(s, an, out) {
    const style = s.meleeStyle === 'swing' ? 'swing' : 'stab';
    const K = MELEE_KEYS;
    const key = (k, x) => {
      const cq = this.anim.mp.q[B.chest];
      x.q.copy(cq).multiply(qAxis(_q, AY, k[4])).multiply(qAxis(_q2, AX, k[3])).multiply(qAxis(_q, AZ, k[5]));
      return x.placeAnchor(an.gripR, this.cp(k[0], k[1], k[2], _v));
    };
    const carry = K.carry[style];
    if (s.action !== 'melee') return key(carry, out);
    const t = clamp(s.actionT || 0, 0, 1),
      h = clamp(s.meleeHit ?? 0.4, 0.1, 0.9);
    const [a, b] = _mk;
    const seg = (k0, k1, t0, t1, ease) => {
      key(k0, a);
      key(k1, b);
      const u = clamp((t - t0) / Math.max(1e-6, t1 - t0), 0, 1);
      return out.copy(a).lerp(b, ease(u));
    };
    const sm = (u) => u * u * (3 - 2 * u),
      inQ = (u) => u * u,
      outQ = (u) => 1 - (1 - u) * (1 - u);
    if (style === 'stab') {
      const tc = h * 0.45,
        tb = h + (1 - h) * 0.3;
      if (t < tc) return seg(carry, K.cock, 0, tc, sm);
      if (t < h) return seg(K.cock, K.out, tc, h, inQ);
      if (t < tb) return key(K.out, out);
      return seg(K.out, carry, tb, 1, sm);
    }
    const tr = h * 0.55,
      tf = h + (1 - h) * 0.3;
    if (t < tr) return seg(carry, K.raise, 0, tr, sm);
    if (t < h) return seg(K.raise, K.strike, tr, h, inQ);
    if (t < tf) return seg(K.strike, K.follow, h, tf, outQ);
    return seg(K.follow, carry, tf, 1, sm);
  }

  // Elbow poles (model space): out and down when shouldering, down at low
  // ready, down onto the ground when prone.
  _poles(aim, outR, outL) {
    const mp = this.anim.mp;
    const prone = this.anim.info.prone;
    outR.set(lerp(0.5, 0.95, aim), lerp(-0.8, -0.4, aim), lerp(0.45, 0.35, aim)).applyQuaternion(mp.q[B.chest]);
    outL.set(lerp(-0.45, -0.12, aim), -1, lerp(0.2, 0.0, aim)).applyQuaternion(mp.q[B.chest]);
    if (prone > 0.01) {
      const cy = this.chestYaw();
      outR.lerp(_v.set(0.7, -1, 0.3).applyAxisAngle(AY, cy), prone);
      outL.lerp(_v.set(-0.7, -1, 0.3).applyAxisAngle(AY, cy), prone);
    }
  }

  // Shrug / reach the clavicles toward the hand targets.
  _clavicles(pose, tR, tL) {
    const mp = this.anim.mp;
    for (const [side, t] of [
      [1, tR],
      [-1, tL],
    ]) {
      const sh = side > 0 ? B.shoulderR : B.shoulderL;
      if (!t) {
        pose.q[sh].identity();
        continue;
      }
      _v.copy(t).sub(mp.p[sh + 1]).applyQuaternion(_q.copy(mp.q[B.chest]).invert());
      const e = clamp(_v.y * 0.9 + 0.08, 0, 0.32);
      const p = clamp(-_v.z * 0.35, -0.05, 0.22);
      pose.q[sh].setFromAxisAngle(AZ, side * e).multiply(qAxis(_q, AY, side * p));
    }
    mp.fk(pose);
  }

  // Turn a hand holding the grip (H, from gun G) round the grip's axis by a (rad).
  _rollAboutGrip(H, G, a) {
    const info = this.info;
    const c = G.point(info.anchors.gripR, _rc);
    const axis = _ra.copy(info.gripAxis).applyQuaternion(G.q).normalize();
    const r = _rq.setFromAxisAngle(axis, a);
    H.p.sub(c).applyQuaternion(r).add(c);
    H.q.premultiply(r);
    return H;
  }

  // The turn of the shooting hand round the grip (roll, rad) and the swing of
  // the elbow round the shoulder-wrist line (swing, rad) at which the hand
  // lines up best with the forearm: least wrist bend, preferring small turns.
  // out: { roll, swing }.
  _bestGrip(G, H0, pole, out) {
    const mp = this.anim.mp;
    const sh = mp.p[B.upperArmR];
    const l1 = BIND[B.forearmR].distanceTo(BIND[B.upperArmR]),
      l2 = BIND[B.handR].distanceTo(BIND[B.forearmR]);
    const fore = _rf.copy(BIND[B.handR]).sub(BIND[B.forearmR]).normalize();
    const aim = this.anim.sm.aim;
    // Where the elbow is for each swing (the wrist taken where the unturned hand puts it).
    const u = _gu.copy(H0.p).sub(sh);
    let dist = u.length();
    u.divideScalar(dist || 1);
    dist = Math.min((l1 + l2) * 0.999, Math.max(Math.abs(l1 - l2) + 0.01, dist));
    const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const perp0 = _gp.copy(pole).addScaledVector(u, -u.dot(pole)).normalize();
    const H = this._rollH || (this._rollH = new Xf());
    const cost = (roll, swing) => {
      const perp = _gq.copy(perp0).applyAxisAngle(u, swing);
      const elbow = _ge.copy(sh).addScaledVector(u, along).addScaledVector(perp, h);
      H.p.copy(H0.p);
      H.q.copy(H0.q);
      this._rollAboutGrip(H, G, roll);
      const d = _rh.copy(H.p).sub(elbow).normalize();
      const f = _gf.copy(fore).applyQuaternion(H.q);
      // (An elbow held up costs: at rest it hangs well below the shoulder;
      // aiming, it comes up to about the shoulder's height, no higher.)
      const high = Math.max(0, elbow.y - (sh.y - lerp(0.24, 0.1, aim)));
      return Math.acos(clamp(d.dot(f), -1, 1)) + 0.1 * Math.abs(roll) + 0.35 * Math.abs(swing) + 6 * high;
    };
    let br = 0,
      bs = 0,
      bc = Infinity;
    // (The hand shifts only a little round a rifle's wrist, about 30 degrees
    // either way; beyond that the fingers come off the trigger and over the top.)
    for (let i = -4; i <= 4; i++)
      for (let j = -4; j <= 4; j++) {
        const c = cost(i * 0.125, j * 0.25);
        if (c < bc) [bc, br, bs] = [c, i * 0.125, j * 0.25];
      }
    // A finer look round the best.
    const r0 = br,
      s0 = bs;
    for (let i = -2; i <= 2; i++)
      for (let j = -2; j <= 2; j++) {
        const r = clamp(r0 + i * 0.0625, -0.5, 0.5),
          sw = clamp(s0 + j * 0.0625, -1, 1);
        const c = cost(r, sw);
        if (c < bc) [bc, br, bs] = [c, r, sw];
      }
    out.roll = br;
    out.swing = bs;
    return out;
  }

  _solveArm(pose, side, target, pole) {
    const mp = this.anim.mp;
    const ua = side > 0 ? B.upperArmR : B.upperArmL;
    solveTwoBone(pose, mp, ua, ua + 1, target.p, pole);
    if (this.anim.info.prone > 0.5) {
      // Lying down, the elbow rests on the ground, not in it: it swings out
      // from the body round the line from shoulder to hand until it is clear.
      const p = (this._ep || (this._ep = new THREE.Vector3())).copy(pole);
      const u = (this._eu || (this._eu = new THREE.Vector3())).copy(target.p).sub(mp.p[ua]).normalize();
      const step = ELBOW_STEP * outward(u, p, side);
      for (let i = 0; i < 16 && mp.p[ua + 1].y < ELBOW_UP; i++) solveTwoBone(pose, mp, ua, ua + 1, target.p, p.applyAxisAngle(u, step));
    }
    setModelRotation(pose, mp, ua + 2, target.q);
    mp.fk(pose);
  }

  // Free arm swinging with the gait (no weapon / free hand).
  // (k: how much of the swing, less with a rifle in the hand.)
  _swingArm(pose, side, k = 1) {
    const anim = this.anim,
      sm = anim.sm,
      g = anim.g || { run: 0, sprint: 0 };
    const prone = anim.info.prone;
    const walk = smooth(0.1, 1.2, sm.speed) * sm.moving;
    const amp = k * (0.22 * walk + 0.4 * g.run + 0.25 * g.sprint);
    const ph = anim.phase * TAU;
    const sw = side < 0 ? -Math.cos(ph) : Math.cos(ph);
    const ua = side > 0 ? B.upperArmR : B.upperArmL;
    // Hanging easy: the arm close by the side (it was held 10 degrees out,
    // like a shop dummy's), the elbow a little bent, the forearm turned in so
    // the back of the hand leads and the palm faces the thigh, the hand in
    // line with it. The right arm a touch more bent than the left: nobody
    // stands quite evenly. Running, the arms come out from the body again.
    const out = 0.015 + 0.07 * g.run + 0.05 * g.sprint;
    pose.q[ua].setFromAxisAngle(AX, 0.05 + amp * sw).multiply(qAxis(_q, AZ, side * out));
    pose.q[ua + 1].setFromAxisAngle(AX, 0.24 + (side > 0 ? 0.05 : 0) + 0.3 * walk + (k < 1 ? 0.05 : 1.1) * g.run + (k < 1 ? 0 : 0.3) * g.sprint + Math.max(0, sw) * 0.3 * walk).multiply(qAxis(_q, AY, side * 0.32));
    pose.q[ua + 2].setFromAxisAngle(AX, 0.06).multiply(qAxis(_q, AZ, side * -0.06));
    if (prone > 0.01) {
      // Hands on the ground in front.
      anim.mp.fk(pose);
      const t = this.tmp;
      t.p.set(side * 0.24, 0.05, -0.32).applyAxisAngle(AY, this.chestYaw());
      t.q.setFromAxisAngle(AY, this.chestYaw()).multiply(qAxis(_q, AX, -1.4));
      const q0 = pose.q[ua].clone(),
        q1 = pose.q[ua + 1].clone();
      _v2.set(side * 0.6, -1, 0.2);
      this._solveArm(pose, side, t, _v2);
      pose.q[ua].slerp(q0, 1 - prone);
      pose.q[ua + 1].slerp(q1, 1 - prone);
    }
    anim.mp.fk(pose);
  }

  update(dt, s, pose) {
    const anim = this.anim,
      mp = anim.mp;
    const info = this.info;
    this.weld = 0;
    this.released = false;
    if (s.ride && (s.ride.handL || s.ride.handR)) {
      this._ride(dt, s, pose, s.ride);
      return;
    }
    if (!info) {
      this.cupped = false;
      this.gunVisible = false;
      this.holderOut = 'none';
      anim.bladeAngle = 0;
      // Relaxed hands, a fist for a throw, half open when working.
      const a = s.action;
      const tt = clamp(s.actionT || 0, 0, 1);
      if (a === 'throw') {
        this.grip(1, tt < 0.5 ? 0.85 : 0.2, tt < 0.5 ? 0.8 : 0.15, tt < 0.5 ? 0.8 : 0.2);
        this.grip(-1, 0.15, 0.05, 0.2);
      } else if (a === 'bandage' || a === 'use') {
        this.grip(1, 0.55, 0.45, 0.5);
        this.grip(-1, 0.55, 0.45, 0.5);
      } else {
        this.grip(1, 0.38, 0.3, 0.25);
        this.grip(-1, 0.38, 0.3, 0.25);
      }
      if (!this._freeHands(pose, s.action, tt)) {
        this._clavicles(pose, null, null);
        this._swingArm(pose, 1);
        this._swingArm(pose, -1);
      }
      this.applyFingers(pose, dt);
      return;
    }
    this.gunVisible = true;
    const act = s.action || null;
    const t = clamp(s.actionT || 0, 0, 1);
    // Body twist for a throw happens before the hands are placed.
    if (act === 'throw') {
      const tw = keys(t, [
        [0, _v.set(0, 0, 0)],
        [0.35, _v2.set(-0.7, 0.18, 0)],
        [0.52, _v3.set(0.55, -0.3, 0)],
        [1, new THREE.Vector3(0, 0, 0)],
      ], new THREE.Vector3());
      anim._rotateModel(pose, B.spine, qAxis(_q3, AY, tw.x * 0.4));
      anim._rotateModel(pose, B.chest, qAxis(_q3, AY, tw.x * 0.6));
      _v.set(Math.cos(anim.sm.yaw), 0, -Math.sin(anim.sm.yaw));
      anim._rotateModel(pose, B.chest, _q3.setFromAxisAngle(_v, tw.y));
    }
    this._carryState(dt, s);
    const G = this._gunPose(s, this.Gt);
    let holder = 'right';
    let handRT = null,
      handLT = null; // overrides (Xf) for the free hand
    let wR = 0,
      wL = 0;
    const an = info.anchors;
    const poleR = this.poleR || (this.poleR = new THREE.Vector3()),
      poleL = this.poleL || (this.poleL = new THREE.Vector3());
    this._poles(anim.sm.aim, poleR, poleL);
    this.gunVisible = true;

    if (act === 'reload' || act === 'bolt') {
      const e = env(t, 0.1, 0.88);
      const boltGun = !!an.boltHandle && (act === 'bolt' || info.kind === 'rifle' || !an.magWell);
      if (boltGun) {
        holder = t > 0.06 && t < 0.94 && info.qLG ? 'left' : 'right';
        const R = this.tmp3 || (this.tmp3 = new Xf());
        if (act === 'reload') {
          // (Held up in front of the chest, the butt under the arm, the action
          // turned up to him.)
          R.q.setFromAxisAngle(AY, this.chestYaw() + 0.75).multiply(qAxis(_q, AX, 0.12)).multiply(qAxis(_q, AZ, 0.35));
          R.placeAnchor(an.trigger, this.cp(0.11, -0.07, -0.2, _v));
        } else {
          R.copy(G);
          R.q.multiply(qAxis(_q, AX, -0.05)).multiply(qAxis(_q, AZ, 0.12));
          R.p.y -= 0.02;
        }
        G.lerp(R, e);
        // Right hand path in gun space.
        const bh = an.boltHandle;
        const throw_ = info.meta.boltThrow ?? 0.09,
          lift = info.straightPull ? 0 : info.meta.boltLift ?? Math.PI / 2;
        const up = V(bh.x + 0.005, bh.y + 0.035, bh.z);
        const back = V(up.x, up.y, up.z + throw_);
        let ks, boltK;
        if (act === 'bolt') {
          ks = [
            [0.0, an.gripR],
            [0.18, bh],
            [0.28, up],
            [0.46, back],
            [0.62, up],
            [0.72, bh],
            [0.92, an.gripR],
          ];
          boltK = [
            [0.18, 0, 0],
            [0.28, 1, 0],
            [0.46, 1, 1],
            [0.62, 1, 0],
            [0.72, 0, 0],
          ];
        } else {
          const pouch = _v3.set(0.1, 1.03, -0.14);
          mp.point(B.hips, pouch, pouch);
          const pouchG = pouch.sub(G.p).applyQuaternion(_q.copy(G.q).invert()).clone();
          const clip = an.clipGuide ? an.clipGuide.clone().add(V(0, 0.05, 0)) : up.clone().add(V(0, 0.02, -0.05));
          const clipDown = clip.clone().add(V(0, -0.045, 0));
          ks = [
            [0.0, an.gripR],
            [0.12, bh],
            [0.18, up],
            [0.27, back],
            [0.4, pouchG],
            [0.47, pouchG],
            [0.58, clip],
            [0.68, clipDown],
            [0.74, back],
            [0.8, up],
            [0.85, bh],
            [0.95, an.gripR],
          ];
          boltK = [
            [0.12, 0, 0],
            [0.18, 1, 0],
            [0.27, 1, 1],
            [0.74, 1, 1],
            [0.8, 1, 0],
            [0.85, 0, 0],
          ];
        }
        const pt = keys(t, ks, new THREE.Vector3());
        handRT = this.handR;
        // The hand on the bolt: beside the action, the fingers forward and
        // hooked round the knob, the thumb up; turned palm down over the action
        // to push the clip in; reaching down into the pouch.
        const over = act === 'bolt' ? 0 : smooth(0.48, 0.56, t) * (1 - smooth(0.69, 0.74, t));
        const down = act === 'bolt' ? 0 : smooth(0.3, 0.38, t) * (1 - smooth(0.48, 0.55, t));
        handRT.q.copy(G.q).multiply(qAxis(_q, AY, 0.3)).multiply(qAxis(_q, AZ, 1.15 * over)).multiply(qAxis(_q, AX, 1.05));
        if (down > 0) handRT.q.slerp(_q2.copy(anim.mp.q[B.chest]).multiply(qAxis(_q, AX, 0.35)).multiply(qAxis(_q, AZ, -0.35)), down);
        G.point(pt, _v);
        handRT.p.copy(_v).sub(_v3.set(-0.038, -0.098, -0.012).applyQuaternion(handRT.q));
        // Blend the grip pose into the gesture.
        const gripH = handFromGun(G, info.qHG, info.tHG, new Xf());
        wR = smooth(0.0, 0.1, t) * (1 - smooth(0.9, 0.97, t));
        handRT = gripH.lerp(handRT, wR);
        if (holder !== 'left') holder = 'right-free';
        this._bolt(t, boltK, lift, throw_);
      } else if (an.magWell && info.qLG) {
        // Magazine change with the left hand.
        const R = this.tmp3 || (this.tmp3 = new Xf());
        R.q.setFromAxisAngle(AY, this.chestYaw() + 0.25).multiply(qAxis(_q, AX, -0.12)).multiply(qAxis(_q, AZ, -0.35));
        R.placeAnchor(an.trigger, this.cp(0.09, -0.08, -0.3, _v));
        G.lerp(R, env(t, 0.1, 0.9));
        // The hand round the magazine, thumb up along it (from above on a pan
        // or a belt box that sits on top); out of the well, down to the pouch,
        // back with a full one.
        const top = an.magWell.y > 0.01;
        const well = an.magWell.clone().add(V(0, top ? 0.05 : -0.085, 0));
        const out = well.clone().add(V(top ? -0.05 : 0, top ? 0.1 : -0.14, 0.02));
        const pouch = _v3.set(-0.14, 1.0, -0.13);
        mp.point(B.hips, pouch, pouch);
        const pouchG = pouch.sub(G.p).applyQuaternion(_q.copy(G.q).invert()).clone();
        const pt = keys(t, [
          [0.0, an.gripL],
          [0.12, well],
          [0.18, well],
          [0.3, out],
          [0.42, pouchG],
          [0.5, pouchG],
          [0.66, out],
          [0.76, well],
          [0.84, well],
          [0.97, an.gripL],
        ], new THREE.Vector3());
        handLT = this.handLwork || (this.handLwork = new Xf());
        const h = this._magHold || (this._magHold = { ...upright(V(0, 0, 0), 0.018), slide: 0 });
        h.c.copy(pt);
        if (top) {
          h.axis.set(0, 0, -1);
          h.n0.set(0, -1, 0);
        } else {
          h.axis.set(0, 1, 0);
          h.n0.set(1, 0, 0);
        }
        this._holdXf(h, 0.1, 0.15, 0, this.tmp);
        handLT.q.copy(G.q).multiply(this.tmp.q);
        G.point(this.tmp.p, handLT.p);
        // (At the pouch the fingers point down into it.)
        const down = smooth(0.32, 0.4, t) * (1 - smooth(0.5, 0.6, t));
        if (down > 0) {
          _v.set(0.04, -0.09, 0);
          _v2.copy(_v).applyQuaternion(handLT.q).add(handLT.p);
          handLT.q.slerp(_q2.copy(anim.mp.q[B.chest]).multiply(qAxis(_q, AX, 0.35)).multiply(qAxis(_q, AZ, 0.35)), down);
          handLT.p.copy(_v2).sub(_v.applyQuaternion(handLT.q));
        }
        wL = smooth(0.02, 0.12, t) * (1 - smooth(0.88, 0.97, t));
        if (info.magPart) info.magPart.visible = !(t > 0.3 && t < 0.62);
      }
    } else if (act === 'throw') {
      const grenadeInHand = info.kind === 'grenade';
      const path = [
        [0.0, this.cp(0.18, -0.02, -0.22, new THREE.Vector3())],
        [0.35, this.cp(0.28, 0.3, 0.2, new THREE.Vector3())],
        [0.5, this.cp(0.12, 0.42, -0.38, new THREE.Vector3())],
        [0.66, this.cp(-0.12, -0.05, -0.4, new THREE.Vector3())],
        [1.0, this.cp(0.18, -0.02, -0.22, new THREE.Vector3())],
      ];
      const pt = keys(t, path, new THREE.Vector3());
      handRT = this.handR;
      handRT.q.copy(anim.mp.q[B.chest]).multiply(qAxis(_q, AX, t < 0.42 ? 2.2 : 1.2)).multiply(qAxis(_q, AY, 0.3));
      handRT.p.copy(pt);
      wR = env(t, 0.08, 0.85);
      this.released = t >= 0.5;
      if (grenadeInHand) {
        holder = 'right';
        this.gunVisible = t < 0.5;
        // Grenade follows the hand.
        G.copy(gunFromHand(handFromGun(G, info.qHG, info.tHG, new Xf()).lerp(handRT, wR), info.qHG, info.tHG, new Xf()));
        handRT = null;
        wR = 0;
        // The left arm lets go, reaches out at the target and comes in again.
        const path2 = [
          [0.0, this.cp(-0.02, -0.12, -0.28, new THREE.Vector3())],
          [0.33, this.cp(-0.14, 0.24, -0.5, new THREE.Vector3())],
          [0.6, this.cp(-0.27, -0.12, -0.12, new THREE.Vector3())],
          [1.0, this.cp(-0.02, -0.12, -0.28, new THREE.Vector3())],
        ];
        handLT = this.handLwork || (this.handLwork = new Xf());
        keys(t, path2, handLT.p);
        handLT.q.copy(anim.mp.q[B.chest]).multiply(qAxis(_q, AX, lerp(1.5, 0.7, smooth(0.4, 0.6, t)))).multiply(qAxis(_q, AY, 0.4));
        wL = smooth(0.06, 0.2, t) * (1 - smooth(0.85, 1, t));
      } else {
        holder = t > 0.05 && t < 0.95 ? 'left' : 'right';
        const R = this.tmp3 || (this.tmp3 = new Xf());
        R.q.setFromAxisAngle(AY, this.chestYaw() + 0.15).multiply(qAxis(_q, AX, 1.15)).multiply(qAxis(_q, AY, -0.3));
        if (info.qLG) R.placeAnchor(an.gripL, this.cp(-0.27, -0.14, -0.2, _v));
        else R.placeAnchor(an.gripR, this.cp(-0.27, -0.14, -0.2, _v));
        G.lerp(R, env(t, 0.06, 0.9));
        const gripH = handFromGun(G, info.qHG, info.tHG, new Xf());
        handRT = gripH.lerp(handRT, wR);
        holder = holder === 'left' ? 'left' : 'right-free';
      }
    } else if (act === 'bandage' || act === 'use') {
      // Sling the weapon over the back; both hands work in front. A kit or
      // tool (meta.handheld) is what they work with: it stays in the hand.
      const handheld = !!info.meta.handheld;
      const S = this._sling(this.tmp3 || (this.tmp3 = new Xf()));
      const e = env(t, 0.15, 0.85);
      if (!handheld) {
        G.lerp(S, e);
        // (Over the shoulder on his right, not through his face.)
        G.p.add(_v.set(0.3 * Math.sin(Math.PI * e), 0, 0).applyQuaternion(anim.mp.q[B.chest]));
      }
      holder = e > 0.5 && !handheld ? 'sling' : 'right';
      const wob = Math.sin(t * TAU * 4);
      handRT = this.handR;
      handLT = this.handL;
      if (act === 'bandage') {
        const c = this.cp(-0.12, -0.04, -0.27, new THREE.Vector3());
        handLT.p.copy(this.cp(-0.06, -0.08, -0.33, _v));
        handLT.q.copy(anim.mp.q[B.chest]).multiply(qAxis(_q, AX, 1.4)).multiply(qAxis(_q, AY, 0.9));
        const a = t * TAU * 5;
        handRT.p.copy(c).add(_v.set(0.05 * Math.cos(a), 0.05 * Math.sin(a), 0.02 * Math.sin(a)).applyQuaternion(anim.mp.q[B.chest]));
        handRT.q.copy(anim.mp.q[B.chest]).multiply(qAxis(_q, AX, 1.3)).multiply(qAxis(_q, AY, -0.8));
      } else {
        const drive = anim.info.seated > 0.5;
        handRT.p.copy(this.cp(0.15, drive ? -0.06 : -0.16, -0.38 + 0.02 * wob, _v));
        handLT.p.copy(this.cp(-0.15, drive ? -0.06 : -0.16, -0.38 - 0.02 * wob, _v));
        handRT.q.copy(anim.mp.q[B.chest]).multiply(qAxis(_q, AX, 1.45)).multiply(qAxis(_q, AY, -0.3));
        handLT.q.copy(anim.mp.q[B.chest]).multiply(qAxis(_q, AX, 1.45)).multiply(qAxis(_q, AY, 0.3));
      }
      wR = wL = e;
      const gripH = handFromGun(G, info.qHG, info.tHG, new Xf());
      handRT = gripH.lerp(handRT, wR);
      if (info.qLG) handLT = this._reachGrip(G, new Xf()).lerp(handLT, wL);
      if (handheld) G.copy(gunFromHand(handRT, info.qHG, info.tHG, new Xf()));
      holder = holder === 'sling' ? 'sling' : 'right-free';
    } else if (info.magPart) info.magPart.visible = true;
    if (act !== 'reload' && act !== 'bolt') this._bolt(0, null);

    // Place the hands.
    const tR = holder === 'right' ? handFromGun(G, info.qHG, info.tHG, this.handR) : handRT || handFromGun(G, info.qHG, info.tHG, this.handR);
    let tL = null;
    if (holder === 'left') tL = this._reachGrip(G, this.handL, dt);
    else if (handLT && wL > 0) tL = info.qLG && (act === 'reload' || act === 'throw') ? this._reachGrip(G, new Xf()).lerp(handLT, wL) : handLT;
    else if (info.qLG) tL = null; // solved after the right hand holds the gun
    this._clavicles(pose, tR.p, tL ? tL.p : info.qLG ? this._reachGrip(G, this.tmp).p : null);
    if (holder === 'left') {
      this._solveArm(pose, -1, tL, poleL);
      // The gun follows the left hand.
      this._handXf(-1, this.tmp);
      gunFromHand(this.tmp, this.qLGcur, this.tLGcur, this.G);
      this._solveArm(pose, 1, tR, poleR);
    } else {
      this._solveArm(pose, 1, tR, poleR);
      // The shooting hand turns round the grip to where its wrist is least
      // bent for where the elbow is (a hand on a rifle's wrist does: fixed at
      // one turn, the wrist broke backward or sideways with the elbow out).
      let qHG = info.qHG,
        tHG = info.tHG;
      if (tR === this.handR) {
        // (And the elbow swings in or out round the shoulder-wrist line, as a
        // person's does to keep the wrist easy. Searched every third frame,
        // eased between.)
        if (this.gripRoll == null || (this._gripN = (this._gripN || 0) + 1) % 3 === 0) this._bestGrip(G, tR, poleR, this._gripBest);
        const k = this.gripRoll == null ? 1 : Math.min(1, dt * 10);
        this.gripRoll = (this.gripRoll ?? 0) + (this._gripBest.roll - (this.gripRoll ?? 0)) * k;
        this.gripSwing = (this.gripSwing ?? 0) + (this._gripBest.swing - (this.gripSwing ?? 0)) * k;
        if (Math.abs(this.gripRoll) > 1e-4 || Math.abs(this.gripSwing) > 1e-4) {
          this._rollAboutGrip(tR, G, this.gripRoll);
          const sh = mp.p[B.upperArmR];
          const u = _ra.copy(tR.p).sub(sh).normalize();
          const pole = _rd.copy(poleR).applyAxisAngle(u, this.gripSwing);
          this._solveArm(pose, 1, tR, pole);
          // (The gun's place in the rolled hand, so it follows the hand as before.)
          qHG = this._qHG.copy(tR.q).invert().multiply(G.q);
          tHG = this._tHG.copy(G.p).sub(tR.p).applyQuaternion(_q.copy(tR.q).invert());
        }
      }
      // (The gun drawn in the hand sits by the same, turned, grip: soldierModel.)
      this.qHGcur = qHG;
      this.tHGcur = tHG;
      if (this.trail > 0 && holder === 'right') {
        // Toward the trailing arm, and the gun's place in the hand with it:
        // lying along the closed fist at its balance, the muzzle ahead.
        const w = this.trail;
        const keep = this._keepR || (this._keepR = ARM_R.map(() => new THREE.Quaternion()));
        ARM_R.forEach((b, i) => keep[i].copy(pose.q[b]));
        this._swingArm(pose, 1, 0.55);
        // (The wrist keeps the rifle near level as the arm swings.)
        const rise = Math.asin(clamp(_v.set(0, 0, -1).applyQuaternion(mp.q[B.handR]).y, -1, 1));
        pose.q[B.handR].multiply(qAxis(_q, AX, clamp((0.08 - rise) * 0.8, -0.6, 0.4)));
        ARM_R.forEach((b, i) => pose.q[b].slerp(keep[i], 1 - w));
        mp.fk(pose);
        const z = lerp(an.gripR.z, an.gripL.z, 0.55);
        qHG = this._qHG.copy(qHG).slerp(qAxis(_q, AX, 0.05), w);
        tHG = this._tHG.copy(tHG).lerp(gripCenter(1, 0.02, _v).sub(_v2.set(0, an.gripL.y + 0.012, z)), w);
        this.qHGcur = qHG;
        this.tHGcur = tHG;
      }
      if (holder === 'right') {
        this._handXf(1, this.tmp);
        gunFromHand(this.tmp, qHG, tHG, this.G);
      } else this.G.copy(G);
      if (tL) this._solveArm(pose, -1, tL, poleL);
      else if (info.qLG) this._solveArm(pose, -1, this._reachGrip(this.G, this.handL, dt), poleL);
      else this._swingArm(pose, -1);
      if (this.trail > 0 && holder === 'right' && !tL) {
        // (The left hand lets go and swings.)
        const keep = this._keepL || (this._keepL = ARM_L.map(() => new THREE.Quaternion()));
        ARM_L.forEach((b, i) => keep[i].copy(pose.q[b]));
        this._swingArm(pose, -1);
        ARM_L.forEach((b, i) => pose.q[b].slerp(keep[i], 1 - smooth(0, 0.5, this.trail)));
        mp.fk(pose);
      }
    }
    this.holderOut = holder;
    // Fingers: the shooting hand round the grip with the index on the trigger,
    // the support hand cupping the fore-end (or round a front grip), a pinch on
    // the bolt, open hands for bandaging and for a thrown grenade's follow-through.
    const vertical = info.leftGrip === 'vertical';
    const onGun = !(handRT && wR > 0.5);
    this.cupped = !!info.hold && !(handLT && wL > 0.5) && this.trail < 0.3;
    if (info.kind === 'grenade') this.grip(1, this.released ? 0.2 : 0.85, this.released ? 0.15 : 0.8, this.released ? 0.2 : 0.8);
    else if (!onGun) this.grip(1, act === 'bandage' || act === 'use' ? 0.55 : 0.7, act === 'bandage' ? 0.45 : 0.62, 0.62);
    else {
      // (The finger lies along the stock, off the trigger, until he aims or fires.)
      const ready = Math.max(anim.sm.aim, this.hot);
      this.grip(1, 1, info.kind === 'melee' || info.kind === 'binoculars' ? 1 : act === 'bolt' || act === 'reload' ? 0.75 : this.trail > 0.5 ? 1 : lerp(0.42, 0.55, ready), 0.82, info.gripRadius);
    }
    if (handLT && wL > 0.5) this.grip(-1, act === 'throw' ? 0.2 : act === 'reload' ? 0.62 : 0.5, act === 'throw' ? 0.12 : 0.55, act === 'throw' ? 0.2 : 0.5);
    else if (this.trail >= 0.3) this.grip(-1, 0.6, 0.5, 0.45);
    else if (this.cupped) this.grip(-1, 0.97, 0.95, 1, this.cupR);
    else if (info.qLG) this.grip(-1, vertical ? 1 : 0.95, vertical ? 1 : 0.9, vertical ? 0.75 : 0.45, vertical ? info.vertRadius : info.foreRadius);
    else this.grip(-1, 0.38, 0.3, 0.25);
    this.applyFingers(pose, dt);
    // Sight line for the head (cheek weld).
    if (info.shouldered && holder === 'right') {
      const rs = an.rearSight,
        fs = an.frontSight;
      if (rs && fs) {
        this.G.point(rs, this.sight.p);
        this.G.point(fs, _v).sub(this.sight.p).normalize();
        this.sight.d.copy(_v);
      } else {
        this.G.point(V(0, 0.03, 0), this.sight.p);
        this.sight.d.set(0, 0, -1).applyQuaternion(this.G.q);
      }
      this.weld = anim.sm.aim * (act ? 0.4 : 1);
    }
  }

  // The weapon slung on the back: muzzle up over the right shoulder, sights
  // facing back.
  _sling(S) {
    const an = this.info.anchors;
    const m = _v.set(0.38, 0.92, 0.1).normalize();
    const yg = _v3.set(0, 0, 1);
    yg.addScaledVector(m, -yg.dot(m)).normalize();
    const zg = _v2.copy(m).negate();
    _m.makeBasis(new THREE.Vector3().crossVectors(yg, zg), yg, zg);
    S.q.setFromRotationMatrix(_m).premultiply(this.anim.mp.q[B.chest]);
    S.placeAnchor(an.trigger, this.cp(0.03, -0.02, 0.2, _v));
    return S;
  }

  // Riding with the hands on the grips: handlebars (bicycle, motorcycle) held
  // from above, palms down, or the spade grips of a sidecar machine gun; the
  // rider's own weapon slung on his back.
  _ride(dt, s, pose, r) {
    const anim = this.anim;
    const info = this.info;
    const T = anim._rideT;
    const qB = _q3.setFromAxisAngle(AZ, -(r.lean || 0)).multiply(qAxis(_q2, AX, r.pitch || 0));
    const mg = r.style === 'sidecar';
    const rBar = mg ? 0.016 : 0.012;
    if (info) {
      this.gunVisible = true;
      this._sling(this.G);
      this.holderOut = 'sling';
      if (info.magPart) info.magPart.visible = true;
      this._bolt(0, null);
    } else {
      this.gunVisible = false;
      this.holderOut = 'none';
    }
    const hands = [];
    for (const side of [1, -1]) {
      const tgt = side > 0 ? r.handR && T.hR : r.handL && T.hL;
      if (!tgt) {
        hands.push(null);
        continue;
      }
      const X = new THREE.Vector3(),
        Y = new THREE.Vector3(),
        Z = new THREE.Vector3();
      if (mg) {
        // Pistol-style spade grip, raked back: the palm against it from the side.
        X.set(1, 0, 0);
        Z.set(0, -Math.cos(0.3), Math.sin(0.3));
      } else if (side > 0) {
        X.set(0, 0.86, -0.5);
        Z.set(1, 0, 0);
      } else {
        X.set(0, -0.86, 0.5);
        Z.set(-1, 0, 0);
      }
      X.applyQuaternion(qB);
      Z.applyQuaternion(qB);
      Y.crossVectors(Z, X).normalize();
      Z.crossVectors(X, Y).normalize();
      const H = side > 0 ? this.handR : this.handL;
      quatFromAxes(X, Y, Z, H.q);
      gripCenter(side, rBar, _v).applyQuaternion(H.q);
      H.p.copy(tgt).sub(_v);
      hands.push(H);
      this.cupped = false;
      this.grip(side, 1, 1, 0.75, rBar);
    }
    const [hR, hL] = hands;
    this._clavicles(pose, hR ? hR.p : null, hL ? hL.p : null);
    const poleR = (this.poleR ||= new THREE.Vector3()).set(0.8, -0.6, 0.35).applyQuaternion(qB);
    const poleL = (this.poleL ||= new THREE.Vector3()).set(-0.8, -0.6, 0.35).applyQuaternion(qB);
    if (hR) this._solveArm(pose, 1, hR, poleR);
    else {
      this._swingArm(pose, 1);
      this.grip(1, 0.38, 0.3, 0.25);
    }
    if (hL) this._solveArm(pose, -1, hL, poleL);
    else {
      this._swingArm(pose, -1);
      this.grip(-1, 0.38, 0.3, 0.25);
    }
    this.applyFingers(pose, dt);
  }

  // Throw / bandage / use with empty hands. Returns false when there is no
  // gesture to play.
  _freeHands(pose, act, t) {
    if (act !== 'throw' && act !== 'bandage' && act !== 'use') return false;
    const anim = this.anim,
      cq = anim.mp.q[B.chest];
    const R = this.handR,
      L = this.handL;
    let w;
    if (act === 'throw') {
      // Twist and throw overhand; the left arm points at the target.
      const tw = keys(t, [
        [0, _v.set(0, 0, 0)],
        [0.35, _v2.set(-0.7, 0.18, 0)],
        [0.52, _v3.set(0.55, -0.3, 0)],
        [1, new THREE.Vector3(0, 0, 0)],
      ], new THREE.Vector3());
      anim._rotateModel(pose, B.spine, qAxis(_q3, AY, tw.x * 0.4));
      anim._rotateModel(pose, B.chest, qAxis(_q3, AY, tw.x * 0.6));
      keys(t, [
        [0.0, this.cp(0.18, -0.12, -0.18, new THREE.Vector3())],
        [0.35, this.cp(0.28, 0.3, 0.2, new THREE.Vector3())],
        [0.5, this.cp(0.12, 0.42, -0.38, new THREE.Vector3())],
        [0.66, this.cp(-0.12, -0.05, -0.4, new THREE.Vector3())],
        [1.0, this.cp(0.18, -0.12, -0.18, new THREE.Vector3())],
      ], R.p);
      R.q.copy(cq).multiply(qAxis(_q, AX, t < 0.42 ? 2.2 : 1.2)).multiply(qAxis(_q, AY, 0.3));
      keys(t, [
        [0.0, this.cp(-0.2, -0.2, -0.2, new THREE.Vector3())],
        [0.35, this.cp(-0.12, 0.25, -0.48, new THREE.Vector3())],
        [0.6, this.cp(-0.25, -0.15, -0.1, new THREE.Vector3())],
        [1.0, this.cp(-0.2, -0.2, -0.2, new THREE.Vector3())],
      ], L.p);
      L.q.copy(cq).multiply(qAxis(_q, AX, 1.3));
      w = env(t, 0.08, 0.85);
      this.released = t >= 0.5;
    } else {
      const wob = Math.sin(t * TAU * 4);
      if (act === 'bandage') {
        const c = this.cp(-0.12, -0.04, -0.27, new THREE.Vector3());
        L.p.copy(this.cp(-0.06, -0.08, -0.33, _v));
        L.q.copy(cq).multiply(qAxis(_q, AX, 1.4)).multiply(qAxis(_q, AY, 0.9));
        const a = t * TAU * 5;
        R.p.copy(c).add(_v.set(0.05 * Math.cos(a), 0.05 * Math.sin(a), 0.02 * Math.sin(a)).applyQuaternion(cq));
        R.q.copy(cq).multiply(qAxis(_q, AX, 1.3)).multiply(qAxis(_q, AY, -0.8));
      } else {
        const drive = anim.info.seated > 0.5;
        R.p.copy(this.cp(0.15, drive ? -0.06 : -0.16, -0.38 + 0.02 * wob, _v));
        L.p.copy(this.cp(-0.15, drive ? -0.06 : -0.16, -0.38 - 0.02 * wob, _v));
        R.q.copy(cq).multiply(qAxis(_q, AX, 1.45)).multiply(qAxis(_q, AY, -0.3));
        L.q.copy(cq).multiply(qAxis(_q, AX, 1.45)).multiply(qAxis(_q, AY, 0.3));
      }
      w = env(t, 0.15, 0.85);
    }
    // Blend from the hanging arms into the gesture.
    this._clavicles(pose, null, null);
    this._swingArm(pose, 1);
    this._swingArm(pose, -1);
    const hang = [pose.q[B.upperArmR].clone(), pose.q[B.forearmR].clone(), pose.q[B.handR].clone(), pose.q[B.upperArmL].clone(), pose.q[B.forearmL].clone(), pose.q[B.handL].clone()];
    this._clavicles(pose, R.p, L.p);
    this._solveArm(pose, 1, R, _v.set(0.6, -0.8, 0.3).applyQuaternion(cq));
    this._solveArm(pose, -1, L, _v.set(-0.6, -0.8, 0.3).applyQuaternion(cq));
    const bones = [B.upperArmR, B.forearmR, B.handR, B.upperArmL, B.forearmL, B.handL];
    bones.forEach((b, i) => pose.q[b].slerp(hang[i], 1 - w));
    for (const sh of [B.shoulderR, B.shoulderL]) pose.q[sh].slerp(_q.identity(), 1 - w);
    anim.mp.fk(pose);
    return true;
  }

  // The support hand's hold for a roll th round the part it holds and a turn al
  // along it, slid back along it: the hand in gun space, out.q and out.p.
  _holdXf(h, th, al, slide, out) {
    const A = h.axis;
    const t0 = _ra.crossVectors(A, h.n0);
    const n = _rf.copy(h.n0).multiplyScalar(Math.cos(th)).addScaledVector(t0, Math.sin(th)); // the way the palm faces
    const t = _rd.copy(t0).multiplyScalar(Math.cos(th)).addScaledVector(h.n0, -Math.sin(th)); // across the part
    const y = _rh.copy(t).multiplyScalar(-Math.cos(al)).addScaledVector(A, -Math.sin(al)); // knuckles -> wrist
    quatFromAxes(n, y, _gu.crossVectors(n, y), out.q);
    out.p.set(-(PALM_X + h.r - FORE_CUP), -FORE_Y, 0).applyQuaternion(out.q).add(h.c).addScaledVector(A, -slide);
    return out;
  }

  // The hold the support hand has now: the usual one, or a machine gun's
  // barrel jacket when he is on his feet (moving between the two as he lies down).
  _holdNow() {
    const { hold, front } = this.info;
    if (!front || this.frontK <= 0) return hold;
    if (this.frontK >= 1) return front;
    const h = this._holdMix || (this._holdMix = { ...hold, c: new THREE.Vector3() });
    h.c.lerpVectors(hold.c, front.c, this.frontK);
    h.r = lerp(hold.r, front.r, this.frontK);
    h.slide = 0;
    return h;
  }

  // The roll and turn at which the hand lines up best with the forearm for
  // where the shoulder is. out: { th, al }.
  _bestHold(G, h, pole, out) {
    const sh = this.anim.mp.p[B.upperArmL];
    const l1 = LEN.upperArm,
      l2 = LEN.forearm;
    const X = this._hx || (this._hx = new Xf());
    let bc = Infinity;
    for (let i = 0; i <= 4; i++)
      for (let j = 0; j <= 4; j++) {
        const th = lerp(h.th[0], h.th[1], i / 4),
          al = lerp(h.al[0], h.al[1], j / 4);
        this._holdXf(h, th, al, 0, X);
        // The knuckles' way, then the wrist, in model space.
        const f = _gf.set(0, -1, 0).applyQuaternion(X.q).applyQuaternion(G.q);
        const w = _ge.copy(X.p).applyQuaternion(G.q).add(G.p);
        const u = _gp.copy(w).sub(sh);
        const len = u.length() || 1e-6;
        u.divideScalar(len);
        const d = Math.min((l1 + l2) * 0.93, len);
        const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
        const e = _gq.copy(pole).addScaledVector(u, -u.dot(pole)).normalize();
        // (The forearm's way, from the elbow to the wrist.)
        const fa = e.multiplyScalar(-Math.sqrt(Math.max(0, l1 * l1 - along * along))).addScaledVector(u, d - along).normalize();
        const c = Math.acos(clamp(fa.dot(f), -1, 1)) + 0.4 * Math.abs(th - h.th[2]) + 0.2 * Math.abs(al - h.al[2]);
        if (c < bc) {
          bc = c;
          out.th = th;
          out.al = al;
        }
      }
    return out;
  }

  // Support hand on the gun G (model space): cupping the fore-end where the
  // arm is in easy reach of it (the hand slides back along it as far as it
  // must), turned to suit the wrist. Writes the hand to out, and the gun's
  // place in the hand to qLGcur, tLGcur.
  _reachGrip(G, out, dt = 0) {
    const info = this.info;
    const h = info.hold ? this._holdNow() : null;
    if (!h) {
      this.qLGcur.copy(info.qLG);
      this.tLGcur.copy(info.tLG);
      return handFromGun(G, info.qLG, info.tLG, out);
    }
    const first = this.holdTh === null;
    if (first || (dt > 0 && (this._holdN = (this._holdN || 0) + 1) % 3 === 0)) this._bestHold(G, h, this.poleL, this._holdBest);
    const k = first ? 1 : Math.min(1, dt * 7);
    this.holdTh = (this.holdTh ?? 0) + (this._holdBest.th - (this.holdTh ?? 0)) * k;
    this.holdAl += (this._holdBest.al - this.holdAl) * k;
    const X = this._hy || (this._hy = new Xf());
    this._holdXf(h, this.holdTh, this.holdAl, 0, X);
    // How far back: where the wrist, moving back along the part, comes within
    // easy reach of the shoulder (worked out, not tried in steps: stepped, the
    // hand jumped whenever a breath took the reach over the edge).
    if (h.slide > 0) {
      const p0 = _v.copy(X.p).applyQuaternion(G.q).add(G.p).sub(this.anim.mp.p[B.upperArmL]);
      const d = _v2.copy(h.axis).negate().applyQuaternion(G.q);
      const reach = lerp(0.52, 0.47, this.anim.sm.aim * (1 - this.anim.info.prone));
      const b = p0.dot(d),
        disc = b * b - p0.lengthSq() + reach * reach;
      X.p.addScaledVector(h.axis, -clamp(disc > 0 ? -b - Math.sqrt(disc) : -b, 0, h.slide));
    }
    this.qLGcur.copy(X.q).invert();
    this.tLGcur.copy(X.p).applyQuaternion(this.qLGcur).negate();
    // (The slope of the part across the hand, for the fingers.)
    const C = this._cup || (this._cup = { cy: FORE_Y, cup: FORE_CUP, tilt: 0, thumbAlong: true });
    C.tilt = Math.tan(this.holdAl);
    this.cupR = h.r;
    return handFromGun(G, this.qLGcur, this.tLGcur, out);
  }

  _handXf(side, out) {
    const mp = this.anim.mp;
    const h = side > 0 ? B.handR : B.handL;
    out.q.copy(mp.q[h]);
    out.p.copy(mp.p[h]);
    return out;
  }

  // Animate the bolt part: keys [t, lift 0..1, back 0..1].
  _bolt(t, ks, lift = Math.PI / 2, throw_ = 0.09) {
    const info = this.info;
    const part = info?.boltPart;
    if (!part || !info.boltRest) return;
    let l = 0,
      b = 0;
    if (ks) {
      for (let i = 0; i < ks.length - 1; i++) {
        const [t0, l0, b0] = ks[i],
          [t1, l1, b1] = ks[i + 1];
        if (t >= t0 && t <= t1) {
          const f = smooth(t0, t1, t);
          l = lerp(l0, l1, f);
          b = lerp(b0, b1, f);
        }
      }
    }
    part.quaternion.copy(info.boltRest.q).multiply(qAxis(_q, AZ, l * lift));
    part.position.copy(info.boltRest.p).add(_v.set(0, 0, b * throw_));
  }
}
