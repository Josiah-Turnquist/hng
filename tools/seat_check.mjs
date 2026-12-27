// How the men sit in and on the vehicles, in numbers: every seat of every
// jeep, lorry, motorcycle and bicycle, with each army's soldiers and guns,
// standing still, driving, turning and over bumps (tools/seatScene.mjs).
//
//   node tools/seat_check.mjs                      everything, the worst first
//   node tools/seat_check.mjs willys_mb r75        only these vehicles
//   ... --top 40       how many of the worst to list (default 30)
//   ... --quick        fewer guns (each army once)
//   ... --seats        a line for every seat
//   ... --nogun        men without guns
//
// Counted, for each man at each look (over 1 cm, in centimetres; the worst of
// each kind of fault, for each man in each ride):
//   in vehicle   a part of him inside its metal, or 4 cm into a cushion
//   in man       a part of him inside another man
//   gun in ...   his gun inside himself (not the hands), another man or the vehicle
//   gun out of roof   his gun through the roof or the wall of the cab he sits in
//   feet, hands  a foot off the floor, peg or pedal; a hand holding nothing
//   hips         above the seat with nothing under him
// A man is measured by his hit zones (actors/soldierHitbox.js), which follow
// the drawn body and are the size of it in its clothes; his gun by its drawn
// shape. His kit (packs, pouches, the skirt of a tunic) is not measured.
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { Ride, RIDES, GUNS, CLASSES, DRIVES } from './seatScene.mjs';
import { vehicleShape, gunPoints, ROOFED } from './seatShape.mjs';

const SOFT = 0.04; // how far he may sink into a cushion (m)
const LEAST = 0.01; // less than this is not counted (m)
const HANDS = new Set(['handL', 'handR']);
const FEET = new Set(['footL', 'footR']);
const LIMB = { handL: 'forearmL', handR: 'forearmR' };

const _p = new THREE.Vector3(),
  _q = new THREE.Vector3();
const _m = new THREE.Matrix4();

// The nearest distance between the lines of two hit zones.
export function apart(A, B) {
  const ux = A.bx - A.ax, uy = A.by - A.ay, uz = A.bz - A.az,
    vx = B.bx - B.ax, vy = B.by - B.ay, vz = B.bz - B.az,
    wx = A.ax - B.ax, wy = A.ay - B.ay, wz = A.az - B.az;
  const a = ux * ux + uy * uy + uz * uz, b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz,
    d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz, D = a * c - b * b;
  const cl = (x) => Math.min(1, Math.max(0, x));
  let s = D > 1e-9 ? cl((b * e - c * d) / D) : 0;
  const t = cl((b * s + e) / (c || 1));
  s = cl((b * t - d) / (a || 1));
  return Math.hypot(wx + s * ux - t * vx, wy + s * uy - t * vy, wz + s * uz - t * vz);
}
const toLine = (p, A) => {
  const ux = A.bx - A.ax, uy = A.by - A.ay, uz = A.bz - A.az;
  const t = Math.min(1, Math.max(0, ((p.x - A.ax) * ux + (p.y - A.ay) * uy + (p.z - A.az) * uz) / (ux * ux + uy * uy + uz * uz || 1)));
  return Math.hypot(p.x - A.ax - t * ux, p.y - A.ay - t * uy, p.z - A.az - t * uz);
};

