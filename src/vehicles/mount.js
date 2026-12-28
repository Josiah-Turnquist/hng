// Getting into a vehicle and out of it, changing seats, and being killed in one,
// as it is seen: a man's body moves from how he was last drawn to where he now
// belongs, in place of being there from one frame to the next. Drawn only (his hit
// zones follow the drawn body, as always): the game has him in or out at once.
//
// The soldier's view (game/soldierView.js) keeps a Mount for each man and tells it
// every frame what he is in (watch); his pose is changed at the end of the
// soldier's own (actors/soldierAnim.js head).
import * as THREE from 'three';
import { B, FINGER_BONES, LEN, solveTwoBone, setModelRotation } from '../actors/soldierRig.js';
import { Xf } from '../actors/soldierArms.js';
import { GunWay, seenFrom, nearGun, nearSkin, getReady, holds, outOfHim } from './gunWay.js';
import { wayOver, watchSide, fingers } from './carSeats.js';
import { toBack } from './onBack.js';
import { tumblePose, follow, settle, riseFor, clearWay, roomAt, landing, keepOff, WayOut } from './tumble.js';

const EASE = 0.45, // getting in, out or over to another seat takes this long (s)
  THROWN = 0.9, // thrown off a machine that goes down: over the ground and up again
  OUT = 1.3, // out of a car that rolls over (he stays by it: nothing hurries him)
  BACK = 0.8, // and back into it once it stands on its wheels
  LIFT = 0.1; // how far he comes up on the way, over the sill (m)
const SLUMP = 0.28, // killed: he sinks forward for so long (s),
  TUMBLE = 0.34, // and then goes over the side
  CLEAR = 0.45, // how far beyond it he is let fall (m),
  BESIDE = 0.75, // and from a saddle or a sidecar
  FALL = 0.9; // how fast he goes out (m/s)
const FAR = 4; // (further than this he did not walk there: he was put there)
const OVER = 0.5, // a car tipped further than this (its up against the sky's, 60 degrees) throws its men out,
  RIGHT = 0.8, // and tipped less than this again, for
  RIGHT_FOR = 0.3, // so long (s), takes them back
  NEAR = 2.4, // nearer to his seat than this he climbs in (m),
  RUN = 6, // or runs up to it (m/s)
  PATIENCE = 3, // if it does not leave him behind (s)
  AWAY = 5; // how fast they get out of its way, if it comes at them (m/s)
const ROLLS = 2.5; // thrown at more than this (m/s) he goes head over heels, else only over on his side
const LOOK = 0.35, // how far a rider's head turns into a bend, for each rad/s of turn,
  LOOK_MOST = 0.5, // and the most it does (rad)
  GLANCE = 1.5; // (a passenger in a car looks about so much more than a man standing easy)

// Out of it he is where the game has him, and faces where it has him face: put
// right from the server, or turned about at once, he gets there in his own time.
const IN_WALL = 0.7; // (what is left of that way from one frame to the next, in a wall)
const SUDDEN = 2.2, // his speed changes by more than this in a frame: he was put there, or let go of (m/s),
  PUT = 0.08, // (or moved so far, m)
  PUT_RATE = 9, // and he goes the rest of the way at this rate (1/s)
  TURN_FAST = 6, // he turns no faster than this (rad/s)
  UP_FAST = 2.5, // nor do his hips go up or down faster in his pose (m/s),
  LEG_FAST = 9, // or his legs bend (rad/s),
  LEG_GOES = 120, // and how soon they get under way and stop (rad/s2)
  LEG_ENDS = 0.1; // (made up in the last of it, s)

const smooth = (t) => t * t * (3 - 2 * t);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const AX = new THREE.Vector3(1, 0, 0),
  AY = new THREE.Vector3(0, 1, 0),
  AZ = new THREE.Vector3(0, 0, 1),
  ONE = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3(),
  _p2 = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _q4 = new THREE.Quaternion(),
  _e = new THREE.Euler(0, 0, 0, 'YXZ'),
  _m = new THREE.Matrix4(),
  _m2 = new THREE.Matrix4();
const NONE = new THREE.Quaternion();
const SWINGS_BY = [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.2, -1.2]; // (rad)
// (from which joint of an arm to which, how far, and how thick he is there, m)
const ARM_AT = [
    [1, 2, 0, 0.05],
    [1, 2, 0.3, 0.047],
    [1, 2, 0.6, 0.04],
    [0, 1, 0.4, 0.055],
    [0, 1, 0.75, 0.055],
  ],
  ASIDE = [0.3, 0.1, 0.15]; // (of how deep it is, each frame; and back; the most, m)
const ARMS = [B.upperArmL, B.upperArmR, B.handL, B.handR],
  FAR_ROUND = [1.4, 1.4, 2, 2]; // (rad)
const LEGS = [B.thighL, B.thighL + 1, B.thighL + 2, B.thighR, B.thighR + 1, B.thighR + 2];
// What swings as he runs: it goes on from there as he climbs on.
const SWINGS = [...LEGS, B.upperArmL, B.upperArmL + 1, B.upperArmR, B.upperArmR + 1],
  SWING_MOST = 12, // (rad/s)
  GOES_MOST = 7, // (m/s)
  FLIES_MOST = 25; // (m/s: thrown off)
// His hands on his gun as he goes: the hand that has it goes with it.
const HANDS = [[B.upperArmL, 0], [B.upperArmR, 1]],
  ON_IT = 0.08, // a wrist nearer the gun than this has hold of it, and at twice this it has not (m)
  REACH = 0.96 * (LEN.upperArm + LEN.forearm), // as far as he gets to it (m)
  LATE_ARM = 0.22, // (s)
  EARLY = 0.3, // (of the way)
  GRABS = 14, // how fast it takes hold or lets go (1/s)
  ELBOW_FAST = 12, // (rad/s round the line from his shoulder to his hand)
  ELBOW_GOES = 400, // (rad/s2)
  HAND_FAST = [6.5, 2.5], // (m/s, and so much less halfway, when all of him goes fast)
  LATE = [6, 16], // (a hand further off than so many m/s makes good, or an elbow, rad/s, goes there in even steps)
  ALL_FAST = 8, // (m/s: a hand, with the whole of him,
  OWN_FAST = 3, // and at least so much of its own)
  HAND_GOES = 110, // (m/s2: how fast it gets under way or stops)
  CLOSE = 0.3, // (his hand comes no nearer to his shoulder than this, m)
  UP_TO = 0.15, // (over his shoulder, m)
  PASSES = 0.3, // (nor on its way there, m)
  FOLDS = 1.5, // how far a bipod's legs fold (rad)
  FOLDED = 0.35, // nor nearer to his shoulder than this (m)
  WRIST = 0.06, // how thick his forearm is by the wrist, sleeve and all (m)
  BENT = 1.0; // and as far as his hand turns on his forearm (rad)
// A gun lying further from him than this (a PTRD on the load bed, behind the cab
// he sits in) does not fly to him or from him: it lies there until he is so far
// out, and from then on is in his hands. Getting in, the other way round.
const LIES = 1.4, // (from his chest to the grip, m)
  PICKED = 0.45; // (of the way)
const onIt = (m, p) => 1 - smooth(clamp01(nearGun(m.arms.info, m.gun, p) / ON_IT - 1));
const FINGERS = [1, -1].flatMap((side) => Object.values(FINGER_BONES[side]).flat());

// How fast a vehicle turns (rad/s, + to the left).
const turning = (v) => (v.isBike || v._puppet ? v.yawRate : v.body.angular.y) || 0;

const CANVAS = 1.7; // (m: under the roof of the GAZ-67)
let LOOSE; // (his fingers with nothing in them)
// And killed on the lorry's benches: so much longer sinking down, and turned so far as they go over (rad).
const OWN_FALL = [[0, 0], [0.7, 0.3], [0.2, -0.35], [1.2, 0.15], [0.4, 0.45], [1.6, -0.2], [0.9, -0.5]];
const OWN_TIME = [0, 0.08, 0.16, 0.24]; // (each seat's men take so much longer about it)
const SITS = 0.13, // (his hips over an edge he sits on, m)
  OFF_FAST = 1.8, // (m/s: his gun off his back as he bends)
  IN_TURN = 0.075, // (s: each waits so long for the one before)
  JUST = 0.12,
  OVER_IT = 0.54, // (s: over the side of a car takes that little longer)
  KNEES_UP = [0.7, 0.35], // (rad: the leg that goes in first, and the other)
  BENDS = [[B.spine, 0.55], [B.chest, 1], [B.neck, 0.6], [B.head, 0.4]]; // (how far each of them)
const DOWN = new THREE.Vector3(0, -1, 0);
const _q3v = new THREE.Vector3();

const _along = new THREE.Vector3(),
  _elbow = new THREE.Vector3(),
  _side = new THREE.Vector3(),
  _goal = new THREE.Vector3(),
  _at = new THREE.Vector3();
export class Mount {
  constructor(model) {
    this.m = model;
    this.known = false; // whether he was drawn, last frame, as v and seat have him
    this.v = null;
    this.seat = -1;
    this.hold = 0; // (s: before he starts)
    this.t = this.T = 0; // the move under way, how far along it is and how long it takes (s)
    this.base = null; // the vehicle he goes into (null: out of one)
    this.from = null; // how he was at its start
    this.dying = null; // killed in his seat, and not out of it yet
    this.fell = null; // where he was let fall (his root)
    this.tank = false; // he is in a tank,
    this.inside = false; // and was killed there: he stays in it
    this.ready = null; // the gun whose shape is worked out (gunWay.js getReady)
    this.look = 0; // his head's turn into the bend (rad, + to the left)
    this.push = new THREE.Vector3(); // how he goes out (m/s, in the world)
    this.rise = LIFT; // how far he comes up on the way
    this.tumble = null; // over the ground as he goes: { roll, along, side }
    this.clear = null; // out of a car that rolled over, though the game has him in it still
    // Where he was put last frame (at, yaw), how far he is drawn from there (off,
    // turn), how fast he goes and since when that is.
    // How he was drawn a frame ago, and how fast he went to how he is drawn now.
    this.was = { on: false, at: new THREE.Vector3(), q: SWINGS.map(() => new THREE.Quaternion()), dt: 0 };
    this.put = { on: false, first: true, at: new THREE.Vector3(), yaw: 0, off: new THREE.Vector3(), turn: 0, go: new THREE.Vector3(), vx: 0, vz: 0, dt: 0, step: 0 };
  }

  // He is not drawn: when he is again, he is simply where he is.
  forget() {
    this.known = this.was.on = false;
    this.clear = null;
    this.t = this.T = 0;
    this.look = 0;
    this.put.on = false;
  }

