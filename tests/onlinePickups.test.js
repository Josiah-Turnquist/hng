// Weapons on the ground in an online battle (game/pickups.js on the game
// server; net/protocol.js pickupList, armsOf; net/online.js): the dead drop
// their gun on the server, every browser is told what lies where (and when it
// goes), a player picks one up with the use key through the server's copy of
// his controls, and his browser and everyone else's end up agreeing with the
// server about what he carries.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server/main.mjs';
import { signInChecker } from '../src/server/auth.js';
import { makeBattle, addPlayer } from '../src/server/battle.js';
import { PROTOCOL_VERSION, encodeInput, snapshot, roster, watchEvents, pickupList, readPickups, armsOf, readArms, gunState, setGunState, RemoteInput } from '../src/net/protocol.js';
import { OnlineBattle } from '../src/net/online.js';
import { Soldier } from '../src/game/soldier.js';
import { PlayerController } from '../src/game/player.js';
import { Weapon } from '../src/weapons/weapon.js';
import { WEAPONS, DEFAULT_LOADOUT } from '../src/weapons/defs.js';

// --- Against a real game server -----------------------------------------------------------

function connect(port) {
  const ws = new WebSocket(`ws://localhost:${port}/play`);
  const inbox = [];
  const waiters = [];
  ws.on('error', () => {});
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    inbox.push(m);
    for (const x of [...waiters]) if (x.test(m)) waiters.splice(waiters.indexOf(x), 1) && x.ok(m);
  });
  const next = (test, ms = 20000) =>
    new Promise((ok, fail) => {
      const i = inbox.findIndex(test);
      if (i >= 0) return ok(inbox.splice(i, 1)[0]);
      waiters.push({ test, ok: (m) => (inbox.splice(inbox.indexOf(m), 1), ok(m)) });
      setTimeout(() => fail(new Error('no such message')), ms).unref?.();
    });
  let seq = 0;
  const send = (m) => ws.send(JSON.stringify(m));
  const use = () => send(encodeInput({ seq: ++seq, held: [], pressed: ['use'], look: [0, 0] }));
  const closed = new Promise((ok) => ws.on('close', ok));
  return new Promise((ok) => ws.on('open', () => ok({ ws, next, send, use, closed, inbox })));
}

