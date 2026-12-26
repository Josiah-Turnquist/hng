// Getting into a vehicle and out of it, changing seats, and being killed in one,
// as it is seen: a man's body moves from how he was last drawn to where he now
// belongs, in place of being there from one frame to the next. Drawn only (his hit
// zones follow the drawn body, as always): the game has him in or out at once.
//
// The soldier's view (game/soldierView.js) keeps a Mount for each man and tells it
// every frame what he is in (watch); his pose is changed at the end of the
// soldier's own (actors/soldierAnim.js head).
import * as THREE from 'three';
import { B } from '../actors/soldierRig.js';
import { Xf } from '../actors/soldierArms.js';

const EASE = 0.45, // getting in, out or over to another seat takes this long (s)
  THROWN = 0.9, // coming to his feet from a machine lying on its side
  LIFT = 0.1; // how far he comes up on the way, over the sill (m)
const SLUMP = 0.28, // killed: he sinks forward for so long (s),
  TUMBLE = 0.34, // and then goes over the side
  CLEAR = 0.45, // how far beyond it he is let fall (m),
  BESIDE = 0.75, // and from a saddle or a sidecar
  FALL = 0.9; // how fast he goes out (m/s)
const FAR = 4; // (further than this he did not walk there: he was put there)
const LOOK = 0.35, // how far a rider's head turns into a bend, for each rad/s of turn,
  LOOK_MOST = 0.5; // and the most it does (rad)

const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const AX = new THREE.Vector3(1, 0, 0),
  AZ = new THREE.Vector3(0, 0, 1),
  ONE = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3(),
  _p2 = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _e = new THREE.Euler(0, 0, 0, 'YXZ'),
  _m = new THREE.Matrix4();
const NONE = new THREE.Quaternion();

// How fast a vehicle turns (rad/s, + to the left).
const turning = (v) => (v.isBike || v._puppet ? v.yawRate : v.body.angular.y) || 0;

export class Mount {
  constructor(model) {
    this.m = model;
    this.known = false; // whether he was drawn, last frame, as v and seat have him
    this.v = null;
    this.seat = -1;
    this.t = this.T = 0; // the move under way, how far along it is and how long it takes (s)
    this.base = null; // the vehicle he goes into (null: out of one)
    this.from = null; // how he was at its start
    this.dying = null; // killed in his seat, and not out of it yet
    this.fell = null; // where he was let fall (his root)
    this.tank = false; // he is in a tank,
    this.inside = false; // and was killed there: he stays in it
    this.look = 0; // his head's turn into the bend (rad, + to the left)
    this.push = new THREE.Vector3(); // how he goes out (m/s, in the world)
  }

  // He is not drawn: when he is again, he is simply where he is.
  forget() {
    this.known = false;
    this.t = this.T = 0;
    this.look = 0;
  }

  // Each frame, before he is posed (the model still as last drawn).
  watch(s, dt) {
    const v = s.vehicle;
    if (!s.alive) {
      if (this.tank) this.inside = true;
      else if (this.known) {
        this.known = false;
        this._killed(s);
      } else if (this.dying && (this.dying.t += dt) >= SLUMP + TUMBLE) this._letGo();
      return;
    }
    this.dying = this.fell = null;
    this.inside = false;
    this.tank = v?.def.kind === 'tracked';
    if (this.known && (v !== this.v || s.seat !== this.seat)) this._start(v, this.v);
    this.known = true;
    this.v = v;
    this.seat = s.seat;
    if (this.t < this.T && (this.t += dt) >= this.T) this.t = this.T = 0;
    // Where the road goes: he who drives looks into the turn, and so, less, do
    // those behind him, who else look about.
    let look = 0;
    if (v && v.def.kind !== 'tracked') {
      const drives = s.seat === 0;
      look = Math.max(-LOOK_MOST, Math.min(LOOK_MOST, turning(v) * LOOK));
      if (!drives) look = (v.isBike ? look * 0.7 : 0) + (v.mg && v.seats[s.seat]?.style === 'sidecar' ? 0 : this.m.anim._glance());
    }
    if (v || this.look) {
      this.look += (look - this.look) * (1 - Math.exp(-5 * dt));
      if (!v && Math.abs(this.look) < 1e-3) this.look = 0;
    }
  }

  // A move from how he is drawn now. Into a vehicle, or over to another seat: from
  // where he was beside it, which goes with it if it is under way. Out of one: he
  // is left behind with whatever way he has on (base null: F.at is then how far he
  // was from where he now stands, worked out as he is first drawn there).
  _start(base, left) {
    const m = this.m,
      F = (this.from ??= { q: m.pose.q.map((q) => q.clone()), hips: new THREE.Vector3(), at: new THREE.Vector3(), way: new THREE.Quaternion(), gun: new Xf(), armed: false });
    m.pose.q.forEach((q, i) => F.q[i].copy(q));
    F.hips.copy(m.pose.hips);
    F.at.copy(m.root.position);
    F.way.copy(m.root.quaternion);
    F.fresh = true;
    if (base) {
      const r = base.model.root;
      _q.copy(r.quaternion).invert();
      F.at.sub(r.position).applyQuaternion(_q);
      F.way.premultiply(_q);
    }
    F.armed = !!m.gun?.visible;
    if (F.armed) {
      _m.compose(m.root.position, m.root.quaternion, ONE).invert().multiply(m.gun.matrixWorld);
      _m.decompose(F.gun.p, F.gun.q, _p);
    }
    this.base = base;
    this.t = 0;
    this.T = (base || left)?.fallen ? THROWN : EASE;
  }

