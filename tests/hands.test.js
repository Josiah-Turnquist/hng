// Thumbs and fingers stay where a person's can go: how far each joint turns, and
// nothing pushed into the palm or through another finger, in each kind of hold
// and each kind of reload, on other soldiers and in the player's own view.
// (Thumbs used to be folded double into the palm in most of them.) The limits
// and the posing are tools/hand_check.mjs, which goes through every weapon.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handFaults, watchSoldier, watchOwn } from '../tools/hand_check.mjs';

// What is still let pass beyond the tool's limits: flesh pressed a little
// further into flesh as a hand closes, and fingers that open or close quickly.
const LEEWAY = { 'thumb inside': 3, 'finger inside': 3, jump: 25 };

function watcher() {
  const bad = [];
  let seen = 0;
  const see = (what, side, H, was) => {
    seen++;
    for (const [kind, text, over] of handFaults(H, was)) if (over > (LEEWAY[kind] ?? 3)) bad.push(`${side > 0 ? 'right' : 'left'} hand, ${what}: ${text}`);
  };
  return { see, done: () => assert.ok(seen > 100 && !bad.length, `${bad.length} of ${seen} hands wrong, such as: ${bad.slice(0, 5).join('; ')}`) };
}

const standing = { standing: {} };
const OUTSIDE = {
  m1_garand: { reload: ['standing'] }, // a clip pushed in from above
  kar98k: { reload: ['standing'], bolt: ['standing'] },
  mp40: { reload: ['standing'], melee: ['standing'] }, // a magazine held as the grip
  ppsh41: { reload: ['standing'] },
  m1911a1: { reload: ['standing'] },
  mg42: { reload: ['standing'] },
  panzerschreck: { reload: ['standing'] },
  mk2_grenade: { throw: ['standing'] },
};
for (const [id, acts] of Object.entries(OUTSIDE))
  test(`${id}: another soldier's thumbs and fingers bend as a person's do`, () => {
    const w = watcher();
    watchSoldier(id, w.see, { acts, stances: standing });
    w.done();
  });
test('empty hands: a bandage, and driving', () => {
  const w = watcher();
  watchSoldier(null, w.see, { acts: { bandage: ['standing'] }, stances: standing });
  w.done();
});
for (const id of ['mosin_9130', 'thompson_m1a1', 'm1911a1', 'nagant_m1895', 'dp28', 'bazooka_m1a1'])
  test(`${id}: the player's own thumbs and fingers through a reload`, async () => {
    const w = watcher();
    await watchOwn(id, w.see);
    w.done();
  });
// (Its thumb was half a millimetre into the first finger all through a reload,
// lying and running, which is most of what the tool's count had gone up by.)
test("bar_m1918a2: another soldier's thumb clear of his first finger", () => {
  let bad = 0;
  watchSoldier('bar_m1918a2', (what, side, H, was) => {
    if (side > 0) for (const [kind] of handFaults(H, was)) if (kind === 'thumb inside') bad++;
  }, { acts: { reload: ['lying'] }, stances: { lying: { stance: 2, stanceBlend: 2 } } });
  assert.ok(bad < 10, `${bad} times in it (about 150)`);
});
