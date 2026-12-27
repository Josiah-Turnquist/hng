// Bots on bicycles and motorcycles. With a long way to go (more than about 200 m
// to the point its side is fighting over) and no enemy in sight, a bot takes a
// free bicycle or motorcycle nearby, rides it along a route that keeps to the
// roads and village streets where it can, and gets off short of the goal (or as
// soon as it sees the enemy) to fight on foot. A bot taking a sidecar outfit
// waves a comrade into the sidecar, who works its machine gun on the way.
//
// BotBrain owns a ride while it lasts: ride.update(dt) returns true while it
// controls the soldier, false once it is over (the brain then carries on).
import * as THREE from 'three';
import { approach, clamp, wrapAngle, gaussRandom, DEG, G, rand } from '../core/math.js';
import { SURF } from '../world/heightfield.js';
import { LOCK_USE } from '../vehicles/bike.js';
import { FLAG_SOLID, RayHit } from '../physics/collision.js';
import { STANCE } from '../actors/body.js';

const RIDE_MIN = 200; // m to the goal before a ride is worth it
const SEARCH = 45; // m he'll walk to get a bike
const DISMOUNT = 55; // m short of the goal's edge he gets off
const SPOT_STOP = 260; // m: an enemy seen closer than this, he gets off to fight
const FEEL_CREEP = 1.5; // m/s he keeps up while steering round something close ahead
const REACH_OUTFIT = 2.2; // m from the seat a man can get on a sidecar outfit from (1.7 on a solo machine)
const FORD_DEEP = 0.5; // m of water that closes a place to two wheels
const BESIDE_IT = 0.45; // m from its side: where he goes to get on
const DRAWS = 0.8; // m/s: how fast he draws it out by one hand
const SUNK = 1; // m of water he does not try to ride out of again
const BANK = 14; // m from the end of a route that stops at deep water, there he gets off
const WET_LOOK = 24; // m: so far ahead at most he looks for deep water
const BANK_BRAKE = 0.8; // m/s2 he can count on to stop, down the steepest bank
const LOOK_MIN = 3; // m: the shortest he aims along his route, however close what it goes round
const STUCK_TIME = 3; // s stopped before he decides he is stuck
const STUCK_PLACE = 8; // m: stuck again this near where he was stuck last, it is the same place
const STUCK_TRIES = 4; // times stuck in one place before he gives the ride up
const STOPS_MAX = 10; // times stuck in one ride before he gives it up wherever he is
const CLOSED_FOR = 60; // s the place he got stuck at stays closed to the routes
const CLOSE_R = 2.2; // m round each point found along what stopped him that is closed
const TURN_WAIT = 2.5; // s at most he waits, off the machine, for the new route before turning it anyway
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _hit = new RayHit();
const _boxes = [];

// The vehicle grid with costs for two wheels: roads and village streets are
// quick, fields slower, mud and shallow fords avoided, deeper water closed. It
// shares the grid's cells, areas and search buffers, so its searches take
// turns with that grid's (shared: navgrid.js).
export function bikeNav(game) {
  if (game._bikeNav !== undefined) return game._bikeNav;
  const base = game.vnav || game.nav;
  if (!base) return (game._bikeNav = null);
  const nav = Object.create(base);
  nav.shared = base;
  Object.defineProperty(nav, 'gen', { get: () => base.gen, set: (v) => (base.gen = v) });
  const hf = game.world.hf;
  const cost = new Uint8Array(base.cost.length);
  for (let i = 0; i < cost.length; i++) {
    const c = base.cost[i];
    if (!c) continue;
    const x = base.cellX(i),
      z = base.cellZ(i);
    const s = hf.getSurface(x, z);
    // (Water over the knees is no ford for two wheels: bicycles taken into the
    // river at a jeeps' ford stood in it, and the ride was given up there.
    // A bridge's deck stands above the water and is kept.)
    const wl = game.world.waterLevelAt?.(x, z);
    if (wl != null && wl - base.floorY[i] > FORD_DEEP) cost[i] = 0;
    else if (c >= 30) cost[i] = 90;
    else if (s === SURF.ROAD || s === SURF.COBBLE) cost[i] = Math.max(7, c - 3);
    else if (s === SURF.MUD || s === SURF.SAND) cost[i] = Math.min(250, c * 3);
    else cost[i] = Math.min(250, Math.round(c * 1.4));
  }
  nav.cost = cost;
  // Places closed for a while (closeFor) on this grid's own costs: reopened
  // when its routes are asked for (reopen below), as the vehicles' grid
  // reopens its own each step.
  nav.closedOff = [];
  nav.reopen = function (now) {
    if (this.closedOff.length) this._reopen(now);
  };
  // Straighten a route only over ground no worse than its ends, so a road
  // route keeps to the road round its bends.
  nav.lineWalkable = function (x0, z0, x1, z1) {
    const lim = Math.max(this.cost[this.index(x0, z0)] || 0, this.cost[this.index(x1, z1)] || 0) + 2;
    const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / (this.cell * 0.5));
    for (let s = 0; s <= steps; s++) {
      const t = steps ? s / steps : 0;
      const i = this.index(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
      if (i < 0 || !this.cost[i] || this.cost[i] > lim || this.cost[i] >= 60) return false;
    }
    return true;
  };
  return (game._bikeNav = nav);
}