  // Each frame, before he is posed (the model still as last drawn).
  watch(s, dt) {
    const v = s.vehicle;
    if (!s.alive) {
      if (this.tank) this.inside = true;
      else if (this.known) {
        this.known = false;
        this._killed(s);
      } else if (this.dying && (this.dying.t += dt * (this.dying.t < SLUMP ? this.dying.pace : 1)) >= SLUMP + TUMBLE) this._letGo();
      return;
    }
    this.dying = this.fell = null;
    this.inside = false;
    const { arms, gun } = this.m;
    if (gun && arms?.info && this.ready !== arms.info && getReady(arms.info, gun)) this.ready = arms.info;
    this.tank = v?.def.kind === 'tracked';
    const been = this.known,
      left = this.v;
    this.sat = this.seat;
    const moved = been && (v !== left || s.seat !== this.seat);
    this.known = true;
    this.v = v;
    this.seat = s.seat;
    if (this.clear && v !== left) this.clear = null;
    if (moved && !this.clear) this._start(v, left), this._goesOn(v);
    this._turnsAside(s, moved);
    const W = this.was;
    W.on = been; // (just come into sight, he was nowhere a frame ago)
    W.at.copy(this.m.root.position);
    if (this.m.pose.q[B.hips]) SWINGS.forEach((b, i) => W.q[i].copy(this.m.pose.q[b])); // (a test's stand-in has no bones)
    W.dt = dt;
    const P = this.put;
    if (P.on) (P.dt += dt);
    this._rolled(v, dt, been);
    // (One who runs on at once is off it as soon as ever.)
    const b = s.body,
      hurry = !v && !this.tumble && this.t < this.T && this.T > EASE ? 1 + (0.2 + 0.5 * OWN_TIME[Math.max(0, this.from?.seat ?? 0) % 4]) * smooth(clamp01((Math.hypot(b?.vx || 0, b?.vz || 0) - 2.5) / 2.5)) : 1;
    W.pace = hurry;
    if (this.hold > 0) this.hold -= dt * (hurry > 1 ? 3 : 1);
    else if (this.t < this.T && (this.t += dt * hurry) >= this.T) this.t = this.T = 0;
    // Where the road goes: he who drives looks into the turn, and so, less, do
    // those behind him, who else look about.
    let look = 0;
    if (v && v.def.kind !== 'tracked') {
      const drives = s.seat === 0;
      look = Math.max(-LOOK_MOST, Math.min(LOOK_MOST, turning(v) * LOOK));
      if (!drives) look = (v.isBike ? look * 0.7 : 0) + (v.mg && v.seats[s.seat]?.style === 'sidecar' ? 0 : (v.isBike ? 1 : GLANCE) * this.m.anim._glance() + watchSide(v, s.seat));
    }
    if (v || this.look) {
      this.look += (look - this.look) * (1 - Math.exp(-5 * dt));
      if (!v && Math.abs(this.look) < 1e-3) this.look = 0;
    }
  }

  // The two of them stand up from a crash one behind the other, an arm's length apart,
  // and he who sat behind had his long gun through the rider's back as he raised it.
  // So he comes up turned a little to the side his gun points to, until he moves, looks
  // round or aims. (Drawn only; not the player's own, who sees where he looks.)
  _turnsAside(s, moved) {
    const P = this.put,
      T = this.tumble;
    if (moved) P.keep = 0;
    const fast = Math.hypot(s.body.vx, s.body.vz);
    if (moved && T && !T.out && this.other?.seats[this.from.seat]?.style === 'pillion' && !s.isPlayer) {
      P.keep = P.turn = TURNS_ASIDE;
      P.faced = s.body.yaw;
      P.slowest = fast;
    }
    if (!P.keep) return;
    // (He still slides from the crash: off by himself he goes faster again.)
    P.slowest = Math.min(P.slowest, fast);
    if (fast > P.slowest + 0.4 || Math.abs(wrap(s.body.yaw - P.faced)) > 0.15 || s.aiming || s.view?.recoil > 0.1) P.keep = 0;
  }

  // A car that rolls over: the game keeps its men in their seats, whatever it does
  // to them; they are seen thrown out on the ground beside it, and there they
  // wait, down on one knee, until it stands on its wheels again or they leave it.
  _rolled(v, dt, been) {
    if (!v || v.def.kind !== 'wheeled') return;
    const q = v.model.root.quaternion,
      up = 1 - 2 * (q.x * q.x + q.z * q.z); // (its up against the sky's)
    const C = this.clear;
    if (!C) {
      if (up > OVER) return;
      this.clear = { at: new THREE.Vector3(), yaw: 0, right: 0, up: false, vel: new THREE.Vector3() };
      this._lands(v);
      if (!been) return; // (come into sight, or into the battle, with it lying there)
      this._start(null, v);
      const F = this.from,
        out = new WayOut(v, this.seat, F.at, F.way, F.hips);
      this._lands(v, out);
      this.hold = 0;
      this.T = Math.max(OUT, out.needs()) + 0.07 * (this.seat % 4); // (not all as one man)
      // (One in three goes over backwards.)
      this.tumble = { roll: (this.seat % 3 === 1 ? -2 : 2) * Math.PI, along: -0.7 * Math.sin(this.seat * 2.4), side: this.seat % 2 ? 1 : -1, out };
      return;
    }
    C.right = up > RIGHT ? C.right + dt : 0;
    C.vel.set(0, 0, 0);
    if (C.right > RIGHT_FOR) {
      // Back to it, at a run if it went on without him, and in.
      const d = v.seatPos(this.seat, _p, 'hip').sub(C.at).setY(0),
        far = d.length();
      if (!(this.t < this.T) && (far < NEAR || C.right > PATIENCE)) {
        this.clear = null;
        this._start(v, null);
        this.T = BACK;
        this.hold = 0;
      } else if (!(this.t < this.T)) {
        C.vel.copy(d).multiplyScalar(RUN / far);
        C.at.addScaledVector(C.vel, dt);
        const want = Math.atan2(-d.x, -d.z) - C.yaw;
        C.yaw += Math.atan2(Math.sin(want), Math.cos(want)) * (1 - Math.exp(-10 * dt));
        C.at.y = v.standingHeight(C.at.x, C.at.z, C.at.y + 0.6);
        C.up = true;
      }
      return;
    }
    // (It may still be coming at him.)
    if (dt > 0 && keepOff(v, C.at, AWAY * dt, C.vel)) C.vel.divideScalar(dt);
    C.at.y = v.standingHeight(C.at.x, C.at.z, C.at.y + 0.6);
  }

  // Where he comes down, out of v as it is now.
  _lands(v, out = null) {
    const C = this.clear,
      hip = v.seatPos(this.seat, new THREE.Vector3(), 'hip');
    // (Not where another of them comes down.)
    const all = (v.cleared ??= []).filter((o) => o !== this && o.clear && o.v === v);
    v.cleared = [...all, this];
    landing(v, this.seat, hip, C.at, out?.side, out?.outside(new THREE.Vector3()), all.map((o) => o.clear.at));
    C.yaw = Math.atan2(hip.x - C.at.x, hip.z - C.at.z) + 0.5 * Math.sin(this.seat * 2.4);
  }

  // A move from how he is drawn now. Into a vehicle, or over to another seat: from
  // where he was beside it, which goes with it if it is under way. Out of one: he
  // is left behind with whatever way he has on (base null: F.at is then how far he
  // was from where he now stands, worked out as he is first drawn there).
  _start(base, left) {
    const m = this.m,
      F = (this.from ??= { q: m.pose.q.map((q) => q.clone()), hips: new THREE.Vector3(), at: new THREE.Vector3(), way: new THREE.Quaternion(), gun: new Xf(), carry: new GunWay(), armed: false });
    m.pose.q.forEach((q, i) => F.q[i].copy(q));
    F.hips.copy(m.pose.hips);
    F.at.copy(m.root.position);
    F.way.copy(m.root.quaternion);
    F.fresh = true;
    this.lifts = null;
    (F.round = false), (F.by = ARMS.map(() => false));
    F.on = false;
    if (base) {
      const r = base.model.root;
      // (It turns with the machine, but does not lean with it: one that lay on its
      // side swung him up into the air as it was lifted.)
      _q.copy(_e2q(-_e.setFromQuaternion(r.quaternion).y));
      F.at.sub(r.position).applyQuaternion(_q);
      F.way.premultiply(_q);
    }
    F.armed = !!m.gun?.visible;
    if (F.armed) {
      m.gun.updateWorldMatrix(true, false); // (not all of him is drawn in every frame)
      _m.compose(m.root.position, m.root.quaternion, ONE).invert().multiply(m.gun.matrixWorld);
      _m.decompose(F.gun.p, F.gun.q, _p);
      F.lay = null;
      if (left && F.gun.point(m.arms.info.anchors.gripR, _p).distanceTo(m.mp.p[B.chest]) > LIES) F.lay = left.model.root.matrixWorld.clone().invert().multiply(m.gun.matrixWorld);
      seenFrom(F.gun, m.mp.p[B.chest], m.mp.q[B.chest], F.carry.from);
      F.carry.way = F.carry.left = null;
      (F.aside ??= new THREE.Vector3()).set(0, 0, 0);
      (F.clear ??= new THREE.Vector3()).set(0, 0, 0);
      F.clears?.set(0, 0, 0);
      F.held ??= [0, 1].map(() => ({ on: false, was: new Xf(), to: new Xf(), at: new Xf(), last: new THREE.Vector3(), moved: new THREE.Vector3(), at0: new THREE.Vector3(), elbow: new THREE.Vector3(), bent: false }));
      F.held.dt = undefined;
      F.held.n = 0;
      for (const H of F.held) (H.w = H.go = 0), (H.seen = -9), (H.bent = false);
      for (const [a, i] of HANDS) this._hold(F.held[i].was, F.gun, m.mp, a + 2), (F.held[i].on = onIt(m, F.held[i].was.p) > 0.6 ? 1 : 0);
    }
    // (His arms bring a gun from the one hold to the next by themselves, after the
    // wheel too: here its way is found, and to where it will be at the end, not to
    // where they have it as yet.)
    if (!base && m.arms?.was === 'use') m.arms.was = null;
    this.base = base;
    Object.assign(this.put, { on: !base, first: true, turn: 0, dt: 0, vx: 0, vz: 0 }).off.set(0, 0, 0);
    this.put.go.set(0, 0, 0);
    this.t = 0;
    this.T = EASE;
    this.rise = null; // (worked out as he is first drawn: _way)
    this.other = base || left;
    F.seat = base ? this.seat : this.sat;
    F.over = wayOver(this.other, F.seat);
    F.cab = cab(this.other, F.seat);
    if (F.cab) (this.other.swings ??= [0, 0])[F.seat] = OPEN;
    F.up = 0;
    F.goesOver = undefined;
    if (F.over) this.T = F.over.long && (F.over.swing || F.over.slow || F.seat > 1) ? F.over.long : OVER_IT;
    // (No two go as one man.)
    const own = 1 + OWN_TIME[F.seat % 4];
    this.T *= own;
    this.hold = 0;
    if (F.over?.slow && F.seat > 1) this._inTurn(F.seat);
    this.tumble = null;
    if (!base && left?.fallen) {
      this.T = THROWN * own;
      this.hold = 0;
      const u = left.body.velocity,
        fast = Math.hypot(u.x, u.z);
      this.tumble = { roll: fast > ROLLS ? 2 * Math.PI : 0, way: fast > ROLLS ? Math.atan2(-u.x, -u.z) : left.yaw, along: 0, side: -1, aside: left.seats[F.seat]?.style === 'pillion' ? -0.9 : 0 };
    }
  }

