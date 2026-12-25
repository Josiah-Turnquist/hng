// A battle with no graphics, as a game server runs it (and the tests): the real
// town (terrain, village collision, navigation grid), real soldiers, bots,
// bullets and Assault rules. Seeded, so the same seed plays out the same way
// (core/math.js rand). The town (ground, water, the village's and the plants'
// collision boxes and lists) is built once for the whole program, with
// nothing for drawing (makeTown), and can be handed to other threads
// (sharedTown, useTown). Each kind of vehicle's skeleton is also built once a
// program (vehicleSkeletons). Each battle gets its own collision world with its own
// copies of the boxes, and its own village lists (vehicles add to the
// collision world as they go, and queries mark the boxes they have seen).
//
//   const g = await makeBattle({ perSide, minutes, seed, attackers, defenders, vehicles })
//     (vehicles: the jeeps and bikes of a real battle; the tanks come with their
//     crews. difficulty: the bots', bot.js DIFFICULTY)
//   step(g, seconds)                // run it on, 60 steps a second
import * as THREE from 'three';
import { Game } from '../game/game.js';
import { generateTerrain } from '../world/terrainGen.js';
import { MAPS } from '../world/maps.js';
import { CollisionWorld, RayHit } from '../physics/collision.js';
import { Atmosphere } from '../ballistics/atmosphere.js';
import { RNG, useStream } from '../core/math.js';
import { AssaultMode, ATT, DEF, NAMES } from '../game/modes/assault.js';
import { Soldier } from '../game/soldier.js';
import { BotBrain } from '../ai/bot.js';
import { DEFAULT_LOADOUT } from '../weapons/defs.js';
import { PlayerController } from '../game/player.js';
import { RemoteInput, decodeInput } from '../net/protocol.js';
import { RibbonTally } from '../game/ribbons.js';
import { assembleBattle, serverScreen } from '../game/assemble.js';
import { VEHICLE_MODELS, prepareBareVehicle } from '../vehicles/models/index.js';

// Minimal browser stand-ins for the village's canvas-painted signs (the HUD's
// and the effects': game/assemble.js serverScreen).
const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^(create|measure)/.test(k) ? () => ({ addColorStop() {}, width: 10 }) : () => {}), set: (t, k, v) => ((t[k] = v), true) });
const el = () => ({ style: {}, classList: { add() {}, toggle() {}, remove() {} }, appendChild() {}, querySelector: () => el(), set innerHTML(v) {}, set textContent(v) {} });
globalThis.document ??= { createElement: (tag) => (tag === 'canvas' ? { width: 0, height: 0, getContext: () => ctx2d } : el()) };

// A new battle is built in pieces with a pause between them, so the battles
// already running get their turns meanwhile (the server does one thing at a
// time: a battle built in one go stopped every other battle for seconds).
// Each pause lasts until every running battle has caught up with the clock
// (a second at most). (running: the server's rooms, each with lag(), the steps
// it is behind; server/room.js.)
export const running = new Set();
export async function breather() {
  const end = performance.now() + 1000;
  do await new Promise((r) => setTimeout(r, 1));
  while (performance.now() < end && [...running].some((r) => r.lag() > 2));
}

// The town, as a battle's rules see it, built once for the whole program: the
// ground (heights and surfaces), the river's water level, the fixed collision
// boxes of the village and the countryside (packed into plain numbers:
// physics/collision.js packBoxes) and the village's lists (doors, spawn spots,
// cover...). It is the same for every battle: it comes from the map's own seed,
// not the battle's. Nothing is drawn here, so nothing is built for drawing
// (noScreen: no vertices, meshes or pictures for the village and the plants),
// and what was needed only while building it (the terrain generator's road and
// forest maps, the village's plan) is let go once it is made.
//
// Each battle gets its own collision world with its own copies of the boxes
// (vehicles add theirs as they go, and queries mark the boxes they have seen)
// and its own copy of the village's lists; the ground and the water, which
// never change, are shared.
let townCache = null;
let textures = null;

