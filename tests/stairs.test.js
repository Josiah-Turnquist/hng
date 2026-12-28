// On stairs the game lifts a man a whole step in one frame. The others are drawn
// going up and down smoothly, their feet on the steps (game/soldierView.js
// stepLag, actors/soldierAnim.js _footTarget); nobody's real place changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Box, CollisionWorld } from '../src/physics/collision.js';
import { Underfoot } from '../src/game/underfoot.js';
import * as View from '../src/game/soldierView.js';
import { stanceNow, turnStance } from '../src/actors/body.js';
import { B } from '../src/actors/soldierRig.js';
import { man, STATES } from '../tools/pose_check.mjs';

const hf = { getHeight: () => 0, getSurface: () => 0, size: 200, half: 100 };
// A man going up (or down) a flight of steps that deep at that speed: the most
// that root, feet and knees do in one frame on top of what they were doing (cm),
// how often more than a leap (battle_watch's limits), and how deep a foot is in a step.
function flight(deep, down, speed, RISE = 0.18, STEPS = 8) {
  const world = new CollisionWorld(hf);
  for (let i = 0; i < STEPS; i++) {
    const last = i === STEPS - 1 ? 3 : 0;
    const h = ((i + 1) * RISE) / 2;
    world.add(new Box(0, h, -i * deep - deep / 2 - last, 2, h, deep / 2 + last));
  }
  const { m } = man('m1_garand', 0, { surface: false });
  const under = new Underfoot({ hf, collision: world });
  m.setGround((x, z) => under.at(x, z));
  const top = (z) => (z >= 0 ? 0 : Math.min(STEPS, Math.floor(-z / deep) + 1) * RISE);
  const long = STEPS * deep,
    way = down ? 1 : -1,
    v = {};
  const state = { ...STATES.stand, speed, localVelZ: -speed, sprinting: speed > 5, yaw: down ? Math.PI : 0 };
  const parts = { foot: [B.footL, B.footR], knee: [B.shinL, B.shinR] },
    was = [];
  const out = { root: 0, foot: 0, knee: 0, leaps: 0, sunk: 0, high: 0 };
  let z = down ? -long - 2.5 : 2.5;
  for (let i = 0; i < ((5 + long) / speed) * 60; i++) {
    z += (way * speed) / 60;
    const b = { x: 0, y: top(z), z, vy: 0 };
    m.root.position.set(0, b.y + (View.stepLag ? View.stepLag(v, b, 1 / 60, true) : 0), z);
    under.near(0, b.y, z);
    m.anim.steps = under.boxes.length > 0;
    m.update(1 / 60, state);
    m.root.updateMatrixWorld(true);
    const now = { root: [m.root.position.y] };
    for (const k in parts) now[k] = parts[k].map((j) => m.mp.p[j].clone());
    for (const j of parts.foot) {
      out.high = Math.max(out.high, 100 * m.mp.p[j].y);
      const p = m.mp.p[j].clone().applyMatrix4(m.root.matrixWorld);
      out.sunk = Math.max(out.sunk, 100 * (0.085 - (p.y - under.at(p.x, p.z))));
    }
    was.push(now);
    if (was.length < 30) continue;
    const [a, c, e] = was.slice(-3);
    out.root = Math.max(out.root, 100 * Math.abs(e.root[0] - 2 * c.root[0] + a.root[0]));
    for (const k in parts)
      parts[k].forEach((_, i) => {
        const d = 100 * e[k][i].clone().addScaledVector(c[k][i], -2).add(a[k][i]).length();
        out[k] = Math.max(out[k], d);
        if (d > (speed > 5 ? 7 : 5)) out.leaps++;
      });
  }
  return out;
}

test('men go up and down stairs without a jerk, their feet on the steps', () => {
  let leaps = 0;
  for (const deep of [0.28, 0.6])
    for (const down of [false, true])
      for (const speed of [1.4, 3.5]) {
        const r = flight(deep, down, speed);
        const where = `${down ? 'down' : 'up'} steps ${deep} m deep at ${speed} m/s: ${JSON.stringify(r)}`;
        assert.ok(r.root < 5, where); // 18
        assert.ok(r.foot < 20 && r.knee < 20, where); // 67 and 61
        assert.ok(r.sunk < 8, where);
        leaps += r.leaps;
      }
  assert.ok(leaps < 90, `${leaps} leaps`); // 634
});

