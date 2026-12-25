// How the bicycles and motorcycles of a battle are used, and what they cost.
//
//   node tools/rides.mjs                 rides over seeds 1 to 6 (12 a side, 8 minutes each),
//                                        then the count and cost at 30 a side
//   node tools/rides.mjs --seeds 1,2     only these seeds
//   node tools/rides.mjs --minutes 4     shorter battles
//   node tools/rides.mjs --no-cost       skip the 30 a side count and timing
//   node tools/rides.mjs --cost-only     only the 30 a side count and timing
//   node tools/rides.mjs --each          also each place by itself: how often its machine was ridden
//
// It prints:
//   - how many machines of each kind are placed, and where (the rows of two
//     bicycles where a side comes in, a bicycle at each other point, each
//     army's motorcycles, and once bicycles by village doors), and how many
//     of those are ever ridden by a bot, and how far;
//   - how many rides are started and how each ended: got off near the goal
//     ('there'), got off on seeing the enemy ('enemy'), gave up stuck
//     ('stuck'), found no route ('no route'), thrown off or wrecked, killed,
//     or never got on (walked to it and did not reach it);
//   - where the rides given up stuck ended, and the nearest solid thing there;
//   - the time riders spent stopped while riding (under half a meter a second);
//   - at 30 a side: the vehicles in the battle, and how long a battle step takes
//     with all the machines, with them standing but nobody riding one (what
//     standing machines cost by themselves), and with them taken away. (The
//     battles play out differently, so the step times move by a few tenths of
//     a millisecond from run to run.)
import { makeBattle } from '../src/server/battle.js';
import { BikeStands } from '../src/vehicles/bikeSpots.js';
import { BikeRide } from '../src/ai/riderBot.js';
import { Bike } from '../src/vehicles/bike.js';
import { FLAG_SOLID, RayHit } from '../src/physics/collision.js';

const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const SEEDS = args.includes('--cost-only') ? [] : arg('--seeds', '1,2,3,4,5,6').split(',').map(Number);
const MINUTES = Number(arg('--minutes', 8));
const PER_SIDE = Number(arg('--per-side', 12));
const DT = 1 / 60;

// Every machine placed is tagged with where it was placed: the placing calls
// of BikeStands are wrapped (placeAssaultBikes calls row() for the pairs where
// a side comes in, park() with a team for an army's motorcycles and without
// for the bicycle at another point, byDoor() for the village doors).
let placing = null;
const wrap = (name, kind) => {
  const was = BikeStands.prototype[name];
  if (!was) return; // (byDoor: there were bicycles by the village doors until December 2026)
  BikeStands.prototype[name] = function (...a) {
    placing = typeof kind === 'function' ? kind(...a) : kind;
    const out = was.apply(this, a);
    placing = null;
    return out;
  };
};
wrap('row', 'row where a side comes in');
wrap('park', (id, x, z, yaw, o = {}) => (o.team !== null && o.team !== undefined ? 'army motorcycle' : 'bicycle at a point'));
wrap('byDoor', 'village door');
const spawnWas = BikeStands.prototype._spawn;
BikeStands.prototype._spawn = function (...a) {
  const v = spawnWas.apply(this, a);
  this.spots[this.spots.length - 1].kind = placing || 'other';
  return v;
};

// Each ride: when it started, how it ended, and how long it was stopped.
let rides = [];
const mountedWas = BikeRide.prototype._mounted;
BikeRide.prototype._mounted = function () {
  const p = this.v.body.position;
  this.rec = { kind: this.v.def.id, from: { x: p.x, z: p.z }, t0: this.game.time, stoppedT: 0, stuckN: 0, why: null, ride: this };
  rides.push(this.rec);
  return mountedWas.call(this);
};
const updateWas = BikeRide.prototype.update;
BikeRide.prototype.update = function (dt) {
  const r = this.rec;
  if (r && this.phase === 'ride' && Math.abs(this.v.speed) < 0.5) r.stoppedT += dt;
  // (Each time he is stuck: counted by stops, or before there was a count of
  // them by stuckN, which went up each time.)
  const stops = () => this.stops ?? this.stuckN;
  const n0 = stops();
  const going = updateWas.call(this, dt);
  if (r && stops() > n0) r.stuckN++;
  return going;
};
const endWas = BikeRide.prototype._end;
BikeRide.prototype._end = function () {
  const r = this.rec;
  if (!r) walkedOnly++;
  else if (!r.why) {
    const p = this.v.body.position;
    r.why = this.why || (!this.s.alive ? 'killed' : this.s.vehicle !== this.v ? 'thrown or wrecked' : 'other');
    r.to = { x: p.x, z: p.z };
    r.t1 = this.game.time;
    if (r.why === 'stuck') r.against = nearestSolid(this.game, this.v);
  }
  return endWas.call(this);
};
let walkedOnly = 0;

