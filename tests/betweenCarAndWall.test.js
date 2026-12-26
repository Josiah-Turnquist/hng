// A man in the gap between a parked car and a wall is pushed off the car to
// where there is room to stand. (He was pushed the shortest way whatever was
// there: into the wall, back into the car the next step, and so on, and
// neither a bot nor a player could walk or jump out.)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeBattle } from './helpers/battle.js';

test('pushed off a parked car beside a wall, a man ends up where he can stand', async () => {
  const g = await makeBattle({ perSide: 4, vehicles: false, seed: 3 });
  const hf = g.world.hf;
  // Long, tall, upright walls on level ground.
  const walls = g.world.collision.boxes.filter((b) => !b.owner && b.enabled !== false && Math.abs(b.ay[1]) > 0.999 && Math.max(b.hx, b.hz) * 2 > 6 && Math.min(b.hx, b.hz) < 0.4 && b.maxY - b.minY > 2 && Math.abs(hf.getHeight(b.cx, b.cz) - b.minY) < 0.6);
  const s = g.soldiers.find((x) => x.brain && x !== g.player.soldier);
  s.alive = true; // (before the battle starts nobody is in play)
  s.vehicle = null;
  const away = () => Object.assign(s.body, { x: 600, z: -600, y: hf.getHeight(600, -600), vx: 0, vy: 0, vz: 0 });
  for (const o of g.soldiers) Object.assign(o.body, { x: 600, z: -600 + o.id * 3, y: hf.getHeight(600, -600) });
  const q = new THREE.Vector3();
  let tried = 0,
    noRoom = 0;
  for (const w of walls) {
    if (tried >= 12) break;
    const lz = w.hz > w.hx;
    const along = new THREE.Vector3(...(lz ? w.az : w.ax)).setY(0).normalize(),
      side = new THREE.Vector3(...(lz ? w.ax : w.az)).setY(0).normalize();
    const thin = Math.min(w.hx, w.hz);
    // The car alongside it, 45 cm off: less than a man is wide.
    const cx = w.cx + side.x * (thin + 0.45 + 0.8),
      cz = w.cz + side.z * (thin + 0.45 + 0.8);
    if (Math.abs(hf.getHeight(cx, cz) - hf.getHeight(w.cx, w.cz)) > 0.25) continue;
    const car = g.spawnVehicle('kubelwagen', cx, cz, Math.atan2(-along.x, -along.z));
    const half = [car.def.dims[0] / 2 + 0.34, car.def.dims[2] / 2 + 0.34];
    const inOutline = () => {
      car.worldToModel(q.set(s.body.x, s.body.y + 0.5, s.body.z), q);
      return Math.abs(q.x) < half[0] && Math.abs(q.z) < half[1];
    };
    const mx = w.cx + side.x * (thin + 0.3),
      mz = w.cz + side.z * (thin + 0.3);
    Object.assign(s.body, { x: mx, z: mz, y: hf.getHeight(mx, mz), vx: 0, vy: 0, vz: 0 });
    if (inOutline()) {
      g._runOver();
      tried++;
      assert.ok(!inOutline(), `wall at ${w.cx.toFixed(0)}, ${w.cz.toFixed(0)}: he is out of the car's outline`);
      if (!car._roomToStand(s.body.x, s.body.y, s.body.z, car)) noRoom++;
    }
    away();
    g.vehicles.splice(g.vehicles.indexOf(car), 1);
    car.removeFromWorld();
  }
  assert.ok(tried >= 8, `walls tried: ${tried}`);
  // (At a few there is no room on any side of the car: there he goes the shortest way, as before.)
  assert.ok(noRoom <= 3, `put where there is no room to stand at ${noRoom} of ${tried}`);
});
