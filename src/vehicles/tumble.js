// Thrown off or out of a machine: how a man rolls over the ground and comes up
// again, and where he has room to go. Drawn only, as all of vehicles/mount.js,
// which uses it: the game has him at once where he is going.
import * as THREE from 'three';
import { B, BIND, HEAD_CENTER, solveTwoBone, setModelRotation } from '../actors/soldierRig.js';
import { Xf, handFromGun } from '../actors/soldierArms.js';
import { FLAG_SOLID } from '../physics/collision.js';
import { outOfHim } from './gunWay.js';
import { sphereBox, upperSide } from './vehicle.js';

const clamp01 = (t) => Math.min(1, Math.max(0, t));
const ramp = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const AX = V(1, 0, 0),
  AY = V(0, 1, 0);
const _p = V(0, 0, 0),
  _p2 = V(0, 0, 0),
  _p3 = V(0, 0, 0),
  _n = V(0, 0, 0),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _q4 = new THREE.Quaternion();
const G = new Xf(),
  H = new Xf();

// What of him meets the ground first: [bone, point, how thick he is there].
const TOUCH = [
  [B.head, HEAD_CENTER, 0.13],
  [B.neck, V(0, 1.5, 0.03), 0.07],
  [B.hips, V(0, 0.92, 0.03), 0.13],
  [B.spine, V(0, 1.13, 0.12), 0.1],
  [B.chest, V(0, 1.33, 0.08), 0.12],
];
for (const s of [-1, 1]) {
  const [ua, th] = s < 0 ? [B.upperArmL, B.thighL] : [B.upperArmR, B.thighR];
  TOUCH.push([ua, BIND[ua], 0.075], [ua + 1, BIND[ua + 1], 0.055], [ua + 2, BIND[ua + 2].clone().add(V(0, -0.08, 0)), 0.045]);
  TOUCH.push([th + 1, BIND[th + 1], 0.07], [th + 2, V(s * 0.1, 0.05, 0.045), 0.05], [th + 2, V(s * 0.104, 0.04, -0.165), 0.04]);
}

const ARMS = [B.upperArmL, B.forearmL, B.handL, B.upperArmR, B.forearmR, B.handR];

// Curled up: each bone's bend about his own left-to-right line (rad).
const CURL = [
  [B.spine, -0.42],
  [B.chest, -0.38],
  [B.neck, -0.35],
  [B.head, -0.4],
  [B.thighL, 1.72],
  [B.thighR, 1.5],
  [B.shinL, -2.0],
  [B.shinR, -1.75],
  [B.footL, -0.25],
  [B.footR, -0.25],
];

// How it goes, as shares of its time: curled up by CURLED, over the ground until
// OVER, on his feet at the end.
const CURLED = 0.24,
  OVER = 0.66;
// Flung out of a car: how his legs and his back fly in the air (one leg after the
// other, either way about).
const FLIES = [[B.thighL, B.shinL, B.thighR, B.shinR], [B.thighR, B.shinR, B.thighL, B.shinL]].map(([a, b, c, d]) => [[a, 0.95], [b, -1.15], [c, 0.15], [d, -0.75], [B.spine, -0.15], [B.chest, -0.15], [B.neck, -0.1], [B.head, -0.15]]);
const UPRIGHT = new THREE.Quaternion().setFromAxisAngle(AX, Math.PI / 2),
  BESIDE = V(0.467, 0.979, -0.359), // (his gun on its way from his back to his front)
  CROSSED = 0.185, // (and by when it is there)
  OFF_BACK = 0.19; // (m)
const WRIST = 1.27; // (rad)
const ENDS = 0.9; // (from there what is left of his arms' way is made up)
const ARM_FAST = 9, // how fast his arms turn at most (rad/s),
  ARM_GOES = 100, // how fast they get under way and stop (rad/s2)
  GUN_ASIDE = 8; // and how fast his gun is moved off him (m/s)

