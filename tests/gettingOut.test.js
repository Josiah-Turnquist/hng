// A man who gets off, gets out or is thrown off by a wall stands where he has
// room. (He used to be put on the other side of the machine whatever was there,
// inside a wall for example, and stuck in it for minutes; and a tank's crew came
// out inside their own tank.) What tools/battle_checks.mjs out measures, at fewer
// places.
import test from 'node:test';
import assert from 'node:assert/strict';
import { out } from '../tools/battle_checks.mjs';
import { crossing } from '../tools/crossing.mjs';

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
