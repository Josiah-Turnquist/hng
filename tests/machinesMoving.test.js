// The machines in motion: the dust behind them, the smoke of a fire, a wheel off
// the ground, and the two who are thrown off one motorcycle.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride } from '../tools/seatScene.mjs';
import { Look, crew } from '../tools/seat_check.mjs';
import { updateVehicleEffects } from '../src/vehicles/effects.js';

// What two seconds of driving at a speed throw up on one kind of ground.
function puffs(id, surface, speed, { fire = 0 } = {}) {
  const r = new Ride(id, []);
  r.run(0.5);
  const { v } = r,
    all = [];
  const game = { ...r.game, effects: { q: { count: 1 }, spawn: (kind, x, y, z, o) => all.push({ kind, x, y, z, ...o }), flashLight() {} } };
  v.body.velocity.set(0, 0, -speed);
  v.fire = fire;
  for (const w of v.wheels) (w.surface = surface), (w.onGround = true);
  for (let i = 0; i < 120; i++) updateVehicleEffects(game, v, 1 / 60);
  return { v, all, dust: all.filter((p) => p.kind === 'wheelDust') };
}

test('a car raises dust on a dirt road, next to none on cobbles, and none in wet grass', () => {
  const road = puffs('willys_mb', 8, 11).dust.length,
    cobbles = puffs('willys_mb', 6, 11).dust.length;
  assert.ok(road > 20 && road <= 36, `${road} puffs in two seconds on the road`);
  assert.ok(cobbles <= 6, `${cobbles} on cobbles`);
  assert.equal(puffs('willys_mb', 3, 11).dust.length, 0);
  assert.ok(puffs('bicycle', 8, 5).dust.length <= 5, 'a bicycle hardly any');
  assert.equal(puffs('willys_mb', 8, 0.5).dust.length, 0, 'standing, none');
});

test('dust comes up at the wheels, most of it at the back ones', () => {
  const { v, dust } = puffs('willys_mb', 8, 11);
  let back = 0;
  for (const p of dust) {
    const w = v.wheels.reduce((a, b) => (Math.hypot(a.contactNow.x - p.x, a.contactNow.z - p.z) < Math.hypot(b.contactNow.x - p.x, b.contactNow.z - p.z) ? a : b));
    assert.ok(Math.hypot(w.contactNow.x - p.x, w.contactNow.z - p.z) < 1.1, 'at a wheel, or just behind it');
    if (w.model.z > 0) back++;
  }
  assert.ok(back > dust.length * 0.55, `${back} of ${dust.length}`);
});

test('a burning jeep burns at its engine, and its smoke is black', () => {
  const { v, all } = puffs('willys_mb', 6, 0, { fire: 5 });
  const fire = all.filter((p) => p.kind === 'fire'),
    smoke = all.filter((p) => p.kind === 'smoke');
  assert.ok(fire.length > 10 && smoke.length > 10);
  for (const p of fire) assert.ok(v.worldToModel(new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3()).z < 0, 'in front, under the bonnet');
  for (const p of smoke) assert.ok(Math.max(...p.color) < 0.06);
});

test("thrown off a motorcycle, the passenger's gun does not go through the rider's back", () => {
  // (It went 12 cm into it.)
  for (const [id, army, shift] of [['r75', 'GE', 0], ['m72', 'SU', 0]]) {
    const r = new Ride(id, crew(army, 2, shift));
    r.run(3, 1).run(0.1, 1, 0, { draw: true });
    r.v._fall(1, 'slide');
    let deep = 0;
    for (let k = 0; k < 40; k++) {
      r.v.driverInput(0, 0);
      r.v.step(1 / 120);
      r.v.step(1 / 120);
      r.game.time += 1 / 60;
      for (const { vehicle, body: b } of r.men) if (!vehicle) (b.x += b.vx / 60), (b.z += b.vz / 60), (b.vx *= 0.93), (b.vz *= 0.93);
      r.draw(1 / 60);
      const [one, two] = new Look(r).men;
      for (const p of two?.gun || [])
        for (const z of Object.values(one?.zones || {})) {
          const line = new THREE.Line3(new THREE.Vector3(z.ax, z.ay, z.az), new THREE.Vector3(z.bx, z.by, z.bz));
          deep = Math.max(deep, z.r - line.closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p));
        }
    }
    assert.ok(deep < 0.03, `${id}: ${(deep * 100).toFixed(1)} cm`);
  }
});