// The cost of each machine's own step.
let bikeStepMs = 0;
const stepWas = Bike.prototype.step;
Bike.prototype.step = function (dt) {
  const t = performance.now();
  stepWas.call(this, dt);
  bikeStepMs += performance.now() - t;
};

// The nearest solid thing round a machine, by rays out to 5 m all round at
// knee height (its own boxes left out): a tree trunk, a hedge bank or hedge,
// another vehicle, or a wall of some material.
const _hit = new RayHit();
function nearestSolid(g, v) {
  const coll = g.world.collision;
  const p = v.body.position;
  const y = g.world.hf.getHeight(p.x, p.z) + 0.5;
  let best = null;
  if (v.proxies) for (const q of v.proxies) q.box.enabled = false;
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    if (!coll.raycast(p.x, y, p.z, Math.sin(a), 0, Math.cos(a), 5, _hit, FLAG_SOLID, false)) continue;
    if (!best || _hit.t < best.d) best = { d: _hit.t, box: _hit.box };
  }
  if (v.proxies) for (const q of v.proxies) q.box.enabled = true;
  if (!best) return 'nothing within 5 m';
  const b = best.box;
  const what = b?.tree ? 'tree' : b?.owner?.isVehicle ? `vehicle (${b.owner.def.id})` : b?.material === 'soil' ? 'hedge bank' : b?.material === 'foliage' ? 'hedge' : `wall (${b?.material})`;
  return `${what} ${best.d.toFixed(1)} m`;
}

const fmt = (x) => (typeof x === 'number' ? (Number.isInteger(x) ? String(x) : x.toFixed(x < 1 ? 2 : 1)) : String(x));
function table(rows, cols) {
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => fmt(r[c]).length)));
  console.log(cols.map((c, i) => c.padEnd(w[i])).join('  '));
  for (const r of rows) console.log(cols.map((c, i) => fmt(r[c]).padEnd(w[i])).join('  '));
}

// ---------------------------------------------------------------- the rides
const places = new Map(); // kind of place -> { placed, ridden, km }
const each = new Map(); // each place -> { battles, ridden in, km }
const outcomes = new Map();
const stuckAt = [];
let stoppedT = 0,
  rideT = 0,
  stuckEvents = 0,
  started = 0;
for (const seed of SEEDS) {
  rides = [];
  walkedOnly = 0;
  const g = await makeBattle({ perSide: PER_SIDE, vehicles: true, seed });
  const spots = g.mode.bikes.spots;
  // Distance each place's machine was ridden by a bot (whichever machine
  // stands for it: a wreck is replaced).
  const dist = spots.map(() => 0);
  const last = spots.map((s) => ({ x: s.v.body.position.x, z: s.v.body.position.z }));
  for (let i = 0; i < MINUTES * 60 * 60; i++) {
    g.update(DT);
    for (let k = 0; k < spots.length; k++) {
      const v = spots[k].v;
      const p = v.body.position;
      const d = Math.hypot(p.x - last[k].x, p.z - last[k].z);
      if (d < 5 && v.occupants[0]?.brain) dist[k] += d;
      last[k].x = p.x;
      last[k].z = p.z;
    }
  }
  for (let k = 0; k < spots.length; k++) {
    const s = spots[k];
    // Each place by itself too (the same places in every battle on the map),
    // named by the nearest point.
    const pt = g.mode.points.reduce((a, q) => (Math.hypot(q.x - s.x, q.z - s.z) < Math.hypot(a.x - s.x, a.z - s.z) ? q : a));
    const pkey = `${s.kind} ${s.id} ${s.x.toFixed(0)},${s.z.toFixed(0)}`;
    const pe = each.get(pkey) || { place: s.kind, machine: s.id, at: `(${s.x.toFixed(0)}, ${s.z.toFixed(0)})`, point: `${pt.id} (${pt.kind})`, battles: 0, 'ridden in': 0, km: 0 };
    pe.battles++;
    if (dist[k] > 20) pe['ridden in']++;
    pe.km += dist[k] / 1000;
    each.set(pkey, pe);
    const key = `${s.kind}: ${s.id}`;
    const e = places.get(key) || { place: s.kind, machine: s.id, placed: 0, ridden: 0, km: 0 };
    e.placed++;
    if (dist[k] > 20) e.ridden++;
    e.km += dist[k] / 1000;
    places.set(key, e);
  }
  for (const r of rides) {
    // (A rider killed in the saddle is dropped by his brain without ending the ride.)
    if (!r.why) r.why = r.ride.s.vehicle === r.ride.v ? 'still riding at the end' : 'killed';
    r.ride = null; // (it holds the whole battle)
    started++;
    outcomes.set(r.why, (outcomes.get(r.why) || 0) + 1);
    stoppedT += r.stoppedT;
    rideT += (r.t1 ?? g.time) - r.t0;
    stuckEvents += r.stuckN;
    if (r.why === 'stuck') stuckAt.push({ seed, kind: r.kind, at: `(${r.to.x.toFixed(0)}, ${r.to.z.toFixed(0)})`, against: r.against, stops: r.stuckN });
  }
  outcomes.set('never got on', (outcomes.get('never got on') || 0) + walkedOnly);
  console.error(`seed ${seed}: ${rides.length} rides`);
}

