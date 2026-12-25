// A player is sent only the enemies he could know about (src/server/sending.js):
// near ones, those who fired lately, those his side has marked, those in a
// line of sight, and any not checked lately; never one he can really see. An
// enemy's health is never sent. In his browser a soldier no longer sent is
// put away, and comes back where he is when he is sent again. SEND_ALL=1
// sends everyone everything.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { BattleRoom } from '../src/server/room.js';
import { makeBattle, addPlayer, ATT, DEF } from '../src/server/battle.js';
import { startServer } from '../server/main.mjs';
import { signInChecker } from '../src/server/auth.js';
import { readSnapshot, watchEvents, ENEMY_HEALTH, RemoteInput, PROTOCOL_VERSION } from '../src/net/protocol.js';
import { Sending, NEAR, HEARD_FOR, SEEN_FOR, CHECKS_PER_SECOND } from '../src/server/sending.js';
import { OnlineBattle } from '../src/net/online.js';
import { Soldier } from '../src/game/soldier.js';
import { PlayerController } from '../src/game/player.js';
import { BotBrain } from '../src/ai/bot.js';
import { FLAG_SIGHT, FLAG_SOLID, RayHit } from '../src/physics/collision.js';
import { AMMO } from '../src/weapons/ammo.js';
import { DEFAULT_LOADOUT } from '../src/weapons/defs.js';

// --- A thorough "can he be seen", made only for these tests ----------------------------

const _hit = new RayHit();
// Many points of a body: head, neck, shoulders, chest, belly, hips, knees, feet
// (heights by stance: stand, crouch, prone; and out to the sides).
const POINTS = [
  [
    [0, 1.68],
    [0, 1.5],
    [0.22, 1.42],
    [-0.22, 1.42],
    [0, 1.2],
    [0, 1.0],
    [0.15, 0.9],
    [-0.15, 0.9],
    [0, 0.5],
    [0.12, 0.1],
    [-0.12, 0.1],
  ],
  [
    [0, 1.18],
    [0, 1.05],
    [0.22, 0.98],
    [-0.22, 0.98],
    [0, 0.8],
    [0, 0.6],
    [0.15, 0.5],
    [-0.15, 0.5],
    [0, 0.3],
    [0.15, 0.1],
  ],
  [
    [0, 0.32],
    [0.25, 0.25],
    [-0.25, 0.25],
    [0, 0.18],
    [0, 0.12],
    [0.2, 0.1],
    [-0.2, 0.1],
  ],
];

// Nothing solid between: the ground, walls, trunks (whatever stops the bots'
// sight), but neither leaves nor vehicles (so this sees more than anyone could:
// a stricter test).
function clearLine(coll, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.5) return true;
  const ux = dx / len,
    uy = dy / len,
    uz = dz / len;
  let from = 0,
    ignore = null;
  for (let k = 0; k < 8; k++) {
    const left = len - 0.2 - from;
    if (left <= 0) return true;
    if (!coll.raycast(a.x + ux * from, a.y + uy * from, a.z + uz * from, ux, uy, uz, left, _hit, FLAG_SIGHT, true, ignore)) return true;
    if (!_hit.box?.owner?.occupants) return false;
    from += _hit.t + 0.01;
    ignore = _hit.box;
  }
  return true;
}

// How many points of e's body the eye sees.
function pointsSeen(g, eye, e) {
  const b = e.body;
  const st = Math.max(0, Math.min(2, Math.round(b.stance) || 0));
  // Sideways: across the line from the eye.
  const dx = b.x - eye.x,
    dz = b.z - eye.z;
  const d = Math.hypot(dx, dz) || 1;
  const sx = -dz / d,
    sz = dx / d;
  let n = 0;
  for (const [side, h] of POINTS[st]) if (clearLine(g.world.collision, eye, { x: b.x + sx * side, y: b.y + h, z: b.z + sz * side })) n++;
  return n;
}
const eyeOf = (s) => s.body.eyePosition({ x: 0, y: 0, z: 0 });
// "Plainly in view": at least two points of him seen.
const plainlySeen = (g, viewer, e) => pointsSeen(g, eyeOf(viewer), e) >= 2;