const hello = (name, soldier) => ({ k: 'h', v: PROTOCOL_VERSION, dev: name, soldier: { faction: 'US', cls: 'infantry', ...soldier } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (fn()) return true;
  return false;
};

let srv, room, A, B, wA, wB;
const open = [];
const soldier = (id) => room.g.soldiers.find((s) => s.id === id);
// (Nobody shoots the players in these tests: what is checked is what they carry.)
const unhurt = (s) => (s.takeDamage = () => {});
// Standing by a weapon on the ground (a little to one side of it), stopped.
const stand = (s, d, side = 0.3) => {
  const b = s.body;
  b.x = d.x + side;
  b.z = d.z;
  b.y = d.y;
  b.vx = b.vy = b.vz = 0;
};
// A bot killed where he stands: an enemy if one is up (a German: his gun is
// not the players' Garand).
async function killBot() {
  const g = room.g;
  const up = (s) => !s.remote && s.alive && !s.vehicle && s.weapons[0];
  assert.ok(await until(() => g.soldiers.some(up), 30000), 'a bot to kill');
  const bot = g.soldiers.find((s) => up(s) && s.team !== wA.side) || g.soldiers.find(up);
  const gun = bot.weapons[0];
  bot.die({ kind: 'test' });
  const d = g.pickups.list.find((x) => x.w === gun);
  assert.ok(d, 'his gun lies on the ground on the server');
  return d;
}
const row = (m, id) => m.l.find((r) => r[0] === id);

before(async () => {
  srv = await startServer({ threads: false, port: 0, battleSize: 4, check: signInChecker({ jwksUrl: null, allowDevNames: true }), log: () => {} });
  A = await connect(srv.port);
  open.push(A);
  A.send(hello('Able', { id: 's1' }));
  wA = await A.next((m) => m.k === 'w');
  B = await connect(srv.port);
  open.push(B);
  // (Baker wears the Scavenger badge.)
  B.send(hello('Baker', { id: 's1', badges: [{ id: 'scavenger', tier: 1, value: 0.5 }] }));
  wB = await B.next((m) => m.k === 'w');
  room = srv.room();
  assert.equal(wB.side, wA.side, 'both on one side');
  await A.next((m) => m.k === 's');
  await B.next((m) => m.k === 's');
  unhurt(soldier(wA.you));
  unhurt(soldier(wB.you));
});

after(async () => {
  for (const c of open) c.ws.terminate();
  await srv?.close();
});

test('a player joining is told what lies on the ground (nothing yet)', async () => {
  const p = await A.next((m) => m.k === 'p');
  assert.ok(Array.isArray(p.l));
});

test('on the server a killed bot drops his gun, and the players are told what it is and where it lies', async () => {
  const d = await killBot();
  for (const c of [A, B]) {
    const m = await c.next((x) => x.k === 'p' && row(x, d.id));
    const [, gun, x, y, z, yaw, st] = row(m, d.id);
    assert.equal(gun, d.w.def.id);
    assert.deepEqual([x, y, z], [Math.round(d.x * 100), Math.round(d.y * 100), Math.round(d.z * 100)]);
    assert.equal(yaw, Math.round(d.yaw * 10000));
    assert.deepEqual(st, gunState(d.w), 'with its ammunition');
  }
});

test('a player by it who presses use holds it on the server; his own gun lies there instead, and both browsers are told', async () => {
  const d = await killBot();
  const me = soldier(wA.you);
  const mine = me.weapons[0];
  stand(me, d);
  A.use();
  const a = await A.next((m) => m.k === 'a' && m.t === d.id);
  // On the server: the gun in his hands, his own on the ground where it lay.
  assert.equal(me.weapons[0], d.w);
  assert.equal(me.current, 0, 'in his hands');
  const left = room.g.pickups.list.find((x) => x.w === mine);
  assert.ok(left, 'his own gun lies there');
  assert.ok(Math.hypot(left.x - d.x, left.z - d.z) < 0.01);
  assert.ok(!room.g.pickups.list.some((x) => x.w === d.w), 'not on the ground as well');
  // His browser: what he carries now, slot by slot.
  assert.equal(a.c, 0);
  assert.deepEqual(a.w[0], [d.w.def.id, d.id, gunState(d.w)]);
  assert.equal(a.w[1][0], me.weapons[1].def.id);
  // Both browsers: the list, and his gun seen in his hands.
  for (const c of [A, B]) {
    const p = await c.next((m) => m.k === 'p' && !row(m, d.id) && row(m, left.id));
    assert.equal(row(p, left.id)[1], mine.def.id);
    const r = await c.next((m) => m.k === 'r' && m.s.find((x) => x[0] === wA.you)?.[7][0] === d.w.def.id);
    assert.ok(r);
  }
  // Nobody else was told he picked anything up.
  await wait(200);
  assert.ok(!B.inbox.some((m) => m.k === 'a'));
});

test('two players by the same gun press use at once: one gets it, and nothing is doubled', async () => {
  const d = await killBot();
  const a = soldier(wA.you),
    b = soldier(wB.you);
  const all = () => [...room.g.pickups.list.map((x) => x.w), ...a.weapons, ...b.weapons].filter(Boolean);
  const before = all().length;
  const theirs = [a.weapons[0], b.weapons[0]];
  stand(a, d, 0.3);
  stand(b, d, -0.3);
  A.use();
  B.use();
  assert.ok(await until(() => a.weapons[0] === d.w || b.weapons[0] === d.w));
  await wait(300);
  const guns = all();
  assert.equal(guns.length, before, 'as many guns as before');
  assert.equal(new Set(guns).size, guns.length, 'none in two places');
  assert.equal([a, b].filter((s) => s.weapons[0] === d.w).length, 1, 'one of them has it');
  // The other has his own, or (pressing a moment later) the gun the first left there.
  const [first, other] = a.weapons[0] === d.w ? [a, b] : [b, a];
  assert.ok(other.weapons[0] === theirs[other === a ? 0 : 1] || other.weapons[0] === theirs[first === a ? 0 : 1]);
  // Each browser was told what its player carries, and the lists agree with the server.
  const firstC = first === a ? A : B;
  const m = await firstC.next((x) => x.k === 'a' && x.t === d.id);
  assert.equal(m.w[0][1], d.id);
  const ids = room.g.pickups.list.map((x) => x.id).sort();
  for (const c of [A, B]) {
    assert.ok(
      await until(() =>
        c.inbox.some(
          (x) =>
            x.k === 'p' &&
            x.l
              .map((r) => r[0])
              .sort()
              .join() === ids.join(),
        ),
      ),
      "the latest list is the server's",
    );
  }
});

test('Scavenger: a player wearing it who passes a dropped gun takes rounds from it, on the server, and his browser is told', async () => {
  const b = soldier(wB.you);
  assert.deepEqual(b.badges, [{ id: 'scavenger', tier: 1, value: 0.5 }], 'the badge he wears, as the server plays by it');
  assert.deepEqual(soldier(wA.you).badges, [], 'Able wears none');
  const d = await killBot();
  const w = b.weapons[0];
  const had = w.reserveRounds;
  // (Only what he is told from here on: he passed the guns of the tests before too.)
  for (let i = B.inbox.length - 1; i >= 0; i--) if (B.inbox[i].k === 'n') B.inbox.splice(i, 1);
  stand(b, d, 1.9);
  const m = await B.next((x) => x.k === 'n');
  assert.equal(m.g, w.def.id);
  assert.equal(m.n, Math.ceil(w.def.capacity * 0.5));
  assert.equal(b.weapons[0].reserveRounds, had + m.n);
  assert.ok(d.scavenged, 'once from each gun');
  assert.ok(!A.inbox.some((x) => x.k === 'n'), 'nobody else is told');
});

test('a player who joins late, and one back after a dropped connection, are told what lies there', async () => {
  const d = await killBot();
  await A.next((m) => m.k === 'p' && row(m, d.id));
  const C = await connect(srv.port);
  open.push(C);
  C.send(hello('Charlie', { id: 's1' }));
  await C.next((m) => m.k === 'w');
  const p = await C.next((m) => m.k === 'p');
  assert.ok(row(p, d.id), 'the gun already lying there');
  assert.equal(p.l.length, room.g.pickups.list.length);
  // Able's connection drops, and he comes back.
  A.ws.terminate();
  assert.ok(await until(() => room.held.size === 1));
  const A2 = await connect(srv.port);
  open.push(A2);
  A2.send(hello('Able', { id: 's1', rejoin: true }));
  const back = await A2.next((m) => m.k === 'w');
  assert.equal(back.back, true);
  const p2 = await A2.next((m) => m.k === 'p');
  assert.ok(row(p2, d.id));
  // And what he carries, every slot as the server has it.
  const arms = await A2.next((m) => m.k === 'a');
  assert.equal(arms.all, 1);
  assert.deepEqual(
    arms.w.map((x) => x?.[0] ?? null),
    soldier(wA.you).weapons.map((w) => w?.def.id ?? null),
  );
  A = A2;
  C.ws.terminate();
});

test('a dropped gun goes after its time, and the browsers are told', async () => {
  const g = room.g;
  assert.ok(g.pickups.list.length > 0);
  const ids = g.pickups.list.map((d) => d.id);
  for (const d of g.pickups.list) d.t = g.time - 121;
  assert.ok(await until(() => g.pickups.list.length === 0));
  for (const c of [A, B]) {
    const m = await c.next((x) => x.k === 'p' && !ids.some((id) => row(x, id)));
    assert.equal(m.l.length, 0);
  }
});

// --- The browser's side ---------------------------------------------------------------

// The server's battle and a browser's, a connection apart (lag steps each way),
// with the messages the game server sends about weapons on the ground (as
// server/room.js sends them, after each step).
async function connected({ lag = 3 } = {}) {
  const srv = await makeBattle({ perSide: 3, seed: 3 });
  const ev = watchEvents(srv);
  const pc = addPlayer(srv, { name: 'Able', faction: 'US', cls: 'infantry' });
  pc.soldier.takeDamage = () => {};
  const cli = await makeBattle({ perSide: 1, seed: 3 });
  cli.soldiers.length = 0;
  cli.vehicles.length = 0;
  cli.pickups.list.length = 0;
  cli.mode.online = true;
  delete cli._playerDeploy;
  const me = new Soldier(cli, { faction: 'US', cls: 'infantry', loadout: DEFAULT_LOADOUT.US.infantry, team: pc.soldier.team, name: 'Able', x: 0, z: 0 });
  me.isPlayer = true;
  cli.soldiers.push(me);
  cli.input = new RemoteInput();
  Object.assign(cli.input, { key: () => 'E', lock() {}, unlock() {} });
  cli.player = new PlayerController(cli, me, { input: cli.input, view: false });
  cli.deploy = { t: 0, index: 0 };
  const outbox = [];
  cli.online = new OnlineBattle(cli, { ws: { send: (t) => outbox.push(t), readyState: 1 }, welcome: { you: pc.soldier.id }, inbox: [roster(srv), pickupList(srv)] });
  const took = [];
  srv.pickups.onTake = (s, d, slot) => took.push({ s, d, slot });
  const toServer = [];
  const toBrowser = [];
  const sent = new Map();
  let tick = 0;
  const later = (m) => toBrowser.push({ at: tick + lag, m: JSON.parse(JSON.stringify(m)) });
  const step = (pressed = []) => {
    tick++;
    cli.update(1 / 120);
    cli.update(1 / 120);
    for (const a of pressed) cli.input.pressed.add(a);
    cli.player.frameInput(1 / 60);
    cli.online.sendInput(1 / 60);
    cli.input.endFrame();
    for (const t of outbox.splice(0)) toServer.push({ at: tick + lag, m: JSON.parse(t) });
    while (toServer.length && toServer[0].at <= tick) srv.applyInput(pc.soldier.id, toServer.shift().m);
    srv.update(1 / 60);
    for (const x of took.splice(0)) if (x.s === pc.soldier) later(armsOf(x.s, { seq: pc.input.seq, taken: x.d, slot: x.slot }));
    if (srv.pickups.changed) {
      srv.pickups.changed = false;
      later(pickupList(srv));
    }
    if (srv.rosterChanged) {
      srv.rosterChanged = false;
      later(roster(srv));
    }
    if (tick % 2 === 0) {
      const snap = snapshot(srv, tick, { events: ev.take(), sent, full: (tick / 2) % 60 === 0 });
      snap.a = pc.input.seq;
      later(snap);
    }
    while (toBrowser.length && toBrowser[0].at <= tick) cli.online._message(toBrowser.shift().m);
  };
  const run = (seconds) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) step();
  };
  // The weapons on the ground here, as the server's (number, gun, place, ammunition).
  const same = () => {
    const key = (list) =>
      list
        .map((d) => [d.id, d.w.def.id, Math.round(d.x * 100), Math.round(d.z * 100), gunState(d.w).join()].join(' '))
        .sort()
        .join('\n');
    assert.equal(key(cli.pickups.list), key(srv.pickups.list));
  };
  const carries = (s) => s.weapons.map((w) => w?.def.id ?? null);
  // A bot killed on the server; his gun.
  const kill = () => {
    const up = (s) => !s.remote && s.alive && !s.vehicle && s.weapons[0];
    for (let i = 0; i < 60 && !srv.soldiers.some(up); i++) run(1);
    const bot = srv.soldiers.find((s) => up(s) && s.team !== pc.soldier.team) || srv.soldiers.find(up);
    const gun = bot.weapons[0];
    bot.die({ kind: 'test' });
    return srv.pickups.list.find((d) => d.w === gun);
  };
  return { srv, cli, pc, me, step, run, same, carries, kill };
}