// How he has hold of his gun, curled up over it: where his right hand's grip is and
// how the gun lies (against his chest), and to which side his elbows go. By how long
// it is; found by trying, so that neither wrist is bent too far, both hands reach
// it, it is not in him, and it does not stick out where he rolls.
const euler = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
const HOLDS = [
  { under: 0.7, knees: 1.0, at: V(0.331, 1.354, -0.244), way: euler(0.118, 0.949, -0.581), elbows: [V(-0.349, 0.02, 0.521), V(0.189, -2.093, 1.173)] }, // (a Panzerfaust)
  { under: 1, knees: 1.0, at: V(0.197, 1.263, -0.234), way: euler(0.687, 0.947, 1.233), elbows: [V(0.179, -0.319, 0.298), V(0.797, 0.105, 0.148)] },
  { under: 1.3, knees: 0.95, at: V(-0.019, 1.254, -0.293), way: euler(1.144, 1.448, 1.028), elbows: [V(-0.027, -0.376, 0.836), V(2.712, 0.423, 0.092)] },
  { under: Infinity, knees: 1.0, at: V(-0.001, 1.236, -0.309), way: euler(1.107, 1.566, 0.789), elbows: [V(0.458, -0.71, 0.622), V(2.765, 0.528, 0.157)] }, // (a PTRD)
  { under: 0, knees: 0.98, at: V(0.016, 1.23, -0.312), way: euler(1.052, 1.253, 0.667), elbows: [V(0.234, -1.027, 0.569), V(1.584, 0.062, -0.488)] }, // (one with a bipod)
  { under: 0, knees: 0.7, at: V(0.232, 1.229, -0.322), way: euler(0.33, 1.075, 0.753), elbows: [V(0.885, -0.244, 1.061), V(2.945, 0.153, 1.209)] }, // (a long tube, its shield turned away from him)
];
// (On his way out of a car, all of it close to him: there is a windscreen ahead of him.)
const SNUG = [
  ...HOLDS.slice(0, 2),
  { under: 1.3, knees: 1, at: V(-0.14, 1.37, -0.27), way: euler(0, 1.4, 0.25), elbows: [V(-0.3, -0.6, 0.2), V(2.4, 0.18, 0.2)] },
  { under: Infinity, knees: 1, at: V(-0.118, 1.232, -0.2), way: euler(-0.15, 1.571, 0.25), elbows: [V(0, -0.6, 0.5), V(0.939, -0.6, 0.2)] },
  HOLDS[2],
  HOLDS[3],
];
const KNEES = [V(-0.9, -0.6, 0.2), V(0.9, -0.6, 0.2)]; // (his elbows with his arms round his knees)
function holdOf(info, holds) {
  const a = info.anchors,
    long = (a.shoulder || a.gripR).z - a.muzzle.z;
  if (info.kind === 'launcher' && long > 1) return holds[holds.length - 1];
  if (info.outline?.foot && long < 1.3) return holds[4];
  return holds.find((h) => long < h.under);
}

// A joint turned from w so much (0..1) of the way to q (which gets it), round the
// same side as in the frame before (was): of two ways nearly as short, the shorter
// may be the other one from one frame to the next, and his arm leapt across.
function turnOn(w, q, part, was) {
  const d = _q4.copy(w).invert().multiply(q);
  if (d.dot(was) < 0 || (!was.lengthSq() && d.w < 0)) d.set(-d.x, -d.y, -d.z, -d.w);
  was.copy(d);
  const s = Math.hypot(d.x, d.y, d.z);
  if (s < 1e-6) return q.copy(w);
  const a = Math.atan2(s, d.w) * part,
    k = Math.sin(a) / s;
  return q.copy(w).multiply(_q4.set(d.x * k, d.y * k, d.z * k, Math.cos(a)));
}

// A joint on its way after where it should be (to): was, how it was in the frame
// before, is changed to how it is now; goes, how it turns (rad/s, about its own
// axes), so that it starts, stops and turns about no faster than `soon` (rad/s2).
export function follow(was, goes, to, fast, soon, dt) {
  const d = _q4.copy(was).invert().multiply(to);
  if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w);
  const left = 2 * Math.acos(Math.min(1, d.w)),
    s = Math.hypot(d.x, d.y, d.z) || 1;
  _f.set(d.x, d.y, d.z).multiplyScalar(Math.min(fast, left / dt, Math.sqrt(2 * soon * left)) / s);
  goes.add(_f.sub(goes).clampLength(0, soon * dt));
  const turn = goes.length();
  if (turn > 1e-5) was.multiply(_q4.setFromAxisAngle(_f.copy(goes).divideScalar(turn), turn * dt));
  return was;
}
const _f = V(0, 0, 0);