// --- A quiet room, and placing men in it -------------------------------------------------

async function quietRoom(opts = {}) {
  const inbox = new Map();
  const room = new BattleRoom({ perSide: 4, seed: 21, vehicles: false, send: (c, text) => (inbox.get(c) ?? inbox.set(c, []).get(c)).push(JSON.parse(text)), ...opts });
  await room.ready;
  clearTimeout(room._timer);
  const g = room.g;
  // Nobody moves or fires by himself: every bot stands where he is put.
  const still = () => {
    for (const s of g.soldiers)
      if (s.brain) {
        // (The battle's own stand-in player keeps his brain, and is kept off.)
        if (s === g.player.soldier) {
          s.brain.update = () => {};
          continue;
        }
        s.brain = null;
        Object.assign(s.intent, { mx: 0, mz: 0, sprint: false, walk: false, jump: false, leanL: false, leanR: false });
        s.weapon?.setTrigger?.(false);
      }
  };
  const steps = (n) => {
    for (let i = 0; i < n; i++) {
      still();
      room._step();
    }
  };
  const snaps = (c) => (inbox.get(c) || []).filter((m) => m.k === 's');
  // His browser's view: the latest snapshot, filled in from those before.
  const view = (c) => {
    let prev = null;
    for (const m of snaps(c)) prev = readSnapshot(m, prev?.soldiers);
    return prev;
  };
  return { room, g, inbox, steps, snaps, view, still };
}

function placer(g) {
  const coll = g.world.collision;
  const hf = g.world.hf;
  const R = g.mapDef.playRadius - 40;
  const free = (x, z) => {
    if (Math.hypot(x, z) > R) return false;
    if (g.world.waterLevelAt?.(x, z) != null) return false;
    const y = hf.getHeight(x, z);
    return coll.query(x - 0.6, y + 0.15, z - 0.6, x + 0.6, y + 1.9, z + 0.6, [], FLAG_SOLID).length === 0;
  };
  const place = (s, x, z) => {
    const b = s.body;
    b.x = x;
    b.z = z;
    b.y = hf.getHeight(x, z);
    b.vx = b.vy = b.vz = 0;
    b.stance = b.targetStance = 0;
    b.lean = 0;
  };
  return { free, place, coll };
}

// Where to stand a viewer and an enemy `dist` apart with the enemy right
// behind a building (kind 'house') or over the brow of a hill ('ground'):
// none of his body seen. And where, as far off, one would be in the open.
function hiddenSpot(g, dist, kind, used = []) {
  const { free, coll } = placer(g);
  const dirs = 16;
  const tryPair = (vx, vz, ex, ez, viewer, e) => {
    if (!free(vx, vz) || !free(ex, ez)) return null;
    if (used.some(([x, z]) => Math.hypot(x - ex, z - ez) < 30 || Math.hypot(x - vx, z - vz) < 30)) return null;
    const eye = { x: vx, y: g.world.hf.getHeight(vx, vz) + 1.64, z: vz };
    const body = { body: { x: ex, y: g.world.hf.getHeight(ex, ez), z: ez, stance: 0 } };
    if (pointsSeen(g, eye, body) > 0) return null;
    // (Blocked by what we want: the line to his chest stops at a building, or at the ground.)
    const c = { x: ex, y: body.body.y + 1.0, z: ez };
    const dx = c.x - eye.x,
      dy = c.y - eye.y,
      dz = c.z - eye.z;
    const len = Math.hypot(dx, dy, dz);
    coll.raycast(eye.x, eye.y, eye.z, dx / len, dy / len, dz / len, len, _hit, FLAG_SIGHT, true);
    if (kind === 'ground' ? !_hit.ground : _hit.ground || !_hit.box || _hit.box.material === 'foliage' || len - _hit.t > 15) return null;
    return { viewer: [vx, vz], enemy: [ex, ez] };
  };
  if (kind === 'house') {
    // (The village's walls: tall, long boxes of masonry or timber.)
    for (const box of g.world.village.colliders) {
      if (!(box.flags & FLAG_SIGHT) || box.hy < 1.4 || Math.max(box.hx, box.hz) < 3 || !['plaster', 'stone', 'brick', 'wood'].includes(box.material)) continue;
      const r = Math.min(box.hx, box.hz) + 1.2;
      for (let i = 0; i < dirs; i++) {
        const a = (i / dirs) * Math.PI * 2;
        const ex = box.cx + Math.cos(a) * r,
          ez = box.cz + Math.sin(a) * r;
        const got = tryPair(ex - Math.cos(a) * (dist + r), ez - Math.sin(a) * (dist + r), ex, ez);
        if (got) return got;
      }
    }
  } else {
    for (let x = -600; x <= 600; x += 37)
      for (let z = -600; z <= 600; z += 41)
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const got = tryPair(x, z, x + Math.cos(a) * dist, z + Math.sin(a) * dist);
          if (got) return got;
        }
  }
  return null;
}