  // A whole load of them goes over the lorry's sides one after the other, not all in
  // the same instant: he waits for those of his side who began just before him.
  _inTurn(seat) {
    const v = this.other,
      side = (o) => Math.sign(v.model.root.worldToLocal(v.seatPos(o, _p, 'hip')).x);
    const his = side(seat);
    const all = (v.climbers ??= []).filter((o) => o !== this && o.other === v && o.t < o.T && o.t < JUST);
    const n = Math.min(5, all.filter((o) => side(o.from.seat) === his).length);
    v.climbers = [...all, this];
    this.hold = n * IN_TURN;
    this.T *= 1 + 0.04 * n;
  }

  // He ran up to it, or it still rolled as he left it: he does not stop dead to be
  // lifted into the saddle or out of it, but goes on as he went, less and less.
  _goesOn(base) {
    const F = this.from,
      W = this.was;
    if (!W.on || !(W.dt > 0) || this.tumble?.out) return;
    const m = this.m,
      go = base ? (F.vel ??= new THREE.Vector3()) : this.put.go;
    go.copy(m.root.position).sub(W.at).divideScalar(W.dt).setY(0);
    if (base) {
      const u = base.body.velocity; // (seen from what he is on now)
      go.set(go.x - u.x, 0, go.z - u.z).clampLength(0, GOES_MOST);
    } else go.clampLength(0, FLIES_MOST);
    if (this.tumble || !m.pose.q[B.hips]) return;
    F.on = true;
    F.swing ??= SWINGS.map(() => new THREE.Vector3());
    SWINGS.forEach((b, i) => {
      const q = _q.copy(W.q[i]).invert().multiply(m.pose.q[b]);
      if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      F.swing[i].set(q.x, q.y, q.z).multiplyScalar(2 / W.dt).clampLength(0, SWING_MOST);
    });
  }

  _killed(s) {
    const v = this.v;
    const out = this.clear;
    this.put.on = false;
    this.clear = this.late = null;
    if (!v && !this.T) return; // (on his feet: he falls where he stands)
    this.push.set(s.body.vx, 0, s.body.vz);
    if (out) {
      this.t = this.T = 0;
      this.push.set(0, 0, 0);
      return this._letGo();
    }
    // Still in his seat? (Thrown out of it and killed by that, he falls from where
    // he is; so does one who was killed getting in or out.)
    const b = s.body;
    const sits = v && !this.T && !v.fallen && s.deathTime < 1 && v.seatPos(this.seat, _p, 'hip').distanceTo(_p2.set(b.x, b.y, b.z)) < 0.9;
    this.t = this.T = 0;
    if (!sits) return this._letGo();
    const style = v.seats[this.seat]?.style;
    const x = v.worldToModel(v.seatPos(this.seat, _p, 'hip'), _p2).x;
    // Over his own side of it, unless a wall, a tree or another machine is there.
    const own = v.isBike ? (style === 'sidecar' ? 1 : -1) : x < 0 ? -1 : 1;
    const to = (d) => (v.isBike ? x + d * (style === 'sidecar' && d < 0 ? 2 * BESIDE : BESIDE) : d * (v.def.dims[0] / 2 + CLEAR));
    const root = v.model.root,
      a = v.seatPos(this.seat, new THREE.Vector3(), 'hip');
    // (With as much room again as he needs to come to rest in.)
    const free = (d) => {
      const b = _q3.set(to(d) + d * 0.75, 0.75, root.worldToLocal(_p.copy(a)).z).applyMatrix4(root.matrixWorld);
      return clearWay(v.world, a, b, 0.2, v);
    };
    const side = free(own) || !free(-own) ? own : -own;
    if (cab(v, this.seat)) (v.swings ??= [0, 0])[side < 0 ? 0 : 1] = SLUMP + TUMBLE;
    // (A full lorry blown up: its men went over the side like one man, all in a row.)
    const fall = v.def.id !== 'opel_blitz' || cab(v, this.seat) ? OWN_FALL[0] : OWN_FALL[(this.seat + 1) % OWN_FALL.length];
    this.dying = { v, seat: this.seat, t: 0, side, to: to(side), tight: !free(side), pace: 1 / (1 + fall[0]), turn: fall[1] };
  }

  // From here on he is a loose body (actors/soldierRagdoll.js), which wants him
  // upright on his root: the same pose, seen from a root below his hips.
  _letGo() {
    const m = this.m,
      pose = m.pose,
      root = m.root;
    const D = this.dying;
    this.dying = null;
    const hips = _p.copy(pose.hips).applyQuaternion(root.quaternion).add(root.position);
    const yaw = _e.setFromQuaternion(root.quaternion).y;
    _q2.copy(root.quaternion); // (as he was)
    const was = _p2.copy(root.position);
    root.position.set(hips.x, hips.y - 0.9, hips.z);
    root.rotation.set(0, yaw, 0);
    _q.copy(root.quaternion).invert().multiply(_q2); // his old root, seen from the new one
    was.sub(root.position).applyQuaternion(_e2q(-yaw));
    pose.hips.applyQuaternion(_q).add(was);
    pose.q[B.hips].premultiply(_q);
    const G = m.arms.G;
    G.p.applyQuaternion(_q).add(was);
    G.q.premultiply(_q);
    m.mp.fk(pose);
    root.updateMatrixWorld(true);
    this.fell = { at: root.position.clone(), yaw, first: true, out: null };
    if (D) {
      const b = D.v.body;
      const out = new THREE.Vector3(D.side, 0, 0).applyQuaternion(b.quaternion);
      this.fell.out = out;
      this.push.set(b.velocity.x, 0, b.velocity.z).multiplyScalar(0.8).addScaledVector(out, D.tight ? 0 : FALL);
    }
  }

  // The loose body's own start: how fast he goes, in his own space, and which way
  // he was hit.
  falls(st) {
    const F = this.fell;
    this.m.root.position.copy(F.at);
    st.yaw = undefined;
    if (!F.first) return;
    F.first = false;
    _p.copy(this.push).applyQuaternion(_e2q(-F.yaw));
    st.localVelX = _p.x;
    st.localVelZ = _p.z;
    st.deathT = 0;
    if (F.out) st.hitDir = { x: F.out.x, z: F.out.z };
  }

  // At the end of his pose.
  apply(anim, pose) {
    this._foldLegs();
    this._onBack();
    if (this.dying) return this._sink(pose);
    const m = this.m,
      root = m.root;
    if (this.put.on) this._steady(root);
    if (!(this.t < this.T)) return this._lateArm(pose);
    const F = this.from,
      k = smooth(this.t / this.T);
    const r = this.base?.model.root;
    if (r) {
      const way = _e2q(_e.setFromQuaternion(r.quaternion).y);
      _p.copy(F.at).applyQuaternion(way).add(r.position).sub(root.position);
      _q.copy(way).multiply(F.way);
      this._turns(_e.setFromQuaternion(root.quaternion).y - _e.setFromQuaternion(r.quaternion).y);
    } else {
      if (F.fresh) F.at.sub(root.position).add(this.put.off);
      this._turns(_e.setFromQuaternion(root.quaternion).y);
      // (Bent low to reach a foot still where he sat, he sprang up as it came along.)
      const by = pose.hips.y - F.high,
        most = UP_FAST * this.put.step;
      if (!F.fresh && Math.abs(by) > most) pose.hips.y = F.high + Math.sign(by) * most;
      F.high = pose.hips.y;
      // (And his legs straighten with them, or his feet went through the ground.)
      LEGS.forEach((b, i) => {
        const was = (F.legs ??= LEGS.map(() => new THREE.Quaternion()))[i];
        const goes = (F.leg ??= LEGS.map(() => new THREE.Vector3()))[i];
        if (F.fresh) return void (was.copy(pose.q[b]), goes.set(0, 0, 0));
        // (Nor do they start, stop or turn about at once: a foot that was still
        // behind when the next step began leapt after it. There when he is.)
        const dt = this.put.step;
        if (!(dt > 0)) return void pose.q[b].copy(was);
        follow(was, goes, pose.q[b], LEG_FAST, LEG_GOES, dt);
        const rest = (this.T - this.t) / (this.was.pace || 1);
        if (rest < LEG_ENDS) was.slerp(pose.q[b], Math.min(1, dt / Math.max(rest, dt)));
        pose.q[b].copy(was);
      });
      _p.copy(F.at);
      _q.copy(F.way);
    }
    if (F.fresh && _p.length() > (this.clear ? 2.5 : 1) * FAR) return void (this.t = this.T = 0);
    F.fresh = false;
    if (this.tumble) {
      // Over the ground: his pose alone goes, his root is where he comes up.
      const W = this.tumble;
      W.dt = this.put.step;
      const inv = _q2.copy(root.quaternion).invert();
      if (W.way !== undefined) W.along = W.way - _e.setFromQuaternion(root.quaternion).y;
      // (Only over on his side: away from the machine.)
      if (!W.roll && !W.known) (W.known = true), (W.side = _p.x * Math.cos(W.way) - _p.z * Math.sin(W.way) > 0 ? -1 : 1);
      m.arms.fingersAt[0][4] = m.arms.fingersAt[1][4] = 9; // (as _fingers)
      if (W.out) {
        root.updateMatrixWorld(true);
        W.out.go(this.t, this.T, W.dt, root, pose.hips, F.q[B.hips]);
        this.T = W.out.T;
        _p.copy(W.out.off);
        _q.copy(W.out.way);
      } else _p.applyQuaternion(inv), _q.premultiply(inv);
      tumblePose(m, pose, F, _p, _q, this.t / this.T, W);
      root.updateMatrixWorld(true);
      return;
    }
    if (this.rise === null) this._way(pose, _p);
    const lies = F.armed && m.arms.info && this._lies(F, r);
    const off = 1 - k;
    root.position.addScaledVector(_p, off);
    const u = this.t / this.T,
      on = F.on ? this.T * u * (1 - u) * (1 - u) : 0; // (so far on, for each m/s)
    if (on && r) root.position.addScaledVector(F.vel, on);
    const over = F.over ? this._over(F, _p, off, pose) : 0;
    if (!over) root.position.y += this.rise * Math.sin(Math.PI * k);
    // (Through the middle of the cab's door, not through the post behind it.)
    if (F.cab) root.position.add(_p2.set(0, -0.08, CAB_AHEAD).multiplyScalar(Math.sin(Math.PI * k)).applyQuaternion(this.other.model.root.quaternion));
    // (Round to where he faces the way he began to turn, though that should come
    // to more than half a turn: the shorter way would then be the other, and he
    // was turned right round from one frame to the next.)
    const by = r ? _e.setFromQuaternion(r.quaternion).y : 0;
    _q.premultiply(_e2q(-F.yaw - by));
    _q.slerp(_q4.copy(root.quaternion).premultiply(_e2q(-F.now - by)), k);
    root.quaternion.copy(_e2q(by + F.yaw + F.turn * k)).multiply(_q);
    const carried = F.armed && m.arms.info;
    if (carried) {
      for (const [a, i] of HANDS) {
        const H = F.held[i];
        this._hold(H.to, m.arms.G, m.mp, a + 2);
        H.takes = onIt(m, H.to.p);
      }
      if (lies) F.carry.still(m.arms, m.mp);
      else F.carry.aim(m.arms, m.gun, F, pose, m.mp, k, F.held, REACH);
    }
    for (let i = 0; i < F.q.length; i++) {
      const at = on ? SWINGS.indexOf(i) : -1;
      let from = F.q[i];
      if (at >= 0) {
        const w = F.swing[at],
          a = w.length() * on;
        from = _q.copy(from);
        if (a > 1e-4) from.multiply(_q2.setFromAxisAngle(_p2.copy(w).normalize(), a));
      }
      // (An arm that has far to turn goes by way of hanging down: nearly half a turn
      // straight over went the one way round in one frame and the other in the next. So
      // does a hand, by way of straight on: a wrist does not turn right round.)
      const arm = ARMS.indexOf(i);
      if (arm >= 0) {
        if (!F.round) F.by[arm] = pose.q[i].angleTo(from) > FAR_ROUND[arm];
        if (F.by[arm]) {
          _q4.copy(from).slerp(NONE, k);
          pose.q[i].slerp(NONE, off).slerp(_q4, off);
          continue;
        }
      }
      pose.q[i].slerp(from, off);
    }
    F.round = true;
    this._fingers(pose, F, k);
    pose.hips.lerp(F.hips, off);
    if (F.cab) {
      const duck = _q.setFromAxisAngle(AX, -(0.2) * Math.sin(Math.PI * k));
      for (const b of [B.spine, B.chest, B.neck]) pose.q[b].multiply(duck);
    }
    m.mp.fk(pose);
    if (over > 0) this._bend(F, pose, over);
    if (over > 0 && F.over.floor) this._outOfBoat(F, pose, r ? off : k);
    else if (over > 0 && F.over.swing) this._offSaddle(F, pose, r ? off : k);
    if (F.cab) this._stepsOver(pose, this.other, smooth(clamp01(5 * Math.min(u, 1 - u))));
    // (His gun goes from the one place to the other by itself: in his hands at
    // both ends it stays by them.)
    if (carried) {
      const down = lies && (r ? k > 1 - PICKED : k < PICKED);
      // (Off a saddle it is round before his leg is over.)
      F.carry.take(m.arms, m.mp, lies ? (r ? 0 : 1) : F.over?.swing && !r ? Math.min(1, 1.25 * k) : k);
      m.arms.holderOut = 'seat';
      const free = lies ? 0 : Math.min(1, 5 * (1 - k));
      m.arms.G.p.addScaledVector(F.aside, free);
      if (F.cab && !lies) this._throughDoor(F, r ? 1 - u : u);
      if (!lies && (F.over || F.cab)) this._offHim(F, Math.min(1, 5 * k, free));
      if (F.over?.roof && !lies) this._underRoof(m.arms, root, free);
      this._hands(pose, F, k, down);
      if (free) this._offArms(F.aside);
      if (down) _m.compose(root.position, root.quaternion, ONE).invert().multiply(lies).decompose(m.arms.G.p, m.arms.G.q, _p);
    }
    root.updateMatrixWorld(true);
  }