test('on stairs a foot leaves its step from where it stands', () => {
  let leaps = 0;
  for (const deep of [0.28, 0.6])
    for (const down of [false, true])
      for (const speed of [1.4, 3.5]) {
        const r = flight(deep, down, speed);
        assert.ok(r.foot < 10, `${down ? 'down' : 'up'} steps ${deep} m deep at ${speed} m/s: ${r.foot.toFixed(1)} cm`); // 18
        leaps += r.leaps;
      }
  assert.ok(leaps < 40, `${leaps} leaps`); // 61
});

test('only a step is eased: not a slope, a jump, the player himself or a man put elsewhere', () => {
  const go = (ys, { vy = 0, on = true, dx = 0.06 } = {}) => {
    const v = {};
    return Math.max(...ys.map((y, i) => Math.abs(View.stepLag(v, { x: i * dx, y, z: 0, vy }, 1 / 60, on))));
  };
  const up = Array.from({ length: 20 }, (_, i) => i);
  assert.ok(go([0, 0, 0.18, 0.18]) > 0.1);
  assert.equal(go([0, 0, 0.18, 0.18], { on: false }), 0);
  assert.equal(go(up.map((i) => i * 0.06)), 0); // as steep as stairs
  assert.equal(go(up.map((i) => i * 0.08), { vy: 4.8, dx: 0 }), 0);
  assert.equal(go([0, 0, 1.4, 1.4]), 0);
  // And he is where he should be soon after.
  const v = {};
  let lag = 0;
  for (let i = 0; i < 24; i++) lag = View.stepLag(v, { x: 0, y: i ? 0.18 : 0, z: 0, vy: 0 }, 1 / 60, true);
  assert.ok(Math.abs(lag) < 0.005, `${lag}`);
});

test('thinking better of lying down half way, his knees do not leap', () => {
  const joints = [B.shinL, B.shinR, B.footL, B.footR];
  let worst = 0,
    most = 0;
  for (const [from, to] of [[1, 2], [2, 1], [0, 2], [2, 0]])
    for (const cut of [0.3, 0.5, 0.7, 2]) {
      const { m } = man('m1_garand', 0, { surface: false });
      m.setGround(() => 0);
      const b = { stance: from, targetStance: from, stanceT: 1 },
        v = {},
        was = [];
      for (let i = 0; i < 180; i++) {
        if (i === 90) turnStance(b, to);
        if (i === 90 + Math.round(cut * b.stanceTime * 60) && cut < 1) turnStance(b, from);
        if (b.stanceT < 1) b.stanceT = Math.min(1, b.stanceT + 1 / 60 / b.stanceTime);
        if (b.stanceT >= 0.5) b.stance = b.targetStance;
        const lag = View.turnLag ? View.turnLag(v, b, 1 / 60) : 0;
        if (cut > 1) assert.equal(lag, 0, 'a whole change is as it was');
        most = Math.max(most, Math.abs(lag));
        m.update(1 / 60, { ...STATES.stand, stance: b.targetStance, stanceBlend: stanceNow(b) + lag });
        was.push(joints.map((j) => m.mp.p[j].clone()));
        if (i < 85) continue;
        const [x, y, z] = was.slice(-3);
        z.forEach((p, j) => (worst = Math.max(worst, 100 * p.clone().addScaledVector(y[j], -2).add(x[j]).length())));
      }
    }
  assert.ok(worst < 7, `${worst.toFixed(1)} cm in a frame`); // 12
  assert.ok(most < 0.16, `${most}`);
});

test('sprinting on stairs no foot snaps to another step or swings up beside the hip', () => {
  for (const [rise, deep, down, speed] of [[0.18, 0.28, true, 5.8], [0.2, 0.25, true, 4.4], [0.2, 0.25, true, 5.8], [0.18, 0.22, false, 5.8], [0.2, 0.25, false, 4.4]]) {
    const r = flight(deep, down, speed, rise, 14);
    assert.ok(r.foot < 20 && r.knee < 20, `${down ? 'down' : 'up'} steps ${rise} m high at ${speed} m/s: ${JSON.stringify(r)}`); // 46 to 54, 87
  }
  const { high } = flight(0.35, true, 3.5, 0.2, 14);
  assert.ok(high < 60, `a foot ${high.toFixed(0)} cm up`); // 72
});