async function makeTown() {
  await vehicleSkeletons();
  const { planVillage, buildVillage } = await import('../world/village/index.js');
  const { buildVegetation } = await import('../world/vegetation.js');
  const { packBoxes } = await import('../physics/collision.js');
  const def = MAPS.town;
  const terrain = generateTerrain(def);
  await breather();
  // (The village's plan flattens the ground under it.)
  const plan = planVillage(terrain, def, new RNG(def.seed * 7 + 3));
  terrain.hf.computeRange();
  await breather();
  const hf = terrain.hf;
  const collision = new CollisionWorld(hf);
  const village = buildVillage(plan, { terrain, def, collision, textures, noScreen: true });
  await breather();
  // Trees, hedges and bushes are solid, as in the game.
  buildVegetation({ terrain, def, collision, village, plan, noScreen: true });
  await breather();
  // (The village's boxes are the first ones in: a battle's copies are found by place.)
  if (village.colliders.some((b, i) => collision.boxes[i] !== b)) throw new Error('village colliders out of order');
  const river = terrain.river && { dist: terrain.river.distField.dist, nearest: terrain.river.distField.nearest, level: terrain.river.level, half: terrain.river.half };
  const waterLevelAt = waterLevel(hf, river);
  const { doors, spawnHints, coverPoints, navBlockers, footprints, bridges, stats } = village;
  return {
    def,
    hf,
    river,
    waterLevelAt,
    boxes: packBoxes(collision.boxes),
    villageColliders: village.colliders.length,
    lists: { doors, spawnHints, coverPoints, navBlockers, footprints, bridges, stats },
  };
}

// The water's surface at a place, or null where there is no water. (Made
// apart from makeTown: a function made in there would keep everything that
// makeTown had in hand, the whole of its building, alive with it.)
function waterLevel(hf, river) {
  return (x, z) => {
    if (!river) return null;
    const [gx, gz] = hf.toGrid(x, z);
    const i = Math.round(gz) * hf.res + Math.round(gx);
    const d = river.dist[i];
    if (!(d < river.half)) return null;
    return river.level[river.nearest[i]] - 0.25;
  };
}

// For the game server's threads (roomProxy.js): the finished town, to hand to
// the threads of later battles so that they need not build it again (the
// ground alone takes two seconds). Its big arrays (the heights, the surfaces,
// the river's distances and the packed boxes) are moved into memory the
// threads share, so every battle reads the one copy; the rest (the boxes'
// marks such as a trunk's middle, the village's lists) is small and copied.
// Nothing ever writes to the shared arrays: a battle's boxes are its own
// copies (buildTown), and the ground and the water never change.
//
//   in the thread that built it: post(await sharedTown())
//   in a new battle's thread, before its makeBattle: useTown(town)
export async function sharedTown() {
  const town = await (townCache ??= makeTown());
  if (!town.forThreads) {
    const share = (a) => {
      if (!ArrayBuffer.isView(a)) return a;
      const s = new a.constructor(new SharedArrayBuffer(a.byteLength));
      s.set(a);
      return s;
    };
    // (In place: this program's own battles go on with the shared copies, and the first copies are let go.)
    const { hf, river, boxes } = town;
    hf.heights = share(hf.heights);
    hf.surface = share(hf.surface);
    if (river) for (const k of ['dist', 'nearest', 'level']) river[k] = share(river[k]);
    for (const k of ['nums', 'flags', 'material']) boxes[k] = share(boxes[k]);
    const { size, res, cell, half, heights, surface, minH, maxH } = hf;
    town.forThreads = { map: town.def.id, hf: { size, res, cell, half, heights, surface, waterLevel: hf.waterLevel, minH, maxH }, river, boxes, villageColliders: town.villageColliders, lists: town.lists };
  }
  return town.forThreads;
}

export function useTown(shared) {
  townCache = (async () => {
    const { Heightfield } = await import('../world/heightfield.js');
    const hf = Object.assign(Object.create(Heightfield.prototype), shared.hf);
    return { def: MAPS[shared.map], hf, river: shared.river, waterLevelAt: waterLevel(hf, shared.river), boxes: shared.boxes, villageColliders: shared.villageColliders, lists: shared.lists, forThreads: shared };
  })();
}

