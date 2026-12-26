// What a player sees another man do with his hands in an online battle. A real
// battle room (src/server/room.js) runs here with two players in it: Baker does
// one thing after another by his keys, and Able, 20 m off, watches through the
// real browser side (src/net/online.js, src/game/soldierView.js) with nothing
// drawn. For each it says whether Able's Baker does the same, how long after
// the server's he starts, how much longer or shorter he is at it, and how far
// the two ever are apart (once that delay is taken off). And what else shows on
// him: that he flinches when he is hit, that a launcher he has fired is empty,
// that his hand is after his last grenade, and that a reload he had begun stops
// as he gets into a car.
//
//   node tools/doing_check.mjs
import * as THREE from 'three';
import { pathToFileURL } from 'node:url';
import { BattleRoom } from '../src/server/room.js';
import { makeBattle } from '../src/server/battle.js';
import { encodeInput, RemoteInput } from '../src/net/protocol.js';
import { OnlineBattle } from '../src/net/online.js';
import { updateSoldierView } from '../src/game/soldierView.js';
import { Soldier } from '../src/game/soldier.js';
import { PlayerController } from '../src/game/player.js';
import { Weapon } from '../src/weapons/weapon.js';
import { WEAPONS, DEFAULT_LOADOUT } from '../src/weapons/defs.js';

const TICK = 1 / 60;

// A model that only notes what it is told to do.
function fakeModel(s) {
  const model = { root: new THREE.Object3D(), mp: { p: new Proxy({}, { get: () => CAM }) }, skeleton: { bones: [], boneMatrices: new Float32Array(64), update() {} }, pose: { q: [], hips: new THREE.Vector3() }, anim: { _glance: () => 0 }, gun: null, hand: null, saw: { action: null, t: 0 }, setLod() {}, setCarry(c) { this.gear = c; }, setWeapon(gun) { this.hand = gun; }, update(dt, st) { this.saw = { action: st.action, t: st.actionT }; } };
  s.model = model;
  // (Every gun counts as built, and has a rocket in it that shows or doesn't.)
  const gun = { parts: { rocket: { visible: true } }, root: model.root };
  s.view = { gunId: null, gunLod: 1, guns: { get: (id) => (id ? gun : undefined), set() {} }, recoil: 0, lod: 0, ride: {}, carryT: 1e9, carryKey: '' };
}

const CAM = new THREE.Vector3();
export function sawDoing(game, s) {
  if (!s || s.hidden) return { action: null, t: 0, gun: null };
  if (!s.model) fakeModel(s);
  game.camera ??= { fov: 70 };
  s.model.saw = { action: null, t: 0 };
  s.model.flinch = null;
  updateSoldierView(game, s, TICK, CAM.set(s.body.x, s.body.y, s.body.z + 5), false);
  // hand: what is in his hand, or null; rocket: is one seen in it; flinch: he was hit, just now.
  return { ...s.model.saw, gun: s.weapon?.def.id, hand: s.model.hand && s.weapon?.def.id, rocket: s.model.hand?.parts.rocket.visible, flinch: s.model.flinch?.to.join() ?? null };
}