const DOWN_AT = 0.42; // (his hips are down by this share of his time)
// F: how he was at the start ({ q, hips, gun } in his own space then); off, way:
// where that space was, seen from his root now. roll: how far he goes over (rad,
// head first, the way `along` against his root); side: which way he leans at it;
// aside: how far he goes out to the right of his way on it and back (m).
// out: his way out of a car (WayOut), as far as he is on it.
// pose: how he will be at the end; it is changed to how he is at u (0..1).
export function tumblePose(m, pose, F, off, way, u, W) {
  const { roll, along, side, aside = 0, out = null } = W;
  const mp = m.mp,
    arms = m.arms,
    info = arms.info;
  const curled = out ? out.curled : CURLED;
  const curl = ramp(0, curled, u) * (1 - ramp(OVER, 0.97, u)),
    into = ramp(0, curled, u),
    hold = into * (1 - ramp(OVER - 0.08, 0.93, u)); // (his arms, that have further to go)
  // His limbs: from how he was, by way of the ball, to how he stands.
  const early = u < 0.5;
  if (early) for (let i = 1; i < F.q.length; i++) pose.q[i].slerp(F.q[i], 1 - into);
  // His gun across his chest, and both hands on it: there has to be room for it
  // between that and his knees.
  const held = info && (arms.gunVisible ?? true) && arms.qHGcur;
  const how = held && holdOf(info, out ? SNUG : HOLDS),
    // (Tight, though, until he is out of the car.)
    knees = held ? 1 - (1 - how.knees) * (out ? ramp(out.free, out.free + 0.15, u) : 1) : 1;
  for (const [b, a] of CURL) pose.q[b].slerp(_q.setFromAxisAngle(AX, b === B.thighL || b === B.thighR ? a * knees : a), curl);
  // (Flung through the air his legs trail and fly apart, and he is curled up again
  // when he meets the ground.)
  if (out) {
    const flies = ramp(out.over + 0.05, out.over + 0.21, u) * (1 - ramp(out.down - 0.2, out.down - 0.03, u));
    if (flies > 0) for (const [b, a] of FLIES[side > 0 ? 0 : 1]) pose.q[b].slerp(_q.setFromAxisAngle(AX, a), flies);
  }
  // His hips, and how he is turned.
  const back = 1 - ramp(0, 0.8, u);
  _q.copy(way).multiply(F.q[B.hips]);
  if (out) pose.q[B.hips].slerp(out.turn, 1 - ramp(out.free, out.free + 0.45, u));
  else pose.q[B.hips].slerp(_q, 1 - ramp(0, 0.45, u));
  // (Out of a car he turns over from the moment he is over its side, fastest at
  // first: upright and curled up, he seemed to sit in the air.)
  const from = out ? out.over + out.later : 0.06;
  const part = out ? 0.3 * ramp(from, from + 0.15, u) + 0.7 * clamp01((u - from) / (OVER + 0.02 - from)) : 0.35 * clamp01((u - 0.06) / (OVER - 0.06)) + 0.65 * ramp(0.06, OVER + 0.06, u),
    over = -roll * part;
  const lean = side * (out ? out.lean : roll ? 0.35 : 1.35) * ramp(0.02, 0.3, u) * (1 - ramp(0.42, 0.85, u));
  _p.set(-Math.sin(along), 0, -Math.cos(along)); // (the way he goes)
  _p2.set(Math.cos(along), 0, -Math.sin(along)); // (across it)
  const q = pose.q[B.hips];
  if (lean) q.premultiply(_q.setFromAxisAngle(_p, lean));
  if (over) q.premultiply(_q.setFromAxisAngle(_p2, over));
  _p3.copy(F.hips).applyQuaternion(way).add(off); // (where his hips were)
  const low = 0.42;
  const h = pose.hips.y;
  pose.hips.x += (_p3.x - pose.hips.x) * back;
  pose.hips.z += (_p3.z - pose.hips.z) * back;
  if (aside) {
    // (At once, and a little behind him who rode in front: his gun comes round to his
    // chest there, and went through the other's back.)
    const clear = ramp(0, 0.2, u) * (1 - ramp(0.7, 1, u));
    pose.hips.addScaledVector(_p, -0.3 * clear).addScaledVector(_p2, aside * clear);
  }
  // (Up a little and down, and up again at the end.)
  // (Down no sooner than his feet and his shoulder let him, turning over: he was
  // pulled down on it first, and thrown up again by them in one frame.)
  const fall = clamp01(u / DOWN_AT);
  pose.hips.y = u < DOWN_AT ? _p3.y + (low - _p3.y) * fall * fall + 0.35 * fall * (1 - fall) : low + (h - low) * ramp(OVER - 0.04, 1, u);
  if (out) {
    pose.hips.x = out.at.x;
    pose.hips.z = out.at.z;
    pose.hips.y = out.lands ? Math.max(out.at.y, low + (h - low) * ramp(OVER - 0.04, 1, u)) : out.at.y;
  }
  mp.fk(pose);
  // (He lies on the ground, not in it, before his hands are looked at. Let go of it
  // again before his feet come down, or they throw him up.)
  const lies = out && !out.lands ? 0 : (out ? ramp(out.down, out.down + 0.1, u) : ramp(0.2, 0.45, u)) * (1 - ramp(...(out ? [0.85, 1] : [0.45, 0.7]), u));
  if (!out || out.lands) settle(m, pose, lies, false);
  if (held) {
    G.q.copy(mp.q[B.chest]).multiply(how.way);
    G.placeAnchor(info.anchors.gripR, mp.point(B.chest, how.at, _p));
    const g = arms.G;
    if (F.armed && early) {
      // (From where it was: his back, his knees or his lap.)
      H.q.copy(way).multiply(F.gun.q);
      H.p.copy(F.gun.p).applyQuaternion(way).add(off);
      // (It hangs on him, or lies on his knees: it goes with his chest as he curls up.)
      const chest = mp.q[B.chest];
      if (!W.gun) {
        const inv = _q.copy(chest).invert();
        W.gun = { p: H.p.clone().sub(mp.p[B.chest]).applyQuaternion(inv), q: inv.clone().multiply(H.q) };
      }
      H.q.copy(chest).multiply(W.gun.q);
      H.p.copy(W.gun.p).applyQuaternion(chest).add(mp.p[B.chest]);
      if (W.gun.p.z > 0.05) {
        // (From his back: upright past his right side, not through him.)
        g.copy(H);
        H.q.copy(chest).multiply(UPRIGHT);
        H.placeAnchor(info.anchors.gripR, mp.point(B.chest, BESIDE, _p));
        // (First out beside him, only then across: both at once went through his chest.)
        const k = clamp01(u / CROSSED);
        // (And a little off his back first: that bends, and his gun does not.)
        g.p.addScaledVector(_p.set(0, 0, 1).applyQuaternion(chest), OFF_BACK * ramp(0, 0.3, k) * (1 - ramp(0.5, 1, k)));
        g.lerp(H, ramp(0, 0.957, k));
        g.lerp(G, ramp(0.406, 1, k));
      } else {
        g.lerp(H, 1 - into);
        g.lerp(G, curl);
      }
    } else g.lerp(G, curl);
    // (Not through him on its way, or as he comes up again: moved off him, a little
    // more or less each frame.)
    const aside = (W.off ??= V(0, 0, 0));
    if (m.gun) {
      _n.copy(aside).applyQuaternion(mp.q[B.chest]);
      outOfHim(info, m.gun, g, mp, _n.multiplyScalar(0.8), 0).clampLength(0, 0.2);
      _n.applyQuaternion(_q.copy(mp.q[B.chest]).invert());
      const by = _n.sub(aside);
      aside.add(by.clampLength(0, GUN_ASIDE * (W.dt || 0)));
      g.p.addScaledVector(_n.copy(aside).applyQuaternion(mp.q[B.chest]), 1 - ramp(0.9, 1, u));
    }
    if (!out || out.lands) offGround(m, g, info.anchors);
    arms.holderOut = 'seat';
  }
  if (curl > 0.01 || W.arms)
    for (const s of [-1, 1]) {
      const ua = s < 0 ? B.upperArmL : B.upperArmR;
      const qH = s < 0 ? arms.qLGcur : arms.qHGcur,
        tH = s < 0 ? arms.tLGcur : arms.tHGcur;
      const onIt = held && (s > 0 || info.qLG);
      if (onIt) handFromGun(arms.G, qH, tH, H);
      else {
        // (Nothing to hold: his arms round his knees.)
        const k = s < 0 ? B.shinL : B.shinR;
        mp.point(k, _n.set(s * 0.14, 0.42, -0.09), H.p);
        H.q.copy(mp.q[ua + 1]).multiply(pose.q[ua + 2]);
      }
      const was = [ua, ua + 1, ua + 2].map((b) => pose.q[b].clone());
      solveTwoBone(pose, mp, ua, ua + 1, H.p, _p.copy((onIt ? how.elbows : KNEES)[s < 0 ? 0 : 1]).applyQuaternion(mp.q[B.chest]));
      setModelRotation(pose, mp, ua + 2, H.q);
      const at = ((W.arms ??= {})[ua] ??= { turns: was.map(() => new THREE.Quaternion(0, 0, 0, 0)), last: was.map((w) => w.clone()), goes: was.map(() => V(0, 0, 0)) });
      // (All the way there it does not matter which way round he came: back again the shorter.)
      if (hold > 0.999) for (const t of at.turns) t.set(0, 0, 0, 0);
      was.forEach((w, i) => {
        const q = turnOn(w, pose.q[ua + i], hold, at.turns[i]);
        // (And no faster than an arm goes, when his elbow has to come round. Nor
        // does it start, stop or turn about at once.)
        const dt = W.dt || 0;
        if (dt > 0) follow(at.last[i], at.goes[i], q, ARM_FAST * (0.4 + 0.6 * ramp(0, 0.15, u) + 0.5 * ramp(0.55, 0.7, u)), ARM_GOES, dt);
        if (u > ENDS) at.last[i].slerp(q, clamp01((u - ENDS) / (1 - ENDS)));
        // (A hand that comes after its arm: its wrist bent no further than one goes.)
        if (i === 2) {
          _p.copy(BIND[ua + 2]).sub(BIND[ua + 1]).normalize();
          _n.copy(_p).applyQuaternion(at.last[i]);
          const over = _p.angleTo(_n) - Math.max(WRIST, _p.angleTo(_p2.copy(_p).applyQuaternion(q)));
          if (over > 0) at.last[i].premultiply(_q.setFromAxisAngle(_p2.crossVectors(_n, _p).normalize(), over));
        }
        q.copy(at.last[i]);
      });
    }
  mp.fk(pose);
  if (out && !out.lands) return; // (in the car yet, wherever that is)
  settle(m, pose, lies);
}

