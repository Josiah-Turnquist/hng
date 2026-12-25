// Only the soldiers who changed are sent (src/server/sending.js): a soldier
// standing still is sent once, not in every snapshot; the browser fills in
// the ones left out from the snapshot before (net/protocol.js readSnapshot),
// so it sees every soldier all the same; one who moves again is sent; a player
// coming back gets every row. With battle threads on too. (Every soldier is
// sent here, as with SEND_ALL=1: whom each player may know about is
// tests/sendKnown.test.js.)
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { BattleRoom } from '../src/server/room.js';
import { startServer } from '../server/main.mjs';
import { signInChecker } from '../src/server/auth.js';
import { readSnapshot, PROTOCOL_VERSION } from '../src/net/protocol.js';

// A room that runs only when told to (room._step), with what it sends each client kept.
async function quietRoom(opts = {}) {
  const inbox = new Map();
  const room = new BattleRoom({ perSide: 6, seed: 11, vehicles: false, sendAll: true, send: (c, text) => (inbox.get(c) ?? inbox.set(c, []).get(c)).push(JSON.parse(text)), ...opts });
  await room.ready;
  clearTimeout(room._timer);
  const snaps = (c) => (inbox.get(c) || []).filter((m) => m.k === 's');
  const steps = (n) => {
    for (let i = 0; i < n; i++) room._step();
  };
  return { room, inbox, snaps, steps };
}

// The browser's view: each snapshot read with the one before (online.js _message).
function views(list) {
  let prev = null;
  return list.map((m) => (prev = readSnapshot(m, prev?.soldiers)));
}

test("a soldier standing still is sent once; the browser's view is whole all the same; one who moves is sent", async () => {
  const { room, snaps, steps } = await quietRoom();
  try {
    const id = room.join('A', { userId: 'Able', name: 'Able', faction: 'US', cls: 'infantry' });
    const g = room.g;
    // A bot made to stand where he is (no brain: nothing moves him).
    const standing = () => g.soldiers.find((s) => s.brain && s.alive && !s.retire && !s.vehicle && s.id !== id && s !== g.player.soldier);
    for (let i = 0; i < 40 && !standing(); i++) steps(30);
    const bot = standing();
    assert.ok(bot, 'a bot in the battle');
    bot.brain = null;
    Object.assign(bot.intent, { mx: 0, mz: 0, sprint: false, walk: false, jump: false, leanL: false, leanR: false });
    steps(60);
    const before = snaps('A').length;
    steps(60);
    const list = snaps('A').slice(before);
    assert.ok(list.length >= 29, `${list.length} snapshots in a second`);
    const rowsOf = (m, who) => m.s.filter((r) => r[0] === who).length;
    const sentBot = list.reduce((n, m) => n + rowsOf(m, bot.id), 0);
    assert.ok(sentBot <= 1, `the standing bot sent ${sentBot} times in a second`);
    assert.ok(
      list.every((m) => rowsOf(m, id) === 1),
      'his own row in every one',
    );
    assert.ok(
      list.every((m) => m.sd === 1),
      'each says the rest are as they were',
    );
    const total = list.reduce((n, m) => n + m.s.length, 0);
    assert.ok(total < list.length * g.soldiers.length, 'fewer rows than every soldier every time');
    // The browser's view: every soldier in every snapshot, as the server has him.
    const all = views(snaps('A'));
    const last = all.at(-1);
    assert.deepEqual(
      last.soldiers.map((x) => x.id).sort((a, b) => a - b),
      g.soldiers.map((s) => s.id).sort((a, b) => a - b),
      'every soldier there',
    );
    const seen = last.soldiers.find((x) => x.id === bot.id);
    assert.ok(Math.abs(seen.x - bot.body.x) < 0.011 && Math.abs(seen.z - bot.body.z) < 0.011, 'where he stands');
    for (const v of all.slice(-list.length))
      assert.ok(
        v.soldiers.some((x) => x.id === bot.id),
        'never missing from the view',
      );

    // He moves: in the next snapshot.
    bot.body.x += 2;
    const n = snaps('A').length;
    steps(2);
    const m = snaps('A').slice(n);
    assert.ok(
      m.some((s) => rowsOf(s, bot.id) === 1),
      'sent once he moved',
    );
    const v = views(snaps('A'))
      .at(-1)
      .soldiers.find((x) => x.id === bot.id);
    assert.ok(Math.abs(v.x - bot.body.x) < 0.011);

    // Dropped and back: every row in his first snapshot, and the view starts afresh from it.
    room.gone('A');
    steps(10);
    room.rejoin('A2', 'Able');
    steps(2);
    const first = snaps('A2')[0];
    assert.equal(first.sd, undefined, 'not "as before": he has no before');
    assert.deepEqual(
      first.s.map((r) => r[0]).sort((a, b) => a - b),
      g.soldiers.map((s) => s.id).sort((a, b) => a - b),
      'every row',
    );
    steps(10);
    assert.ok(
      snaps('A2')
        .slice(1)
        .every((s) => s.sd === 1 && rowsOf(s, bot.id) === 0),
      'and then only what changed',
    );
  } finally {
    room.close();
  }
});