function openSpot(g, [vx, vz], dist) {
  const { free } = placer(g);
  const eye = { x: vx, y: g.world.hf.getHeight(vx, vz) + 1.64, z: vz };
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const ex = vx + Math.cos(a) * dist,
      ez = vz + Math.sin(a) * dist;
    if (!free(ex, ez)) continue;
    const body = { body: { x: ex, y: g.world.hf.getHeight(ex, ez), z: ez, stance: 0 } };
    if (pointsSeen(g, eye, body) === POINTS[0].length) return [ex, ez];
  }
  return null;
}

const rowOf = (m, id) => m.s.find((r) => r[0] === id);
const joinA = (room) => room.join('A', { userId: 'Able', name: 'Able', faction: 'US', cls: 'infantry' });

// Two enemies of A's (the Germans' bots), away from everyone else.
function setUp(room, g) {
  const id = joinA(room);
  const me = g.soldiers.find((s) => s.id === id);
  const enemies = g.soldiers.filter((s) => s.team !== me.team && s.alive !== undefined);
  return { me, enemies };
}

// Everyone not in the scene, far off in a corner where they bother nobody.
function clearScene(g, keep) {
  const { free, place } = placer(g);
  let k = 0;
  for (const s of g.soldiers) {
    if (keep.includes(s)) continue;
    for (; k < 400; k++) {
      const x = -700 + (k % 20) * 3,
        z = 700 - Math.floor(k / 20) * 3;
      if (free(x, z)) {
        place(s, x, z);
        k++;
        break;
      }
    }
  }
}

// Bring the soldier to life where he stands (a bot waiting to come back in).
function alive(g, s) {
  if (s.alive) return;
  s.alive = true;
  s.health = s.maxHealth || 100;
  s.deathTime = 0;
}