// Plain materials for the vehicles' models, one set for the whole program.
async function serverTextures() {
  const { PRESETS } = await import('../render/textures.js');
  return (textures ??= {
    standard(name) {
      const m = new THREE.MeshStandardMaterial();
      m.userData.texWorld = PRESETS[name]?.world ?? 1;
      return m;
    },
    // No pictures: every texture a model asks for is none.
    get: () => new Proxy({}, { get: () => null }),
  });
}

// The skeleton of every kind of vehicle (vehicles/models/index.js
// bareVehicle: its parts' places, seats, armor, no shapes), built once for the
// whole program, a pause after each, and before the town: each is built in
// full and its shapes let go, and memory let go before the town is built is
// used again for it, where let go after it was kept by the program unused
// (about 30 MB more after a minute of a battle). Any kind may come: a player
// brings his own tank.
let skeletons = null;
function vehicleSkeletons() {
  return (skeletons ??= (async () => {
    const tex = await serverTextures();
    for (const id of Object.keys(VEHICLE_MODELS)) {
      try {
        prepareBareVehicle(id, tex);
      } catch (e) {
        console.warn(`Vehicle model ${id} failed`, e);
      }
      await breather();
    }
  })());
}

async function buildTown() {
  const { unpackBoxes } = await import('../physics/collision.js');
  await vehicleSkeletons();
  await serverTextures();
  // (A promise, so two battles built at once share the one town.)
  townCache ??= makeTown();
  const town = await townCache;
  const { def, hf, waterLevelAt } = town;
  const collision = new CollisionWorld(hf);
  const boxes = unpackBoxes(town.boxes);
  for (const b of boxes) collision.add(b);
  collision.waterLevelAt = waterLevelAt;
  const village = { ...structuredClone(town.lists), colliders: boxes.slice(0, town.villageColliders) };
  return { def, hf, collision, village, waterLevelAt, textures };
}

export async function makeBattle({ perSide = 8, minutes = 30, seed = 1, attackers = 'US', defenders = 'GE', vehicles = false, difficulty = 'normal' } = {}) {
  const town = await buildTown();
  const world = {
    def: town.def,
    hf: town.hf,
    collision: town.collision,
    atmosphere: new Atmosphere(town.def.altitude, town.def.temperatureC),
    waterLevelAt: town.waterLevelAt,
    village: town.village,
    // Plain materials: vehicles are built from their real models (their
    // armour, hit areas and seats come from them), with nothing to draw.
    textures: town.textures,
    scene: new THREE.Scene(),
    add() {},
    shadows: { prepare() {}, setup() {} },
  };
  const g = Object.create(Game.prototype);
  Object.assign(g, {
    headless: true,
    world,
    mapDef: town.def,
    time: 0,
    soldiers: [],
    vehicles: [],
    opts: {},
    app: { params: new URLSearchParams() },
    stats: { kills: [0, 0], shots: 0 },
    seed,
    botDifficulty: difficulty,
    rng: new RNG(seed),
    tmpHit: new RayHit(),
  });
  useStream(g.rng);
  // The parts that carry the game's rules, made as in the browser (game/assemble.js),
  // with stand-ins for the screen's.
  await assembleBattle(g, {
    screen: serverScreen,
    routes: { radius: town.def.playRadius + 60, doors: town.village.doors },
    mode: () => new AssaultMode(g, { attackers, defenders, playerTeam: ATT, perSide, minutes, jeeps: vehicles, bikes: vehicles }),
    step: breather,
  });
  // The "player" is just one more bot here.
  const ps = new Soldier(g, { faction: attackers, cls: 'infantry', loadout: DEFAULT_LOADOUT[attackers].infantry, team: ATT, name: NAMES[attackers][(perSide - 1) % NAMES[attackers].length], x: 0, z: 0 });
  ps.brain = new BotBrain(g, ps);
  g.soldiers.push(ps);
  g.player = {
    soldier: ps,
    eye: { x: 0, y: -1000, z: 0 },
    update(dt) {
      if (ps.alive) ps.brain.update(dt);
      ps.update(dt);
    },
  };
  g.mode.start();
  g.prepareTanks();
  g.mode.spawnSoldier(ps, g.mode._spawnPoints(ATT)[0]);
  // Kills, scores and the players' ribbon tallies as in the game; the side totals too.
  g.onDeath = (s, cause) => {
    if (cause?.attacker && cause.attacker.team !== s.team) g.stats.kills[cause.attacker.team]++;
    Game.prototype.onDeath.call(g, s, cause);
  };
  g._playerDeploy = () => {
    if (!ps.alive && ps.deathTime > 12) {
      const p = g.mode._spawnPoints(ps.team)[0];
      if (p) g.mode.spawnSoldier(ps, p);
    }
    // Players back in at the point they chose, once its wait is over (and
    // after a minute at the front if they choose none).
    for (const pc of g.remotePlayers || []) {
      const s = pc.soldier;
      if (s.alive) continue;
      const p = pc.deployAt && g.mode._spawnPoints(s.team).find((q) => q.id === pc.deployAt);
      if (pc.deployAt && s.deathTime >= (p ? g.mode._spawnDelay(p, s.team) : 10)) deployPlayer(g, pc, p);
      else if (s.deathTime > 60) deployPlayer(g, pc);
    }
  };
  // A player's input message, on the step it arrives (record.js keeps them).
  g.applyInput = (id, msg) => {
    const pc = g.remotePlayers?.find((p) => p.soldier.id === id);
    const frame = decodeInput(msg);
    if (!pc || !frame || !pc.input.apply(frame)) return false;
    // (Only while down: a choice still on its way after he is back in is not kept for next time.)
    if (frame.deploy && !pc.soldier.alive) pc.deployAt = frame.deploy;
    return true;
  };
  return g;
}

