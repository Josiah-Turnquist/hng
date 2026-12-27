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
import { wrist, deepest } from '../tools/pose_check.mjs';
import { bodySurface } from '../tools/bodySurface.mjs';
import { gunPoints } from '../tools/seatShape.mjs';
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

test('getting on at a run he goes on as he ran, and turns the way round he began', () => {
  // (He stopped dead in one frame as he took hold of it.)
  for (const id of ['bicycle', 'm72_sidecar', 'wla'])
    for (const about of [0, Math.PI - 0.05]) {
      const r = new Ride(id, [{ army: 'SU', gun: 'mosin_9130' }]);
      const [s] = r.men;
      r.run(0.6);
      r.v.exit(s);
      const b = s.body;
      const speed = 5,
        yaw = about;
      Object.assign(b, { x: r.v.px - 1.1, z: r.v.pz + (about ? -1 : 1) * 2.5, yaw });
      s.yaw = yaw;
      for (let i = 0; i < 60; i++) r.draw(1 / 60);
      const parts = [B.hips, B.head, B.handL, B.handR];
      const most = [0, 0, 0, 0];
      let last = null,
        turn = 0;
      for (let i = 0; i < 56; i++) {
        if (i < 26) {
          b.vz = about ? speed : -speed;
          b.z += b.vz / 60;
        } else if (i === 26) r.v.enter(s, 0);
        r.draw(1 / 60);
        const root = s.model.root;
        const now = { p: parts.map((k) => s.model.mp.p[k].clone().applyMatrix4(root.matrixWorld)), q: root.quaternion.clone() };
        if (last) {
          now.v = now.p.map((p, k) => p.clone().sub(last.p[k]));
          if (i > 24) {
            turn = Math.max(turn, now.q.angleTo(last.q));
            if (last.v) now.v.forEach((v, k) => (most[k] = Math.max(most[k], v.distanceTo(last.v[k]))));
          }
        }
        last = now;
      }
      most.forEach((m, k) => assert.ok(m < (k < 2 ? 0.04 : 0.12), `${id}: the movement of his ${['hips', 'head', 'left hand', 'right hand'][k]} changes by ${(m * 100).toFixed(1)} cm in a frame`));
      assert.ok(turn < 0.4, `${id}: he is turned ${(turn * 57.3).toFixed(0)} degrees in a frame`);
    }
});

test('getting in and out his gun does not go through the air by itself', () => {
  // (In 40 of 100 frames it moved with neither hand on it, and the anti-tank rifle
  // of the man beside the lorry driver flew two and a half meters.)
  for (const [id, seat, gun, most] of [['opel_blitz', 1, 'ptrd41', 0.05], ['wla', 0, 'm1_garand', 0.2], ['willys_mb', 1, 'kar98k', 0.12]])
    for (const how of ['out', 'in']) {
      const r = new Ride(id, Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { army: 'SU', gun } : null)));
      const s = r.men[seat],
        m = s.model;
      r.run(0.6).draw(1 / 60);
      r.v.exit(s);
      if (how === 'in') {
        for (let i = 0; i < 60; i++) r.draw(1 / 60);
        r.v.enter(s, seat);
      }
      let last = null,
        alone = 0;
      for (let i = 0; i < 30; i++) {
        r.draw(1 / 60);
        m.gun.updateWorldMatrix(true, false);
        const at = m.gun.localToWorld(m.arms.info.anchors.gripR.clone());
        const hands = [B.handL, B.handR].map((b) => m.gun.worldToLocal(m.mp.p[b].clone().applyMatrix4(m.root.matrixWorld)));
        const off = Math.min(...gunPoints(m.gun).map((p) => Math.min(...hands.map((h) => h.distanceTo(p)))));
        const fast = last ? at.distanceTo(last) * 60 : 0;
        // (Lying there it moves with the lorry only, and once from there to his hands.)
        if (off > 0.13 && fast > 0.8 && fast < 40) alone += 1 / 60;
        last = at;
      }
      assert.ok(alone <= most + 1e-6, `${id} ${gun} ${how}: ${alone.toFixed(2)} s in the air`);
    }
});

test('a cyclist keeps his feet on the pedals all the way round', () => {
  // (His leg was locked straight, and his foot 9.6 cm off the pedal, at the bottom.)
  const r = new Ride('bicycle', [{ army: 'GE', gun: 'kar98k' }]);
  r.run(3, 0.6, 0, { draw: true });
  const v = r.v,
    { mp, anim } = r.men[0].model;
  for (let i = 0; i < 12; i++) {
    v.footDown = 0;
    v.crank = (i * Math.PI) / 6;
    v.cadence = 0.0001;
    r.draw(1e-6);
    for (const k of [0, 1]) {
      const short = mp.p[k ? B.footR : B.footL].distanceTo(anim.ankleT[k]);
      assert.ok(short < 0.015, `${i * 30} degrees: ${(short * 100).toFixed(1)} cm off the pedal`);
    }
  }
});