test('behind a house 200 m off: not sent; in the open at 200 m: sent; behind a house 100 m off: sent (near)', async () => {
  const { room, g, steps, snaps, view } = await quietRoom();
  try {
    const { me, enemies } = setUp(room, g);
    const [e1, e2, e3] = enemies;
    for (const e of [e1, e2, e3]) alive(g, e);
    const { place } = placer(g);
    const far = hiddenSpot(g, 200, 'house');
    assert.ok(far, 'a house to hide behind');
    const open = openSpot(g, far.viewer, 200);
    assert.ok(open, 'open ground 200 m off');
    place(me, ...far.viewer);
    place(e1, ...far.enemy);
    place(e2, ...open);
    // One 100 m off, behind a house too.
    const near = hiddenSpot(g, 100, 'house', [far.enemy]);
    assert.ok(near);
    const dx = far.viewer[0] - near.viewer[0],
      dz = far.viewer[1] - near.viewer[1];
    place(e3, near.enemy[0] + dx, near.enemy[1] + dz);
    clearScene(g, [me, e1, e2, e3]);
    steps(Math.ceil((SEEN_FOR + 0.5) * 60));
    const n = snaps('A').length;
    steps(60);
    const v = view('A');
    assert.ok(Math.hypot(e3.body.x - me.body.x, e3.body.z - me.body.z) < NEAR);
    assert.ok(!v.soldiers.some((x) => x.id === e1.id), 'the one behind the house is not sent');
    assert.ok(
      snaps('A')
        .slice(n)
        .every((m) => !rowOf(m, e1.id)),
      'not once in a second',
    );
    assert.ok(
      v.soldiers.some((x) => x.id === e2.id),
      'the one in the open is',
    );
    assert.ok(
      v.soldiers.some((x) => x.id === e3.id),
      'the near one is',
    );
    assert.ok(!plainlySeen(g, me, e1) && plainlySeen(g, me, e2), 'as a thorough look agrees');
  } finally {
    room.close();
  }
});

test('one who fires from behind a hill is sent for the seconds after; a marked one is sent; a teammate always', async () => {
  const { room, g, steps, snaps, view } = await quietRoom();
  try {
    const { me, enemies } = setUp(room, g);
    const [e1, e2] = enemies;
    alive(g, e1);
    alive(g, e2);
    const { place } = placer(g);
    const hill = hiddenSpot(g, 250, 'ground');
    assert.ok(hill, 'a hill to hide behind');
    place(me, ...hill.viewer);
    place(e1, ...hill.enemy);
    // e2 behind the same hill, a little along it; a teammate there too.
    place(e2, hill.enemy[0] + 3, hill.enemy[1] + 3);
    const mate = g.soldiers.find((s) => s.team === me.team && s !== me);
    alive(g, mate);
    place(mate, hill.enemy[0] - 3, hill.enemy[1] - 3);
    clearScene(g, [me, e1, e2, mate]);
    steps(Math.ceil((SEEN_FOR + 0.5) * 60));
    let v = view('A');
    const hidden = (s) => !v.soldiers.some((x) => x.id === s.id);
    assert.ok(hidden(e1), 'over the hill: not sent');
    assert.ok(
      v.soldiers.some((x) => x.id === mate.id),
      'a teammate behind the hill: sent',
    );

    // He fires (up into the air): sent at once, and for HEARD_FOR seconds.
    const b = e1.body;
    g.projectiles.fire({ x: b.x, y: b.y + 1.5, z: b.z, vx: 0, vy: 300, vz: 0, ammo: AMMO[e1.weapon.def.ammo], owner: e1, weapon: e1.weapon.def });
    steps(2);
    v = view('A');
    assert.ok(
      v.soldiers.some((x) => x.id === e1.id),
      'sent once he fired',
    );
    steps(Math.round((HEARD_FOR - 0.5) * 60));
    assert.ok(
      view('A').soldiers.some((x) => x.id === e1.id),
      'still sent a while after',
    );
    steps(60);
    v = view('A');
    assert.ok(!v.soldiers.some((x) => x.id === e1.id), 'and then no more');
    assert.ok(
      snaps('A').some((m) => m.h?.includes(e1.id)),
      'told once he is no longer sent',
    );

    // Marked through binoculars by his side: sent.
    assert.ok(hidden(e2));
    g.spotting.mark(e2, me.team, mate);
    steps(2);
    assert.ok(
      view('A').soldiers.some((x) => x.id === e2.id),
      'marked: sent',
    );
    assert.ok(
      view('A').soldiers.some((x) => x.id === mate.id),
      'the teammate still',
    );
  } finally {
    room.close();
  }
});

