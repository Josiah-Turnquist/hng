// The room a man has for his gun: a wall, a bank or a tree close in front of him,
// as others see him. His gun was drawn straight into it. Now he draws it back
// along its own line, the butt under his arm, and, when he neither aims nor
// fires, carries the muzzle up or down out of the way.
//
// Only what is drawn: where bullets start and go is worked out elsewhere
// (game/player.js, ai/bot.js), and the player's own view has its own way
// (weapons/viewmodel.js).
//
//   const r = new Room((x0, y0, z0, x1, y1, z1, list) => ...boxes there);
//   model.setRoom(r);
//
// What stands round him is picked out once and kept until he has moved on, so
// that a man in the open costs one look now and then; at a wall it is one line
// a frame against the few boxes near him.
import * as THREE from 'three';

const REACH = 1.5, // m: further than any gun held out
  KEEP = 0.4, // m: he may move this far before the boxes are picked anew,
  AGE = 30, // or this many frames
  LOW = 0.35; // m: what is lower than this over his feet he stands on

export class Room {
  constructor(query) {
    this.query = query;
    this.boxes = [];
    this.x = Infinity;
    this.y = this.z = this.age = 0;
    // What the last line met: how far along it, and which way that side faces.
    this.t = 0;
    this.n = new THREE.Vector3();
  }

  // Is there anything within reach of a man whose feet are here?
  near(x, y, z) {
    if (this.age-- > 0 && (y - this.y) ** 2 < 0.04 && (x - this.x) ** 2 + (z - this.z) ** 2 < KEEP * KEEP) return this.boxes.length > 0;
    this.x = x;
    this.y = y;
    this.z = z;
    this.age = AGE;
    const r = REACH + KEEP,
      B = this.boxes;
    this.query(x - r, y + LOW, z - r, x + r, y + 2.2, z + r, B);
    let n = 0;
    // (Leaves are no wall, and neither is a vehicle, which moves.)
    for (const b of B) if (!(b.flags & 32) && !b.owner?.body && b.maxY > y + LOW) B[n++] = b;
    B.length = n;
    return n > 0;
  }

  // Along a line from o (d: 1 m long) no further than most: true if it meets something.
  along(o, d, most) {
    let best = most,
      hit = null,
      face = 0,
      sign = 0;
    for (const b of this.boxes) {
      if (b.enabled === false) continue;
      const px = o.x - b.cx, py = o.y - b.cy, pz = o.z - b.cz;
      let t0 = -Infinity, t1 = Infinity, f = 0, s = 0;
      for (let i = 0; i < 3; i++) {
        const a = i === 0 ? b.ax : i === 1 ? b.ay : b.az,
          h = i === 0 ? b.hx : i === 1 ? b.hy : b.hz;
        const p = px * a[0] + py * a[1] + pz * a[2],
          v = d.x * a[0] + d.y * a[1] + d.z * a[2];
        if (v < 1e-9 && v > -1e-9) {
          if (p > h || p < -h) t1 = -Infinity;
          continue;
        }
        const near = (v > 0 ? -h - p : h - p) / v,
          far = (v > 0 ? h - p : -h - p) / v;
        if (near > t0) (t0 = near), (f = i), (s = v > 0 ? -1 : 1);
        if (far < t1) t1 = far;
      }
      // (Not what he is inside of already: he leans on it, or it is over him.)
      if (t0 > t1 || t0 < 0 || t0 >= best) continue;
      best = t0;
      hit = b;
      face = f;
      sign = s;
    }
    if (!hit) return false;
    this.t = best;
    this.n.fromArray(face === 0 ? hit.ax : face === 1 ? hit.ay : hit.az).multiplyScalar(sign);
    return true;
  }
}

// How far he can draw his gun back (m), by what he holds: until his hand is at
// his ribs, or a tube on his shoulder until the grip is by his chest.
export const BACK = { rifle: 0.28, smg: 0.24, lmg: 0.24, launcher: 0.26, pistol: 0.18 };
// Aiming, a stock goes on back under his arm, his hand past his ribs.
const ARM = { rifle: 0.14, smg: 0.14, lmg: 0.14 };
const SHIELD = 0.06; // (the shield of a Panzerschreck is in front of his face already)
const CLEAR = 0.03, // m: the muzzle stays this far off
  LEAD = 0.2, // s: how long before he gets there he sees to it
  UP = 1.35, // rad: the steepest he carries it, up
  DOWN = 0.85, // and down
  DIP = 0.2; // and how far down he turns it from where he has it: with more to go it goes up
const AHEAD = 0.08; // m: how far a gun with its magazine out to the left goes ahead, turned up
// Where the gun goes besides, drawn all the way back (m: right, up): the butt of
// one at the shoulder under his arm, a pistol to his chest, a tube off his head.
const ASIDE = { rifle: [0.05, -0.13], smg: [0.05, -0.13], lmg: [0.05, -0.13], pistol: [0, -0.14], launcher: [0.05, 0] };