// Nor does his gun go into the ground: the end that would is turned up round his
// right hand.
function offGround(m, g, a) {
  const ground = m._groundFn;
  if (!ground) return;
  const root = m.root;
  _up.copy(AY).applyQuaternion(_q.copy(root.quaternion).invert());
  const high = (p) => ((_w.copy(p).applyMatrix4(root.matrixWorld), _w.y - 0.04 - ground(_w.x, _w.z)));
  const grip = _p.copy(a.gripR).applyQuaternion(g.q).add(g.p);
  const low = high(grip);
  if (low < 0) g.p.addScaledVector(_up, -low), grip.addScaledVector(_up, -low);
  for (const end of [a.shoulder || a.gripR, a.muzzle]) {
    _n.copy(end).applyQuaternion(g.q).add(g.p);
    const deep = -high(_n);
    if (deep <= 0) continue;
    _n.sub(grip);
    const long = _n.length();
    if (long < 0.05) continue;
    const y = _n.dot(_up) / long,
      up = Math.asin(Math.min(0.95, y + deep / long)) - Math.asin(y);
    _n.cross(_up).normalize();
    _q.setFromAxisAngle(_n, up);
    g.q.premultiply(_q);
    g.p.sub(grip).applyQuaternion(_q).add(grip);
  }
}
const _w = V(0, 0, 0),
  _up = V(0, 0, 0);

