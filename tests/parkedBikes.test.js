// Parked bicycles and motorcycles come to rest on any slope the map has, and
// go to sleep (on hillsides parked bicycles shook on their stands without end
// and were simulated every step); pushed or knocked, they still move and fall.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, spawn, run } from './helpers/vehicleWorld.js';
import { SURF } from '../src/world/heightfield.js';

const FACING = [
  [0, 'facing uphill'],
  [Math.PI, 'facing downhill'],
  [Math.PI / 2, 'across, uphill to its right'],
  [-Math.PI / 2, 'across, uphill to its left'],
];

function parked(id, pct, yaw) {
  const { game } = makeWorld({ size: 512, surface: SURF.GRASS, slopeDeg: (Math.atan(pct / 100) * 180) / Math.PI });
  return spawn(game, id, 0, 0, yaw, { empty: true });
}

test('a parked machine on a slope of 0, 11 or 18 in a hundred comes to rest and goes to sleep, facing any way', () => {
  for (const id of ['bicycle', 'wla', 'wla_sidecar', 'r75'])
    for (const pct of [0, 11, 18])
      for (const [yaw, how] of FACING) {
        const v = parked(id, pct, yaw);
        run(v, 3);
        const p = v.body.position.clone(),
          y = v.yaw;
        run(v, 10);
        const turned = Math.abs(Math.atan2(Math.sin(v.yaw - y), Math.cos(v.yaw - y)));
        assert.ok(v.asleep, `${id} on ${pct} %, ${how}: not asleep (yaw rate ${v.yawRate.toFixed(3)}, speed ${Math.hypot(v.vx, v.vz).toFixed(3)})`);
        assert.ok(v.body.position.distanceTo(p) < 0.005 && turned < 0.001, `${id} on ${pct} %, ${how}: moved ${v.body.position.distanceTo(p).toFixed(3)} m, turned ${turned.toFixed(4)} rad`);
        assert.equal(v.fallen, 0, `${id} on ${pct} %, ${how}: fell`);
      }
});

test('a parked machine on a slope still moves when shoved, and a bicycle run into falls over', () => {
  for (const id of ['bicycle', 'wla', 'wla_sidecar'])
    for (const pct of [0, 18]) {
      const v = parked(id, pct, Math.PI / 2);
      run(v, 5);
      assert.ok(v.asleep);
      const p = v.body.position.clone();
      v.wake();
      v.vx += 1.5;
      run(v, 1);
      assert.ok(v.body.position.distanceTo(p) > 0.2, `${id} on ${pct} %: shoved, it moved ${v.body.position.distanceTo(p).toFixed(2)} m`);
    }
  // Run into by a jeep and by a motorcycle, a bicycle parked across an 11 %
  // slope goes over and is thrown along.
  for (const id of ['willys_mb', 'wla']) {
    const { game } = makeWorld({ size: 512, surface: SURF.GRASS, slopeDeg: (Math.atan(0.11) * 180) / Math.PI });
    const b = spawn(game, 'bicycle', 0, -20, Math.PI / 2, { empty: true });
    const j = spawn(game, id, 0, 0, 0);
    for (let t = 0; t < 6; t += 1 / 120) {
      j.driverInput(1, 0);
      j.step(1 / 120);
      b.step(1 / 120);
      game.time += 1 / 120;
    }
    assert.ok(b.fallen, `hit by the ${id}, the bicycle fell over`);
    assert.ok(Math.hypot(b.body.position.x, b.body.position.z + 20) > 2, `and was thrown along`);
  }
});
