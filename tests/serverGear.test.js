// One builder for the parts of a battle that carry the game's rules
// (game/assemble.js), and what a player brings online beyond his loadout: the
// game server arms him with the upgrades fitted to his guns and the combat
// badges he wears (server/gear.js; from his saved soldier with the database,
// from his hello without), everyone sees his guns as fitted (the roster), his
// browser agrees with the server about his own guns, and binocular spotting
// works online (each side told its own marks).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import WebSocket from 'ws';
import * as THREE from 'three';
import { startServer } from '../server/main.mjs';
import { signInChecker } from '../src/server/auth.js';
import { makeBattle, addPlayer } from '../src/server/battle.js';
import { Recorder, replay, TICK, CHECK_EVERY } from '../src/server/record.js';
import { assembleBattle, serverScreen, RULE_PARTS, SCREEN_PARTS } from '../src/game/assemble.js';
import { cleanBadges, cleanUpgrades, keptGear } from '../src/server/gear.js';
import { PROTOCOL_VERSION, encodeInput, roster, pickupList, armsOf, snapshot, spotList, readSpots, gunState, fitsOf, fittedDef, RemoteInput } from '../src/net/protocol.js';
import { OnlineBattle } from '../src/net/online.js';
import { Soldier } from '../src/game/soldier.js';
import { PlayerController } from '../src/game/player.js';
import { Weapon } from '../src/weapons/weapon.js';
import { WEAPONS, DEFAULT_LOADOUT } from '../src/weapons/defs.js';
import { upgradedDef } from '../src/weapons/upgrades.js';
import { MODELS } from '../src/weapons/models/index.js';
import { hiddenAt } from '../src/ai/tactics.js';
import { RNG } from '../src/core/math.js';

// A Garand with a scope and a longer barrel; Hoarder (3 more clips) and Fast Reload (30% quicker).
const PICKS = { sight: 'u96', barrel: 'u47' };
const UPGRADES = { m1_garand: PICKS };
const BADGES = [
  { id: 'hoarder', tier: 3, value: 3 },
  { id: 'fastReload', tier: 3, value: 0.7 },
];
const FITTED = upgradedDef('m1_garand', PICKS);
const PLAIN = WEAPONS.m1_garand;
const plainClips = new Weapon(PLAIN).reserveCount;

// A soldier as armed on the server is as Hoarder and Fast Reload have it.
function armedAsBadged(s) {
  const w = s.weapons[0];
  assert.equal(w.def, FITTED, 'his Garand as fitted (scope and barrel)');
  assert.equal(w.reserveCount, plainClips + 3, 'Hoarder: three more clips');
  assert.equal(w.reloadMul, 0.7, 'Fast Reload: 30% quicker');
}
function armedPlain(s) {
  const w = s.weapons[0];
  assert.equal(w.def, PLAIN, 'his Garand as issued');
  assert.equal(w.reserveCount, plainClips, 'no extra clips');
  assert.equal(w.reloadMul ?? 1, 1, 'reloads as usual');
  assert.deepEqual(s.badges, []);
}

// --- The one builder ------------------------------------------------------------------------

// The names a function's body assigns on its game object (this.x = ..., g.x = ...).
function assigned(file, from, to, who) {
  const src = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const a = src.indexOf(from);
  assert.ok(a >= 0, `${from} in ${file}`);
  const b = src.indexOf(to, a + from.length);
  const body = src.slice(a, b < 0 ? undefined : b);
  return { body, names: new Set([...body.matchAll(new RegExp(`\\b${who}\\.(\\w+)\\s*=[^=]`, 'g'))].map((m) => m[1])) };
}

test('the builder makes every part of the rules in a server battle and in a browser-shaped one alike', async () => {
  const g = await makeBattle({ perSide: 2, seed: 4 });
  for (const k of RULE_PARTS) assert.ok(g[k], `the server's battle has its ${k}`);
  // A browser-shaped game: the same builder, with a screen step of its own.
  const b = Object.create(Object.getPrototypeOf(g));
  Object.assign(b, { headless: true, world: g.world, soldiers: [], vehicles: [], time: 0, rng: new RNG(1) });
  const screen = [];
  await assembleBattle(b, {
    screen: (x) => {
      for (const k of SCREEN_PARTS) x[k] = { screen: true };
      screen.push(...SCREEN_PARTS);
    },
    routes: { radius: g.mapDef.playRadius + 60, doors: g.world.village.doors },
    mode: () => ({ start() {} }),
  });
  assert.deepEqual(screen, SCREEN_PARTS, 'the screen step ran once');
  for (const k of RULE_PARTS) assert.ok(b[k], `the browser-shaped battle has its ${k}`);
  for (const k of RULE_PARTS) assert.equal(b[k].constructor, k === 'mode' ? Object : g[k].constructor, `the same kind of ${k}`);
  for (const k of ['onImpact', 'onFire', 'onExpire', 'onSegment']) {
    assert.equal(typeof g.projectiles[k], 'function', `the server's rounds: ${k}`);
    assert.equal(typeof b.projectiles[k], 'function', `the browser's rounds: ${k}`);
  }
});