test('one who walks out from behind a house is sent no later than the next check', async () => {
  const { room, g, steps, snaps, view } = await quietRoom();
  try {
    const { me, enemies } = setUp(room, g);
    const e = enemies[0];
    alive(g, e);
    const { place } = placer(g);
    const far = hiddenSpot(g, 200, 'house');
    place(me, ...far.viewer);
    place(e, ...far.enemy);
    clearScene(g, [me, e]);
    steps(Math.ceil((SEEN_FOR + 0.5) * 60));
    assert.ok(!view('A').soldiers.some((x) => x.id === e.id));
    // Out in the open, all at once (worse than walking: no warning from his speed).
    const open = openSpot(g, far.viewer, 200);
    place(e, ...open);
    const n = snaps('A').length;
    let waited = 0;
    while (
      !snaps('A')
        .slice(n)
        .some((m) => rowOf(m, e.id)) &&
      waited < 120
    ) {
      steps(1);
      waited++;
    }
    assert.ok(waited <= Math.ceil(60 / CHECKS_PER_SECOND) + 2, `sent after ${waited} steps`);
  } finally {
    room.close();
  }
});

test("nothing an enemy's health could be read from is sent; a teammate's is", async () => {
  const { room, g, steps, inbox, snaps } = await quietRoom();
  try {
    const { me, enemies } = setUp(room, g);
    const idB = room.join('B', { userId: 'Baker', name: 'Baker', faction: 'GE', cls: 'infantry' });
    const baker = g.soldiers.find((s) => s.id === idB);
    const e = enemies.find((s) => s !== baker);
    alive(g, e);
    const mate = g.soldiers.find((s) => s.team === me.team && s !== me);
    alive(g, mate);
    const { place } = placer(g);
    // All close together: everyone sent.
    place(me, me.body.x, me.body.z);
    for (const [i, s] of [e, mate, baker].entries()) place(s, me.body.x + 4 + i * 2, me.body.z + 4);
    steps(10);
    e.health = 37;
    e.bleed = 2;
    mate.health = 41;
    mate.bleed = 2;
    // Baker, a player, is hurt: his browser is told, Able's is not.
    baker.damage(13, { kind: 'bullet', attacker: me });
    steps(2);
    const last = (c, id) =>
      [...snaps(c)]
        .reverse()
        .map((m) => rowOf(m, id))
        .find(Boolean);
    const er = last('A', e.id);
    assert.equal(er[9], ENEMY_HEALTH, "the enemy's health is not his");
    assert.equal(er[7] & 8, 0, 'not bleeding, as far as Able is told');
    assert.equal(er.length, 12, 'and no bleeding rate');
    assert.equal(last('A', baker.id)[9], ENEMY_HEALTH);
    const mr = last('A', mate.id);
    assert.equal(mr[9], 41, "a teammate's health is (the medics need it)");
    assert.ok(mr[7] & 8);
    assert.equal(last('B', baker.id)[9], Math.ceil(baker.health), 'his own, to himself');
    const hurtA = snaps('A').flatMap((m) => m.e.filter((x) => x[0] === 'h' && x[1] === baker.id));
    const hurtB = snaps('B').flatMap((m) => m.e.filter((x) => x[0] === 'h' && x[1] === baker.id));
    assert.equal(hurtA.length, 0, "Baker's wound is not told to Able");
    assert.equal(hurtB.length, 1, 'but to Baker');
    // Nowhere in anything sent to Able: Baker's or the bot's real health.
    for (const m of inbox.get('A')) {
      if (m.k !== 's') continue;
      for (const r of m.s) if (r[0] === e.id || r[0] === baker.id) assert.equal(r[9], ENEMY_HEALTH);
    }
  } finally {
    room.close();
  }
});