// The men of a ride as they are drawn now, and the vehicle's parts.
export class Look {
  constructor(ride) {
    this.ride = ride;
    const { v, id } = ride;
    if (!ride.chests) {
      ride.box = new THREE.Box3();
      ride.chests = v.seats.map((_, i) => {
        const p = v.seatPos(i, new THREE.Vector3(), 'hip');
        const q = v.model.root.worldToLocal(p);
        ride.box.expandByPoint(q);
        return q.clone().add(new THREE.Vector3(0, 0.35, 0));
      });
      if (v.rig) ride.chests.push(ride.chests[1].clone().add(new THREE.Vector3(0, -0.35, 0)));
      ride.box.min.add(new THREE.Vector3(-0.75, -0.95, -1));
      ride.box.max.add(new THREE.Vector3(0.75, 1.0, 0.7));
      if (ROOFED.has(id)) ride.box.max.y += 0.3;
      ride.shape = vehicleShape(id, v.model, { chests: ride.chests, box: ride.box });
    }
    this.parts = ride.shape.parts.map((s) => ({ ...s, inv: _m.copy(v.model.parts[s.name].matrixWorld).invert().clone() }));
    this.body = _m.copy(v.model.parts.body.matrixWorld).invert().clone();
    this.men = ride.men.map((s, i) => {
      if (!s) return null;
      const zones = Object.fromEntries(s.model.getHitboxes([]).map((h) => [h.part, { ...h }]));
      let gun = null;
      const g = s.model.gun;
      if (g && g.visible !== false && s.weapon) {
        g.updateWorldMatrix(true, false);
        gun = gunPoints(g).map((p) => p.clone().applyMatrix4(g.matrixWorld));
      }
      return { i, s, zones, gun };
    });
  }
  // How far a world point is from the vehicle: { hard, soft, part }.
  off(p, out) {
    out.hard = out.soft = 9;
    out.part = '';
    for (const s of this.parts) {
      _q.copy(p).applyMatrix4(s.inv);
      if (s.hard) {
        const d = s.hard.at(_q.x, _q.y, _q.z);
        if (d < out.hard) (out.hard = d), (out.part = s.name);
      }
      if (s.soft) out.soft = Math.min(out.soft, s.soft.at(_q.x, _q.y, _q.z));
    }
    return out;
  }
}

const CARS = new Set(['willys_mb', 'kubelwagen', 'gaz67', 'opel_blitz']);
const HELD = new Set(['steer', 'steeringWheel', 'mg']); // what hands hold: they may close on it
const _o = {};
function along(z, n, fn) {
  for (let k = 0; k <= n; k++) fn(_p.set(z.ax + ((z.bx - z.ax) * k) / n, z.ay + ((z.by - z.ay) * k) / n, z.az + ((z.bz - z.az) * k) / n));
}

