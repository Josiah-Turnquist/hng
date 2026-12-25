// One way to share a list between the server and the browser (src/net/shared.js):
// a new list is one add on the server and one on in the browser, and nothing
// else. A made-up list reaches a player who joined before it was added, one
// who joins later and one who comes back after a dropped connection; it is
// sent again only when it changes; a list for each side reaches only its side.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleRoom } from '../src/server/room.js';
import { makeBattle } from '../src/server/battle.js';
import { SharedLists, ListReader } from '../src/net/shared.js';
import { OnlineBattle } from '../src/net/online.js';
import { Soldier } from '../src/game/soldier.js';
import { PlayerController } from '../src/game/player.js';
import { RemoteInput } from '../src/net/protocol.js';
import { DEFAULT_LOADOUT } from '../src/weapons/defs.js';

// A room that runs only when told to (room._step), with what it sends each client kept.
async function quietRoom() {
  const inbox = new Map();
  const room = new BattleRoom({ perSide: 4, seed: 7, vehicles: false, send: (c, text) => (inbox.get(c) ?? inbox.set(c, []).get(c)).push(JSON.parse(text)) });
  await room.ready;
  clearTimeout(room._timer);
  const got = (c, k) => (inbox.get(c) || []).filter((m) => m.k === k);
  const steps = (n) => {
    for (let i = 0; i < n; i++) room._step();
  };
  return { room, inbox, got, steps };
}

const player = (name, faction) => ({ userId: name, name, faction, cls: 'infantry' });

test('a made-up list: one add on the server reaches every player, joined, late and back, and only when it changes', async () => {
  const { room, inbox, got, steps } = await quietRoom();
  try {
    room.join('A', player('Able', 'US'));
    let value = 1;
    room.lists.add('z', { make: () => ({ v: value }), every: 3 });
    steps(3);
    assert.deepEqual(got('A', 'z'), [{ k: 'z', v: 1 }], 'a player already in gets it at the next check');
    steps(30);
    assert.equal(got('A', 'z').length, 1, 'not again while it is the same');
    value = 2;
    steps(3);
    assert.deepEqual(got('A', 'z').at(-1), { k: 'z', v: 2 }, 'again once it changed');
    assert.equal(got('A', 'z').length, 2);

    // A late joiner has it with his welcome, after the roster.
    room.join('C', player('Charlie', 'US'));
    const kinds = inbox.get('C').map((m) => m.k);
    assert.deepEqual(kinds.slice(0, 2), ['w', 'r'], 'the welcome, then the roster first');
    assert.deepEqual(got('C', 'z'), [{ k: 'z', v: 2 }]);
    steps(10);
    assert.equal(got('C', 'z').length, 1, 'and not twice');

    // Dropped, and back: everything again, as it is now.
    room.gone('A');
    value = 3;
    steps(6);
    assert.equal(got('A', 'z').length, 2, 'nothing to a dropped connection');
    assert.deepEqual(got('C', 'z').at(-1), { k: 'z', v: 3 });
    assert.equal(room.rejoin('A2', 'Able') != null, true);
    assert.deepEqual(got('A2', 'z'), [{ k: 'z', v: 3 }], 'back: sent it at once');
    assert.equal(got('A2', 'r').length, 1, 'and the roster');
  } finally {
    room.close();
  }
});