test('a part of the rules made in the browser or on the server alone fails this test: it belongs in the builder', () => {
  // What the builder makes, and the server's stand-ins for the screen.
  const built = assigned('src/game/assemble.js', 'export async function assembleBattle', '\n}\n', 'g').names;
  const screen = assigned('src/game/assemble.js', 'export function serverScreen', '\n}\n', 'g').names;
  assert.deepEqual([...built].sort(), [...RULE_PARTS].sort(), 'the builder makes exactly RULE_PARTS');
  for (const k of screen) assert.ok(SCREEN_PARTS.includes(k), `the server's stand-in ${k} is a screen's part`);
  // Made by both sides in their own way (the world, the player); state, not parts.
  const both = ['world', 'mapDef', 'player'];
  // The browser's alone: the screen's parts, and what the screen player alone has.
  const browserOnly = { ribbonTally: "the screen player's ribbon tally (on the server each player's is s.tally)", deploy: 'the deploy screen', cameraMode: 'the camera', loop: 'the frame loop' };
  const browser = assigned('src/game/game.js', '  async load(progress) {', '\n  start() {', 'this').names;
  for (const k of browser)
    assert.ok(both.includes(k) || SCREEN_PARTS.includes(k) || k in browserOnly, `Game.load makes "${k}" itself: a part of the rules is made in game/assemble.js (or, if only a screen needs it, listed in SCREEN_PARTS)`);
  // The server's alone: its battle's settings and the players' controls.
  const serverOnly = ['headless', 'time', 'soldiers', 'vehicles', 'opts', 'app', 'stats', 'seed', 'botDifficulty', 'rng', 'tmpHit', 'onDeath', '_playerDeploy', 'applyInput'];
  const mb = assigned('src/server/battle.js', 'export async function makeBattle', '\n}\n', 'g');
  const made = mb.body.slice(mb.body.indexOf('Object.assign(g, {'), mb.body.indexOf('});', mb.body.indexOf('Object.assign(g, {')));
  const keys = new Set([...mb.names, ...[...made.matchAll(/^ {4}(\w+)[,:]/gm)].map((m) => m[1])]);
  for (const k of keys) assert.ok(both.includes(k) || serverOnly.includes(k), `makeBattle makes "${k}" itself: a part of the rules is made in game/assemble.js`);
  // And neither makes one of the rules' parts by hand.
  for (const file of ['src/game/game.js', 'src/server/battle.js']) {
    const src = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /new (Pickups|Spotting|ProjectileSystem|NavGrid)\(/, `${file} makes a part of the rules by hand`);
  }
});

// --- Checking what a player brings ------------------------------------------------------------

test("upgrades and badges from a browser: only real ones, on the guns he carries, at a badge's real values", () => {
  const kit = DEFAULT_LOADOUT.US.infantry;
  assert.deepEqual(cleanUpgrades(UPGRADES, kit), UPGRADES);
  // Unknown ids, an upgrade in the wrong slot, another gun's upgrade, a gun he does not carry.
  assert.deepEqual(cleanUpgrades({ m1_garand: { sight: 'u9999', barrel: 'u96', internal: 'u50', trigger: 7 }, kar98k: { sight: 'u122' }, nosuch: { sight: 'u96' } }, kit), {});
  assert.deepEqual(cleanUpgrades({ m1_garand: { sight: 'u96', barrel: 'u49' } }, kit), { m1_garand: { sight: 'u96' } });
  for (const bad of [null, 5, 'x', [], { m1_garand: null }, { m1_garand: ['u96'] }, { __proto__: { m1_garand: PICKS } }]) assert.deepEqual(cleanUpgrades(bad, kit), {});
  assert.deepEqual(cleanBadges(BADGES), BADGES);
  assert.deepEqual(cleanBadges([{ id: 'hoarder', value: 3 }]), [{ id: 'hoarder', tier: 3, value: 3 }], "the tier is the value's");
  assert.deepEqual(cleanBadges([{ id: 'nosuch', value: 1 }, { id: 'hoarder', value: 99 }, { id: 'hoarder', value: '3' }, { id: 'toString', value: 1 }, null, 'hoarder']), []);
  assert.deepEqual(
    cleanBadges([
      { id: 'scavenger', value: 1 },
      { id: 'scavenger', value: 0.5 },
      { id: 'gunner', value: 0.8 },
      { id: 'quickdraw', value: 0.5 },
    ]),
    [
      { id: 'scavenger', tier: 3, value: 1 },
      { id: 'gunner', tier: 3, value: 0.8 },
    ],
    'two at most, each once',
  );
  assert.deepEqual(cleanBadges([{ id: 'mechanic', value: 0.56 }]), [{ id: 'mechanic', tier: 3, value: 0.56 }]);
  for (const bad of [null, {}, 'x', 5]) assert.deepEqual(cleanBadges(bad), []);
});