// Every fault of one look: [{ seat, kind, what, cm }] (cm over 0; not yet cut at LEAST).
// only: a seat, if just the man in it is wanted.
export function faults(look, only = -1) {
  const out = [];
  const add = (seat, kind, what, d) => d > 0 && out.push({ seat, kind, what, cm: d * 100 });
  const men = look.men;
  for (const m of men) {
    if (!m || (only >= 0 && m.i !== only)) continue;
    for (const z of Object.values(m.zones)) {
      const hand = HANDS.has(z.part);
      let deep = 0, into = '', near = 9;
      along(z, 6, (p) => {
        look.off(p, _o);
        near = Math.min(near, _o.hard - z.r, _o.soft - z.r);
        // (A foot on a bare peg or pedal bears on it: a centimetre and a half.)
        let h = z.r - _o.hard - (FEET.has(z.part) ? 0.015 : 0);
        if (hand && HELD.has(_o.part)) h = 0;
        const s = z.r - _o.soft - SOFT;
        if (h > deep) (deep = h), (into = _o.part);
        if (s > deep) (deep = s), (into = 'cushion');
      });
      add(m.i, 'in vehicle', `${z.part} in ${into}`, deep);
      if (FEET.has(z.part)) {
        // (A foot put down at a stop stands on the ground.)
        const hf = look.ride.game.world.hf;
        const low = Math.min(z.ay - hf.getHeight(z.ax, z.az), z.by - hf.getHeight(z.bx, z.bz)) - z.r;
        add(m.i, 'feet', `${z.part} off the floor`, Math.min(near, low) - 0.01);
        add(m.i, 'feet', `${z.part} in the ground`, -low - 0.015);
      }
      if (z.part === 'pelvis') m.under = near;
      if (hand) {
        // Holding something: the vehicle, his own body or a gun.
        if (m.gun) for (const p of m.gun) near = Math.min(near, toLine(p, z) - z.r);
        for (const o of Object.values(m.zones)) if (o !== z && o.part !== LIMB[z.part]) near = Math.min(near, apart(z, o) - z.r - o.r);
        add(m.i, 'hands', `${z.part} holds nothing`, near - 0.015);
      }
    }
    // The hips: the seat under him, or the thighs on it.
    let near = m.under;
    for (const t of ['thighL', 'thighR']) {
      const z = m.zones[t];
      along({ ...z, bx: (z.ax + z.bx) / 2, by: (z.ay + z.by) / 2, bz: (z.az + z.bz) / 2 }, 4, (p) => {
        look.off(p, _o);
        near = Math.min(near, _o.hard - z.r, _o.soft - z.r);
      });
    }
    // (A sidecar's seat is down in the boat and not drawn.)
    if (look.ride.v.seats[m.i].role !== 'sidecarMg') add(m.i, 'hips', 'above the seat', near - 0.01);
    for (const n of men) {
      if (!n || n.i <= m.i) continue;
      const a = m.zones.chest, b = n.zones.chest;
      if (Math.hypot(a.ax - b.ax, a.az - b.az) > 1.6) continue;
      let deep = 0, what = '';
      for (const x of Object.values(m.zones))
        for (const y of Object.values(n.zones)) {
          const d = x.r + y.r - apart(x, y);
          if (d > deep) (deep = d), (what = `${x.part} in seat ${n.i}'s ${y.part}`);
        }
      add(m.i, 'in man', what, deep);
    }
    if (look.ride.shape.roof) {
      // (His helmet, about 4 cm all round his head, under a roof if he is.)
      const R = look.ride.shape.roof,
        h = m.zones.head;
      _q.set((h.ax + h.bx) / 2, (h.ay + h.by) / 2, (h.az + h.bz) / 2).applyMatrix4(look.body);
      const { x, y, z } = _q;
      if (R.room.at(x, y, z) < 0) {
        const out = Math.max(...[[0, 0.17, 0], [0, 0.05, 0.155], [0, 0.05, -0.155], [0.14, 0.05, 0], [-0.14, 0.05, 0]].map(([a, b, c]) => (R.isWall(x + a, y + b, z + c) ? R.room.at(x + a, y + b, z + c) : 0)));
        add(m.i, 'helmet out of roof', 'it', out);
      }
    }
    if (!m.gun) continue;
    let self = 0, part = '', veh = 0, vp = '';
    for (const p of m.gun) {
      for (const z of Object.values(m.zones)) {
        if (HANDS.has(z.part)) continue;
        const d = z.r - toLine(p, z);
        if (d > self) (self = d), (part = z.part);
      }
      look.off(p, _o);
      if (-_o.hard > veh) (veh = -_o.hard), (vp = _o.part);
      if (-_o.soft - 0.03 > veh) (veh = -_o.soft - 0.03), (vp = 'cushion');
    }
    // Out through a car's floor: lower than what anyone's feet stand on, and the
    // car over it. (Beside it, past the edge of the floor, is no fault.)
    if (CARS.has(look.ride.id)) {
      const floor = Math.min(...men.filter(Boolean).flatMap((n) => ['footL', 'footR'].map((f) => (_q.set(n.zones[f].ax, n.zones[f].ay, n.zones[f].az).applyMatrix4(look.body).y - n.zones[f].r))));
      let under = 0;
      for (const p of m.gun) {
        const y = _q.copy(p).applyMatrix4(look.body).y;
        if (floor - y < 0.03 || floor - y < under) continue;
        look.off(p, _o);
        if (_o.hard < 0) continue; // (in it: counted above)
        for (let up = 0.04; up < floor - y + 0.12; up += 0.02) {
          look.off(_p.copy(p).setY(p.y + up), _o);
          if (_o.hard < 0) {
            under = floor - y;
            break;
          }
        }
      }
      add(m.i, 'gun under floor', 'its end', under);
    }
    const roof = look.ride.shape.roof;
    if (roof) {
      const at = (p) => (_q.copy(p).applyMatrix4(look.body), roof.room.at(_q.x, _q.y, _q.z));
      const c = m.zones.chest,
        h = m.zones.head;
      // (His head under it will do: beside the front seats it is open below.)
      if (at(_p.set((c.ax + c.bx) / 2, c.ay, (c.az + c.bz) / 2)) < 0 || at(_p.set((h.ax + h.bx) / 2, (h.ay + h.by) / 2, (h.az + h.bz) / 2)) < 0) {
        // (One that is not in there with him at all, but in the back, reaches through nothing.)
        let out = 0,
          inside = false;
        for (const p of m.gun) {
          const d = at(p);
          inside ||= d < 0;
          if (d > -0.012 && d + 0.012 > out && roof.isWall(_q.x, _q.y, _q.z)) out = d + 0.012; // (clear of it by so much)
        }
        if (inside) add(m.i, 'gun out of roof', 'its end', out);
      }
    }
    add(m.i, 'gun in him', part, self);
    add(m.i, 'gun in vehicle', vp, veh);
    for (const n of men) {
      if (!n || n === m) continue;
      let deep = 0, what = '';
      for (const p of m.gun)
        for (const z of Object.values(n.zones)) {
          const d = z.r - toLine(p, z);
          if (d > deep) (deep = d), (what = `seat ${n.i}'s ${z.part}`);
        }
      add(m.i, 'gun in man', what, deep);
    }
  }
  return out;
}