  // Nor does his gun go through his back or his head as he bends: it is moved off him,
  // a little more or less each frame.
  _offHim(F, all) {
    const { arms, gun, mp } = this.m,
      off = F.clear,
      chest = mp.q[B.chest],
      turn = _q3.copy(off).applyQuaternion(chest).multiplyScalar(0.8);
    outOfHim(arms.info, gun, arms.G, mp, turn).clampLength(0, F.cab ? 0.35 : 0.15).applyQuaternion(_q.copy(chest).invert());
    if (F.cab) {
      // (There he carries it close by himself: as fast as it takes, but never at once.)
      const go = (F.clears ??= new THREE.Vector3()),
        dt = this.was.dt || 0,
        c = _p2.copy(off).sub(turn),
        f = DOOR[F.seat].f,
        g = _side.copy(go).addScaledVector(c, f),
        e = Math.exp(-f * dt);
      go.addScaledVector(g, -f * dt).multiplyScalar(e);
      off.copy(turn).add(c.addScaledVector(g, dt).multiplyScalar(e));
    } else off.add(turn.sub(off).clampLength(0, OFF_FAST * this.was.dt));
    arms.G.p.addScaledVector(_q3.copy(off).applyQuaternion(chest), all);
  }

  // Under the canvas of a car he keeps his gun below it: its upper end came out
  // through it as he stood it up by his seat.
  _underRoof(arms, root, free) {
    const r = this.other.model.root,
      a = arms.info.anchors;
    root.updateMatrixWorld(true);
    _m2.copy(r.matrixWorld).invert().multiply(root.matrixWorld);
    let up = 0;
    for (const end of [a.muzzle, a.shoulder || a.gripR]) {
      arms.G.point(end, _p2).applyMatrix4(_m2);
      up = Math.max(up, (_p2.y - CANVAS) * smooth(clamp01((0.8 - Math.abs(_p2.x)) / 0.15)) * smooth(clamp01((_p2.z + 0.6) / 0.25)));
    }
    if (up > 0) arms.G.p.addScaledVector(_p2.set(0, -up * free, 0).applyQuaternion(_q.copy(root.quaternion).invert().multiply(r.quaternion)), 1);
  }

  // Through the door of the lorry's cab his gun goes lengthwise, in front of him:
  // it stood upright beside him, and went out through the door post and the roof.
  // (o: how far out of it he is, 0 to 1.)
  _throughDoor(F, o) {
    const C = DOOR[F.seat],
      { arms, root } = this.m,
      { G } = arms,
      a = arms.info.anchors,
      w = smooth(clamp01((o - C.a) / C.b)) * (1 - smooth(clamp01((o - C.c) / C.d)));
    if (w <= 0) return;
    root.updateMatrixWorld(true);
    // (All of it as the cab has it.)
    const car = this.other.model.root;
    _m2.copy(car.matrixWorld).invert().multiply(root.matrixWorld);
    const end = G.point(a.muzzle, _p).applyMatrix4(_m2),
      butt = G.point(a.shoulder || a.gripR, _p2).applyMatrix4(_m2),
      mid = _q3.copy(end).add(butt).multiplyScalar(0.5),
      along = end.sub(butt).normalize();
    // (The barrel first on the driver's side, the butt on the other: as he will hold it.)
    _q.slerpQuaternions(NONE, _q2.setFromUnitVectors(along, _side.set(-1, C.t, C.s).normalize()), w);
    const to = _goal.set(mid.x, C.y, C.z).sub(mid).multiplyScalar(w);
    // (Back in his own space.)
    _m2.invert();
    _q4.setFromRotationMatrix(_m2);
    mid.applyMatrix4(_m2);
    to.applyQuaternion(_q4);
    _q.premultiply(_q4).multiply(_q4.invert());
    G.p.sub(mid).applyQuaternion(_q).add(mid).add(to);
    G.q.premultiply(_q);
    // (And no further off than the hand that keeps hold of it can reach.)
    let most = 0.02;
    _along.set(0, 0, 0);
    for (const [arm, i] of HANDS) {
      const H = F.held[i];
      if (H.on + H.takes < 1.5) continue;
      const far = _side.copy(H.on > H.takes ? H.was.p : H.to.p).applyQuaternion(G.q).add(G.p).sub(this.m.mp.p[arm]),
        d = far.length();
      if (d - C.r > most) (most = d - C.r), _along.copy(far).multiplyScalar(-most / d);
    }
    G.p.addScaledVector(_along, w);
  }

  // A machine gun's bipod, in a seat, on his back and on the way there: its legs
  // folded back along the barrel, as no man would carry it in there with them open
  // (they stood out through the windscreen, and from his back into the next man).
  _foldLegs() {
    const foot = this.m.arms?.info?.outline?.foot;
    if (!foot) return;
    const goes = this.t < this.T,
      u = this.t / this.T;
    let by = this.dying || (this.v && !this.clear) ? 1 : 0;
    if (this.v && this.m.anim.sit?.laid) return;
    if (goes && this.base) by = smooth(u);
    else if (goes && !this.dying) by = 1 - smooth(this.tumble ? clamp01((u - 0.85) / 0.15) : u); // (thrown off, he opens them only as he gets up)
    if (by > 0) foot.part.quaternion.slerp(_q.copy(foot.rest).multiply(_q2.setFromAxisAngle(AX, -FOLDS)), by);
  }

  // Riding, his gun hangs against his own back, or the pack on it.
  _onBack() {
    const m = this.m,
      { arms } = m;
    if (!this.v || arms?.holderOut !== 'sling') return;
    const L = (this.lies ??= {}),
      how = m.anim.rider?.how,
      own = m.anim.rider?.slung || null;
    if (L.how !== how || L.own !== own || L.info !== arms.info) (L.how = how), (L.own = own), (L.info = arms.info), (L.out = toBack(m));
    arms.G.p.addScaledVector(_p.set(0, 0, 1).applyQuaternion(m.mp.q[B.chest]), L.out);
  }

  // Which way round he turns from how he stood to how he will (yaw, each frame:
  // seen from the machine he goes to, if there is one).
  _turns(yaw) {
    const F = this.from;
    if (F.fresh) {
      F.yaw = _e.setFromQuaternion(F.way).y;
      F.turn = wrap(yaw - F.yaw);
    } else F.turn += wrap(yaw - F.now);
    F.now = yaw;
  }

