// Looks at every soldier of a running battle (tools/battleScene.mjs) as he is
// drawn, with the measures the other tools use, and keeps what is wrong as
// faults with a beginning and an end. Used by tools/battle_watch.mjs and
// tests/battleWatch.test.js.
//
//   const w = new Watch(battle, { every: 12 });
//   battle.frame(); w.frame();         // each frame
//   w.done()                           // -> { faults, seconds, looks, frames, manFrames }
//   groups([...faults], seconds)       // by cause, what is seen the most first
//
// What is measured, and whose measure it is:
//   gun in him            pose_check deepest (cm); in a seat, seat_check faults
//   gun in the ground     pose_check deepest over the ground or floor he is really on
//   joint                 pose_check wrist, its limits (degrees)
//   leap                  pose_check motion's and action_check's limits (cm in a frame)
//   hand off its grip     pose_check handOff (cm)
//   hand                  hand_check handFaults and its jump (degrees, mm)
//   seat                  seat_check faults (cm)
//   and with the same hit zones and shapes, what only a battle has: a limb in the
//   ground, a man or his gun in a wall, a vehicle or another man, feet in the air.
// Joints, the gun and the fingers are watched for leaps in every frame; the rest
// every `every` frames, and every third for half a second after anything changed
// (his stance, weapon, seat, aim, what he does with his hands, a hit, a death).
import * as THREE from 'three';
import { deepest, wrist, handOff, gunPoints as gunCloud } from './pose_check.mjs';
import { handAngles, handFaults, LIMITS as HAND } from './hand_check.mjs';
import { Look, faults as seatFaults, apart } from './seat_check.mjs';
import { vehicleShape, gunPoints } from './seatShape.mjs';
import { Ride, RIDES } from './seatScene.mjs';
import { bodySurface } from './bodySurface.mjs';
import { B, FINGER_BONES, FINGER_NAMES } from '../src/actors/soldierRig.js';
import { FLAG_SOLID, FLAG_WALKABLE, FLAG_FOLIAGE } from '../src/physics/collision.js';
import { boxTopAt } from '../src/actors/body.js';
import { sphereBox } from '../src/vehicles/vehicle.js';
import { instanceVehicle } from '../src/vehicles/models/index.js';
import { StuckWatch, nameOf } from './battleStuck.mjs';

const DEG = 180 / Math.PI;
// (The first five are pose_check's and action_check's own numbers, which they do not hand out.)
export const LIMIT = {
  wrist: 75, elbow: 152, twist: 150, // degrees
  // (A sprinting man's knees reach 6 cm on flat ground: they count from `loose` on.)
  leap: { calm: 5, loose: 7, gun: 5, muzzle: 9, turn: 9 }, // cm and degrees, pose_check --motion
  busy: 7, busyTurn: 14, // the same while his hands are at something, or he falls: action_check
  deep: 2, // cm: a gun in him, the ground, a wall, a neighbour (less is not seen in a battle)
  limb: 3.5, // cm: a hit zone in the ground or a wall (they are drawn round his clothes)
  man: 5, // cm: two men in each other
  car: 5, // cm: a man on foot in a vehicle (its shape is taken in 2 cm cubes)
  feet: 6, // cm: both feet off what he stands on
  off: 2, // cm: a hand from its grip
  seat: 2, // cm: everything of seat_check
  whole: 12, wholeTurn: 25, // cm and degrees in a frame: all of him at once
  hand: 3, // degrees or mm past hand_check's limits
};
// How bad one unit is against another, for the order they are listed in.
const SIZE = { cm: 5, deg: 30, mm: 6 };
// (A joint's angle counts from its limit on, all the rest from nothing.)
const from = { 'wrist bent too far': LIMIT.wrist, 'elbow folded too far': LIMIT.elbow, 'forearm twisted too far': LIMIT.twist };
const JOINTS = [['head', B.head], ['shoulder', B.upperArmR], ['shoulder', B.upperArmL], ['elbow', B.forearmR], ['elbow', B.forearmL], ['right hand', B.handR], ['left hand', B.handL], ['hips', B.hips], ['knee', B.shinR], ['knee', B.shinL], ['foot', B.footR], ['foot', B.footL]];
const LOOSE = new Set(['elbow', 'left hand']);
const LIMBS = ['head', 'chest', 'pelvis', 'handL', 'handR', 'forearmL', 'forearmR', 'shinL', 'shinR', 'footL', 'footR'];
const SKIP = new Set(['handL', 'handR']);
const STAND = ['standing', 'crouched', 'lying'];
const HISTORY = 100; // frames kept to play a fault back from
const plain = (part) => part.replace(/(hand|forearm|upperArm|thigh|shin|foot|shoulder)[LR]\b/g, '$1');

const _p = new THREE.Vector3(),
  _p2 = new THREE.Vector3(),
  _n = new THREE.Vector3(),
  _m = new THREE.Matrix4(),
  _q = new THREE.Quaternion(),
  _boxes = [],
  _off = {},
  _deep = {};
