// Thrown off or out of a machine: how a man rolls over the ground and comes up
// again, and where he has room to go. Drawn only, as all of vehicles/mount.js,
// which uses it: the game has him at once where he is going.
import * as THREE from 'three';
import { B, BIND, HEAD_CENTER, solveTwoBone, setModelRotation } from '../actors/soldierRig.js';
import { Xf, handFromGun } from '../actors/soldierArms.js';
import { FLAG_SOLID } from '../physics/collision.js';
import { sphereBox } from './vehicle.js';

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
const ARM_FAST = 16; // how fast his arms turn at most (rad/s)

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

// F: how he was at the start ({ q, hips, gun } in his own space then); off, way:
// where that space was, seen from his root now. roll: how far he goes over (rad,
// head first, the way `along` against his root); side: which way he leans at it;
// aside: how far he goes out to the right of his way on it and back (m).
// pose: how he will be at the end; it is changed to how he is at u (0..1).
export function tumblePose(m, pose, F, off, way, u, W) {
  const { roll, along, side, aside = 0 } = W;
  const mp = m.mp,
    arms = m.arms,
    info = arms.info;
  const curl = ramp(0, CURLED, u) * (1 - ramp(OVER, 0.97, u)),
    into = ramp(0, CURLED, u);
  // His limbs: from how he was, by way of the ball, to how he stands.
  const early = u < 0.5;
  if (early) for (let i = 1; i < F.q.length; i++) pose.q[i].slerp(F.q[i], 1 - into);
  for (const [b, a] of CURL) pose.q[b].slerp(_q.setFromAxisAngle(AX, a), curl);
  // His hips, and how he is turned.
  const back = 1 - ramp(0, 0.8, u);
  _q.copy(way).multiply(F.q[B.hips]);
  pose.q[B.hips].slerp(_q, 1 - ramp(0, 0.45, u));
  const over = roll ? -roll * (0.35 * clamp01((u - 0.06) / (OVER - 0.06)) + 0.65 * ramp(0.06, OVER + 0.06, u)) : 0;
  const lean = side * (roll ? 0.35 : 1.35) * ramp(0.02, 0.3, u) * (1 - ramp(0.42, 0.85, u));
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
  if (aside) pose.hips.addScaledVector(_p2, aside * ramp(0, 0.3, u) * (1 - ramp(0.55, 1, u)));
  // (Up a little and down, and up again at the end.)
  const fall = clamp01(u / 0.3);
  pose.hips.y = u < 0.3 ? _p3.y + (low - _p3.y) * fall * fall + 0.35 * fall * (1 - fall) : low + (h - low) * ramp(OVER - 0.04, 1, u);
  mp.fk(pose);
  // His gun across his chest, the barrel to his left, and both hands on it.
  const held = info && (arms.gunVisible ?? true) && arms.qHGcur;
  if (held) {
    G.q.copy(mp.q[B.chest]).multiply(_q.setFromAxisAngle(AY, Math.PI / 2)).multiply(_q2.setFromAxisAngle(AX, 0.12));
    G.placeAnchor(info.anchors.gripR, mp.point(B.chest, _n.set(0.17, 1.2, -0.27), _p));
    const g = arms.G;
    if (F.armed && early) {
      // (From where it was: his back, his knees or his lap.)
      H.q.copy(way).multiply(F.gun.q);
      H.p.copy(F.gun.p).applyQuaternion(way).add(off);
      g.lerp(H, 1 - into);
    }
    g.lerp(G, curl);
    arms.holderOut = 'seat';
  }
  if (curl > 0.01)
    for (const s of [-1, 1]) {
      const ua = s < 0 ? B.upperArmL : B.upperArmR;
      const qH = s < 0 ? arms.qLGcur : arms.qHGcur,
        tH = s < 0 ? arms.tLGcur : arms.tHGcur;
      if (held && (s > 0 || info.qLG)) handFromGun(arms.G, qH, tH, H);
      else {
        // (Nothing to hold: his arms round his knees.)
        const k = s < 0 ? B.shinL : B.shinR;
        mp.point(k, _n.set(s * 0.14, 0.42, -0.09), H.p);
        H.q.copy(mp.q[ua + 1]).multiply(pose.q[ua + 2]);
      }
      const was = [ua, ua + 1, ua + 2].map((b) => pose.q[b].clone());
      solveTwoBone(pose, mp, ua, ua + 1, H.p, _p.set(s * 0.9, -0.6, 0.2).applyQuaternion(mp.q[B.chest]));
      setModelRotation(pose, mp, ua + 2, H.q);
      const at = ((W.arms ??= {})[ua] ??= { turns: was.map(() => new THREE.Quaternion(0, 0, 0, 0)), last: was.map((w) => w.clone()) });
      // (All the way there it does not matter which way round he came: back again the shorter.)
      if (curl > 0.999) for (const t of at.turns) t.set(0, 0, 0, 0);
      was.forEach((w, i) => {
        const q = turnOn(w, pose.q[ua + i], curl, at.turns[i]);
        // (And no faster than an arm goes, when his elbow has to come round.)
        q.copy(at.last[i].rotateTowards(q, ARM_FAST * (W.dt || 0)));
      });
    }
  mp.fk(pose);
  settle(m, pose, ramp(0.14, 0.32, u) * (1 - ramp(0.85, 1, u)));
}