test("the browser: its list of weapons on the ground is the server's, and a death told by a snapshot drops no second gun", async () => {
  const { srv, cli, pc, me, run, same, kill } = await connected();
  run(3);
  assert.ok(me.alive);
  kill();
  kill();
  run(0.5);
  assert.ok(srv.pickups.list.length >= 2);
  same();
  // Drawn and offered as offline: game.pickups.nearest finds one beside him.
  const d = srv.pickups.list[0];
  stand(pc.soldier, d);
  run(1);
  assert.ok(Math.hypot(me.body.x - pc.soldier.body.x, me.body.z - pc.soldier.body.z) < 0.5, 'here where the server has him');
  assert.equal(cli.player.nearestPickup()?.id, d.id);
  // He is killed (on the server): his gun drops there, once, and none here of its own.
  const n = srv.pickups.list.length;
  pc.soldier.takeDamage = Soldier.prototype.takeDamage;
  pc.soldier.die({ kind: 'test' });
  assert.equal(srv.pickups.list.length, n + 1);
  run(1);
  assert.equal(me.alive, false);
  same();
  assert.equal(cli.pickups.list.length, n + 1);
  // Back in, his own loadout's weapons.
  // (Back in after a minute, when he has chosen no point: server/battle.js.)
  for (let i = 0; i < 75 && !me.alive; i++) run(1);
  assert.ok(me.alive);
  assert.deepEqual(
    me.weapons.map((w) => w?.def.id ?? null),
    DEFAULT_LOADOUT.US.infantry.map((x) => x ?? null),
  );
});