const bend = (mp, a, b, c) => 180 - _p.copy(mp.p[a]).sub(mp.p[b]).angleTo(_p2.copy(mp.p[c]).sub(mp.p[b])) * DEG;

// The shape of a type of vehicle, for the men in it (as seat_check has it) and
// for the men round it.
const kinds = new Map();
function kindOf(v) {
  let k = kinds.get(v.def.id);
  if (!k) {
    kinds.set(v.def.id, (k = { ride: null, whole: null }));
    const id = v.def.id;
    if (RIDES.includes(id)) {
      const r = new Ride(id, []);
      r.v.syncModel(1 / 60); // (its seats are found from where it stands)
      new Look(r);
      k.ride = { chests: r.chests, box: r.box, shape: r.shape };
    }
    const m = instanceVehicle(id, v.game.world.textures);
    const tank = v.def.kind === 'tracked';
    const parts = tank ? { body: m.parts.body } : m.parts;
    k.whole = vehicleShape(id, { parts, mats: m.mats }, { chests: [], box: new THREE.Box3().setFromObject(m.parts.body), h: tank ? 0.04 : 0.02 });
  }
  return k;
}

// The bodies of men dressed alike.
const bodies = new Map();
function bodyOf(m, alike) {
  const key = alike ? m.faction : m._worn[1];
  if (!bodies.has(key)) bodies.set(key, bodySurface(m));
  return bodies.get(key);
}

export class Watch {
  // alike: one body for all the men of an army (quicker).
  constructor(battle, { every = 12, alike = false } = {}) {
    this.b = battle;
    this.every = every;
    this.alike = alike;
    this.men = new Map(); // soldier -> what is known of him
    this.n = this.looks = this.manFrames = this.deaths = 0;
    this.faults = [];
    // (Who gets nowhere: the server's own men, tools/battleStuck.mjs.)
    this.stuck = new StuckWatch(battle.room?.g ?? battle.game);
    this.worst = new Map(); // group -> the moments up to its worst fault, to play back
  }

  get t() {
    return this.n / 60;
  }

  // Everything told to his model is noted as it is posed.
  _know(s) {
    let k = this.men.get(s);
    if (k && k.model === s.model) return k;
    k = { s, model: s.model, open: new Map(), hist: [], film: [], since: {}, was: {}, st: null, };
    const m = s.model,
      update = m.update.bind(m);
    m.update = (dt, st) => {
      k.st = { ...st, ride: null, sit: null };
      const pos = m.root.position.toArray(),
        quat = m.root.quaternion.toArray();
      update(dt, st);
      k.film.push({ st: k.st, pos, quat, gun: s.weapon ? s.weapon.def.model || s.weapon.def.id : null, v: s.vehicle?.def.id || null });
      if (k.film.length > HISTORY) k.film.shift();
    };
    k.st = { action: null, stance: s.body.targetStance, stanceBlend: s.body.stance, speed: 0, localVelX: 0, localVelZ: 0, alive: s.alive };
    this.men.set(s, k);
    return k;
  }

  frame() {
    this.n++;
    this.stuck.step(1 / 60);
    const g = this.b.game;
    this.g = g;
    this.lookAt = new Map(); // vehicle -> Look (this frame's)
    this.zones = new Map(); // soldier -> his hit zones (this frame's)
    let i = 0;
    for (const s of g.soldiers) {
      i++;
      if (!s.model) continue;
      const k = this._know(s);
      if (s.hidden || !s.model.root.visible) {
        k.hist.length = 0;
        k.was = {};
        continue;
      }
      this.manFrames++;
      this._changes(k);
      this._leaps(k);
      const dead = !s.alive && !s.model.anim.mount?.dying;
      const fresh = k.changed !== undefined && this.t - k.changed < 0.5;
      const every = dead ? (s.deathTime < 2 ? 6 : 90) : fresh ? 3 : this.every;
      if (dead && s.deathTime > 12) continue;
      if ((this.n + i * 5) % every) continue;
      this.looks++;
      this._look(k, dead);
    }
  }

  // What he has just changed: { stance, weapon, seat, alive, aim, action, hit: seconds ago }.
  _changes(k) {
    const { s, st, was, since } = k;
    const now = { stance: st.stance, weapon: s.weapon?.def.id ?? '', seat: s.vehicle ? `${s.vehicle.id}/${s.seat}` : '', alive: s.alive, aim: !!st.aiming, action: st.action || '', hit: this.b.truth(s)?.lastHitTime ?? 0 };
    for (const [what, x] of Object.entries(now)) {
      if (was[what] !== undefined && was[what] !== x) {
        since[what] = this.t;
        k.changed = this.t;
        if (what === 'action') k.lastAction = was.action || x;
        if (what === 'seat') k.lastSeat = [was.seat, x];
        if (what === 'stance') k.from = was.stance;
        if (what === 'alive') (k.hist.length = 0), x || this.deaths++;
      }
      was[what] = x;
    }
  }