// He lies on the ground, not in it, and (hold: 1) not above it either.
// (hands: false: his arms are not where they will be yet.)
export function settle(m, pose, hold = 0, hands = true) {
  const root = m.root,
    ground = m._groundFn;
  if (!ground) return;
  let low = Infinity;
  root.updateMatrixWorld(true);
  for (const [b, at, r] of TOUCH) {
    if (!hands && ARMS.includes(b)) continue;
    m.mp.point(b, at, _p).applyMatrix4(root.matrixWorld);
    low = Math.min(low, _p.y - r - ground(_p.x, _p.z));
  }
  const up = low < 0 ? -low : -low * hold;
  if (Math.abs(up) < 1e-4) return;
  pose.hips.y += up;
  if (m.arms.holderOut === 'seat' || m.arms.holderOut === 'sling') m.arms.G.p.y += up;
  m.mp.fk(pose);
}

// ---------------------------------------------------------------------------
// Out of a car that goes over: over its side, the one that is up, or by the
// opening there, going with the car as it turns until he is out of it, and only
// then through the air to where he lands. Never through its roof or its floor.
// Each car's: how high its sides are (m, in its own space), and the opening
// (z, y: the middle of it) for those who have a roof over them.
const WAYS = {
  willys_mb: { edge: 0.86 },
  kubelwagen: { edge: 0.92 },
  gaz67: { z: 0, y: 1.42 }, // (canvas down the sides behind the front seats)
  opel_blitz: { edge: 1.62, cab: { z: -0.34, y: 1.5 } },
};
const GOES = 8, // how fast he goes out of it (m/s, against the car)
  WAITS = 0.02, // and how much later one who comes from its other side (s)
  DOWN = 9.8,
  UP = [2.4, 3.7], // he is flung up at so much (m/s), at least and at most,
  FLUNG = 5, // and to the side so much at most,
  PUSHED = 16, // he goes no faster than this, whatever pushes him (m/s),
  SLIM = 0.55, // (curled up, he is so big to every side: m)
  APART = 0.75, // two men keep so far from each other (their hips, m),
  WIDE = 0.4; // and stays so far outside of it as it comes round after him (his hips, m)
