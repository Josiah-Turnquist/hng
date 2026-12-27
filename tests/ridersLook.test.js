// What a player saw that no tool counted (round nine of the vehicles): guns
// hanging in the air behind their riders, bipods open in the car, canteens
// through the boards of the lorry, men and rifles going in through a canvas roof,
// and two men getting out into one place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Ride } from '../tools/seatScene.mjs';
import { measure as slung } from '../tools/slung_check.mjs';
import { measure as kit } from '../tools/kit_check.mjs';
import { measure as getting } from '../tools/getting_check.mjs';

const deg = (a) => (a * 180) / Math.PI;

test("a rider's gun lies against his back, whatever pack he has on, and not level like a bar", async () => {
  const some = new Set(['m1_garand 0', 'm1919a6 1', 'kar98k 2', 'mg42 0', 'ppsh41 1', 'mosin_9130 3', 'bazooka_m1a1 0']);
  const list = await slung(undefined, [['wla', 0], ['r75', 1], ['m72', 0], ['m72_sidecar', 1]], [0, 1, 2, 3], (gun, id, seat, c) => some.has(`${gun} ${c}`));
  assert.ok(list.length > 5);
  for (const x of list) {
    const what = `${x.id} seat ${x.seat}, ${x.cls} with ${x.gun}`;
    assert.ok(x.gap < 8, `${what}: ${x.gap.toFixed(1)} cm off his back`);
    assert.ok(x.deep < 5, `${what}: ${x.deep.toFixed(1)} cm in it`);
    assert.ok(x.level < 62, `${what}: ${x.level.toFixed(0)} degrees off upright`);
  }
});

test("a machine gun's bipod is folded in a car and on a rider's back, and opens again as he gets out", () => {
  for (const [id, seat, army, gun] of [['willys_mb', 3, 'US', 'bar_m1918a2'], ['kubelwagen', 0, 'GE', 'mg42'], ['wla', 0, 'US', 'm1919a6'], ['bicycle', 0, 'SU', 'dp28']]) {
    const r = new Ride(id, Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { army, cls: 'infantry', gun } : null)));
    r.run(0.3).run(0.3, 0, 0, { draw: true });
    const s = r.men[seat],
      foot = s.model.arms.info.outline.foot;
    assert.ok(deg(foot.part.quaternion.angleTo(foot.rest)) > 75, `${gun} in ${id}: its legs stand open`);
    r.v.exit(s);
    let before = foot.part.quaternion.clone();
    for (let i = 0; i < 60; i++) {
      r.draw(1 / 60);
      const by = deg(foot.part.quaternion.angleTo(before));
      assert.ok(by < 12, `${gun}: its legs leapt ${by.toFixed(0)} degrees`);
      before = foot.part.quaternion.clone();
    }
    assert.ok(deg(foot.part.quaternion.angleTo(foot.rest)) < 15, `${gun}: its legs stayed folded`);
  }
});

test('what the men on the benches of the lorry have on their belts stays inside its boards', async () => {
  for (const x of await kit(undefined, ['opel_blitz'], () => [3, 4, 9, 10], [0])) assert.ok(x.cm < 2, `seat ${x.seat}, ${x.cls}: ${x.cm.toFixed(1)} cm through`);
});

test('into the GAZ-67 and out of it they go by its opening, bent low: no head or gun through the canvas', async () => {
  // (Up to 68 cm of a gun was out through the canvas, and 15 of him in the doorpost.)
  for (const x of await getting(undefined, ['gaz67'], [0])) {
    if (x.way === 'killed') continue;
    const what = `seat ${x.seat} ${x.way}`;
    assert.ok(x.roof < 30, `${what}: ${x.roof.toFixed(0)} cm out through the roof`);
    assert.ok(x.trunk < 13, `${what}: ${x.trunk.toFixed(0)} cm of him in it (${x.at.trunk})`);
    assert.ok(x.leap < 8, `${what}: a foot leaps ${x.leap.toFixed(1)} cm`);
  }
});

test('those in front and those behind do not get out into one place', () => {
  for (const id of ['willys_mb', 'kubelwagen', 'gaz67', 'opel_blitz']) {
    const n = 4,
      r = new Ride(id, Array.from({ length: n }, () => ({ army: 'US', cls: 'infantry', gun: null })));
    r.run(0.3);
    for (const s of r.men) r.v.exit(s);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < i; k++) {
        const a = r.men[i].body,
          b = r.men[k].body,
          d = Math.hypot(a.x - b.x, a.z - b.z);
        assert.ok(d > 0.45, `${id}: seats ${k} and ${i} ${(d * 100).toFixed(0)} cm apart`);
      }
  }
});

test('killed in a sidecar or a car he goes over its side, not through it, and his gun on his back goes with him', async () => {
  // (16 cm of him through the wheel of the sidecar, 5 through the door of a Kubelwagen.)
  for (const x of await getting(undefined, ['r75_sidecar', 'kubelwagen'], [0]))
    if (x.way === 'killed') assert.ok(x.trunk < (x.id === 'kubelwagen' ? 1 : 8), `${x.id} seat ${x.seat}: ${x.trunk.toFixed(0)} cm of him in it (${x.at.trunk})`);
});
