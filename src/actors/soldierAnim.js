// Procedural body animation for the soldier: a gait with planted feet (no foot
// sliding), strafing and backpedalling, crouch walk and kneeling, prone crawl,
// sitting, the aiming posture (upper-body twist, pitch, lean), breathing and the
// head look. Weapon handling is in soldierArms.js, death in soldierRagdoll.js.
import * as THREE from 'three';
import { B, BODY_BONES, BIND, LEN, OFFSET, Pose, ModelPose, solveTwoBone, setModelRotation, quatFromAxes } from './soldierRig.js';

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// (Math.hypot takes four times as long.)
export const len2 = (x, y) => Math.sqrt(x * x + y * y);
export const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
// The same, but it starts gently too (a man brings his rifle up from rest: with
// damp the first frame was the fastest of all). o[k] moves, v[k] is its speed.
export const ease = (o, v, k, target, rate, dt) => {
  const j = o[k] - target,
    now = v[k] || 0;
  // (There already, as most of them are at any one time.)
  if (j < 1e-9 && j > -1e-9 && now < 1e-9 && now > -1e-9) {
    v[k] = 0;
    return (o[k] = target);
  }
  const w = 2 * rate,
    e = Math.exp(-w * dt),
    c = now + w * j;
  v[k] = (now - w * c * dt) * e;
  return (o[k] = target + (j + c * dt) * e);
};
// A smooth path through keys [[t, a, b, c, ...], ...], at rest at both ends:
// the numbers at t go into out.
export function track(t, ks, out) {
  const n = ks.length;
  let i = 0;
  while (i < n - 2 && t > ks[i + 1][0]) i++;
  const A = ks[i],
    B = ks[i + 1],
    h = B[0] - A[0],
    u = clamp((t - A[0]) / h, 0, 1);
  const u2 = u * u,
    u3 = u2 * u;
  for (let k = 1; k < A.length; k++) {
    const ma = i > 0 ? (B[k] - ks[i - 1][k]) / (B[0] - ks[i - 1][0]) : 0,
      mb = i < n - 2 ? (ks[i + 2][k] - A[k]) / (ks[i + 2][0] - A[0]) : 0;
    out[k - 1] = (2 * u3 - 3 * u2 + 1) * A[k] + (u3 - 2 * u2 + u) * h * ma + (3 * u2 - 2 * u3) * B[k] + (u3 - u2) * h * mb;
  }
  return out;
}
export const wrap = (a) => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
// Yaw of a horizontal direction: 0 = forward (-Z), positive = toward -X (left).
export const yawOf = (x, z) => Math.atan2(-x, -z);

export const AX = new THREE.Vector3(1, 0, 0);
export const AY = new THREE.Vector3(0, 1, 0);
export const AZ = new THREE.Vector3(0, 0, 1);
export const qAxis = (out, axis, a) => out.setFromAxisAngle(axis, a);

const ANKLE_H = BIND[B.footR].y;
const BALL = 0.12; // ankle to ball of the foot, forward
const HEEL = 0.05; // ankle to the back of the heel
const LEG = LEN.thigh + LEN.shin;
const ROUND_ENGINE = 0.2, // how far out a motorcycle rider's foot swings between its peg and the ground (m),
  KNEE_OUT = 1; // and his knee with that foot down, clear of the engine
const KNEE_ON = 0.05; // the middle of the knee he kneels on, at the least over the ground (m)
const KNEE_UP = 0.07; // the middle of a knee resting on the ground (m)

const UP = new THREE.Vector3(0, 1, 0);
const _pc = new THREE.Vector3(),
  _ps = new THREE.Vector3(),
  _ph = new THREE.Vector3(),
  _qh = new THREE.Quaternion(),
  _qs = new THREE.Quaternion();
// The turn from level ground to ground that rises by sx to the right and sz to the back.
const tilted = (out, sx, sz) => out.setFromUnitVectors(UP, _pc.set(-sx, 1, -sz).normalize());

const _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _q3 = new THREE.Quaternion(),
  _qa = new THREE.Quaternion(),
  _qb = new THREE.Quaternion(),
  _qf = new THREE.Quaternion(),
  _v = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _v3 = new THREE.Vector3();

const TREAD = 0.05; // m a foot clears the edge of the step it comes from
// A planted foot further than this from where it would rest (m) has been left
// behind (a running stride puts it 0.85 m back at most): it is picked up.
const FAR_BEHIND = 0.92;
// The fastest a foot left behind is brought forward, on average (m/s).
const SWING_PACE = 2.5;
const KNEE_PACE = 12; // the fastest a knee goes round the line from hip to foot, getting down or up (rad/s)
// The fastest a heel comes up or goes down, walking (or backward) and running (rad/s).
const HEEL_WALK = 5,
  HEEL_RUN = 14;
// How far the hips come down for a leg at full stretch while he is on his feet (m).
const HIP_GIVE = 0.06;
const AHEAD = 0.12; // s: how far ahead a foot on its way looks for a step
const EDGE = 18; // how fast a foot goes over to other ground (1/s: _footTarget)
// Where a lying man asks what is under him (x, z in his own frame, m): his
// chest, ahead of it, either side of it, his hips, and his feet.
const UNDER = [[0, -0.2], [0, -0.65], [-0.24, -0.25], [0.24, -0.25], [0, 0.16], [-0.22, 0.95], [0.22, 0.95]];
const HIPS_ON = [[-0.13, 0.12], [0.13, 0.12], [0, -0.02], [0, 0.32]]; // (round the hips: _groundUnder)
const HIP_THICK = 0.17; // his hips, front to back, from the bone to the ground (m)
const FOOT_ON = 0.3; // how much further ahead his front foot goes, kneeling uphill (m)
const STEEP = 0.8; // the steepest he follows (rise over run: stairs are 0.7)
const LEAN_RATE = 14; // how fast he settles onto ground that changes under him (1/s)

// What the whole body does in a throw and in a blow. Per key: the action's
// share, then how far the hips go forward and down (m), their turn to the left
// (rad), the bend forward (rad), the left foot's step forward and how high it
// is lifted (m), and how far the right heel comes up (rad).
// (A throw: the arm is drawn back by 0.36, where he may hold it, and the
// grenade leaves the hand at 0.5. A blow lands at 0.5 here, see _actBody.)
const BODY_THROW = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0.2, -0.07, 0.03, -0.2, -0.05, 0.08, 0.06, 0],
  [0.36, -0.11, 0.05, -0.36, -0.1, 0.2, 0.01, 0],
  [0.5, 0.09, 0.07, 0.18, 0.1, 0.38, 0.02, 0.45],
  [0.64, 0.18, 0.1, 0.36, 0.3, 0.42, 0, 0.9],
  [0.84, 0.13, 0.06, 0.18, 0.15, 0.38, 0, 0.6],
  [1, 0.04, 0.02, 0.05, 0.04, 0.24, 0, 0.2],
];
const BODY_STAB = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0.27, -0.07, 0.03, -0.25, -0.05, 0.02, 0.02, 0],
  [0.5, 0.19, 0.08, 0.35, 0.18, 0.27, 0, 0.7],
  [0.66, 0.2, 0.08, 0.35, 0.18, 0.27, 0, 0.75],
  [1, 0.03, 0.01, 0.03, 0.02, 0.16, 0, 0.1],
];
const BODY_SWING = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0.28, -0.07, 0, -0.32, -0.12, 0.05, 0.03, 0],
  [0.5, 0.14, 0.06, 0.24, 0.2, 0.25, 0, 0.55],
  [0.7, 0.16, 0.1, 0.42, 0.32, 0.25, 0, 0.75],
  [1, 0.03, 0.01, 0.04, 0.03, 0.15, 0, 0.1],
];

// The least turn (rad, 0 or more, in the direction dir) of a bent limb round
// the line from its root to its end that brings its joint up to minY: the joint
// goes round a circle at height cy, p0 and p1 are how much the joint's place
// at the start and a quarter turn on rises (m).
function clearTurn(cy, p0, p1, dir, minY) {
  if (cy + p0 >= minY) return 0;
  const R = len2(p0, p1);
  if (R < 1e-5) return 0;
  const phi = Math.atan2(dir * p1, p0);
  let a = phi - Math.acos(clamp((minY - cy) / R, -1, 1));
  while (a < 0) a += TAU;
  return Math.min(a, 2.6);
}
const _cp = new THREE.Vector3(),
  _cs = new THREE.Vector3();
// How far to turn a limb's pole (its joint's side) round the line A to T so the
// joint, l1 from A and l2 from T, stays above minY; + or - as outward() says.
// near: the joint's side a moment ago; it goes the way that ends nearer to it.
// The line is left in out.
export function liftJoint(A, T, l1, l2, pole, minY, side, out, near = null) {
  const u = out.copy(T).sub(A);
  let d = u.length();
  if (d < 1e-5) return 0;
  u.divideScalar(d);
  d = clamp(d, Math.abs(l1 - l2) + 0.01, l1 + l2 - 1e-4);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d),
    h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const p = _cp.copy(pole).addScaledVector(u, -pole.dot(u));
  if (p.lengthSq() < 1e-8) return 0;
  p.normalize();
  const dir = outward(u, p, side);
  const c = _cs.crossVectors(u, p),
    cy = A.y + u.y * along;
  const turn = dir * clearTurn(cy, h * p.y, h * c.y, dir, minY);
  if (!near || !turn) return turn;
  const back = -dir * clearTurn(cy, h * p.y, h * c.y, -dir, minY);
  const x = near.dot(p),
    y = near.dot(c);
  return x * Math.cos(back) + y * Math.sin(back) > x * Math.cos(turn) + y * Math.sin(turn) ? back : turn;
}

// Which way (1 or -1) round the line u a limb bent toward pole swings to come
// out to its own side (1 right, -1 left) and up, off the ground.
export function outward(u, pole, side) {
  const x = u.y * pole.z - u.z * pole.y,
    y = u.z * pole.x - u.x * pole.z;
  return side * x + 0.5 * y >= 0 ? 1 : -1;
}

// How far a foot goes on at the speed it had, t seconds after it left the
// ground (or before it lands), for each m/s: it loses it over COAST seconds.
const COAST = 0.15;
const coast = (t) => (t >= COAST ? 0 : t * (1 - t / COAST) ** 2);
// A leg near its full stretch gives way little by little: how far the ankle
// goes from the hip when it is wanted at d, the last \`soft\` metres of max taken
// ever more slowly. (Cut off at the full length, the knee snapped straight in a
// frame and bent again in another.)
const reachSoft = (d, max, soft) => (d <= max - soft ? d : max - soft * Math.exp((max - soft - d) / soft));

class Foot {
  constructor(side) {
    this.gn = -9;
    this.g = this.gv = this.go = this.gs = 0; // (see _footTarget)
    this.gy = this.fx = this.fz = 0;
    this.side = side;
    this.planted = true;
    this.x = side * 0.105; // ground point under the ankle, root frame
    this.z = 0;
    this.h = 0; // height above the ground (swing)
    this.pitch = 0; // + = heel up
    this.u = 0; // swing progress
    this.t = 0; // seconds since it left the ground
    this.vx = 0; // how fast the ground went by as it did
    this.vy = 0;
    this.vz = 0;
    this.ox = 0; // and goes by as it comes down
    this.oz = 0;
    this.ax = null; // the ankle a frame ago (m), and how fast it goes (m/s)
    this.ay = 0;
    this.az = 0;
    this.av = 0; // (1: known)
    this.avx = 0;
    this.avy = 0;
    this.avz = 0;
    this.stretched = false; // up on the toes and the leg at full stretch: it leaves the ground
    this.stood = true; // has stood on it since it last came down (it may lift)
    this.sx = 0;
    this.sz = 0;
    this.sh = 0;
    this.sp = 0;
    this.swingT = 0.3;
    this.lift = 0.08;
    this.prevPsi = 0;
    this.landPitch = -0.15;
    this.landed = 0; // how its foot was turned as it came down, and for how much of a stride it has stood since
    this.flat = 1;
  }
}

// Which way his chest faces (yaw). Lying down its front points at the ground:
// there the way his head lies from it tells. In between it passes from the one
// to the other: they are some degrees apart, and his chest, and all he held or
// had slung, jumped by as much half way down. (Each counts for as much as it
// lies level. first: a turn put on both before they are looked at.)
const _fa = new THREE.Vector3(),
  _fb = new THREE.Vector3();