test('the browser: picked up here at once, and the server agrees; or taken by someone else first, and undone', async () => {
  const { srv, cli, pc, me, step, run, same, carries, kill } = await connected();
  run(3);
  // He picks one up: in his hands here at once, his own gun left lying here.
  const d = kill();
  stand(pc.soldier, d);
  run(1);
  same();
  const mine = me.weapons[0];
  step(['use']);
  assert.equal(me.weapons[0].def.id, d.w.def.id, 'in his hands here at once');
  assert.equal(me.current, 0);
  assert.ok(
    cli.pickups.list.some((x) => x.w === mine),
    'his own left lying here',
  );
  assert.ok(!cli.pickups.list.some((x) => x.id === d.id), 'not on the ground as well');
  run(0.5);
  assert.equal(pc.soldier.weapons[0], d.w, 'the server agrees');
  assert.deepEqual(carries(me), carries(pc.soldier));
  assert.equal(me.weapons[0].fromPickup, d.id);
  same();
  assert.deepEqual(cli.online.guesses, []);

  // Another, which someone else takes on the server before his key gets there.
  const d2 = kill();
  stand(pc.soldier, d2);
  run(1);
  same();
  const holding = me.weapons[0];
  step(['use']);
  assert.equal(me.weapons[0].def.id, d2.w.def.id, 'taken here');
  srv.pickups.list.splice(srv.pickups.list.indexOf(d2), 1);
  srv.pickups.changed = true;
  run(0.5);
  assert.equal(pc.soldier.weapons[0], d.w, 'the server gave him nothing');
  assert.equal(me.weapons[0], holding, 'undone here: the gun he had');
  assert.deepEqual(carries(me), carries(pc.soldier));
  same();

  // One that was out of his reach here but in reach on the server: the server's word.
  const d3 = kill();
  stand(pc.soldier, d3);
  run(1);
  me.body.x += 5;
  srv.applyInput(pc.soldier.id, encodeInput({ seq: pc.input.seq + 1, held: [], pressed: ['use'], look: [0, 0] }));
  run(0.5);
  assert.equal(pc.soldier.weapons[0], d3.w);
  assert.deepEqual(carries(me), carries(pc.soldier));
  assert.equal(me.weapons[0].fromPickup, d3.id);
  assert.deepEqual(gunState(me.weapons[0]), gunState(d3.w), 'with its ammunition');
  same();
  // Seen by everyone carrying it: the roster names it.
  assert.equal(roster(srv).s.find((r) => r[0] === pc.soldier.id)[7][0], d3.w.def.id);
});