// A ride worth taking now (a free machine of his side, or a bicycle, close
// by), or null. Looks again only every few seconds.
export function findRide(brain) {
  const s = brain.s;
  const g = brain.game;
  const b = s.body;
  if (s.vehicle || brain.target || !brain.goal || s.tankCrew || (brain.noRideUntil ?? 0) > g.time) return null;
  brain.noRideUntil = g.time + 2 + rand() * 2;
  const goal = brain.goal;
  if (Math.hypot(goal.x - b.x, goal.z - b.z) - goal.radius < RIDE_MIN) return null;
  if (g.time - (s.lastHitTime ?? -99) < 8) return null;
  let best = null,
    bestScore = SEARCH;
  for (const v of g.vehicles) {
    if (!v.isBike || !usable(v, s, g)) continue;
    const p = v.body.position;
    const d = Math.hypot(p.x - b.x, p.z - b.z);
    if (d > SEARCH) continue;
    // A motorcycle beats a bicycle; one on the way beats one behind him.
    const toward = ((p.x - b.x) * (goal.x - b.x) + (p.z - b.z) * (goal.z - b.z)) / Math.max(1, d * Math.hypot(goal.x - b.x, goal.z - b.z));
    const score = d - (v.pedal ? 0 : 12) - toward * 6;
    if (score < bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best ? new BikeRide(brain, best) : null;
}

function usable(v, s, g) {
  if (!v.alive || v.occupants[0] || v.fire > 0) return false;
  if (v.team !== null && v.team !== undefined && v.team !== s.team) return false;
  if (v.claimedBy && v.claimedBy !== s && v.claimedBy.alive && v.claimT > g.time) return false;
  if (!v.pedal && v.modules.engine <= 0) return false;
  return v.modules.tireF > 0 && v.modules.tireR > 0;
}

// The tightest path curvature he'll ask for at speed u: the steering input is
// a share of this (see Bike._rider).
function maxCurvature(v, u) {
  if (v.maxCurvature) return v.maxCurvature(u);
  const d = v.def;
  const lockG = d.steering.lock * Math.cos(v.rake);
  const kLock = Math.tan(lockG) / d.wheelbase;
  const u2 = Math.max(u * u, 0.25);
  if (v.rig) return Math.min(kLock, ((d.rider?.latG ?? 0.55) * G) / u2);
  return Math.min(kLock * LOCK_USE, (G * Math.tan(v._leanLimit())) / u2);
}

// Perceive on the brain's own schedule (it notices enemies while riding too).
function look(brain, dt) {
  brain.thinkT -= dt;
  if (brain.thinkT > 0) return;
  brain.thinkT = 0.25 + rand() * 0.1;
  brain._perceive(0.3);
}

// A comrade within a couple of meters of the line of fire (out to dist).
export function friendInLine(s, from, dir, dist) {
  for (const o of s.game.soldiers) {
    if (o === s || !o.alive || o.team !== s.team || o.vehicle === s.vehicle) continue;
    const dx = o.body.x - from.x,
      dy = o.body.y + 1 - from.y,
      dz = o.body.z - from.z;
    const t = dx * dir.x + dy * dir.y + dz * dir.z;
    if (t < 0 || t > dist) continue;
    if (dx * dx + dy * dy + dz * dz - t * t < 4) return true;
  }
  return false;
}

function targetDist(brain) {
  const t = brain.target;
  if (!t) return Infinity;
  const p = t.isVehicle ? t.body.position : t.body;
  const b = brain.s.body;
  return Math.hypot(p.x - b.x, p.z - b.z);
}

// Walk to a machine (along the foot paths) and get on at `seat`. Returns
// 'on', 'walking' or 'fail'.
function walkTo(ride, dt) {
  const { v, s, brain } = ride;
  ride.t += dt;
  if (!v.alive || (v.occupants[ride.seat] && v.occupants[ride.seat] !== s) || ride.t > 40) return 'fail';
  if (ride.seat > 0 && Math.abs(v.speed) > 1.5) return 'fail'; // it left without him
  const p = v.seatPos(ride.seat, _p, 'hip');
  const d = Math.hypot(p.x - s.body.x, p.z - s.body.z);
  // (An outfit's chair keeps him further off on that side: from there he
  // could get no nearer than about 1.9 m, and stood beside it until he gave up.)
  if (d < (v.def.sidecar ? REACH_OUTFIT : 1.7)) return v.enter(s, ride.seat) ? 'on' : 'fail';
  if (d > SEARCH + 20) return 'fail'; // (killed on the way, and back at a spawn point)
  if (ride.gaveUp) return 'fail'; // (stuck on the way three times over)
  if (!brain.path || ride.t > ride.replanT) {
    ride.replanT = ride.t + 6;
    // (To beside the seat, on his side of a machine: walking at the seat itself
    // from right behind it, he pushed at its tail just out of reach.)
    const cs = Math.cos(v.yaw),
      sn = Math.sin(v.yaw);
    const side = !v.isBike ? 0 : v.def.sidecar || (s.body.x - p.x) * cs - (s.body.z - p.z) * sn < 0 ? -1 : 1;
    const off = ride.seat === 0 ? side * (v.def.dims[0] / 2 + BESIDE_IT) : 0;
    brain._plan(p.x + cs * off, p.z - sn * off);
  }
  brain._move(dt);
  brain._aimAndShoot(dt);
  return 'walking';
}

// The driver's ride: walk to it, (wait for a sidecar gunner), ride, stop, get off.
export class BikeRide {
  constructor(brain, v) {
    this.brain = brain;
    this.s = brain.s;
    this.game = brain.game;
    this.v = v;
    this.seat = 0;
    this.phase = 'walk';
    this.t = 0;
    this.replanT = 0;
    this.path = null;
    this.i = 0;
    this.planT = 0;
    this.stuckT = 0;
    this.stuckN = 0;
    v.claimedBy = this.s;
    v.claimT = this.game.time + 30;
    brain.path = null;
  }

  update(dt) {
    const s = this.s;
    if (!s.alive) return false;
    if (this.phase === 'walk') {
      look(this.brain, dt);
      if (this.brain.target) return this._end();
      const r = walkTo(this, dt);
      if (r === 'fail') return this._end();
      if (r === 'on') this._mounted();
      return true;
    }
    if (this.phase === 'turn') return this._turn(dt);
    if (s.vehicle !== this.v) return this._end(); // thrown off, or it was wrecked
    // He looks where he rides (what he can see depends on it).
    s.yaw = this.brain.lookYaw = this.v.yaw;
    look(this.brain, dt);
    if (this.phase === 'wait') {
      // Hold still while the gunner climbs in (not for long).
      this.v.driverInput(0, 0, true);
      this.t += dt;
      const mate = this.mate;
      const aboard = mate && this.v.occupants.includes(mate);
      if (aboard || this.t > 9 || !mate?.alive || mate.brain?.ride !== this.mateRide || this.brain.target) this.phase = 'ride';
      return true;
    }
    if (this.phase === 'ride') {
      if (this.brain.target && targetDist(this.brain) < SPOT_STOP) this._over('enemy');
      else this._ride(dt);
    }
    if (this.phase === 'stop') return this._stop(dt);
    return true;
  }

  _mounted() {
    const v = this.v;
    this.t = 0;
    this.phase = 'ride';
    // A sidecar outfit with a machine gun: call a comrade over to man it.
    const seat = v.seats.findIndex((x) => x.role === 'sidecarMg');
    if (!v.mg || seat < 0 || v.occupants[seat]) return;
    const b = this.s.body;
    let best = null,
      bd = 30;
    for (const o of this.game.soldiers) {
      if (o === this.s || !o.alive || o.team !== this.s.team || o.vehicle || o.isPlayer || o.tankCrew) continue;
      const br = o.brain;
      if (!br || br.ride || br.target || !br.goal || typeof br._perceive !== 'function') continue;
      const d = Math.hypot(o.body.x - b.x, o.body.z - b.z);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    if (!best) return;
    this.mate = best;
    this.mateRide = best.brain.ride = new GunnerRide(best.brain, v, seat);
    this.phase = 'wait';
  }

  // Route from here to the goal on the bike grid.
  _plan() {
    const g = this.game;
    const nav = bikeNav(g);
    const goal = this.brain.goal;
    const p = this.v.body.position;
    if (!nav || !goal) {
      this.path = goal ? [{ x: goal.x, z: goal.z }] : null;
      this.start = { x: p.x, z: p.z };
      this.i = 0;
      return;
    }
    nav.reopen(g.time);
    // (Worked out over the next few steps: asked for again each update until it comes.)
    const path = nav.findPathSoon(this, p.x, p.z, goal.x, goal.z, 120000, { partial: true });
    if (path === undefined) return;
    this.planT = g.time + (path?.partial ? 6 : 25);
    if (!path || !path.length) {
      this.failed = (this.failed || 0) + 1;
      return;
    }
    this.path = path;
    this.start = { x: p.x, z: p.z };
    this.i = 0;
  }

  _ride(dt) {
    const v = this.v;
    const g = this.game;
    const goal = this.brain.goal;
    const p = v.body.position;
    if (!goal || (this.failed || 0) > 2) {
      this._over('no route');
      return;
    }
    // The fight moves on: head for wherever his side now needs him.
    this.goalT = (this.goalT ?? 3) - dt;
    if (this.goalT <= 0) {
      this.goalT = 3;
      const next = g.mode?.botGoal?.(this.brain);
      if (next && next.id !== goal.id) {
        this.brain.goal = next;
        this.path = null;
        this.planT = 0;
        return;
      }
    }
    if (Math.hypot(goal.x - p.x, goal.z - p.z) - goal.radius < DISMOUNT) {
      this._over('there');
      return;
    }
    if (!this.path || g.time > this.planT) this._plan();
    const path = this.path;
    if (!path) {
      v.driverInput(0, 0, true);
      return;
    }
    const u = v.speed;
    // Pure pursuit: aim at a point a little way along the route.
    // (The leg he is on worked out again once he has passed a corner: with the
    // last leg's end kept, the way left looked like the few meters to the
    // corner just passed, and he got off there as if at the end of his route.)
    let A, B, ax, az, tSeg;
    for (;;) {
      A = this.i > 0 ? path[this.i - 1] : this.start;
      B = path[this.i];
      ax = B.x - A.x;
      az = B.z - A.z;
      tSeg = clamp(((p.x - A.x) * ax + (p.z - A.z) * az) / Math.max(1e-6, ax * ax + az * az), 0, 1);
      if (!((tSeg > 0.999 || Math.hypot(B.x - p.x, B.z - p.z) < 2.5) && this.i < path.length - 1)) break;
      this.i++;
    }
    const cx = A.x + ax * tSeg,
      cz = A.z + az * tSeg;
    // Only as far along it as he can go in a straight clear line from where
    // he is: aimed 16 m along a route that bent round a tree or a hedge bank,
    // he cut the corner straight into it (as tanks did until they were made
    // to keep to their corners).
    const nav = bikeNav(g);
    let look = clamp(Math.abs(u) * 1.3, 4, 16);
    let t = along(path, this.i, cx, cz, look);
    while (nav && look > LOOK_MIN && !clearLine(nav, p.x, p.z, t.x, t.z)) t = along(path, this.i, cx, cz, (look -= 1.5));
    this.aim = t; // (where he aims, for the tests)
    const tx = t.x,
      tz = t.z;
    const dx = tx - p.x,
      dz = tz - p.z;
    const alpha = wrapAngle(Math.atan2(-dx, -dz) - v.yaw); // + = to the left
    let kappa = (2 * Math.sin(alpha)) / Math.max(2, Math.hypot(dx, dz));
    if (Math.abs(alpha) > 1.2) kappa = Math.sign(alpha) * 1e3; // behind him: as tight as he can
    // He asks no more of the tires than the ground really gives (on loose
    // ground with a margin: bots don't get to learn from a fall).
    const kMax = maxCurvature(v, Math.abs(u));
    const mu = v._gripNow ?? 0.6;
    const aTurn = (mu < 0.62 ? 0.5 : 0.7) * mu * G;
    const kSafe = aTurn / Math.max(u * u, 0.25);
    let steer = clamp(-kappa / kMax, -1, 1);
    const lim = Math.min(1, kSafe / kMax);
    steer = clamp(steer, -lim, lim);
    // Speed: what the corners ahead allow, slowing in good time, and to a stop
    // at the end of the route.
    const aLat = (v.pedal || v.rig ? 0.25 : 0.3) * G;
    const aBrake = 2.5;
    const soft = (v._gripNow ?? 0.7) < 0.62;
    let vt = v.pedal ? (soft ? 6 : 9) : soft ? 7.5 : 19;
    // Water ahead (a ford): through it at a walk.
    if (v.waterDepth > 0.05 || g.world.waterLevelAt?.(tx, tz) != null) vt = Math.min(vt, 2.5);
    // Deep water straight on: no faster than he can stop short of it. (Coming
    // down to a bend by the river too fast, bicycles ran on into the water and
    // stood in it until the ride was given up.)
    // (Down a steep bank the brakes do far less: by how far it falls to there.)
    const wet = deepAhead(g, p.x, p.z, v.yaw, Math.min(WET_LOOK, 4 + (u * u) / (2 * BANK_BRAKE)));
    if (wet < Infinity) {
      const x = p.x - Math.sin(v.yaw) * wet,
        z = p.z - Math.cos(v.yaw) * wet;
      const a = clamp(aBrake - (G * (g.world.hf.getHeight(p.x, p.z) - g.world.hf.getHeight(x, z))) / wet, BANK_BRAKE, aBrake);
      vt = Math.min(vt, Math.max(2, Math.sqrt(2 * a * Math.max(0, wet - 4))));
    }
    // Pointing well off the route (a hairpin, or after a detour): slow first.
    if (Math.abs(alpha) > 0.5) vt = Math.min(vt, Math.max(3, 9 - 6 * Math.abs(alpha)));
    // (And no faster than the ground lets him turn as he now must: he ran wide of
    // the first corner from where the machines stand, into the tree beyond it.)
    if (Math.abs(kappa) > kSafe) vt = Math.min(vt, Math.max(3, Math.sqrt(aTurn / Math.abs(kappa))));
    let dist = Math.hypot(B.x - p.x, B.z - p.z);
    let prev = A;
    for (let j = this.i; j < Math.min(path.length - 1, this.i + 8); j++) {
      const b = path[j],
        c = path[j + 1];
      const l0 = Math.hypot(b.x - prev.x, b.z - prev.z),
        l1 = Math.hypot(c.x - b.x, c.z - b.z);
      const th = Math.abs(wrapAngle(Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - prev.x, b.z - prev.z)));
      if (th > 0.03) {
        const vc = Math.max(3, Math.min((1.3 * aLat) / Math.tan(Math.min(th, 2.8) / 2), Math.sqrt((aLat * Math.max(2, Math.min(l0, l1))) / th)));
        vt = Math.min(vt, Math.sqrt(vc * vc + 2 * aBrake * dist));
      }
      dist += l1;
      prev = b;
    }
    if (!path.partial) {
      let left = Math.hypot(B.x - p.x, B.z - p.z);
      for (let j = this.i; j < path.length - 1; j++) left += Math.hypot(path[j + 1].x - path[j].x, path[j + 1].z - path[j].z);
      vt = Math.min(vt, Math.sqrt(2 * aBrake * Math.max(0, left - 3)));
      if (left < 4) {
        this._over('there');
        return;
      }
    } else if (this.i === path.length - 1) {
      const end = Math.hypot(B.x - p.x, B.z - p.z);
      // (The route goes only so far, to the edge of a river say: no faster than
      // he can turn away there onto the next.)
      vt = Math.min(vt, Math.max(2, Math.sqrt(2 * aBrake * Math.max(0, end - 3))));
      // At a river he gets off: on foot he may find a way over.
      if (end < BANK && wet < Infinity) {
        this._over('there');
        return;
      }
    }
    // Feelers ahead: a tree, a wall or a vehicle in the way. He steers round it
    // (to the side with more room) and slows to stop short of it if need be.
    const [fr, fc, fl, len] = this._feel(v, u);
    if (fc < len || fr < len * 0.7 || fl < len * 0.7) {
      // (As much room on either side: the side his route goes. He steered to the
      // right of one tree by the road, and his route the other way: into it.)
      const away = Math.abs(fl - fr) > 0.5 || !steer ? (fl > fr ? -1 : 1) : Math.sign(steer);
      steer = clamp(steer + away * (1 - Math.min(fc, fl, fr) / len) * 1.2, -lim, lim);
      // (Never to a dead stop while there is still room: stopped, the bars
      // turn nothing, and he sat facing the tree until he gave the ride up.)
      vt = Math.min(vt, Math.max(fc > 1.2 ? FEEL_CREEP : 0, Math.sqrt(2 * 3 * Math.max(0, fc - 2.5))));
    }
    const err = vt - u;
    // (With deep water ahead he brakes at once, not once he is well over.)
    const drive = err > 0.4 ? clamp(err / 3, 0.35, 1) : err < (wet < Infinity ? -0.3 : -1.5) ? clamp(err / (wet < Infinity ? 2 : 4), v.rig ? -0.6 : -1, -0.25) : 0;
    // Pedal hard on a bicycle while he still has the legs for it.
    const sprint = v.pedal && err > 2 && Math.abs(steer) < 0.3 && (this.s.body.stamina ?? 0) > 55;
    // Smooth hands: no sudden stabs at the bars when the route turns a corner.
    this.steer = approach(this.steer ?? 0, steer, 2.5 * dt);
    v.driverInput(drive, this.steer, false, sprint);
    // Stuck against something (or stopped short of it): close the place to
    // the routes, get off, walk the machine back and round to face the new
    // route, and on again.
    // (Right up against it he will not get on however long he sits there.)
    if (Math.abs(u) < 0.5) this.stuckT += dt * (fc <= 1.2 ? 4 : 1);
    else this.stuckT = Math.max(0, this.stuckT - dt);
    if (this.stuckT > STUCK_TIME) this._stuck();
  }

  _stuck() {
    const v = this.v;
    const p = v.body.position;
    this.stuckT = 0;
    this.stops = (this.stops || 0) + 1;
    // (Stuck again where he was stuck last: what he did there did not help.)
    const last = this.stuckAt;
    this.stuckN = last && Math.hypot(p.x - last.x, p.z - last.z) < STUCK_PLACE ? this.stuckN + 1 : 1;
    this.stuckAt = { x: p.x, z: p.z };
    // (In deep water he leaves it: he pushed it to and fro on the river bed for
    // most of a minute, and rode on into the same bank each time.)
    if (v.waterDepth > SUNK || this.stuckN > STUCK_TRIES || this.stops > STOPS_MAX) return this._over('stuck');
    this._closeAhead();
    this.path = null;
    this.planT = 0;
    // Off, and the machine walked round by hand (the paddling a rider does
    // with his feet could not back a 400 kg outfit up a slope).
    v.driverInput(0, 0, true);
    v.exit(this.s);
    v.turning = true;
    this.phase = 'turn';
    this.turnT = 0;
    this.walk = null;
  }

  // Tell the routes that what stopped him is there: find it (rays fanned out
  // ahead), feel along its face to either side, and close each piece found
  // for a minute on the bikes' grid and on the vehicles' grid (so the jeeps go
  // round it too). Found nothing (stopped by a slope, or by something low),
  // close the place just ahead of the nose, as a tank does; but nothing for
  // another vehicle in the way.
  _closeAhead() {
    const v = this.v;
    const g = this.game;
    const nav = bikeNav(g);
    if (!nav) return;
    const base = nav.shared;
    const coll = g.world.collision;
    const p = v.body.position;
    const half = v.def.dims[2] / 2;
    const y = g.world.hf.getHeight(p.x, p.z) + 0.5;
    const close = (x, z) => {
      nav.closeFor(x, z, CLOSE_R, CLOSED_FOR, g.time);
      base?.closeFor?.(x, z, CLOSE_R, CLOSED_FOR, g.time);
    };
    // (Not a vehicle: it moves on, and nothing is closed for one.)
    let vehicle = false;
    const cast = (x, z, dx, dz, len) => {
      if (!coll.raycast(x, y, z, dx, 0, dz, len, _hit, FLAG_SOLID, false)) return false;
      if (_hit.box?.owner?.isVehicle) vehicle = true;
      return !_hit.box?.owner?.isVehicle;
    };
    if (v.proxies) for (const q of v.proxies) q.box.enabled = false;
    let best = null;
    for (let a = -0.9; a <= 0.9; a += 0.3) {
      const dx = -Math.sin(v.yaw + a),
        dz = -Math.cos(v.yaw + a);
      if (!cast(p.x, p.z, dx, dz, half + 3) || (best && _hit.t >= best.t)) continue;
      const n = Math.hypot(_hit.nx, _hit.nz) || 1;
      best = { t: _hit.t, x: p.x + dx * _hit.t, z: p.z + dz * _hit.t, nx: _hit.nx / n, nz: _hit.nz / n };
    }
    if (best) {
      // Along its face, a step at a time to either side.
      const { nx, nz } = best;
      const tx = -nz,
        tz = nx;
      close(best.x + nx * 0.5, best.z + nz * 0.5);
      for (let o = -8; o <= 8; o += 2) {
        if (!o) continue;
        const sx = best.x + nx * 1.5 + tx * o,
          sz = best.z + nz * 1.5 + tz * o;
        if (cast(sx, sz, -nx, -nz, 3.5)) close(sx - nx * (_hit.t - 0.5), sz - nz * (_hit.t - 0.5));
      }
    }
    if (v.proxies) for (const q of v.proxies) q.box.enabled = true;
    if (!best && !vehicle) close(p.x - Math.sin(v.yaw) * (half + 2), p.z - Math.cos(v.yaw) * (half + 2));
  }

  // Off the machine: wait (not long) for the new route, then walk it back and
  // round by its handlebars to face along the route, and get back on. He
  // walks as any man on foot does (at a walk, facing the way he goes); the
  // machine follows him, set each step where his place at its bars says it
  // is along the way from where it stood to where it is going.
  _turn(dt) {
    const v = this.v;
    const s = this.s;
    const brain = this.brain;
    const b = s.body;
    const it = s.intent;
    it.mx = it.mz = 0;
    it.walk = true;
    it.sprint = it.jump = it.aiming = false;
    // (Upright: crouched, he would shuffle it round at half the pace.)
    if (b.targetStance !== undefined && b.targetStance !== STANCE.STAND) b.setStance(STANCE.STAND);
    look(brain, dt);
    const lost = !v.alive || v.fallen || (v.occupants[0] && v.occupants[0] !== s);
    if (lost || (brain.target && targetDist(brain) < SPOT_STOP)) {
      v.turning = false;
      it.walk = false;
      this.why = lost ? null : 'enemy';
      return this._end();
    }
    this.turnT += dt;
    if (!this.walk) {
      if (!this.path) this._plan();
      if (!this.path && this.turnT < TURN_WAIT) return true;
      const cyw = Math.cos(v.yaw),
        syw = Math.sin(v.yaw);
      const from = { x: v.px - (v.cx * cyw + v.cz * syw), z: v.pz - (-v.cx * syw + v.cz * cyw), yaw: v.yaw };
      const to = this._turnPose();
      to.yaw = from.yaw + wrapAngle(to.yaw - from.yaw);
      this.walk = { from, to, f: 0, t: 0, best: -Infinity, bestT: 0 };
    }
    const w = this.walk;
    w.t += dt;
    // (His hands are on it: it is not pushed off him as a vehicle he walked
    // into would be. Game._runOver lets a man be by one he has just left.)
    s.leftVehicle = v;
    s.leftAt = this.game.time;
    // How far along he has brought it: as far as the point of the way whose
    // place at the bars is nearest him, once he is at them, and no faster
    // than he walks (it never goes back).
    let best = Infinity,
      f1 = w.f,
      run = 0,
      h0 = this._barsAt(w.f),
      fDraw = w.f; // (as far as he draws it in this step)
    for (let f = w.f; f <= 1.0001 && run < 2 * dt * 1.5 + 1e-6; f += 0.005) {
      const h = this._barsAt(Math.min(1, f));
      run += Math.hypot(h.x - h0.x, h.z - h0.z);
      h0 = h;
      const dh = Math.hypot(h.x - b.x, h.z - b.z);
      if (run < DRAWS * dt) fDraw = f;
      if (dh < best) {
        best = dh;
        f1 = Math.min(1, f);
      }
    }
    // (Kept off them by a tree beside them, he draws it to him from where he is.)
    w.draws = best >= 0.6 && best < 1.4 && (w.draws || w.t - w.bestT > 0.4);
    if (best < 0.6) w.f = f1;
    else if (w.draws) w.f = Math.min(1, fDraw);
    // (Knocked away from it, he lets it go: it stands on its stand.)
    if (best < 1.5) {
      const at = this._poseAt(w.f);
      v.walkBy(at.x, at.z, at.yaw);
    }
    // On to his place a little further along (or the end of it). Off it on the
    // other side, he goes round it first: it does not let him through.
    const next = (w.f === 0 && best > 0.6 && this._roundIt(b)) || this._barsAt(Math.min(1, w.f + 0.08));
    const dx = next.x - b.x,
      dz = next.z - b.z;
    const d = Math.hypot(dx, dz);
    // (Getting nowhere, held by something, he gets on where it is.)
    if (d < 0.3 && w.f >= 1) w.done = true;
    // (Progress: the machine coming on, or before it does, him getting to its bars.)
    const gain = w.f * 10 - Math.min(d, 3);
    if (gain > w.best + 0.1) {
      w.best = gain;
      w.bestT = w.t;
    }
    if (w.t - w.bestT > 3 || w.t > 12) w.done = true;
    if (!w.done) {
      if (d > 0.05) s.yaw = brain.lookYaw = Math.atan2(-dx, -dz);
      it.mz = w.f >= 1 ? -Math.min(1, d / 0.4) : -1;
      return true;
    }
    it.walk = false;
    v.turning = false;
    this.walk = null;
    // (Shoved away from it, by a vehicle going by, he does not get on from there.)
    if (d > 2.5 || !v.enter(s, 0)) return this._end();
    this.phase = 'ride';
    this.stuckT = 0;
    this.steer = 0;
    this.start = { x: v.body.position.x, z: v.body.position.z };
    this.i = 0;
    return true;
  }

  // The machine's model origin and heading part way (f, 0 to 1) along the
  // walk from where it stood to where it is going.
  _poseAt(f) {
    const { from, to } = this.walk;
    const e = f * f * (3 - 2 * f);
    return { x: from.x + (to.x - from.x) * e, z: from.z + (to.z - from.z) * e, yaw: from.yaw + (to.yaw - from.yaw) * e };
  }

  // Where a man walking it stands at that point: at the left grip (of the
  // motorcycle itself, on an outfit).
  _barsAt(f) {
    const p = this._poseAt(f);
    const d = this.v.def;
    const ahead = d.wheelbase * 0.5 - 0.15,
      left = (this.v.rig ? 0.45 : d.dims[0] / 2) + 0.4;
    const fx = -Math.sin(p.yaw),
      fz = -Math.cos(p.yaw);
    return { x: p.x + fx * ahead - Math.cos(p.yaw) * left, z: p.z + fz * ahead + Math.sin(p.yaw) * left };
  }

  // Where he goes to get round the machine as it stands, to its bars on the left
  // of it: past one end of it, the shorter way that is free. Null: nothing in his way.
  _roundIt(b) {
    const v = this.v,
      d = v.def,
      { from } = this.walk;
    // (His place and the bars' as the machine has them: to the right, and ahead.)
    const rx = Math.cos(from.yaw),
      rz = -Math.sin(from.yaw);
    const seen = (p) => [(p.x - from.x) * rx + (p.z - from.z) * rz, (p.x - from.x) * rz - (p.z - from.z) * rx];
    const [x0, z0] = seen(b),
      [x1, z1] = seen(this._barsAt(0));
    const left = -(v.rig ? 0.45 : d.dims[0] / 2) - 0.2,
      right = (d.sidecar ? d.sidecar.track + 0.4 : d.dims[0] / 2) + 0.2,
      half = d.dims[2] / 2 + 0.2;
    let t0 = 0,
      t1 = 1;
    for (const [a, c, lo, hi] of [[x0, x1, left, right], [z0, z1, -half, half]]) {
      if (Math.abs(c - a) < 1e-6) {
        if (a < lo || a > hi) return null;
        continue;
      }
      const u = (lo - a) / (c - a),
        w = (hi - a) / (c - a);
      t0 = Math.max(t0, Math.min(u, w));
      t1 = Math.min(t1, Math.max(u, w));
    }
    if (t0 >= t1) return null;
    let best = null,
      least = Infinity;
    for (const end of [half + 0.2, -half - 0.2]) {
      // (Clear of its end first, then across.)
      const x = Math.abs(z0) < half ? Math.max(left, Math.min(right, x0)) : left - 0.2;
      const p = { x: from.x + rx * x + rz * end, z: from.z + rz * x - rx * end };
      const long = Math.hypot(x0 - x, z0 - end) + Math.hypot(x1 - x, z1 - end);
      const y = b.y;
      const shut = this.game.world.collision.query(p.x - 0.25, y + 0.4, p.z - 0.25, p.x + 0.25, y + 1.5, p.z + 0.25, _boxes, FLAG_SOLID).some((o) => o.owner !== v);
      if (long + (shut ? 9 : 0) < least) (least = long + (shut ? 9 : 0)), (best = p);
    }
    return best;
  }

  // Where to set the machine down, and facing which way: back from what it
  // ran into by a couple of meters if there is room, facing the first point
  // of the new route that is not just where it stands (or, with no route yet,
  // turned well away to the side with more room), on clear ground.
  _turnPose() {
    const v = this.v;
    const g = this.game;
    const coll = g.world.collision;
    const hf = g.world.hf;
    const d = v.def;
    const cyw = Math.cos(v.yaw),
      syw = Math.sin(v.yaw);
    const ox = v.px - (v.cx * cyw + v.cz * syw),
      oz = v.pz - (-v.cx * syw + v.cz * cyw);
    const fx = -syw,
      fz = -cyw;
    const L = d.dims[2];
    const sc = d.sidecar;
    const heading = (x, z) => {
      for (const n of this.path || []) if (Math.hypot(n.x - x, n.z - z) > 3) return Math.atan2(-(n.x - x), -(n.z - z));
      const [fr, , fl] = this._feel(v, 0);
      return v.yaw + (fl > fr ? 1 : -1) * 1.8;
    };
    // Is the machine's outline clear of anything solid (but itself) here?
    const clear = (x, z, yaw) => {
      const ax = -Math.sin(yaw),
        az = -Math.cos(yaw);
      const bx = Math.cos(yaw),
        bz = -Math.sin(yaw);
      const pts = [-0.5, 0, 0.5].map((k) => [k * L, 0]);
      if (sc) pts.push([sc.z, sc.track], [sc.nose ?? -0.6, sc.track]);
      for (const [a, b] of pts) {
        const px = x - ax * a + bx * b,
          pz = z - az * a + bz * b;
        const y = hf.getHeight(px, pz);
        if (coll.query(px - 0.4, y + 0.25, pz - 0.4, px + 0.4, y + 1.2, pz + 0.4, _boxes, FLAG_SOLID).some((o) => o.owner !== v)) return false;
      }
      return true;
    };
    for (const back of [2.5, 1.5, 0]) {
      const x = ox - fx * back,
        z = oz - fz * back;
      const yaw = heading(x, z);
      for (const turn of [0, 0.35, -0.35, 0.7, -0.7]) if (clear(x, z, yaw + turn)) return { x, z, yaw: yaw + turn };
    }
    return { x: ox, z: oz, yaw: heading(ox, oz) };
  }

  // Clear distances ahead to the right, straight on and to the left (rays at
  // knee height), and how far it looked.
  _feel(v, u) {
    const coll = this.game.world.collision;
    const p = v.body.position;
    const len = 3 + Math.abs(u) * 1.1;
    const out = this._feelOut || (this._feelOut = [0, 0, 0, 0]);
    if (v.proxies) for (const q of v.proxies) q.box.enabled = false;
    // (Each side's feeler starts at that side's edge: on an outfit the
    // right-hand one starts at the sidecar's outer side, which otherwise met a
    // tree the rider himself had cleared.)
    const sc = v.def.sidecar;
    const rx = Math.cos(v.yaw),
      rz = -Math.sin(v.yaw);
    for (let k = 0; k < 3; k++) {
      const yaw = v.yaw + (k - 1) * 0.35;
      // out[0] is the feeler to the right, out[2] the one to the left.
      const side = k === 0 ? (sc ? sc.track + 0.35 : 0.35) : k === 2 ? -0.35 : sc ? sc.track / 2 : 0;
      const hit = coll.raycast(p.x + rx * side, p.y + 0.1, p.z + rz * side, -Math.sin(yaw), 0, -Math.cos(yaw), len, _hit, FLAG_SOLID, false);
      out[k] = hit ? _hit.t : len;
    }
    if (v.proxies) for (const q of v.proxies) q.box.enabled = true;
    out[3] = len;
    return out;
  }

  // The ride is over: why (for the record: 'there', 'enemy', 'stuck' or 'no
  // route'), and he stops and gets off.
  _over(why) {
    this.why = why;
    this.phase = 'stop';
  }

  // Brake to a walk and get off (on the stand if it's slow enough).
  _stop(dt) {
    const v = this.v;
    const u = v.speed;
    if (Math.abs(u) > 1.2) {
      // Firmly but not in a panic (a sidecar outfit braked hard in a turn
      // swings round and can go over), straightening up as he slows.
      this.steer = approach(this.steer ?? 0, 0, 1.5 * dt);
      v.driverInput(u > 0 ? (v.rig ? -0.5 : -0.8) : 0, this.steer, false);
      return true;
    }
    v.driverInput(0, 0, true);
    v.exit(this.s);
    return this._end();
  }

  _end() {
    const v = this.v;
    if (v.claimedBy === this.s) v.claimedBy = null;
    if (this.phase === 'turn') v.turning = false;
    const brain = this.brain;
    brain.path = null;
    brain.pathT = 0;
    // Don't go straight back for another one.
    brain.noRideUntil = this.game.time + 20;
    return false;
  }
}

// In the sidecar: climb in, lay the machine gun on what he sees, fire bursts,
// and get out when the driver does.
export class GunnerRide {
  constructor(brain, v, seat) {
    this.brain = brain;
    this.s = brain.s;
    this.game = brain.game;
    this.v = v;
    this.seat = seat;
    this.phase = 'walk';
    this.t = 0;
    this.replanT = 0;
    this.burst = 0;
    this.pause = 0;
    brain.path = null;
  }

  update(dt) {
    const s = this.s;
    const v = this.v;
    if (!s.alive) return false;
    if (this.phase === 'walk') {
      look(this.brain, dt);
      if (this.brain.target && targetDist(this.brain) < 120) return this._end();
      const r = walkTo(this, dt);
      if (r === 'fail') return this._end();
      if (r === 'on') this.phase = 'sit';
      return true;
    }
    if (s.vehicle !== v) return this._end();
    s.yaw = this.brain.lookYaw = v.yaw + v.mgYaw;
    look(this.brain, dt);
    // The driver got off and it has stopped: out we get too.
    // (Not while he walks it round to get it unstuck: he gets back on.)
    if (!v.occupants[0] && Math.abs(v.speed) < 1.5 && !v.turning) {
      v.mg.trigger = false;
      v.exit(s);
      return this._end();
    }
    this._gun(dt);
    return true;
  }

  _gun(dt) {
    const v = this.v;
    const g = this.game;
    const t = this.brain.target;
    const mg = v.mg;
    mg.trigger = false;
    if (t?.alive && v.alive) {
      const tp = t.isVehicle ? t.body.position : t.body;
      const m = v.anchorWorld('mgMuzzle', _p);
      const dist = Math.hypot(tp.x - m.x, tp.z - m.z);
      if (dist < 450) {
        // Lead for the bullet's flight and the outfit's own motion, plus a
        // human error that he keeps correcting with the tracers.
        const tof = dist / 760;
        const tv = t.isVehicle ? t.body.velocity : { x: t.body.vx, y: 0, z: t.body.vz };
        const bv = v.body.velocity;
        const aimY = (t.isVehicle ? tp.y + 1 : t.body.y + 1.0) + 0.5 * G * tof * tof;
        _d.set(tp.x + (tv.x - bv.x) * tof - m.x, aimY - m.y, tp.z + (tv.z - bv.z) * tof - m.z).normalize();
        this.errT = (this.errT ?? 0) - dt;
        if (this.errT <= 0) {
          this.errT = 0.6;
          const e = this.brain.skill.aim * (0.8 + Math.hypot(bv.x, bv.z) * 0.15) * DEG;
          this.err = { x: gaussRandom(0, e), y: gaussRandom(0, e * 0.6) };
        }
        _d.x += this.err?.x ?? 0;
        _d.y += this.err?.y ?? 0;
        v.aimMgAt(_d.normalize());
        // Bursts once the gun is laid near enough (and no friend in the way).
        const laid = v.mgDir(new THREE.Vector3()).dot(_d) > Math.cos(4 * DEG) && !friendInLine(this.s, m, _d, dist);
        if (this.pause > 0) this.pause -= dt;
        else if (laid) {
          if (this.burst <= 0) this.burst = 0.35 + rand() * 0.5;
          this.burst -= dt;
          mg.trigger = true;
          if (this.burst <= 0) this.pause = 0.5 + rand() * 0.9;
        }
      }
    } else {
      // Nothing to shoot: the gun forward.
      v.mgAim.yaw *= 1 - Math.min(1, dt);
      v.mgAim.pitch *= 1 - Math.min(1, dt);
    }
    const n = mg.takeShots();
    for (let i = 0; i < n; i++) g.vehicleMgShot(v, mg, 'mgMuzzle', v.mgDir(new THREE.Vector3()), this.s);
  }

  _end() {
    if (this.v.mg) this.v.mg.trigger = false;
    this.brain.path = null;
    this.brain.pathT = 0;
    this.brain.noRideUntil = this.game.time + 20;
    return false;
  }
}

// The point `need` m along a route from (cx, cz), which lies on its leg to
// path[k].
function along(path, k, cx, cz, need) {
  for (;;) {
    const n = path[k];
    const seg = Math.hypot(n.x - cx, n.z - cz);
    if (seg >= need || k === path.length - 1) {
      const f = Math.min(1, need / Math.max(seg, 1e-6));
      return { x: cx + (n.x - cx) * f, z: cz + (n.z - cz) * f };
    }
    need -= seg;
    cx = n.x;
    cz = n.z;
    k++;
  }
}

// Is the straight line open on the grid (no closed cell on it)? The first
// meter and a half is not looked at: the machine itself may stand in the
// room kept round a tree it is passing.
function clearLine(nav, x0, z0, x1, z1) {
  const d = Math.hypot(x1 - x0, z1 - z0);
  const steps = Math.ceil(d / (nav.cell * 0.5));
  for (let s = 0; s <= steps; s++) {
    const t = steps ? s / steps : 0;
    if (t * d < 1.5) continue;
    const i = nav.index(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
    if (i < 0 || !nav.cost[i]) return false;
  }
  return true;
}

// How far straight on (along yaw, out to `max` m) the first water too deep to
// ride through is, or Infinity. (Measured from the grid's floor, which on a
// bridge is its deck.)
function deepAhead(g, x, z, yaw, max) {
  const w = g.world;
  const nav = bikeNav(g);
  if (!w.waterLevelAt || !nav) return Infinity;
  const fx = -Math.sin(yaw),
    fz = -Math.cos(yaw);
  for (let d = 1; d <= max; d += 1) {
    const px = x + fx * d,
      pz = z + fz * d;
    const wl = w.waterLevelAt(px, pz);
    const i = nav.index(px, pz);
    if (wl != null && i >= 0 && wl - nav.floorY[i] > FORD_DEEP) return d;
  }
  return Infinity;
}
