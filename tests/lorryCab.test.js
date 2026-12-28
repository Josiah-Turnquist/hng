// In and out of the lorry: its cab by the doors, a gun with its owner, and a full
// bed one after the other. (From flungAndKilled.test.js, which took too long;
// the one beside him: lorryCabPassenger.test.js.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { Ride, CLASSES } from '../tools/seatScene.mjs';
import { measure as getting } from '../tools/getting_check.mjs';

const only = (id, seat, army, gun) => new Ride(id, Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { army, cls: CLASSES[seat % 4], gun } : null)));

test("in and out of the lorry's cab the driver goes through his open door", async () => {
  for (const x of await getting(undefined, ['opel_blitz'], [0], [0])) {
    assert.ok(x.trunk < 4, `seat ${x.seat} ${x.way}: ${x.trunk.toFixed(1)} cm of him in the metal (${x.at.trunk})`);
  }
  const r = only('opel_blitz', 0, 'GE', 'kar98k');
  r.run(0.3).run(0.2, 0, 0, { draw: true });
  r.v.exit(r.men[0]);
  let most = 0;
  for (let k = 0; k < 40; k++) r.draw(1 / 60), (most = Math.max(most, r.v.ajar?.[0] || 0));
  assert.ok(most > 0.9, `his door opened by ${most.toFixed(2)}`);
  for (let k = 0; k < 90; k++) r.draw(1 / 60);
  assert.ok(!(r.v.ajar?.[0] > 0.05), 'and shuts again');
});

test('a full lorry is not climbed by all in the same instant, and one alone does not wait', () => {
  const r = new Ride('opel_blitz', Array.from({ length: 14 }, () => ({ army: 'GE', cls: 'infantry', gun: 'mp40' })));
  r.run(0.3).run(0.2, 0, 0, { draw: true });
  for (const s of r.men) r.v.exit(s);
  r.draw(1 / 60);
  const waits = r.men.slice(2).map((s) => s.model.anim.mount.hold);
  assert.ok(new Set(waits.map((w) => w.toFixed(3))).size >= 5, waits.map((w) => w.toFixed(2)).join(' '));
  assert.ok(Math.max(...waits) < 0.45, 'and nobody for long');
  for (let k = 0; k < 120; k++) r.draw(1 / 60);
  for (const s of r.men) assert.ok(!(s.model.anim.mount.t < s.model.anim.mount.T), 'all of them down');
  r.v.enter(r.men[5], 5);
  r.draw(1 / 60);
  assert.equal(r.men[5].model.anim.mount.hold, 0);
});

test("a gun goes out by the door of the lorry's cab, not through its post and roof", async () => {
  const list = await getting(undefined, ['opel_blitz'], [3], [0]);
  const w = list.find((f) => f.way === 'out');
  assert.ok(w.gun < 450, `${w.gunName}: ${w.gun} places of it in the metal`); // (it was 1194)
  // Nor through himself: it was up to 10.2 cm in him.
  assert.ok(w.him < 9, `${w.gunName}: ${w.him.toFixed(1)} cm in him`);
});