// The room, Baker (client 'B', driven by his keys) and the watchers' browsers.
export async function scene({ vehicles = false, dist = 20 } = {}) {
  const boxes = new Map();
  const bytes = { all: 0, doing: 0 };
  const room = new BattleRoom({
    perSide: 2,
    seed: 21,
    vehicles,
    send: (c, text) => {
      if (c === 'A') {
        bytes.all += text.length;
        const d = JSON.parse(text).d;
        if (d) bytes.doing += JSON.stringify(d).length + 5;
      }
      boxes.get(c)?.(JSON.parse(text));
    },
  });
  await room.ready;
  clearTimeout(room._timer);
  const g = room.g;
  const join = (client, faction) => {
    const id = room.join(client, { userId: client, name: client, faction, cls: 'infantry' });
    return g.soldiers.find((s) => s.id === id);
  };
  // Nobody else moves, and nothing hurts anybody.
  const still = () => {
    for (const s of g.soldiers) {
      s.damage = () => {};
      if (s.brain) s.brain.update = () => {};
      if (!s.remote) for (const k of ['mx', 'mz']) s.intent[k] = 0;
    }
  };
  const put = (s, x, z) => {
    if (!s.alive) {
      s.revive();
      s.current = 0;
    }
    Object.assign(s.body, { x, z, y: g.world.hf.getHeight(x, z), vx: 0, vy: 0, vz: 0 });
  };

  // A browser watching, joined as `client`: the game in it with nothing drawn.
  async function watch(client, faction = 'US') {
    const cli = await makeBattle({ perSide: 1, seed: 21, vehicles: false });
    const inbox = [];
    boxes.set(client, (m) => inbox.push(m));
    const mine = join(client, faction);
    cli.soldiers.length = 0;
    const me = new Soldier(cli, { faction, cls: 'infantry', loadout: DEFAULT_LOADOUT[faction].infantry, team: mine.team, name: client, x: 0, z: 0 });
    me.isPlayer = true;
    cli.soldiers.push(me);
    cli.input = new RemoteInput();
    Object.assign(cli.input, { key: () => 'Space', lock() {}, unlock() {} });
    cli.player = new PlayerController(cli, me, { input: cli.input, view: false });
    cli.deploy = { t: 0, index: 0 };
    const start = () => (cli.online = new OnlineBattle(cli, { ws: { send() {}, readyState: 1 }, welcome: { you: mine.id }, inbox: inbox.splice(0) }));
    start();
    boxes.set(client, (m) => cli.online._message(m));
    return { cli, mine, sees: (s) => sawDoing(cli, cli.online.puppets.get(s.id)) };
  }
  const watchers = [];

  const baker = join('B', 'GE');
  const at = { x: baker.body.x, z: baker.body.z };
  const able = await watch('A');
  watchers.push(able);
  put(baker, at.x, at.z);
  put(able.mine, at.x + dist, at.z);
  let seq = 0;
  let pressed = [];
  let look = null;
  const s = {
    room, g, baker, able, watchers, bytes, watch, join, put, boxes, at,
    press: (...a) => pressed.push(...a),
    look: (yaw, pitch = 0) => (look = [yaw, pitch]),
    held: [],
    give(slot, id) {
      baker.weapons[slot] = new Weapon(WEAPONS[id]);
    },
    step(each = null) {
      still();
      const pc = room.players.get('B')?.pc;
      if (pc) room.input('B', encodeInput({ seq: ++seq, held: [...s.held, ...pressed], pressed: [...pressed, ...s.held], look: look || [pc.look.yaw, pc.look.pitch] }));
      pressed = [];
      room._step();
      for (const w of watchers) w.cli.update(TICK);
      each?.();
    },
    run(seconds, each) {
      for (let i = 0; i < Math.round(seconds * 60); i++) s.step(each);
    },
  };
  // (His inputs are never too many here, however fast the steps are run.)
  room.clock = { now: () => room.tick * TICK * 1000 };
  s.run(1);
  return s;
}

// Baker hit in a part of him by a shot that goes the way x, z (he is hurt, no more).
export function hurt(s, part, x, z, by = s.able.mine, amount = 5) {
  s.baker.health = 100;
  s.baker.lastHitDir = { x: -x, z: -z };
  Soldier.prototype.damage.call(s.baker, amount, { kind: 'bullet', part, attacker: by });
}

// What a browser watching sees of it: [the step he flinches at, how, how many times] (or null).
// (On the server itself nobody looks: a hit is taken note of once, by who is told of it.)
export function flinches(s, watcher = s.able, seconds = 0.3) {
  const seen = [];
  s.run(seconds, () => seen.push(watcher.sees(s.baker).flinch));
  const i = seen.findIndex(Boolean);
  return i < 0 ? null : { late: (i + 1) * TICK, how: seen[i], times: seen.filter(Boolean).length };
}

// The longest the two differ in one thing (s).
export function differ({ real, shown }, of) {
  let most = 0;
  for (let i = 0, n = 0; i < real.length; i++) most = Math.max(most, (n = of(real[i]) === of(shown[i]) ? 0 : n + 1));
  return most * TICK;
}

