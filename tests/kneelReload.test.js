// Kneeling to shoot, his left heel comes up to bring the knee to that elbow
// (soldierArms.js _kneeUnderElbow). Reloading, the elbow is elsewhere, and heel
// and knee went up and down 4 cm every other frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import { B } from '../src/actors/soldierRig.js';
import { man, STATES } from '../tools/pose_check.mjs';

test('reloading on one knee, his left knee keeps still', () => {
  for (const gun of ['svt40', 'gewehr43', 'mp34'])
    for (const slope of [0, 0.1, -0.1]) {
      const { m } = man(gun, 0, { surface: false });
      m.setGround((x, z) => -slope * z);
      const was = [];
      let worst = 0;
      for (let i = 0; i < 300; i++) {
        const t = (i - 100) / 60;
        const act = t > 0 && t < 3 ? { action: 'reload', actionT: t / 3 } : {};
        m.update(1 / 60, { ...STATES.stand, stance: 1, stanceBlend: 1, aiming: true, ...act });
        was.push(m.mp.p[B.shinL].clone());
        if (i < 90) continue;
        const [a, b, c] = was.slice(-3);
        worst = Math.max(worst, 100 * c.clone().addScaledVector(b, -2).add(a).length());
      }
      assert.ok(worst < 2.5, `${gun}, slope ${slope}: ${worst.toFixed(1)} cm in a frame`); // 8
    }
});