  // On his feet beside it: where the game puts him at once (online his place is
  // guessed ahead from the way he came off, and then put right by up to a meter) he
  // is brought in a moment, and he turns no faster than a man can.
  _steady(root) {
    const P = this.put,
      dt = P.dt,
      yaw = _e.setFromQuaternion(root.quaternion).y;
    P.dt = 0;
    P.step = dt;
    if (P.first) P.off.copy(P.go).multiplyScalar(dt); // (he does not stop as he lets go of it)
    else if (dt > 0) {
      // His own way goes on through every sudden change of it, and he comes back to
      // where the game has him from there. (One frame's leap is two such changes.)
      _p.copy(root.position).sub(P.at);
      const x = _p.x / dt,
        z = _p.z / dt,
        most1 = this.clear ? 1.3 * RUN + PUT / dt : SUDDEN;
      if (Math.hypot(x - P.vx, z - P.vz) > most1) (P.go.x -= x - P.vx), (P.go.z -= z - P.vz);
      P.vx = x;
      P.vz = z;
      if (Math.abs(_p.y) > PUT + 0.1) P.off.y -= _p.y;
      _p.copy(P.go).addScaledVector(P.off, PUT_RATE); // (as a soft spring, that does not swing past)
      const e = Math.exp(-PUT_RATE * dt);
      P.off.addScaledVector(_p, dt).multiplyScalar(e);
      P.go.addScaledVector(_p, -PUT_RATE * dt).multiplyScalar(e);
      if (P.off.length() > FAR) P.off.set(0, 0, 0), P.go.set(0, 0, 0);
      // (Not into a wall.)
      const w = this.other?.world;
      if (w && P.off.length() > 0.1) {
        _p2.copy(root.position).add(P.off).y += 0.9;
        if (!roomAt(w, _p2, 0.18, this.other)) P.off.multiplyScalar(IN_WALL), P.go.multiplyScalar(IN_WALL);
      }
      const by = wrap(yaw - P.yaw),
        most = TURN_FAST * dt;
      if (Math.abs(by) > most) P.turn = wrap(P.turn - by + Math.sign(by) * most);
      const still = P.off.length() < 0.005 && P.go.length() < 0.1;
      const over = P.turn - (P.keep || 0);
      P.turn -= Math.sign(over) * Math.min(Math.abs(over), most, Math.abs(over) * (1 - Math.exp(-12 * dt)) + 0.002);
      if (still) P.off.set(0, 0, 0), P.go.set(0, 0, 0);
      if (!(this.t < this.T) && !P.turn && still) P.on = false;
    }
    P.first = false;
    P.at.copy(root.position);
    P.yaw = yaw;
    if (!P.turn && !P.off.lengthSq()) return;
    root.position.add(P.off);
    // (Written upright: the soldier's own pose changes only the turn in it.)
    if (P.turn) root.rotation.set(0, yaw + P.turn, 0);
    root.updateMatrixWorld(true);
  }

  // Where his gun lies (in the world), if that is out of his reach. (Before his root
  // is moved to where he is on his way.)
  _lies(F, base) {
    if (!base) return F.lay && _m2.multiplyMatrices(this.other.model.root.matrixWorld, F.lay);
    const { arms, mp, root } = this.m;
    if (arms.G.point(arms.info.anchors.gripR, _p2).distanceTo(mp.p[B.chest]) <= LIES) return null;
    return _m2.compose(root.position, root.quaternion, ONE).multiply(_m.compose(arms.G.p, arms.G.q, ONE));
  }

  // A hand as the gun g has it.
  _hold(out, g, mp, hand) {
    _q3.copy(mp.p[hand]).sub(g.p);
    _q.copy(g.q).invert();
    out.p.copy(_q3.applyQuaternion(_q));
    out.q.copy(_q).multiply(mp.q[hand]);
  }

  // His gun is on its way: the hand that had hold of it keeps it for the first of
  // it, the one that will have it takes it as soon as he can reach it, and one that
  // does both never lets go. (It went through the air by itself, a PTRD too.)
  // (down: it is not in his hands, but lies out of his reach.)
  _hands(pose, F, k, down) {
    const { arms, mp } = this.m,
      G = arms.G,
      dt = this.was.dt,
      rest = Math.max((this.T - this.t) / (this.was.pace || 1), 1e-4),
      ends = (late, fast) => (late > Math.max(0, rest - dt) * fast ? Math.min(1, dt / rest) : 0); // (not to be made up at that pace)
    for (const [a, i] of HANDS) {
      const H = F.held[i],
        on = H.on,
        takes = H.takes;
      // (One he takes off it halfway, to run with it in one hand, comes off it like any other.)
      if (on + takes < 0.01 && !(H.seen === F.held.n - 1 && H.w > 0.01)) continue;
      const by = clamp01((takes * k) / (on * (1 - k) + takes * k || 1));
      if (on + takes >= 0.01) {
        H.at.p.lerpVectors(H.was.p, H.to.p, by);
        H.at.q.slerpQuaternions(H.was.q, H.to.q, by);
      }
      // (It lets go before he is there: it takes a moment.)
      let w = down ? 0 : holds(on, takes, takes > on ? k : Math.min(1, k + EARLY));
      const to = _q3.copy(H.at.p).applyQuaternion(G.q).add(G.p);
      const d = to.distanceTo(mp.p[a]);
      // (Not behind his back.)
      const behind = _p2.copy(to).sub(mp.p[B.chest]).applyQuaternion(_q.copy(mp.q[B.chest]).invert()).z;
      w *= (1 - smooth(clamp01((d - REACH) / 0.2))) * smooth(clamp01((d - FOLDED) / 0.2)) * (1 - smooth(clamp01(behind / 0.2)));
      // (One that lets go of it does not go up over his head with it first: it was late
      // back down at his side.)
      if (on > takes) w *= 1 - (1 - takes) * smooth(clamp01((_p2.copy(to).sub(mp.p[a]).applyQuaternion(_q).y - UP_TO) / 0.25));
      // (Its reach comes and goes as the gun swings by: never at once.)
      if (F.held.dt === undefined) (H.w = w), (H.go = 0);
      else {
        const e = Math.exp(-GRABS * dt),
          c = H.go + GRABS * (H.w - w);
        H.go = (H.go - GRABS * c * dt) * e;
        H.w = w = clamp01(w + (H.w - w + c * dt) * e);
      }
      if (on > takes) w = Math.min(w, smooth(clamp01((1 - k) / 0.6)) + takes); // (and off it for good before he is there)
      if (w < 0.01 && !H.bent) {
        // (As he is posed: from there it goes on when it takes hold.)
        const now = _p2.copy(mp.p[a + 2]).sub(mp.p[B.chest]).applyQuaternion(_q.copy(mp.q[B.chest]).invert());
        if (H.seen === F.held.n - 1) H.moved.subVectors(now, H.last);
        else H.moved.set(0, 0, 0);
        H.last.copy(now);
        H.seen = F.held.n;
        this._seen(H.at0.copy(now), mp.q[B.chest]);
        continue;
      }
      const hand = a + 2;
      _q4.copy(G.q).multiply(H.at.q);
      _q4.slerpQuaternions(mp.q[hand], _q4, w);
      to.lerpVectors(mp.p[hand], to, w);
      const some = Math.min(1, 6 * w, 6 * (1 - k)); // (none of it where he ends)
      this._offGun(to, mp.p[a + 1], some);
      // (Nor so near his shoulder that his elbow has nowhere to go but right round.)
      const near = _p2.copy(to).sub(mp.p[a]),
        far = near.length();
      if (far < CLOSE && w >= 0.01) to.addScaledVector(near, ((CLOSE - far) * some) / Math.max(far, 0.02));
      // (Nor out to a straight arm at once: near that his elbow flies in as he bends it.)
      const long = 0.49;
      if (far > long && w >= 0.01) to.addScaledVector(near, ((long + (REACH - long) * (1 - Math.exp((long - far) / (REACH - long))) - far) * some) / far);
      // (No faster than a hand goes, seen from his chest: his gun may swing round
      // him faster.)
      const chest = mp.q[B.chest],
        now = to.sub(mp.p[B.chest]).applyQuaternion(_q.copy(chest).invert());
      if (H.seen === F.held.n - 1) {
        // (Nor does it start, stop or turn about at once.)
        const goes = _side.copy(now);
        const by = _p2.copy(now).sub(H.last),
          d = by.length(),
          most = Math.min(d, (HAND_FAST[0] - HAND_FAST[1] * Math.sin(Math.PI * k)) * dt, Math.sqrt(2 * HAND_GOES * d) * dt);
        if (d > 1e-6) by.multiplyScalar(most / d);
        const change = by.sub(H.moved),
          c = change.length() / (HAND_GOES * dt * dt);
        if (c > 1) change.divideScalar(c);
        now.copy(H.last).add(H.moved.add(change));
        // (And as all of him is on his way too, both together no faster than that.)
        const from = this._seen(_goal.copy(H.last), chest),
          full = this._seen(_along.copy(now), chest).sub(from),
          // (But if he goes that fast himself, his hand does not stay behind for it.)
          most1 = Math.max(ALL_FAST, from.sub(H.at0).length() / dt + OWN_FAST) * dt;
        if (_at.copy(from).add(full).length() > most1) {
          // (So much of its own way as leaves it at that.)
          const A = full.lengthSq(),
            half = from.dot(full),
            D = half * half - A * (from.lengthSq() - most1 * most1),
            f = A > 1e-9 ? Math.max(0, Math.min(1, (-half + Math.sqrt(Math.max(0, D))) / A)) : 1;
          H.moved.multiplyScalar(f);
          now.copy(H.last).add(H.moved);
        }
        // (But there when he is: what is left of it in even steps over the last of the way.)
        now.lerp(goes, ends(now.distanceTo(goes), LATE[0]));
        // (Nor past his shoulder too near it, the short way between two places: his
        // elbow had to whip round.)
        const from0 = _at.copy(mp.p[a]).sub(mp.p[B.chest]).applyQuaternion(_q.copy(chest).invert());
        const by1 = _p2.copy(now).sub(from0),
          near1 = by1.length(),
          room = Math.min(PASSES, mp.p[hand].distanceTo(mp.p[a]));
        if (near1 < room && near1 > 0.02) now.addScaledVector(by1, (room - near1) / near1);
        H.moved.subVectors(now, H.last);
        H.late = now.distanceTo(goes);
      } else H.moved.set(0, 0, 0);
      H.seen = F.held.n;
      H.last.copy(now);
      this._seen(H.at0.copy(now), chest);
      to.applyQuaternion(chest).add(mp.p[B.chest]);
      // (His elbow to the side it was on, round to where it would be no faster than an
      // elbow goes, and there when he is.)
      const goal = _goal.copy(to),
        along = _along.copy(to).sub(mp.p[a]).normalize(),
        posed = _q3.copy(mp.p[hand]).sub(mp.p[a]).normalize(),
        // (Out to the side it is posed to, turned as the line of his arm is: taken
        // straight from where his elbow was, it leapt over as his hand went past it.)
        pole = _p2.copy(mp.p[a + 1]).sub(mp.p[a]).projectOnPlane(posed).applyQuaternion(_q.setFromUnitVectors(posed, along));
      if (pole.lengthSq() < 1e-6) pole.set(a === B.upperArmL ? -1 : 1, -1, 0.5).applyQuaternion(chest).projectOnPlane(along);
      pole.normalize();
      if (!H.bent) (H.bent = true), (H.spin = 0), H.elbow.copy(pole).applyQuaternion(_q.copy(chest).invert());
      if (w >= 0.01) this._clears(pole, along, mp.p[a], goal, Math.min(1, 6 * (1 - k)));
      const was = _elbow.copy(H.elbow).applyQuaternion(chest).projectOnPlane(along);
      if (was.lengthSq() > 1e-4) {
        was.normalize();
        const far = Math.atan2(_side.crossVectors(was, pole).dot(along), was.dot(pole)),
          left = Math.abs(far),
          fast = Math.max(Math.min(left / dt || 0, Math.sqrt(2 * ELBOW_GOES * left), ELBOW_FAST), left / Math.max(dt, rest, 1e-4)),
          more = Math.sign(far) * fast - H.spin,
          most = ELBOW_GOES * dt;
        H.spin += Math.max(-most, Math.min(most, more));
        const go = H.spin * dt + (far - H.spin * dt) * ends(Math.abs(far - H.spin * dt), LATE[1]);
        if (w < 0.01 && Math.abs(far - go) < 0.03 && H.late < 0.01) H.bent = false;
        else if (left > 1e-3 || Math.abs(go) > 1e-3) pole.copy(was.applyAxisAngle(along, go));
      }
      if (H.bent) H.elbow.copy(pole).applyQuaternion(_q.copy(chest).invert());
      solveTwoBone(pose, mp, a, a + 1, goal, pole, 0.985);
      _q.copy(mp.q[a + 1]).invert().multiply(_q4);
      const turn = 2 * Math.acos(Math.min(1, Math.abs(_q.w)));
      if (turn > BENT) _q4.copy(mp.q[a + 1]).multiply(_q.slerp(NONE, 1 - BENT / turn));
      setModelRotation(pose, mp, hand, _q4);
    }
    F.held.dt = dt;
    F.held.n++;
    mp.fk(pose);
    HANDS.forEach(([a, i]) => {
      const L = ((this.late ??= [])[i] ??= { q: [0, 1, 2].map(() => new THREE.Quaternion()), by: [0, 1, 2].map(() => new THREE.Quaternion()), left: 0, fresh: true });
      L.q.forEach((q, j) => q.copy(pose.q[a + j]));
      L.left = F.held[i].takes < 0.5 && F.held[i].w > 0.05 ? LATE_ARM : 0;
      L.fresh = true;
    });
  }