const _o = new THREE.Vector3(),
  _d = new THREE.Vector3(),
  _wo = new THREE.Vector3(),
  _wd = new THREE.Vector3(),
  _c = new THREE.Vector3(),
  _n = new THREE.Vector3(),
  _s = new THREE.Vector3(),
  _t = new THREE.Quaternion();

// What the wall asks of his gun and what he has done of it so far.
export class GunRoom {
  constructor() {
    this.back = this.backV = 0; // m, m/s
    this.tilt = this.tiltV = 0; // rad (up over 0)
    this.way = 0; // 1 up, -1 down, while there is a wall
    this.by = new THREE.Vector3(); // how far his gun was moved in all, not counting its turning
    this.dir = new THREE.Vector3(); // his gun's line last frame, in the world
    this.on = false;
    this.off = new THREE.Vector3(); // and how far his body keeps it out from there,
    this.offTo = new THREE.Vector3(); // and what it is on its way to
    // What the wall asked for when he last looked, and how long until he looks again.
    this.toBack = this.toTilt = 0;
    this.wait = 0; // frames
    this.turn = this.aim = 0; // the same for his own body (soldierArms.js _offWall)
    this.since = 0; // s
    this.free = this.k = -1;
    this.side = new THREE.Vector4(); // the side of the wall, in the world: x, y, z the way it faces, w how far off (0, 0, 0: none)
  }
  clear() {
    this.toBack = this.toTilt = this.wait = 0;
    this.offTo.set(0, 0, 0);
    this.side.set(0, 0, 0, 0);
    this.back = this.backV = this.tilt = this.tiltV = this.way = 0;
    this.by.set(0, 0, 0);
    this.off.set(0, 0, 0);
  }

  // What the wall asks: how far back and how far up or down (toBack, toTilt).
  // True while his gun is being swung round.
  _look(G, room, at, anchors, kind, chest, free, aim, k, speed, crouch, pushed, far, left) {
    let back = 0,
      tilt = 0,
      turns = false;
    const most = far > 0.5 ? SHIELD : left > 0.15 && kind === 'smg' && aim < 0.5 ? 0.1 : BACK[kind] + (ARM[kind] || 0) * aim;
    if (k > 0 && most) {
      // The line of the barrel, from beside him to the muzzle.
      G.point(anchors.muzzle, _o);
      _d.set(0, 0, -1).applyQuaternion(G.q);
      const long = Math.max(0.1, _c.copy(_o).sub(chest).dot(_d));
      _o.addScaledVector(_d, -long);
      _wo.copy(_o).applyMatrix4(at);
      _wd.copy(_d).transformDirection(at);
      const lead = Math.min(0.75, LEAD * speed) * Math.max(0, -_d.z);
      // (Turning, the line as it will be in a moment: he sweeps it round into a
      // tree quicker than he could draw it back.)
      const turning = this.on && this.since > 0 ? _s.copy(_wd).sub(this.dir).multiplyScalar(LEAD / this.since).clampLength(0, 0.8) : null;
      this.dir.copy(_wd);
      this.on = true;
      let met = room.along(_wo, _wd, long + CLEAR + lead);
      turns = !!turning && turning.lengthSq() > 0.0025;
      if (turns) {
        const t = met ? room.t : Infinity;
        if (met) _n.copy(room.n);
        const soon = room.along(_wo, turning.add(_wd).normalize(), long + CLEAR + lead);
        if (met && (!soon || room.t > t)) (room.t = t), room.n.copy(_n);
        met = met || soon;
      }
      if (met) {
        // (Under his arm it is lower too, and so further into a slope.)
        const w = room.n,
          lower = kind === 'launcher' ? 0 : (-ASIDE[kind][1] * aim * Math.max(0, w.y)) / Math.max(0.3, -_wd.dot(w));
        const need = long + CLEAR + lead + lower - room.t;
        back = Math.min(need, most) * k;
        this.side.set(w.x, w.y, w.z, w.dot(_c.copy(_wo).addScaledVector(_wd, room.t)));
        // (What his body pushes it forward again counts: an MG 42 came back out
        // of his belly into the wall.)
        if (free > 0 && need + Math.max(0, pushed.dot(_d)) > most * 0.6) {
          // The side of the wall in the model's space, and how far the place he
          // turns the gun about is from it.
          const e = at.elements;
          _n.set(e[0] * w.x + e[1] * w.y + e[2] * w.z, w.y, e[8] * w.x + e[9] * w.y + e[10] * w.z);
          G.point(anchors.gripR, _c).addScaledVector(_d, -back).add(pushed);
          const reach = G.point(anchors.muzzle, _s).addScaledVector(_d, -back).sub(_c).dot(_d) + CLEAR;
          _s.copy(_o).addScaledVector(_d, room.t);
          // (over 0: he is on this side of it. An MP 34 turned up goes ahead a little: below.)
          const off = -_s.sub(_c).dot(_n) - lead * 0.5 - (left > 0.15 ? AHEAD * Math.max(0, _n.z) : 0);
          const flat = Math.hypot(_d.x, _d.z) || 1e-6,
            now = Math.atan2(_d.y, flat),
            toward = -(_d.x * _n.x + _d.z * _n.z) / flat;
          // (Turned to an angle a the muzzle is reach * R * cos(a + phi) toward
          // the wall: the first angle up and the first down at which that is
          // no more than off.)
          const R = Math.hypot(toward, _n.y) || 1e-6,
            phi = Math.atan2(_n.y, toward),
            at0 = now + phi,
            turn = Math.acos(Math.max(-1, Math.min(1, off / (reach * R))));
          const inIt = reach * R * Math.cos(at0) > off;
          const up = inIt ? Math.min(Math.max(0, turn - at0), Math.max(0, UP - now)) : 0,
            down = inIt ? Math.min(Math.max(0, turn + at0), Math.max(0, now + DOWN)) : 0;
          // (Down there are the ground and, crouched, his own knee.)
          // (And his left hand does not reach the front of a gun held steeply down.)
          const low = down > DIP || now - down <= -DOWN || _c.y - reach * Math.sin(Math.max(0, down - now)) < 0.12;
          if (!this.way) this.way = low || up <= down + (crouch > 0.3 ? 0.5 : 0) ? 1 : -1;
          tilt = (this.way > 0 ? up : -down) * free * k;
        }
      }
    } else this.on = false;
    this.toBack = back;
    this.toTilt = tilt;
    return turns;
  }