  // Which way he is placed: joints are compared from his own root while that
  // stays the same, and else over the ground.
  _placed(k) {
    const { s } = k,
      mount = s.model.anim.mount;
    if (!s.alive) return mount?.dying ? 'dying' : mount?.fell ? 'fell' : 'dead';
    if (mount?.clear) return 'clear';
    return s.vehicle ? `${s.vehicle.id}/${s.seat}` : 'foot';
  }

  _leaps(k) {
    const { s, hist } = k,
      m = s.model,
      { mp, arms } = m;
    if (!s.alive && s.deathTime > 1.2) return void (hist.length = 0);
    const placed = this._placed(k),
      moving = !!m.anim.mount && m.anim.mount.t < m.anim.mount.T;
    m.root.updateMatrixWorld(true);
    const e = m.root.matrixWorld;
    const at = hist.length >= 3 ? hist.shift() : { p: JOINTS.map(() => new THREE.Vector3()), w: JOINTS.map(() => new THREE.Vector3()), g: new THREE.Vector3(), q: new THREE.Quaternion(), z: new THREE.Vector3(), root: new THREE.Vector3() };
    JOINTS.forEach(([, b], j) => at.w[j].copy(at.p[j].copy(mp.p[b])).applyMatrix4(e));
    at.gun = !!(m.gun && m.gun.visible && arms.info && s.alive) && s.view.gunId;
    if (at.gun) at.g.copy(arms.G.p), at.q.copy(arms.G.q), arms.G.point(arms.info.anchors.muzzle, at.z);
    at.root.copy(m.root.position);
    at.yaw = m.root.rotation.y;
    at.placed = placed;
    at.moving = moving;
    hist.push(at);
    // Fingers.
    const F = (at.f = { 1: [], [-1]: [] });
    if (s.alive) for (const side of [1, -1]) for (const f of FINGER_NAMES) for (const i of [0, 1]) F[side].push(m.pose.q[FINGER_BONES[side][f][i]].clone());
    if (hist.length < 3) return;
    const [a, b, c] = hist;
    if (s.alive)
      for (const side of [1, -1])
        c.f[side].forEach((q, i) => {
          if (!b.f[side][i]) return;
          const d = q.angleTo(b.f[side][i]) * DEG - HAND.jump;
          if (d > LIMIT.hand) this._say(k, 'hand', `${FINGER_NAMES[i >> 1]} turns at once`, d, 'deg');
        });
    // (Put somewhere else altogether: back in at a point, or moved by the server.)
    if (c.root.distanceTo(b.root) > 3) return void hist.splice(0, 2);
    const same = a.placed === c.placed && b.placed === c.placed && !(a.moving || b.moving || c.moving);
    const busy = !!k.st.action || k.st.recoil > 0.02 || !s.alive || !same; // (a shot kicks: action_check's limits too)
    const quick = k.st.action === 'throw' || k.st.action === 'melee' ? 1.7 : 1;
    const key = same ? 'p' : 'w';
    JOINTS.forEach(([name], j) => {
      const d = 100 * _p.copy(c[key][j]).addScaledVector(b[key][j], -2).add(a[key][j]).length();
      const limit = busy ? LIMIT.busy * (/hand|elbow/.test(name) ? quick : 1) : LOOSE.has(name) || (k.st.sprinting && /knee|foot/.test(name)) ? LIMIT.leap.loose : LIMIT.leap.calm;
      if (d > limit) this._say(k, 'leap', `his ${name.replace(/^(right|left) /, '')} leaps`, d, 'cm');
    });
    if (same && a.gun && a.gun === b.gun && b.gun === c.gun) {
      const d = 100 * _p.copy(c.g).addScaledVector(b.g, -2).add(a.g).length(),
        z = 100 * _p.copy(c.z).addScaledVector(b.z, -2).add(a.z).length(),
        turn = Math.abs(c.q.angleTo(b.q) - b.q.angleTo(a.q)) * DEG;
      if (d > (busy ? LIMIT.busy * quick : LIMIT.leap.gun) || (!busy && z > LIMIT.leap.muzzle)) this._say(k, 'leap', 'his gun leaps', Math.max(d, z), 'cm');
      if (turn > (busy ? LIMIT.busyTurn * quick : LIMIT.leap.turn)) this._say(k, 'leap', 'his gun turns at once', turn, 'deg');
    }
    if (same && c.placed === 'foot') {
      const d = 100 * _p.copy(c.root).addScaledVector(b.root, -2).add(a.root).length();
      if (d > LIMIT.whole) this._say(k, 'leap', 'all of him moves at once', d, 'cm');
      const turn = (x) => Math.atan2(Math.sin(x), Math.cos(x));
      const y = Math.abs(turn(c.yaw - b.yaw) - turn(b.yaw - a.yaw)) * DEG;
      if (y > LIMIT.wholeTurn) this._say(k, 'leap', 'all of him turns at once', y, 'deg');
    }
  }