  // A hand he took off his gun just as he was there (off at a run, the gun in the
  // other hand): it comes to where it swings from where it was, not at once.
  _lateArm(pose) {
    if (!this.late?.some((L) => L.left > 0)) return;
    for (const [a, i] of HANDS) {
      const L = this.late[i];
      if (!(L.left > 0)) continue;
      L.left -= this.was.dt || 0;
      const k = smooth(clamp01(L.left / LATE_ARM));
      for (let j = 0; j < 3; j++) {
        const q = pose.q[a + j];
        if (L.fresh) L.by[j].copy(q).invert().multiply(L.q[j]);
        q.multiply(_q.copy(NONE).slerp(L.by[j], k));
      }
      L.fresh = false;
    }
    this.m.mp.fk(pose);
  }

  // On its way to his gun or from it his hand goes past it, not through it: to is
  // moved out until his forearm by the wrist is clear. (elbow: where that is.)
  _offGun(to, elbow, all) {
    const { info, G } = this.m.arms,
      gun = this.m.gun;
    _q.copy(G.q).invert();
    for (let n = 0; n < 2; n++) {
      const at = _p2.lerpVectors(to, elbow, 0.2).sub(G.p).applyQuaternion(_q),
        d = nearSkin(info, gun, at, WRIST);
      if (d >= WRIST) return;
      const by = WRIST + 0.02;
      _side.set(nearSkin(info, gun, _elbow.copy(at).setX(at.x + 0.01), by) - d, nearSkin(info, gun, _elbow.copy(at).setY(at.y + 0.01), by) - d, nearSkin(info, gun, _elbow.copy(at).setZ(at.z + 0.01), by) - d);
      if (_side.lengthSq() < 1e-8) return;
      to.addScaledVector(_side.normalize().applyQuaternion(G.q), (WRIST - d) * all);
    }
  }

  // His elbow is turned about the line from his shoulder to his hand, as little as
  // clears his arm of his gun.
  _clears(pole, along, from, to, all) {
    const { info, G } = this.m.arms,
      d = Math.min(from.distanceTo(to), 0.985 * (LEN.upperArm + LEN.forearm)),
      up = (LEN.upperArm ** 2 + d * d - LEN.forearm ** 2) / (2 * d),
      out = Math.sqrt(Math.max(0, LEN.upperArm ** 2 - up * up));
    _q.copy(G.q).invert();
    let best = Infinity,
      turn = 0;
    for (const by of SWINGS_BY) {
      _elbow.copy(pole).applyAxisAngle(along, by).multiplyScalar(out).addScaledVector(along, up).add(from);
      let bad = 0.012 * Math.abs(by);
      for (const [a, , t, r] of ARM_AT) {
        _side.lerpVectors(a ? _elbow : from, a ? to : _elbow, t).sub(G.p).applyQuaternion(_q);
        bad += r - nearSkin(info, this.m.gun, _side, r);
      }
      if (bad < best) (best = bad), (turn = by);
      if (bad < 0.01 + 0.012 * Math.abs(by)) break;
    }
    if (turn) pole.applyAxisAngle(along, turn * all);
  }

  // And his gun keeps off his arms as it goes: how far it is moved aside for that
  // (out), a little more or less each frame.
  _offArms(out) {
    const { arms, gun, mp } = this.m,
      { info, G } = arms;
    _q.copy(G.q).invert();
    let most = 0;
    for (const [a] of HANDS)
      for (const [from, to, t, r] of ARM_AT) {
        const at = _p2.lerpVectors(mp.p[a + from], mp.p[a + to], t).sub(G.p).applyQuaternion(_q),
          d = nearSkin(info, gun, at, r - most);
        if (r - d <= most) continue;
        most = r - d;
        _side.copy(at);
        _goal.set(d, 0, 0);
      }
    out.multiplyScalar(1 - ASIDE[1]);
    if (!most) return;
    const d = _goal.x,
      by = d + 0.02;
    _goal.set(d - nearSkin(info, gun, _elbow.copy(_side).setX(_side.x + 0.01), by), d - nearSkin(info, gun, _elbow.copy(_side).setY(_side.y + 0.01), by), d - nearSkin(info, gun, _elbow.copy(_side).setZ(_side.z + 0.01), by));
    if (_goal.lengthSq() > 1e-8) out.addScaledVector(_goal.normalize().applyQuaternion(G.q), Math.min(most, 0.04) * ASIDE[0]).clampLength(0, ASIDE[2]);
  }

  // A place seen from his chest, as it is seen from the machine he goes to (or, out
  // of one, from the ground).
  _seen(p, chest) {
    const { root, mp } = this.m,
      on = this.base?.model.root;
    p.applyQuaternion(chest).add(mp.p[B.chest]).applyQuaternion(root.quaternion).add(root.position);
    return on ? p.sub(on.position).applyQuaternion(_q2.copy(on.quaternion).invert()) : p;
  }

  // His fingers let go of the one thing before they close on the next: going
  // straight from round a thick grip to a fist the thumb went through the others.
  // (And they are worked out again from the start in the next frame: his arms
  // take them to be as they left them, and they jumped when they next moved.)
  _fingers(pose, F, k) {
    const open = 0.75 * Math.sin(Math.PI * k);
    // (Loosely bent, as a hand hangs that holds nothing, not stretched out flat.)
    const loose = (LOOSE ??= [1, -1].flatMap((side) => fingers(side, 0.25, 0.2, 0.1, 0)));
    FINGERS.forEach((b, i) => {
      const turn = pose.q[b].angleTo(F.q[b]) / Math.max(0.05, k); // (what is left of the way back, for all of it)
      pose.q[b].slerp(loose[i], open * Math.min(1, turn));
    });
    const at = this.m.arms.fingersAt;
    at[0][4] = at[1][4] = 9;
  }

  // Over the side of an open car: he is highest just as he is over it (or, under a
  // canvas roof, goes in by the opening of it). How near that he is comes back (0 to
  // 1), and his root is put there. d: from where he will be to where he was.
  _over(F, d, off, pose) {
    const v = this.other,
      r = v.model.root,
      O = F.over,
      root = this.m.root;
    const way = _q3v.copy(d).applyQuaternion(_q2.copy(r.quaternion).invert()),
      // (Where he is with nothing added, seen from the car.)
      now = _p2.copy(root.position).sub(r.position).applyQuaternion(_q2);
    // (Where he goes over it is settled as he starts: one who ran on at once was past
    // it before he was drawn over it, and came down in one frame.)
    if (F.goesOver === undefined) {
      const end = now.x - way.x * off, // (where he will be,
        was = end + way.x; // and was)
      const side = Math.abs(was) > Math.abs(end) ? Math.sign(was) : Math.sign(end),
        a = end * side,
        b = was * side;
      F.goesOver = !(Math.max(a, b) < O.side || Math.min(a, b) > O.side || Math.min(a, b) < -0.1);
      F.side = side;
      // (Never all of it near the one end: his legs had to whip up and down.)
      (F.ground ??= new THREE.Vector3()).copy(now).addScaledVector(way, (Math.abs(was) > Math.abs(end) ? 1 : 0) - off);
      F.strays = 0;
      F.far = Math.hypot(way.x, way.z);
      F.mid = O.half ?? Math.min(0.65, Math.max(0.3, (O.side - a) / (b - a)));
    }
    if (!F.goesOver) return 0;
    // (Off at a run before he is down: his legs are his own again as he goes.)
    if (!this.base) F.strays = Math.max(F.strays, Math.hypot(now.x - way.x * off - F.ground.x, now.z - way.z * off - F.ground.z));
    const at = F.mid,
      near = clamp01(off < at ? off / at : (1 - off) / (1 - at)),
      f = (1 - Math.cos(Math.PI * near)) / 2;
    // (So high that he sits on the edge as he goes over it, and no higher.)
    const hips = now.y + pose.hips.y * (1 - off) + F.hips.y * off;
    if (f <= 0) return 1e-6;
    if (O.door !== undefined && F.seat > 1) now.z += (O.door - now.z) * smooth(Math.min(1, 1.3 * near)); // (at the opening before he is in it, and until he is through)
    F.up = O.rise ?? Math.max(0, O.tops[F.seat] + SITS - (hips - way.y * (off - at)));
    now.y += Math.max(F.up, O.roof || this.rise === LIFT ? 0 : this.rise) * smooth(Math.min(1, 1.3 * near));
    root.position.copy(now.applyQuaternion(r.quaternion)).add(r.position);
    return f;
  }
  // And bends in over it, his knees up, the one leg ahead of the other.
  _bend(F, pose, f) {
    const { mp, root } = this.m,
      r = this.other.model.root;
    // (The car's way ahead, seen from him: round that he bends, to the inside.)
    const ax = _side.set(0, 0, 1).applyQuaternion(r.quaternion).applyQuaternion(_q.copy(root.quaternion).invert());
    // (Facing out he ducks forward too: bent to the inside he lay back and looked at the sky.)
    const by = F.side * F.over.bends[F.seat] * f;
    if (!F.over.swing && ax.x * by > 0) ax.x = -ax.x;
    for (const [b, part] of BENDS) {
      _q4.setFromAxisAngle(ax, by * part).multiply(mp.q[b]);
      setModelRotation(pose, mp, b, _q4); // (all round one axis: each may start from how he was)
    }
    const swings = F.over.swing && (F.side > 0 ? B.thighL : B.thighR);
    for (const th of F.over.floor ? [] : [B.thighL, B.thighR]) {
      if (swings) {
        // (Off a saddle his far leg goes out and back over it, nearly level.)
        if (th !== swings) continue;
        const [out, down, back, knee] = F.over.swing;
        _side.set(th === B.thighL ? -out : out, -down, back).normalize();
        _q4.setFromUnitVectors(DOWN, _side).multiply(_q.setFromAxisAngle(AY, th === B.thighL ? 0.6 : -0.6));
        setModelRotation(pose, mp, th, _q.copy(mp.q[th]).slerp(_q4, f));
        pose.q[th + 1].slerp(_q.setFromAxisAngle(AX, -knee), f);
        pose.q[th + 2].slerp(NONE, 0.7 * f);
        continue;
      }
      const up = f * KNEES_UP[(th === B.thighL) === F.side > 0 ? 0 : 1]; // (more the leg that is in first)
      pose.q[th].multiply(_q.setFromAxisAngle(AX, up));
      pose.q[th + 1].multiply(_q.setFromAxisAngle(AX, -1.3 * up));
    }
    mp.fk(pose);
  }