// A launcher fired and then loaded again (key: also the reload stopped halfway, and begun again).
export function fireLauncher(s, id = 'panzerschreck') {
  s.give(1, id);
  s.press('slot1');
  s.run(1);
  s.press('slot2');
  s.run(1.5);
  s.held = ['aim'];
  s.run(1);
  const z = record(s, 0.1);
  s.press('fire');
  const a = record(s, 0.5);
  s.held = [];
  const b = record(s, 0.7);
  s.press('reload');
  const c = record(s, 1);
  s.press('reload');
  const d = record(s, 1);
  s.press('reload');
  const e = record(s, 9);
  return { real: [z, a, b, c, d, e].flatMap((x) => x.real), shown: [z, a, b, c, d, e].flatMap((x) => x.shown) };
}

// The last grenade thrown.
export function lastGrenade(s) {
  s.press('slot1');
  s.run(0.5);
  const w = s.baker.weapons[2];
  w.fill();
  w.spareMags = [];
  s.press('slot3');
  s.run(1.2);
  s.press('fire');
  return record(s, 2);
}

// Into a car with a reload half done, a while in it, and out again.
export function reloadIntoCar(s, id, change) {
  s.give(0, id);
  s.press('slot2');
  s.run(0.2);
  s.press('slot1');
  s.run(1.2);
  Object.assign(s.baker.weapon, change);
  s.press('reload');
  const a = record(s, 0.8);
  s.press('use');
  const b = record(s, 3);
  const inIt = !!s.baker.vehicle;
  s.press('use');
  const c = record(s, 2.5);
  return { inIt, out: !s.baker.vehicle, seat: b, real: [a, b, c].flatMap((x) => x.real), shown: [a, b, c].flatMap((x) => x.shown) };
}

// Baker's hands and Able's view of them, step by step, while do() is acted out.
export function record(s, seconds) {
  const real = [],
    shown = [];
  s.run(seconds, () => {
    real.push(sawDoing(s.g, s.baker));
    shown.push(s.able.sees(s.baker));
  });
  return { real, shown };
}

// The spells of `action` in a run of steps: [first step, last step].
export function spell(list, action) {
  const a = list.findIndex((x) => x.action === action);
  if (a < 0) return null;
  let b = a;
  while (b + 1 < list.length && list[b + 1].action === action) b++;
  return [a, b];
}

export function compare({ real, shown }, action) {
  const r = spell(real, action),
    v = spell(shown, action);
  if (!r) return { action, done: false };
  if (!v) return { action, done: true, seen: false, takes: (r[1] - r[0] + 1) * TICK };
  let off = 0;
  for (let i = 0; i <= Math.min(r[1] - r[0], v[1] - v[0]); i++) off = Math.max(off, Math.abs(real[r[0] + i].t - shown[v[0] + i].t));
  return { action, done: true, seen: true, late: (v[0] - r[0]) * TICK, takes: (r[1] - r[0] + 1) * TICK, longer: (v[1] - v[0] - (r[1] - r[0])) * TICK, off };
}

// Each thing a man does, as the keys (or the wound) that bring it about.
export const ACTS = {
  'reload a magazine': { action: 'reload', secs: 5, gun: 'mp40', go: (s) => ((s.baker.weapon.mag = 5), s.press('reload')) },
  'reload with a clip': { action: 'reload', secs: 6, gun: 'kar98k', go: (s) => (Object.assign(s.baker.weapon, { mag: 0, chambered: false }), s.press('reload')) },
  'work the bolt': { action: 'bolt', secs: 3, gun: 'kar98k', go: (s) => s.press('fire') },
  'throw a grenade': { action: 'throw', secs: 3, slot: 2, go: (s) => s.press('fire') },
  'hold a grenade back, then throw': {
    action: 'throw',
    secs: 3,
    slot: 2,
    go: (s) => {
      s.held = ['fire'];
    },
    then: [1.2, (s) => (s.held = [])],
  },
  'strike (the melee key)': { action: 'melee', secs: 2.5, gun: 'mp40', go: (s) => s.press('melee') },
  'bandage': { action: 'bandage', secs: 5, gun: 'mp40', go: (s) => ((s.baker.bleed = 0.5), s.press('bandage')) },
  'first aid': { action: 'bandage', secs: 6, gun: 'mp40', go: (s) => ((s.baker.health = 60), s.press('bandage')) },
  'a kit on himself': { action: 'bandage', secs: 6, slot: 4, item: 'firstaid_ge', go: (s) => ((s.baker.health = 60), s.press('fire')) },
};

