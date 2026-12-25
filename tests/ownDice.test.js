// Each battle has its own dice (core/math.js useStream): what happens in one
// must not depend on another battle running in the same program, whether a
// step of it, a player joining or a player leaving came just before. (On the
// live server each battle has a thread of its own; with BATTLE_THREADS=0, and
// in the tests, several share a program.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, addPlayer, step, ATT, DEF } from '../src/server/battle.js';
import { BattleRoom } from '../src/server/room.js';
import { stateHash } from '../src/net/protocol.js';

test('a battle plays out the same with another battle going on beside it', async () => {
  // One battle's story: a player in at the start, another after two seconds.
  const play = async (between) => {
    const g = await makeBattle({ perSide: 6, seed: 11 });
    const hashes = [];
    between();
    addPlayer(g, { faction: 'US', team: ATT, name: 'Able' });
    for (let k = 0; k < 8; k++) {
      between();
      step(g, 0.5);
      if (k === 3) {
        between();
        addPlayer(g, { faction: 'GE', team: DEF, name: 'Baker' });
      }
      hashes.push(stateHash(g));
    }
    return hashes;
  };
  const alone = await play(() => {});
  // The same again, with another battle stepping and taking players in between everything it does.
  const other = await makeBattle({ perSide: 6, seed: 99 });
  let n = 0;
  const beside = await play(() => {
    step(other, 0.1);
    if (n++ % 3 === 0) addPlayer(other, { faction: 'US', team: ATT, name: `X${n}` });
  });
  assert.deepEqual(beside, alone);
});

test('two rooms on the same seed, taking turns, stay the same as each other', async () => {
  // (Each on a clock of its own, so the test says whose turn it is.)
  const make = () => {
    const clock = { t: 0, now: () => clock.t };
    const room = new BattleRoom({ perSide: 4, vehicles: false, seed: 21, send: () => {}, clock });
    return { room, clock };
  };
  const a = make();
  const b = make();
  await a.room.ready;
  await b.room.ready;
  const turn = (x, ms) => {
    x.clock.t += ms;
    for (let i = 0; i < 100 && x.room.lag() > 0; i++) x.room.turn();
  };
  try {
    const ca = {};
    const cb = {};
    // A's player joins after B's room has just stepped, and the other way round; then one leaves.
    turn(a, 500);
    turn(b, 500);
    a.room.join(ca, { userId: 'u1', name: 'Able', faction: 'US' });
    turn(a, 500);
    b.room.join(cb, { userId: 'u1', name: 'Able', faction: 'US' });
    turn(b, 500);
    assert.equal(a.room.tick, b.room.tick);
    assert.equal(stateHash(a.room.g), stateHash(b.room.g));
    turn(a, 1000);
    a.room.leave(ca);
    turn(a, 1000);
    turn(b, 1000);
    b.room.leave(cb);
    turn(b, 1000);
    assert.equal(a.room.tick, b.room.tick);
    assert.equal(stateHash(a.room.g), stateHash(b.room.g));
  } finally {
    a.room.close();
    b.room.close();
  }
});
