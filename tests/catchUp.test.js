// A battle on the server keeps step with the players' screens through a
// hiccup (src/server/room.js): the steps missed while the server was busy are
// run afterwards rather than dropped (dropping them snapped walking players
// back to where they were seconds before), each input runs on its own step in
// the order sent, and a new battle is built in pieces so the running ones get
// their turns meanwhile (src/server/battle.js breather).
//
// The room here goes by a clock the test sets ({ now() }, handed to the room),
// and the test calls turn() itself, which does what one firing of the room's
// timer does. So nothing below depends on how fast or how busy the computer
// is: the test says "0.6 s have passed" and sees exactly what the room does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleRoom } from '../src/server/room.js';
import { encodeInput } from '../src/net/protocol.js';
import { TICK } from '../src/server/record.js';

const STEP = TICK * 1000; // ms

async function roomOnAClock() {
  const clock = { t: 0, now: () => clock.t };
  const room = new BattleRoom({ perSide: 3, vehicles: false, send: () => {}, clock });
  await room.ready;
  // (Half a step past the start, so that "a step's time later" never falls on the edge between two steps.)
  clock.t = STEP / 2;
  // Time passes; the room's timer fires `turns` times (each runs a few steps at most).
  const pass = (ms, turns = 1) => {
    clock.t += ms;
    for (let i = 0; i < turns; i++) room.turn();
  };
  // As many firings as it takes to be back in step.
  const settle = () => {
    for (let i = 0; i < 1000 && room.lag() > 0; i++) room.turn();
  };
  return { room, clock, pass, settle };
}

test('a battle runs the steps it missed, its inputs one a step, and drops only what is more than a second late', async () => {
  const { room, clock, pass, settle } = await roomOnAClock();
  const client = {};
  const id = room.join(client, { userId: 'u1', name: 'Able', faction: 'US' });
  const applied = [];
  const apply = room.g.applyInput;
  room.g.applyInput = (sid, m) => (sid === id && applied.push([room.tick, m.q]), apply(sid, m));
  try {
    // In step: a step's time passes, one step is run.
    pass(STEP);
    assert.equal(room.tick, 1);
    for (let i = 0; i < 17; i++) pass(STEP);
    assert.equal(room.tick, 18);

    // The server busy for 0.6 s: the 36 steps missed are all run, a few at
    // each turn (so the server can answer other things between), none dropped.
    const k0 = room.tick;
    pass(600);
    assert.ok(room.tick - k0 >= 1 && room.tick - k0 <= 4, `one turn ran ${room.tick - k0} steps`);
    settle();
    assert.equal(room.tick - k0, 36);
    assert.equal(room.health.lost, 0);

    // Five inputs in at once, the battle in step: all run within a step, in order.
    applied.length = 0;
    for (let q = 1; q <= 5; q++) room.input(client, encodeInput({ seq: q, held: ['forward'] }));
    pass(STEP);
    pass(STEP);
    assert.deepEqual(applied.map((a) => a[1]), [1, 2, 3, 4, 5]);
    const ticks = applied.map((a) => a[0]);
    assert.ok(ticks[4] - ticks[0] <= 1, `steps ${ticks}`);

    // The server busy for half a second while his inputs come in: afterwards
    // they are run one a step, as his screen played them, not all at once.
    applied.length = 0;
    clock.t += 500;
    for (let q = 6; q < 6 + 30; q++) room.input(client, encodeInput({ seq: q, held: ['forward'] }));
    settle();
    pass(STEP);
    assert.equal(applied.length, 30);
    assert.deepEqual(applied.map((a) => a[1]), Array.from({ length: 30 }, (_, i) => 6 + i), 'in the order sent');
    const spread = applied.map((a) => a[0]);
    assert.ok(spread.at(-1) - spread[0] >= 12, `30 inputs over ${spread.at(-1) - spread[0]} steps`);

    // Two seconds of inputs delivered at once (a stalled connection) all get
    // in, soon. (After two quiet seconds: a player may send 90 a second, and
    // what he has not used of that builds up to two seconds' worth.)
    for (let i = 0; i < 120; i++) pass(STEP);
    applied.length = 0;
    for (let q = 36; q < 36 + 120; q++) room.input(client, encodeInput({ seq: q, held: ['forward'] }));
    for (let i = 0; i < 18; i++) pass(STEP);
    assert.equal(applied.length, 120);

    // Three seconds lost (more than the second it will make up): one step is
    // run, the rest of the time is written off, and it is in step again.
    const k1 = room.tick;
    pass(3000);
    assert.equal(room.tick - k1, 1);
    assert.ok(Math.abs(room.health.lost - (3000 - STEP)) <= STEP, `wrote off ${room.health.lost.toFixed(0)} ms`);
    assert.equal(room.lag(), 0);
    pass(STEP);
    assert.equal(room.tick - k1, 2);
  } finally {
    room.close();
  }
});

test('a battle being built stops between its pieces until the running ones are back in step', async () => {
  const { room, clock, settle } = await roomOnAClock();
  try {
    // The running battle falls behind whenever a piece of the other is built
    // (here: time is moved on each time the builder stops to look), and the
    // builder must find it behind, wait, and go on once it has caught up.
    let looked = 0;
    let foundBehind = 0;
    const lag = room.lag;
    room.lag = () => {
      looked++;
      const n = lag();
      if (n > 2) foundBehind++;
      return n;
    };
    // (The running room's own timer, played by the test: every few thousandths of a second it gets a turn.)
    const timer = setInterval(() => room.turn(), 2);
    const tick0 = room.tick;
    clock.t += 400;
    const other = new BattleRoom({ perSide: 3, vehicles: true, send: () => {}, clock: { now: () => 0 } });
    await other.ready;
    other.close();
    clearInterval(timer);
    assert.ok(looked >= 2, `the builder looked at the running battle ${looked} times`);
    assert.ok(foundBehind >= 1, 'and found it behind at least once');
    // Its turns came while the other was being built: the 0.4 s it was behind were made up before the build ended.
    assert.equal(room.tick - tick0, 24);
    settle();
    assert.equal(room.lag(), 0);
  } finally {
    room.close();
  }
});