// (He is down by this share of his time, and has the rest to come up again.)
const LANDED = 0.62;
const inAir = (up, high) => (up + Math.sqrt(up * up + 2 * DOWN * high)) / DOWN;
export class WayOut {
  // v, seat: what he is thrown out of; at, way: his root as he was last drawn, and
  // hips: his hips on it.
  constructor(v, seat, at, way, hips) {
    const root = v.model.root,
      inv = _q.copy(root.quaternion).invert();
    this.v = v;
    this.seat = seat;
    this.missed = 0; // (looked at by the others so often since he was last drawn)
    // His root and his hips as they go with the car (in its own space).
    this.rootAt = root.worldToLocal(at.clone());
    this.rootWay = inv.clone().multiply(way);
    this.from = root.worldToLocal(hips.clone().applyQuaternion(way).add(at));
    // Out by the side that is up, by way of a place inside and one beside it. If a
    // wall or a tree is there: a little further along, or by the other side.
    const own = this.from.x < 0 ? -1 : 1,
      up = upperSide(root) || own;
    const W = WAYS[v.def.id] || { edge: 0.9 },
      hole = W.y ? W : seat < 2 ? W.cab : null,
      behind = hole && this.from.z > hole.z + 0.6;
    const y = hole ? hole.y : W.edge + 0.6;
    this.by = V(0, y, 0);
    this.to = V(0, y, 0);
    const by = (side, z) => {
      this.side = side;
      this.to.set(side * (v.def.dims[0] / 2 + 0.45), y, z);
      this.by.set(hole ? this.from.x * 0.5 + side * 0.1 : this.from.x, y, z - (behind ? 0.12 : 0));
      this.wait = side === own ? 0 : WAITS;
      this.takes = Math.max(0.2, Math.min(0.28, (this.from.distanceTo(this.by) + this.by.distanceTo(this.to)) / GOES));
      this.time = this.wait + this.takes; // when he is out of it (s),
      return roomAt(v.world, this.outside(_p2), SLIM, v) && clearWay(v.world, _p3.copy(this.from).applyMatrix4(root.matrixWorld), _p2, 0.3, v);
    };
    const z = hole ? hole.z : this.from.z;
    const ways = hole ? [[up, z], [-up, z]] : [0, 0.8, -0.8, 1.6, -1.6].map((d) => [up, z + d]);
    if (!ways.some((w) => by(...w))) by(...ways[0]);
    this.lands = 0; // and when he is down
    // (No two alike: how far he leans to a side, and how hard he is flung.)
    this.lean = 0.5 + 0.55 * Math.sin(seat * 2.6 + 0.5);
    this.later = 0.02 * ((seat * 0.41) % 1); // (he starts to turn over)
    this.hard = 1 + (seat % 2 ? 1 : -1) * 0.12 + 0.06 * Math.sin(seat * 2.9 + 1);
    this.trails = hole ? 0.95 : 0.55; // (through a door: not before he is through it)
    this.free = this.curled = this.down = 0; // as shares of all of it: out of it, curled up, down
    this.off = V(0, 0, 0); // where his root would be, had he stayed in it, and how turned, from his root now
    this.way = new THREE.Quaternion();
    this.at = V(0, 0, 0); // his hips, from his root now,
    this.turn = new THREE.Quaternion(); // and how they are turned
    this.last = { at: V(0, 0, 0), turn: new THREE.Quaternion(), root: V(0, 0, 0), way: way.clone(), now: V(0, 0, 0), on: false }; // the same in the world
    this.vel = V(0, 0, 0); // how fast he goes (m/s),
    this.push = V(0, 0, 0); // and how far the car has pushed him off that since
  }
  // The others thrown out with him: one too near pushes him off to his side of him
  // (each does the same, so either gives way by half).
  _apart(dt) {
    const all = (this.v.thrown ??= []);
    if (!all.includes(this)) all.push(this);
    this.missed = 0;
    for (let i = all.length - 1; i >= 0; i--) {
      const o = all[i];
      if (o === this) continue;
      if (++o.missed > all.length * 4) {
        all.splice(i, 1); // (on his feet by now)
        continue;
      }
      if (!o.last.on) continue;
      _n.copy(this.at).sub(o.last.now);
      const d = _n.length();
      if (d >= APART) continue;
      if (d < 0.05) _n.set(this.seat < o.seat ? 1 : -1, 0, 0);
      const by = (APART - d) * Math.min(0.5, 20 * dt);
      _n.normalize().multiplyScalar(by);
      // (But never back towards the car.)
      this.at.add(_n);
      if (sphereBox(this.at, WIDE + 0.25, boxOf(this.v), _off) > 0) this.at.sub(_n);
      else this.push.add(_n);
    }
  }
  // A wall or a tree in his way pushes him round it.
  _round() {
    const p = this.at;
    for (const b of this.v.world.collision.query(p.x - SLIM, p.y - SLIM, p.z - SLIM, p.x + SLIM, p.y + SLIM, p.z + SLIM, _boxes, FLAG_SOLID)) if (b.owner !== this.v && b.enabled !== false) this._off(b, SLIM);
  }
  _off(box, r) {
    const deep = sphereBox(this.at, r, box, _n);
    if (deep > 0) this.push.addScaledVector(_n, deep), this.at.addScaledVector(_n, deep);
  }
  // Where he will be about as he comes out of it (in the world).
  outside(p) {
    const root = this.v.model.root;
    return p.copy(this.to).applyMatrix4(root.matrixWorld).addScaledVector(this.v.body.velocity, this.time);
  }
  // How long all of it takes, if it goes on as it goes now (s).
  needs() {
    const root = this.v.model.root,
      high = Math.max(0, _p.copy(this.to).applyMatrix4(root.matrixWorld).y - root.position.y);
    return (this.time + inAir(UP[1], high + 0.3)) / LANDED;
  }
  // Where he is at t of T (s), dt on from the last time. root: his
  // own, at where he lands; hips: how they will be there; hips0: how they were turned.
  go(t, T, dt, root, hips, hips0) {
    this.T = T;
    const car = this.v.model.root,
      L = this.last,
      inv = _q2.copy(root.quaternion).invert();
    this.free = this.time / T;
    this.over = (this.wait + this.trails * this.takes) / T; // (from when he turns over)
    this.curled = (this.wait + 0.4 * this.takes) / T;
    if (t < this.time) {
      const a = clamp01((t - this.wait) / this.takes),
        j = 1 - a;
      L.root.copy(this.rootAt).applyMatrix4(car.matrixWorld);
      L.way.copy(car.quaternion).multiply(this.rootWay);
      this.at.copy(this.from);
      L.turn.copy(this.rootWay).multiply(hips0);
      if (a > 0) {
        this.at.multiplyScalar(j * j).addScaledVector(this.by, 2 * j * a).addScaledVector(this.to, a * a);
        // (Head first, the way he goes.)
        _p.copy(this.by).sub(this.from).multiplyScalar(j).addScaledVector(_p2.copy(this.to).sub(this.by), a).normalize();
        _q.setFromUnitVectors(AY, _p);
        L.turn.premultiply(_q4.set(0, 0, 0, 1).slerp(_q, 0.95 * ramp(0, 0.65, a)));
      }
      this.at.applyMatrix4(car.matrixWorld);
      // (It lies on its roof: out between it and the ground.)
      if (a > 0) this.at.y = Math.max(this.at.y, this.at.y + (this.v.world.hf.getHeight(this.at.x, this.at.z) + 0.35 - this.at.y) * ramp(0, 0.6, a));
      if (a > 0) this.at.add(this.push), this._round();
      L.turn.premultiply(car.quaternion);
      if (dt > 0 && L.on) this.vel.copy(this.at).sub(L.at).divideScalar(dt);
      L.at.copy(this.at);
      L.now.copy(this.at);
      L.on = true;
    } else {
      const free = this.time;
      if (!this.lands) {
        // (It goes on, and leaves him behind.)
        const c = this.v.body.velocity;
        this.vel.x -= 0.7 * c.x;
        this.vel.z -= 0.7 * c.z;
        const fast = Math.hypot(this.vel.x, this.vel.z);
        if (fast > FLUNG) (this.vel.x *= FLUNG / fast), (this.vel.z *= FLUNG / fast);
        this.vel.x *= this.hard;
        this.vel.z *= this.hard;
        this.vel.y = (0.55 + 0.45 * this.hard) * Math.min(UP[1], Math.max(this.vel.y, UP[0]));
        this.push.set(0, 0, 0);
        const up = this.vel.y,
          high = Math.max(0, L.at.y - root.position.y - 0.42);
        this.lands = free + inAir(up, high);
        T = this.T = Math.max(T, this.lands / LANDED); // (time to come up again)
        this.down = this.lands / T;
      }
      // (On the flat from there to where he comes up, at first as he was flung.)
      const D = this.lands - free,
        s = t - free,
        k = clamp01(s / D),
        j = 1 - k,
        h1 = j * j * (1 + 2 * k),
        h2 = k * j * j * D,
        to = _p.copy(hips).applyMatrix4(root.matrixWorld);
      this.at.set(L.at.x * h1 + this.vel.x * h2 + to.x * (1 - h1), L.at.y + this.vel.y * s - (DOWN / 2) * s * s, L.at.z * h1 + this.vel.z * h2 + to.z * (1 - h1));
      // (And as it comes round after him it takes him along on its outside.)
      this.push.multiplyScalar(Math.exp(-3 * dt));
      this.at.add(this.push);
      this._apart(dt);
      this._off(boxOf(this.v), WIDE);
      this._round();
      // (And in the end he is where he comes up.)
      this.at.addScaledVector(this.push, -ramp(0.7, 1, t / T));
      if (t < T) this._round();
      // (Pushed aside, not all at once when another side of it meets him.)
      const by = _n.copy(this.at).sub(L.now),
        far = by.length() - PUSHED * dt;
      if (dt > 0 && far > 0) (by.setLength(far), this.at.sub(by), this.push.sub(by));
      L.now.copy(this.at);
    }
    root.worldToLocal(this.at);
    this.off.copy(L.root).sub(root.position).applyQuaternion(inv);
    this.way.copy(inv).multiply(L.way);
    this.turn.copy(inv).multiply(L.turn);
  }
}