// A saved soldier who has bought, opened and fitted a scope and a barrel for
// his Garand, and wears Hoarder and Fast Reload at their highest tiers.
const veteran = (id = 's1') => ({
  id,
  name: 'Hale',
  faction: 'US',
  cls: 'infantry',
  xp: 50000,
  loadout: [...DEFAULT_LOADOUT.US.infantry],
  ribbons: { 'spec:m1_garand': 1e6, defense: 1e6, smgAssault: 1e6 },
  armory: { m1_garand: { bought: ['u96', 'u47', 'u49'], picks: { ...PICKS } } },
  badges: ['hoarder', 'fastReload'],
});

test('from a saved soldier: only upgrades he bought, has open and fitted, and the badges he earned', () => {
  const kit = DEFAULT_LOADOUT.US.infantry;
  assert.deepEqual(keptGear(veteran(), kit), { upgrades: UPGRADES, badges: BADGES });
  // Fitted but not bought; bought but not open to him; badges he has not earned.
  const raw = { ...veteran(), ribbons: {}, armory: { m1_garand: { bought: ['u96'], picks: { sight: 'u96', barrel: 'u47' } } } };
  assert.deepEqual(keptGear(raw, kit), { upgrades: {}, badges: [] });
  // On a gun he does not bring; a saved record that makes no sense.
  assert.deepEqual(keptGear(veteran(), ['m1_garand', null, null, null, null, null, null]).upgrades, UPGRADES);
  assert.deepEqual(keptGear(veteran(), ['m1_carbine', null, null, null, null, null, null]).upgrades, {});
  for (const armory of [null, 5, { m1_garand: null }, { m1_garand: { picks: PICKS } }, { m1_garand: { bought: 'u96', picks: PICKS } }]) assert.deepEqual(keptGear({ ...veteran(), armory }, kit).upgrades, {});
});

test('a recorded battle with an upgraded, badged player joining plays back the same', async () => {
  const opts = { perSide: 3, seed: 8 };
  const g = await makeBattle(opts);
  const rec = new Recorder(opts);
  const who = { faction: 'US', cls: 'infantry', team: 1, name: 'Able', loadout: [...DEFAULT_LOADOUT.US.infantry], badges: BADGES, upgrades: UPGRADES };
  const pc = addPlayer(g, who);
  rec.join(0, who, pc.soldier.id);
  armedAsBadged(pc.soldier);
  for (let tick = 1; tick <= 10 * 60; tick++) {
    if (tick % 30 === 0) {
      const m = encodeInput({ seq: tick, held: ['forward', 'fire'], look: [tick / 300, 0] });
      rec.input(tick, pc.soldier.id, m);
      g.applyInput(pc.soldier.id, m);
    }
    g.update(TICK);
    if (tick % CHECK_EVERY === 0) rec.check(tick, g);
  }
  const r = await replay(JSON.parse(JSON.stringify(rec)));
  assert.equal(r.ok, true, JSON.stringify(r.mismatch));
  assert.equal(r.checked, 10);
});

