// The player's own arms and gun (the game's ViewModel) without a browser: every
// weapon taken through all it can do, a 60th of a second at a time. Used by
// fp_check.mjs and by tests/firstPerson.test.js.
//
//   const own = await ownArms();
//   own.play('kar98k', (f) => ..., ['reload']);   // f: { id, what, u, step, vm, cam, act }
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { WEAPONS } from '../src/weapons/defs.js';
import { Weapon } from '../src/weapons/weapon.js';
import { MODELS } from '../src/weapons/models/index.js';

export const DT = 1 / 60;
const still = { aiming: false, sprinting: false, speed: 0, onGround: true, stance: 0, lookDelta: [0, 0], sway: { yaw: 0, pitch: 0 }, blocked: false, light: 1, sunDir: new THREE.Vector3(0.4, 0.8, 0.3).normalize(), sunColor: new THREE.Color(1, 1, 1), sunIntensity: 3, ambient: 1 };

// (The Garand the game draws is a downloaded model: 'm1_garand:download'.)
export const WEAPON_IDS = [...Object.keys(WEAPONS).filter((id) => MODELS[WEAPONS[id].model] || MODELS[id]), 'm1_garand:download'];

let own = null;
export async function ownArms() {
  if (own) return own;
  const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {}, data: new Uint8ClampedArray(16) })), set: (t, k, v) => ((t[k] = v), true) });
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
  const { ViewModel } = await import('../src/weapons/viewmodel.js');
  const { Atmosphere } = await import('../src/ballistics/atmosphere.js');
  const vm = new ViewModel({ get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) }, 'US', null);
  const atm = new Atmosphere(0, 15);
  const { loadDownloadedGarand } = await import('../src/weapons/models/downloaded.js');
  const file = readFileSync(new URL('../assets/models/m1_garand_rookieray.glb', import.meta.url));
  const fetch0 = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) });
  await loadDownloadedGarand(['m1_garand_rookieray.glb']);
  globalThis.fetch = fetch0;
  const cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.01, 30);
  cam.position.set(0, 1.6, 0);
  cam.updateMatrixWorld();

  // What each weapon does, as [name, play(run, w)]. run(ctx, seconds, what, look):
  // look: whether these moments are looked at.
  const ACTS = {
    hold: (run) => {
      run({}, 1.5, 'at the hip', false);
      run({}, 0.1, 'at the hip');
      run({ stance: 1 }, 0.3, 'crouched');
      run({ stance: 2 }, 0.3, 'lying');
      run({ speed: 3.5 }, 0.6, 'walking');
    },
    aim: (run, def) => {
      // (Nobody aims these: player.js canAim.)
      if (['grenade', 'melee', 'firstaid', 'medkit', 'wrench'].includes(def.type)) return;
      run({}, 0.5, '', false);
      run({ aiming: true }, 1, 'aiming');
      run({}, 0.8, 'lowering it');
    },
    sprint: (run) => {
      run({}, 0.5, '', false);
      run({ sprinting: true, speed: 6 }, 1.2, 'sprinting');
      run({}, 0.8, 'after the sprint');
    },
    wall: (run) => {
      run({}, 0.5, '', false);
      run({ blocked: true }, 0.8, 'at a wall');
      run({}, 0.6, 'back from the wall');
    },
    land: (run) => {
      run({}, 0.5, '', false);
      run({ onGround: false, speed: 3 }, 0.5, 'in the air');
      run({}, 0.7, 'landing');
    },
    reload: (run, def) => mechanism(run, def, (w) => empty(w), false),
    topUp: (run, def) => mechanism(run, def, (w) => part(w), false),
    bolt: (run, def) => def.bolt && mechanism(run, def, (w) => ((w.needsCycle = true), 'bolt'), false),
    aimedBolt: (run, def) => def.bolt && mechanism(run, def, (w) => ((w.needsCycle = true), 'bolt'), true),
    throw: (run, def) => {
      if (def.type !== 'grenade') return;
      run({}, 0.5, '', false);
      for (const [phase, T] of [['windup', 0.8], ['swing', 0.2], ['follow', 0.35]]) run((t) => ({ throwing: { phase, t } }), T, `throwing, ${phase}`);
      run({}, 0.8, 'the next one');
    },
    melee: (run, def) => {
      if (def.type !== 'melee') return;
      run({}, 0.5, '', false);
      run((t) => ({ melee: { def, t } }), def.attack.period, 'the blow');
      run({}, 0.4, 'after the blow');
    },
    kit: (run, def) => {
      const wrench = def.type === 'wrench';
      if (!wrench && def.type !== 'firstaid' && def.type !== 'medkit') return;
      run({}, 0.5, '', false);
      for (const self of wrench ? [true] : [true, false]) {
        run((t) => (wrench ? { repairing: true } : { kitUse: { self, t, dur: 3 } }), 2, wrench ? 'at the vehicle' : self ? 'treating himself' : 'treating another');
        run({}, 0.6, 'done with it');
      }
    },
    change: (run, def) => {
      vm.setWeapon(WEAPONS[def.id === 'm1911a1' ? 'kar98k' : 'm1911a1'], atm);
      run({}, 1, '', false);
      vm.setWeapon(def, atm);
      run({}, 0.7, 'taking it out');
    },
  };
  // The weapon's own mechanism (weapon.js) worked as in the game, its steps and
  // their times as they come.
  function mechanism(run, def, set, aiming) {
    if (['grenade', 'melee', 'binoculars', 'firstaid', 'medkit', 'wrench'].includes(def.type)) return;
    const w = new Weapon(def);
    const kind = set(w);
    if (!(kind === 'bolt' ? w.startBoltCycle() : w.startReload())) return;
    run({ aiming }, 1, '', false);
    let step = null;
    const name = kind === 'bolt' ? (aiming ? 'working the bolt, aiming' : 'working the bolt') : kind;
    const feed = () => {
      for (const ev of w.takeEvents())
        if (ev.type === 'step') {
          step = ev;
          step.at = 0;
          vm.playStep(ev.name, ev.t);
        }
    };
    feed();
    for (let i = 0; w.sequence && i < 1200; i++) {
      run({ aiming, boltLocked: w.boltLocked }, DT, `${name}, ${step.name}`, true, step);
      step.at += DT;
      w.update(DT);
      feed();
    }
    run({ aiming }, 0.7, `after ${name}`);
  }
  const empty = (w) => {
    w.mag = 0;
    w.chambered = false;
    w.boltBack = false;
    w.boltLocked = !!w.def.holdOpen && !w.def.openBolt;
    return 'reloading';
  };
  const part = (w) => {
    if (w.def.feed === 'single' || w.def.feed === 'moon') return empty(w);
    if (w.mag > 1) w.mag -= Math.min(2, w.mag - 1);
    w.loose = Math.max(w.loose || 0, 4);
    return 'topping up';
  };

  // Takes a weapon through what is named (all of it when nothing is).
  function play(id, see, acts = Object.keys(ACTS)) {
    const [name, model = 'code'] = id.split(':');
    const def = WEAPONS[name];
    vm.garandModel = model;
    for (const act of acts) {
      vm.stopAction();
      vm.setWeapon(def, atm);
      // (As player.js does: the sight's line for his range. Without it the aimed
      // gun is drawn at the eye itself.)
      if (own.zeroed) vm.setZero(new Weapon(def).zeroIndex || 0);
      const run = (ctx, seconds, what, look = true, step = null) => {
        const n = Math.max(1, Math.round(seconds / DT));
        for (let i = 0; i < n; i++) {
          const c = typeof ctx === 'function' ? ctx(i * DT) : ctx;
          vm.update(DT, cam, { ...still, ...c });
          see({ id, def, act, what, look, ctx: c, step: step?.name, u: step ? (step.at + DT) / step.t : i / n, vm, cam });
        }
      };
      ACTS[act](run, def);
    }
  }
  return (own = { vm, cam, atm, play, still, zeroed: false });
}