test('a soldier gone from the battle: the browser is told to forget him', async () => {
  const { room, snaps, steps } = await quietRoom();
  try {
    room.join('A', { userId: 'Able', name: 'Able', faction: 'US', cls: 'infantry' });
    steps(4);
    const g = room.g;
    const bot = g.soldiers.find((s) => s.brain && s !== g.player.soldier);
    g.soldiers.splice(g.soldiers.indexOf(bot), 1);
    steps(2);
    const m = snaps('A').at(-1);
    assert.deepEqual(m.h, [bot.id]);
    const v = views(snaps('A')).at(-1);
    assert.ok(!v.soldiers.some((x) => x.id === bot.id), 'not filled in');
    assert.deepEqual(v.hidden, [bot.id]);
  } finally {
    room.close();
  }
});

function connect(port) {
  const ws = new WebSocket(`ws://localhost:${port}/play`);
  const inbox = [];
  ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
  return new Promise((ok) => ws.on('open', () => ok({ ws, inbox, send: (m) => ws.send(JSON.stringify(m)) })));
}
const until = async (fn, ms = 60000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (fn()) return true;
  return false;
};

test('the points are sent when they change, and to a player just in: not 30 times a second', async () => {
  const { room, snaps, steps } = await quietRoom();
  try {
    room.join('A', { userId: 'Able', name: 'Able', faction: 'US', cls: 'infantry' });
    const g = room.g;
    steps(2);
    const first = snaps('A')[0];
    assert.equal(first.p.length, g.mode.points.length, 'his first snapshot has every point');
    // Nothing happening at the points (the battle has just begun, nobody has reached one): none sent.
    const still = () => g.mode.points.map((q) => [q.owner, Math.round(q.c * 100)].join()).join(';');
    const was = still();
    let before = snaps('A').length;
    steps(60);
    assert.equal(still(), was, 'a quiet second at the points');
    const quiet = snaps('A').slice(before);
    assert.ok(quiet.length >= 29);
    assert.equal(quiet.filter((m) => m.p).length, 0, 'no points sent in a quiet second');
    // A point changes hands: sent, and what the browser reads is as the server has it.
    const pt = g.mode.points[0];
    before = snaps('A').length;
    pt.owner = pt.owner === 0 ? 1 : 0;
    pt.c = pt.owner === 0 ? 1 : -1;
    steps(2);
    const after = snaps('A').slice(before);
    const withPoints = after.filter((m) => m.p);
    assert.ok(withPoints.length >= 1, 'the points sent when one changed');
    const read = readSnapshot(withPoints.at(-1)).points.find((q) => q.id === pt.id);
    assert.equal(read.owner, pt.owner);
    // A snapshot without them reads as "no news".
    const none = after.find((m) => !m.p) ?? { ...first, p: undefined };
    assert.equal(readSnapshot(none).points, null);
    // A second player in: every point in his first.
    room.join('B', { userId: 'Baker', name: 'Baker', faction: 'US', cls: 'infantry' });
    steps(2);
    assert.equal(snaps('B')[0].p.length, g.mode.points.length);
  } finally {
    room.close();
  }
});

test('with battle threads on: only what changed, and the view is whole', async () => {
  const srv = await startServer({ port: 0, battleSize: 4, sendAll: true, check: signInChecker({ jwksUrl: null, allowDevNames: true }), log: () => {} });
  let a;
  try {
    a = await connect(srv.port);
    a.send({ k: 'h', v: PROTOCOL_VERSION, dev: 'Able', soldier: { faction: 'US', cls: 'infantry' } });
    assert.ok(await until(() => a.inbox.filter((m) => m.k === 's').length > 90), 'snapshots come');
    const snaps = a.inbox.filter((m) => m.k === 's');
    assert.equal(snaps[0].sd, undefined, 'the first has every soldier');
    assert.ok(snaps.slice(1).every((m) => m.sd === 1));
    const roster = a.inbox
      .filter((m) => m.k === 'r')
      .at(-1)
      .s.map((r) => r[0]);
    const v = views(snaps).at(-1);
    for (const id of roster)
      assert.ok(
        v.soldiers.some((x) => x.id === id),
        `soldier ${id} in the view`,
      );
    const rows = snaps.slice(1).reduce((n, m) => n + m.s.length, 0);
    assert.ok(rows < (snaps.length - 1) * roster.length, `${rows} rows in ${snaps.length - 1} snapshots of ${roster.length} soldiers`);
  } finally {
    a?.ws.close();
    await srv.close();
  }
});