export function facing(chest, prone, first = null) {
  if (prone <= 0.3 || prone >= 0.7) {
    _fa.set(0, prone < 0.5 ? 0 : 1, prone < 0.5 ? -1 : 0).applyQuaternion(chest);
    if (first) _fa.applyQuaternion(first);
    return yawOf(_fa.x, _fa.z);
  }
  const w = smooth(0.3, 0.7, prone);
  _fa.set(0, 0, -1).applyQuaternion(chest);
  _fb.set(0, 1, 0).applyQuaternion(chest);
  if (first) _fa.applyQuaternion(first), _fb.applyQuaternion(first);
  return yawOf((1 - w) * _fa.x + w * _fb.x, (1 - w) * _fa.z + w * _fb.z);
}

// The knee of a leg from hip to ankle t that points along pole, no lower than
// low: brought up along his thigh's reach, and the ankle (and pole) with it.
// On its way round the hip it turns by no more than most (rad) from where it
// was (at: which way that is, and whether it is held up).
function kneeOnGround(hip, t, pole, g, low, at, most) {
  const u = _pc.copy(t).sub(hip),
    d = clamp(u.length(), 0.05, LEN.thigh + LEN.shin - 1e-4);
  u.normalize();
  const a = (LEN.thigh ** 2 - LEN.shin ** 2 + d * d) / (2 * d),
    p = _v2.copy(pole).addScaledVector(u, -pole.dot(u)).normalize();
  const k = p.multiplyScalar(Math.sqrt(Math.max(0, LEN.thigh ** 2 - a * a))).addScaledVector(u, a); // (from the hip)
  if (g) low = KNEE_UP + clamp(g(hip.x + k.x, hip.z + k.z), -0.8, 0.8);
  const to = Math.atan2(k.x, k.z),
    turn = at.low ? wrap(to - at.way) : 0,
    deep = low - hip.y - k.y,
    y = deep > 0 ? k.y + deep - 0.02 * (1 - Math.exp(-deep / 0.02)) : k.y; // (not all at once: he sinks in 2 cm at most)
  // (Half of what is left a frame, so that it comes there without a jerk.)
  const step = clamp(0.5 * turn, -most, most),
    late = Math.abs(turn - step) > 0.03;
  at.way = late ? wrap(at.way + step) : to;
  at.low = late || y > k.y;
  if (!at.low || Math.abs(y) >= LEN.thigh) return;
  const r = Math.sqrt(LEN.thigh ** 2 - y * y);
  k.set(Math.sin(at.way) * r, y, Math.cos(at.way) * r);
  pole.copy(k);
  k.add(hip);
  const x = t.x - k.x,
    z = t.z - k.z,
    s = Math.sqrt(Math.max(0, LEN.shin ** 2 - (t.y - k.y) ** 2)) / Math.max(1e-3, len2(x, z));
  t.x = k.x + x * s;
  t.z = k.z + z * s;
}

export class SoldierAnimator {
  constructor() {
    this.pose = new Pose();
    this.mp = new ModelPose();
    this.poseB = new Pose();
    this.feet = [new Foot(-1), new Foot(1)];
    this.frameN = 0;
    this.rootY = 0; // where his model stands in the world (soldierModel.js)
    this.phase = 0;
    this.crawlPhase = 0;
    this.prevYaw = null;
    this.time = Math.random() * 10;
    this.lastIdleStep = 0;
    this.habit = Math.random(); // his own way of standing and carrying (0..1)
    this.lookDown = 0; // looking at what his hands do (0..1, set by the arms)
    this.sway = 0; // the shoulders' turn against the hips with the stride (rad)
    this.groundOffset = null; // (x, z) root frame -> ground height relative to the root
    this.hipsIn = new THREE.Vector3(); // (how far his hips are brought in under him as he aims)
    this._hipNow = new THREE.Vector3();
    this.standIn = 0;
    this.sm = { vx: 0, vz: 0, speed: 0, aim: 0, sprint: 0, kneel: 0, hipYaw: 0, crawl: 0, seated: 0, moving: 0, pitch: 0, yaw: 0, lean: 0, stance: 0 };
    // Targets the arms code may use.
    this.ankleT = [new THREE.Vector3(), new THREE.Vector3()];
    this.footQ = [new THREE.Quaternion(), new THREE.Quaternion()];
    this.kneePole = [new THREE.Vector3(), new THREE.Vector3()];
    this.kneeWas = [new THREE.Vector3(), new THREE.Vector3()]; // where the knees point on his feet, as he gets down
    this.kneeAt = [0, 1].map(() => ({ to: new THREE.Vector3(), rate: 0, left: 0, way: 0, low: false }));
    this.info = { prone: 0, seated: 0, kneel: 0, crouch: 0, run: 0 };
    this.smV = {}; // how fast the eased values of sm are moving
    this.quick = 1; // how many times quicker than on his own he is told to get down or up
    this.downWas = 0; // and how far down he was a frame ago (0 crouched, 1 lying)
    this.kneeDown = 0; // the turn that has the knee he kneels on at the ground of a slope (rad)
    this.kneeTurn = [0, 0]; // each knee's swing out to keep off the ground (rad)
    this.under = UNDER.map(() => 0); // the ground under him as he lies (UNDER, eased, m)
    this.underTo = UNDER.map(() => 0); // (what it is easing to)
    this.hipsOver = [0, 0, 0, 0];
    this.hipsTurn = 0;
    this.underN = 0;
    this.steps = false; // (a floor, stairs or rubble is under him: set by the game)
    this.moves = 0; // (one more each time his root is elsewhere than a frame ago: set by the model)
    this.known = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(() => ({ x: 0, z: 0, y: 0, n: 0, moves: -1 })); // the ground at his feet and knee, as last looked up (_groundAt)
    this.far = false; // (drawn at the lowest detail: set by the model)
    // How the ground lies under a lying man's chest and arms: how high at his
    // root (h) and how steep to the right (x) and to the back (z), as far as he
    // follows it (on: he does), the same as a turn (q), and his chest's own turn with it undone (chest).
    this.slope = { on: false, h: 0, x: 0, z: 0, q: new THREE.Quaternion(), chest: new THREE.Quaternion() };
    this.act = [0, 0, 0, 0, 0, 0, 0]; // what his body does in a throw or blow (BODY_THROW...)
    this.kneeLift = 0; // kneeling to shoot: how far his left heel is up, his elbow on that knee (m)
    this.fighting = false; // a close-combat weapon in his hand (set by the arms)
    this._ownOf = -1;
    this._own = [0, 0, 0, 0, 0, 0];
  }

  // Small ways in which each man differs from the next (each -1..1, always the
  // same for the same man): how wide he stands, how far his toes turn out, how
  // he holds his head, how fast he breathes, how often he shifts his weight.
  own() {
    if (this._ownOf !== this.habit) {
      this._ownOf = this.habit;
      for (let i = 0; i < this._own.length; i++) {
        const x = Math.sin((this.habit + 0.37) * (51.3 + 17.9 * i)) * 1571.3;
        this._own[i] = 2 * (x - Math.floor(x)) - 1;
      }
    }
    return this._own;
  }

  reset() {
    for (const f of this.feet) {
      f.planted = true;
      f.x = f.side * 0.105;
      f.z = 0;
      f.h = 0;
      f.pitch = 0;
    }
    this.prevYaw = null;
  }

  // Body pose (everything except the arms and head look).
  body(dt, s) {
    dt = Math.min(Math.max(dt, 0), 0.1);
    this.time += dt;
    this.dtNow = dt;
    this.frameN++;
    this.sit = s.sit || null;
    this.rider = null;
    const sm = this.sm;
    // (No man runs at more than TOP m/s: a speed above it is a mistake of
    // whoever worked it out, a jump taken for a move, and would fling his feet.)
    const TOP = 10;
    const sp = len2(s.localVelX || 0, s.localVelZ || 0);
    const cap = sp > TOP ? TOP / sp : 1;
    sm.vx = damp(sm.vx, (s.localVelX || 0) * cap, 12, dt);
    sm.vz = damp(sm.vz, (s.localVelZ || 0) * cap, 12, dt);
    sm.speed = len2(sm.vx, sm.vz);
    // (His real speed, for the feet on the ground: they stay where they are.)
    this.vx = (s.localVelX || 0) * cap;
    this.vz = (s.localVelZ || 0) * cap;
    const V = this.smV;
    sm.stand ??= 0;
    sm.air ??= 0;
    sm.relax ??= 0;
    sm.fight ??= 0;
    sm.go ??= 0;
    sm.dash ??= 0;
    sm.moving = damp(sm.moving, sm.speed > 0.15 ? 1 : 0, 6, dt);
    ease(sm, V, 'aim', s.aiming ? 1 : 0, 9, dt);
    // (Throwing on his feet he stands as he does to shoot: left foot ahead.)
    ease(sm, V, 'stand', s.aiming || s.action === 'throw' ? 1 : this.fighting ? 0.75 : 0, 9, dt);
    // (With a knife or spade in his hand he stands ready to use it: knees bent,
    // weight forward, the other arm up as a guard.)
    ease(sm, V, 'fight', this.fighting && !s.seated ? 1 : 0, 6, dt);
    ease(sm, V, 'sprint', s.sprinting && sm.speed > 2.5 ? 1 : 0, 6, dt);
    // (In the game vehicles/mount.js brings him from the one to the other, root and all.)
    if (this.mount) sm.seated = s.seated ? 1 : 0;
    else sm.seated = s.seated ? Math.min(1, sm.seated + dt * 4) : Math.max(0, sm.seated - dt * 4);
    sm.pitch = clamp(s.aimPitch || 0, -1.4, 1.4);
    sm.yaw = clamp(s.aimYawOffset || 0, -1.2, 1.2);
    sm.lean = damp(sm.lean, clamp(s.lean || 0, -1, 1), 20, dt);
    sm.recoil = damp(sm.recoil || 0, clamp(s.recoil || 0, 0, 1), 40, dt);
    const stance = clamp(s.stanceBlend ?? s.stance ?? 0, 0, 2);
    sm.stance = stance;
    ease(sm, V, 'kneel', stance > 0.5 && sm.speed < 0.35 ? 1 : 0, 6, dt);
    ease(sm, V, 'crawl', stance > 1.5 && sm.speed > 0.1 ? 1 : 0, 5, dt);
    ease(sm, V, 'air', s.onGround === false && !s.seated ? 1 : 0, 10, dt);
    // Standing easy (still, upright, not aiming, on his feet): his weight on one
    // leg, the hip on that side up, the other knee loose and its foot a little
    // forward and out, toes turned out; every 8 to 14 s onto the other leg.
    const own = this.own();
    const easy = sm.speed < 0.15 && !this.fighting && !s.aiming && !s.action && !(s.recoil > 0) && stance < 0.3 && !s.seated && s.onGround !== false;
    ease(sm, V, 'relax', easy ? 1 : 0, easy ? 1.2 : 6, dt);
    sm.weight ??= 1;
    ease(sm, V, 'weight', Math.floor(this.time / (11 + 3 * own[4])) % 2 ? 1 : -1, 1.6, dt);
    this._actBody(s, dt);

    // Root yaw change: planted feet stay put in the world.
    const yaw = s.yaw || 0;
    const dyaw = this.prevYaw === null ? 0 : wrap(yaw - this.prevYaw);
    this.prevYaw = yaw;
    if (dyaw) {
      const c = Math.cos(-dyaw),
        sn = Math.sin(-dyaw);
      for (const f of this.feet) {
        const { x, z, sx, sz } = f;
        f.x = x * c + z * sn;
        f.z = -x * sn + z * c;
        f.sx = sx * c + sz * sn;
        f.sz = -sx * sn + sz * c;
        if (f.ax !== null) {
          const { ax, az, avx, avz } = f;
          f.ax = ax * c + az * sn;
          f.az = -ax * sn + az * c;
          f.avx = avx * c + avz * sn;
          f.avz = -avx * sn + avz * c;
        }
      }
    }

    const info = this.info;
    info.prone = smooth(1, 2, stance);
    info.crouch = Math.min(1, stance);
    info.seated = sm.seated;
    const pose = this.pose;
    // (Getting down or up, the knees keep off the ground by _kneesUp, which
    // works out their swing; once he is there, they come back from it.)
    this.between = stance > 1 && stance < 2 && sm.seated <= 0;
    // (Up on his feet: from where they still are.)
    if (!this.between && this.betweenN > 0 && stance <= 1) for (let i = 0; i < 2; i++) this.kneeTurn[i] = this.kneeAt[i].left;
    this.betweenN = this.between ? (this.betweenN || 0) + 1 : 0;
    if (stance <= 1) this.lay = false;
    if (!this.between) for (let i = 0; i < 2; i++) this.kneeTurn[i] = Math.abs(this.kneeTurn[i]) < 1e-3 ? 0 : this.kneeTurn[i] * Math.exp(-9 * dt);
    let half = false; // (between two stances)
    if (sm.seated >= 1) {
      this._seated(pose);
    } else if (stance >= 2 && sm.seated <= 0) {
      info.kneel = 1; // (as he was on his way down, for the turn of his chest)
      this._groundUnder(dt);
      this._prone(pose, dt);
    } else {
      const c = Math.min(1, stance);
      this._gait(dt, c);
      this._upright(pose, c);
      if (stance > 1) {
        info.kneel = lerp(info.kneel, 1, info.prone); // (or his chest turned at once as he began to get up)
        for (let i = 0; i < 2; i++) this.kneeWas[i].copy(this.kneePole[i]);
        this._groundUnder(dt);
        this._prone(this.poseB, dt);
        pose.blend(pose, this.poseB, smooth(1, 2, stance));
        half = true;
      }
      if (sm.seated > 0) {
        this._seated(this.poseB);
        pose.blend(pose, this.poseB, smooth(0, 1, sm.seated));
      }
    }
    if (stance <= 1 || sm.seated > 0) this.slope.on = false;
    if (stance > 1 || sm.seated > 0) this.mp.fk(pose); // (on his feet _legs has just done it)
    this._aimTorso(pose);
    if (this.slope.on) this._lieOn(pose, !half);
    if (half) this._kneesUp(pose, stance - 1);
    return pose;
  }

