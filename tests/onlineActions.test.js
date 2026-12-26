// What another man does with his hands is seen in an online battle
// (src/net/doing.js): reloading, the bolt, a throw, a blow, a bandage, at the
// moment he does it and for as long as he does; from the middle, for one who
// comes back or comes near in the middle of it; stopped when he stops; told
// only to those near enough to see; and told by the server, not by a browser.
// And what else shows on him: that he is hit, that his launcher is empty, that
// his last grenade is gone, and that getting into a car stops a reload.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scene, record, spell, act, sawDoing, hurt, flinches, differ, fireLauncher, lastGrenade, reloadIntoCar, ACTS } from '../tools/doing_check.mjs';
import { Doings, Seen, magnification, doingOf, struck, setSpent, SEEN_WITHIN, RELOAD, REPAIR, THROW, BOLT, HIT, SPENT } from '../src/net/doing.js';
import { Weapon } from '../src/weapons/weapon.js';
import { WEAPONS } from '../src/weapons/defs.js';
import { readSnapshot, encodeInput } from '../src/net/protocol.js';

const s = await scene({ vehicles: true });
const sees = (id = s.baker.id) => s.able.sees([...s.g.soldiers].find((x) => x.id === id)).action;
const quiet = () => {
  s.held = [];
  Object.assign(s.baker, { health: 100, bleed: 0, firstAid: 1, bandages: 2 });
  s.put(s.baker, s.at.x, s.at.z);
  s.put(s.able.mine, s.at.x + 20, s.at.z);
  s.run(1);
};
const rifle = (id = 'mp40') => {
  s.give(0, id);
  s.press('slot2');
  s.run(0.2);
  s.press('slot1');
  s.run(1);
};

test('each thing a man does is seen, when he does it and for as long', async () => {
  for (const name of Object.keys(ACTS)) {
    const r = await act(s, name);
    assert.ok(r.done, `${name}: done on the server`);
    assert.ok(r.seen, `${name}: seen`);
    assert.ok(r.late >= -0.02 && r.late <= 0.16, `${name}: begins ${r.late} s after`);
    assert.ok(Math.abs(r.longer) <= 0.07, `${name}: ${r.longer} s longer`);
    assert.ok(r.off < 0.08, `${name}: never ${r.off} of the way apart`);
  }
});

test('a grenade leaves his hand as it is seen to', async () => {
  quiet();
  s.press('slot3');
  s.run(1);
  const fired = [];
  const fire = s.able.cli.projectiles.fire;
  s.able.cli.projectiles.fire = (o) => (o.ammo.thrown && !o.ammo.fragment && fired.push(s.able.sees(s.baker).t), fire(o));
  s.press('fire');
  s.run(1.5);
  s.able.cli.projectiles.fire = fire;
  assert.equal(fired.length, 1);
  assert.ok(Math.abs(fired[0] - 0.5) < 0.13, `let go at ${fired[0]} of the throw (0.5 is the hand letting go)`);
});

test('a reload cut short is seen to stop, and one that jumps ahead is seen to', () => {
  quiet();
  rifle();
  s.baker.weapon.mag = 5;
  s.press('reload');
  s.run(0.7);
  assert.equal(sees(), 'reload');
  s.press('reload'); // (the same key stops it)
  s.run(0.3);
  assert.equal(s.baker.weapon.sequence, null);
  assert.equal(sees(), null);
  // Single rounds into a rifle, stopped by the trigger: only the bolt left to close.
  rifle('kar98k');
  s.baker.weapon.mag = 1;
  s.press('reload');
  s.run(0.8);
  const before = s.able.sees(s.baker).t;
  s.press('fire');
  s.run(0.2);
  assert.ok(s.able.sees(s.baker).t > before + 0.2, 'on to closing the bolt');
  s.run(3);
  assert.equal(sees(), null);
});

test('killed in the middle of it, and back in: not still at it', () => {
  quiet();
  s.baker.bleed = 0.5;
  s.press('bandage');
  s.run(1);
  assert.equal(sees(), 'bandage');
  s.baker.die({ kind: 'test' });
  s.run(0.3);
  assert.equal(s.able.cli.online.puppets.get(s.baker.id).doing, null);
  quiet();
  assert.equal(sees(), null);
});