  // The top of what is under a place: the ground, or a floor, a step, a bridge.
  _under(x, z, from, cars = false) {
    const w = this.g.world,
      h = w.hf.getHeight(x, z);
    if (!(from > h)) return h;
    // (What stands higher there is a wall, looked for by _inWall; the floor goes on in it.)
    let y = h;
    for (const b of w.collision.query(x, h, z, x, from, z, _boxes, FLAG_WALKABLE)) {
      const top = cars || !b.owner ? boxTopAt(b, x, z) : null;
      if (top !== null && top <= from && top > y) y = top;
    }
    return y;
  }
  // How deep a ball is in something solid that is no vehicle and no leaves (m).
  _inWall(p, r) {
    let deep = 0;
    for (const b of this.g.world.collision.query(p.x - r, p.y - r, p.z - r, p.x + r, p.y + r, p.z + r, _boxes, FLAG_SOLID)) {
      if (b.owner || b.enabled === false || b.flags & FLAG_FOLIAGE) continue;
      const d = sphereBox(p, r, b, _n);
      if (d > deep) (deep = d), (this.box = b), (this.wall = b.tree || b.trunk ? 'a tree' : 'a wall');
    }
    return deep;
  }
  _zones(s) {
    let z = this.zones.get(s);
    if (!z) this.zones.set(s, (z = Object.fromEntries(s.model.getHitboxes([]).map((h) => [h.part, h]))));
    return z;
  }
  // The vehicles a man on foot may be touching.
  _near(b) {
    return this.g.vehicles.filter((v) => Math.hypot(v.body.position.x - b.x, v.body.position.z - b.z) < Math.hypot(v.def.dims[0], v.def.dims[2]) / 2 + 1.2);
  }
  _offOf(v, whole) {
    const key = whole ? v : `${v.id} men`;
    let L = this.lookAt.get(key);
    if (!L) {
      const kind = kindOf(v);
      if (whole) {
        L = Object.create(Look.prototype);
        L.parts = kind.whole.parts.map((x) => ({ ...x, inv: _m.copy(v.model.parts[x.name].matrixWorld).invert().clone() }));
      } else {
        // (Those who are on their way in or out, or lie beside it, are not in their seats.)
        const men = v.seats.map((_, i) => {
          const o = v.occupants[i],
            M = o?.model?.anim.mount;
          return o?.alive && o.model.root.visible && !(M && (M.clear || M.t < M.T)) ? o : null;
        });
        L = new Look({ v, id: v.def.id, men, game: this.g, ...kind.ride });
      }
      this.lookAt.set(key, L);
    }
    return L;
  }