test('thrown off, he rolls with his gun held before him, not in him, and no wrist bent back', () => {
  // (His left wrist was bent up to 146 degrees all the way over, the gun in his
  // thigh, and it came from his back to his front through his chest.)
  let frames = 0,
    bent = 0,
    deep = 0;
  for (const [army, gun] of [['US', 'm1_garand'], ['GE', 'mp40'], ['GE', 'panzerschreck'], ['SU', 'mosin_9130']]) {
    const r = new Ride('wla', [{ army, cls: 'infantry', gun }]);
    r.run(1, 1).run(0.2, 1, 0, { draw: true });
    const m = r.men[0].model,
      S = bodySurface(m);
    r.v._fall(1, 'slide');
    r.draw(1 / 60);
    assert.ok(m.anim.mount.tumble, 'he does not go over the ground');
    while (m.anim.mount.t < m.anim.mount.T && m.anim.mount.tumble) {
      r.draw(1 / 60);
      frames++;
      const w = [B.forearmL, B.forearmR].map((f, i) => wrist(m.mp, f, i ? B.handR : B.handL));
      if (w.some((x) => x.bend > 90)) bent++;
      const d = {};
      deepest({ m, S }, d, () => -99);
      deep += Math.max(0, d.body * 100 - 2.5);
    }
  }
  assert.ok(frames > 60);
  assert.ok(bent / frames < 0.1, `a wrist bent too far in ${bent} of ${frames} frames`);
  assert.ok(deep / frames < 1.7, `his gun ${(deep / frames).toFixed(1)} cm too deep in him, on average`);
});

test('taking hold of his gun or letting it go, his elbows do not leap to the other side', () => {
  for (const [id, army, gun] of [['wla', 'US', 'm1_garand'], ['r75', 'GE', 'mp40'], ['bicycle', 'SU', 'svt40']])
    for (const how of ['out', 'in']) {
      const r = new Ride(id, [{ army, gun }]);
      const s = r.men[0],
        { mp, anim } = s.model;
      r.run(0.6).draw(1 / 60);
      r.v.exit(s);
      if (how === 'in') {
        for (let i = 0; i < 60; i++) r.draw(1 / 60);
        r.v.enter(s, 0);
      }
      let last = null;
      for (let i = 0; i < 27; i++) {
        r.draw(1 / 60);
        const now = { p: [B.forearmL, B.forearmR].map((b) => mp.p[b].clone().applyMatrix4(s.model.root.matrixWorld)) };
        if (last) now.v = now.p.map((p, k) => p.clone().sub(last.p[k]));
        if (last?.v && anim.mount.t < anim.mount.T) now.v.forEach((v, k) => assert.ok(v.distanceTo(last.v[k]) < 0.16, `${id} ${gun} ${how} at ${(i / 60).toFixed(2)}: ${(v.distanceTo(last.v[k]) * 100).toFixed(0)} cm`));
        last = now;
      }
    }
});

test('getting in and out his hands and elbows start and stop as arms do, and his gun goes past his arm', () => {
  // (An elbow leapt 13 cm, a hand 18, and a rifle went through a forearm.)
  let deep = 0,
    frames = 0;
  for (const [id, seat, army, gun] of [['wla_sidecar', 1, 'GE', 'kar98k'], ['wla_sidecar', 0, 'GE', 'mp40'], ['willys_mb', 0, 'US', 'm1919a6'], ['r75', 0, 'SU', 'ptrd41'], ['r75', 0, 'US', 'thompson_m1a1']])
    for (const how of ['out', 'in']) {
      const r = new Ride(id, Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { army, gun } : null)));
      const s = r.men[seat],
        { mp, anim } = s.model,
        S = bodySurface(s.model);
      r.run(0.6).draw(1 / 60);
      r.v.exit(s);
      if (how === 'in') {
        for (let i = 0; i < 60; i++) r.draw(1 / 60);
        r.v.enter(s, seat);
      }
      let last = null;
      for (let i = 0; i < 28; i++) {
        r.draw(1 / 60);
        const now = { p: [B.handL, B.handR, B.forearmL, B.forearmR].map((b) => mp.p[b].clone().applyMatrix4(s.model.root.matrixWorld)) };
        if (last) now.v = now.p.map((p, k) => p.clone().sub(last.p[k]));
        if (last?.v) now.v.forEach((v, k) => assert.ok(v.distanceTo(last.v[k]) < 0.09, `${id} ${gun} ${how} at ${(i / 60).toFixed(2)}: ${k < 2 ? 'hand' : 'elbow'} ${(v.distanceTo(last.v[k]) * 100).toFixed(0)} cm`));
        last = now;
        if (!(anim.mount.t < anim.mount.T)) continue;
        const d = {};
        deepest({ m: s.model, S }, d, () => -99);
        deep = Math.max(deep, d.body * 100);
        frames++;
      }
    }
  assert.ok(frames > 200);
  assert.ok(deep < 7, `his gun ${deep.toFixed(1)} cm in him`);
});

test('getting on with a foot to be put down, that foot starts from the peg', () => {
  // (It started from right under him: his knee shot out 23 cm in one frame.)
  for (const id of ['wla', 'r75', 'bicycle']) {
    const r = new Ride(id, [{ army: 'US', gun: 'm1_garand' }]);
    const { mp } = r.men[0].model;
    let last = null;
    for (let i = 0; i < 20; i++) {
      r.draw(1 / 60);
      const now = [B.shinL, B.shinR].map((b) => mp.p[b].clone().sub(mp.p[B.hips]));
      if (last) now.forEach((p, k) => assert.ok(p.distanceTo(last[k]) < 0.08, `${id}, frame ${i}: his knee went ${(p.distanceTo(last[k]) * 100).toFixed(0)} cm`));
      last = now;
    }
  }
});
