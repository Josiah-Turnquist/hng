// Fits every long gun to every seat of the cars, the lorry and the two-wheelers,
// and writes src/vehicles/seatGuns.js: run it again when a seat's pose or a gun's
// shape changes (tests/seatCheck.test.js tells).
//
//   node tools/fit_seats.mjs                    everything (about half an hour)
//   node tools/fit_seats.mjs gaz67 'back r75'   only these (names as in KEYS), the others kept
//   ... --guns panzerschreck,bazooka_m1a1       only these guns
//   ... --wide                                  try many more ways on a back, and in a seat
//                                               look at him over bumps too (slower)
//
// In the game each length of gun rests in a seat in one way (carSeats.js, and
// `sling` in bikeDefs.js). Most guns do; one with a long magazine, a shield, a
// drum or a thick tube reaches into its owner, the next man or the roof. For each
// such gun the six numbers of its place are moved, little by little, until it is
// clear of all of them (measured as tools/seat_check.mjs measures it), still held
// by the hand that holds it, and still resting on something. A gun that rests well
// as its length has it gets no entry.
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { Ride, CLASSES, GUNS, DRIVES } from './seatScene.mjs';
import { Look, faults, crew } from './seat_check.mjs';
import { deepest } from './pose_check.mjs';
import { bodySurface } from './bodySurface.mjs';
import { WEAPONS } from '../src/weapons/defs.js';
import { MODELS } from '../src/weapons/models/index.js';
import { CAR_SEATS, stowed } from '../src/vehicles/carSeats.js';
import { SEAT_GUNS, SLUNG_GUNS } from '../src/vehicles/seatGuns.js';
import { RIDERS } from '../src/vehicles/bikeDefs.js';
import { B } from '../src/actors/soldierRig.js';

console.warn = () => {};
const FILE = new URL('../src/vehicles/seatGuns.js', import.meta.url);
const LONG = ['semi', 'carbine', 'assault', 'rifle', 'smg', 'lmg', 'launcher', 'atRifle', 'sniper'];
export const ALL_GUNS = [...new Set(Object.entries(WEAPONS).filter(([, d]) => LONG.includes(d.type)).map(([id, d]) => (MODELS[d.model] ? d.model : id)))];

// Each place a gun is carried in: who is looked at, and in which rides.
// [vehicle, his seat, the seats filled, the state it is looked at in]
const KEYS = {};
for (const id of ['willys_mb', 'kubelwagen', 'gaz67', 'opel_blitz'])
  for (let i = 0; i < (id === 'opel_blitz' ? 2 : 4); i++) KEYS[`${id} ${i}`] = [[id, i, [0, 1, 2, 3], i ? 0 : -0.8], [id, i, [0, 1, 2, 3], i ? 0 : 0.8]].slice(i ? 1 : 0);
KEYS['opel_blitz bench'] = [['opel_blitz', 3, [2, 3, 4, 8, 9, 10], 0], ['opel_blitz', 9, [2, 3, 4, 8, 9, 10], 0]];
const both = (id, seat, seats) => [[id, seat, seats, 'left'], [id, seat, seats, 'right'], [id, seat, seats, 'still']];
Object.assign(KEYS, {
  'back bicycle': both('bicycle', 0, [0]),
  'back wla': [...both('wla', 0, [0]), ...both('wla_sidecar', 0, [0, 1])],
  'back r75': [...both('r75', 0, [0, 1]), ...both('r75_sidecar', 0, [0, 1, 2])],
  'back m72': [...both('m72', 0, [0, 1]), ...both('m72_sidecar', 0, [0, 1, 2])],
  'back pillion': [...both('r75', 1, [0, 1]), ['m72', 1, [0, 1], 'left'], ['r75_sidecar', 2, [0, 1, 2], 'right'], ['m72_sidecar', 2, [0, 1, 2], 'left']],
  'back wla_sidecar': both('wla_sidecar', 1, [0, 1]),
  'back r75_sidecar': both('r75_sidecar', 1, [0, 1, 2]),
  'back m72_sidecar': both('m72_sidecar', 1, [0, 1, 2]),
});