// --- Against a real game server ---------------------------------------------------------------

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
  const next = (test, ms = 30000) =>
    new Promise((ok, fail) => {
      const i = inbox.findIndex(test);
      if (i >= 0) return ok(inbox.splice(i, 1)[0]);
      waiters.push({ test, ok: (m) => (inbox.splice(inbox.indexOf(m), 1), ok(m)) });
      setTimeout(() => fail(new Error('no such message')), ms).unref?.();
    });
  const send = (m) => ws.send(JSON.stringify(m));
  return new Promise((ok) => ws.on('open', () => ok({ ws, next, send, inbox })));
}
const hello = (name, soldier) => ({ k: 'h', v: PROTOCOL_VERSION, dev: name, soldier: { faction: 'US', cls: 'infantry', ...soldier } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (fn()) return true;
  return false;
};
const servers = [];
const sockets = [];
after(async () => {
  for (const c of sockets) c.ws.terminate();
  for (const s of servers) await s.close();
});
async function serve(opts = {}) {
  const srv = await startServer({ threads: false, port: 0, battleSize: 4, check: signInChecker({ jwksUrl: null, allowDevNames: true }), log: () => {}, ...opts });
  servers.push(srv);
  return srv;
}
async function join(srv, name, soldier) {
  const c = await connect(srv.port);
  sockets.push(c);
  c.send(hello(name, soldier));
  c.w = await c.next((m) => m.k === 'w' || m.k === 'x');
  assert.equal(c.w.k, 'w', c.w.why);
  return c;
}

function memoryStore(soldiers) {
  const rows = new Map();
  return {
    rows,
    keep(user, list) {
      rows.set(user, { name: user, roster: { soldiers: list, selectedId: list[0].id, credits: 0 }, war: null, rev: 1 });
    },
    async get(id) {
      return rows.get(id) ?? null;
    },
    async list() {
      return [];
    },
    async put(id, name, { roster, war }, rev) {
      const r = rows.get(id);
      if (r && r.rev !== rev) return { conflict: r };
      rows.set(id, { name, roster: roster ?? r?.roster ?? null, war: war ?? r?.war ?? null, rev: (r?.rev ?? 0) + 1 });
      return { rev: (r?.rev ?? 0) + 1 };
    },
    async close() {},
  };
}

test('with the database: the server arms him from his saved soldier, whatever his browser says', async () => {
  const store = memoryStore();
  store.keep('dev:Hale', [veteran('s1')]);
  // One who fitted an upgrade he never bought, and chose badges he has not earned.
  store.keep('dev:Raw', [{ ...veteran('s1'), name: 'Raw', ribbons: {}, armory: { m1_garand: { bought: [], picks: { ...PICKS } } } }]);
  const srv = await serve({ store });
  // His browser says other upgrades and badges: not taken.
  const a = await join(srv, 'Hale', { id: 's1', upgrades: { m1_garand: { sight: 'u97', internal: 'u43' } }, badges: [{ id: 'gunner', value: 0.8 }] });
  const g = srv.room().g;
  const sa = g.soldiers.find((s) => s.id === a.w.you);
  armedAsBadged(sa);
  assert.deepEqual(sa.badges, BADGES);
  assert.deepEqual(sa.upgrades, UPGRADES);
  // Not his: his browser's word changes nothing.
  const b = await join(srv, 'Raw', { id: 's1', upgrades: UPGRADES, badges: BADGES });
  const sb = g.soldiers.find((s) => s.id === b.w.you);
  armedPlain(sb);
  assert.deepEqual(sb.upgrades, {});
});

test('without a database: upgrades and badges from his hello, when real; nonsense is ignored', async () => {
  const srv = await serve();
  const a = await join(srv, 'Able', { id: 's1', upgrades: UPGRADES, badges: BADGES });
  const g = srv.room().g;
  const sa = g.soldiers.find((s) => s.id === a.w.you);
  armedAsBadged(sa);
  assert.deepEqual(sa.badges, BADGES);
  // Unknown ids, values that are no real level, upgrades for a gun he does not carry or in the wrong slot.
  const b = await join(srv, 'Baker', {
    id: 's1',
    upgrades: { m1_garand: { sight: 'u9999', barrel: 'u96' }, kar98k: { sight: 'u122' } },
    badges: [
      { id: 'hoarder', value: 50 },
      { id: 'nosuch', value: 1 },
      { id: 'fastReload', value: 0.1 },
    ],
  });
  const sb = g.soldiers.find((s) => s.id === b.w.you);
  armedPlain(sb);
  // Everyone is told what he carries, as fitted.
  const r = await b.next((m) => m.k === 'r' && m.s.some((x) => x[0] === sb.id));
  const row = r.s.find((x) => x[0] === sa.id);
  assert.deepEqual(row[8][0], ['u47', 'u96'], 'his Garand with its barrel and scope');
  assert.ok(row[8].slice(1).every((x) => x === 0));
  assert.equal(r.s.find((x) => x[0] === sb.id).length, 8, 'nothing more for one without upgrades');
  // Other badges act on the server too: Heavy Set, Marathon Man.
  const c = await join(srv, 'Charlie', {
    id: 's1',
    badges: [
      { id: 'heavySet', value: 0.85 },
      { id: 'marathonMan', value: 3 },
    ],
  });
  const sc = g.soldiers.find((s) => s.id === c.w.you);
  assert.equal(sc.body.staminaRegenMul, 3, 'Marathon Man');
  const h = sc.health;
  sc.damage(20, { kind: 'explosion' });
  assert.ok(Math.abs(h - sc.health - 17) < 1e-9, 'Heavy Set: less harm from a blast');
});

// --- The browser's side -------------------------------------------------------------------------

// The server's battle and a browser's, a connection apart (as onlinePickups.test.js), with
// the messages the game server sends: roster, pickups, arms, spotted, snapshots.
async function connected({ upgrades = UPGRADES, badges = BADGES, lag = 2 } = {}) {
  const srv = await makeBattle({ perSide: 3, seed: 3 });
  const pc = addPlayer(srv, { name: 'Able', faction: 'US', cls: 'infantry', upgrades, badges });
  pc.soldier.damage = () => {};
  const cli = await makeBattle({ perSide: 1, seed: 3 });
  cli.soldiers.length = 0;
  cli.vehicles.length = 0;
  cli.pickups.list.length = 0;
  cli.mode.online = true;
  delete cli._playerDeploy;
  // His own soldier, armed as Game.load arms him (opts.upgrades, opts.badges).
  const me = new Soldier(cli, { faction: 'US', cls: 'infantry', loadout: DEFAULT_LOADOUT.US.infantry, team: pc.soldier.team, name: 'Able', isPlayer: true, x: 0, z: 0, upgrades, badges });
  cli.soldiers.push(me);
  cli.input = new RemoteInput();
  Object.assign(cli.input, { key: () => 'E', lock() {}, unlock() {} });
  cli.player = new PlayerController(cli, me, { input: cli.input, view: false });
  cli.deploy = { t: 0, index: 0 };
  const confirms = [];
  cli.hud = { ...cli.hud, killConfirm: (name, o) => confirms.push({ name, ...o }) };
  const outbox = [];
  cli.online = new OnlineBattle(cli, { ws: { send: (t) => outbox.push(t), readyState: 1 }, welcome: { you: pc.soldier.id }, inbox: [roster(srv), pickupList(srv), spotList(srv, pc.soldier.team)] });
  const toServer = [];
  const toBrowser = [];
  const sent = new Map();
  let tick = 0;
  const later = (m) => toBrowser.push({ at: tick + lag, m: JSON.parse(JSON.stringify(m)) });
  const step = () => {
    tick++;
    cli.update(1 / 120);
    cli.update(1 / 120);
    cli.player.frameInput(1 / 60);
    cli.online.sendInput(1 / 60);
    cli.input.endFrame();
    for (const t of outbox.splice(0)) toServer.push({ at: tick + lag, m: JSON.parse(t) });
    while (toServer.length && toServer[0].at <= tick) srv.applyInput(pc.soldier.id, toServer.shift().m);
    srv.update(1 / 60);
    if (srv.pickups.changed) {
      srv.pickups.changed = false;
      later(pickupList(srv));
    }
    if (srv.rosterChanged) {
      srv.rosterChanged = false;
      later(roster(srv));
    }
    if (srv.spotting.changed.has(pc.soldier.team)) later(spotList(srv, pc.soldier.team));
    srv.spotting.changed.clear();
    if (tick % 2 === 0) {
      const snap = snapshot(srv, tick, { sent, full: (tick / 2) % 60 === 0 });
      snap.a = pc.input.seq;
      later(snap);
    }
    while (toBrowser.length && toBrowser[0].at <= tick) cli.online._message(toBrowser.shift().m);
  };
  const run = (seconds) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) step();
  };
  return { srv, cli, pc, me, run, later, confirms };
}