// Drive one vehicle full of men (menOf(seat) -> who) and list the worst of each
// kind of fault of each man: [{ id, seat, kind, what, cm, state, man }].
export function checkRide(id, men, { drives = DRIVES, eachLook = null } = {}) {
  const worst = new Map();
  for (const d of drives) {
    const ride = new Ride(id, men, d.from);
    for (const [state, go] of d.looks) {
      go(ride);
      const look = new Look(ride);
      eachLook?.(look, state);
      for (const f of faults(look)) {
        const k = `${f.seat}|${f.kind}|${f.kind === 'in vehicle' || f.kind === 'feet' || f.kind === 'hands' ? f.what.split(' ')[0] : ''}`;
        if (f.cm / 100 > LEAST && !(worst.get(k)?.cm >= f.cm)) worst.set(k, { ...f, id, state, man: men[f.seat] });
      }
    }
  }
  return [...worst.values()];
}

// Who sits where: the army's guns and classes in turn along the seats.
export const crew = (army, n, shift = 0, guns = GUNS[army]) => Array.from({ length: n }, (_, i) => ({ army, cls: CLASSES[(i + shift) % CLASSES.length], gun: guns ? guns[(i + shift) % guns.length] : null }));

export function checkAll({ ids = RIDES, shifts = null, noGun = false, onRide = null } = {}) {
  const all = [];
  for (const id of ids)
    for (const army of ['US', 'GE', 'SU'])
      for (let k = 0; k < (shifts ?? GUNS[army].length); k++) {
        const f = checkRide(id, crew(army, new Ride(id, []).v.seats.length, k, noGun ? null : undefined));
        all.push(...f);
        onRide?.(id, army, k, f);
      }
  return all;
}

export const total = (list) => list.reduce((n, f) => n + f.cm, 0);

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2);
  const opt = (n, d) => (args.includes(n) ? Number(args[args.indexOf(n) + 1]) : d);
  const ids = args.filter((a) => RIDES.includes(a));
  const t0 = Date.now();
  const all = checkAll({ ids: ids.length ? ids : RIDES, shifts: args.includes('--quick') ? 2 : null, noGun: args.includes('--nogun') });
  all.sort((a, b) => b.cm - a.cm);
  for (const f of all.slice(0, opt('--top', 30))) console.log(`${f.cm.toFixed(1).padStart(6)} cm  ${f.id} seat ${f.seat}, ${f.state}: ${f.kind}: ${f.what}  (${f.man.army} ${f.man.cls}, ${f.man.gun})`);
  const by = (fn) => {
    const m = new Map();
    for (const f of all) {
      const k = fn(f),
        x = m.get(k) || m.set(k, [0, 0]).get(k);
      x[0] += f.cm;
      x[1]++;
    }
    return [...m].sort((a, b) => b[1][0] - a[1][0]);
  };
  console.log('\nby kind:');
  for (const [k, [c, n]] of by((f) => f.kind)) console.log(`  ${k.padEnd(16)} ${c.toFixed(0).padStart(6)} cm  ${n} faults`);
  console.log('by vehicle:');
  for (const [k, [c, n]] of by((f) => f.id)) console.log(`  ${k.padEnd(16)} ${c.toFixed(0).padStart(6)} cm  ${n} faults`);
  if (args.includes('--seats')) for (const [k, [c, n]] of by((f) => `${f.id} ${f.seat} ${f.kind} ${f.what}`).slice(0, 60)) console.log(`  ${k.padEnd(60)} ${c.toFixed(0).padStart(6)} cm  ${n}`);
  console.log(`\ntotal ${total(all).toFixed(0)} cm in ${all.length} faults (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