// ---------------------------------------------------------------------------
// Room
const _boxes = [],
  _off = V(0, 0, 0);
// Is there nothing solid in the way of a ball of radius r at p? (Not counting the
// machine `but` itself.)
export function roomAt(world, p, r, but) {
  const list = world.collision.query(p.x - r, p.y - r, p.z - r, p.x + r, p.y + r, p.z + r, _boxes, FLAG_SOLID);
  for (const b of list) if (b.owner !== but && b.enabled !== false && sphereBox(p, r, b, _n) > 0) return false;
  return true;
}
// Can he go from a to b (his hips, in the world), rising so far on the way?
export function clearWay(world, a, b, rise, but, r = 0.2) {
  const n = Math.max(3, Math.ceil(Math.hypot(a.x - b.x, a.z - b.z) / 0.25));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    _p.lerpVectors(a, b, t).y += rise * Math.sin(Math.PI * t);
    if (!roomAt(world, _p, r, but)) return false;
    _p.y += 0.45;
    if (!roomAt(world, _p, r, but)) return false;
  }
  return true;
}
// How high he has to climb to get from a to b: least, unless something is in his
// way there. (Nowhere clear: least all the same.)
const RISES = [0.4, 0.8, 1.2];
export function riseFor(world, a, b, least, but) {
  if (clearWay(world, a, b, least, but)) return least;
  for (const r of RISES) if (r > least && clearWay(world, a, b, r, but)) return r;
  return least;
}