const WIDE = process.argv.includes('--wide'); // (and mind the worst of the rides)
const HEAD = 0.09; // (m: so far a gun on a back stays from the next man's head)
const SLANT = 0.85; // (rad: no further off upright than this, if it can be)
const HIGH = 0.22; // (m: and is no higher up it than this)
const CLEAR = 0.05; // (what a place may cost to be left as it is)
const SMALL = 0.6; // (cm: not worth moving a gun for)
const OFF_GROUND = 0.4; // (m)
const PRESSED = 2.5; // (cm: so far a gun on his back may press into his pack and his clothes)
const _deep = {};
const _d = new THREE.Vector3(),
  _y = new THREE.Vector3();
// How badly it goes, for the man looked at.
function cost(R, start, now, tell = null) {
  let c = 0,
    worst = 0;
  for (const r of R) {
    const s = r.ride.men[r.seat];
    // (The place it was given is remembered, in the seat and on the back: look again.)
    for (const m of r.ride.men) {
      if (m?.view.sit) m.view.sit._gunOf = null;
      if (m) m.view.slungOf = undefined;
      if (m?.model.anim.mount) m.model.anim.mount.lies = null;
    }
    r.ride.draw(r.back ? 1e-5 : 1 / 30); // (in a turn he sways: as he is at that moment)
    const L = new Look(r.ride);
    // (Over bumps: what the next men have of him in them, too.)
    const his = r.bumps ? faults(L).filter((f) => f.seat === r.seat || f.what.startsWith(`seat ${r.seat}'s`) || f.what.includes(` seat ${r.seat}'s`)) : faults(L, r.seat);
    for (const f of his) {
      if (!/gun|hands|in man/.test(f.kind) && (r.back || !/^(hand|forearm)/.test(f.what))) continue;
      const x = f.cm - SMALL;
      if (x > 0) c += x * (1 + 0.08 * x);
      const counts = f.kind.startsWith('gun') || (r.bumps && f.kind === 'in man');
      if (counts) worst = Math.max(worst, x);
      if (tell && f.cm > (tell.cm || 1) && counts) tell.cm = f.cm, (tell.what = f.kind);
    }
    const mp = s.model.anim.mp;
    if (r.back) {
      // It hangs from his shoulders, not over them.
      if (now) c += Math.max(0, now[1] - HIGH) * 200;
      // Across his back, not level like a bar behind it, and not far off to a side.
      if (now) {
        const level = Math.acos(Math.min(1, Math.abs(Math.cos(now[3]) * Math.cos(now[4]))));
        c += Math.max(0, level - SLANT) * 14 + Math.max(0, Math.abs(now[4]) - 0.12) * 10 + Math.max(0, Math.abs(now[0]) - 0.1) * 60;
      }
      // Nor does a long one hang down to the ground behind the wheel.
      let low = 9;
      const model = r.ride.v.model.root;
      for (const p of L.men[r.seat].gun) low = Math.min(low, model.worldToLocal(_d.copy(p)).y);
      c += Math.max(0, OFF_GROUND - low) * 60;
      // It lies on his pack, not in it: here as he is drawn, straps, roll and all.
      if (r.packed) {
        deepest(r.packed, _deep, () => -99);
        const x = _deep.body * 100 - PRESSED;
        if (x > 0) c += x * 2.5 * R.length ** 0.5;
        if (tell && x > 1 && !(tell.cm > _deep.body * 100)) (tell.cm = _deep.body * 100), (tell.what = _deep.where);
      }
      // Nor right beside another man's head: the shield of a Panzerschreck did not
      // touch the passenger's, but it was in front of his nose.
      for (const n of L.men) {
        if (!n || n.i === r.seat) continue;
        const h = n.zones.head;
        _y.set(h.ax + h.bx, h.ay + h.by, h.az + h.bz).multiplyScalar(0.5);
        let near = 9;
        for (const p of L.men[r.seat].gun) near = Math.min(near, p.distanceTo(_y) - h.r);
        c += Math.max(0, HEAD - near) * 100;
      }
    } else {
      // The wrist no further bent than it goes easily.
      for (const [e, h] of [[B.forearmL, B.handL], [B.forearmR, B.handR]]) {
        _d.copy(mp.p[h]).sub(mp.p[e]).normalize();
        const a = Math.acos(Math.min(1, _d.dot(_y.set(0, -1, 0).applyQuaternion(mp.q[h]))));
        if (a > 0.6) c += (a - 0.6) * 8;
      }
      // Nor the arm that holds it straight out.
      for (const u of [B.upperArmL, B.upperArmR]) {
        const bend = _d.copy(mp.p[u + 1]).sub(mp.p[u]).angleTo(_y.copy(mp.p[u + 2]).sub(mp.p[u + 1]));
        c += Math.max(0, 0.5 - bend) * 12;
        if (tell && bend < 0.25 && !(tell.cm > 2)) (tell.cm = 2), (tell.what = 'gun held with a straight arm');
      }
      // It rests on something: the floor, the seat, his thighs.
      let near = 9;
      const o = {},
        m = L.men[r.seat];
      for (const p of m.gun) {
        L.off(p, o);
        near = Math.min(near, o.hard, o.soft);
        for (const t of ['thighL', 'thighR']) {
          const z = m.zones[t];
          const u = [z.bx - z.ax, z.by - z.ay, z.bz - z.az];
          const k = Math.min(1, Math.max(0, ((p.x - z.ax) * u[0] + (p.y - z.ay) * u[1] + (p.z - z.az) * u[2]) / (u[0] ** 2 + u[1] ** 2 + u[2] ** 2)));
          near = Math.min(near, Math.hypot(p.x - z.ax - k * u[0], p.y - z.ay - k * u[1], p.z - z.az - k * u[2]) - z.r);
        }
      }
      if (near > 0.01) c += (near - 0.01) * 80;
      // And it does not stick far out over the side.
      let wide = 0;
      const inv = r.ride.v.model.root.matrixWorld.clone().invert();
      for (const p of m.gun) wide = Math.max(wide, Math.abs(_d.copy(p).applyMatrix4(inv).x) - r.ride.v.def.dims[0] / 2);
      c += wide * 15;
      // Nor, from a bench, into the place of the men across.
      if (r.bench) {
        let over = 0;
        for (const p of m.gun) over = Math.max(over, -Math.sign(s.model.root.position.x - r.ride.v.model.root.position.x) * _d.copy(p).applyMatrix4(inv).x);
        c += Math.max(0, over - 0.02) * 150;
      }
    }
  }
  c /= R.length;
  // (One bad case is not made good by five clean ones: WIDE.)
  if (WIDE) c += worst;
  if (start && !R[0].back) {
    // (No further from the usual way than it must.)
    const o = start.length - 6;
    if (start.length === now.length && start[0] === now[0]) for (let i = 0; i < 6; i++) c += (o || i !== 2 ? 1 : 0) * Math.abs(start[o + i] - now[now.length - 6 + i]) * (i < 3 ? (o ? 3 : 14) : o ? 0.4 : 1.5);
  }
  return c;
}

