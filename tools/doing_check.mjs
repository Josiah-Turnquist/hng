// What a player sees another man do with his hands in an online battle. A real
// battle room (src/server/room.js) runs here with two players in it: Baker does
// one thing after another by his keys, and Able, 20 m off, watches through the
// real browser side (src/net/online.js, src/game/soldierView.js) with nothing
// drawn. For each it says whether Able's Baker does the same, how long after
// the server's he starts, how much longer or shorter he is at it, and how far
// the two ever are apart (once that delay is taken off).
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
  const model = { root: new THREE.Object3D(), mp: { p: new Proxy({}, { get: () => CAM }) }, skeleton: { bones: [], boneMatrices: new Float32Array(64), update() {} }, pose: { q: [], hips: new THREE.Vector3() }, anim: { _glance: () => 0 }, gun: null, saw: { action: null, t: 0 }, setLod() {}, setCarry() {}, setWeapon() {}, update(dt, st) { this.saw = { action: st.action, t: st.actionT }; } };
  s.model = model;
  // (Every gun counts as built.)
  s.view = { gunId: null, gunLod: 1, guns: { get: () => ({ parts: {}, root: model.root }), set() {} }, recoil: 0, lod: 0, ride: {}, carryT: 1e9, carryKey: '' };
}

const CAM = new THREE.Vector3();
export function sawDoing(game, s) {
  if (!s || s.hidden) return { action: null, t: 0, gun: null };
  if (!s.model) fakeModel(s);
  game.camera ??= { fov: 70 };
  s.model.saw = { action: null, t: 0 };
  updateSoldierView(game, s, TICK, CAM.set(s.body.x, s.body.y, s.body.z + 5), false);
  return { ...s.model.saw, gun: s.weapon?.def.id };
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
  process.exit(0);
}