test('SEND_ALL=1: every soldier is sent to everyone, as before', async () => {
  const { room, g, steps, view } = await quietRoom({ sendAll: true });
  try {
    const { me, enemies } = setUp(room, g);
    const e = enemies[0];
    alive(g, e);
    const { place } = placer(g);
    const far = hiddenSpot(g, 200, 'house');
    place(me, ...far.viewer);
    place(e, ...far.enemy);
    clearScene(g, [me, e]);
    steps(240);
    const v = view('A');
    assert.ok(
      v.soldiers.some((x) => x.id === e.id),
      'the one behind the house too',
    );
    assert.equal(v.soldiers.length, g.soldiers.length);
  } finally {
    room.close();
  }
  // And the switch is read from the environment by the server.
  process.env.SEND_ALL = '1';
  const srv = await startServer({ threads: false, port: 0, battleSize: 4, check: signInChecker({ jwksUrl: null, allowDevNames: true }), log: () => {} });
  delete process.env.SEND_ALL;
  let ws;
  try {
    ws = new WebSocket(`ws://localhost:${srv.port}/play`);
    const welcome = new Promise((ok) => ws.on('message', (d) => JSON.parse(String(d)).k === 'w' && ok()));
    await new Promise((ok) => ws.on('open', ok));
    ws.send(JSON.stringify({ k: 'h', v: PROTOCOL_VERSION, dev: 'Able', soldier: { faction: 'US', cls: 'infantry' } }));
    await welcome;
    assert.equal(srv.room().opts.sendAll, true);
    assert.equal(srv.room().sending.sight, null, 'no sight checks: everyone sent');
  } finally {
    ws?.close();
    await srv.close();
  }
});

test("the browser: a hidden enemy's puppet is put away, and comes back where he is", async () => {
  const { room, g, inbox, steps } = await quietRoom();
  try {
    const { me, enemies } = setUp(room, g);
    const e = enemies[0];
    alive(g, e);
    const { place } = placer(g);
    const far = hiddenSpot(g, 200, 'house');
    const open = openSpot(g, far.viewer, 200);
    place(me, ...far.viewer);
    place(e, ...open);
    clearScene(g, [me, e]);
    steps(30);
    // His browser.
    const cli = await makeBattle({ perSide: 1, seed: 21 });
    cli.soldiers.length = 0;
    cli.vehicles.length = 0;
    cli.mode.online = true;
    delete cli._playerDeploy;
    const mine = new Soldier(cli, { faction: 'US', cls: 'infantry', loadout: DEFAULT_LOADOUT.US.infantry, team: me.team, name: 'Able', isPlayer: true, x: 0, z: 0 });
    cli.soldiers.push(mine);
    cli.input = new RemoteInput();
    cli.player = new PlayerController(cli, mine, { input: cli.input, view: false });
    const msgs = inbox.get('A').splice(0);
    const online = new OnlineBattle(cli, { ws: { send() {}, readyState: 1 }, welcome: msgs.find((m) => m.k === 'w'), inbox: msgs.filter((m) => m.k !== 'w') });
    const feed = (n) => {
      for (let i = 0; i < n; i++) {
        steps(1);
        for (const m of inbox.get('A').splice(0)) online._message(m);
        online.update(1 / 60);
      }
    };
    feed(30);
    const p = online.puppets.get(e.id);
    assert.ok(p.alive && !p.hidden, 'seen in the open: there');
    assert.ok(Math.hypot(p.body.x - e.body.x, p.body.z - e.body.z) < 1);
    // Behind the house: put away.
    place(e, ...far.enemy);
    feed(Math.ceil((SEEN_FOR + 0.6) * 60));
    assert.equal(p.hidden, true, 'put away');
    assert.equal(p.alive, false, 'not among the living here: no footsteps, no map, no marks');
    assert.ok(cli.soldiers.includes(p), 'still on the scoreboard');
    // Not hit by a round drawn here.
    const hit = cli._raycastSoldiers(p.body.x, p.body.y + 1.2, p.body.z - 5, 0, 0, 1, 10, { owner: mine });
    assert.equal(hit?.target === p, false, 'not hit by the rounds drawn here');
    // Out in the open again (on the far side of the house): placed there at once.
    place(e, ...open);
    let n = 0;
    while (p.hidden && n++ < 30) feed(1);
    assert.equal(p.hidden, false, 'back');
    assert.ok(p.alive, 'alive again here');
    assert.ok(Math.hypot(p.body.x - e.body.x, p.body.z - e.body.z) < 1, `where he is (${Math.hypot(p.body.x - e.body.x, p.body.z - e.body.z).toFixed(1)} m off), not sliding in`);
  } finally {
    room.close();
  }
});

