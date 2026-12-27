// Computer riders and what is in their way: a rider aims only along the part of
// his route he can see in a straight clear line (he does not cut the corner
// across the tree it went round); stopped by something the routes did not know
// about, he closes the place to them, gets off, walks the machine back and
// round by hand and rides on round it; and the town map carries the number of
// machines it is meant to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, spawn } from './helpers/vehicleWorld.js';
import { Box, FLAG_SOLID, FLAG_BULLET, FLAG_SIGHT } from '../src/physics/collision.js';
import { NavGrid, VEHICLE_TREE_BERTH } from '../src/ai/navgrid.js';
import { SURF } from '../src/world/heightfield.js';
import { BikeRide, bikeNav } from '../src/ai/riderBot.js';

const DT = 1 / 120;

// The vehicles' grid over a test world, made as the battle makes it.
function grid(world) {
  const nav = new NavGrid(world, { radius: 170 });
  nav.build({ doors: [], agentRadius: 1.6, treeRadius: VEHICLE_TREE_BERTH, startHop: 14, minHeight: 0.5, maxSlopeDeg: 28 });
  return nav;
}

// A bot on the machine, riding for a goal; fn(t, ride) each step.
function ride(game, v, goal, seconds, fn = null) {
  const man = v.occupants[0];
  man.team = 0;
  // (On foot he walks where his intent says, as a soldier's body does: at a
  // walk, 1.5 m/s, the way he faces.)
  man.intent = { mx: 0, mz: 0, walk: false };
  man.yaw = 0;
  let walked = 0;
  game.mode = { botGoal: () => goal };
  const brain = { s: man, game, goal, thinkT: 1, target: null, skill: { aim: 1.4 }, path: null, _perceive() {}, lookYaw: 0 };
  const r = new BikeRide(brain, v);
  r.phase = 'ride';
  let t = 0;
  for (; t < seconds; t += DT) {
    game.vnav?.tick(game.time);
    if (!r.update(DT)) break;
    if (!man.vehicle) {
      const sp = (man.intent.walk ? 1.5 : 3.7) * DT;
      const f = -man.intent.mz,
        sd = man.intent.mx;
      const dx = (-Math.sin(man.yaw) * f + Math.cos(man.yaw) * sd) * sp,
        dz = (-Math.cos(man.yaw) * f - Math.sin(man.yaw) * sd) * sp;
      man.body.x += dx;
      man.body.z += dz;
      walked += Math.hypot(dx, dz);
    }
    v.step(DT);
    game.time += DT;
    if (fn && fn(t, r) === false) break;
  }
  return { r, t, man, walked };
}

// How near the segment a-b passes to the point p.
function segDist(ax, az, bx, bz, px, pz) {
  const ex = bx - ax,
    ez = bz - az;
  const L = ex * ex + ez * ez;
  const t = L > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / L)) : 0;
  return Math.hypot(ax + ex * t - px, az + ez * t - pz);
}

test('a rider whose route bends round a tree does not aim across it', () => {
  // A hedge bank across his way with a tree at its end: the route goes round
  // the tree and turns back the other way. Aimed 16 m along it, he cut the
  // corner straight at the trunk.
  const { game, collision, world } = makeWorld({ size: 512, surface: SURF.DRY_GRASS });
  const tree = collision.add(new Box(3, 52, -25, 0.35, 2, 0.35, 0, 'wood', FLAG_SOLID | FLAG_BULLET | FLAG_SIGHT));
  tree.tree = true;
  collision.add(new Box(-20, 50.6, -25, 22, 0.6, 0.9, 0, 'soil', FLAG_SOLID | FLAG_BULLET | FLAG_SIGHT));
  game.vnav = grid(world);
  for (const id of ['wla', 'wla_sidecar', 'bicycle']) {
    game._bikeNav = undefined;
    game.time = 0;
    game.vehicles.length = 0;
    const v = spawn(game, id, 6, 10, 0);
    const goal = { id: 'G', x: -60, z: -160, radius: 5 };
    let nearest = Infinity,
      worstAim = Infinity,
      passed = false;
    const { r } = ride(game, v, goal, 40, (t, rd) => {
      const p = v.body.position;
      nearest = Math.min(nearest, Math.hypot(p.x - tree.cx, p.z - tree.cz));
      if (rd.aim && rd.phase === 'ride' && Math.hypot(p.x - tree.cx, p.z - tree.cz) > 2) worstAim = Math.min(worstAim, segDist(p.x, p.z, rd.aim.x, rd.aim.z, tree.cx, tree.cz));
      if (p.z < -45) {
        passed = true;
        return false;
      }
    });
    assert.ok(passed, `${id}: got past the tree (at ${v.body.position.x.toFixed(1)}, ${v.body.position.z.toFixed(1)})`);
    assert.ok(worstAim > 1.2, `${id}: aimed ${worstAim.toFixed(2)} m from the trunk`);
    assert.ok(nearest > 1.3, `${id}: came within ${nearest.toFixed(2)} m of the trunk`);
    assert.ok(!(r.stops > 0), `${id}: stuck ${r.stops} times`);
    assert.ok(!v.fallen, `${id} fell`);
  }
});