test('mending a vehicle, treating another man, and a bandage in the seat of a car', () => {
  quiet();
  const { g, baker } = s;
  // The wrench: until he stops, and then no more.
  s.give(4, 'wrench');
  const car = g.spawnVehicle('willys_mb', s.at.x, s.at.z - 3.2, Math.PI / 2);
  car.hp = car.maxHp * 0.3;
  s.press('slot5');
  s.look(0, -0.3);
  s.run(1);
  s.held = ['fire'];
  s.run(4);
  assert.equal(baker.action, 'repair');
  const real = sawDoing(g, baker),
    shown = s.able.sees(baker);
  assert.equal(shown.action, 'use');
  assert.ok(Math.abs(real.t - shown.t) < 0.05);
  s.held = [];
  s.run(0.3);
  assert.equal(sees(), null, 'the wrench down');
  // A bandage begun, and into the car with it (another man's seat, not the wheel).
  s.press('slot1');
  s.run(0.5);
  baker.bleed = 0.5;
  s.press('bandage');
  s.run(0.5);
  car.enter(baker, 1);
  s.run(0.5);
  assert.equal(s.able.cli.online.puppets.get(baker.id).seat, 1);
  assert.equal(sees(), 'bandage');
  // A reload left half done as he got in is not told over and over.
  baker.action = null;
  baker.weapon.mag = 1;
  baker.weapon.startReload();
  s.run(0.5);
  const told = s.bytes.doing;
  s.run(2);
  assert.equal(s.bytes.doing, told);
  assert.equal(sees(), null);
  car.exit?.(baker);
  baker.vehicle = null;
  baker.seat = -1;
  car.occupants.fill(null);
  s.look(0, 0);
  // A kit on another man of his side.
  const mate = g.soldiers.find((x) => x.team === baker.team && x !== baker);
  s.give(4, 'medic_ge');
  quiet();
  s.put(mate, s.at.x, s.at.z + 1.2);
  mate.health = 40;
  s.look(Math.PI, 0);
  s.press('slot5');
  s.run(1);
  s.press('fire');
  s.run(0.6);
  assert.equal(baker.kitUse?.target, mate);
  assert.equal(sees(), 'use');
  s.run(4);
  s.look(0, 0);
});

test('far off it is not told; through a scope it is, from where it has got to; and when he comes near', () => {
  quiet();
  rifle();
  s.put(s.able.mine, s.at.x + SEEN_WITHIN + 40, s.at.z);
  s.run(1);
  s.baker.weapon.mag = 5;
  let told = s.bytes.doing;
  s.press('reload');
  s.run(0.6);
  assert.equal(s.baker.weapon.state, 'reloading');
  assert.equal(s.bytes.doing, told, 'not told at 160 m');
  assert.equal(sees(), null);
  // Heard firing, he is sent, but not what his hands do: too far to see.
  const heard = () => s.room.sending.sight.firedAt.set(s.baker.id, s.g.time);
  heard();
  s.run(0.2);
  assert.ok(!s.able.cli.online.puppets.get(s.baker.id).hidden, 'sent');
  assert.equal(s.bytes.doing, told);
  // Through a scope: seen, from where he has got to.
  const me = s.able.mine;
  const own = me.weapons[0];
  me.weapons[0] = new Weapon(WEAPONS.m1c_m81);
  s.room.input('A', encodeInput({ seq: 1, held: ['aim'], look: [me.yaw, 0] }));
  s.run(0.2);
  assert.ok(me.aiming && me.weapon.scope);
  let shown = s.able.sees(s.baker);
  assert.equal(shown.action, 'reload');
  assert.ok(Math.abs(sawDoing(s.g, s.baker).t - shown.t) < 0.08);
  s.room.input('A', encodeInput({ seq: 2, held: [], look: [me.yaw, 0] }));
  me.weapons[0] = own;
  s.run(3);
  // Too far again; and he walks up (set down near): told, from the middle.
  s.baker.weapon.mag = 5;
  told = s.bytes.doing;
  s.press('reload');
  s.run(0.7);
  assert.equal(s.bytes.doing, told);
  s.put(s.able.mine, s.at.x + 20, s.at.z);
  s.run(0.2);
  shown = s.able.sees(s.baker);
  const real = sawDoing(s.g, s.baker);
  assert.equal(shown.action, 'reload');
  assert.ok(shown.t > 0.3 && Math.abs(real.t - shown.t) < 0.08, `${shown.t} of the way, he ${real.t}`);
  // The naked eye, a scope and binoculars at the eyes, a tank gunner's sight.
  const scope = { scope: { mag: 4 } };
  assert.equal(magnification({ aiming: false, weapon: scope }), 1);
  assert.equal(magnification({ aiming: true, weapon: { scope: null } }), 1);
  assert.equal(magnification({ aiming: true, weapon: scope }), 10);
  const tank = { seats: [{ role: 'driver' }, { role: 'gunner' }], def: { gun: { sight: { mag: 3 } } } };
  assert.equal(magnification({ vehicle: tank, seat: 1, aiming: true, weapon: scope }), 7.5);
  assert.equal(magnification({ vehicle: tank, seat: 0, aiming: true, weapon: scope }), 1);
});

