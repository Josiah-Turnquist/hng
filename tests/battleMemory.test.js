// A battle on the game server builds only what its rules need (no meshes, no
// pictures), builds the town once for the whole program and hands it to the
// threads of later battles; and the world its rules play on is the one it
// always was: the same boxes, ground, water, route grids, points and vehicles,
// to the last number (helpers/worldFingerprint.json was written before any of
// this, from the build that made and kept the meshes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { makeBattle, sharedTown } from '../src/server/battle.js';
import { worldFingerprint } from './helpers/worldFingerprint.js';

const STORED = JSON.parse(readFileSync(new URL('./helpers/worldFingerprint.json', import.meta.url), 'utf8'));
// (MB: a 30-a-side battle with vehicles held about 270 MB of objects and
// arrays after ten seconds before, about 215 MB now.)
const MOST_HELD = 245;
const MOST_RSS = 450;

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