test("the browser: a puppet's weapons follow the roster, so others are seen carrying what they picked up", async () => {
  const { srv, cli, run } = await connected();
  run(2);
  const bot = srv.soldiers.find((s) => s.brain && s.alive && s !== srv.player.soldier);
  bot.weapons[1] = new Weapon(WEAPONS.p38);
  srv.rosterChanged = true;
  run(0.5);
  assert.equal(cli.online.puppets.get(bot.id).weapons[1].def.id, 'p38');
});

test('the browser: Scavenger takes rounds only when the server says so', async () => {
  const { srv, cli, me, run, kill } = await connected();
  run(2);
  me.badges = [{ id: 'scavenger', value: 1 }];
  const d = kill();
  run(0.5);
  const w = me.weapons[0];
  const had = w.reserveRounds;
  me.body.x = d.x + 1;
  me.body.z = d.z;
  cli.pickups.update();
  assert.equal(w.reserveRounds, had, 'not by itself here');
  cli.online._message({ k: 'n', g: w.def.id, n: 8 });
  assert.equal(w.reserveRounds, had + 8);
  cli.online._message({ k: 'n', g: 'mp40', n: 8 });
  assert.equal(w.reserveRounds, had + 8, 'not for a gun he does not carry');
  assert.equal(srv.pickups.list.length, cli.pickups.list.length);
});