test('back after a dropped connection, he sees the reload already under way', () => {
  quiet();
  rifle();
  s.baker.weapon.mag = 5;
  s.press('reload');
  s.run(0.7);
  const { room, able } = s;
  const old = able.cli.online;
  room.gone('A');
  const box = [];
  s.boxes.set('A', (m) => box.push(m));
  room.rejoin('A', 'A');
  s.run(0.1);
  assert.ok(box.some((m) => m.k === 's' && m.d?.some((r) => r[0] === s.baker.id && r[1] === RELOAD && r[2] > 50)));
  old._attach({ send() {}, readyState: 1 }, box.splice(0));
  s.boxes.set('A', (m) => old._message(m));
  s.run(0.2);
  const shown = able.sees(s.baker);
  assert.equal(shown.action, 'reload');
  assert.ok(Math.abs(shown.t - sawDoing(s.g, s.baker).t) < 0.08);
  s.run(2);
  assert.equal(sees(), null);
});

test('a man hit is seen to flinch, once, the way he was hit; an enemy only by who has him in sight', async () => {
  quiet();
  const { sending } = s.room;
  const hows = new Set();
  for (const [part, x, z] of [['chest', 0, 1], ['upperArmL', 1, 0], ['thighR', 0, -1], ['head', -1, 0]]) {
    hurt(s, part, x, z);
    const r = flinches(s);
    assert.ok(r, `${part}: seen`);
    assert.equal(r.times, 1);
    assert.ok(r.late <= 0.07, `${r.late} s after`);
    hows.add(r.how);
  }
  assert.equal(hows.size, 4, 'each its own');
  // A scratch, and a fall: no.
  hurt(s, 'chest', 0, 1, s.able.mine, 0.5);
  assert.equal(flinches(s), null);
  // Behind a wall, near enough to be sent: his row is, that he is hurt is not.
  const clear = sending.sight._clear;
  sending.sight._clear = () => false;
  hurt(s, 'chest', 0, 1);
  const told = s.bytes.doing;
  assert.equal(flinches(s), null);
  assert.equal(s.bytes.doing, told);
  assert.ok(!s.able.cli.online.puppets.get(s.baker.id).hidden);
  // (One of his own side is told, as he is of his health.)
  const team = s.baker.team;
  s.baker.team = s.able.mine.team;
  hurt(s, 'chest', 0, 1);
  assert.ok(flinches(s));
  s.baker.team = team;
  sending.sight._clear = clear;
  // Too far off to be seen at it, and inside a tank.
  s.put(s.able.mine, s.at.x + SEEN_WITHIN + 40, s.at.z);
  s.run(0.5);
  hurt(s, 'chest', 0, 1);
  assert.equal(flinches(s), null);
  quiet();
  s.baker.vehicle = { id: 999, def: { kind: 'tracked' }, seats: [{}], occupants: [] };
  s.baker.struck = 5;
  sending.doings.look(s.g.soldiers, s.g.time);
  assert.equal(sending.doings.hits.length, 0);
  s.baker.vehicle = null;
  // Killed by it: he falls, no flinch.
  hurt(s, 'chest', 0, 1, s.able.mine, 500);
  assert.equal(flinches(s), null);
  assert.ok(!s.baker.alive);
  quiet();
});