  // Out of a sidecar he stands up on its floor and steps over its edge, the leg on that
  // side first, and gets in the same way back: he rose out of it as he sat, both feet
  // in the air. (o: how far out of it he is, 0 to 1. F.over.floor: how high his
  // ankles are as he stands in it and how high they go over its edge, how far ahead
  // of his seat, and how far out he sits.)
  _outOfBoat(F, pose, o) {
    const { mp, root } = this.m,
      car = this.other.model.root,
      [low, high, ahead, seat] = F.over.floor,
      all = smooth(clamp01(Math.min(o, 1 - o) / 0.25)) * stays(F);
    if (all <= 0) return;
    root.updateMatrixWorld(true);
    _sm.copy(car.matrixWorld).invert().multiply(root.matrixWorld);
    const to = _m2.copy(_sm).invert(),
      right = _sa.set(1, 0, 0).transformDirection(_sm),
      foot = _sp.copy(F.ground).applyMatrix4(car.matrixWorld);
    foot.y = this.other.world?.hf ? this.other.world.hf.getHeight(foot.x, foot.z) : foot.y;
    const ground = foot.applyMatrix4(_m.copy(car.matrixWorld).invert()).y + STANDS;
    for (const th of [B.thighL, B.thighR]) {
      const s = th === B.thighL ? -1 : 1,
        [a, b] = s === F.side ? STEPS_OUT[0] : STEPS_OUT[1],
        u = clamp01((o - a) / (b - a)),
        g = smooth(u);
      const goal = _sg.set(seat * F.side + (F.ground.x - seat * F.side) * g, 0, ahead + (F.ground.z - ahead) * g).addScaledVector(right, 0.1 * s);
      goal.y = u <= 0 ? low : low + (ground - low) * g + (high - Math.max(low, ground)) * smooth(Math.min(1, u / 0.42)) * (1 - smooth(clamp01((u - 0.5) / 0.5)));
      this._footTo(pose, th, goal.applyMatrix4(to), all);
    }
  }

  // Off a saddle the near foot comes down from its rest to the road first, and he stands
  // on it while the other leg swings over; then it takes a short step to where he
  // stands. (Getting on, the same way back. It hung in the air by its rest the whole way.)
  _offSaddle(F, pose, o) {
    const { mp, root } = this.m,
      car = this.other.model.root,
      s = F.side,
      th = s > 0 ? B.thighR : B.thighL;
    root.updateMatrixWorld(true);
    _sm.copy(car.matrixWorld).invert().multiply(root.matrixWorld);
    const goal = _sg.copy(mp.p[th + 2]).applyMatrix4(_sm),
      foot = _sp.copy(F.ground).applyMatrix4(car.matrixWorld),
      right = _sa.set(1, 0, 0).transformDirection(_sm);
    if (this.other.world?.hf) foot.y = this.other.world.hf.getHeight(foot.x, foot.z);
    foot.applyMatrix4(_m.copy(car.matrixWorld).invert());
    const end = foot.x + 0.1 * s * right.x,
      by = s * Math.min(Math.abs(end), BY_WHEEL),
      // (One who comes from further off, or goes further, takes longer over it.)
      long = Math.max(1, (Math.max(F.far, Math.abs(end)) - BY_WHEEL) / STEP),
      takes = Math.min(0.85, (STEPS_OFF[1] - STEPS_OFF[0]) * long),
      step = smooth(clamp01((o - STEPS_OFF[1] + takes) / takes)),
      all = smooth(clamp01(o / STANDS_BY)) * smooth(clamp01((1 - o) / (0.1 * long * long))) * stays(F);
    if (all <= 0) return;
    goal.set(by + (end - by) * step, foot.y + STANDS + 0.08 * Math.sin(Math.PI * step), goal.z);
    this._footTo(pose, th, goal.applyMatrix4(_m2.copy(_sm).invert()), all, 0.9, 0.7);
  }

  // One leg to where its ankle goes (in his own space), all: how much of the way.
  // (long: how much of the leg he uses before it gives; toe: that foot stands on its
  // toes as far as it stays off the ground.)
  _footTo(pose, th, goal, all, long = 0.88, toe = 0) {
    const { mp } = this.m;
    goal.lerpVectors(mp.p[th + 2], goal, all);
    // (Not out to a straight leg at once: near that his knee snaps.)
    const far = _sb.copy(goal).sub(mp.p[th]),
      l = far.length(),
      leg = LEN.thigh + LEN.shin,
      most = long * leg,
      gives = (0.98 - long) * leg;
    let off = 0;
    if (l > most) {
      off = l - most - gives * (1 - Math.exp((most - l) / gives));
      goal.addScaledVector(far, (-all * off) / l);
    }
    _sq.copy(mp.q[th + 2]);
    // (His knee turns from where it points to where it will as the foot goes, not at once.)
    const knee = _sp.set((th === B.thighL ? -1 : 1) * 0.15, 0.5, -1).normalize().applyQuaternion(mp.q[B.hips]);
    const line = _sb.copy(mp.p[th + 2]).sub(mp.p[th]).normalize(),
      was = _sk.copy(mp.p[th + 1]).sub(mp.p[th]);
    was.addScaledVector(line, -was.dot(line));
    if (was.lengthSq() > 1e-6) knee.lerp(was.normalize(), 1 - all);
    solveTwoBone(pose, mp, th, th + 1, goal, knee);
    setModelRotation(pose, mp, th + 2, _sq.slerp(_sr.copy(mp.q[th + 1]), 0.35 * all));
    if (toe) pose.q[th + 2].multiply(_sq.setFromAxisAngle(AX, -all * Math.min(toe, off / 0.13)));
    mp.fk(pose, th, th + 2);
  }

  // In or out of the lorry's cab their feet go over its floor, the door sill and the
  // running board, not through them: each leg bends as much as that takes. (He is on
  // his way already, his root too.)
  _stepsOver(pose, v, k) {
    const { mp, root } = this.m,
      car = v.model.root;
    root.updateMatrixWorld(true);
    _sm.copy(car.matrixWorld).invert().multiply(root.matrixWorld);
    // (Not into one that lies on its side.)
    const up = _sa.set(0, 1, 0).applyQuaternion(car.quaternion),
      stands = k * clamp01((up.y - 0.8) * 10);
    if (!stands) return;
    up.applyQuaternion(_sr.copy(root.quaternion).invert());
    for (const th of [B.thighL, B.thighR]) {
      const s = th === B.thighL ? -1 : 1;
      let lift = 0;
      for (const [x, y, z, r] of SOLE) {
        mp.point(th + 2, _sb.set(s * x, y, z), _sp).applyMatrix4(_sm);
        const out = Math.abs(_sp.x);
        // (The sill, the floor inside and the board outside, one running into the next:
        // his foot goes over an edge, it does not jump up it.)
        const top = STEP_LOW + STEP_SILL * smooth(clamp01((1.2 - out) / 0.17));
        lift = Math.max(lift, Math.min(MOST_UP, top + r - _sp.y) * smooth(clamp01((STEP_UP - out) / (STEP_UP - 1.1))));
      }
      // (As a foot is lifted: never at once.)
      const H = ((this.lifts ??= [])[s > 0 ? 1 : 0] ??= { at: 0, go: 0 }),
        dt = this.was.dt || 0,
        c = H.go + LIFTS * (H.at - lift),
        e = Math.exp(-LIFTS * dt);
      H.go = (H.go - LIFTS * c * dt) * e;
      H.at = lift = Math.max(0, lift + (H.at - lift + c * dt) * e);
      if ((lift *= stands) < 1e-3) continue;
      _sq.copy(mp.q[th + 2]);
      const goal = _sg.copy(mp.p[th + 2]).addScaledVector(up, lift),
        // (His knee goes up and ahead of him.)
        pole = _sp.set(s * 0.15, 0.5, -1).applyQuaternion(mp.q[B.hips]);
      solveTwoBone(pose, mp, th, th + 1, goal, pole);
      setModelRotation(pose, mp, th + 2, _sq);
      mp.fk(pose, th, th + 2);
    }
  }

  // How high he has to climb: over the machine if he goes across it, over a wall
  // or round nothing else if there is one between. (d: from where he will be to
  // where he was.)
  _way(pose, d) {
    this.rise = LIFT;
    const v = this.other;
    if (!v?.world || v.def.kind === 'tracked') return;
    const b = _q3.copy(pose.hips).applyQuaternion(this.m.root.quaternion).add(this.m.root.position),
      a = b.clone().add(d);
    const xa = v.worldToModel(a, new THREE.Vector3()).x,
      xb = v.worldToModel(b, new THREE.Vector3()).x;
    const least = !v.isBike && xa * xb < 0 && Math.max(Math.abs(xa), Math.abs(xb)) > v.def.dims[0] / 2 ? 0.55 : LIFT;
    this.rise = riseFor(v.world, a, b, least, v);
  }