const OTHERS = {
  // Stood on its butt, or laid along or across the vehicle; and on his lap.
  seat: [[1, 0, -0.28, -0.4, 0, 0, 0], [1, 0, -0.28, -0.45, 0, -0.35, 0], [1, 0, -0.28, -0.45, 0.3, -0.3, 0], [1, 0, -0.28, -0.45, -0.3, -0.3, 0], [1, 0, -0.28, -0.3, 0, -0.7, 0], [1, 0, -0.28, -0.35, 0.5, -0.5, 1.5], [1, 0, -0.28, -0.35, -0.5, -0.5, 1.5],
    [1, -0.28, -0.28, -0.2, 0, -0.3, 0], [1, 0.28, -0.28, -0.2, 0, -0.3, 0], [1, -0.28, -0.28, 0.1, 0, -0.8, 0], [1, 0.28, -0.28, 0.1, 0, -0.8, 0], [1, -0.28, -0.25, 0.3, 0, -1.3, 0], [1, 0.28, -0.25, 0.3, 0, -1.3, 0],
    [1, 0.02, -0.28, -0.42, 0, -0.25, 1.5], [1, 0.02, -0.28, -0.42, 0, -0.25, -1.5], [1, 0.02, -0.28, -0.42, 0, -0.25, 3.1], [1, 0.1, -0.28, -0.5, 0, 0.3, 1.5]],
  lap: [[0, 0.06, 0.24, -0.26, 0.6, 0.5, 0], [0, 0.1, 0.24, -0.2, 0.9, 0.6, 0.3], [0, 0.05, 0.27, -0.3, 0.9, 0.4, -0.3], [0, 0.14, 0.24, -0.2, 1.3, 0.3, 0.2], [0, 0.1, 0.22, -0.16, 0.4, 0.7, 0], [0, 0.16, 0.22, -0.24, 1.35, 0.15, 1.2]],
  wheel: [[1, -0.2, 0.35, -0.8, 1.5, 0, 0], [1, -0.2, 0.35, -0.8, 1.4, 0, -1.5], [1, 0.33, -0.28, -0.1, 0, 0.25, 0], [1, 0.33, -0.28, -0.3, 0, 0.5, 1.5], [1, 0.33, -0.2, -0.3, 0, 0.9, 0], [1, 0.33, -0.2, 0.1, 0, -0.5, 0], [1, 0.8, 0.3, -0.75, -1.5, 0, 0], [1, 0.33, -0.25, 0.3, 0, -1.3, 0], [1, -0.3, -0.2, 0.1, 0, -0.5, 0], [1, 0.33, -0.28, -0.05, 0.2, -0.2, 1.5]],
  // (Muzzle up over the one shoulder or the other, or down; sights out, or flat.)
  back: [[0, -0.05, 0.26, 0.7, 0, 0], [0, -0.05, 0.26, -0.7, 0, 0], [0, 0.05, 0.26, 2.4, 0, 0], [0, 0.05, 0.26, -2.4, 0, 0], [0, 0, 0.26, 0.7, 0, 1.5], [0, 0, 0.26, -0.7, 0, 1.5], [0, 0, 0.26, 0.7, 0, -1.5], [0, 0, 0.26, -0.7, 0, -1.5], [0, 0.1, 0.26, 2.4, 0, 1.5], [0, 0.1, 0.26, -2.4, 0, -1.5], [0, 0, 0.26, 0.4, 0, 0], [0, 0, 0.26, -0.4, 0, 0], [0, 0, 0.26, 1, 0, 0], [0, 0, 0.26, -1, 0, 0],
    [0.06, -0.04, 0.26, 0.7, 0.1, 0], [0.03, -0.05, 0.24, 0.5, 0.1, -1.5], [0.03, -0.05, 0.24, 0.9, 0.1, 1.5], [0, 0, 0.27, 1.2, 0.1, 0], [0, -0.15, 0.27, 1.5, 0, 0], [0.1, 0, 0.26, 0.25, 0.15, 0], [-0.1, 0, 0.26, -0.5, 0.1, 0], [0.16, 0, 0.24, 0.05, 0.1, 1.5], [0, -0.25, 0.26, 1.5, 0, 1.5]],
};

