// Posing soldiers is most of what a frame costs, so what it takes is counted:
// calls of the dear functions for the same 60 men, near and far off, on a slope
// and on the level (tools/pose_cost.mjs; counts are the same on any machine).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { run } from '../tools/pose_cost.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// The most calls a frame for 60 men.
const NEAR = { all: 20500, ground: 240, _armIn: 82, twistOf: 19, apart: 245, solveTwoBone: 255, _solveArm: 135, liftJoint: 75, fk: 890, _place: 60 };
const FAR = { all: 18800, ground: 215, _armIn: 0, twistOf: 0, apart: 245, solveTwoBone: 250, _solveArm: 125, liftJoint: 75, fk: 890, _place: 60 };

// (SETS of the tool: near on the level, near on a slope, far on either.)
for (const [i, name] of ['near men on level ground', 'near men on a slope', 'far men on level ground', 'far men on a slope'].entries())
  test(`posing 60 ${name} takes no more work than it did`, () => {
    const most = i < 2 ? NEAR : FAR;
    const { calls, all } = run(ROOT, 'count', i);
    const n = { ...calls, all, ground: calls['SoldierModel._groundModel'] ?? calls._groundModel ?? 0 };
    assert.ok(n.ground > 0 && n.fk > 0, 'nothing was counted');
    const over = Object.keys(most).filter((k) => (n[k] || 0) > most[k]);
    assert.deepEqual(over.map((k) => `${k} ${n[k].toFixed(0)} (at most ${most[k]})`), []);
  });

test('looking for walls costs a man in the open next to nothing, and only near men at a wall mind it', () => {
  const total = (i) => Math.round(run(ROOT, 'count', i).all);
  const open = total(0);
  assert.ok(total(4) <= open + 70, 'with nothing near him: one short look a frame');
  assert.ok(total(5) <= open + 3300, 'by a wall');
  assert.equal(total(6), total(2), 'far off');
});