  // Killed in his seat: his head and back go forward, his arms drop, and he goes
  // over the side of the machine.
  _sink(pose) {
    const D = this.dying,
      m = this.m,
      root = m.root;
    const k = smooth(clamp01(D.t / SLUMP)),
      u = clamp01((D.t - SLUMP) / TUMBLE);
    if (u > 0 && !D.seen) root.updateMatrixWorld(true), (D.seen = root.matrixWorld.clone()); // (as he sat)
    // (His gun on his back goes with it, and so does a short one he held: it
    // stood in the air where his hands had been. A long one would go through the car.)
    const { arms, mp } = m,
      slung = (arms.holderOut === 'sling' || (arms.holderOut === 'seat' && D.seat && !m.anim.sit?.laid && short(arms.info?.anchors))) && arms.info ? seenFrom(arms.G, mp.p[B.chest], mp.q[B.chest], (D.gun ??= new Xf())) : null;
    const over = _q.setFromAxisAngle(AZ, -D.side * 0.16 * k).multiply(_q2.setFromAxisAngle(AX, -0.2 * k));
    for (const b of [B.spine, B.chest, B.neck, B.head]) pose.q[b].multiply(over);
    for (const a of [B.upperArmL, B.upperArmR]) for (let i = 0; i < 3; i++) pose.q[a + i].slerp(NONE, 0.75 * k);
    if (u > 0) {
      const v = D.v,
        r = v.model.root;
      _q.copy(r.quaternion).invert();
      const at = _p.copy(root.position).sub(r.position).applyQuaternion(_q);
      const go = u * u * (2 - u);
      const O = v.isBike ? null : cab(v, D.seat) ? CABIN : wayOver(v, D.seat),
        behind = O?.roof && O !== CABIN && D.seat > 1; // (behind the opening: first along to it)
      at.x += (D.to - at.x) * (behind ? go ** 2.5 : go);
      // (Out of a sidecar over the edge of the boat, and past its wheel.)
      const boat = v.seats[D.seat]?.style === 'sidecar';
      // (And over the side of a car, or under its canvas by the opening in front.)
      if (O?.roof && (O === CABIN || D.seat > 1)) at.z += 1.15 * (O.door - at.z) * smooth(Math.min(1, 1.6 * u));
      at.y += (O === CABIN ? -0.15 : O?.roof ? 0.12 : O ? 0.4 : boat ? 0.36 : 0.3) * Math.sin(Math.PI * Math.min(1, u * 1.1)) * (v.isBike && !boat ? 0.2 : 1);
      if (v.isBike) at.y -= boat ? 0.15 * go ** 3 : 0.4 * go;
      root.position.copy(at.applyQuaternion(r.quaternion)).add(r.position);
      // (Rolling over his shoulder on that side.)
      root.quaternion.premultiply(_q.copy(r.quaternion).multiply(_q2.setFromAxisAngle(AZ, -D.side * 0.9 * go)).multiply(_q2.setFromAxisAngle(AY, D.turn * go)).multiply(_q2.copy(r.quaternion).invert()));
      for (const b of [B.thighL, B.thighR]) pose.q[b].slerp(NONE, 0.45 * u);
      for (const b of [B.thighL + 1, B.thighR + 1]) pose.q[b].slerp(NONE, 0.35 * u);
    }
    mp.fk(pose);
    if (u > 0 && cab(D.v, D.seat)) this._stepsOver(pose, D.v, clamp01(8 * u));
    if (slung) {
      arms.G.p.copy(slung.p).applyQuaternion(mp.q[B.chest]).add(mp.p[B.chest]);
      arms.G.q.copy(mp.q[B.chest]).multiply(slung.q);
      if (arms.holderOut === 'seat') arms.G.p.y -= 0.06 * k;
      // (Let go of on its end it would stand on the road for a while; on the back
      // of a rider who falls beside it, too.)
      if (u > 0) {
        const up = _g.set(0, 1, 0).applyQuaternion(_gq.copy(root.quaternion).invert()),
          d = _p2.set(0, 0, -1).applyQuaternion(arms.G.q),
          steep = d.dot(up);
        if (Math.abs(steep) > LEVEL) {
          const mid = _mid.copy(arms.info.anchors.gripR),
            at = _p.copy(mid).applyQuaternion(arms.G.q).add(arms.G.p);
          const to = _side.copy(d).addScaledVector(up, -steep).normalize().multiplyScalar(Math.sqrt(1 - LEVEL * LEVEL)).addScaledVector(up, Math.sign(steep) * LEVEL);
          arms.G.q.premultiply(_gq.setFromUnitVectors(d, to).slerp(NONE, 1 - smooth(u)));
          arms.G.p.copy(at).sub(mid.applyQuaternion(arms.G.q));
        }
      }
    } else if (u > 0 && !D.v.isBike && arms.info && (arms.gunVisible ?? true)) this._gunOver(u);
    // (His gun beside him, not through him, as he sinks down on it and as he goes
    // over the side: moved off him no faster than so much, and forwards first, or a
    // long one was caught between his back and his legs.)
    if (arms.info && m.gun && (arms.gunVisible ?? true)) {
      const by = (D.by ??= new THREE.Vector3());
      outOfHim(arms.info, m.gun, arms.G, mp, _g.copy(by).multiplyScalar(0.96).add(_p2.set(D.side * 0.02, 0, -0.04).multiplyScalar(u > 0 ? 1 - u : 0))).clampLength(0, 0.65);
      by.add(_g.sub(by).clampLength(0, 0.08));
      arms.G.p.add(by);
    }
    root.updateMatrixWorld(true);
    if (!(u > 0)) return;
    // (No part of him goes into the ground.)
    settle(m, pose);
  }
  // A long gun of one killed in a car goes over the side with him, and tips over
  // as it does: it stood on its end in the air, and then on the road beside him,
  // for a second or more. u: how far over the side he is.
  _gunOver(u) {
    const D = this.dying,
      { arms, root } = this.m,
      a = arms.info.anchors,
      G = arms.G,
      car = D.v.model.root;
    root.updateMatrixWorld(true);
    const mid = _mid.copy(a.muzzle).add(a.shoulder || a.gripR).multiplyScalar(0.5);
    let L = D.lays;
    if (!L) {
      // (Its middle and how it lay, in the car, as he began to go.)
      L = D.lays = { at: new THREE.Vector3(), way: new THREE.Quaternion(), to: new THREE.Quaternion() };
      _gm.copy(car.matrixWorld).invert().multiply(D.seen);
      L.at.copy(mid).applyQuaternion(G.q).add(G.p).applyMatrix4(_gm);
      L.way.setFromRotationMatrix(_gm).multiply(G.q);
      const d = _g.set(0, 0, -1).applyQuaternion(L.way);
      const steep = Math.abs(d.y);
      L.to.copy(L.way);
      if (steep > LEVEL) {
        _p.set(D.side * Math.sqrt(1 - LEVEL * LEVEL), Math.sign(d.y) * LEVEL, 0);
        L.to.premultiply(_gq.setFromUnitVectors(d, _p));
      }
    }
    const O = cab(D.v, D.seat) ? CABIN : wayOver(D.v, D.seat),
      go = smooth(Math.min(1, 1.5 * u)),
      out = u * u * (2 - u);
    _p.copy(L.at);
    _p.x += (D.to - _p.x) * (O?.roof && O !== CABIN && D.seat > 1 ? out ** 2.5 : out);
    // (By the opening, if there is a roof over him.)
    _p.z += ((O?.roof ? O.door : L.at.z) - _p.z) * smooth(Math.min(1, 1.1 * u));
    const top = O ? O.tops?.[D.seat] : 1.62; // (or the side of the lorry's bed)
    if (!O?.roof) _p.y += Math.max(0, top + OVER_SILL - _p.y) * Math.sin(Math.PI * u) ** 0.7;
    _gq.copy(L.way).slerp(L.to, go);
    // (Back in his own space.)
    _gm.copy(root.matrixWorld).invert().multiply(car.matrixWorld);
    G.q.setFromRotationMatrix(_gm).multiply(_gq);
    G.p.copy(_p.applyMatrix4(_gm)).sub(mid.applyQuaternion(G.q));
  }
}
// The heel and the ball of a foot (as he stands: out, up, back; how thick), and how
// high the way into the lorry's cab is, from its middle out to so far (m).
const SOLE = [[0.1, 0.05, 0.045, 0.05], [0.104, 0.04, -0.165, 0.04]],
  STEP_LOW = 0.9,
  STEP_SILL = 0.095,
  MOST_UP = .5,
  STEP_UP = 2.1,
  LIFTS = 60; // (1/s: how fast a foot follows)
const _sm = new THREE.Matrix4(),
  [_sa, _sg, _sp, _sb, _sk] = [0, 0, 0, 0, 0].map(() => new THREE.Vector3()),
  [_sq, _sr] = [0, 0].map(() => new THREE.Quaternion());
const LEVEL = 0.35, // (how steep it lies at the most as it is let go: the sine)
  OVER_SILL = 0.22; // (m: how high over the side its middle goes)

const _g = new THREE.Vector3(),
  _mid = new THREE.Vector3(),
  _gq = new THREE.Quaternion(),
  _gm = new THREE.Matrix4();
// The driver and his mate in the lorry's cab: in and out by its doors.
const cab = (v, seat) => v?.def.id === 'opel_blitz' && seat < 2;
const OPEN = 0.3, // (s: how long he keeps the door open)
  CAB_AHEAD = -0.15; // (m)
const CABIN = { roof: true, door: -0.49 }; // (killed there: where along it he falls out)
const short = (a) => a && (a.shoulder || a.gripR).z - a.muzzle.z < 0.85;
const stays = (F) => 1 - smooth(clamp01(F.strays / 0.5));
const STANDS = 0.1, // (his ankles, over the ground, m)
  STEPS_OUT = [[0.12, 0.72], [0.32, 0.96]], // (when each foot goes over the edge, of the way)
  STANDS_BY = 0.4, // (by when the near foot is off its rest and on the road, off a saddle)
  STEPS_OFF = [0.6, 0.95], // (and when it takes its step)
  STEP = 0.65, // (m: up to how long a one it takes in that)
  BY_WHEEL = 0.45; // (m: how far out it stands till then)
// A gun's way through the cab's door, for each of its two seats, fitted over all guns: when it turns
// into that way and out of it (a and c, over b and d of the way), which way it lies
// (up by t and back by s for each 1 across), how high and how far back its middle is (y, z, m), how far
// from his shoulder a hand can hold it (r, m) and how fast it is moved off him (f, 1/s).
const DOOR = [
  { a: 0, b: 0.382, c: 0.623, d: 0.422, t: 0.748, s: -0.029, y: 1.517, z: -0.801, r: 0.477, f: 42 },
  { a: 0.016, b: 0.436, c: 0.613, d: 0.414, t: 0.988, s: -0.233, y: 1.306, z: -0.859, r: 0.581, f: 32 },
];
const TURNS_ASIDE = 0.6; // (rad)
const _q3 = new THREE.Vector3();
const _qy = new THREE.Quaternion(),
  _ey = new THREE.Euler();
const _e2q = (yaw) => _qy.setFromEuler(_ey.set(0, yaw, 0));