// His own guns here and on the server: the same gun as fitted, magazine, spare
// magazines (or clips), reload, and ammunition.
function agree(me, s, what) {
  for (let i = 0; i < s.weapons.length; i++) {
    const a = me.weapons[i],
      b = s.weapons[i];
    if (!a || !b) {
      assert.equal(!!a, !!b, `${what}: slot ${i}`);
      continue;
    }
    assert.equal(a.def, b.def, `${what}: slot ${i} as fitted`);
    assert.equal(a.def.capacity, b.def.capacity, `${what}: slot ${i} magazine`);
    assert.equal(a.reserveCount, b.reserveCount, `${what}: slot ${i} spare magazines or clips`);
    assert.equal(a.reloadMul ?? 1, b.reloadMul ?? 1, `${what}: slot ${i} reload`);
    assert.deepEqual(gunState(a), gunState(b), `${what}: slot ${i} ammunition`);
  }
}

test('his browser agrees with the server about his upgraded, badged guns: at joining, after coming back in, and when told what he carries', async () => {
  const { srv, cli, pc, me, run } = await connected();
  run(2);
  armedAsBadged(pc.soldier);
  agree(me, pc.soldier, 'joining');
  // Killed on the server, and back in at a point he chose.
  pc.soldier.damage = Soldier.prototype.damage;
  pc.soldier.die({ kind: 'test' });
  run(1);
  assert.equal(me.alive, false);
  pc.deployAt = srv.mode._spawnPoints(pc.soldier.team)[0].id;
  for (let i = 0; i < 40 && !me.alive; i++) run(1);
  assert.ok(me.alive, 'back in');
  pc.soldier.damage = () => {};
  run(0.5);
  armedAsBadged(pc.soldier);
  armedAsBadged(me);
  agree(me, pc.soldier, 'back in');
  // What he carries, all of it (as after a dropped connection): his own guns keep their upgrades.
  const w = pc.soldier.weapons[0];
  w.mag = 3;
  w.clips = 2;
  cli.online._message(JSON.parse(JSON.stringify(armsOf(pc.soldier, { seq: pc.input.seq, all: true }))));
  assert.equal(me.weapons[0].def, FITTED);
  agree(me, pc.soldier, 'told all');
  // A slot that went wrong here comes back as his own: fitted, with Hoarder's clips and Fast Reload.
  me.weapons[0] = new Weapon(PLAIN);
  cli.online._message(JSON.parse(JSON.stringify(armsOf(pc.soldier, { seq: pc.input.seq, all: true }))));
  armedAsBadged(me);
  agree(me, pc.soldier, 'put right');
});

