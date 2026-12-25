// The main screen's soldier: a computer that cannot keep up with his finely
// drawn picture is given the plain one, once and for good.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SoldierPreview, SLOW_FRAMES, slowFrames } from '../src/ui/soldierPreview.js';

const run = (frames, from = 0) => frames.reduce(slowFrames, from);
const times = (n, ms) => Array(n).fill(ms);
// (How finely he is drawn, on a preview that has had this many slow frames.)
const finely = (slow, quality = { shadows: true, shadowMapSize: 2048, aa: 'msaa' }) => SoldierPreview.prototype._fine.call({ slow, quality: () => quality });

test('twenty slow frames in a row bring the plain picture, and it stays', () => {
  assert.equal(SLOW_FRAMES, 20);
  assert.ok(finely(run(times(19, 60))).over > 1, 'not yet after nineteen');
  const slow = run(times(20, 60));
  assert.equal(finely(slow).over, 1, 'the plain picture after twenty');
  assert.equal(finely(slow).shadow, 1024);
  assert.equal(finely(run(times(500, 16), slow)).over, 1, 'quick frames after that do not bring the fine one back');
});

test('a hitch or two, or a steady 30 frames a second, do not', () => {
  assert.equal(run([...times(19, 90), 16]), 0, 'one quick frame starts the count again');
  assert.equal(run(times(300, 33)), 0);
  assert.equal(run([2500, 16, 16, 900, 16]), 0, 'loading');
});

test('Low is the plain picture from the start', () => {
  assert.equal(finely(0, { shadows: false, shadowMapSize: 1024, aa: 'fxaa' }).over, 1);
  assert.ok(finely(0, { shadows: true, shadowMapSize: 2048, aa: 'fxaa' }).over > 1, 'Medium is not');
});