  _look(k, dead) {
    const { s, st } = k,
      m = s.model,
      { mp } = m,
      mount = m.anim.mount;
    const v = s.vehicle,
      clear = !!mount?.clear,
      moving = !!mount && mount.t < mount.T,
      dying = !!mount?.dying;
    const seated = !!v && !clear;
    if (!dead && !dying) {
      // Joints and fingers, wherever he is.
      for (const [f, h, u] of [[B.forearmR, B.handR, B.upperArmR], [B.forearmL, B.handL, B.upperArmL]]) {
        const w = wrist(mp, f, h);
        this._over(k, 'joint', 'wrist bent too far', w.bend, LIMIT.wrist, 'deg');
        this._over(k, 'joint', 'forearm twisted too far', w.twist, LIMIT.twist, 'deg');
        this._over(k, 'joint', 'elbow folded too far', bend(mp, u, f, h), LIMIT.elbow, 'deg');
      }
      for (const side of [1, -1]) {
        const fb = FINGER_BONES[side];
        for (const [, text, over] of handFaults(handAngles((f, i) => m.pose.q[fb[f][i]], side))) if (over > LIMIT.hand) this._say(k, 'hand', text.replace(/ -?\d+ (deg|mm)$/, ''), over, text.endsWith('mm') ? 'mm' : 'deg');
      }
    }
    if (seated && !moving) {
      if (v.def.kind === 'tracked') return;
      const look = this._offOf(v, false);
      for (const f of seatFaults(look, s.seat)) if (f.cm > LIMIT.seat && !(/^foot[LR] off/.test(f.what) && footOnItsWay(v, k.hist, f.what[4]))) this._say(k, 'seat', `${f.kind}: ${plain(f.what).replace(/seat \d+'s/, "his neighbour's")}`, f.cm, 'cm');
      return;
    }
    const Z = this._zones(s);
    const foot = !seated && !moving && !dying && !dead && !clear;
    const by = clear ? m.root.position.y : s.body.y;
    // His gun.
    const gun = !dead && m.gun?.visible && m.arms.info ? m.gun : null;
    if (gun && !seated) {
      const low = st.stance > 0 && m.anim.sm.stance > 0.7 && (m.anim.sm.pitch > -0.3 || m.anim.info.prone > 0.9);
      const e = m.root.matrixWorld.elements,
        seen = new Map();
      const floor = low
        ? (x, z) => {
            const i = Math.round(x / 0.05) * 4096 + Math.round(z / 0.05);
            let y = seen.get(i);
            if (y === undefined) seen.set(i, (y = this._under(e[0] * x + e[8] * z + e[12], e[2] * x + e[10] * z + e[14], by + 0.4) - e[13]));
            return y;
          }
        : () => -99;
      deepest({ m, S: bodyOf(m, this.alike) }, _deep, floor);
      this._over(k, 'gun in him', plain(_deep.where), _deep.body * 100, LIMIT.deep, 'cm');
      this._over(k, 'gun in the ground', _deep.under, _deep.ground * 100, LIMIT.deep, 'cm');
      if (foot && st.action !== 'reload') this._over(k, 'hand off its grip', 'left hand', handOff({ m }) * 100, LIMIT.off, 'cm');
    }
    // All of him, and what is round him.
    let low = 9;
    for (const part of LIMBS) {
      const z = Z[part];
      let under = -9,
        wall = 0,
        box = null,
        of = '';
      // (Not the toes: kneeling or stepping off he bends them, and his boot is
      // one straight zone; as motion_check has it.)
      for (const [x, y, w] of part.startsWith('foot') ? [[z.ax, z.ay, z.az]] : [[z.ax, z.ay, z.az], [z.bx, z.by, z.bz]]) {
        // (A dead man may have gone through the floor he fell on.)
        const g = this._under(x, w, Math.max(by, m.root.position.y) + 0.4);
        under = Math.max(under, g - (y - z.r));
        if (part.startsWith('foot')) low = Math.min(low, y - z.r - (y - g > 0.06 ? Math.max(g, this._under(x, w, by + 0.4, true)) : g)); // (he may be standing on a vehicle)
        const d = this._inWall(_p.set(x, y, w), z.r);
        // (What he stands on is no wall.)
        if (d > wall && y - g > 0.25) (wall = d), (of = this.wall), (box = this.box);
      }
      this._over(k, dead ? 'dead man in the ground' : 'limb in the ground', `${plain(part)} in the ${this._indoors(s) ? 'floor' : 'ground'}`, under * 100, LIMIT.limb, 'cm');
      this._over(k, 'man in a wall', `${plain(part)} in ${of}`, wall * 100, LIMIT.limb, 'cm', box);
    }
    if (foot && st.onGround && st.speed < 0.2 && st.stance < 2 && st.stanceBlend < 1.05) this._over(k, 'feet in the air', this._indoors(s) ? 'over a floor' : 'over the ground', low * 100, LIMIT.feet, 'cm');
    if (gun && !seated) {
      const A = m.arms.info.anchors;
      let deep = 0,
        box = null,
        of = '';
      for (let i = 0; i <= 8; i++) {
        m.arms.G.point(_p2.lerpVectors(A.gripR, A.muzzle, i / 8), _p2).applyMatrix4(m.root.matrixWorld);
        if (_p2.y < by + 0.1) continue;
        const d = this._inWall(_p2, 0.01);
        if (d > deep) (deep = d), (of = this.wall), (box = this.box);
      }
      this._over(k, 'gun in a wall', `in ${of}`, deep * 100, LIMIT.deep, 'cm', box);
    }
    let pts = null;
    const points = () => (pts ||= ((gun.updateWorldMatrix(true, false), gunPoints(gun).map((p) => p.clone().applyMatrix4(gun.matrixWorld)))));
    for (const w of this._near(s.body)) {
      if (moving && (w === mount.other || w === mount.base)) continue; // (climbing over it)
      const L = this._offOf(w, true);
      let deep = 0,
        what = '';
      for (const part of [...LIMBS, 'thighL', 'thighR']) {
        const z = Z[part];
        for (let i = 0; i <= 2; i++) {
          L.off(_p.set(z.ax + ((z.bx - z.ax) * i) / 2, z.ay + ((z.by - z.ay) * i) / 2, z.az + ((z.bz - z.az) * i) / 2), _off);
          const d = z.r - Math.min(_off.hard, _off.soft);
          if (d > deep) (deep = d), (what = part);
        }
      }
      const kind = w.isBike ? 'a two-wheeler' : w.def.kind === 'tracked' ? 'a tank' : 'a car';
      this._over(k, dead ? 'dead man in a vehicle' : 'man in a vehicle', `${plain(what)} in ${kind}`, deep * 100, LIMIT.car, 'cm');
      if (!gun || seated) continue;
      deep = 0;
      for (const p of points()) deep = Math.max(deep, -Math.min(L.off(p, _off).hard, 9));
      this._over(k, 'gun in a vehicle', `in ${kind}`, deep * 100, LIMIT.deep, 'cm');
    }
    if (dead) return;
    for (const o of this.g.soldiers) {
      if (o === s || !o.alive || !o.model?.root.visible || o.hidden || o.vehicle) continue;
      if (Math.hypot(o.body.x - s.body.x, o.body.z - s.body.z) > 2.2 || Math.abs(o.body.y - s.body.y) > 2) continue;
      const Y = this._zones(o);
      let deep = 0,
        what = '';
      if (o.id > s.id)
        for (const a of Object.values(Z))
          for (const b of Object.values(Y)) {
            const d = a.r + b.r - apart(a, b);
            if (d > deep) (deep = d), (what = `${plain(a.part)} in ${plain(b.part)}`);
          }
      if (deep) this._over(k, 'man in man', what, deep * 100, LIMIT.man, 'cm');
      if (!gun || seated) continue;
      deep = 0;
      for (const p of points())
        for (const z of Object.values(Y)) {
          if (SKIP.has(z.part) || (p.x - z.ax) ** 2 + (p.y - z.ay) ** 2 + (p.z - z.az) ** 2 > 0.5) continue;
          const d = z.r - apart({ ax: p.x, ay: p.y, az: p.z, bx: p.x, by: p.y, bz: p.z }, z);
          if (d > deep) (deep = d), (what = plain(z.part));
        }
      this._over(k, 'gun in man', `in his neighbour's ${what}`, deep * 100, LIMIT.deep, 'cm');
    }
  }