test('a rider facing a hedge bank he cannot pass closes the place and gets away rather than giving up', () => {
  // A hedge bank the routes do not know about (put there after the grid was
  // made), straight across his way. Backing a motorcycle off with his feet got
  // nowhere, and after four tries he walked.
  for (const id of ['wla', 'wla_sidecar']) {
    const { game, collision, world } = makeWorld({ size: 512, surface: SURF.DRY_GRASS });
    game.vnav = grid(world);
    collision.add(new Box(0, 50.6, -20, 9, 0.6, 0.9, 0, 'soil', FLAG_SOLID | FLAG_BULLET | FLAG_SIGHT));
    collision.add(new Box(0, 51.6, -20, 9, 0.5, 0.6, 0, 'foliage', FLAG_SOLID | FLAG_BULLET | FLAG_SIGHT));
    const v = spawn(game, id, 0, 0, 0);
    const goal = { id: 'G', x: 0, z: -160, radius: 5 };
    let closed = 0,
      off = false,
      past = false;
    const { r } = ride(game, v, goal, 90, (t, rd) => {
      closed = Math.max(closed, bikeNav(game).closedOff.length, game.vnav.closedOff.length > 0 ? 1 : 0);
      if (rd.phase === 'turn') off = true;
      if (v.body.position.z < -30) {
        past = true;
        return false;
      }
    });
    assert.ok(closed > 0, `${id}: closed the place to the routes`);
    assert.ok(off, `${id}: got off and walked it round`);
    assert.ok(past, `${id}: got round the hedge bank (at ${v.body.position.x.toFixed(1)}, ${v.body.position.z.toFixed(1)}; ${r.why || 'riding'})`);
    assert.notEqual(r.why, 'stuck', `${id} gave the ride up`);
    assert.ok(r.s.vehicle === v, `${id}: back on the machine`);
    assert.ok(!v.fallen, `${id} fell`);
  }
});

