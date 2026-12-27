// A battle on the game server builds only what its rules need (no meshes, no
// pictures), builds the town once for the whole program and hands it to the
// threads of later battles; and the world its rules play on is the one it
// always was: the same boxes, ground, water, route grids, points and vehicles,
// to the last number (helpers/worldFingerprint.json was written before any of
// this, from the build that made and kept the meshes; the men's route grid
// alone, `nav`, has been written again since, when it learned of thin walls).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { makeBattle, sharedTown, step } from '../src/server/battle.js';
import { stateHash } from '../src/net/protocol.js';
import { worldFingerprint } from './helpers/worldFingerprint.js';

const STORED = JSON.parse(readFileSync(new URL('./helpers/worldFingerprint.json', import.meta.url), 'utf8'));
// (MB: a 30-a-side battle with vehicles held about 270 MB of objects and
// arrays after ten seconds at first, about 215 MB once the town was built for
// no screen, about 118 MB now that its vehicles carry no shapes and its route
// grids less working space; resident, about 282 MB. Resident memory goes up
// and down with when the engine tidies its memory, so it has more room.)
const MOST_HELD = 140;
const MOST_RSS = 350;

test("the rules' world is the one it always was, in every battle the program builds", async () => {
  const g = await makeBattle({ perSide: 30, vehicles: true, seed: 3 });
  assert.deepEqual(worldFingerprint(g), STORED);
  // A second battle starts on the same town, with its own copies of the boxes.
  const h = await makeBattle({ perSide: 30, vehicles: true, seed: 3 });
  assert.deepEqual(worldFingerprint(h), STORED);
  assert.notEqual(g.world.collision, h.world.collision);
  assert.ok(!h.world.collision.boxes.includes(g.world.collision.boxes[0]), 'boxes are not shared between battles');
  assert.equal(g.world.hf, h.world.hf, 'the ground is');
  // What one battle adds to its world is not in the other's.
  const n = h.world.collision.boxes.length;
  g.spawnVehicle('willys_mb', 0, 0, 0);
  assert.equal(h.world.collision.boxes.length, n);
});

test('a battle in a thread of its own on a town handed to it plays on the same world', async () => {
  const town = await sharedTown();
  assert.ok(town.hf.heights.buffer instanceof SharedArrayBuffer && town.boxes.nums.buffer instanceof SharedArrayBuffer);
  const w = new Worker(new URL('./helpers/townWorker.js', import.meta.url), { workerData: { town } });
  const out = await new Promise((ok, fail) => {
    w.once('message', ok);
    w.once('error', fail);
  });
  await w.terminate();
  assert.ok(out.shared, 'its ground is the shared copy');
  assert.deepEqual(out.fp, STORED);
});

// The state of seeded battles with vehicles (16 a side) every 500 steps up to
// 3,000 (net/protocol.js stateHash: every man's and vehicle's place and
// health, the points), written before the vehicles on the server lost their
// shapes and the route grids their spare working space. The same from run to
// run on the same code. A change to the rules on purpose writes new ones
// (as the cut in parked machines did, and then the parked machines coming to
// rest on slopes: these were taken on both sides of the memory work once
// more, and were the same; and a man who thinks better of lying down going on
// from where he is: the same as before up to the first who did, in each; and a
// man getting off beside something solid being put where there is room: the
// same up to the first who did; and the men's routes no longer going through thin walls, nor a
// bot pushing at what is in his way: only src/ai changed for that, and of the
// world only the men's route grid; and a man pushed off a machine going where
// there is room, and keeping his own speed along its side; and that outline
// lying about the whole of a motorcycle with a sidecar, with riders put down
// clear of it; and a bicycle or motorcycle lying on the ground moving nobody:
// seeds 3 and 5 the same, seed 7 the same up to the first man it would have
// moved; and computer riders keeping off trees, the river bed and their own
// machines: only src/ai/riderBot.js changed for that. Which seeds: ones in
// whose first 50 s a vehicle is hit, seed 6 now and not seed 7.)
const HASHES = {
  3: ['cd4c4e69', 'de73c408', '39b8fa80', '188730ea', '560d1483', '8d50c3a0'],
  5: ['76754dde', '03f312f2', 'aa5eb2eb', 'ca730d98', 'c8d9a83a', '9bea85df'],
  6: ['d756978f', '1cc1d8b4', '3517ed87', '232b5e5d', '66adf2bd', '97bd45ae'],
};

test('battles with vehicles, driven and fired on, play out as they did when the vehicles had their shapes', async () => {
  for (const [seed, want] of Object.entries(HASHES)) {
    const g = await makeBattle({ perSide: 16, vehicles: true, seed: +seed });
    let hits = 0;
    const was = g.onVehicleHit;
    g.onVehicleHit = (...a) => (hits++, was?.(...a));
    const got = [];
    for (let k = 0; k < 6; k++) {
      step(g, 500 / 60);
      got.push(stateHash(g));
    }
    assert.deepEqual(got, want, `seed ${seed}`);
    assert.ok(hits > 0, `seed ${seed}: a vehicle was hit`);
    assert.ok(g.vehicles.some((v) => v.lastDriver && !v.isBike), `seed ${seed}: a bot drove a tank or a jeep`);
  }
});

test('a 30-a-side battle with vehicles, ten seconds in, stays well under the memory it used to take', async () => {
  // (In a program of its own, so the other tests' memory does not count.)
  const tool = new URL('../tools/battleMemory.mjs', import.meta.url).pathname;
  const out = await new Promise((ok, fail) => execFile(process.execPath, ['--expose-gc', tool, '--seconds', '10', '--json'], { maxBuffer: 1 << 24, timeout: 600000 }, (e, stdout) => (e ? fail(e) : ok(stdout))));
  const r = JSON.parse(out.trim().split('\n').pop());
  const end = r.rows[r.rows.length - 1];
  const held = end.heap + end.arrayBuffers;
  assert.ok(held < MOST_HELD, `held ${held.toFixed(0)} MB`);
  assert.ok(end.rss < MOST_RSS, `resident ${end.rss.toFixed(0)} MB`);
});