  // G: his gun as he would have it (model space), changed here. at: root of the
  // model in the world (only turned about the upright). free: 0 while he aims
  // or fires .. 1. aim: 0..1. k: how much of all this (0 for a man lying).
  take(G, { room, at, anchors, kind, chest, free, aim, k, speed, dt, crouch, pushed, far, left }) {
    this.since += dt;
    if (!room) {
      this.toBack = this.toTilt = this.wait = 0;
      this.on = false;
    } else if (--this.wait < 0 || Math.abs(free - this.free) > 0.2 || Math.abs(k - this.k) > 0.2) {
      // (Not every frame: every other one while he moves or turns, now and then
      // while he stands. In between his gun goes on to where that look sent it.)
      const turns = this._look(G, room, at, anchors, kind, chest, free, aim, k, speed, crouch, pushed, far, left);
      this.wait = turns || speed > 0.2 ? 1 : 3;
      this.since = 0;
      this.free = free;
      this.k = k;
    }
    const back = this.toBack,
      tilt = this.toTilt;
    if (tilt === 0 && Math.abs(this.tilt) < 0.02) this.way = 0;
    // Eased: it gathers speed and loses it again, as an arm does.
    const go = (x, v, to, w) => v + (w * w * (to - x) - 2 * w * v) * dt;
    this.backV = go(this.back, this.backV, back, 18);
    this.back += this.backV * dt;
    this.tiltV = go(this.tilt, this.tiltV, tilt, 12);
    this.tilt += this.tiltV * dt;
    if (!room && back === 0 && tilt === 0 && Math.abs(this.back) < 5e-4 && Math.abs(this.tilt) < 1e-3) {
      this.clear();
      return false;
    }
    if (back === 0 && tilt === 0 && Math.abs(this.back) < 5e-4 && Math.abs(this.tilt) < 1e-3) {
      this.back = this.backV = this.tilt = this.tiltV = this.way = 0;
      this.by.set(0, 0, 0);
      this.off.set(0, 0, 0);
      return true;
    }
    // Back along its own line. At the shoulder the butt goes down and out past
    // it, under his arm (a tube is on the shoulder already, and slides there).
    _d.set(0, 0, 1).applyQuaternion(G.q);
    this.by.copy(_d).multiplyScalar(this.back);
    const A = ASIDE[kind],
      u = (kind === 'launcher' ? 1 : aim) * Math.min(1, Math.max(0, this.back) / 0.1);
    if (A && u > 0) this.by.add(_s.set(A[0], A[1], 0).multiplyScalar(u * u * (3 - 2 * u)).applyQuaternion(G.q));
    // (A Panzerschreck turned up: out to the side, or its shield is in his face.)
    if (far > 0.5 && this.tilt > 0.4) this.by.x += Math.min(0.08, 0.12 * (this.tilt - 0.4));
    // (And a gun with its magazine out to the left: ahead, or that is in his ribs.)
    if (left > 0.15 && this.tilt > 0.3) this.by.z -= Math.min(AHEAD, 0.1 * (this.tilt - 0.3));
    G.p.add(this.by);
    if (this.tilt !== 0) {
      G.point(anchors.gripR, _c);
      _d.negate();
      const flat = Math.hypot(_d.x, _d.z) || 1e-6;
      _t.setFromAxisAngle(_s.set(-_d.z / flat, 0, _d.x / flat), this.tilt);
      G.p.sub(_c).applyQuaternion(_t).add(_c);
      G.q.premultiply(_t);
    }
    return true;
  }
}