// Where a man lands who is thrown out of a car as it goes over: behind it, on the
// side it rolls away from, so that it does not come down on him; if there is
// something there, off its front or its back, or else ahead of it.
const KNEELS = 0.6; // the room he takes, down on one knee with his gun (m, to every side)
// (side: the one he goes out by, if he does: there, if it points well to that side.)
// from: where he flies there from (else his seat). taken: where the others thrown
// out with him come down.
export function landing(v, seat, hip, out, side = 0, from = hip, taken = []) {
  const w = v.world,
    root = v.model.root;
  const [W, , L] = v.def.dims;
  const c = _p2.set(0, 0.6, 0).applyQuaternion(root.quaternion).add(root.position).clone();
  c.x += v.body.velocity.x * 0.25;
  c.z += v.body.velocity.z * 0.25;
  const up = _p3.copy(AY).applyQuaternion(root.quaternion);
  let ox = -up.x,
    oz = -up.z,
    l = Math.hypot(ox, oz);
  const e = root.matrixWorld.elements;
  if (l < 0.15) (ox = e[0] * (side || (hip.x < c.x ? -1 : 1))), (oz = side ? e[2] * side : 0), (l = Math.hypot(ox, oz) || 1);
  ox /= l;
  oz /= l;
  if ((ox * e[0] + oz * e[2]) * side < -0.35) (ox = -ox), (oz = -oz);
  const ax = -oz,
    az = ox; // (along the car, or across it if it goes end over end)
  const seatAt = (hip.x - c.x) * ax + (hip.z - c.z) * az,
    deep = (hip.x - c.x) * ox + (hip.z - c.z) * oz > 0 ? 0 : 0.95;
  const s = Math.sign(seatAt) || 1;
  // (Not in ranks: each a little nearer or further than the next.)
  const own = 0.5 * Math.sin(seat * 2.1 + 0.6);
  const half = Math.max(W, L) / 2;
  const at = (o, a) => {
    out.set(c.x + ox * o + ax * a, 0, c.z + oz * o + az * a);
    out.y = v.standingHeight(out.x, out.z, Math.max(c.y, hip.y) + 0.3);
    return out;
  };
  const free = () => taken.every((p) => Math.hypot(p.x - out.x, p.z - out.z) > KNEELS * 2);
  const over = !upperSide(root); // (end over end: they go out to the sides)
  const places = [
    ...(over ? [[0.4 + deep * 0.6 + own, s * (half + 0.6)]] : []),
    [2 + deep + own, seatAt * 1.8],
    [2 + deep, seatAt * 1.45 + s * 1.2],
    [0.4 + deep * 0.6, s * (half + 1)],
    [0.4 + deep * 0.6, -s * (half + 1)],
    [-2.6 - deep, seatAt * 1.45],
  ];
  // (Where nobody else comes down, if there is room for that.)
  for (const alone of [true, false])
    for (const [o, a] of places) {
      at(o, a);
      const to = _q3.set(out.x, out.y + 0.5, out.z);
      if ((!alone || free()) && roomAt(w, to, KNEELS, v) && clearWay(w, from, to, 0.4, v)) return out;
    }
  // (Hemmed in: anywhere round it, the nearest first.)
  for (let r = half + 0.9; r < half + 4; r += 0.6)
    for (let n = 0; n < 12; n++) {
      const a = (n * Math.PI) / 6 + seat;
      at(Math.cos(a) * r, Math.sin(a) * r);
      const to = _q3.set(out.x, out.y + 0.5, out.z);
      if (roomAt(w, to, KNEELS, v) && clearWay(w, from, to, 0.4, v)) return out;
    }
  return at(2 + deep, seatAt * 1.45);
}
const _q3 = V(0, 0, 0);

// Keep p out of a car lying where it lies: moves p on the flat, at most `most`.
const _box = { cx: 0, cy: 0, cz: 0, ax: [1, 0, 0], ay: [0, 1, 0], az: [0, 0, 1], hx: 1, hy: 1, hz: 1 };
function boxOf(v) {
  const root = v.model.root,
    e = root.matrixWorld.elements,
    [W, Hh, L] = v.def.dims;
  const c = _p.set(0, Hh / 2, 0).applyMatrix4(root.matrixWorld);
  _box.cx = c.x;
  _box.cy = c.y;
  _box.cz = c.z;
  for (let i = 0; i < 3; i++) (_box.ax[i] = e[i]), (_box.ay[i] = e[4 + i]), (_box.az[i] = e[8 + i]);
  _box.hx = W / 2;
  _box.hy = Hh / 2;
  _box.hz = L / 2;
  return _box;
}
export function keepOff(v, p, most, out) {
  out.set(0, 0, 0);
  boxOf(v);
  let deep = 0;
  for (const h of [0.4, 0.9]) deep = Math.max(deep, sphereBox(_p2.set(p.x, p.y + h, p.z), 0.5, _box, _n));
  if (deep <= 0) return false;
  // (Away from its middle, whichever side of it is nearest.)
  _p3.set(p.x - _box.cx, 0, p.z - _box.cz);
  const l = _p3.length() || 1;
  out.copy(_p3).multiplyScalar(Math.min(most, deep) / l);
  p.add(out);
  return true;
}
