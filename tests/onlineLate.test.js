// A connection as players have it: updates 150 ms on the way, unevenly, and now and
// then one 0.4 s late with all after it waiting. Others and their vehicles go on
// without a leap, and a player's own soldier is not pulled about for words of theirs
// that came late to the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Shown } from '../src/net/shown.js';
import { OnlineBattle } from '../src/net/online.js';
import { THROW } from '../src/net/doing.js';
import { B } from '../src/actors/soldierRig.js';
import { man, STATES } from '../tools/pose_check.mjs';

// Something going x = v * time shown over a stall: the biggest change of its step
// between two pictures (cm), and how far it is from where it should be at the end.
function stall(v, show) {
  const shown = new Shown(),
    snaps = [],
    way = [];
  let last = 0,
    worst = 0,
    off = 0;
  for (let f = 0, was = null, step = null; f < 260; f++) {
    const now = f / 60;
    for (let n = way.length + 1; n / 30 <= now; n++) {
      last = Math.max(last, n / 30 + 0.15 + 0.03 * Math.sin(n * 2.3) + (n === 70 ? 0.4 : 0));
      way.push({ time: n / 30, at: last });
    }
    for (const w of way)
      if (!w.in && w.at <= now) {
        w.in = true;
        snaps.push({ time: w.time, x: v * w.time });
        shown.arrived(w.time, now);
      }
    if (snaps.length < 2) continue;
    const at = shown.at(snaps, 1 / 60);
    const x = show(shown, at);
    if (was !== null) {
      if (step !== null && f > 40) worst = Math.max(worst, 100 * Math.abs(x - was - step));
      step = x - was;
    }
    was = x;
    off = Math.abs(x - v * shown.clock);
  }
  return { worst, off };
}

test('a late update makes no runner and no car leap', () => {
  const body = {};
  const man = stall(5.8, (shown, at) => (shown.place(body, { x: at.a.x, y: 0, z: 0 }, { x: at.b.x, y: 0, z: 0 }, at), body.x));
  assert.ok(man.worst < 9, `a runner: ${man.worst.toFixed(1)} cm`); // 20
  assert.ok(man.off < 0.02, `is ${man.off.toFixed(2)} m off after it`);
  const v = { body: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() } };
  const car = stall(14, (shown, at) => {
    const s = 1 / at.span;
    shown.drive(v, at.a.x + (at.b.x - at.a.x) * at.t, 0, 0, v.body.quaternion.identity(), (at.b.x - at.a.x) * s, 0, at, false);
    return v.body.position.x;
  });
  assert.ok(car.worst < 14, `a car: ${car.worst.toFixed(1)} cm`); // 80 and more
  assert.ok(car.off < 0.02, `is ${car.off.toFixed(2)} m off after it`);
});

test('what the server ran on without his inputs is no mistake of his', () => {
  const way = OnlineBattle.prototype._wayPoint;
  const hist = () => Array.from({ length: 40 }, (_, i) => ({ seq: i, x: 0.097 * i, y: 0, z: 0 }));
  // (The server had input 10 last, and has run 15 steps on since.)
  let h = way.call({ lead: 15 }, hist(), 10, { x: 0.097 * 25, z: 0 });
  assert.ok(Math.abs(h.x - 0.097 * 25) < 1e-6, 'on the way he went: nothing to put right');
  // (Off to the side he is off all the same, and where no input was late too.)
  h = way.call({ lead: 15 }, hist(), 10, { x: 0.097 * 25, z: 0.6 });
  assert.ok(Math.abs(h.z - 0.6) > 0.59);
  h = way.call({ lead: 0 }, hist(), 10, { x: 0.097 * 25, z: 0 });
  assert.ok(0.097 * 25 - h.x > 1.2, 'the server has him further on: put right');
});

test('put right, his own soldier gathers speed and loses it', () => {
  const me = { alive: true, vehicle: null, body: { x: 0, z: 0 } };
  const o = { me, history: [{ x: 0, z: 0 }], correct: { x: 1.2, z: 0, vx: 0, vz: 0 } };
  let was = 0,
    step = 0,
    n = 0;
  for (; o.correct && n < 240; n++) {
    OnlineBattle.prototype._correct.call(o, 1 / 60);
    const s = me.body.x - was;
    assert.ok(Math.abs(s - step) < 0.03, `${(100 * Math.abs(s - step)).toFixed(1)} cm more in one picture`); // 8
    step = s;
    was = me.body.x;
  }
  assert.ok(Math.abs(me.body.x - 1.2) < 0.005 && n < 90, `there (${me.body.x.toFixed(3)}) in ${n} steps`);
  assert.ok(Math.abs(o.history[0].x - me.body.x) < 1e-9);
});

test('wading over their hips a soldier has the gun out of the water', () => {
  for (const gun of ['m1_garand', 'mg42', 'ppsh41'])
    for (const water of [0.85, 1.2]) {
      const { m } = man(gun, 0, { surface: false });
      for (let i = 0; i < 120; i++) m.update(1 / 60, { ...STATES.stand, water });
      for (const j of [B.handL, B.handR]) assert.ok(m.mp.p[j].y > water, `${gun}: hand ${m.mp.p[j].y.toFixed(2)} m up in ${water} m of water`);
    }
});

test('a throw told of late is still one whole swing, no quicker than an arm goes', () => {
  // The word comes when the grenade has been in the air for 0.25 s already.
  const s = { doing: null },
    dt = 1 / 60,
    arm = [];
  for (let f = 0; f < 70; f++) {
    const t = 0.25 + f * dt;
    s.doing = f < 6 ? null : t < 0.55 ? { kind: THROW, t } : null;
    OnlineBattle.prototype._catchUp.call({}, s, dt, true);
    if (s.doing) arm.push(s.doing.kind === THROW ? 0.3 + s.doing.t : s.doing.t);
  }
  assert.ok(arm[0] < 0.05, `begins at ${arm[0]} of it`);
  for (let i = 1; i < arm.length; i++) {
    const swing = arm[i - 1] >= 0.3 && arm[i - 1] < 0.4;
    assert.ok(arm[i] - arm[i - 1] < dt * (swing ? 1.05 : 2.05), `a jump from ${arm[i - 1]} to ${arm[i]}`);
  }
});