export async function act(s, name) {
  const a = ACTS[name];
  s.held = [];
  Object.assign(s.baker, { health: 100, bleed: 0, firstAid: 1, bandages: 2 });
  if (a.gun) s.give(0, a.gun);
  if (a.item) s.give(a.slot, a.item);
  s.press(`slot${a.slot ? a.slot + 1 : 2}`);
  s.run(0.2);
  if (!a.slot) s.press('slot1');
  s.run(1);
  a.go(s);
  let got;
  if (a.then) {
    const first = record(s, a.then[0]);
    a.then[1](s);
    const rest = record(s, a.secs - a.then[0]);
    got = { real: [...first.real, ...rest.real], shown: [...first.shown, ...rest.shown] };
  } else got = record(s, a.secs);
  return { name, ...compare(got, a.action), ...got };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await scene();
  const ms = (t) => `${Math.round(t * 1000)}`.padStart(6);
  console.log('what Baker does                    seen   takes  late  longer  apart (ms, ms, ms, share of the action)');
  for (const name of Object.keys(ACTS)) {
    const r = await act(s, name);
    if (!r.done) console.log(`${name.padEnd(34)} (he did not do it)`);
    else console.log(`${name.padEnd(34)} ${r.seen ? 'yes' : 'NO '} ${ms(r.takes)}${r.seen ? `${ms(r.late)}${ms(r.longer)}   ${r.off.toFixed(3)}` : ''}`);
  }
  // Another weapon in his hands.
  s.give(0, 'mp40');
  s.press('slot2');
  s.run(1);
  s.press('slot1');
  const { real, shown } = record(s, 1);
  const a = real.findIndex((x) => x.gun === 'mp40'),
    b = shown.findIndex((x) => x.gun === 'mp40');
  console.log(`${'change weapon'.padEnd(34)} ${b < 0 ? 'NO' : `yes        ${ms((b - a) * TICK)}`}`);
  // And what else shows on him.
  const row = (what, seen, note) => console.log(`${what.padEnd(34)} ${seen ? 'yes' : 'NO '}   ${note}`);
  const secs = (t) => `${Math.round(t * 1000)} ms`;
  s.press('slot1');
  s.run(1);
  for (const [part, x, z] of [['chest', 0, 1], ['upperArmL', 1, 0], ['thighR', 0, -1], ['head', -1, 0]]) {
    hurt(s, part, x, z);
    const r = flinches(s);
    row(`hit (${part})`, r, r ? `${secs(r.late)} after` : '');
  }
  for (const id of ['panzerschreck', 'panzerfaust60', 'bazooka_m1a1']) {
    const r = fireLauncher(s, id);
    const at = (l) => l.findIndex((v) => v.rocket === false);
    row(`${id} fired`, at(r.shown) >= 0, `empty ${secs((at(r.shown) - at(r.real)) * TICK)} after; never different for more than ${secs(differ(r, (v) => v.rocket))}`);
  }
  const g = lastGrenade(s);
  const again = g.shown.findIndex((v, i) => i > 0 && !v.action && g.shown[i - 1].action === 'throw');
  row('last grenade thrown', !g.shown.slice(again).some((v) => v.hand?.match(/grenade|granate|rgd/)), `(none in his hand after it) ${[...new Set(g.shown.slice(again).map((v) => v.hand))].join(', ')}`);
  s.room.close();
  const v = await scene({ vehicles: true });
  v.g.spawnVehicle('willys_mb', v.at.x + 1.6, v.at.z, 0);
  for (const [id, change] of [['mp40', { mag: 5 }], ['kar98k', { mag: 1 }], ['mosin_9130', { mag: 0, chambered: false }]]) {
    v.put(v.baker, v.at.x, v.at.z);
    const r = reloadIntoCar(v, id, change);
    row(`${id} reload, into a car`, r.inIt && !r.seat.shown.slice(15).some((x) => x.action === 'reload'), `${r.inIt ? '' : 'NOT IN IT '}never different for more than ${secs(differ(r, (x) => x.action))}`);
  }
  process.exit(0);
}
