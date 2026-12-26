// The vehicles as they move and the men in them, watched frame by frame (what
// tools/motion_check.mjs measures; run that for every vehicle and the list of
// what is wrong): wheels, rollers and tracks keep up with the ground, only the
// barrel of a tank's gun runs back, tires stay out of the bodywork, and nobody
// jumps from one place to another, getting in, getting out or shot in his seat.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { motion, thrown, beside } from '../tools/motion_check.mjs';
import { Ride, makeGame, makeVehicle } from '../tools/seatScene.mjs';
import { VehicleController } from '../src/game/vehicleControl.js';
import { OnlineBattle } from '../src/net/online.js';

console.warn = () => {};

// The most of each kind of fault, just above what was reached (tools/motion_check.mjs
// says what each is). (turning: a driven wheel that slips or is off the ground.)
const MOST = { thrown: 6, beside: 7, turning: 10, track: 3, ground: 4.5, bodywork: 2.6, gun: 1, laid: 1, jump: 1, head: 2, dead: 1 };

for (const id of ['m4a1_sherman', 'm5a1_stuart', 'kubelwagen', 'willys_mb', 'r75_sidecar'])
  test(`${id}: nothing slides, floats, jumps or goes through anything`, () => {
    for (const f of motion(id)) assert.ok(f.n <= MOST[f.kind], `${f.kind}: ${f.what} (${f.state}): ${f.n.toFixed(1)}`);
  });

test('a car rolls over: its men are thrown clear, wait beside it, and get back in when it stands on its wheels', () => {
  for (const id of ['gaz67', 'opel_blitz', 'bicycle']) {
    const list = [];
    thrown(id, list);
    beside(id, list);
    for (const f of list) assert.ok(f.n <= MOST[f.kind], `${id}: ${f.kind}: ${f.what} (${f.state}): ${f.n.toFixed(1)}`);
  }
  const r = new Ride('willys_mb', [{ gun: 'm1_garand' }, { gun: 'thompson_m1a1' }]);
  const { v } = r;
  r.run(0.5, 0, 0, { draw: true });
  const s = r.men[0],
    hips = () => s.model.mp.p[0].clone().applyMatrix4(s.model.root.matrixWorld),
    seat = () => v.seatPos(0, new THREE.Vector3(), 'hip');
  const on = (q) => {
    v.body.quaternion.copy(q);
    for (let i = 0; i < 180; i++) r.draw(1 / 60);
  };
  const flat = v.body.quaternion.clone();
  on(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -1.5));
  assert.ok(hips().distanceTo(seat()) > 1.2, 'thrown out of it');
  assert.equal(s.vehicle, v, 'the game has him in his seat all the same');
  on(flat);
  assert.ok(hips().distanceTo(seat()) < 0.25, 'back in it');
  // Shot as he waits there, he falls there.
  on(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -1.5));
  const was = hips();
  v.occupants[0] = null;
  Object.assign(s, { alive: false, deathTime: 0, vehicle: null, seat: -1 });
  for (let i = 0; i < 90; i++) (s.deathTime += 1 / 60), r.draw(1 / 60);
  assert.ok(hips().distanceTo(was) < 1.2);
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

test('the barrel of a tank is drawn above its own deck; the gun itself lies as low as it is laid', () => {
  const r = new Ride('m5a1_stuart', []);
  const v = r.v;
  v.turretYaw = Math.PI;
  v.gunElev = (v.def.turret.elevation[0] * Math.PI) / 180;
  v.syncModel(0);
  const at = v.muzzleWorld(new THREE.Vector3()),
    way = v.boreDir(new THREE.Vector3());
  const drawn = v.model.parts.gun.children[0];
  assert.ok(drawn.rotation.x > 0.05, 'drawn raised');
  assert.equal(v.model.parts.gun.rotation.x, v.gunElev);
  // (With nothing drawn, as on a server, the shot leaves from the same place.)
  v.game = { ...v.game, headless: true };
  v.syncModel(0);
  assert.ok(at.distanceTo(v.muzzleWorld(new THREE.Vector3())) < 1e-9 && way.distanceTo(v.boreDir(new THREE.Vector3())) < 1e-9);
  v.game = r.game;
  v.turretYaw = v.gunElev = 0;
  v.syncModel(0);
  assert.equal(drawn.rotation.x, 0);
});

test('a bandage in a car: his gun stays where it stood; a reload he sat down with is not gone on with', () => {
  const r = new Ride('willys_mb', [null, { gun: 'ppsh41' }]);
  const s = r.men[1];
  for (let i = 0; i < 20; i++) r.draw();
  const gun = () => s.model.arms.G.p.clone();
  const was = gun();
  s.action = 'bandage';
  s.actionT = 1.6;
  for (let i = 0; i < 20; i++) r.draw();
  assert.equal(s.model.state?.action ?? 'bandage', 'bandage');
  assert.ok(gun().distanceTo(was) < 0.02, `${(gun().distanceTo(was) * 100).toFixed(1)} cm`);
});

test('shoved to and fro, an outfit driver leans over smoothly, his slung gun with him', () => {
  // (What the machine is pushed by jumps from frame to frame; his gun went 17 cm in one.)
  const r = new Ride('m72_sidecar', [{ army: 'SU', gun: 'mosin_9130' }]);
  r.run(1.5, 1, 0).run(0.2, 1, 0, { draw: true });
  const gun = () => r.men[0].model.arms.G.p.clone();
  let was = gun(),
    most = 0;
  for (let i = 0; i < 50; i++) {
    r.run(1 / 60, 0, 0);
    if (i < 20) r.v.ay = i % 2 ? 6 : -6;
    r.draw(1 / 60);
    const now = gun();
    most = Math.max(most, now.distanceTo(was));
    was = now;
  }
  assert.ok(most < 0.01, `${(most * 100).toFixed(1)} cm in a frame`);
});

test('an outfit driver keeps both feet aboard when it stands, a solo rider puts one down', () => {
  for (const [id, down] of [['r75', true], ['r75_sidecar', false], ['m72_sidecar', false], ['wla_sidecar', false]]) {
    const { v } = new Ride(id, [{ gun: 'mp40' }]);
    v.footDown = 1;
    assert.equal(!!v.riderPose(0).footDown, down, id);
  }
});