// He lies on the ground, not in it, and (hold: 1) not above it either.
export function settle(m, pose, hold = 0) {
  const root = m.root,
    ground = m._groundFn;
  if (!ground) return;
  let low = Infinity;
  root.updateMatrixWorld(true);
  for (const [b, at, r] of TOUCH) {
    m.mp.point(b, at, _p).applyMatrix4(root.matrixWorld);
    low = Math.min(low, _p.y - r - ground(_p.x, _p.z));
  }
  const up = low < 0 ? -low : -low * hold;
  if (Math.abs(up) < 1e-4) return;
  pose.hips.y += up;
  if (m.arms.holderOut === 'seat') m.arms.G.p.y += up;
  m.mp.fk(pose);
}

// ---------------------------------------------------------------------------
// Room
const _boxes = [];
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
const UP = V(0, 1, 0);
const KNEELS = 0.6; // the room he takes, down on one knee with his gun (m, to every side)
export function landing(v, seat, hip, out) {
  const w = v.world,
    root = v.model.root;
  const [W, , L] = v.def.dims;
  const c = _p2.set(0, 0.6, 0).applyQuaternion(root.quaternion).add(root.position).clone();
  const up = _p3.copy(UP).applyQuaternion(root.quaternion);
  let ox = -up.x,
    oz = -up.z,
    l = Math.hypot(ox, oz);
  if (l < 0.15) (ox = root.matrixWorld.elements[0] * (hip.x < c.x ? -1 : 1)), (oz = 0), (l = Math.abs(ox) || 1);
  ox /= l;
  oz /= l;
  const ax = -oz,
    az = ox; // (along the car, or across it if it goes end over end)
  const seatAt = (hip.x - c.x) * ax + (hip.z - c.z) * az,
    deep = (hip.x - c.x) * ox + (hip.z - c.z) * oz > 0 ? 0 : 0.95;
  const s = Math.sign(seatAt) || 1;
  // (Not in ranks: each a little nearer or further than the next.)
  const own = 0.28 * Math.sin(seat * 2.1 + 0.6);
  const half = Math.max(W, L) / 2;
  const at = (o, a) => {
    out.set(c.x + ox * o + ax * a, 0, c.z + oz * o + az * a);
    out.y = v.standingHeight(out.x, out.z, Math.max(c.y, hip.y) + 0.3);
    return out;
  };
  for (const [o, a] of [
    [2 + deep + own, seatAt * 1.45],
    [2 + deep, seatAt * 1.45 + s * 1.2],
    [0.4 + deep * 0.6, s * (half + 1)],
    [0.4 + deep * 0.6, -s * (half + 1)],
    [-2.6 - deep, seatAt * 1.45],
  ]) {
    at(o, a);
    const to = _q3.set(out.x, out.y + 0.5, out.z);
    if (roomAt(w, to, KNEELS, v) && clearWay(w, hip, to, 0.4, v)) return out;
  }
  // (Hemmed in: anywhere round it, the nearest first.)
  for (let r = half + 0.9; r < half + 4; r += 0.6)
    for (let n = 0; n < 12; n++) {
      const a = (n * Math.PI) / 6 + seat;
      at(Math.cos(a) * r, Math.sin(a) * r);
      const to = _q3.set(out.x, out.y + 0.5, out.z);
      if (roomAt(w, to, KNEELS, v) && clearWay(w, hip, to, 0.4, v)) return out;
    }
  return at(2 + deep, seatAt * 1.45);
}
const _q3 = V(0, 0, 0);

// Keep p out of a car lying where it lies: moves p on the flat, at most `most`.
const _box = { cx: 0, cy: 0, cz: 0, ax: [1, 0, 0], ay: [0, 1, 0], az: [0, 0, 1], hx: 1, hy: 1, hz: 1 };
export function keepOff(v, p, most, out) {
  out.set(0, 0, 0);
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
  let deep = 0;
  for (const h of [0.4, 0.9]) deep = Math.max(deep, sphereBox(_p2.set(p.x, p.y + h, p.z), 0.5, _box, _n));
  if (deep <= 0) return false;
  // (Away from its middle, whichever side of it is nearest.)
  _p3.set(p.x - c.x, 0, p.z - c.z);
  const l = _p3.length() || 1;
  out.copy(_p3).multiplyScalar(Math.min(most, deep) / l);
  p.add(out);
  return true;
}