test('a gun picked up keeps its own upgrades and ammunition, here and on the server; he reloads it as quickly as his own', async () => {
  const { srv, cli, pc, me, run } = await connected();
  run(1);
  // Another man's fitted Garand on the ground (a scope, no barrel), part used.
  const other = new Weapon(upgradedDef('m1_garand', { sight: 'u96' }));
  other.mag = 4;
  const d = srv.pickups.put(other, pc.soldier.body.x + 0.3, pc.soldier.body.z);
  run(0.5);
  const here = cli.pickups.list.find((x) => x.id === d.id);
  assert.equal(here.w.def, other.def, 'lying here as fitted');
  assert.deepEqual(gunState(here.w), gunState(other));
  // Picked up on the server: his browser is told, and agrees.
  srv.pickups.take(pc.soldier, d);
  assert.equal(pc.soldier.weapons[0].reloadMul, 0.7, 'Fast Reload is his');
  cli.online._message(JSON.parse(JSON.stringify(armsOf(pc.soldier, { seq: pc.input.seq, taken: d, slot: 0 }))));
  assert.equal(me.weapons[0].def, other.def);
  assert.equal(me.weapons[0].fromPickup, d.id);
  agree(me, pc.soldier, 'picked up');
  // And his own, left on the ground, lies there as fitted.
  run(0.5);
  const mine = cli.pickups.list.find((x) => x.w.def === FITTED);
  assert.ok(mine, 'his own fitted gun lies here');
});