function fit(key, gun) {
  const back = key.startsWith('back ');
  const name = back ? key.slice(5) : key;
  const T = ((back ? SLUNG_GUNS : SEAT_GUNS)[name] ??= {});
  const was = T[gun];
  delete T[gun];
  if (!back && stowed(KEYS[key][0][0], KEYS[key][0][1], gun)) return {}; // (carried elsewhere)
  // (--wide: and with each kind of soldier in the saddle, his pack with him.)
  // (In a seat: and at three moments over bumps, where he is thrown about.)
  const looks = WIDE && !back ? [...KEYS[key], ...[2, 2.17, 2.51].map((t) => [...KEYS[key][0].slice(0, 3), { bumps: t }])] : KEYS[key];
  const rides = WIDE ? looks.flatMap((k) => CLASSES.map((_, c) => [...k, c])) : looks;
  // (On a back: and once on an infantryman, who has the most on it.)
  if (back) rides.push([KEYS[key][0][0], KEYS[key][0][1], KEYS[key][0][2], 'still', (4 - KEYS[key][0][1]) % 4, true]);
  const R = rides.map(([id, seat, seats, state, kind = 0, pack = false]) => {
    const n = new Ride(id, []).v.seats.length;
    if (back && !pack && !WIDE) {
      // (The very moments seat_check looks at, with the same men beside him: once
      // he had settled in the turn his gun was clear of all that it swings into.)
      const all = GUNS[Object.keys(ARMIES).find((a) => ARMIES[a].test(gun)) || 'US'],
        army = Object.keys(GUNS).find((a) => GUNS[a] === all),
        at = all.indexOf(gun);
      const men = crew(army, n, (((at < 0 ? 0 : at) - seat) % all.length + all.length) % all.length);
      men[seat].gun = gun;
      men.forEach((m, i) => seats.includes(i) || (men[i] = null));
      const ride = new Ride(id, men, DRIVES[0].from);
      for (const [name, go] of DRIVES[0].looks) {
        go(ride);
        if (name === state) break;
      }
      return { ride, seat, back };
    }
    const army = Object.keys(ARMIES).find((a) => ARMIES[a].test(gun)) || 'US';
    const men = Array.from({ length: n }, (_, i) => (seats.includes(i) ? { army, cls: CLASSES[(i + kind) % 4], gun } : null));
    const bumps = state?.bumps;
    const ride = new Ride(id, men, bumps ? -75 : 0);
    if (bumps) ride.run(bumps - 0.4, (v) => (Math.abs(v.speed) < 7 ? 1 : 0)).run(0.4, (v) => (Math.abs(v.speed) < 7 ? 1 : 0), 0, { draw: true });
    else if (back) {
      if (state === 'still') ride.run(0.8);
      else ride.run(WIDE ? 3 : 0, 1).run(WIDE ? 0.6 : 1, (v) => (Math.abs(v.speed) < 6 ? 1 : 0), state === 'left' ? -1 : 1).run(WIDE ? 0.8 : 0.5, (v) => (Math.abs(v.speed) < 6 ? 1 : 0), state === 'left' ? -1 : 1, { draw: true });
    } else {
      ride.run(1);
      ride.v.steer = state;
    }
    if (!bumps) for (let i = 0; i < 15; i++) ride.draw(1 / 15);
    return { ride, seat, back, bench: key.endsWith('bench'), bumps, packed: pack && { m: ride.men[seat].model, S: bodySurface(ride.men[seat].model) } };
  });
  const s = R[0].ride.men[R[0].seat];
  const a = s.model.arms.info.anchors,
    long = (a.shoulder || a.gripR).z - a.muzzle.z;
  let start,
    others;
  if (back) {
    const P = RIDERS[name];
    start = [...(P.slung && long < 1 ? P.slung : P.sling)];
    others = OTHERS.back;
  } else {
    const [id, i] = [KEYS[key][0][0], KEYS[key][0][1]];
    const S = CAR_SEATS[id].seats[i];
    const wheel = S.hands[0] === 'wheel';
    start = [long < 1 && !wheel ? 0 : 1, ...S.guns[long < 1 ? 'short' : long < 1.3 ? 'long' : 'huge']];
    others = wheel ? OTHERS.wheel : [...OTHERS.seat, ...(long < 1.1 ? OTHERS.lap : [])];
  }
  const tell = {};
  if (was && back) {
    // (Clear where it is: there it stays.)
    T[gun] = was;
    if (cost(R, null, was) < CLEAR) return {};
    delete T[gun];
  }
  const usual = cost(R, null, start, tell);
  if (!(tell.cm > 1.2) && !(back && usual > 1)) return { usual, best: usual };
  const at = (P) => {
    T[gun] = P;
    return cost(R, start, P);
  };
  if (WIDE && back) {
    // (What suits one machine may suit another.)
    for (const o of Object.values(SLUNG_GUNS)) if (o !== T && o[gun]) others = [...others, o[gun]];
    // Every way it can hang, at a few heights and distances from his back.
    others = [...others];
    for (const y of [-0.15, 0, 0.17])
      for (const z of [0.2, 0.26])
        for (let a = -1.5; a <= 1.6; a += 0.3) for (const n of [-0.3, 0.1, 0.4]) others.push([0, y, z, a, n, 0]);
  }
  const list = [];
  for (const P of [start, ...(was ? [was] : []), ...others]) {
    list.push({ P: [...P], c: at([...P]) });
    if (back && list.at(-1).c < CLEAR) break; // (nothing the matter with that)
  }
  list.sort((x, y) => x.c - y.c);
  let best = null;
  for (const { P, c: c0 } of list.slice(0, WIDE ? 8 : back ? 2 : 3)) {
    let c = c0;
    const o = P.length - 6;
    for (let step = 1; step > (back ? 0.2 : 0.1) && !(back && c < CLEAR); step *= 0.5)
      for (let pass = 0; pass < 2; pass++)
        for (let j = 0; j < 6; j++)
          if (!back || j !== 2) // (how far out is worked out for each man: src/vehicles/onBack.js)
          for (const sign of [1, -1])
            for (let n = 0; n < 6; n++) {
              const keep = P[o + j];
              P[o + j] += sign * step * (j < 3 ? 0.04 : 0.16);
              const x = at(P);
              if (x < c - 0.02) c = x;
              else {
                P[o + j] = keep;
                break;
              }
            }
    if (!best || c < best.c - (back ? CLEAR : 0)) best = { P: P.map((x, i) => (o && !i ? x : Math.round(x * 1000) / 1000)), c };
  }
  const end = {};
  T[gun] = best.P;
  let got = cost(R, null, best.P, end);
  // (What it has now stays, if nothing better was found.)
  if (was) {
    T[gun] = was;
    const e = {};
    const c = cost(R, null, was, e);
    if (c <= got) (got = c), Object.assign(end, { cm: 0, what: '' }, e);
    else T[gun] = best.P;
  }
  if (got > usual * 0.8) delete T[gun];
  return { usual, best: Math.min(got, usual), was: tell.cm ? `${tell.what} ${tell.cm.toFixed(1)}` : "level", now: end.cm ? `${end.what} ${end.cm.toFixed(1)}` : 'clear', kept: !!T[gun] };
}
const ARMIES = { GE: /kar98|mp40|mp34|stg44|mg42|mg34|gewehr|fg42|panzer/, SU: /mosin|ppsh|ppd|pps43|svt|avs|dp28|ptrd/ };

