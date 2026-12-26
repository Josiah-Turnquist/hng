// A two-wheeler or an outfit is not thrown into the air by what gets under its
// wheels. (A kerb of 6 cm threw a bicycle 26 m up, a ledge it was pushed against
// hundreds of meters, and an outfit lifted off its sidecar's side 14 m; in the
// air they turned end over end with the rider in the saddle.)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride, makeVehicle, makeMan } from '../tools/seatScene.mjs';
import { Box } from '../src/physics/collision.js';

console.warn = () => {};
const IDS = ['bicycle', 'wla', 'r75', 'm72', 'wla_sidecar', 'r75_sidecar', 'm72_sidecar'];
const GROUND = 50;

// Steps on for so long: { up: how fast it ever rises (m/s), high (m over the ground), tip: how far it ever stands on end (rad) }.
function goes(v, steps, each = () => 0) {
  const most = { up: 0, high: 0, tip: 0 };
  for (let i = 0; i < steps; i++) {
    v.driverInput(each(i), 0);
    v.step(1 / 120);
    most.up = Math.max(most.up, v.vy);
    most.high = Math.max(most.high, v.oy - GROUND);
    most.tip = Math.max(most.tip, Math.abs(v.pitch));
  }
  return most;
}
function stays(m, at, high = 0.6) {
  assert.ok(m.up < 3.5, `${at}: thrown up at ${m.up.toFixed(1)} m/s`);
  assert.ok(m.high < high, `${at}: ${m.high.toFixed(1)} m up`);
  assert.ok(m.tip < 1.3, `${at}: turned ${((m.tip * 180) / Math.PI).toFixed(0)} degrees end over end`);
}
const ready = (id, rider) => {
  const r = new Ride(id, rider ? [{ army: 'US' }] : []);
  r.run(0.6);
  return r;
};

test('ridden on to a kerb or a step and off it again', () => {
  for (const id of IDS)
    for (const step of [0.06, 0.1, 0.15])
      for (const speed of [3, 8]) {
        const { v, game } = ready(id, true);
        game.world.collision.add(new Box(0, GROUND + step / 2 - 0.5, -18, 5, step / 2 + 0.5, 8));
        stays(goes(v, 900, () => (v.u < speed ? 1 : 0)), `${id}, ${step} m at ${speed} m/s`, 0.9);
      }
});

test('a ledge that is suddenly under one wheel', () => {
  for (const id of IDS)
    for (const wheel of [-1, 1])
      for (const ledge of [0.1, 0.3, 0.5]) {
        const { v, game } = ready(id, false);
        game.world.collision.add(new Box(0, GROUND + ledge / 2 - 0.5, 1.2 * wheel, 0.6, ledge / 2 + 0.5, 0.65));
        stays(goes(v, 240), `${id}, ${ledge} m`);
        // (And as someone gets on it there, or it is set down there.)
        const w = ready(id, false);
        w.game.world.collision.add(new Box(0, GROUND + ledge / 2 - 0.5, 1.2 * wheel, 0.6, ledge / 2 + 0.5, 0.65));
        w.v._settle(w.v.px, w.v.pz);
        stays(goes(w.v, 240), `${id}, set down on ${ledge} m`);
      }
});

test('lifted back on its wheels from either side', () => {
  for (const id of IDS)
    for (const side of [1, -1]) {
      const { v } = ready(id, false);
      v._fall(side, 'slide');
      goes(v, 240);
      v.pickUp();
      stays(goes(v, 480), `${id} off its ${side > 0 ? 'right' : 'left'} side`);
      assert.equal(v.fallen, 0);
      assert.ok(Math.abs(v.lean) < 0.3, `${id} stands`);
    }
});

test('stood on its end it goes over, and its rider comes off', () => {
  for (const id of IDS) {
    const { v, men } = ready(id, true);
    v.oy += 2;
    v.pitch = -1.15;
    v.pitchRate = -3;
    goes(v, 30);
    assert.ok(v.fallen, `${id} fell`);
    assert.equal(men[0].vehicle, null);
  }
});

test('put right by the server past the upright, it keeps its heading and the way it goes', () => {
  for (const id of ['bicycle', 'm72_sidecar']) {
    const { v } = ready(id, true);
    Object.assign(v, { yaw: 0.4, pitch: 1.5, lean: 0.05, vx: -2, vz: -5 });
    v.body.quaternion.setFromEuler(new THREE.Euler(1.65, 0.42, -0.05, 'YXZ'));
    v.bodyMoved();
    assert.ok(Math.abs(v.yaw - 0.42) < 1e-6 && Math.abs(v.pitch - 1.65) < 1e-6 && Math.abs(v.lean - 0.05) < 1e-6, `${v.yaw} ${v.pitch} ${v.lean}`);
    assert.ok(Math.hypot(v.vx + 2, v.vz + 5) < 0.2, 'its speed is not turned round');
    // (A real turn on the flat is still taken as one.)
    v.pitch = 0;
    v.body.quaternion.setFromEuler(new THREE.Euler(0, 0.42 + 2.2, 0, 'YXZ'));
    v.bodyMoved();
    assert.ok(Math.abs(v.yaw - 2.62) < 1e-6 && Math.abs(v.pitch) < 1e-6, `${v.yaw} ${v.pitch}`);
  }
});

test('walked by hand it is not set down in a tank, to be shoved out of it as he gets on', () => {
  const { v, game } = ready('r75', false);
  const tank = makeVehicle(game, 'panzer4_h', 0);
  tank.body.position.set(3.4, tank.body.position.y, 0);
  tank.syncModel(0);
  tank.updateProxies();
  assert.ok(v.walkBy(v.px, v.pz, v.yaw), 'beside it there is room');
  v.step(1 / 60);
  const x = v.px;
  assert.equal(v.walkBy(x + 1.6, v.pz, v.yaw), false, 'but not in it');
  for (let i = 0; i < 60; i++) {
    v.walkBy(x + i * 0.03, v.pz, v.yaw);
    v.step(1 / 60);
  }
  const at = v.px,
    s = makeMan(game, { army: 'GE' });
  assert.ok(at > x + 0.1, 'it went as far as it could');
  assert.ok(v.enter(s, 0));
  for (let i = 0; i < 20; i++) v.step(1 / 60);
  assert.ok(Math.abs(v.px - at) < 0.12, `shoved ${Math.round(Math.abs(v.px - at) * 100)} cm as he got on`);
  // Set down under one all the same it stands on the ground there, not 60 cm above it.
  v._settle(3.4, 0);
  assert.ok(Math.abs(v.oy - GROUND) < 0.1, `${(v.oy - GROUND).toFixed(2)} m up`);
});
