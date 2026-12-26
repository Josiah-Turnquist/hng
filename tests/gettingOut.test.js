// A man who gets off, gets out or is thrown off by a wall stands where he has
// room. (He used to be put on the other side of the machine whatever was there,
// inside a wall for example, and stuck in it for minutes; and a tank's crew came
// out inside their own tank.) What tools/battle_checks.mjs out measures, at fewer
// places.
import test from 'node:test';
import assert from 'node:assert/strict';
import { out } from '../tools/battle_checks.mjs';
import { crossing } from '../tools/crossing.mjs';
import { Ride } from '../tools/seatScene.mjs';
import { B } from '../src/actors/soldierRig.js';

test('nobody gets out into a wall, through one, or into his own tank', async () => {
  const T = await out({ each: 12, ids: ['m4a1_sherman', 'tiger1', 'willys_mb', 'opel_blitz', 'bicycle', 'r75', 'm72_sidecar', 'wla_sidecar'], seconds: 0.25 });
  assert.ok(T.men > 200, `${T.men} men`);
  assert.deepEqual(T.inWall, [], 'put inside a wall');
  assert.deepEqual(T.stuck, [], 'still in a wall afterwards');
  assert.equal(T.through, 0, 'through a wall');
  // (The sidecar's own box reaches a little over where its passenger steps out.)
  assert.deepEqual(T.shoved.filter((f) => f.cm > 32), [], 'pushed out of something in one step');
});

test('getting in and out his gun goes round him and his fingers let go first', () => {
  // (Straight from his back to his hands it went 12 cm into his chest, and his
  // thumb through his fingers; and his fingers jumped as he moved on.)
  for (const [id, guns] of [['wla', ['ppsh41', 'stg44', 'm1_garand']], ['willys_mb', ['bazooka_m1a1', 'dp28']]])
    for (const w of crossing(id, { guns })) {
      const at = `${id} seat ${w.seat}, ${w.gun}, ${w.how}`;
      assert.ok(w.cm < (id === 'wla' ? 5 : 8.5), `${at}: ${w.cm.toFixed(1)} cm in ${w.where}`);
      assert.ok(w.mm < 2.5, `${at}: ${w.what}`);
      assert.ok(w.turn < 20, `${at}: a finger turns ${w.turn.toFixed(0)} degrees in a frame`);
      assert.ok(w.leap < 9, `${at}: the gun leaps ${w.leap.toFixed(1)} cm`);
    }
});

// How far his hands, head and hips move at most in a frame (m), and how far his
// upper arms turn (rad), as he comes off it and `each(i, body)` moves the game's man.
function comesOff(id, gun, { fall = false, each = () => {}, frames = 80 } = {}) {
  const r = new Ride(id, [{ army: 'GE', gun }]);
  if (fall) r.run(1.6, 1);
  else r.run(0.6);
  r.draw(1 / 60);
  const [s] = r.men;
  if (fall) r.v._fall(1, 'slide');
  else r.v.exit(s);
  assert.equal(s.vehicle, null);
  const most = { m: 0, turn: 0 };
  let last = null;
  const parts = [B.hips, B.head, B.handL, B.handR];
  for (let i = 0; i < frames; i++) {
    each(i, s.body);
    r.draw(1 / 60);
    const root = s.model.root.matrixWorld;
    const now = { p: parts.map((b) => s.model.mp.p[b].clone().applyMatrix4(root)), q: [B.upperArmL, B.upperArmR].map((b) => s.model.pose.q[b].clone()) };
    if (last) {
      now.p.forEach((p, k) => (most.m = Math.max(most.m, p.distanceTo(last.p[k]))));
      now.q.forEach((q, k) => (most.turn = Math.max(most.turn, q.angleTo(last.q[k]))));
    }
    last = now;
  }
  return most;
}

test('turning about as he gets off, he is not turned right round in one frame', () => {
  // (Past half a turn from how he sat, the shorter way round is the other one: his
  // hands leapt 125 cm.)
  for (const id of ['bicycle', 'm72_sidecar'])
    for (const way of [1, -1]) {
      const w = comesOff(id, 'mp40', { each: (i, b) => (b.yaw += i < 26 ? way * 0.15 : 0) });
      assert.ok(w.m < 0.2, `${id}: ${(w.m * 100).toFixed(0)} cm in a frame`);
    }
});

test('put right from the server as he gets off, he is brought there and does not jump', () => {
  for (const fall of [false, true]) {
    const w = comesOff('r75', 'mp40', { fall, each: (i, b) => i === 8 && ((b.x += 0.9), (b.yaw += 2)) });
    assert.ok(w.m < 0.25, `${fall ? 'thrown' : 'off'}: ${(w.m * 100).toFixed(0)} cm in a frame`);
    assert.ok(w.turn < 0.5, `${fall ? 'thrown' : 'off'}: an arm turns ${((w.turn * 180) / Math.PI).toFixed(0)} degrees`);
  }
});

test('getting on a machine that lies on its side, he is not swung up with it', () => {
  // (32 cm in a frame, in a battle.)
  const r = new Ride('bicycle', [{ army: 'GE', gun: 'mp40' }]);
  const [s] = r.men;
  r.run(0.6);
  r.v.exit(s);
  r.v._fall(1, 'slide');
  Object.assign(s.body, { x: r.v.px + 1.6, z: r.v.pz });
  for (let i = 0; i < 90; i++) r.run(1 / 60).draw(1 / 60);
  r.v.pickUp();
  r.v.enter(s, 0);
  let was = s.model.root.position.clone(),
    most = 0;
  for (let i = 0; i < 4; i++) {
    r.run(1 / 60).draw(1 / 60);
    most = Math.max(most, s.model.root.position.distanceTo(was));
    was = s.model.root.position.clone();
  }
  // (He sets off gently: the first frames.)
  assert.ok(most < 0.05, `${(most * 100).toFixed(0)} cm in a frame`);
});