test('a launcher fired is seen empty, until he has loaded it again', () => {
  for (const id of ['panzerschreck', 'panzerfaust60', 'bazooka_m1a1']) {
    quiet();
    const r = fireLauncher(s, id);
    assert.ok(r.real[0].rocket && r.shown[0].rocket, `${id}: loaded`);
    assert.ok(r.real[60].rocket === false && r.shown[60].rocket === false, `${id}: fired`);
    // (A Panzerfaust is fired once.)
    const again = !!WEAPONS[id].reserve;
    assert.deepEqual([r.real.at(-1).rocket, r.shown.at(-1).rocket], [again, again], `${id}: loaded again`);
    assert.ok(differ(r, (x) => x.rocket) < 0.12, `${id}: ${differ(r, (x) => x.rocket)} s different`);
  }
});

test('his last grenade thrown, his hand is empty and none hang on him; back in, he has them again', () => {
  quiet();
  const on = () => s.able.cli.online.puppets.get(s.baker.id);
  const isGrenade = (x) => WEAPONS[x.hand]?.type === 'grenade';
  const r = lastGrenade(s);
  assert.ok(r.shown.some((x) => x.action === 'throw' && isGrenade(x)));
  const after = r.shown.findLastIndex((x) => x.action === 'throw') + 1;
  assert.ok(after > 0 && after < r.shown.length - 5);
  assert.ok(!r.shown.slice(after).some(isGrenade), 'none in his hand after it');
  on().view.carryT = 0;
  s.run(0.1);
  sawDoing(s.able.cli, on());
  assert.equal(!!on().model.gear.grenades, false);
  // One he has yet: in his hand again.
  s.baker.weapons[2].fill();
  s.press('slot3');
  s.run(1.2);
  assert.ok(isGrenade(s.able.sees(s.baker)));
  // The last one again, killed, and back in with his loadout.
  lastGrenade(s);
  s.baker.die({ kind: 'test' });
  s.run(0.3);
  quiet();
  assert.equal(on().weapons[2].loaded > 0, true);
});

test('who comes back sees at once what is used up; told once', () => {
  quiet();
  s.baker.weapons[2].spareMags = [];
  s.baker.weapons[2].chambered = false;
  s.run(0.2);
  const told = s.bytes.doing;
  s.run(1);
  assert.equal(s.bytes.doing, told);
  const box = [];
  const was = s.boxes.get('A');
  s.room.gone('A');
  s.boxes.set('A', (m) => box.push(m));
  s.room.rejoin('A', 'A');
  s.run(0.1);
  assert.ok(box.some((m) => m.d?.some((r) => r[0] === s.baker.id && r[1] === SPENT && r[2] === 2)));
  for (const m of box) was(m);
  s.boxes.set('A', was);
  s.baker.weapons[2].fill();
  s.run(0.2);
  assert.equal(s.able.cli.online.seen.spent.get(s.baker.id), 0);
});

test('into a car with a reload half done: it stops, for him and for who watches', () => {
  quiet();
  s.g.pickups.list.length = 0; // (or he would pick his old gun up instead)
  s.g.spawnVehicle('willys_mb', s.at.x + 1.6, s.at.z, 0);
  for (const [id, change, goesOn] of [['mp40', { mag: 5 }, false], ['kar98k', { mag: 1 }, true]]) {
    s.put(s.baker, s.at.x, s.at.z);
    const r = reloadIntoCar(s, id, change);
    assert.deepEqual([r.inIt, r.out], [true, true], `${id}: in it, and out`);
    assert.ok(differ(r, (x) => x.action) < 0.12, `${id}: ${differ(r, (x) => x.action)} s different`);
    for (const x of [...r.seat.real.slice(2), ...r.seat.shown.slice(10)]) assert.notEqual(x.action, 'reload', `${id}: not at it in his seat`);
    // (A magazine half changed is put off, as when he puts the gun away; an open bolt is closed once he is out.)
    const outside = (l) => l.slice(-150).some((x) => x.action === 'reload');
    assert.deepEqual([outside(r.real), outside(r.shown)], [goesOn, goesOn], id);
  }
});