test('a stuck sidecar outfit on a slope gets backed off: he walks it back and round by its bars', () => {
  // One in nine uphill, nose against a wall the routes do not know about: 320 N
  // from his feet could not move a 400 kg outfit back up the slope behind it.
  // Now he gets off and walks it back and round, beside its handlebars, at a
  // walk, facing the way he goes; a solo machine leans on him, off its stand.
  for (const id of ['wla_sidecar', 'wla']) {
    const { game, collision, world } = makeWorld({ size: 512, surface: SURF.DRY_GRASS, slopeDeg: (Math.atan(1 / 9) * 180) / Math.PI });
    game.vnav = grid(world);
    const wallZ = -6;
    const wy = 50 - wallZ / 9;
    collision.add(new Box(0, wy + 1, wallZ, 40, 1.2, 0.3, 0, 'stone', FLAG_SOLID | FLAG_BULLET | FLAG_SIGHT));
    const v = spawn(game, id, 0, 0, 0);
    const goal = { id: 'G', x: 0, z: -160, radius: 5 };
    let stuckAt = null,
      moved = 0,
      turned = 0,
      back = false,
      far = 0,
      onStand = false,
      wrongWay = 0,
      last = null;
    const { walked } = ride(game, v, goal, 40, (t, r) => {
      const p = v.body.position;
      if (r.phase === 'turn' && !stuckAt) stuckAt = { x: p.x, z: p.z, yaw: v.yaw };
      if (r.walk) {
        const m = r.s.body;
        // Once at the bars, he stays by them.
        const bars = r._barsAt(r.walk.f);
        if (r.walk.f > 0.05) far = Math.max(far, Math.hypot(bars.x - m.x, bars.z - m.z));
        if (v.onStand) onStand = true;
        // Facing the way he goes.
        if (last) {
          const dx = m.x - last.x,
            dz = m.z - last.z;
          if (Math.hypot(dx, dz) > 0.01 && -Math.sin(r.s.yaw) * dx - Math.cos(r.s.yaw) * dz < 0) wrongWay++;
        }
        last = { x: m.x, z: m.z };
      }
      if (stuckAt) {
        moved = Math.max(moved, Math.hypot(p.x - stuckAt.x, p.z - stuckAt.z));
        turned = Math.max(turned, Math.abs(Math.atan2(Math.sin(v.yaw - stuckAt.yaw), Math.cos(v.yaw - stuckAt.yaw))));
        if (r.phase === 'ride' && r.s.vehicle === v) {
          back = true;
          return false;
        }
      }
    });
    assert.ok(stuckAt, `${id}: stuck against the wall`);
    assert.ok(stuckAt.z > wallZ + 0.5, `${id}: stopped short of the wall`);
    assert.ok(moved > 1.2, `${id}: moved back ${moved.toFixed(2)} m from where it stuck`);
    assert.ok(turned > 0.5, `${id}: turned ${(turned * 57.3).toFixed(0)} degrees`);
    assert.ok(walked > 1, `${id}: he walked ${walked.toFixed(1)} m`);
    assert.ok(far < 0.9, `${id}: he was ${far.toFixed(2)} m from its bars`);
    assert.equal(wrongWay, 0, `${id}: he walked backward`);
    assert.ok(!onStand, `${id}: it stood on its stand while he walked it`);
    assert.ok(back, `${id}: and he is back on it, riding`);
    assert.ok(!v.fallen, `${id}: it fell`);
  }
});

test('a man on the far side of a stuck machine goes round it to its bars', () => {
  // He got off on its right (a tree stood on its left): he walked at the bars
  // through the machine, which does not let him, until he gave it up.
  for (const id of ['wla', 'wla_sidecar']) {
    const { game, collision, world } = makeWorld({ size: 512, surface: SURF.DRY_GRASS });
    game.vnav = grid(world);
    collision.add(new Box(0, 51, -6, 40, 1.2, 0.3, 0, 'stone', FLAG_SOLID | FLAG_BULLET | FLAG_SIGHT));
    const v = spawn(game, id, 0, 0, 0);
    const right = id === 'wla' ? 0.9 : 2.1;
    let put = false,
      through = 0,
      back = false;
    ride(game, v, { id: 'G', x: 0, z: -160, radius: 5 }, 40, (t, r) => {
      const m = r.s.body,
        p = v.body.position;
      const [sn, cs] = [Math.sin(v.yaw), Math.cos(v.yaw)];
      if (r.phase === 'turn' && !r.s.vehicle && !put) {
        put = true;
        m.x = p.x + cs * right;
        m.z = p.z - sn * right;
      }
      if (put && r.walk && r.walk.f === 0) {
        // (As the game does: nobody stands in it.)
        const dx = m.x - p.x,
          dz = m.z - p.z;
        const x = dx * cs - dz * sn,
          z = dx * sn + dz * cs;
        const wide = right - 0.4;
        if (x > 0 && x < wide && Math.abs(z) < 1.1) {
          through++;
          m.x = p.x + cs * wide + sn * z;
          m.z = p.z - sn * wide + cs * z;
        }
      }
      if (put && r.phase === 'ride' && r.s.vehicle === v) {
        back = true;
        return false;
      }
    });
    assert.ok(put, `${id}: stuck, and off it`);
    assert.ok(through < 60, `${id}: he pushed at the machine for ${through} steps`);
    assert.ok(back, `${id}: and rode on`);
  }
});

