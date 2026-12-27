// Soldiers in a running battle look no worse than they do now. A few seconds of
// what tools/battle_watch.mjs measures over whole battles (run that to see
// causes and to find what broke when this fails): offline in the middle of a
// fight, and online, where the men are what the server sends. Any change to the
// rules or the bots makes it another battle, so the limits are about the most that
// different battles (seeds 4 to 10) reach; lower them when a fault is put right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { watch } from '../tools/battle_watch.mjs';
import * as look from '../tools/battleLook.mjs';
import { Ride } from '../tools/seatScene.mjs';
import { Look, faults } from '../tools/seat_check.mjs';
import { B } from '../src/actors/soldierRig.js';

// [how many faults, the worst (cm, degrees or mm: tools/battleLook.mjs)] by what is measured.
const OFFLINE = {
  'gun in him': [13, 6],
  'limb in the ground': [1, 9],
  hand: [2, 15],
  leap: [10, 14],
  'all of him leaps': [0, 0], // (the game no longer pushes a man out of a parked motorcycle in one step)
  joint: [2, 82],
  'man in a wall': [2, 15], // (seed 7 has five: one man reloading hard up against a bank)
  'gun in a wall': [2, 18],
  seat: [6, 11],
};
const ONLINE = {
  leap: [20, 14],
  'all of him leaps': [3, 72], // (turned or put somewhere else as he comes back in)
  'gun in him': [3, 4],
  seat: [4, 6],
  joint: [2, 90],
  'limb in the ground': [1, 7],
  'gun in a wall': [1, 13],
  'man in a wall': [2, 5],
};
const RARE = [1, 15]; // (what none of the six had)

function holds(r, limits) {
  assert.ok(r.looks > 50, `${r.looks} looks at the men`);
  const got = {};
  for (const f of r.faults) {
    const what = f.measure === 'leap' && f.what.startsWith('all of him') ? 'all of him leaps' : f.measure;
    const g = (got[what] ??= { n: 0, x: 0 });
    g.n++;
    if (f.x > g.x) Object.assign(g, { x: f.x, f });
  }
  for (const [measure, { n, x, f }] of Object.entries(got)) {
    const [most, worst] = limits[measure] ?? RARE;
    const where = `the worst: ${f.what} by ${x.toFixed(1)} ${f.unit}, ${f.doing}, man ${f.man} with ${f.gun} at ${f.at} s`;
    assert.ok(n <= most, `${measure}: ${n} times, at most ${most} before; ${where}`);
    assert.ok(x <= worst, `${measure}: at most ${worst} before; ${where}`);
  }
}

// (Any change to how men move makes a short battle play out differently, so it is
// four of them. Seed 3 holds all but one: a gun is in its man 16 times.)
for (const seed of [4, 5, 9, 10])
  test(`men fighting in a battle on this machine (${seed})`, async () => {
    holds(await watch({ seed }, { seconds: 6, perSide: 4, alike: true, skip: 60 }), OFFLINE);
  });

test('men in an online battle, as they are sent', async () => {
  holds(await watch({ seed: 3, online: true }, { seconds: 5, perSide: 4, alike: true }), ONLINE);
});

test('a rider who stops puts his foot down at once, and only one that hangs there is counted', () => {
  // (Every foot caught between the peg and the ground was counted as off the floor.)
  for (const id of ['wla', 'r75', 'm72']) {
    const r = new Ride(id, [{ army: 'US', gun: 'm1_garand' }]),
      { model } = r.men[0],
      hist = [];
    r.run(2, 1).run(0.3, 1, 0, { draw: true });
    let off = 0;
    for (let i = 0; i < 230; i++) {
      for (let k = 0; k < 2; k++) r.v.driverInput(0, 0, true), r.v.step(1 / 120);
      r.game.time += 1 / 60;
      r.draw(1 / 60);
      // (As Watch keeps him: his joints, the feet last.)
      const p = [];
      p[10] = model.mp.p[B.footR].clone();
      p[11] = model.mp.p[B.footL].clone();
      hist.push({ placed: id, p });
      for (const f of faults(new Look(r), 0)) {
        if (f.cm < 2 || !/^foot[LR] off/.test(f.what)) continue;
        off++;
        assert.ok(look.footOnItsWay(r.v, hist, f.what[4]), `${id}, frame ${i}: ${f.what} ${f.cm.toFixed(1)} cm, and stays there`);
      }
    }
    assert.ok(off > 3 && off < 20, `${id}: off both for ${off} frames`);
    assert.ok(!look.footOnItsWay(r.v, [hist[0], hist[0]], 'L')); // (one that hangs)
  }
});