test('a browser cannot make a man seem to do anything', () => {
  quiet();
  rifle();
  const told = s.bytes.doing;
  for (const d of [[[s.baker.id, RELOAD, 0, 300]], [[s.able.mine.id, BOLT, 0, 100]], [[s.baker.id, HIT, 20], [s.baker.id, SPENT, 3]]]) {
    s.room.input('B', { k: 'i', q: 1e6, h: [], p: [], l: [0, 0], w: 0, d, action: 'reload', doing: d, struck: 20, hits: d, spent: 3 });
    s.room.input('B', { k: 's', d });
  }
  const { real, shown } = record(s, 1);
  assert.equal(spell(real, 'reload'), null);
  assert.ok(shown.every((x) => x.action === null && x.flinch === null));
  assert.equal(s.able.cli.online.seen.spent.get(s.baker.id) || 0, 0);
  assert.equal(s.bytes.doing, told);
});

test('nonsense in the message is passed over; one told late is not begun again', () => {
  const seen = new Seen();
  const snap = (time, d, more = {}) => seen.arrived(readSnapshot({ k: 's', t: 0, tm: time * 1000, s: [], v: [], e: [], a: 0, sd: 1, d, ...more }));
  snap(10, [null, 7, ['x', 1, 2], [3, 99, 0, 100], [4, RELOAD, 'a', 2], [5, 1.5, 0, 0]]);
  snap(10, 'rubbish');
  assert.equal(seen.of.size, 0);
  // Half a second into a two-second reload.
  snap(10, [[7, RELOAD, 50, 200]]);
  assert.equal(seen.at(7, 9.92, 10).t.toFixed(2), '0.42');
  assert.equal(seen.at(7, 11.4, 11.5).kind, RELOAD);
  assert.equal(seen.at(7, 11.6, 11.7), null);
  assert.equal(seen.of.size, 0);
  // Put away (h) while repairing: stopped, though nobody says so.
  snap(12, [[7, REPAIR, 0]]);
  assert.equal(seen.at(7, 12, 12.1).kind, REPAIR);
  snap(13, undefined, { h: [7] });
  assert.equal(seen.at(7, 13, 13.1), null);
  // Hit, or something used up: only what makes sense, and what he is at goes on.
  snap(13, [[7, RELOAD, 0, 100], [7, HIT, 20], [8, HIT, 112], [8, HIT, -1], [8, HIT, 1.5], [8, HIT], [8, SPENT, 4], [8, SPENT, 'x']]);
  assert.deepEqual([...seen.hits], [[7, 20], [8, 0]]);
  assert.equal(seen.spent.size, 0);
  assert.deepEqual([seen.struck(7), seen.struck(7)], [20, null]);
  assert.equal(seen.at(7, 13.5, 13.6).kind, RELOAD);
  assert.equal(struck(1e9).zone, 'chest');
  const w = new Weapon(WEAPONS.panzerschreck),
    n = new Weapon(WEAPONS.mk2_grenade),
    carrier = { weapons: [w, null, n] };
  for (const [what, a, b] of [[1, 0, 1], [2, 1, 0], [3, 0, 0], [0, 1, 1]]) {
    setSpent(carrier, what);
    assert.deepEqual([w.loaded > 0 ? 1 : 0, n.loaded > 0 ? 1 : 0], [a, b]);
  }
  // A throw goes by the newest battle time, everything else by the time shown.
  snap(14, [[7, THROW, 0], [8, BOLT, 0, 100]]);
  assert.equal(seen.at(7, 13.95, 14.05).kind, THROW);
  assert.equal(seen.at(8, 13.95, 14.05), null);
});

test('it costs next to nothing: sent once for each action, and quick to look for', () => {
  // A man at a long bandage for 3 s, 90 snapshots: told once.
  const x = { id: 5, alive: true, action: 'bandage', actionT: 0, body: { x: 0, y: 0, z: 0 } };
  const me = { id: 6, alive: true, body: { x: 9, y: 0, z: 0 } };
  const doings = new Doings();
  const memory = new Map();
  const sent = new Set([5, 6]);
  const all = [];
  for (let i = 0; i < 100; i++) {
    x.actionT = i / 30;
    if (x.actionT >= 3.2) x.action = null;
    doings.look([x, me], 50 + i / 30);
    all.push(doings.textFor(memory, me, sent));
    assert.equal(doings.textFor(memory, x, sent) === '' || i === 0, true);
  }
  assert.deepEqual(all.filter(Boolean), ['[5,1,0,320]']);
  assert.equal(doingOf(me), null);
});

test('over: the battle is put away', () => s.room.close());