// A player in the battle, driven by his input messages (net/protocol.js):
// a soldier with the player's controls and no screen. Returns his controller;
// his soldier's number is what his messages and the snapshots name him by.
// What he does is tallied for his ribbons (s.tally), and when he came in kept
// (s.joinedAt), for his rewards (game/rewards.js). badges: the combat badges
// he wears ([{ id, tier, value }]); upgrades: those fitted to his guns
// ({ gun: { slot: id } }); both as checked by room.js (gear.js).
export function addPlayer(g, { faction = 'US', cls = 'infantry', loadout = null, team = ATT, name = 'Player', tank = null, badges = [], upgrades = null } = {}) {
  // (This battle's own dice from here: another battle in the same program may
  // have stepped last and left its own in use, core/math.js useStream.)
  useStream(g.rng);
  // A bot on his side makes room: he fights on until he falls, then is gone
  // (game/modes/assault.js). A fallen one goes first, and tank crews last.
  // (Not the battle's own stand-in "player": he always comes back.)
  const bots = g.soldiers.filter((b) => b.team === team && b.brain && !b.remote && !b.retire && b !== g.player.soldier);
  const bot = bots.find((b) => !b.alive && !b.tankCrew) || bots.find((b) => !b.tankCrew) || bots[0];
  // (The bot is told to go only once the player's soldier is made: a join
  // that fails costs his side nobody.)
  const s = new Soldier(g, { faction, cls, loadout: loadout || DEFAULT_LOADOUT[faction][cls], team, name, x: 0, z: 0, badges, upgrades });
  if (bot) bot.retire = true;
  s.remote = true;
  s.tankId = tank;
  s.tally = new RibbonTally();
  s.joinedAt = g.time;
  g.soldiers.push(s);
  const pc = new PlayerController(g, s, { input: new RemoteInput(), view: false });
  (g.remotePlayers ??= []).push(pc);
  deployPlayer(g, pc);
  return pc;
}

function deployPlayer(g, pc, at = null) {
  const s = pc.soldier;
  const p = at || g.mode._spawnPoints(s.team)[0];
  if (!p) return;
  pc.deployAt = null;
  g.mode.spawnSoldier(s, p);
  // (A paratrooper's every time into battle is a jump.)
  if (s.cls === 'paratrooper') s.tally?.jump();
  pc.look.yaw = s.yaw;
  pc.look.pitch = 0;
  s.current = -1;
  pc._equip(0);
  // A tank crewman comes in in his tank, as in the game.
  if (s.cls === 'tanker') {
    const v = g._deployInTank(s);
    if (v) pc.vehicleCtl.entered(v);
  }
}

export function step(g, seconds, dt = 1 / 60, onTick = null) {
  for (let t = 0; t < seconds; t += dt) {
    g.update(dt);
    if (onTick) onTick(g, t);
  }
}

export { ATT, DEF };