  _killed(s) {
    const v = this.v;
    if (!v && !this.T) return; // (on his feet: he falls where he stands)
    this.push.set(s.body.vx, 0, s.body.vz);
    // Still in his seat? (Thrown out of it and killed by that, he falls from where
    // he is; so does one who was killed getting in or out.)
    const b = s.body;
    const sits = v && !this.T && !v.fallen && s.deathTime < 1 && v.seatPos(this.seat, _p, 'hip').distanceTo(_p2.set(b.x, b.y, b.z)) < 0.9;
    this.t = this.T = 0;
    if (!sits) return this._letGo();
    const style = v.seats[this.seat]?.style;
    const x = v.worldToModel(v.seatPos(this.seat, _p, 'hip'), _p2).x;
    const side = v.isBike ? (style === 'sidecar' ? 1 : -1) : x < 0 ? -1 : 1;
    this.dying = { v, seat: this.seat, t: 0, side, to: v.isBike ? x + side * BESIDE : side * (v.def.dims[0] / 2 + CLEAR) };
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
      this.push.set(b.velocity.x, 0, b.velocity.z).multiplyScalar(0.8).addScaledVector(out, FALL);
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
    if (this.dying) return this._sink(pose);
    if (!(this.t < this.T)) return;
    const m = this.m,
      root = m.root,
      F = this.from,
      k = smooth(this.t / this.T);
    const r = this.base?.model.root;
    if (r) {
      _p.copy(F.at).applyQuaternion(r.quaternion).add(r.position).sub(root.position);
      _q.copy(r.quaternion).multiply(F.way);
    } else {
      if (F.fresh) F.at.sub(root.position);
      _p.copy(F.at);
      _q.copy(F.way);
    }
    if (F.fresh && _p.length() > FAR) return void (this.t = this.T = 0);
    F.fresh = false;
    const off = 1 - k;
    root.position.addScaledVector(_p, off);
    root.position.y += LIFT * Math.sin(Math.PI * k);
    root.quaternion.slerp(_q, off);
    for (let i = 0; i < F.q.length; i++) pose.q[i].slerp(F.q[i], off);
    pose.hips.lerp(F.hips, off);
    // (His gun goes from the one place to the other by itself: in his hands at
    // both ends it stays by them.)
    if (F.armed && m.arms.info) {
      m.arms.G.lerp(F.gun, off);
      m.arms.holderOut = 'seat';
    }
    m.mp.fk(pose);
    root.updateMatrixWorld(true);
  }

  // Killed in his seat: his head and back go forward, his arms drop, and he goes
  // over the side of the machine.
  _sink(pose) {
    const D = this.dying,
      m = this.m,
      root = m.root;
    const k = smooth(clamp01(D.t / SLUMP)),
      u = clamp01((D.t - SLUMP) / TUMBLE);
    const over = _q.setFromAxisAngle(AZ, -D.side * 0.16 * k).multiply(_q2.setFromAxisAngle(AX, -0.2 * k));
    for (const b of [B.spine, B.chest, B.neck, B.head]) pose.q[b].multiply(over);
    for (const a of [B.upperArmL, B.upperArmR]) for (let i = 0; i < 3; i++) pose.q[a + i].slerp(NONE, 0.75 * k);
    if (u > 0) {
      const v = D.v,
        r = v.model.root;
      _q.copy(r.quaternion).invert();
      const at = _p.copy(root.position).sub(r.position).applyQuaternion(_q);
      const go = u * u * (2 - u);
      at.x += (D.to - at.x) * go;
      at.y += 0.3 * Math.sin(Math.PI * Math.min(1, u * 1.1)) * (v.isBike ? 0.2 : 1);
      if (v.isBike) at.y -= 0.4 * go;
      root.position.copy(at.applyQuaternion(r.quaternion)).add(r.position);
      // (Rolling over his shoulder on that side.)
      root.quaternion.premultiply(_q.copy(r.quaternion).multiply(_q2.setFromAxisAngle(AZ, -D.side * 0.9 * go)).multiply(_q2.copy(r.quaternion).invert()));
      for (const b of [B.thighL, B.thighR]) pose.q[b].slerp(NONE, 0.45 * u);
      for (const b of [B.thighL + 1, B.thighR + 1]) pose.q[b].slerp(NONE, 0.35 * u);
    }
    m.mp.fk(pose);
    root.updateMatrixWorld(true);
    if (!(u > 0)) return;
    // (No part of him goes into the ground.)
    let low = 0;
    for (const b of [B.footL, B.footR, B.thighL + 1, B.thighR + 1, B.handL, B.handR]) {
      const p = _p.copy(m.mp.p[b]).applyMatrix4(root.matrixWorld);
      low = Math.max(low, (m._groundFn?.(p.x, p.z) ?? -Infinity) + 0.09 - p.y);
    }
    if (low > 0) {
      root.position.y += low;
      root.updateMatrixWorld(true);
    }
  }
}

const _qy = new THREE.Quaternion(),
  _ey = new THREE.Euler();
const _e2q = (yaw) => _qy.setFromEuler(_ey.set(0, yaw, 0));