  // The ground at a place by his feet or knee (i: which). While he stays where
  // he is it is looked up anew only now and then: that is dear, on a map.
  _groundAt(i, x, z) {
    const K = this.known[i],
      dx = x - K.x,
      dz = z - K.z,
      near = this.far ? 5e-3 : 1e-4;
    if (K.moves === this.moves && K.n > 0 && dx < near && dx > -near && dz < near && dz > -near) {
      K.n--;
      return K.y;
    }
    K.n = i < 8 ? 10 : 30; // (8, 9: only while he stands and aims)
    K.moves = this.moves;
    K.x = x;
    K.z = z;
    return (K.y = this.groundOffset(x, z));
  }
  // What the ground (or the floor or the stairs) does under him as he lies.
  _groundUnder(dt) {
    const S = this.slope,
      U = this.under,
      g = this.groundOffset;
    if (!g) {
      S.on = false;
      return;
    }
    const k = this.lay ? 1 - Math.exp(-LEAN_RATE * dt) : 1;
    // (Looked up anew every third frame, for men far off every eighth.)
    const T = this.underTo;
    if (!this.lay || --this.underN <= 0) {
      this.underN = this.far ? 8 : 3;
      for (let i = 0; i < T.length; i++) T[i] = clamp(g(UNDER[i][0], UNDER[i][1]), -0.8, 0.8);
      // (Over the edge of a step or a landing his hips rest on the highest of
      // what is under them, not on what is under the middle of them. Ground
      // that only slopes gives nothing here.)
      if (!this.far) {
        const hx = clamp((T[6] - T[5]) / 0.44, -STEEP, STEEP),
          hz = clamp((0.5 * (T[5] + T[6]) - T[0]) / 1.15, -STEEP, STEEP);
        // (Two of the four places each time, the other two the next.)
        const V = this.hipsOver;
        this.hipsTurn = this.lay ? (this.hipsTurn ? 0 : 1) : 2;
        for (let i = 0; i < 4; i++) {
          if (this.hipsTurn !== 2 && (i & 1) !== this.hipsTurn) continue;
          const [x, z] = HIPS_ON[i];
          V[i] = g(x, z) - T[4] - hx * x - hz * (z - UNDER[4][1]);
        }
        T[4] += clamp(Math.max(V[0], V[1], V[2], V[3]), 0, 0.25);
      }
    }
    let any = 0;
    for (let i = 0; i < U.length; i++) {
      U[i] += (T[i] - U[i]) * k;
      any = Math.max(any, Math.abs(U[i]));
    }
    this.lay = true;
    S.on = any > 1e-3;
    if (!S.on) return;
    const w = this.info.prone;
    S.x = w * clamp((U[3] - U[2]) / 0.48, -STEEP, STEEP);
    S.z = w * clamp((U[4] - U[1]) / 0.81, -STEEP, STEEP);
    S.h = w * 0.5 * (U[0] + 0.5 * (U[2] + U[3])) + 0.225 * S.z;
    tilted(S.q, S.x, S.z);
  }
  // The height of that ground under a place by his chest or arms.
  lieAt(x, z) {
    const S = this.slope;
    return S.on ? S.h + S.x * x + S.z * z : 0;
  }

  // Lying on ground that is not level: his hips and legs lie down along it, and
  // his chest too while he is not aiming. Aiming, his chest stays just where it
  // was, and so do his eye, his arms and his gun; his back bends to it.
  // (all: his legs as well; on his way down or up _kneesUp does them, from
  // where this puts his ankles.)
  _lieOn(pose, all) {
    const mp = this.mp,
      S = this.slope,
      U = this.under,
      w = this.info.prone;
    const free = 1 - this.sm.aim * smooth(0.6, 1, w);
    if (!all)
      for (let i = 0; i < 2; i++) {
        this.ankleT[i].copy(mp.p[i ? B.footR : B.footL]);
        this.footQ[i].copy(mp.q[i ? B.footR : B.footL]);
      }
    // His chest, with all that hangs from it.
    const c = _ps.copy(mp.p[B.chest]);
    const cq = _qs.copy(mp.q[B.chest]);
    if (free > 0) {
      _qh.identity().slerp(S.q, free);
      c.y += this.lieAt(c.x, c.z) * free;
      cq.premultiply(_qh);
      S.chest.copy(_qh).invert();
    } else S.chest.identity();
    // His hips, between how the ground lies under his chest and under his legs.
    const feet = 0.5 * (U[5] + U[6]);
    const hx = w * clamp((U[6] - U[5]) / 0.44, -STEEP, STEEP),
      hz = w * clamp((feet - U[0]) / 1.15, -STEEP, STEEP);
    const hipW = 0.5 * (S.x * free + hx);
    tilted(_qh, hipW, hz);
    const hq = _q3.copy(pose.q[B.hips]).premultiply(_qh);
    const h = _ph.copy(pose.hips);
    // (As thick as he is there: on a steep stair that reaches further straight down.)
    h.y += w * (U[4] + HIP_THICK * (Math.sqrt(1 + hx * hx + hz * hz) - 1));
    // (They stay as far from his chest as his back is long.)
    const to = _v.copy(OFFSET[B.spine]).applyQuaternion(hq).add(h).sub(c).negate();
    const flat = len2(to.x, to.z),
      L = OFFSET[B.chest].length();
    if (Math.abs(to.y) > 0.92 * L) {
      const e = to.y - Math.sign(to.y) * 0.92 * L;
      h.y += e;
      to.y -= e;
    }
    if (flat > 0.05) {
      const s = (1 - Math.sqrt(L * L - to.y * to.y) / flat) * smooth(0.5, 0.9, w);
      h.x += to.x * s;
      h.z += to.z * s;
      to.x -= to.x * s;
      to.z -= to.z * s;
    }
    h.addScaledVector(to, 1 - L / to.length()); // (and on his way down whichever way is nearest)
    const was = _v2.copy(OFFSET[B.chest]).applyQuaternion(mp.q[B.spine]);
    const sq = _qf.setFromUnitVectors(was.normalize(), to.normalize()).multiply(mp.q[B.spine]);
    pose.hips.copy(h);
    pose.q[B.hips].copy(hq);
    pose.q[B.spine].copy(hq).invert().multiply(sq);
    pose.q[B.chest].copy(sq).invert().multiply(cq);
    mp.fk(pose, 0, all ? B.handR : BODY_BONES - 1);
    // His legs along the ground, turned with it.
    for (let i = 0; i < 2; i++) {
      const t = this.ankleT[i];
      tilted(_qh, 0.5 * (hipW + hx), w * clamp((U[5 + i] - U[4]) / 0.79, -STEEP, STEEP));
      this.footQ[i].premultiply(_qh);
      this.kneePole[i].applyQuaternion(_qh);
      t.y += w * (U[4] + ((U[5 + i] - U[4]) * (t.z - UNDER[4][1])) / 0.79);
    }
    if (all) this._legs(pose, mp, false, 2);
  }

  // What his whole body does in a throw or a blow; it comes back to rest
  // gently once the action is over (or broken off).
  _actBody(s, dt) {
    const t = clamp(s.actionT || 0, 0, 1),
      A = this.act;
    if (s.action === 'throw') track(t, BODY_THROW, A);
    else if (s.action === 'melee') {
      const h = clamp(s.meleeHit ?? 0.4, 0.1, 0.9);
      track(t < h ? (0.5 * t) / h : 0.5 + (0.5 * (t - h)) / (1 - h), s.meleeStyle === 'swing' ? BODY_SWING : BODY_STAB, A);
    } else {
      const k = Math.exp(-7 * dt);
      for (let i = 0; i < A.length; i++) A[i] = Math.abs(A[i]) < 1e-4 ? 0 : A[i] * k;
      A[5] = 0.045 * Math.sin(Math.PI * clamp(A[4] / 0.2, 0, 1)); // (the foot lifted back)
    }
  }

  // -------------------------------------------------------------------------
  _gaitParams(c) {
    const sm = this.sm;
    const v = sm.speed;
    const run = smooth(1.9, 3.3, v) * (1 - c);
    const sprint = sm.sprint * (1 - c);
    // Steps per second: walking ~2.0 at 1.5 m/s, running ~2.8 at 3.7, sprinting ~3.4 at 6.1.
    const cadUp = v < 2.5 ? 1.25 + 0.5 * v : 2.5 + 0.25 * (v - 2.5);
    const cad = lerp(cadUp, 1.5 + 0.7 * v, c);
    const T = 2 / Math.max(0.8, cad);
    // (Walking backward the ball of the foot comes down first and the heel leaves last.)
    // (Going sideways he is not at one moment walking forward and at the next backward.)
    const ahead = (-sm.vx * Math.sin(sm.hipYaw) - sm.vz * Math.cos(sm.hipYaw)) / Math.max(v, 0.15);
    const back = (this.goesBack = v > 0.15 && ahead < (this.goesBack ? 0.3 : -0.3));
    return {
      v,
      back,
      run,
      sprint,
      T,
      duty: lerp(lerp(0.6, 0.34, run) - 0.05 * sprint, lerp(0.64, 0.55, smooth(1, 2.2, v)), c),
      land: lerp(lerp(0.37, 0.3, run) - 0.03 * sprint, 0.42, c), // where the foot lands, as a fraction of the stance travel
      lift: lerp(lerp(0.09, 0.26, run) + 0.12 * sprint, 0.11, c),
      heelOff: back ? -0.3 : lerp(lerp(0.95, 1.1, run) + 0.1 * sprint, 0.55, c),
      heelStart: lerp(0.45, 0.3, run),
      landPitch: back ? 0.4 : lerp(lerp(-0.25, -0.05, run), -0.12, c),
    };
  }

  _rest(i, c, out) {
    const sm = this.sm;
    const side = this.feet[i].side;
    const blade = (sm.stand || 0) * (1 - sm.moving) * (1 - c);
    // (Standing easy: the leg he stands on under him, the other forward and out.)
    const r = sm.relax || 0;
    const free = side * (sm.weight ?? 1) < 0 ? r * Math.min(1, Math.abs(sm.weight ?? 1)) : 0;
    // (Aiming on his feet: a stride's width between the feet, the left one ahead.)
    // (And no two men stand quite alike: wider or closer, one foot more or less ahead.)
    const own = this._own; // (fresh this frame: update)
    const x = side * (0.105 + 0.03 * c + (0.068 + 0.02 * own[0]) * free - 0.02 * (r - free) + 0.055 * blade - CLOSER * this.standIn + 0.014 * own[0] * r);
    const z = (side < 0 ? -0.02 : 0.03) * (1 - blade) + (side < 0 ? -0.09 : 0.07) * blade - (0.108 + 0.035 * own[1]) * free;
    const cy = Math.cos(sm.hipYaw),
      sy = Math.sin(sm.hipYaw);
    out.x = x * cy + z * sy;
    out.z = -x * sy + z * cy;
    return out;
  }