// --- Never hides what can be seen ------------------------------------------------------

// Seeded battles, 30 a side with vehicles, ten players (run by bots' brains so
// they go about the battle; tools/sendingData.mjs does the same). At every
// snapshot, every living enemy on foot of every player is looked at the
// thorough way; one plainly in view for more than a third of a second must be
// being sent.
async function neverHides(seed, seconds) {
  const g = await makeBattle({ perSide: 30, seed, vehicles: true, difficulty: 'easy' });
  const events = watchEvents(g);
  const pcs = [];
  for (let i = 0; i < 10; i++) {
    const team = i % 2 ? DEF : ATT;
    pcs.push(addPlayer(g, { name: `P${i}`, faction: team === ATT ? 'US' : 'GE', team }));
  }
  for (const pc of pcs) {
    g.remotePlayers = g.remotePlayers.filter((x) => x !== pc);
    pc.soldier.remote = false;
    pc.soldier.brain = new BotBrain(g, pc.soldier);
  }
  const viewers = pcs.map((pc) => pc.soldier);
  const sending = new Sending(g);
  const memory = viewers.map(() => ({ rows: null }));
  const sent = new Map();
  const since = new Map(); // "viewer enemy" -> battle time he came plainly into view
  const missing = new Map(); // "viewer enemy" -> snapshots in a row in view and not sent
  const out = { looks: 0, inView: 0, missed: 0, longestGap: 0, late: [] };
  for (let tick = 1; tick <= seconds * 60; tick++) {
    g.update(1 / 60);
    sending.step(viewers);
    if (tick % 2) continue;
    sending.begin(tick, { events: events.take(), sent, full: (tick / 2) % 60 === 0 });
    viewers.forEach((s, i) => sending.textFor(memory[i], s, i));
    if (tick < 20 * 60) continue; // (the battle spreads out first)
    viewers.forEach((s, i) => {
      if (!s.alive) return;
      for (const e of g.soldiers) {
        if (e.team === s.team || !e.alive || e.vehicle) continue;
        const key = `${s.id} ${e.id}`;
        out.looks++;
        if (!plainlySeen(g, s, e)) {
          since.delete(key);
          missing.delete(key);
          continue;
        }
        out.inView++;
        if (!since.has(key)) since.set(key, g.time);
        if (memory[i].rows.has(e.id)) {
          missing.delete(key);
          continue;
        }
        out.missed++;
        const gap = (missing.get(key) || 0) + 1;
        missing.set(key, gap);
        out.longestGap = Math.max(out.longestGap, gap);
        if (g.time - since.get(key) > 1 / 3)
          out.late.push({ viewer: s.id, enemy: e.id, t: +g.time.toFixed(2), inViewFor: +(g.time - since.get(key)).toFixed(2), dist: Math.round(Math.hypot(s.body.x - e.body.x, s.body.z - e.body.z)) });
      }
    });
  }
  return out;
}

test('never hides what can be seen: seeded battles, every player and enemy, every snapshot', { timeout: 1800000 }, async () => {
  const all = [];
  for (const seed of [3, 8]) {
    const r = await neverHides(seed, 50);
    all.push(r);
    console.log(
      `seed ${seed}: ${r.looks} looks, ${r.inView} with the enemy plainly in view, ${r.missed} of those not sent (${((100 * r.missed) / Math.max(1, r.inView)).toFixed(2)}%), longest gap ${r.longestGap} snapshot(s), ${r.late.length} in view over a third of a second and not sent`,
    );
    assert.deepEqual(r.late, [], 'an enemy plainly in view for more than a third of a second was always being sent');
    assert.ok(r.inView > 100, 'enough moments with an enemy in view to mean something');
  }
});
