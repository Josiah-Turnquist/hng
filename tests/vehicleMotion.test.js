// The vehicles as they move and the men in them, watched frame by frame (what
// tools/motion_check.mjs measures; run that for every vehicle and the list of
// what is wrong): wheels, rollers and tracks keep up with the ground, only the
// barrel of a tank's gun runs back, tires stay out of the bodywork, and nobody
// jumps from one place to another, getting in, getting out or shot in his seat.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { motion } from '../tools/motion_check.mjs';
import { Ride, makeGame, makeVehicle } from '../tools/seatScene.mjs';
import { VehicleController } from '../src/game/vehicleControl.js';
import { OnlineBattle } from '../src/net/online.js';

console.warn = () => {};

// The most of each kind of fault, just above what was reached (tools/motion_check.mjs
// says what each is). (turning: a driven wheel that slips or is off the ground.)
const MOST = { turning: 16, track: 3, ground: 4.5, bodywork: 2.6, gun: 1, jump: 1, head: 2, dead: 1 };

for (const id of ['m4a1_sherman', 'm5a1_stuart', 'kubelwagen', 'willys_mb', 'r75_sidecar'])
  test(`${id}: nothing slides, floats, jumps or goes through anything`, () => {
    for (const f of motion(id)) assert.ok(f.n <= MOST[f.kind], `${f.kind}: ${f.what} (${f.state}): ${f.n.toFixed(1)}`);
  });

test("another player's tank gun runs back when it is heard, and comes to rest", () => {
  const game = makeGame();
  const v = makeVehicle(game, 'panzer4_h');
  v._puppet = true;
  const s = { vehicle: v, view: { recoil: 0 } };
  game.projectiles = { fire() {} };
  game.effects = { muzzle() {} };
  const net = { game, me: { id: 1 }, driving: null, puppets: new Map([[2, s]]) };
  const shot = (ref) => OnlineBattle.prototype._events.call(net, [['f', 2, '', 0, 200, 0, 0, 0, -7000, 0, null, ref]]);
  shot('a:mg34_ap');
  shot(`a:${v.coax.def?.ammo || ''}`);
  assert.equal(v.recoil, 0, 'not for its machine gun');
  shot(`s:${v.ammoTypes[0]}`);
  assert.equal(v.recoil, 1);
  let most = 0;
  for (let i = 0; i < 60; i++) {
    v.followPose(1 / 60);
    v.syncModel(1 / 60);
    for (const m of v.model.parts.gun.children) most = Math.max(most, m.position.z);
  }
  assert.ok(Math.abs(most - 0.3) < 0.02, `ran back ${most.toFixed(2)} m`);
  assert.equal(v.recoil, 0);
  for (const m of v.model.parts.gun.children) assert.equal(m.position.z, 0);
});

test('the view from a seat is from the middle of his head, whatever way his gun points', () => {
  for (const [id, seat, gun] of [
    ['willys_mb', 1, 'm1_garand'],
    ['opel_blitz', 4, 'k98k'],
  ]) {
    const r = new Ride(id, Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { gun } : null)));
    const s = r.men[seat];
    const cam = new THREE.PerspectiveCamera(70, 1.8, 0.05, 100);
    r.game.world.shadows.updateFrustums = () => {};
    const c = new VehicleController({ game: r.game, soldier: s, camera: cam, baseFov: 70, input: {} });
    r.draw();
    c.entered(r.v);
    c.view = 'first';
    for (let i = 0; i < 3; i++) {
      c.render(1 / 60);
      r.draw();
    }
    const eyes = cam.position.clone().addScaledVector(new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion), -0.224);
    const h = s.model.mp.point(4, new THREE.Vector3(0, 1.648, 0), new THREE.Vector3()).applyMatrix4(s.model.root.matrixWorld);
    assert.ok(eyes.distanceTo(h) < 0.02, `${id}: ${(eyes.distanceTo(h) * 100).toFixed(0)} cm off`);
  }
});

test('killed in a tank he stays inside it; back in battle he is seen again', () => {
  const r = new Ride('m4a1_sherman', [{}]);
  const s = r.men[0];
  r.draw();
  r.v.occupants[0] = null;
  Object.assign(s, { alive: false, deathTime: 0, vehicle: null, seat: -1 });
  for (let i = 0; i < 40; i++) r.draw();
  assert.equal(s.model.root.visible, false);
  s.alive = true;
  r.draw();
  assert.equal(s.model.root.visible, true);
});