test("another player's browser is told what he carries, as fitted, and arms his puppet to match", async () => {
  const { srv, cli, run } = await connected({ upgrades: null, badges: [] });
  const pc2 = addPlayer(srv, { name: 'Baker', faction: 'US', cls: 'infantry', upgrades: UPGRADES, badges: BADGES });
  run(1);
  const row = roster(srv).s.find((x) => x[0] === pc2.soldier.id);
  assert.deepEqual(row[8][0], fitsOf(FITTED));
  const puppet = cli.online.puppets.get(pc2.soldier.id);
  assert.ok(puppet, 'his puppet');
  assert.equal(puppet.weapons[0].def, FITTED, 'his Garand as fitted');
  assert.ok(MODELS[puppet.weapons[0].def.model], 'drawn with its scope (soldierView.js setSoldierWeapon)');
  // His own back once he picks up another and drops it: the puppet follows.
  pc2.soldier.weapons[0] = new Weapon(WEAPONS.m1_carbine);
  srv.rosterChanged = true;
  run(0.5);
  assert.equal(puppet.weapons[0].def, WEAPONS.m1_carbine);
  pc2.soldier.weapons[0] = new Weapon(FITTED);
  srv.rosterChanged = true;
  run(0.5);
  assert.equal(puppet.weapons[0].def, FITTED);
  // The fitted upgrades as a message has them, and back; nonsense reads as the gun as issued.
  assert.equal(fittedDef('m1_garand', JSON.parse(JSON.stringify(fitsOf(FITTED)))), FITTED);
  assert.equal(fittedDef('m1_garand', ['u9999', 5, null]), PLAIN);
  assert.equal(fittedDef('m1_garand', 'u96'), PLAIN);
  assert.equal(fittedDef('nosuch', ['u96']), null);
  assert.equal(fitsOf(PLAIN), 0);
});

test("the browser mirrors its side's marks: drawn as offline, his own named under his sights; nothing marked here by itself", async () => {
  const { srv, cli, pc, me, run, confirms } = await connected();
  run(1);
  const foes = () => srv.soldiers.filter((s) => s.team !== pc.soldier.team && s.alive && !s.vehicle);
  for (let i = 0; i < 40 && foes().length < 2; i++) run(1);
  for (const f of foes()) f.damage = () => {};
  const [foe, foe2] = foes();
  const friend = srv.soldiers.find((s) => s.team === pc.soldier.team && s !== pc.soldier && s.alive);
  // He tries to spot here: nothing is marked here (the server does it).
  me.weapons[6] = new Weapon(WEAPONS.binoc_us);
  me.current = 6;
  me.aiming = true;
  const e = cli.online.puppets.get(foe.id);
  assert.equal(cli.spotting.trySpot(me, { eye: me.body, dir: { x: 0, y: 0, z: -1 }, raised: 1 }), null);
  assert.equal(cli.spotting.marks.size, 0);
  // He spots one on the server: here too, and named.
  srv.spotting.mark(foe, pc.soldier.team, pc.soldier);
  run(0.2);
  assert.deepEqual(
    cli.spotting.marked(me.team).map((m) => m.e.id),
    [e.id],
  );
  assert.ok(Math.abs(cli.spotting.marked(me.team)[0].t - 10) < 0.5);
  assert.deepEqual(
    confirms.map((c) => [c.name, c.verb]),
    [[e.name, 'Spotted']],
  );
  // Someone else on his side spots another: marked, not named.
  srv.spotting.mark(foe2, pc.soldier.team, friend);
  run(0.2);
  assert.equal(cli.spotting.marked(me.team).length, 2);
  assert.equal(confirms.length, 1);
  // Gone after their time: the server says so, and they are gone here.
  srv.time += 11;
  run(0.6);
  assert.equal(cli.spotting.marked(me.team).length, 0);
  // Nonsense reads as nothing.
  for (const bad of [null, {}, { l: 5 }, { l: [null, [1.5, 3], ['x', 1], [1]] }]) assert.deepEqual(readSpots(bad), []);
  cli.online._message({
    k: 'm',
    l: [
      [999999, 50, 0],
      [me.id, 50, 0],
    ],
  });
  assert.equal(cli.spotting.marks.size, 0, 'nobody unknown, and never one of his own side');
});

// --- Spotting on a real game server -------------------------------------------------------------

// Two places in the open (a, b), with nothing between a man's eye at a and the enemy at b.
function inTheOpen(g, eyeOf, near) {
  const rng = new RNG(11);
  const coll = g.world.collision;
  const hf = g.world.hf;
  for (let i = 0; i < 4000; i++) {
    const ax = near.x + (rng.next() - 0.5) * 160,
      az = near.z + (rng.next() - 0.5) * 160;
    if (!g.nav.walkable(ax, az)) continue;
    const t = rng.next() * Math.PI * 2,
      r = 25 + rng.next() * 30;
    const bx = ax + Math.cos(t) * r,
      bz = az + Math.sin(t) * r;
    if (!g.nav.walkable(bx, bz)) continue;
    const eye = eyeOf(ax, hf.getHeight(ax, az), az);
    if (!hiddenAt(coll, eye, bx, hf.getHeight(bx, bz), bz, 0)) return { a: { x: ax, z: az }, b: { x: bx, z: bz } };
  }
  throw new Error('no open ground found');
}
const put = (g, s, p) => {
  const b = s.body;
  b.x = p.x;
  b.z = p.z;
  b.y = g.world.hf.getHeight(p.x, p.z);
  b.vx = b.vy = b.vz = 0;
};