if (SEEDS.length) {
  console.log(`\nMachines placed and ridden by bots (${PER_SIDE} a side, seeds ${SEEDS.join(', ')}, ${MINUTES} minutes each; counts summed over the battles)`);
  table(
    [...places.values()].sort((a, b) => a.place.localeCompare(b.place)),
    ['place', 'machine', 'placed', 'ridden', 'km'],
  );
  if (args.includes('--each')) {
    console.log('\nEach place');
    table(
      [...each.values()].sort((a, b) => a.place.localeCompare(b.place) || a.point.localeCompare(b.point)),
      ['place', 'machine', 'at', 'point', 'battles', 'ridden in', 'km'],
    );
  }
  console.log(`\nRides (${started} got on)`);
  table(
    [...outcomes].map(([why, n]) => ({ ended: why, rides: n })),
    ['ended', 'rides'],
  );
  console.log(`\nTimes stopped and stuck (backed off or turned): ${stuckEvents}`);
  console.log(`Time riding: ${(rideT / 60).toFixed(1)} min; stopped while riding: ${(stoppedT / 60).toFixed(1)} min (${((100 * stoppedT) / Math.max(1, rideT)).toFixed(0)}%)`);
  if (stuckAt.length) {
    console.log('\nRides given up stuck');
    table(stuckAt, ['seed', 'kind', 'at', 'against', 'stops']);
  }
}

// ---------------------------------------------------------------- 30 a side: the count and the cost
if (!args.includes('--no-cost')) {
  const SECONDS = 60;
  // strip: take the machines away; still: keep them, but nobody rides one
  // (what standing machines cost by themselves).
  const run = async (strip, still = false) => {
    const g = await makeBattle({ perSide: 30, vehicles: true, seed: 1 });
    const kinds = {};
    for (const v of g.vehicles) kinds[v.def.id] = (kinds[v.def.id] || 0) + 1;
    if (strip) {
      // Take every bicycle and motorcycle away again (the jeeps stay; the
      // tanks come later with their crews).
      for (const s of g.mode.bikes.spots) {
        s.v.removeFromWorld();
        g.vehicles.splice(g.vehicles.indexOf(s.v), 1);
      }
      g.mode.bikes.spots.length = 0;
    }
    const noRides = () => {
      if (still) for (const o of g.soldiers) if (o.brain) o.brain.noRideUntil = Infinity;
    };
    // A little to let everyone set off, then timed.
    for (let i = 0; i < 300; i++) {
      noRides();
      g.update(DT);
    }
    bikeStepMs = 0;
    let standsMs = 0;
    const standsWas = g.mode.bikes.update.bind(g.mode.bikes);
    g.mode.bikes.update = (dt) => {
      const t = performance.now();
      standsWas(dt);
      standsMs += performance.now() - t;
    };
    const t0 = performance.now();
    const n = SECONDS * 60;
    for (let i = 0; i < n; i++) {
      if (i % 60 === 0) noRides();
      g.update(DT);
    }
    const ms = performance.now() - t0;
    return { kinds, vehicles: g.vehicles.length, step: ms / n, bikes: bikeStepMs / n, stands: standsMs / n };
  };
  const all = await run(false);
  const still = await run(false, true);
  const none = await run(true);
  console.log('\nVehicles in a 30 a side battle (seed 1, before the tanks come)');
  console.log(
    Object.entries(all.kinds)
      .map(([k, n]) => `${k} ${n}`)
      .join(', '),
    `(${Object.values(all.kinds).reduce((a, b) => a + b, 0)} in all)`,
  );
  console.log(`\nA battle step, 30 a side, seed 1, ${SECONDS} s timed (ms a step)`);
  table(
    [
      { battle: 'with the bicycles and motorcycles', vehicles: all.vehicles, step: all.step, 'machines own steps': all.bikes, 'their places (stands)': all.stands },
      { battle: 'with them, nobody riding', vehicles: still.vehicles, step: still.step, 'machines own steps': still.bikes, 'their places (stands)': still.stands },
      { battle: 'with them taken away', vehicles: none.vehicles, step: none.step, 'machines own steps': none.bikes, 'their places (stands)': none.stands },
    ],
    ['battle', 'vehicles', 'step', 'machines own steps', 'their places (stands)'],
  );
}