  _gait(dt, c) {
    const sm = this.sm;
    const g = (this.g = this._gaitParams(c));
    const v = g.v;
    // Lower body faces along the movement (strafing / backpedalling); bladed when aiming still.
    let hy;
    if (v > 0.15) {
      let d = yawOf(sm.vx, sm.vz);
      if (Math.abs(d) > Math.PI / 2 + 0.25) d = wrap(d - Math.PI);
      hy = clamp(d, -0.8, 0.8) * smooth(0.15, 0.8, v);
    } else hy = -0.7 * (sm.stand || 0) * (1 - c * 0.3);
    ease(sm, this.smV, 'hipYaw', hy, 7, dt);

    const moving = v > 0.12;
    if (moving && !this._wasMoving) {
      // Start with the foot that is further behind.
      const f0 = this.feet[0],
        f1 = this.feet[1];
      const back0 = f0.x * sm.vx + f0.z * sm.vz,
        back1 = f1.x * sm.vx + f1.z * sm.vz;
      this.phase = back0 < back1 ? g.duty - 0.02 : (g.duty + 0.5 - 0.02) % 1;
      this.feet[back0 < back1 ? 0 : 1].first = true; // (his first step: straight up, no roll onto the toes)
      for (const f of this.feet) f.prevPsi = (this.phase + (f.side > 0 ? 0.5 : 0)) % 1;
    }
    this._wasMoving = moving;
    if (moving) this.phase = (this.phase + dt / g.T) % 1;
    const rest = this._restA || (this._restA = { x: 0, z: 0 });
    const restO = this._restB || (this._restB = { x: 0, z: 0 });
    const stanceT = g.duty * g.T;
    let swinging = 0;
    for (const f of this.feet) if (!f.planted) swinging++;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      this._rest(i, c, rest);
      const psi = (this.phase + (i ? 0.5 : 0)) % 1;
      if (f.planted) {
        f.x -= this.vx * dt;
        f.z -= this.vz * dt;
        let lift = false;
        const pitch0 = f.pitch;
        if (moving) {
          // It lifts once its share of the stride on the ground is over. (By
          // where the stride is, not by the moment it passes that point: a
          // man breaking into a run has less of each stride on the ground,
          // and a foot already past the new point missed its moment, stayed
          // down a whole stride and was dragged metres behind him.) A foot
          // that came down early waits for its next turn.
          if (psi < g.duty) f.stood = true;
          else if (f.stood) lift = true;
          // (And one left far behind however it happened is picked up at once.)
          if (!lift && len2(f.x - rest.x, f.z - rest.z) > FAR_BEHIND) lift = true;
          // (And at a run it leaves the ground once his leg is at full stretch
          // behind him, up on the toes: held down longer it hung in the air
          // behind a leg like a stick.)
          if (f.stretched) lift = true;
          // (Slowing down he does not lift it while the other is still in the
          // air: he stood there with neither on the ground.)
          if (lift && swinging > 0 && v < 2.8 && this.vx * sm.vx + this.vz * sm.vz >= 0 && len2(this.vx, this.vz) < 0.9 * v && len2(f.x - rest.x, f.z - rest.z) < 0.55) lift = false;
          // (Down early, he does not roll over it before its own turn.)
          const roll = f.first || !f.stood ? 0 : g.heelOff * Math.pow(smooth(g.duty * g.heelStart, g.duty, Math.min(psi, g.duty)), 1.5);
          if (f.stood) f.flat += dt / g.T;
          f.pitch = g.back ? roll : Math.max(roll, f.pitch * (psi > g.duty * 0.5 ? 1 : 0));
          // (Down on its toes, walking backward, the heel comes down once its
          // turn has come: early, it went flat, up on its toes again and down.)
          if (f.landed > 0 && f.flat < 0.1) f.pitch = f.landed * (1 - smooth(0, 0.1, f.flat));
          else if (psi < 0.1) f.pitch = lerp(f.landPitch, 0, smooth(0, 0.1, psi));
          const rate = lerp(HEEL_WALK, HEEL_RUN, g.run) * dt;
          f.pitch = clamp(f.pitch, pitch0 - rate, pitch0 + rate);
        } else {
          f.pitch = damp(f.pitch, 0, 12, dt);
          f.flat = 1;
          const off = len2(f.x - rest.x, f.z - rest.z);
          const other = this.feet[1 - i];
          this._rest(1 - i, c, restO);
          const otherOff = len2(other.x - restO.x, other.z - restO.z);
          if (off > 0.07 && swinging === 0 && other.planted && this.act[6] < 0.05 && this.time - this.lastIdleStep > 0.18 && off >= otherOff - 0.01) {
            lift = true;
            this.lastIdleStep = this.time;
          }
        }
        if (lift) {
          f.planted = false;
          f.u = 0;
          f.sx = f.x;
          f.sz = f.z;
          f.sh = f.h;
          f.sp = f.pitch;
          // (Down again as the stride comes round: sooner for one lifted late.)
          f.swingT = moving ? Math.max(lerp(0.12, 0.26, g.run), (1 - g.run) * Math.min(0.3, len2(f.x - rest.x, f.z - rest.z) / SWING_PACE), (1 - (f.stretched ? Math.max(psi, 0.5 * g.duty) : Math.max(psi, g.duty))) * g.T) : 0.48;
          f.stretched = false;
          f.t = 0;
          f.vx = f.ox = f.av > 0 ? -f.avx : this.vx; // (how the ankle moves as it lifts)
          f.vz = f.oz = f.av > 0 ? -f.avz : this.vz;
          f.vy = f.av > 0 && moving ? f.avy : 0;
          f.stood = false;
          f.first = false;
          f.lift = moving ? g.lift * Math.min(1, f.swingT / 0.4) : 0.045;
          f.gentle = !moving;
          f.landPitch = moving ? g.landPitch : -0.05;
          // (Coming down on the ball of the foot, the ankle is ahead of and
          // above where it stands once he is flat on it.)
          const lp = Math.max(0, f.landPitch);
          f.ballF = BALL - BALL * Math.cos(lp) + ANKLE_H * Math.sin(lp);
          f.ballH = BALL * Math.sin(lp) + ANKLE_H * Math.cos(lp) - ANKLE_H;
          swinging++;
          // Heel-off: start the swing from the lifted ankle position.
          if (f.pitch > 0) {
            const fy = sm.hipYaw;
            const fwdX = -Math.sin(fy),
              fwdZ = -Math.cos(fy);
            const dx = BALL - (BALL * Math.cos(f.pitch) - (ANKLE_H * Math.sin(f.pitch)));
            f.sx += fwdX * dx;
            f.sz += fwdZ * dx;
            f.sh = BALL * Math.sin(f.pitch) + ANKLE_H * Math.cos(f.pitch) - ANKLE_H;
          }
          if (f.av > 0) {
            // (From where the ankle is, on the way it was going.)
            f.sx = f.ax + f.avx * dt;
            f.sz = f.az + f.avz * dt;
            f.sh = Math.max(0, f.ay + f.avy * dt - ANKLE_H - (f.gn === this.frameN - 1 ? f.gy : this.groundOffset ? clamp(this.groundOffset(f.sx, f.sz), -0.35, 0.35) : 0));
          }
          // (From this very frame: for one frame at each step the foot was put
          // back where it stood flat, and the knee jumped 20 cm and back.)
          f.x = f.sx;
          f.z = f.sz;
          f.h = f.sh;
          f.tx = null;
        }
      } else {
        // (He stopped with neither foot on the ground: the one further on its way comes down the sooner.)
        if (f.u > 0 && !this.feet[1 - i].planted && f.u >= this.feet[1 - i].u && len2(this.vx, this.vz) < 1) {
          f.u = Math.min(1, f.u + dt / f.swingT);
          f.lift *= Math.exp(-12 * dt);
          f.sh *= Math.exp(-12 * dt);
        }
        const past = Math.max(0, f.u * f.swingT + dt - f.swingT); // (how long ago in this frame it came down)
        f.u = Math.min(1, f.u + dt / f.swingT);
        const tx = rest.x + (moving ? sm.vx * stanceT * g.land : 0);
        const tz = rest.z + (moving ? sm.vz * stanceT * g.land : 0);
        const e = smooth(0, 1, f.u);
        // (Where it will come down moves with his speed, but not in a jump when he stops.)
        const near = f.tx == null ? 1 : 1 - Math.exp(-14 * dt);
        f.tx = lerp(f.tx ?? 0, tx, near);
        f.tz = lerp(f.tz ?? 0, tz, near);
        // It leaves the ground still going back at the speed the ground went by
        // under him, and is already coming back at that speed as it lands: no
        // jerk at either end.
        f.t += dt;
        const off = coast(f.t),
          on = coast((1 - f.u) * f.swingT);
        const ball = (f.ballF || 0) * e;
        f.ox = lerp(f.ox, this.vx, near);
        f.oz = lerp(f.oz, this.vz, near);
        f.x = lerp(f.sx, f.tx, e) - f.vx * off + f.ox * on - Math.sin(sm.hipYaw) * ball;
        f.z = lerp(f.sz, f.tz, e) - f.vz * off + f.oz * on - Math.cos(sm.hipYaw) * ball;
        // Lift: the foot rises early (heel kicks up when running) and comes down softly.
        // (A man shifting his feet while he stands lifts the foot gently: the
        // early rise snapped his knee forward in a single frame.)
        f.h = lerp(f.sh, f.ballH || 0, e) + f.vy * off + f.lift * (f.gentle ? Math.sin(Math.PI * f.u) ** 2 : Math.sin(Math.PI * (1 - Math.pow(1 - f.u, lerp(1.15, 1.6, g.run)))) ** 1.5);
        f.pitch = lerp(f.sp, f.landPitch, smooth(0.15, 0.95, f.u)) + (moving ? 0.25 * g.run * Math.sin(Math.PI * f.u) : 0);
        if (f.u >= 1) {
          f.planted = true;
          f.stretched = false;
          f.x += Math.sin(sm.hipYaw) * ball - this.vx * past;
          f.z += Math.cos(sm.hipYaw) * ball - this.vz * past;
          f.h = 0;
          f.landed = f.pitch;
          f.flat = psi < g.duty ? past / g.T : 0;
          // (Standing still, any foot may shift next.)
          f.stood = !moving;
        }
      }
      f.prevPsi = psi;
    }
  }

  // Standing / crouching (c = 0..1), including kneeling when crouched still.
  _upright(pose, c) {
    const sm = this.sm,
      g = this.g;
    const mp = this.mp;
    pose.reset();
    // (His feet are at a run in a step; his body leans into it, and comes up
    // out of it, over a few tenths of a second.)
    ease(sm, this.smV, 'go', g.run, 5.5, this.dtNow);
    ease(sm, this.smV, 'dash', g.sprint, 5, this.dtNow);
    const run = sm.go,
      sprint = sm.dash,
      v = g.v;
    const walk = smooth(0.1, 1.2, v) * (1 - run);
    const ph = this.phase * TAU;
    const mid = (this.phase - g.duty * 0.5) * TAU;
    const mov = sm.moving;
    const aimK = sm.aim;
    // The shoulders turn against the hips with each stride (_aimTorso).
    this.sway = (0.07 * walk + 0.15 * run + 0.04 * sprint) * Math.cos(ph) * mov * (1 - 0.8 * aimK);
    // Pelvis motion.
    const bob = (walk * 0.016 * Math.cos(2 * mid) - run * 0.03 * Math.cos(2 * mid) + run * 0.012) * mov;
    const swayX = -0.022 * walk * Math.cos(mid) * mov * (1 - c * 0.5);
    const yawOsc = (-0.1 * walk - 0.16 * run) * Math.cos(ph) * mov;
    const roll = -0.05 * walk * Math.cos(mid) * mov;
    let lean = 0.04 + 0.06 * walk + 0.25 * run * (1 - 0.5 * aimK) + 0.16 * sprint + c * (0.32 + 0.1 * mov);
    lean -= 0.03 * aimK;
    const relax = sm.relax || 0,
      wt = (sm.weight ?? 1) * relax;
    const own = this._own,
      act = this.act,
      up = (1 - mov) * (1 - c); // (on his feet and still: he may step into it)
    lean += 0.16 * (sm.fight || 0) * (1 - 0.6 * run) + act[3] * (1 - 0.6 * c) + 0.025 * own[2] * (sm.relax || 0);
    let h = lerp(0.95, 0.68, c) - 0.02 * walk - 0.03 * run - 0.02 * sprint + bob - 0.021 * relax;
    h -= 0.06 * (sm.fight || 0) * (1 - c) + act[1] * (1 - 0.7 * c);
    const breath = Math.sin(this.time * (1.6 + 0.25 * own[3])) * 0.008;
    // Lean (peeking): hips shift the other way.
    const leanS = -sm.lean * 0.05;
    const cy = Math.cos(sm.yaw),
      sy = Math.sin(sm.yaw);
    // (Standing easy: the hips over the leg he stands on, and tilted up on that side.)
    const hy = sm.hipYaw;
    pose.hips.set(swayX + leanS * cy + 0.032 * wt * Math.cos(hy), h, 0.03 * c - leanS * sy - 0.032 * wt * Math.sin(hy));
    // (Aiming on his feet his hips are forward over bent knees: _aimTorso has how
    // far that puts them, his eye where it was.)
    // (Into it and out of it in its own time: all at once as he lowers his gun,
    // it made the gun faster still.)
    const now = aimK * up;
    this.standIn = this.dtNow > 0 ? Math.min(Math.max(now, this.standIn - STAND_OUT * this.dtNow), this.standIn + STAND_IN * this.dtNow) : now;
    if (this.standIn > 0) pose.hips.addScaledVector(this.hipsIn, 1);
    pose.hips.x -= act[0] * up * sy;
    pose.hips.z -= act[0] * up * cy;
    const hq = pose.q[B.hips];
    hq.setFromAxisAngle(AY, sm.hipYaw + yawOsc + 0.08 * wt + act[2] * (1 - 0.6 * c));
    hq.multiply(qAxis(_q, AX, -0.25 * lean)).multiply(qAxis(_q2, AZ, roll + 0.095 * wt));
    // (And the shoulders the other way, so he stands straight over it.)
    qAxis(pose.q[B.spine], AX, -0.3 * lean).premultiply(qAxis(_q, AY, -0.7 * yawOsc)).multiply(qAxis(_q2, AZ, -0.06 * wt));
    qAxis(pose.q[B.chest], AX, -0.45 * lean + breath).premultiply(qAxis(_q, AY, -0.9 * yawOsc - 0.06 * wt)).multiply(qAxis(_q2, AZ, -0.05 * wt));

    // Feet targets.
    const k = sm.kneel * smooth(0.5, 1, c);
    this.info.kneel = k;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      this._footTarget(i);
      const fy = sm.hipYaw - f.side * 0.08;
      // Knees forward and a bit out.
      this.kneePole[i].set(-Math.sin(fy) + f.side * 0.15, 0.05 + 0.3 * c, -Math.cos(fy));
    }
    if (up > 0.01 && (act[4] > 1e-4 || act[6] > 1e-4)) {
      // Into a throw or a blow: the left foot steps out ahead, the right heel
      // comes up as his weight goes over it.
      const t = this.ankleT[0];
      t.x -= act[4] * up * sy;
      t.z -= act[4] * up * cy;
      t.y += Math.max(0, act[5]) * up;
      const f = this.feet[1],
        was = f.pitch;
      f.pitch = Math.max(was, act[6] * up);
      if (f.planted) this._footTarget(1);
      f.pitch = was;
    }
    if (k > 0.001) {
      // Kneeling on the right knee, left foot forward.
      const sit = aimK * (this.elbowRest || 0);
      const ky = -0.3 - 0.15 * aimK;
      const ck = Math.cos(ky),
        sk = Math.sin(ky);
      const rot = (x, y, z, out) => out.set(x * ck + z * sk, y, -x * sk + z * ck);
      // (Aiming a long gun he sits down onto his heel, upright, the left knee
      // ahead of him under it, so that elbow comes down onto the knee.)
      rot(0.02 - 0.02 * aimK, 0.45 - 0.058 * aimK - (0.072 - 0.012 * sit) * sit, 0.13 + 0.015 * aimK - 0.123 * sit, _v);
      pose.hips.lerp(_v, k);
      _q.setFromAxisAngle(AY, ky).multiply(qAxis(_q2, AX, -0.05));
      hq.slerp(_q, k);
      const g = this.groundOffset;
      const up2 = this.kneeLift * sit; // (his heel a little off the ground, the knee up against that elbow: set by the arms)
      rot(-0.14 - 0.01 * aimK - 0.01 * sit, ANKLE_H + up2, -0.31 - 0.04 * aimK + 0.015 * sit, _v);
      // (On a slope each foot, and the knee he kneels on, is on the ground where
      // it is; his hips, and so his eye, stay as they are.)
      let gt = 0;
      if (g) {
        // (Uphill that foot goes further ahead, or the knee would come up into his elbow.)
        const x = _v.x,
          z = _v.z;
        for (let i = 0; i < 3; i++) {
          gt = clamp(this._groundAt(2, _v.x, _v.z), -0.3, 0.3);
          const s = gt > 0 ? aimK * Math.min(FOOT_ON, Math.sqrt(LEN.shin ** 2 - (0.98 * LEN.shin - gt) ** 2) - 0.2 * LEN.shin) : 0;
          _v.x = x - sk * s;
          _v.z = z - ck * s;
          if (!s) break;
        }
        _v.y += gt;
      }
      this.ankleT[0].lerp(_v, k);
      // (That foot well under him and the knee a little out, or it ends up in the ground.)
      rot(0.13, 0.12 - 0.01 * sit, 0.29 - 0.03 * aimK - 0.13 * sit, _v);
      if (g) _v.y += this.kneeFoot = clamp(this._groundAt(3, _v.x, _v.z), -0.28, 0.2);
      this.ankleT[1].lerp(_v, k);
      if (g) {
        // (That boot flat on the slope.)
        rot(-0.14, 0, -0.5, _v2);
        gt = clamp((this._groundAt(4, _v2.x, _v2.z) - gt) / 0.15, -0.5, 0.5);
      }
      this.footQ[0].slerp(_q.setFromAxisAngle(AY, ky + 0.25).multiply(qAxis(_q2, AX, gt - up2 / BALL)), k);
      this.footQ[1].slerp(_q.setFromAxisAngle(AY, ky - 0.1).multiply(qAxis(_q2, AX, -1.2)), k);
      rot(-0.2 * sit, 0.5, -1, _v);
      this.kneePole[0].lerp(_v, k);
      rot(0.1 + 0.247 * sit, -0.8 + 0.504 * sit, -0.6, _v);
      this.kneePole[1].lerp(_v, k);
      pose.q[B.spine].slerp(_q.setFromAxisAngle(AY, -0.5 * ky).multiply(qAxis(_q2, AX, -0.12 - 0.17 * aimK + 0.52 * sit)), k);
      if (k > 0.97) for (const f of this.feet) this._resetFoot(f, c);
    }
    // Off the ground (jumping, falling): feet tuck up under the body.
    const air = sm.air;
    if (air > 0.001) {
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        this._rest(i, c, this._restA || (this._restA = { x: 0, z: 0 }));
        _v.set(this._restA.x, ANKLE_H + 0.16 + (i ? 0.06 : 0), this._restA.z + (i ? 0.08 : -0.06));
        this.ankleT[i].lerp(_v, air);
        this.footQ[i].slerp(_q.setFromAxisAngle(AY, sm.hipYaw).multiply(qAxis(_q2, AX, -0.35)), air);
        if (air > 0.96) this._resetFoot(f, c);
      }
    }
    this.kneeOn = k > 0.01 && this.groundOffset ? k * (1 - air) : 0;
    if (!this.kneeOn) this.kneeDown = this.smV.kneeDown = 0;
    this._legs(pose, mp, k < 0.01 && air < 0.01);
    this.kneeOn = 0;
  }

  // The knee he kneels on comes down onto the ground where that is lower than
  // under his root, or up onto it where it is higher (his ankle has gone by
  // kneeFoot): round the line from hip to ankle, by the least that does it (t:
  // that ankle, k: how far he kneels).
  _kneeOnGround(hip, t, pole, k) {
    const u = _v3.copy(t).sub(hip);
    const d = u.length();
    u.divideScalar(d);
    const along = (LEN.thigh * LEN.thigh - LEN.shin * LEN.shin + d * d) / (2 * d),
      h = Math.sqrt(Math.max(0, LEN.thigh * LEN.thigh - along * along));
    const p = _v.copy(pole).addScaledVector(u, -pole.dot(u)).normalize();
    const c = _v2.crossVectors(u, p);
    const was = this.kneeDown;
    let turn = was;
    // The ground's slope, by the three places his feet are held against.
    const [, , a, b, e] = this.known;
    const bx = b.x - a.x,
      bz = b.z - a.z,
      ex = e.x - a.x,
      ez = e.z - a.z,
      by = b.y - a.y,
      ey = e.y - a.y,
      det = bx * ez - bz * ex || 1;
    const gx = clamp((by * ez - bz * ey) / det, -1, 1),
      gz = clamp((bx * ey - by * ex) / det, -1, 1);
    const px = p.y - gx * p.x - gz * p.z,
      cx = c.y - gx * c.x - gz * c.z,
      R = len2(px, cx);
    if (h > 0.02 && R > 0.05) {
      const x0 = hip.x + u.x * along,
        z0 = hip.z + u.z * along,
        y0 = hip.y + u.y * along;
      const kx = h * (p.x * Math.cos(turn) + c.x * Math.sin(turn)),
        kz = h * (p.z * Math.cos(turn) + c.z * Math.sin(turn));
      const g = clamp(this._groundAt(5, x0 + kx, z0 + kz), -0.3, 0.3);
      // (As far from the ground as on the level, and never in it, half way down
      // as well.)
      const level = y0 + h * p.y - (this.kneeFoot * along) / d,
        down = KNEE_ON + 0.04 * (1 - this.sm.aim) + 2 * (1 - k); // (once he is down on it)
      const over = Math.max(KNEE_ON, level > down && this.kneeFoot ? lerp(level, down, smooth(0, 0.06, Math.abs(this.kneeFoot))) : level);
      const w = Math.acos(clamp((over - y0 + g - gx * kx - gz * kz) / (h * R), -1, 1)),
        phi = Math.atan2(cx, px);
      // (The nearer way round, unless only the other gets there.)
      const x = wrap(phi - w),
        y = wrap(phi + w);
      const dx = Math.abs(x - was) + 9 * Math.max(0, Math.abs(x) - 1.2),
        dy = Math.abs(y - was) + 9 * Math.max(0, Math.abs(y) - 1.2);
      turn = clamp(dx < dy ? x : y, -1.2, 1.2);
    }
    // (Taken up as he gets down onto it, with a bent leg, and never at once.)
    turn *= smooth(0.05, 0.15, h);
    pole.applyAxisAngle(u, ease(this, this.smV, 'kneeDown', turn, 7, this.dtNow || 0) * smooth(0, 0.9, k));
  }

  _resetFoot(f, c) {
    const r = this._rest(f.side < 0 ? 0 : 1, c, { x: 0, z: 0 });
    f.x = r.x;
    f.z = r.z;
    f.planted = true;
    f.stood = true;
    f.flat = 1;
    f.h = 0;
    f.pitch = 0;
  }

  // Leg IK to this.ankleT with reach clamping. A trailing planted foot first
  // rises onto its toes; only then do the hips come down.
  // (part: 1 only how far the hips come down, 2 only the legs.)
  _legs(pose, mp, gait = false, part = 0) {
    mp.fk(pose);
    const mov = gait ? this.sm.moving : 0,
      maxL = LEG * (0.995 - 0.015 * mov),
      soft = LEG * (0.01 + 0.03 * mov);
    if (gait) {
      const fy = this.sm.hipYaw;
      const fx = -Math.sin(fy),
        fz = -Math.cos(fy);
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        if (!f.planted) continue;
        const hip = this.standIn > 0 ? this._hipFor(i) : mp.p[i ? B.thighR : B.thighL];
        const t = this.ankleT[i];
        // (Only a foot behind the hip: the further, the higher up on the toes.)
        const most = 1.3 * smooth(0.05, 0.3, -(t.x - hip.x) * fx - (t.z - hip.z) * fz);
        if (hip.distanceTo(t) <= maxL) continue;
        if (Math.max(0, f.pitch) >= most) {
          if (hip.distanceTo(t) > LEG && (t.x - hip.x) * this.vx + (t.z - hip.z) * this.vz < 0) f.stretched = true; // (and left behind)
          continue;
        }
        // (Just as far as it must, to a hair: raised in steps, the foot ticked up.)
        let lo = Math.max(f.pitch, 0),
          hi = Math.min(most, lo + (this.g?.back ? HEEL_WALK : HEEL_RUN) * (this.dtNow || 0));
        // (The ankle over the ball of that foot, as in _footTarget.)
        const nx = f.x + f.fx * BALL - hip.x,
          ny = f.gy - hip.y,
          nz = f.z + f.fz * BALL - hip.z;
        for (let k = 0; k < 8; k++) {
          const p = 0.5 * (lo + hi),
            c = Math.cos(p),
            sn = Math.sin(p);
          const ux = ANKLE_H * sn - BALL * c,
            x = nx + f.fx * ux,
            y = ny + BALL * sn + ANKLE_H * c,
            z = nz + f.fz * ux;
          if (x * x + y * y + z * z > maxL * maxL) lo = p;
          else hi = p;
        }
        f.pitch = hi;
        this._footTarget(i);
        if (hi > 1.02 || hip.distanceTo(t) > LEG) f.stretched = true;
      }
    }
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const hip = gait && this.standIn > 0 ? this._hipFor(i) : mp.p[i ? B.thighR : B.thighL];
      const t = this.ankleT[i];
      const dxz = len2(t.x - hip.x, t.z - hip.z);
      const dy = hip.y - t.y;
      const need = dy - Math.sqrt(Math.max(0, maxL * maxL - dxz * dxz));
      if (need > drop && part !== 2) drop = need;
    }
    if (gait) {
      // On his feet: the hips give only a little for a leg at full stretch,
      // and ease down and up. (They used to come down at once by all that
      // the furthest foot asked, up to half a metre, and spring back as it
      // lifted: at a run his whole body dropped and popped up every stride.)
      // A leg that still cannot reach is simply straight: the trailing foot
      // leaves the ground as he pushes off, the leading one comes down as he
      // arrives over it.
      // (Standing still on a steep slope they give as much as the lower foot
      // asks: it hung in the air. Not aiming: there his eye stays where it is.)
      const give = drop > HIP_GIVE ? lerp(0.22, HIP_GIVE, Math.max(this.sm.aim, smooth(0.1, 0.8, this.sm.speed))) : HIP_GIVE;
      this.hipDrop = damp(this.hipDrop || 0, Math.min(drop, give), 12, this.dtNow || 1 / 60);
      drop = this.hipDrop;
    } else this.hipDrop = 0;
    if (drop > 0) {
      drop = Math.min(drop, 0.5);
      pose.hips.y -= drop;
      for (let i = 0; i < BODY_BONES; i++) mp.p[i].y -= drop;
    }
    if (part === 1) return;
    for (let i = 0; i < 2; i++) {
      const th = i ? B.thighR : B.thighL;
      if (i && this.kneeOn) this._kneeOnGround(mp.p[th], this.ankleT[1], this.kneePole[1], this.kneeOn);
      if (!this.between && this.kneeTurn[i]) this.kneePole[i].applyAxisAngle(_v3.copy(this.ankleT[i]).sub(mp.p[th]).normalize(), this.kneeTurn[i]);
      const t = this.ankleT[i],
        d = t.distanceTo(mp.p[th]);
      t.sub(mp.p[th]).multiplyScalar(reachSoft(d, LEG * 0.999, soft) / d).add(mp.p[th]);
      solveTwoBone(pose, mp, th, th + 1, t, this.kneePole[i], 0.9999);
      setModelRotation(pose, mp, th + 2, this.footQ[i]);
      this._ankleWas(this.feet[i], gait ? t : null);
    }
    mp.fk(pose, B.thighL, B.footR);
  }

  // The hip a foot's reach goes by. Aiming on his feet that is where it would be
  // from that foot without his knees bent (hipsIn), or he came up again, and his
  // eye with him, by as much as they bend.
  _hipFor(i) {
    const hip = this.mp.p[i ? B.thighR : B.thighL];
    const w = this.feet[i].side * CLOSER * this.standIn,
      yaw = this.sm.hipYaw;
    const out = this._hipNow.copy(hip).sub(this.hipsIn);
    out.x -= w * Math.cos(yaw);
    out.z += w * Math.sin(yaw);
    // (On a slope that foot would be higher or lower there.)
    const f = this.feet[i];
    if (this.groundOffset && f.planted && Math.abs(this.feet[0].gy - this.feet[1].gy) > 0.004) out.y += f.gy - clamp(this._groundAt(8 + i, f.x + w * Math.cos(yaw), f.z - w * Math.sin(yaw)), -0.35, 0.35);
    return out;
  }

  // Where a foot's ankle is and how fast it goes, for when it lifts.
  _ankleWas(f, t) {
    const dt = this.dtNow;
    f.av = 0;
    if (!t) {
      f.ax = null;
      return;
    }
    if (f.ax !== null && dt > 0) {
      f.av = 1;
      f.avx = (t.x - f.ax) / dt;
      f.avy = (t.y - f.ay) / dt;
      f.avz = (t.z - f.az) / dt;
    }
    f.ax = t.x;
    f.ay = t.y;
    f.az = t.z;
  }

  // Ankle target and foot rotation for a gait foot (heel-toe roll about the ball).
  _footTarget(i) {
    const sm = this.sm;
    const f = this.feet[i];
    const t = this.ankleT[i];
    const fy = sm.hipYaw - f.side * (0.08 + (0.16 + 0.07 * this._own[1]) * (sm.relax || 0));
    const fwdX = -Math.sin(fy),
      fwdZ = -Math.cos(fy);
    const most = this.steps ? 0.42 : 0.35; // (he comes up a step a little after his feet)
    let gy = this.groundOffset ? clamp(this._groundAt(i, f.x, f.z), -0.35, most) : 0;
    const here = gy;
    if (this.steps && !f.planted && gy < most) {
      // (On stairs a foot on its way is lifted for the step it comes to, not at its edge.)
      const w = Math.min(AHEAD, (1 - f.u) * f.swingT);
      const e = f.u + w / f.swingT,
        k = e >= 1 ? 1 : smooth(0, 1, e) - smooth(0, 1, f.u);
      const x = f.tx == null ? 0 : (f.tx - f.x) * k,
        z = f.tx == null ? 0 : (f.tz - f.z) * k;
      gy = Math.max(gy, clamp(this._groundAt(6 + i, f.x + x + this.vx * w, f.z + z + this.vz * w), -0.35, most));
    }
    // (Passing over an edge the ground under it is another all at once: the foot
    // goes up or down to it at a leg's pace. g: that ground in the world, gv: how
    // fast it rises under him, go: how far the foot is from it yet, gs: its speed.)
    const dt = this.dtNow || 0,
      gw = gy + this.rootY;
    if (f.gn === this.frameN) gy += f.go; // (asked again in this frame)
    else if (f.gn === this.frameN - 1 && dt > 0) {
      const v = (gw - f.g) / dt,
        more = (v - f.gv) * dt;
      // (A foot he stands on goes up with an edge it slid under as gently.)
      // (Level again after a rise is no edge: taken for one, he lifted that foot
      // higher and higher.)
      // (And a foot as far up behind him as it is let go, on stairs he runs
      // down, comes down with him: that is no edge either.)
      if ((more > 0.04 || more < -0.04) && Math.abs(v * dt) > 0.04 && !(v < 0 && gy >= most)) f.go -= more;
      else f.gv = v;
      if (f.go !== 0) {
        // (Up, quicker: until then it is in the step.)
        const w = f.planted || (f.go < 0 && f.go < here - gy - f.h + 0.04) ? 1.6 * EDGE : EDGE;
        f.gs -= (w * w * f.go + 2 * w * f.gs) * Math.min(dt, 0.02);
        f.go += f.gs * dt;
        if (f.go < 5e-4 && f.go > -5e-4 && f.gs < 0.02 && f.gs > -0.02) f.go = f.gs = 0;
        // (Put somewhere else. A foot goes from the lowest ground he reaches to the
        // highest and no further: with less let through, one two steps behind
        // him on steep stairs was on the next step in a single frame.)
        else if (f.go > 0.8 || f.go < -0.8) f.go = f.gs = 0;
        // (Never in the step: only as far under it as he has that foot up.)
        const least = f.planted ? -0.03 : here - gy - f.h - 0.04;
        if (f.go < least) {
          f.go = least;
          f.gs = 0;
        }
        gy += f.go;
      }
    } else f.go = f.gs = f.gv = 0;
    f.g = gw;
    f.gn = this.frameN;
    f.gy = gy;
    // (Down a flight of stairs at a run the step behind him is already high: he
    // need not kick his heel up over it as he does on the level. His back foot came
    // up beside his hip, the leg straight out behind him.)
    let h = f.h;
    if (this.steps && !f.planted && gy > 0 && h > TREAD) {
      const v = len2(this.vx, this.vz);
      if (v > 0.5) h -= Math.min(gy, h - TREAD) * smooth(0, 0.25, -(f.x * this.vx + f.z * this.vz) / v);
    }
    f.fx = fwdX;
    f.fz = fwdZ;
    if (f.planted && f.pitch > 0) {
      const c = Math.cos(f.pitch),
        sn = Math.sin(f.pitch);
      const ux = ANKLE_H * sn - BALL * c,
        uy = BALL * sn + ANKLE_H * c;
      t.set(f.x + fwdX * (BALL + ux), gy + uy, f.z + fwdZ * (BALL + ux));
    } else t.set(f.x, gy + ANKLE_H + h + HEEL * Math.max(0, -Math.sin(f.pitch)), f.z); // (toes up: on the heel)
    this.footQ[i].setFromAxisAngle(AY, fy).multiply(qAxis(_q, AX, -f.pitch));
    return fwdX;
  }

  // Halfway down to lying (or up again) the mix of the two poses puts his knees
  // and feet into the ground: his feet are brought up to it, and his knees go
  // out to the side before his feet pass back under him, from where they
  // pointed as he knelt to where they lie (k: how far down he is, 0..1). A knee
  // still under the ground swings further out until it is clear (a little
  // behind what it should, so it never flicks from one side to the other).
  _kneesUp(pose, down) {
    const mp = this.mp.fk(pose);
    // (Getting down in a third of a second, as the others online do, his knees
    // are as much quicker to keep off the ground.)
    const dt = this.dtNow || 0;
    const quick = dt > 0 && this.betweenN > 1 ? clamp(Math.abs(down - this.downWas) / dt / 2, 1, 2.5) : 1;
    this.quick += (quick - this.quick) * (quick > this.quick ? 1 : 1 - Math.exp(-6 * dt));
    this.downWas = down;
    const k = 1 - Math.exp(-16 * this.quick * dt);
    for (let i = 0; i < 2; i++) {
      const th = i ? B.thighR : B.thighL;
      const hip = mp.p[th],
        t = this.ankleT[i],
        fq = this.footQ[i];
      if (!this.slope.on) {
        t.copy(mp.p[th + 2]);
        fq.copy(mp.q[th + 2]);
      }
      const g = this.groundOffset,
        gt = g ? clamp(g(t.x, t.z), -0.8, 0.8) : 0,
        up = KNEE_UP + (g ? Math.max(clamp(g(0.6 * hip.x + 0.4 * t.x, 0.6 * hip.z + 0.4 * t.z), -0.8, 0.8), Math.min(gt, 0.1)) : 0); // (under the knee, about)
      t.y = Math.max(t.y, KNEE_UP + gt);
      const pole = this.kneePole[i].normalize();
      const u = _v3.copy(t).sub(hip).normalize();
      pole.lerp(_v2.set(i ? 1 : -1, 0.4, -0.25), 1 - smooth(0.45, 0.95, down));
      pole.lerp(this.kneeWas[i].normalize(), 1 - smooth(0.05, 0.5, down));
      pole.addScaledVector(u, -pole.dot(u));
      if (pole.lengthSq() < 1e-6) pole.set(i ? 1 : -1, 0, 0);
      const turn = liftJoint(hip, t, LEN.thigh, LEN.shin, pole, up, i ? 1 : -1, _v3);
      this.kneeTurn[i] += (turn - this.kneeTurn[i]) * k;
      if (Math.abs(this.kneeTurn[i]) > 1e-3) pole.applyAxisAngle(_v3, this.kneeTurn[i]);
      // (And the knee goes round at a leg's pace, gathering it: with the foot
      // drawn up close under him it flicked over from one side to the other.)
      const at = this.kneeAt[i];
      pole.normalize();
      if (this.betweenN > 1 && this.dtNow > 0) {
        const was = _v2.copy(at.to).addScaledVector(_v3, -at.to.dot(_v3));
        if (was.lengthSq() > 0.05) {
          was.normalize();
          const go = Math.atan2(_v.crossVectors(was, pole).dot(_v3), was.dot(pole));
          const step = clamp(go * k, -at.rate * this.dtNow - 0.02, at.rate * this.dtNow + 0.02);
          pole.applyAxisAngle(_v3, step - go);
          at.rate = Math.min(KNEE_PACE * this.quick, Math.abs(step) / this.dtNow + this.quick ** 2);
        }
        // (On its way round it passes low, out at his side, and went into the
        // ground there: it is lifted a little on the way. Not when it would
        // take much, or it would jump over to the other side.)
        const low = smooth(0.02, 0.2, down) * (1 - smooth(0.4, 0.7, down));
        const over = low > 0 ? liftJoint(hip, t, LEN.thigh, LEN.shin, pole, up + 0.02, i ? 1 : -1, _v3) : 0,
          o = Math.abs(over);
        if (o > 1e-3 && o < 0.5) pole.applyAxisAngle(_v3, (low * over * o * (1 - o / 0.5)) / (o + 0.15));
      } else at.rate = 3;
      at.to.copy(pole);
      _v2.copy(this.kneeWas[i]).addScaledVector(_v3, -this.kneeWas[i].dot(_v3));
      at.left = Math.atan2(_v.crossVectors(_v2, pole).dot(_v3), _v2.dot(pole));
      // (Still under the ground on its way round to the side: it slides along the
      // ground instead, as far from his hip as his thigh is long, and that foot
      // after it.)
      if (this.betweenN <= 1) at.low = false;
      kneeOnGround(hip, t, pole, g, up, at, 15 * this.quick * dt);
      solveTwoBone(pose, mp, th, th + 1, t, pole);
      setModelRotation(pose, mp, th + 2, fq);
      mp.fk(pose, th, th + 2);
    }
  }

  // -------------------------------------------------------------------------
  _prone(pose, dt) {
    const sm = this.sm;
    pose.reset();
    const crawl = sm.crawl;
    this.crawlPhase = (this.crawlPhase + (dt * sm.speed) / 0.9) % 1;
    const cp = this.crawlPhase * TAU;
    const sw = Math.sin(cp);
    const aim = sm.aim;
    const own = this.own();
    // (Crawling, his hips and shoulders work against each other as each elbow
    // and the other knee go forward.)
    pose.hips.set(0.035 * sw * crawl, 0.125, 0.13);
    // (Lying more across the line of a gun held far out, his hips go over to the
    // left, so that his head stays where it is.)
    const lie = (this.lieTurn || 0) * aim;
    pose.hips.x -= 0.23 * lie;
    pose.hips.z -= 0.07 * lie;
    const hq = pose.q[B.hips];
    hq.setFromAxisAngle(AY, 0.12 * sw * crawl).multiply(qAxis(_q, AX, -Math.PI / 2)).multiply(qAxis(_q2, AY, 0.16 * sw * crawl));
    qAxis(pose.q[B.spine], AX, 0.1 + 0.05 * aim).multiply(qAxis(_q, AZ, -0.12 * sw * crawl));
    qAxis(pose.q[B.chest], AX, 0.18 + 0.17 * aim + 0.008 * Math.sin(this.time * 1.7)).multiply(qAxis(_q, AZ, -0.14 * sw * crawl)).multiply(qAxis(_q2, AY, -0.16 * sw * crawl));
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const w = Math.max(0, side * sw);
      const u = w * w * (3 - 2 * w) * crawl; // this leg pulls up
      const t = this.ankleT[i];
      // (The legs apart, one a little more than the other, no two men the same.)
      const wide = 0.2 + 0.035 * own[i] + 0.03 * aim;
      t.set(side * (wide + 0.12 * u) - 0.2 * lie, 0.078 + 0.012 * u, 0.965 - 0.46 * u - 0.07 * lie);
      // (The knees rest on the ground, and go out along it as a leg is drawn up.)
      this.kneePole[i].set(side * 1.2, -0.25 + 0.4 * smooth(0, 0.35, u), 0.1);
      // The foot turned out and lying on its inner side, heel in, toes back.
      const out = 0.62 + 0.12 * own[i + 2] + 0.35 * u;
      const f = _v.set(side * Math.sin(out), -0.04, Math.cos(out)).normalize();
      const x = _v2.set(side * 0.2 * Math.cos(out), side, -0.2 * Math.sin(out)).addScaledVector(f, -0.04 * -side).normalize();
      x.addScaledVector(f, -x.dot(f)).normalize();
      f.negate();
      quatFromAxes(x, _v3.crossVectors(f, x), f, this.footQ[i]);
    }
    this._legs(pose, this.mp, false, this.slope.on && !this.between ? 1 : 0); // (on a slope, once he lies along it: _lieOn)
  }

  // -------------------------------------------------------------------------
  // Riding a bicycle or motorcycle, or in a sidecar or on the pillion. The root
  // is at the hip point on the saddle, turned by the machine's yaw; r holds the
  // rider pose (world space, see the vehicles' riderPose) and toModel(v) turns a
  // world point into model space. The pelvis sits on the saddle rolled and
  // pitched with the machine, the back leans until the grips are in reach,
  // the legs reach the pedals, footboards or the ground.
  ride(dt, s, r, toModel, groundModel) {
    dt = Math.min(Math.max(dt, 0), 0.1);
    this.time += dt;
    const sm = this.sm;
    const free = !r.handL && !r.handR;
    sm.aim = damp(sm.aim, s.aiming && free ? 1 : 0, 9, dt);
    sm.sprint = 0;
    sm.speed = 0;
    sm.moving = 0;
    sm.kneel = 0;
    sm.crawl = 0;
    sm.air = 0;
    sm.seated = free ? 1 : 0;
    sm.pitch = clamp(s.aimPitch || 0, -1.2, 1.2);
    sm.yaw = clamp(s.aimYawOffset || 0, -1.2, 1.2);
    sm.lean = 0;
    sm.stance = 0;
    sm.hipYaw = 0;
    this.prevYaw = s.yaw ?? 0;
    this.sit = null;
    this.rider = r;
    const info = this.info;
    info.prone = 0;
    info.crouch = 0;
    info.seated = sm.seated;
    info.kneel = 0;
    const style = r.style || 'motorcycle';
    const how = r.how || PLAIN_RIDER;
    const pose = this.pose,
      mp = this.mp;
    pose.reset();
    // Targets in model space.
    const T = this._rideT || (this._rideT = { hL: new THREE.Vector3(), hR: new THREE.Vector3(), fL: new THREE.Vector3(), fR: new THREE.Vector3() });
    if (r.handL) toModel(T.hL.copy(r.handL));
    if (r.handR) toModel(T.hR.copy(r.handR));
    if (r.footL) toModel(T.fL.copy(r.footL));
    if (r.footR) toModel(T.fR.copy(r.footR));
    // The machine's roll (+ = to the rider's right) and pitch (+ = nose up).
    const qBody = _q3.setFromAxisAngle(AZ, -(r.lean || 0)).multiply(qAxis(_q2, AX, r.pitch || 0));
    const tilt = { bicycle: 0.32, motorcycle: 0.18, sidecar: 0.04, pillion: 0.1 }[style] ?? 0.15;
    const hq = pose.q[B.hips];
    hq.copy(qBody).multiply(qAxis(_q, AX, -tilt));
    // The hip joints' midpoint on the saddle point (the root).
    pose.hips.set(0, 0.025, 0).applyQuaternion(hq);
    // With a foot put down at a stop he slides over toward it on the saddle,
    // that hip lower, and reaches the ground with his toes if he must.
    const D = (this.footDownK ||= [0, 0]);
    for (let i = 0; i < 2; i++) D[i] = damp(D[i], (r.footDown || 0) === (i ? 1 : -1) && groundModel ? 1 : 0, 9, dt);
    // (The foot itself gathers way first.)
    const foot = (this.footGoes ||= [0, 0]);
    for (let i = 0; i < 2; i++) foot[i] = style === 'bicycle' ? D[i] : damp(foot[i], D[i], 16, dt);
    const over = D[1] - D[0];
    if (Math.abs(over) > 1e-3) {
      const gx = over > 0 ? 0.22 : -0.22;
      const short = clamp(-groundModel(gx, -0.05) - LEG + 0.02, 0, 0.25) / 0.25; // (how far the ground is beyond a straight leg)
      pose.hips.x += over * (0.02 + 0.03 * short);
      pose.hips.y -= Math.abs(over) * 0.035 * short;
      hq.premultiply(qAxis(_q, AZ, -over * 0.42 * short));
    }
    // Back: lean toward the grips until they are within a comfortable reach.
    const breath = Math.sin(this.time * 1.6) * 0.008;
    const sway = Math.abs(r.sway || 0) > 0.002 ? r.sway : 0; // (from the hips up, + to the right: his legs stay by the machine)
    const setLean = (l) => {
      qAxis(pose.q[B.spine], AX, -0.45 * l);
      qAxis(pose.q[B.chest], AX, -0.55 * l + breath);
      if (sway) {
        pose.q[B.spine].premultiply(qAxis(_q, AZ, -0.6 * sway));
        pose.q[B.chest].premultiply(qAxis(_q, AZ, -0.4 * sway));
      }
      mp.fk(pose);
    };
    let lean = { bicycle: 0.5, motorcycle: 0.3, sidecar: 0.05, pillion: 0.08 }[style] ?? 0.2;
    if (!free) {
      // (Elbows only a little bent, as one rides: drawn in to 0.86 they sat hunched over
      // the bars and looked straight down on their own hands.)
      const reach = (LEN.upperArm + LEN.forearm) * (style === 'bicycle' ? 0.97 : style === 'sidecar' ? 0.86 : 1);
      let lo = -0.3,
        hi = 1.3;
      for (let it = 0; it < 10; it++) {
        setLean(lean);
        let d = 0,
          n = 0;
        if (r.handL) (d += mp.p[B.upperArmL].distanceTo(T.hL)), n++;
        if (r.handR) (d += mp.p[B.upperArmR].distanceTo(T.hR)), n++;
        d /= n;
        // The wrist sits ~7 cm short of the grip's center.
        if (d - 0.07 > reach) lo = lean;
        else hi = lean;
        lean = (lo + hi) / 2;
      }
      lean = clamp(lean, style === 'sidecar' ? 0.02 : -0.2, 1.2); // (in the boat there is a seat back behind him)
    }
    setLean(lean);
    // Legs: the ball of the foot on the pedal (ankle behind and above it, the
    // foot pointing down a little more on the down stroke), the foot flat on a
    // footboard, or put down on the ground at a stop.
    const fwd = _v.set(0, 0, -1).applyQuaternion(qBody);
    const up = _v2.set(0, 1, 0).applyQuaternion(qBody);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const tgt = i ? T.fR : T.fL;
      const has = i ? r.footR : r.footL;
      const down = (r.footDown || 0) === side;
      const t = this.ankleT[i];
      const fq = this.footQ[i];
      const peg = (this._peg ||= [new THREE.Vector3(), new THREE.Vector3()])[i];
      // (Down from the first: his foot starts from the peg all the same, not from under him.)
      if (has && (!down || !peg.lengthSq())) {
        const pedal = r.pedal !== null && r.pedal !== undefined && style === 'bicycle';
        const ank = pedal ? 0.12 + 0.18 * Math.sin((r.pedal || 0) + (i ? Math.PI : 0)) : 0.0;
        t.copy(tgt).addScaledVector(fwd, pedal ? -0.1 : -0.04).addScaledVector(up, pedal ? 0.075 : 0.08);
        fq.copy(qBody).multiply(qAxis(_q, AX, how.toe - ank));
        peg.copy(t);
      } else if (!down || !peg.lengthSq()) {
        // Hanging free.
        peg.copy(t.set(side * 0.16, -0.62, -0.12).applyQuaternion(qBody));
        fq.copy(qBody).multiply(qAxis(_q, AX, -0.5));
      } else fq.copy(qBody);
      if (foot[i] > 1e-3 && groundModel) {
        // Out to the side and a little forward, on the ground: flat, or on the
        // ball of the foot with the heel up as far as his leg is short.
        const gx = side * lerp(0.22, 0.28, smooth(0.95, 0.85, -groundModel(side * 0.25, -0.05))),
          gz = -0.05,
          gy = groundModel(gx, gz);
        const hip = mp.p[i ? B.thighR : B.thighL];
        let tip = 0;
        for (let n = 0; n < 8; n++) {
          _v3.set(gx, gy + ANKLE_H * Math.cos(tip) + 0.16 * Math.sin(tip), gz);
          if (tip >= 1 || hip.distanceTo(_v3) < LEG * 0.99) break;
          tip += 0.125;
        }
        const k = smooth(0, 1, foot[i]);
        if (down) t.copy(peg);
        t.lerp(_v3, k);
        // (Round the engine, not through it.)
        if (style !== 'bicycle') t.addScaledVector(_v3.set(side, 0, 0).applyQuaternion(qBody), ROUND_ENGINE * 4 * k * (1 - k));
        fq.slerp(_qf.setFromAxisAngle(AY, -side * 0.15).multiply(qAxis(_q, AX, -tip)), k);
      }
      this.kneePole[i].set(side * ((how.knees?.[i] ?? how.knee) + (style === 'bicycle' ? 0 : KNEE_OUT * smooth(0, 1, foot[i]))), 0.35, -1).applyQuaternion(qBody);
      const th = i ? B.thighR : B.thighL;
      solveTwoBone(pose, mp, th, th + 1, t, this.kneePole[i]);
      setModelRotation(pose, mp, th + 2, fq);
      mp.fk(pose, th, th + 2);
    }
    if (free) this._aimTorso(pose);
    this.rideStyle = style;
    return pose;
  }

  // A rider's own gun on his back, clear of him, the saddle and the man behind;
  // and the elbows of a sidecar's gunner up over the edge of the boat
  // (how: vehicles/bikeDefs.js RIDERS).
  // own: that gun's own place there, if it has one (vehicles/seatGuns.js).
  _riderArms(pose, arms, { sling: S0, slung: S1, elbow }, own) {
    const mp = this.mp;
    if (arms.holderOut === 'sling') {
      const G = arms.G,
        a = arms.info.anchors;
      // (A short gun with its long magazine lies flat, the magazine to one side.)
      const sling = own ? own : S1 && (a.shoulder || a.gripR).z - a.muzzle.z < 1 ? S1 : S0;
      G.q.setFromAxisAngle(AZ, -sling[3]).multiply(qAxis(_q, AX, Math.PI / 2 + sling[4])).multiply(qAxis(_q, AZ, sling[5])).premultiply(mp.q[B.chest]);
      G.placeAnchor(a.trigger, _v.set(sling[0], sling[1], sling[2]).applyQuaternion(mp.q[B.chest]).add(mp.p[B.chest]));
    }
    if (elbow !== undefined)
      for (let i = 0; i < 2; i++) {
        const ua = i ? B.upperArmR : B.upperArmL;
        _qf.copy(mp.q[ua + 2]);
        solveTwoBone(pose, mp, ua, ua + 1, _v.copy(mp.p[ua + 2]), _v2.set(i ? 0.8 : -0.8, Array.isArray(elbow) ? elbow[i] : elbow, 0.35).applyQuaternion(mp.q[B.hips]));
        setModelRotation(pose, mp, ua + 2, _qf);
        mp.fk(pose, ua, ua + 2);
      }
  }

  // Sitting: the root is the seat point under the buttocks, feet 0.42 m below.
  // (In a car's seat, as that seat has him: vehicles/carSeats.js. The root is
  // then between his hip joints.)
  _seated(pose) {
    if (this.sit) return this.sit.body(this, pose);
    pose.reset();
    pose.hips.set(0, 0.11, 0.03);
    // (Each sits his own way: more or less slumped, his knees and feet apart or
    // together, one foot ahead of the other.)
    const own = this.own();
    pose.q[B.hips].setFromAxisAngle(AX, 0.12 + 0.03 * own[4]);
    qAxis(pose.q[B.spine], AX, -0.13 - 0.05 * own[4]).multiply(qAxis(_q, AZ, 0.025 * own[1]));
    qAxis(pose.q[B.chest], AX, -0.08 - 0.03 * own[4] + Math.sin(this.time * 1.6) * 0.008);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      this.ankleT[i].set(side * (0.125 + 0.025 * own[2]), -0.42 + ANKLE_H, -0.42 + side * 0.035 * own[3]);
      this.kneePole[i].set(side * (0.18 + 0.12 * own[i]), 0.6, -1);
      this.footQ[i].setFromAxisAngle(AY, -side * (0.16 + 0.08 * own[i]));
    }
    this._legs(pose, this.mp);
  }

  // -------------------------------------------------------------------------
  // Upper body: twist toward the aim, pitch with it, lean around corners.
  _aimTorso(pose) {
    const sm = this.sm,
      mp = this.mp;
    const prone = this.info.prone;
    // Twist: chest faces the aim (bladed a little when shouldering a weapon).
    const blade = ((this.bladeAngle ?? 0.35) + 0.2 * (this.info.kneel || 0) * (this.elbowRest || 0)) * sm.aim * lerp(1, 0.3, prone); // (lying down too, his body a little across the line)
    const lie = (this.lieTurn || 0) * sm.aim * prone; // (more so behind a gun held far out)
    const target = sm.yaw - blade - lie + (this.info.seated ? 0 : this.sway * (1 - prone));
    const cur = facing(mp.q[B.chest], prone);
    let d = wrap(target - cur);
    const lim = lerp(1.3, 0.45, prone) + lie;
    d = clamp(d, -lim, lim);
    // Pitch about the aim's lateral axis.
    const share = lerp(0.3 + 0.25 * sm.aim, 0.25, prone) * (1 - 0.5 * this.info.seated * 0);
    _v2.set(Math.cos(sm.yaw), 0, -Math.sin(sm.yaw));
    // (Shouldering a weapon on his feet he leans into it, his weight forward.)
    const p = sm.pitch * share - 0.13 * sm.aim * (1 - prone) * (1 - this.info.seated) * (this.bladeAngle ? 1 : 0);
    // (Aiming on his feet his trunk is more upright, his hips under him.)
    const under = this.standIn > 0 && prone === 0 && !this.info.seated ? HIPS_IN * (this.hipsUnder ?? 1) * this.standIn * (1 - smooth(0, 0.35, sm.pitch)) : 0;
    // (Spine and chest turned each by 0.4 and 0.6 of the twist, then of the pitch.
    // Worked out together: the chest goes with the spine, and then by the rest.)
    const bend = _qa.setFromAxisAngle(_v2, p * 0.4 + under);
    _qb.setFromAxisAngle(_v2, p * 0.6).multiply(bend).multiply(qAxis(_q3, AY, d * 0.6));
    _qb.multiply(_q3.copy(bend).conjugate());
    this._rotateModel(pose, B.spine, bend.multiply(qAxis(_q3, AY, d * 0.4)), B.chest);
    this._rotateModel(pose, B.chest, _qb, B.chest);
    // (A shot pushes his shoulder back: a small nod of the whole upper body.)
    if (sm.recoil > 0.001) {
      const R = 0.035 * sm.recoil * (1 - 0.6 * prone);
      this._rotateModel(pose, B.spine, _q3.setFromAxisAngle(_v2, R), B.chest);
      this._rotateModel(pose, B.chest, _q3.setFromAxisAngle(_v2, 0.6 * R), B.chest);
      // (That shoulder goes back with the butt against it.)
      if (this.bladeAngle) this._rotateModel(pose, B.chest, qAxis(_q3, AY, -0.1 * sm.recoil * (1 - 0.4 * prone)), B.chest);
    }
    // Lean: roll about the aim's forward axis. (Kneeling to shoot, the left
    // shoulder drops a little to bring that elbow down onto the knee.)
    const drop = -0.03 * sm.aim * (this.info.kneel || 0) * (this.elbowRest || 0);
    if (Math.abs(sm.lean) > 0.001 || drop) {
      _v2.set(-Math.sin(sm.yaw), 0, -Math.cos(sm.yaw));
      const L = sm.lean * 0.3 * (1 - prone) + drop;
      this._rotateModel(pose, B.spine, _q3.setFromAxisAngle(_v2, L), B.chest);
      this._rotateModel(pose, B.chest, _q3.setFromAxisAngle(_v2, L), B.chest);
    }
    mp.fk(pose, B.neck, B.handR); // (all that hangs from it, once)
    // (How far that brought his eye back and up: his hips go as far forward and
    // down, so his eye stays and his knees bend. The head turns with him by 0.45, eyeAt.)
    if (under > 0) {
      const G = this.hipsIn.copy(mp.p[B.head]).sub(mp.p[B.neck]).multiplyScalar(0.45).add(mp.p[B.neck]).sub(mp.p[B.spine]);
      _v3.copy(G);
      G.applyQuaternion(_q3.setFromAxisAngle(_v2.set(Math.cos(sm.yaw), 0, -Math.sin(sm.yaw)), -under)).sub(_v3);
    } else this.hipsIn.set(0, 0, 0);
  }

  // Where his right eye (or, x 0, the point between his eyes) will be as he
  // looks along the aim, before the head is posed (for what he holds up to it).
  eyeAt(out, x = EYE_BIND.x) {
    const sm = this.sm,
      mp = this.mp;
    const look = _q.setFromAxisAngle(AY, sm.yaw).multiply(qAxis(_q2, AX, sm.pitch));
    _q3.copy(mp.q[B.chest]).slerp(look, 0.45);
    out.copy(BIND[B.head]).sub(BIND[B.neck]).applyQuaternion(_q3).add(mp.p[B.neck]);
    return out.add(_v.copy(EYE_BIND).setX(x).sub(BIND[B.head]).applyQuaternion(look));
  }

  // Rotate a bone in model space (about its own pivot) and refresh the model pose.
  _rotateModel(pose, bone, dq, to = bone >= B.neck ? B.head : B.handR) {
    const mp = this.mp;
    _q.multiplyQuaternions(dq, mp.q[bone]);
    setModelRotation(pose, mp, bone, _q);
    // (Only what hangs from it: the head, or the whole upper body.)
    if (bone >= B.spine) mp.fk(pose, bone, to);
    else mp.fk(pose);
  }

  // Where he looks while he stands easy: every seven seconds or so another way,
  // most often ahead (rad to the left).
  _glance() {
    const t = this.time / 7 + this.habit * 9;
    const i = Math.floor(t);
    const at = (n) => {
      const x = Math.sin(n * 91.7 + this.habit * 57) * 43758.5;
      const r = x - Math.floor(x);
      return r < 0.45 ? 0 : (r - 0.725) * 1.7;
    };
    return lerp(at(i), at(i + 1), smooth(0.75, 1, t - i));
  }

  // Head looks along the aim; with a shouldered weapon the head tilts onto the
  // stock and the neck bends to bring the right eye onto the sight line.
  head(pose, sightLine = null, weld = 0) {
    const sm = this.sm,
      mp = this.mp;
    const prone = this.info.prone;
    // (Standing easy he looks about: a slow turn to one side, a pause, back.)
    const w = (sm.relax || 0) * (1 - weld);
    const look = _q.setFromAxisAngle(AY, sm.yaw + w * this._glance() + (this.mount?.look || 0)).multiply(qAxis(_q2, AX, sm.pitch - 0.42 * (this.lookDown || 0) - 0.03 * w * Math.sin(this.time * 0.37)));
    // (Each man holds his head a little his own way.)
    const own = this.own(),
      mine = (1 - weld) * (1 - 0.5 * prone);
    look.multiply(qAxis(_q2, AZ, 0.05 * own[5] * mine)).multiply(qAxis(_q2, AX, 0.045 * own[0] * mine));
    if (weld > 0) look.multiply(qAxis(_q2, AZ, -0.3 * weld)).multiply(qAxis(_q2, AX, -0.1 * weld));
    // Neck takes part of the turn.
    _q3.copy(mp.q[B.chest]).slerp(look, 0.45);
    setModelRotation(pose, mp, B.neck, _q3);
    mp.fk(pose, B.neck, B.neck);
    const lookQ = this._lookQ || (this._lookQ = new THREE.Quaternion());
    lookQ.copy(look);
    setModelRotation(pose, mp, B.head, lookQ);
    mp.fk(pose, B.head, B.head);
    if (sightLine && weld > 0.01) {
      // Bring the eye to the line (two iterations).
      for (let it = 0; it < 2; it++) {
        const eye = mp.point(B.head, EYE_BIND, _v);
        const { p, d } = sightLine;
        _v2.copy(eye).sub(p);
        const along = _v2.dot(d);
        _v3.copy(p).addScaledVector(d, along).add(EYE_ABOVE).sub(eye); // error
        const lever = _v2.copy(eye).sub(mp.p[B.neck]);
        const len = lever.length();
        const axis = _v2.cross(_v3);
        const al = axis.length();
        if (al < 1e-7) break;
        const ang = Math.min(_v3.length() / len, 0.45) * weld;
        this._rotateModel(pose, B.neck, _q3.setFromAxisAngle(axis.divideScalar(al), ang), B.neck);
        setModelRotation(pose, mp, B.head, lookQ);
        mp.fk(pose, B.head, B.head);
      }
    }
    if (this.sit) this.sit.armsTo(this, pose, sm.seated); // (his hands where the seat has them)
    else if (this.rider?.how && this.rider.arms) this._riderArms(pose, this.rider.arms, this.rider.how, this.rider.slung);
    this.mount?.apply(this, pose); // (getting in or out, or killed in his seat: vehicles/mount.js)
  }
}
const PLAIN_RIDER = { toe: 0, knee: 0.25 };
const STAND_IN = 5, // how fast he gets into his stance as he aims, and out of it (1/s)
  STAND_OUT = 2;
const HIPS_IN = 0.08; // aiming on his feet: how far his trunk straightens over his hips (rad)
const CLOSER = 0.055; // and how much nearer each foot is to the middle for it (m)
const EYE_BIND = new THREE.Vector3(0.032, 1.648, -0.084);
const EYE_ABOVE = new THREE.Vector3(0, 0.012, 0);
