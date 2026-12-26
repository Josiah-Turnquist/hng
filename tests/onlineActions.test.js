// What another man does with his hands is seen in an online battle
// (src/net/doing.js): reloading, the bolt, a throw, a blow, a bandage, at the
// moment he does it and for as long as he does; from the middle, for one who
// comes back or comes near in the middle of it; stopped when he stops; told
// only to those near enough to see; and told by the server, not by a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scene, record, spell, act, sawDoing, ACTS } from '../tools/doing_check.mjs';
import { Doings, Seen, magnification, doingOf, SEEN_WITHIN, RELOAD, REPAIR, THROW, BOLT } from '../src/net/doing.js';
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

test('a browser cannot make a man seem to do anything', () => {
  quiet();
  rifle();
  const told = s.bytes.doing;
  for (const d of [[[s.baker.id, RELOAD, 0, 300]], [[s.able.mine.id, BOLT, 0, 100]]]) {
    s.room.input('B', { k: 'i', q: 1e6, h: [], p: [], l: [0, 0], w: 0, d, action: 'reload', doing: d });
    s.room.input('B', { k: 's', d });
  }
  const { real, shown } = record(s, 1);
  assert.equal(spell(real, 'reload'), null);
  assert.ok(shown.every((x) => x.action === null));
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