test("online spotting: his binoculars mark an enemy through the server's copy of his controls; his side is told, the other side not; late joiners, rejoiners and the end of a mark", async () => {
  const srv = await serve();
  const kit = ['m1_garand', 'm1911a1', null, null, null, null, 'binoc_us'];
  const a = await join(srv, 'Able', { id: 's1', loadout: kit });
  const b = await join(srv, 'Baker', { id: 's1' });
  const c = await join(srv, 'Charlie', { id: 's1', faction: 'GE' });
  assert.equal(a.w.side, b.w.side);
  assert.notEqual(a.w.side, c.w.side);
  const room = srv.room();
  const g = room.g;
  const sa = g.soldiers.find((s) => s.id === a.w.you);
  const sc = g.soldiers.find((s) => s.id === c.w.you);
  assert.equal(sa.weapons[6]?.def.id, 'binoc_us', 'he brings his binoculars');
  // Nobody hurts them meanwhile.
  for (const s of [sa, sc]) s.damage = () => {};
  // Every player is told his side's marks on joining (none yet).
  for (const x of [a, b, c]) assert.deepEqual((await x.next((m) => m.k === 'm')).l, []);
  // Able in the open with his binoculars up, Charlie (a German) in plain view of him.
  const eye = new THREE.Vector3();
  const spot = inTheOpen(g, (x, y, z) => (put(g, sa, { x, z }), sa.body.eyePosition(eye), eye.clone()), sa.body);
  let seq = 0;
  const look = () => {
    put(g, sa, spot.a);
    put(g, sc, spot.b);
    sa.body.eyePosition(eye);
    const dx = sc.body.x - eye.x,
      dy = sc.body.y + 1.25 - eye.y,
      dz = sc.body.z - eye.z;
    return [Math.atan2(-dx, -dz), Math.asin(dy / Math.hypot(dx, dy, dz))];
  };
  a.send(encodeInput({ seq: ++seq, held: [], pressed: ['slot7'], look: look() }));
  for (let i = 0; i < 50; i++) {
    a.send(encodeInput({ seq: ++seq, held: ['aim'], pressed: [], look: look() }));
    await wait(30);
  }
  assert.equal(sa.current, 6, 'binoculars in hand');
  assert.ok(sa.aiming, 'raised');
  a.send(encodeInput({ seq: ++seq, held: ['aim', 'fire'], pressed: ['fire'], look: look() }));
  // His side is told: Charlie, ten seconds, spotted by Able.
  for (const x of [a, b]) {
    const m = await x.next((m) => m.k === 'm' && m.l.length);
    assert.equal(m.l.length, 1);
    const [id, t, by] = m.l[0];
    assert.deepEqual([id, by], [sc.id, sa.id]);
    assert.ok(t > 90 && t <= 100, `ten seconds left: ${t}`);
  }
  assert.ok(
    g.spotting.marked(a.w.side).some((m) => m.e === sc),
    'marked on the server',
  );
  // The other side is told nothing of it.
  await wait(300);
  assert.ok(!c.inbox.some((m) => m.k === 'm' && m.l.length), 'nothing for the side he is on');
  // A late joiner on Able's side gets the mark in force; one on the other side does not.
  const d = await join(srv, 'Dog', { id: 's1' });
  const dm = await d.next((m) => m.k === 'm');
  assert.deepEqual(
    dm.l.map((r) => r[0]),
    [sc.id],
  );
  // Baker drops and comes back: the mark is still in force for him.
  b.ws.terminate();
  await until(() => room.holding('dev:Baker') != null);
  const b2 = await join(srv, 'Baker', { id: 's1', rejoin: true });
  assert.equal(b2.w.you, b.w.you);
  assert.deepEqual(
    (await b2.next((m) => m.k === 'm')).l.map((r) => r[0]),
    [sc.id],
  );
  // Its time up: his side is told it is gone.
  g.spotting.marks.get(sc).until = g.time + 0.2;
  for (const x of [a, b2, d]) assert.deepEqual((await x.next((m) => m.k === 'm' && !m.l.length)).l, []);
});
