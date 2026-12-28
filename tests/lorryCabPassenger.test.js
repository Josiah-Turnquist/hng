// In and out of the lorry's cab beside the driver. (The driver, and the rest of the
// lorry: lorryCab.test.js. Apart, so that neither takes long.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { measure as getting } from '../tools/getting_check.mjs';

test("in and out of the lorry's cab the one beside the driver goes through his open door", async () => {
  const list = await getting(undefined, ['opel_blitz'], [0], [1]);
  assert.ok(list.some((x) => x.seat === 1 && x.way === 'out'));
  for (const x of list) assert.ok(x.trunk < 4, `seat ${x.seat} ${x.way}: ${x.trunk.toFixed(1)} cm of him in the metal (${x.at.trunk})`);
});