  // Is he on something that was built, rather than on the ground?
  _indoors(s) {
    return s.body.y - this.g.world.hf.getHeight(s.body.x, s.body.z) > 0.12;
  }
  // How steep the ground is where he is (degrees).
  _slope(s) {
    const n = this.g.world.hf.getNormal(s.body.x, s.body.z, { x: 0, y: 0, z: 0 });
    return Math.acos(Math.min(1, n.y)) * DEG;
  }

  // What he was at, in words: the cause faults are put together by.
  _doing(k) {
    const { s, st, since } = k,
      mount = s.model.anim.mount;
    const lately = (what, for_ = 0.5) => since[what] !== undefined && this.t - since[what] < for_;
    if (!s.alive) {
      const where = this._indoors(s) ? ', on a floor' : '';
      if (mount?.dying) return 'killed in his seat, falling out';
      return (s.deathTime < 1.2 ? (mount?.fell ? 'killed in his seat, on the way down' : 'falling, just killed') : 'lying dead') + where;
    }
    if (mount?.clear) return mount.t < mount.T ? 'thrown out of a rolled car, in the air' : 'beside his rolled car';
    if (mount && mount.t < mount.T) return mount.tumble ? 'thrown off a two-wheeler' : s.vehicle ? (k.lastSeat?.[0] ? 'changing seats' : 'getting in or on') : 'getting out or off';
    const act = st.action && st.action !== 'use' ? st.action : lately('action') && k.lastAction && k.lastAction !== 'use' ? `just after or into: ${k.lastAction}` : '';
    if (s.vehicle) return `in the ${s.vehicle.def.id}, seat ${s.seat}${act ? `, ${act}` : ''}`;
    // (Online: what the server has him do, whatever he is drawn doing.)
    if (!(this.b.truth(s)?.body.onGround ?? true)) return `${STAND[st.stance]}, jumping or falling`;
    const going = st.stanceBlend % 1 > 0.02 || Math.abs(st.stanceBlend - st.stance) > 0.02;
    if (st.recoil > 0.02 && !going) return `${STAND[st.stance]}, firing`;
    const pose = going ? `going from ${STAND[k.from ?? Math.round(st.stanceBlend)]} to ${STAND[st.stance]}` : STAND[st.stance];
    if (act) return `${pose}, ${act}`;
    if (lately('weapon')) return `${pose}, changing weapon`;
    if (going) return `${pose}${lately('stance', 0.1) ? '' : st.speed > 0.3 ? ', moving' : ''}`;
    if (st.sprinting) return 'sprinting';
    if (lately('aim', 0.45)) return `${pose}, ${st.aiming ? 'raising' : 'lowering'} the gun`;
    const go = st.speed < 0.25 ? 'still' : st.speed < 2.2 ? 'walking' : 'running';
    return `${pose}, ${st.stance === 2 && go !== 'still' ? 'crawling' : go}${st.aiming ? ', aiming' : ''}`;
  }