// --- The messages themselves ----------------------------------------------------------------

test('the messages about weapons on the ground survive being sent, and bad values read as nothing', async () => {
  // A gun's ammunition, there and back: a magazine part used, spares, a bolt to work.
  for (const id of ['mp40', 'kar98k', 'm1_garand', 'm1911a1', 'bar_m1918', 'm1_bazooka', 'mk2_grenade']) {
    if (!WEAPONS[id]) continue;
    const w = new Weapon(WEAPONS[id]);
    w.mag = Math.max(0, w.mag - 2);
    if (w.spareMags?.length) w.spareMags[0] = Math.min(3, w.def.capacity);
    if (w.clips) w.clips--;
    const back = setGunState(new Weapon(WEAPONS[id]), JSON.parse(JSON.stringify(gunState(w))));
    assert.deepEqual(gunState(back), gunState(w), id);
    assert.equal(back.loaded + back.reserveRounds, w.loaded + w.reserveRounds, id);
  }
  // Nonsense in the ammunition: nothing endless, nothing below none, no exception.
  const w = setGunState(new Weapon(WEAPONS.mp40), [1e400, 'x', null, -5, {}, NaN, 99, 1e9, -3, 'y']);
  assert.ok(Number.isFinite(w.mag) && w.mag <= WEAPONS.mp40.capacity && w.mag >= 0);
  assert.ok(w.spareMags.every((n) => n >= 0 && n <= WEAPONS.mp40.capacity));
  assert.ok(setGunState(new Weapon(WEAPONS.mp40), undefined));
  // The list.
  const g = await makeBattle({ perSide: 2, seed: 5 });
  const bot = g.soldiers.find((s) => s.alive && !s.vehicle && s.weapons[0]);
  bot.die({ kind: 'test' });
  const m = JSON.parse(JSON.stringify(pickupList(g)));
  const rows = readPickups(m);
  assert.equal(rows.length, g.pickups.list.length);
  assert.equal(rows[0].gun, g.pickups.list[0].w.def.id);
  assert.ok(Math.abs(rows[0].x - g.pickups.list[0].x) < 0.01);
  for (const bad of [null, undefined, {}, { k: 'p' }, { l: 5 }, { l: [null, 7, 'x', [], [1], [1, 'no_such_gun', 0, 0, 0], [2, 'mp40', 'a', 0, 0], [3.5, 'mp40', 0, 0, 0]] }]) assert.deepEqual(readPickups(bad), []);
  assert.equal(readPickups({ l: [[4, 'mp40', 100, 0, 200]] })[0].x, 1, 'a row without a direction or ammunition still reads');
  // What he carries.
  const a = readArms(JSON.parse(JSON.stringify(armsOf(bot, { seq: 7, taken: { id: 3 }, slot: 0 }))));
  assert.deepEqual([a.seq, a.taken, a.slot, a.all], [7, 3, 0, false]);
  assert.equal(a.weapons[0].gun, bot.weapons[0].def.id);
  for (const bad of [null, {}, { k: 'a' }, { k: 'a', w: 5 }]) assert.equal(readArms(bad), null);
  const odd = readArms({ k: 'a', q: 'x', t: 'y', c: null, w: [null, 5, ['no_such_gun'], ['mp40'], ['mp40', 'x', 'y']] });
  assert.deepEqual([odd.seq, odd.taken, odd.slot], [0, 0, -1]);
  assert.deepEqual(
    odd.weapons.map((x) => (x === undefined ? 'leave' : x && x.gun)),
    [null, 'leave', 'leave', 'mp40', 'mp40'],
  );
  // A browser fed nonsense goes on.
  const cli = await makeBattle({ perSide: 1, seed: 5 });
  const me = cli.player.soldier;
  cli.player = new PlayerController(cli, me, { input: new RemoteInput(), view: false });
  const online = new OnlineBattle(cli, { ws: { send() {}, readyState: 1 }, welcome: { you: me.id }, inbox: [] });
  for (const bad of [{ k: 'p' }, { k: 'p', l: [[1, 'mp40']] }, { k: 'a' }, { k: 'a', w: [['mp40', 1, 'x']] }, { k: 'n' }, { k: 'n', g: 'mp40', n: 'x' }]) online._message(bad);
  assert.ok(Array.isArray(cli.pickups.list));
});