test('a rider stops short of a river at the foot of a bank, gets off there, and gives up a machine in deep water', () => {
  // Down a steep bank at full speed: the brakes stop him in far more than on
  // the level, and he rode into 2 m of water and pushed the bicycle to and fro
  // on the river bed. (The route goes as far as the water, the nearest he can
  // get.)
  const { game, hf, world } = makeWorld({ size: 512, surface: SURF.DRY_GRASS });
  const res = Math.round(Math.sqrt(hf.heights.length));
  for (let iz = 0; iz < res; iz++) for (let ix = 0; ix < res; ix++) hf.heights[iz * res + ix] = 50 + Math.max(-7, Math.min(0, (hf.worldZ(iz) + 40) / 3.5));
  hf.computeRange();
  const level = 45;
  world.waterLevelAt = (x, z) => (z < -40 ? level : null);
  game.vnav = grid(world);
  game.vnav.findPathSoon = () => Object.assign([{ x: 0, z: -30 }, { x: 0, z: -56 }], { partial: true });
  const v = spawn(game, 'bicycle', 0, 20, 0);
  let deepest = 0;
  const { r } = ride(game, v, { id: 'G', x: 0, z: -150, radius: 5 }, 40, () => void (deepest = Math.max(deepest, v.waterDepth)));
  assert.ok(deepest < 0.5, `he rode into ${deepest.toFixed(2)} m of water`);
  assert.equal(r.why, 'there');
  // And in it already: he does not try to push it out.
  const w = spawn(game, 'bicycle', 10, -75, 0);
  let pushes = 0;
  const sunk = ride(game, w, { id: 'G', x: 0, z: -150, radius: 5 }, 20, (t, r) => void (r.phase === 'turn' && pushes++));
  assert.equal(pushes, 0);
  assert.equal(sunk.r.why, 'stuck');
});

test('a man coming to a machine from right behind it goes to beside the seat, not at its tail', () => {
  const { game, world } = makeWorld({ size: 512, surface: SURF.DRY_GRASS });
  game.vnav = grid(world);
  for (const id of ['wla', 'wla_sidecar', 'bicycle']) {
    const v = spawn(game, id, 0, 0, 0.4, { empty: true });
    const at = { x: Math.sin(0.4) * 6, y: 50, z: Math.cos(0.4) * 6 };
    let to = null;
    const s = { alive: true, body: at, intent: {}, yaw: 0 };
    const brain = { s, game, goal: { id: 'G', x: 0, z: -160, radius: 5 }, _perceive() {}, _aimAndShoot() {}, _move() {}, _plan(x, z) { to = { x, z }; } };
    new BikeRide(brain, v).update(DT);
    assert.ok(to, id);
    const p = v.body.position;
    const beside = Math.abs((to.x - p.x) * Math.cos(v.yaw) - (to.z - p.z) * Math.sin(v.yaw));
    assert.ok(beside > v.def.dims[0] / 2 + 0.2, `${id}: he walks to ${beside.toFixed(2)} m from the middle of it`);
  }
});

test('the town map carries the machines it is meant to: a row of two bicycles and two motorcycles where the attackers come in, a bicycle at each other point', async () => {
  // (53 until December 2026: the defenders' bicycles and motorcycles at the
  // objectives and the bicycles by the village doors were never ridden, and
  // were taken away. A change here should be meant: tools/rides.mjs counts
  // what is ridden.)
  const { makeBattle } = await import('./helpers/battle.js');
  const g = await makeBattle({ perSide: 2, vehicles: true, seed: 1 });
  const spots = g.mode.bikes.spots;
  const count = (f) => spots.filter(f).length;
  const access = g.mode.points.filter((p) => p.kind === 'access').length;
  const others = g.mode.points.filter((p) => p.kind === 'point').length;
  assert.equal(
    count((s) => s.id === 'bicycle'),
    access * 2 + others,
    'bicycles',
  );
  assert.equal(
    count((s) => s.id !== 'bicycle' && s.team === 1),
    access * 2,
    "the attackers' motorcycles",
  );
  assert.equal(
    count((s) => s.id !== 'bicycle' && s.team !== 1),
    0,
    "the defenders' motorcycles",
  );
  assert.equal(spots.length, 35);
});