  _over(k, measure, what, x, limit, unit, box) {
    if (x > limit) this._say(k, measure, what, x, unit, box);
  }
  _say(k, measure, what, x, unit, box) {
    const { s } = k;
    const key = `${measure}|${what}`;
    let f = k.open.get(key);
    const gap = this.every / 60 + 0.06;
    if (f && this.t - f.last > gap) f = null;
    if (!f) {
      f = { measure, what, unit, start: this.t, last: this.t, x: 0, man: s.id, doing: this._doing(k), kind: this.b.kind };
      k.open.set(key, f);
      this.faults.push(f);
    }
    f.last = this.t;
    if (x <= f.x) return;
    f.x = x;
    if (f.worstDoing !== undefined) f.doing = this._doing(k);
    f.worstDoing = f.doing;
    if (box) f.wall = this._wall(k, box);
    const b = s.body,
      st = k.st;
    Object.assign(f, {
      at: +this.t.toFixed(2), army: s.faction, cls: s.cls, gun: s.weapon?.def.id ?? 'none', holds: s.model.weaponKind,
      action: st.action, into: st.action ? +(st.actionT || 0).toFixed(2) : null, blend: +(st.stanceBlend || 0).toFixed(2), speed: +st.speed.toFixed(1), aiming: !!st.aiming,
      pitch: Math.round((st.aimPitch || 0) * DEG), lean: +(st.lean || 0).toFixed(1), slope: Math.round(this._slope(s)), floor: !s.vehicle && this._indoors(s), deathT: s.alive ? null : +s.deathTime.toFixed(2),
      place: [b.x, b.y, b.z].map((c) => +c.toFixed(1)), vehicle: s.vehicle?.def.id ?? null, seat: s.vehicle ? s.seat : null,
      changed: Object.entries(k.since).filter(([, t]) => this.t - t < 0.5).map(([w, t]) => `${w} ${(this.t - t).toFixed(2)} s ago`),
    });
    // The worst of its group is kept whole.
    const id = groupOf(f),
      w = this.worst.get(id);
    if (!w || x > w.x) this.worst.set(id, { x, f, k, n: this.n, film: k.film.slice(), man: this._describe(k), scene: this._scene(k) });
  }
  // The solid thing he or his gun is in, and why: he is stuck there and pushes
  // at it, his body has come nearer to it than the rules let him, or neither
  // (he stands close to it and his gun, hands or feet reach into it).
  _wall(k, b) {
    const t = this.b.truth(k.s),
      o = t?.body ?? k.s.body,
      s = k.s.body;
    const one = this.stuck.men.get(t)?.one;
    // (How far the middle of him is from its side, at his waist.)
    const p = [s.x - b.cx, s.y + 0.55 - b.cy, s.z - b.cz];
    const out = [['ax', b.hx], ['ay', b.hy], ['az', b.hz]].map(([a, h]) => Math.abs(p[0] * b[a][0] + p[1] * b[a][1] + p[2] * b[a][2]) - h);
    const off = Math.max(...out) < 0 ? Math.max(...out) : Math.hypot(...out.map((d) => Math.max(0, d)));
    return { what: nameOf(b), off: +off.toFixed(2), stuck: !!one && this.stuck.t - one.last < 0.5, height: [b.minY - s.y, b.maxY - s.y].map((h) => +h.toFixed(2)), drawn: +Math.hypot(s.x - o.x, s.z - o.z).toFixed(2), nav: b.village?.nav, half: [b.hx, b.hy, b.hz].map((h) => +h.toFixed(2)) };
  }
  _describe(k) {
    const m = k.model,
      c = m.root.position,
      N = 25;
    const heights = (fn) => Array.from({ length: N * N }, (_, i) => +(fn(c.x + ((i % N) - 12) * 0.15, c.z + (Math.floor(i / N) - 12) * 0.15) - c.y).toFixed(3));
    const from = c.y + 0.6;
    return { ...this._who(m), habit: m.anim.habit, kind: m.weaponKind, at: c.toArray(), ground: heights((x, z) => this.g.world.hf.getHeight(x, z)), floor: heights((x, z) => this._under(x, z, from)) };
  }

  // Everything there is to draw of this moment, him and what is round him: every
  // bone, his gun with its parts, the men and vehicles close by, walls and ground.
  _scene(k) {
    const at = k.model.root.position;
    const r = (x) => Math.round(x * 1e4) / 1e4,
      put = (o) => [...o.position.toArray(), ...o.quaternion.toArray()].map(r);
    const man = (s) => {
      const m = s.model,
        gun = [];
      m.gun?.traverse((o) => gun.push([o.visible ? 1 : 0, ...put(o)]));
      return { ...this._who(m), root: put(m.root), bones: m.bones.map(put), gun: m.gun && s.view.gunId, in: m.gun ? m.bones.indexOf(m.gun.parent) : -1, parts: gun };
    };
    const near = (p, d) => Math.hypot(p.x - at.x, p.z - at.z) < d;
    return {
      men: [k.s, ...this.g.soldiers.filter((o) => o !== k.s && o.model?.root.visible && !o.hidden && near(o.model.root.position, 3))].map(man),
      vehicles: this.g.vehicles.filter((v) => near(v.body.position, 8)).map((v) => ({ id: v.def.id, root: put(v.model.root), parts: Object.fromEntries(Object.entries(v.model.parts).map(([n, p]) => [n, [p.visible ? 1 : 0, ...put(p)]])) })),
      boxes: this.g.world.collision.query(at.x - 3, at.y - 2, at.z - 3, at.x + 3, at.y + 3, at.z + 3, [], 0xffff).filter((b) => !b.owner && b.enabled !== false).map((b) => [b.cx, b.cy, b.cz, ...b.ax, ...b.ay, ...b.az, b.hx, b.hy, b.hz].map(r)),
    };
  }
  _who(m) {
    return { faction: m.faction, cls: m.cls, seed: m.seed, variant: m.variant, role: m.role, carry: m.carry, camo: m.camo };
  }