const args = process.argv.slice(2).filter((a) => a !== '--wide');
const gi = args.indexOf('--guns');
const guns = gi >= 0 ? args.splice(gi, 2)[1].split(',') : ALL_GUNS;
const keys = Object.keys(KEYS).filter((k) => !args.length || args.some((a) => k === a || k.startsWith(`${a} `)));
for (const key of keys) {
  for (const gun of guns) {
    const r = fit(key, gun);
    if (r.was) console.log(`${key.padEnd(18)} ${gun.padEnd(18)} ${r.usual.toFixed(1).padStart(6)} -> ${r.best.toFixed(1).padStart(6)}   ${r.was} cm -> ${r.now}${r.kept ? '' : ' (left as it was)'}`);
  }
  await save(key);
}

// (Read again first: another run may have written its own.)
async function save(key) {
  const back = key.startsWith('back '),
    name = back ? key.slice(5) : key;
  const text = readFileSync(FILE, 'utf8');
  const { SEAT_GUNS: seats, SLUNG_GUNS: slung } = await import(`${FILE}?${Date.now()}`);
  const all = { SEAT_GUNS: { ...seats }, SLUNG_GUNS: { ...slung } };
  const mine = (back ? SLUNG_GUNS : SEAT_GUNS)[name];
  all[back ? 'SLUNG_GUNS' : 'SEAT_GUNS'][name] = mine;
  const block = (T) => `{\n${Object.keys(T).filter((k) => Object.keys(T[k]).length).sort().map((k) => `  '${k}': {\n${Object.keys(T[k]).sort().map((g) => `    ${g}: [${T[k][g].join(', ')}],\n`).join('')}  },\n`).join('')}}`;
  writeFileSync(FILE, `${text.slice(0, text.indexOf('export const SEAT_GUNS'))}export const SEAT_GUNS = ${block(all.SEAT_GUNS)};\nexport const SLUNG_GUNS = ${block(all.SLUNG_GUNS)};\n`);
}
