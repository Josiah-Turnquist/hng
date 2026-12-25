// The parts of a battle that carry the game's rules, made in one place. The
// browser's battle (game.js Game.load) and the game server's (server/battle.js
// makeBattle) both call assembleBattle once the world is in hand, so a part
// added here is in both: a part of the game's rules is made here and nowhere
// else. (Dropped weapons and binocular spotting were each missing online for a
// while, because the server listed the parts again by hand.)
//
// What only a screen needs (the picture, the effects, the HUD, spent cases,
// sound) is the caller's, added in the one step marked for it: screen(g). The
// game server has no screen; its small stand-ins for those parts are
// serverScreen below.
//
//   await assembleBattle(g, { screen, routes, mode, step })
//     screen(g)      the screen's parts (the browser's, or serverScreen)
//     routes         { radius, doors }: the route grids for bots and vehicles; null for none (the range)
//     mode(g)        the battle's rules of play: an AssaultMode or a RangeMode
//     step(p, msg)   awaited between the slow pieces (the loading bar; the server's breather)
//   RULE_PARTS       the parts assembleBattle makes
//   SCREEN_PARTS     the parts that belong to a screen alone (made by screen(g), or by the browser later)
import { ProjectileSystem } from '../ballistics/projectiles.js';
import { NavGrid, VEHICLE_TREE_BERTH } from '../ai/navgrid.js';
import { useStream } from '../core/math.js';
import { Pickups } from './pickups.js';
import { Spotting } from './spotting.js';

export const RULE_PARTS = ['pickups', 'spotting', 'projectiles', 'nav', 'vnav', 'mode'];
export const SCREEN_PARTS = ['pipeline', 'effects', 'casings', 'hud', 'audio'];

export async function assembleBattle(g, { screen, routes = null, mode, step = async () => {} }) {
  // (The battle's own dice again after each pause: on the game server other
  // battles run meanwhile, each with its own.)
  const pause = async (p, msg) => {
    await step(p, msg);
    if (g.rng) useStream(g.rng);
  };
  // Weapons dropped by the dead (online the server's list is told to each browser: server/room.js).
  g.pickups = new Pickups(g);
  // Enemies marked through binoculars (online, each side is told its marks).
  g.spotting = new Spotting(g);
  // Every round in flight, and what it does when it strikes, flies past or bursts.
  g.projectiles = new ProjectileSystem({
    world: g.world.collision,
    atmosphere: g.world.atmosphere,
    dynamicRaycast: (ox, oy, oz, dx, dy, dz, max, p) => g._raycastDynamic(ox, oy, oz, dx, dy, dz, max, p),
  });
  g.projectiles.onImpact = (p, info) => g._onImpact(p, info);
  g.projectiles.onFire = (p, o) => g._heardShot(o);
  g.projectiles.onExpire = (p, why) => g._onExpire(p, why);
  g.projectiles.onSegment = (p, x0, y0, z0, x1, y1, z1) => g._onSegment(p, x0, y0, z0, x1, y1, z1);

  // ---- The screen's parts: the caller's own step. ----
  screen(g);

  if (routes) {
    await pause(0.62, 'Finding the ways through');
    // Bots find their way on a walkability grid over the battlefield.
    const t0 = performance.now();
    g.nav = new NavGrid(g.world, { radius: routes.radius });
    g.nav.build({ doors: routes.doors || [] });
    await pause(0.66, 'Finding the ways through');
    // Vehicles plan on their own grid: more clearance, no doorways, gentler slopes.
    g.vnav = new NavGrid(g.world, { radius: routes.radius });
    g.vnav.build({ doors: [], agentRadius: 1.6, treeRadius: VEHICLE_TREE_BERTH, startHop: 14, minHeight: 0.5, maxSlopeDeg: 28 });
    if (!g.headless) console.log(`navigation grid ${g.nav.n}x${g.nav.n} built in ${Math.round(performance.now() - t0)} ms`);
    await pause(0.69, 'Finding the ways through');
  }
  g.mode = mode(g);
  return g;
}

// The game server's stand-ins for the screen's parts: effects that draw
// nothing, a HUD that shows nothing, no sound. (Only these: everything that
// decides anything is made by assembleBattle.)
const noop = () => {};
const el = () => ({ style: {}, classList: { add() {}, toggle() {}, remove() {} }, appendChild() {}, querySelector: () => el(), set innerHTML(v) {}, set textContent(v) {} });
export function serverScreen(g) {
  g.effects = { impact: noop, spawn: noop, muzzle: noop, explosion: noop, bulletHole: noop, flashLight: noop };
  g.hud = { flash: noop, hint: noop, hitMarker: noop, killFeed: noop, killConfirm: noop, damage: noop, setDeploy: noop, root: el() };
  g.audio = null;
}