test('a list for each side reaches only that side, each its own', async () => {
  const { room, got, steps } = await quietRoom();
  try {
    room.join('A', player('Able', 'US'));
    room.join('B', player('Baker', 'GE'));
    let secret = 'first';
    room.lists.add('y', { make: (g, team) => ({ team, s: `${secret} for ${team}` }), per: 'team', every: 2 });
    steps(2);
    const teamA = room.players.get('A').pc.soldier.team;
    const teamB = room.players.get('B').pc.soldier.team;
    assert.notEqual(teamA, teamB);
    assert.deepEqual(got('A', 'y'), [{ k: 'y', team: teamA, s: `first for ${teamA}` }]);
    assert.deepEqual(got('B', 'y'), [{ k: 'y', team: teamB, s: `first for ${teamB}` }]);
    secret = 'second';
    steps(2);
    assert.equal(got('A', 'y').length, 2);
    assert.ok(got('A', 'y').every((m) => m.team === teamA) && got('B', 'y').every((m) => m.team === teamB), 'never the other side');
    // A hint: made only when it changes.
    let made = 0;
    let marks = 'x';
    room.lists.add('q', { make: (g, team) => (made++, { n: made }), per: 'team', every: 1, hint: () => marks });
    steps(5);
    assert.equal(made, 2, 'made once for each side');
    marks = 'xx';
    steps(5);
    assert.equal(made, 4);
    assert.equal(got('A', 'q').length, 2);
  } finally {
    room.close();
  }
});

test('the names no list can take, and the browser keeps a list that came before anyone asked for it', () => {
  const lists = new SharedLists({ send() {}, game: () => ({}), audience: () => [] });
  assert.throws(() => lists.add('s', { make: () => ({}) }), /can't be called/);
  lists.add('z', { make: () => ({}) });
  assert.throws(() => lists.add('z', { make: () => ({}) }), /can't be called/);
  const r = new ListReader();
  r.keep({ k: 'z', v: 1 });
  r.keep({ k: 'z', v: 2 });
  r.keep({ k: 's', t: 1 });
  const seen = [];
  r.on('z', (m) => seen.push(m.v));
  assert.deepEqual(seen, [2], 'the latest, at once');
  assert.equal(r.take({ k: 'z', v: 3 }), true);
  assert.deepEqual(seen, [2, 3]);
  assert.equal(r.take({ k: 's' }), false);
});

test("the browser's side: one lists.on in OnlineBattle, and the made-up list arrives there; the four lists still work", async () => {
  const { room, inbox, steps } = await quietRoom();
  try {
    let n = 5;
    room.lists.add('z', { make: () => ({ n }), every: 3 });
    const id = room.join('A', player('Able', 'US'));
    const srv = room.g;
    const cli = await makeBattle({ perSide: 1, seed: 7 });
    cli.soldiers.length = 0;
    cli.vehicles.length = 0;
    cli.pickups.list.length = 0;
    cli.mode.online = true;
    delete cli._playerDeploy;
    const me = new Soldier(cli, { faction: 'US', cls: 'infantry', loadout: DEFAULT_LOADOUT.US.infantry, team: srv.soldiers.find((s) => s.id === id).team, name: 'Able', isPlayer: true, x: 0, z: 0 });
    cli.soldiers.push(me);
    cli.input = new RemoteInput();
    cli.player = new PlayerController(cli, me, { input: cli.input, view: false });
    const msgs = inbox.get('A').splice(0);
    const online = new OnlineBattle(cli, { ws: { send() {}, readyState: 1 }, welcome: msgs[0], inbox: msgs.slice(1) });
    const seen = [];
    online.lists.on('z', (m) => seen.push(m.n));
    assert.deepEqual(seen, [5], 'the one that came with the welcome, at once');
    assert.equal(online.puppets.size, srv.soldiers.length - 1, 'the roster made everyone else');
    steps(60);
    for (const m of inbox.get('A').splice(0)) online._message(m);
    assert.equal(seen.length, 1, 'not again: it did not change');
    n = 6;
    steps(3);
    for (const m of inbox.get('A').splice(0)) online._message(m);
    assert.deepEqual(seen, [5, 6], 'again once it changed');
    // A puppet's score as the server counts it (the scoreboard list).
    const bot = srv.soldiers.find((s) => s.id !== id);
    bot.score = 77;
    steps(60);
    for (const m of inbox.get('A').splice(0)) online._message(m);
    assert.equal(online.puppets.get(bot.id).score, 77);
  } finally {
    room.close();
  }
});
