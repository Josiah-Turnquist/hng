// Real soldiers in a real vehicle, driven by the game's own physics and posed by
// the game's own code (game/soldierView.js), without a screen: what
// tools/seat_check.mjs and tests/seatCheck.test.js measure.
import * as THREE from 'three';
import { Heightfield, SURF } from '../src/world/heightfield.js';
import { CollisionWorld } from '../src/physics/collision.js';
import { Atmosphere } from '../src/ballistics/atmosphere.js';
import { VEHICLES } from '../src/vehicles/defs.js';
import { WheeledVehicle } from '../src/vehicles/wheeled.js';
import { Bike } from '../src/vehicles/bike.js';
import { TrackedVehicle } from '../src/vehicles/tracked.js';
import { TrackRenderer } from '../src/vehicles/trackMesh.js';
import { instanceVehicle } from '../src/vehicles/models/index.js';
import { attachSoldierModel, updateSoldierView } from '../src/game/soldierView.js';
import { WEAPONS } from '../src/weapons/defs.js';

// Every vehicle whose men are drawn (not the tanks).
export const RIDES = Object.keys(VEHICLES).filter((id) => VEHICLES[id].kind !== 'tracked');
export const TANKS = Object.keys(VEHICLES).filter((id) => VEHICLES[id].kind === 'tracked');
export const CLASSES = ['infantry', 'recon', 'paratrooper', 'tanker'];
// The guns each army's men carry into them: long and short, light and heavy.
export const GUNS = {
  US: ['m1_garand', 'thompson_m1a1', 'm1_carbine', 'bar_m1918a2', 'm3_greasegun', 'm1919a6', 'bazooka_m1a1'],
  GE: ['kar98k', 'mp40', 'stg44', 'mg42', 'gewehr43', 'fg42', 'panzerschreck', 'panzerfaust60'],
  SU: ['mosin_9130', 'ppsh41', 'svt40', 'dp28', 'pps43', 'avs36', 'ptrd41'],
};

const bare = { standard: () => new THREE.MeshStandardMaterial(), get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) };
// A stand-in for the page's canvas (a few small textures of the guns are painted on one).
const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {}, data: new Uint8ClampedArray(16) })), set: (t, k, v) => ((t[k] = v), true) });
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
let ground = null;
// Flat, but for a stretch of ruts and bumps beyond z = -60 (one wheel up, one down).
export function theGround() {
  if (ground) return ground;
  const size = 400,
    res = size * 2 + 1;
  const hf = new Heightfield(size, res);
  for (let iz = 0; iz < res; iz++)
    for (let ix = 0; ix < res; ix++) {
      const x = ix / 2 - size / 2,
        z = hf.worldZ(iz);
      const k = z < -60 ? Math.min(1, (-60 - z) / 5) : 0;
      hf.heights[iz * res + ix] = 50 + k * (0.05 * Math.sin(z * 1.9 + (x > 0 ? 1.7 : 0)) + 0.03 * Math.sin(z * 0.83));
    }
  hf.surface.fill(SURF.ROAD);
  hf.computeRange();
  return (ground = hf);
}

export function makeGame(textures = bare) {
  const hf = theGround();
  const world = {
    hf,
    collision: new CollisionWorld(hf),
    atmosphere: new Atmosphere(0, 15, 0.5),
    waterLevelAt: () => null,
    scene: new THREE.Scene(),
    textures,
    shadows: { prepare() {} },
    quality: { soldierLodDistance: [0, 0] }, // (drawn at the plainest: the bones are the same)
    add(o) {
      this.scene.add(o);
    },
  };
  return { world, time: 0, audio: null, effects: null, vehicles: [], soldiers: [], loop: { running: true }, camera: { position: new THREE.Vector3(0, 60, 0), fov: 70 } };
}

let nextId = 1;
export function makeMan(game, { army = 'US', cls = 'infantry', gun = null } = {}) {
  const def = gun && WEAPONS[gun];
  const w = def ? { def: { ...def, id: gun }, loaded: 5, state: 'ready' } : null;
  const s = {
    id: nextId++,
    faction: army,
    cls,
    alive: true,
    weapon: w,
    weapons: w ? [w] : [],
    pitch: 0,
    yaw: 0,
    aiming: false,
    seat: -1,
    vehicle: null,
    body: { x: 0, y: 50, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, load: 22, stamina: 100, stance: 0, targetStance: 0, stanceFrom: 0, stanceT: 1, lean: 0, onGround: true, sprinting: false },
    damage() {},
  };
  attachSoldierModel(game, s);
  s.model.anim.habit = 0.3; // (every man alike, for the same numbers each time)
  s.model.anim.time = 3;
  game.soldiers.push(s);
  return s;
}

export function makeVehicle(game, id, z = 0) {
  const def = { ...VEHICLES[id], id };
  const model = instanceVehicle(id, game.world.textures);
  const V = def.kind === 'bike' ? Bike : def.kind === 'tracked' ? TrackedVehicle : WheeledVehicle;
  const v = new V(game, def, model, 0, z, 0);
  if (def.kind === 'tracked') v.trackRenderer = new TrackRenderer(v, new THREE.MeshStandardMaterial());
  game.world.scene.add(model.root);
  game.vehicles.push(v);
  return v;
}

// men: one entry a seat ({ army, cls, gun }, or null: empty).
export class Ride {
  constructor(id, men, z = 0, game = makeGame()) {
    this.id = id;
    this.game = game;
    this.v = makeVehicle(this.game, id, z);
    this.men = men.map((m, i) => {
      if (!m) return null;
      const s = makeMan(this.game, m);
      this.v.enter(s, i);
      return s;
    });
    this.far = new THREE.Vector3(0, 80, 60);
  }
  // Drive for so long. draw: the men posed too, thirty times a second.
  run(seconds, drive = 0, steer = 0, { brake = false, draw = false } = {}) {
    const dt = 1 / 120;
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) {
      this.v.driverInput(typeof drive === 'function' ? drive(this.v) : drive, steer, brake);
      this.v.step(dt);
      this.game.time += dt;
      if (draw && i % 4 === 3) this.draw(1 / 30);
      else if (i % 4 === 3) this.v.syncModel(1 / 30);
    }
    return this;
  }
  draw(dt = 1 / 30) {
    this.v.syncModel(dt);
    for (const s of this.men) if (s) updateSoldierView(this.game, s, dt, this.far, false);
    return this;
  }
}

// The ways a ride is looked at: { from: where it starts (m along z), looks: }
// each look drives on for a while and is then measured.
const upTo = (u) => (v) => (Math.abs(v.speed) < u ? 1 : 0);
const D = { draw: true };
export const DRIVES = [
  {
    from: 0,
    looks: [
      ['still', (r) => r.run(0.6).run(0.5, 0, 0, D)],
      ['straight', (r) => r.run(2.5, 1).run(0.5, 1, 0, D)],
      ['left', (r) => r.run(0.6, upTo(6), -1).run(0.8, upTo(6), -1, D)],
      ['right', (r) => r.run(1, upTo(6), 1).run(0.8, upTo(6), 1, D)],
    ],
  },
  { from: -75, looks: [['bumps', (r) => r.run(1.6, upTo(7)).run(0.4, upTo(7), 0, D)], ...[1, 2, 3, 4].map(() => ['bumps', (r) => r.run(0.17, upTo(7), 0, D)])] },
];

// One man of an army for a seat, his class and gun by where he sits.
export const crewOne = (army, i) => ({ army, cls: CLASSES[i % CLASSES.length], gun: GUNS[army][i % GUNS[army].length] });
