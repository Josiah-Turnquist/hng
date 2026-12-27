// His feet and knees do not jump while he walks, aims as he walks or stops in
// mid stride, as they still did in battles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { B } from '../src/actors/soldierRig.js';
import { man, STATES } from '../tools/pose_check.mjs';

const BONES = [B.shinL, B.shinR, B.footL, B.footR];

// He walks as `how` says (time -> the state); the most a knee or a foot jumps
// in a frame (cm), and how long he stands with neither foot on the ground.
function walk(how, seconds, after = 0.6) {
  const { m } = man('m1_garand', 0, { surface: false });
  const st = { ...STATES.stand };
  const was = [];
  let jump = 0,
    air = 0;
  for (let i = 0; i < seconds * 60; i++) {
    const t = i / 60;
    Object.assign(st, how(t));
    st.speed = Math.hypot(st.localVelX, st.localVelZ);
    m.update(1 / 60, st);
    was.push(BONES.map((b) => m.mp.p[b].clone()));
    if (t < after) continue;
    const [a, c, e] = was.slice(-3);
    e.forEach((p, k) => (jump = Math.max(jump, 100 * p.clone().addScaledVector(c[k], -2).add(a[k]).length())));
    if (st.speed < 0.2 && Math.min(m.mp.p[B.footL].y, m.mp.p[B.footR].y) > 0.085 + 0.05) air++;
  }
  return { jump, air };
}

test('walking backward, aiming or not, his knee does not jump as the foot comes down', () => {
  for (const aiming of [false, true])
    for (const v of [1.2, 1.6]) {
      const r = walk(() => ({ localVelX: 0, localVelZ: v, aiming }), 4);
      assert.ok(r.jump < 4, `${v} m/s, aiming ${aiming}: ${r.jump.toFixed(1)} cm`);
    }
});

test('aiming as he goes sideways or slantwise back, his feet do not start over', () => {
  for (const way of [1.7, 1.9, 2.1, 2.5]) {
    const r = walk((t) => {
      const w = way + 0.12 * Math.sin(6 * t); // (no man walks quite straight)
      return { localVelX: 1.6 * Math.sin(w), localVelZ: -1.6 * Math.cos(w), aiming: true };
    }, 5);
    assert.ok(r.jump < 4.5, `${way}: ${r.jump.toFixed(1)} cm`);
  }
});

test('stopping dead from a sprint, he is not left with neither foot on the ground', () => {
  let air = 0;
  for (const quick of [0.1, 0.15])
    for (let k = 0; k < 24; k++) {
      const stop = 1.5 + k * 0.04;
      air += walk((t) => ({ localVelX: 0, localVelZ: -5.5 * Math.max(0, Math.min(1, 1 - (t - stop) / quick)), aiming: false, sprinting: t < stop }), 4, stop + quick).air;
    }
  assert.ok(air < 24, `${air} frames`); // 30
});