  done() {
    return { faults: this.faults, seconds: this.t, looks: this.looks, frames: this.n, manFrames: this.manFrames, deaths: this.deaths, stuck: { ...this.stuck.sum } };
  }
}

// The cause a fault is counted under: what it is, without which finger or which
// leg, and what he was at, without what makes no difference to it.
const STILL = /, (still|aiming|still, aiming|firing|bolt|reload|bandage|throw|raising the gun|lowering the gun|changing weapon|just after or into: \w+)$/;
export function causeOf(f) {
  const { measure } = f;
  let what = { leap: /gun/.test(f.what) ? 'his gun leaps' : /all of him/.test(f.what) ? 'all of him leaps or turns' : 'his body leaps', 'gun in him': '', 'man in a wall': /tree/.test(f.what) ? 'in a tree' : 'in a wall', 'gun in a wall': f.what, hand: /at once/.test(f.what) ? 'fingers snap' : 'fingers in each other', 'gun in man': '', 'man in man': '', seat: f.what.split(':')[0] }[measure] ?? f.what;
  if (/ground$/.test(measure)) what = /floor/.test(f.what) ? 'on a floor' : '';
  let doing = f.doing;
  const ride = /^in the (\w+), seat (\d+)/.exec(doing);
  if (ride) doing = `${ride[2] === '0' ? 'riding or driving' : 'passenger of'} ${ride[1] === 'bicycle' ? 'a bicycle' : /sidecar/.test(ride[1]) ? 'a sidecar motorcycle' : /^(wla|r75|m72)$/.test(ride[1]) ? 'a motorcycle' : 'a car'}`;
  else if (/^going from/.test(doing)) doing = doing.split(',')[0];
  // (On the ground, in a wall or with a wrist bent, it is his pose that counts.)
  else if (/ground|wall|air/.test(measure)) doing = doing.replace(STILL, f.aiming || f.action || /firing|gun/.test(doing) ? ', gun up or hands at work' : ', still');
  const m = /wall/.test(measure) ? 'man or his gun in something solid' : measure;
  return [m, what, doing].filter(Boolean).join('; ');
}
export const groupOf = causeOf;

const tally = (list, of) => {
  const m = {};
  for (const x of list) m[of(x)] = (m[of(x)] || 0) + 1;
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
};
// A motorcycle rider's foot on its way from the peg to the ground or back is off
// both, and has to be: only one that stays there hangs in the air. hist: how he was
// drawn in the last frames, side: 'L' or 'R'.
const FOOT_GOES = 0.5; // (m/s, against the machine)
export function footOnItsWay(v, hist, side) {
  if (!v.isBike || v.pedal || hist.length < 2) return false;
  const j = JOINTS.findIndex(([, b]) => b === (side === 'L' ? B.footL : B.footR)),
    [a, b] = hist.slice(-2);
  return a.placed === b.placed && b.p[j].distanceTo(a.p[j]) * 60 > FOOT_GOES;
}

// How much of it is seen: the seconds it is there (a leap is noticed for a
// quarter of one) times how bad it is.
export const seen = (f) => (f.last - f.start + 0.25) * Math.min(6, (f.x - (from[f.what] || 0)) / SIZE[f.unit]);

// Faults put together by cause, what is seen the most in a minute of battle first.
export function groups(faults, seconds) {
  const by = new Map();
  for (const f of faults) {
    const id = groupOf(f);
    (by.get(id) || by.set(id, []).get(id)).push(f);
  }
  return [...by]
    .map(([id, L]) => {
      const worst = L.reduce((a, b) => (b.x > a.x ? b : a));
      // (A leap of six joints in one frame is seen once.)
      const times = new Map();
      for (const f of L) {
        const key = `${f.battle ?? 0}/${f.man}/${Math.round(f.start * 5)}`;
        if (!(times.get(key) >= seen(f))) times.set(key, seen(f));
      }
      const lasts = L.map((f) => f.last - f.start).sort((a, b) => a - b);
      return { id, measure: worst.measure, what: worst.what, doing: worst.doing, unit: worst.unit, n: times.size, perMinute: (times.size * 60) / seconds, lasts: lasts[lasts.length >> 1], longest: lasts.at(-1), x: worst.x, middle: L.map((f) => f.x).sort((a, b) => a - b)[L.length >> 1], seen: ([...times.values()].reduce((a, b) => a + b, 0) * 60) / seconds, worst, parts: tally(L, (f) => f.what), doings: tally(L, (f) => f.doing), guns: tally(L, (f) => f.gun), men: new Set(L.map((f) => `${f.battle ?? 0}/${f.man}`)).size };
    })
    .sort((a, b) => b.seen - a.seen);
}
