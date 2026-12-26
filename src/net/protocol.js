// The messages between a player's browser and the game server (docs/
// MULTIPLAYER.md). Plain JSON with short keys and whole numbers, so they are
// small and easy to read when something goes wrong. Works in the browser and
// in Node.
//
// From the browser, about 30 a second:
//   input   { k: 'i', q: number, h: [held actions], p: [actions pressed since the last], l: [yaw, pitch], w: wheel, g: gun }
//           actions by their number in ACTION_LIST (names, not keys: the
//           player's own key settings stay in the browser); the look as
//           where he faces (not mouse movement: sensitivity stays a browser
//           setting). On foot, g: where his gun points off his look and its
//           muzzle from his eye (player.js gunOffset), so the server's round
//           leaves along the line drawn in his browser (his sway, his sight's
//           setting).
// From the server:
//   welcome { k: 'w', v: PROTOCOL_VERSION, you: soldier id, map, seed, side }
//   roster  { k: 'r', s: [[id, team, name, faction, cls, look seed, variant, loadout, fitted]] }   who is in the battle
//           (look: the face and uniform; a bot's comes from his number, as now. fitted: the upgrades
//           on each weapon he carries, slot by slot, [upgrade ids] or 0, and only when he has any:
//           a scope shows on his gun)
//   snapshot{ k: 's', t: tick, tm: battle time, s: soldiers, v: vehicles, p: points, m: [clock tenths, sudden death], e: events, a: last input seq applied, sd, h, vf }
//           each player his own (server/sending.js). p: only when the points are not as he was last
//           sent them. s: [[id, x, y, z, yaw, pitch, stance, flags, weapon slot,
//           health, vehicle, seat, bleed?]]; with sd: 1, only the soldiers whose row changed since his last
//           snapshot (his own always): the others are as they were. Without sd (his first, after joining or
//           coming back) every soldier he is sent. Only the enemies he could know about are sent, and an
//           enemy's row has ENEMY_HEALTH for his health and never bleeding. h: [ids] no longer sent to him
//           (an enemy he can no longer know about, or gone from the battle): told once.
//           e: as watchEvents has them, but a player's 'h' (hurt) only to him
//           d: [[id, kind, hundredths into it, hundredths it takes] | [id]]   what others near enough to be seen
//           start doing with their hands (a reload, a throw, a bandage), or stop early (net/doing.js);
//           left out when there is nothing to tell. Also in it, [id, 9, how]: one of them hit just now, for
//           his flinch (an enemy only if he is in plain sight), and [id, 10, what]: his launcher empty (1),
//           his grenades gone (2), both (3) or neither any more (0)
//           v: the vehicles that moved or changed (vf: 1, all of them, every 60th)
//   pickups { k: 'p', l: [[id, gun, x, y, z, yaw, ammunition, fitted]] }   the weapons lying on the ground, all of them:
//           sent when the list changes (dropped, picked up, gone after its time) and to a player joining or back
//           (fitted: the gun's upgrade ids, only when it has any)
//   arms    { k: 'a', q: last input seq applied, t: pickup taken, c: its slot, w: [[gun, pickup it came from, ammunition, fitted] | null], all }
//           to one player, when he picked a weapon up (and, all: 1, when he is back after a dropped connection):
//           what he carries, slot by slot, as the server has it (fitted as in pickups)
//   spotted { k: 'm', l: [[enemy, tenths of a second left, spotter]] }   to one side: the enemies marked for it
//           through binoculars (game/spotting.js), all of them: sent to the side when its marks change
//           (one spotted or spotted again, one gone after his time or killed) and to a player joining or back
//   scavenged { k: 'n', g: gun, n: rounds }   to one player: Scavenger took rounds for his main weapon
//
//   encodeInput(frame) / decodeInput(msg)
//   new RemoteInput()       // the server's stand-in for a player's keyboard and mouse
//   snapshot(game, tick)    // the whole battle in one snapshot (each player's own: server/sending.js)
//   soldierRow(soldier)     // one soldier's row in it
//   readSnapshot(msg, prev) // and back into objects, in the browser (prev: the soldiers of the one before)
//   pickupList(game) / readPickups(msg)    armsOf(soldier, ...) / readArms(msg)
//   spotList(game, team) / readSpots(msg)  the marks of one side
//   fitsOf(def) / fittedDef(gun, fits)     a weapon's upgrades as a message has them, and back
//   gunState(weapon) / setGunState(weapon, state)   a gun's ammunition, as they carry it
//   watchEvents(game)       // shots, deaths and blasts as they happen: .take() empties the list
//   stateHash(game)         // a short fingerprint of the battle, for record and playback
import { DEFAULT_BINDINGS } from '../core/input.js';
import { AMMO } from '../weapons/ammo.js';
import { SHELLS } from '../vehicles/defs.js';
import { WEAPONS } from '../weapons/defs.js';
import { upgradesOf, upgradedDef, UPGRADE_SLOTS } from '../weapons/upgrades.js';

// (2: the hello names the soldier; rewards 'g', leaving 'l', a vehicle's aim.
// 3: the map key, a new action at the end of the list; how hard a soldier
// bleeds; which points are closed for coming back in; a vehicle's speed,
// engine, damage and guns, vehicleState. 5: the gun's line on foot, g.
// 6: weapons on the ground, p, a and n. 7: the upgrades fitted to weapons in
// r, p and a; the hello's upgrades; binocular marks, m. 8: each player his own
// snapshot, only the soldiers that changed (sd, h), only the enemies he could
// know about, and no enemy's health. 9: what others do with their hands, d.
// 10: in d also who was hit, and who has an empty launcher or no grenades left.)
export const PROTOCOL_VERSION = 10;
export const ACTION_LIST = Object.keys(DEFAULT_BINDINGS);
const ACTION_NO = Object.fromEntries(ACTION_LIST.map((a, i) => [a, i]));

// Whole numbers: centimetres for places, ten-thousandths of a radian for angles.
const cm = (x) => Math.round(x * 100);
const ang = (a) => Math.round(a * 10000);

// --- Inputs ----------------------------------------------------------------------

// deploy: while down, the point he chose to come back in at (its id).
// In a vehicle, look is where the gun of his seat points, and range a tank
// gunner's sight setting (m). On foot, gun: [yaw, pitch] of his gun off his
// look (rad) and its muzzle from his eye ([x, y, z] m, turned with his yaw).
export function encodeInput({ seq, held = [], pressed = [], look = [0, 0], wheel = 0, deploy = null, range = null, gun = null, lay = null }) {
  const m = { k: 'i', q: seq, h: [...held].map((a) => ACTION_NO[a]).filter((n) => n != null), p: [...pressed].map((a) => ACTION_NO[a]).filter((n) => n != null), l: [ang(look[0]), ang(look[1])], w: wheel | 0 };
  if (deploy) m.d = String(deploy);
  if (range != null) m.r = Math.round(range);
  // (A tank's gun laid from the outside view: metres to the point aimed at.)
  if (lay != null) m.y = Math.round(lay);
  // (Hundred-thousandths of a radian and millimetres: a tenth of a millimetre at 10 m.)
  if (gun) m.g = [Math.round(gun[0] * 1e5), Math.round(gun[1] * 1e5), Math.round(gun[2] * 1000), Math.round(gun[3] * 1000), Math.round(gun[4] * 1000)];
  return m;
}

// The gun's line from a message, or null. No further off the look than a gun
// can point (at the hip, kicked or lagging a turn), nor the muzzle further from
// the eye than a long rifle held out.
function gunLine(g) {
  if (!Array.isArray(g) || g.length !== 5 || !g.every(Number.isFinite)) return null;
  const a = [g[0] / 1e5, g[1] / 1e5, g[2] / 1000, g[3] / 1000, g[4] / 1000];
  return Math.hypot(a[0], a[1]) <= 0.3 && Math.hypot(a[2], a[3], a[4]) <= 1.6 ? a : null;
}

// A number from a message, or 0 (never "not a number", nor endless).
const finite = (n) => (Number.isFinite(n) ? n : 0);

export function decodeInput(m) {
  if (!m || m.k !== 'i' || !Array.isArray(m.h) || !Array.isArray(m.p) || !Array.isArray(m.l)) return null;
  const name = (n) => (Number.isInteger(n) ? ACTION_LIST[n] : undefined);
  return {
    seq: finite(Number(m.q)),
    held: new Set(m.h.map(name).filter(Boolean)),
    pressed: new Set(m.p.map(name).filter(Boolean)),
    look: [finite(Number(m.l[0]) / 10000), Math.max(-1.6, Math.min(1.6, finite(Number(m.l[1]) / 10000)))],
    wheel: Math.max(-5, Math.min(5, Number(m.w) || 0)),
    deploy: typeof m.d === 'string' && m.d.length <= 8 ? m.d : null,
    range: Number.isFinite(m.r) ? Math.max(0, Math.min(5000, m.r)) : null,
    lay: Number.isFinite(m.y) ? Math.max(5, Math.min(3000, m.y)) : null,
    gun: gunLine(m.g),
  };
}

// The server's stand-in for a player's keyboard and mouse: answers the same
// questions as core/input.js (is, hit, up, takeWheel) from his input frames,
// so the same controls can drive a soldier on the server. A press between two
// steps counts once; the look is where he faces (look), so takeMouse is still.
export class RemoteInput {
  constructor() {
    this.remote = true;
    this.down = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this.wheel = 0;
    this.look = null;
    this.gun = null; // his gun's line, off his look (player.js shotLine)
    this.seq = 0;
  }

  apply(frame) {
    if (!frame || frame.seq <= this.seq) return false;
    this.seq = frame.seq;
    for (const a of this.down) if (!frame.held.has(a)) this.released.add(a);
    for (const a of frame.pressed) this.pressed.add(a);
    this.down = new Set(frame.held);
    this.wheel += frame.wheel;
    this.look = frame.look;
    this.range = frame.range;
    this.lay = frame.lay;
    this.gun = frame.gun;
    return true;
  }

  // His connection dropped: every key let go (so his soldier stands still
  // rather than running on), and his next connection counts its inputs anew.
  drop() {
    for (const a of this.down) this.released.add(a);
    this.down.clear();
    this.wheel = 0;
    this.seq = 0;
    this.gun = null;
  }

  is(action) {
    return this.down.has(action);
  }
  hit(action) {
    return this.pressed.has(action);
  }
  up(action) {
    return this.released.has(action) && !this.down.has(action);
  }
  takeMouse() {
    return [0, 0];
  }
  takeWheel() {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }
  endFrame() {
    this.pressed.clear();
    this.released.clear();
  }
}

// --- What the server sends ------------------------------------------------------------

// Soldier flags.
const ALIVE = 1,
  AIMING = 2,
  SPRINTING = 4,
  BLEEDING = 8;

// A vehicle's state past where it is, for the HUD of whoever rides in it (and
// its sound): [speed dm/s, rpm / 10, gear, flags, damage, load tenths, effort,
// power / 10 W, guns]. flags: the engine running, on fire, on its side (and
// which side), off-road gearing, changing gear. damage: two bits a part
// (VEHICLE_PARTS; 1 hurt, 2 broken). effort: a bicycle's (EFFORTS). guns: a
// tank's main gun [round loaded, round next (1 + their place in its list, 0
// none), reload tenths, then the rounds stowed of each kind], then each machine
// gun's [rounds in the belt, belts, reload tenths].
export const VEHICLE_PARTS = ['engine', 'transmission', 'trackL', 'trackR', 'turret', 'gun', 'fuel', 'ammo', 'tireF', 'tireR', 'tireS'];
const EFFORTS = ['idle', 'coast', 'cruise', 'sprint', 'spent', 'walk'];
const V_ENGINE = 1,
  V_FIRE = 2,
  V_FALLEN = 4,
  V_FALLEN_RIGHT = 8,
  V_OFFROAD = 16,
  V_SHIFTING = 32;
const tenths = (t) => Math.max(0, Math.round((t || 0) * 10));

export function vehicleState(v) {
  const flags = (v.engineOn ? V_ENGINE : 0) | (v.fire > 0 ? V_FIRE : 0) | (v.fallen ? V_FALLEN : 0) | (v.fallen > 0 ? V_FALLEN_RIGHT : 0) | (v.offroad ? V_OFFROAD : 0) | (v.shiftTimer > 0 ? V_SHIFTING : 0);
  let damage = 0;
  VEHICLE_PARTS.forEach((k, i) => {
    const m = v.modules?.[k];
    if (m !== undefined && m < 1) damage += (m <= 0 ? 2 : 1) * 4 ** i;
  });
  const guns = [];
  if (v.ammoTypes) {
    const no = (id) => (id ? v.ammoTypes.indexOf(id) + 1 : 0);
    guns.push(no(v.loaded), no(v.nextAmmo), tenths(v.reloadT), ...v.ammoTypes.map((id) => v.stowed[id] | 0));
  }
  for (const mg of [v.coax, v.bowMg, v.mg]) if (mg?.def) guns.push(mg.loaded | 0, mg.belts | 0, tenths(mg.reloadT));
  const speed = Math.round((v.speed || 0) * 10);
  return [speed || 0, Math.round((v.rpm || 0) / 10), v.gear | 0, flags, damage, tenths(v.load), Math.max(0, EFFORTS.indexOf(v.effort)), Math.round((v.power || 0) / 10), guns];
}

// And back, onto a vehicle shown in the browser (a puppet: net/online.js).
// motion: false leaves how it is going (speed, engine, gear, its fall) to the
// browser, for the vehicle the player drives there himself.
export function applyVehicleState(v, st, { motion = true } = {}) {
  if (!Array.isArray(st) || st.length < 5) return;
  const [speed, rpm, gear, flags, damage, load = 0, effort = 0, power = 0, guns = []] = st;
  if (motion) {
    v.speed = speed / 10;
    v.rpm = rpm * 10;
    v.gear = gear;
    v.engineOn = !!(flags & V_ENGINE);
    v.fallen = flags & V_FALLEN ? (flags & V_FALLEN_RIGHT ? 1 : -1) : 0;
    v.offroad = !!(flags & V_OFFROAD);
    v.shiftTimer = flags & V_SHIFTING ? 0.1 : 0;
  }
  v.fire = flags & V_FIRE ? Math.max(v.fire || 0, 1) : 0;
  if (v.modules) {
    VEHICLE_PARTS.forEach((k, i) => {
      if (!(k in v.modules)) return;
      const d = Math.floor(damage / 4 ** i) % 4;
      // (Hurt: how badly isn't sent; half is near enough for the smoke.)
      v.modules[k] = d === 2 ? 0 : d === 1 ? Math.min(v.modules[k] < 1 && v.modules[k] > 0 ? v.modules[k] : 0.5, 0.99) : 1;
    });
  }
  v.load = load / 10;
  if (v.isBike && motion) {
    v.effort = EFFORTS[effort] || 'idle';
    v.power = power * 10;
  }
  if (!Array.isArray(guns)) return;
  let i = 0;
  if (v.ammoTypes) {
    const id = (n) => (n > 0 ? v.ammoTypes[n - 1] || null : null);
    v.loaded = id(guns[i++]);
    v.nextAmmo = id(guns[i++]);
    v.reloadT = (guns[i++] || 0) / 10;
    for (const k of v.ammoTypes) v.stowed[k] = guns[i++] | 0;
    v.ammoIndex = Math.max(0, v.ammoTypes.indexOf(v.nextAmmo));
  }
  for (const mg of [v.coax, v.bowMg, v.mg]) {
    if (!mg?.def || i + 3 > guns.length) continue;
    mg.loaded = guns[i++];
    mg.belts = guns[i++];
    mg.reloadT = guns[i++] / 10;
  }
}

// sent: the server's note of what it last sent of each vehicle; with it, a
// vehicle that hasn't moved or changed is left out (most are parked), unless
// full: then all are in, and the browser drops any it has that are gone (vf).
// One soldier's row. enemy: as the other side is sent it, with nothing his
// health could be read from (the same number in its place, and no bleeding).
export const ENEMY_HEALTH = 100;
export function soldierRow(x, enemy = false) {
  const b = x.body;
  // (His stance: the one he is on his way to, from the moment he sets off. The
  // one he counts as in changes only half way there, and those who saw it then
  // had a third of a second left to draw the whole change in: knees and feet leapt.)
  const bleed = !enemy && x.bleed > 0;
  const flags = (x.alive ? ALIVE : 0) | (x.aiming ? AIMING : 0) | (b.sprinting ? SPRINTING : 0) | (bleed ? BLEEDING : 0);
  const row = [x.id, cm(b.x), cm(b.y), cm(b.z), ang(x.yaw), ang(x.pitch || 0), b.targetStance ?? b.stance, flags, x.current, enemy ? ENEMY_HEALTH : Math.ceil(x.health), x.vehicle ? x.vehicle.id : 0, x.seat];
  // (Bleeding: how hard, in tenths of health a second, for his own screen.)
  if (bleed) row.push(Math.max(1, Math.round(x.bleed * 10)));
  return row;
}

// The whole battle in one snapshot, every soldier in it (as the recorder's
// tests and the stand-in servers of the tests take it); the game server sends
// each player his own (server/sending.js snapshotFor).
export function snapshot(game, tick, { events = [], ack = 0, sent = null, full = true } = {}) {
  const s = game.soldiers.map((x) => soldierRow(x));
  const v = vehicleRows(game, sent, full);
  const out = { k: 's', t: tick, tm: Math.round(game.time * 1000), s, v, p: pointRows(game), m: clockOf(game), e: events, a: ack };
  if (sent) out.vf = full ? 1 : 0;
  return out;
}

// The vehicles that moved or changed (all of them when full, or with no note of what was sent).
export function vehicleRows(game, sent = null, full = true) {
  const v = [];
  for (const x of game.vehicles) {
    const p = x.body.position,
      q = x.body.quaternion;
    // (A tank's turret and gun, or a sidecar's machine gun.)
    const row = [x.id, x.def.id, cm(p.x), cm(p.y), cm(p.z), ang(q.x), ang(q.y), ang(q.z), ang(q.w), ang(x.turretYaw ?? x.mgYaw ?? 0), ang(x.gunElev ?? x.mgPitch ?? 0), Math.ceil(x.hp), x.alive ? 1 : 0, ...vehicleState(x)];
    if (sent) {
      const key = row.join(',');
      if (!full && sent.get(x.id) === key) continue;
      sent.set(x.id, key);
    }
    v.push(row);
  }
  return v;
}

// The points: [id, owner, control, closed]. (closed: its side can't come back
// in there, enemies being on it: assault.js _spawnPoints.)
export function pointRows(game) {
  const closed = (x) => (x.owner != null && x.threat && game.time - x.threat[x.owner] <= 10 ? 1 : 0);
  return (game.mode?.points || []).map((x) => [x.id, x.owner ?? -1, Math.round(x.c * 100), closed(x)]);
}

// The clock: [tenths of a second left, sudden death].
export function clockOf(game) {
  const mode = game.mode || {};
  return [Math.round((mode.timeLeft ?? 0) * 10), mode.suddenDeath ? 1 : 0];
}

// A snapshot back into objects. prev: the soldiers of the one before it, for
// a snapshot that leaves out those who are as they were (sd): each of them is
// put back as he was, so the list is whole again. Those the server stopped
// sending (h: their ids) are not put back; neither is anyone not in a
// snapshot that has every soldier the player is sent (no sd).
export function readSnapshot(m, prev = null) {
  const soldiers = m.s.map(([id, x, y, z, yaw, pitch, stance, f, weapon, health, vehicle, seat, bleed]) => ({ id, x: x / 100, y: y / 100, z: z / 100, yaw: yaw / 10000, pitch: pitch / 10000, stance, alive: !!(f & ALIVE), aiming: !!(f & AIMING), sprinting: !!(f & SPRINTING), bleeding: !!(f & BLEEDING), bleed: f & BLEEDING ? (bleed || 10) / 10 : 0, weapon, health, vehicle, seat }));
  const hidden = Array.isArray(m.h) ? m.h : [];
  if (m.sd && prev) {
    const have = new Set(soldiers.map((x) => x.id));
    for (const id of hidden) have.add(id);
    for (const x of prev) if (!have.has(x.id)) soldiers.push(x);
  }
  return {
    tick: m.t,
    time: m.tm / 1000,
    soldiers,
    hidden,
    // (whole: every soldier he is sent, and what each is doing, told afresh.)
    whole: !m.sd,
    doing: Array.isArray(m.d) ? m.d : [],
    vehicles: m.v.map(([id, def, x, y, z, qx, qy, qz, qw, turret, gun, hp, alive, ...state]) => ({ id, def, x: x / 100, y: y / 100, z: z / 100, q: [qx / 10000, qy / 10000, qz / 10000, qw / 10000], turretYaw: turret / 10000, gunElev: gun / 10000, hp, alive: !!alive, state: state.length ? state : null })),
    // (Left out while they are as the player was last sent them: null, and the browser keeps what it has.)
    points: m.p ? m.p.map(([id, owner, c, closed]) => ({ id, owner: owner < 0 ? null : owner, control: c / 100, closed: !!closed })) : null,
    clock: { timeLeft: (m.m?.[0] ?? 0) / 10, suddenDeath: !!m.m?.[1] },
    events: m.e,
    ack: m.a,
    allVehicles: m.vf !== 0,
  };
}

// The scoreboard: each soldier's kills, deaths, score and points taken, as the
// server counts them (sent when they change, at most once a second).
export function scores(game) {
  return { k: 'c', s: game.soldiers.map((x) => [x.id, x.kills || 0, x.deaths || 0, x.score || 0, x.captures || 0]) };
}

// Who is in the battle, sent when someone joins or leaves.
export function roster(game) {
  return {
    k: 'r',
    s: game.soldiers.map((x) => {
      const row = [x.id, x.team, x.name, x.faction, x.cls, x.look?.seed ?? x.id * 7919 + 13, x.look?.variant ?? 0, x.weapons.map((w) => w?.def.id ?? null)];
      // (The upgrades on his weapons, only for one who has any: most have none.)
      const fitted = x.weapons.map((w) => fitsOf(w?.def));
      if (fitted.some(Boolean)) row.push(fitted);
      return row;
    }),
  };
}

// --- Upgrades fitted to a weapon (weapons/upgrades.js) ---------------------------------

// The upgrades on a weapon as a message carries them: their ids, in slot
// order, or 0 for none.
export function fitsOf(def) {
  const p = def?.upgrades;
  if (!p) return 0;
  const ids = UPGRADE_SLOTS.map((k) => p[k]).filter(Boolean);
  return ids.length ? ids : 0;
}

// And back: the weapon with them fitted. Ids that are not upgrades of that
// gun are left out (the gun as issued, if none are).
export function fittedDef(gun, fits) {
  if (!Object.hasOwn(WEAPONS, gun)) return null;
  if (!Array.isArray(fits) || !fits.length) return WEAPONS[gun];
  const list = upgradesOf(gun);
  const picks = {};
  for (const id of fits.slice(0, UPGRADE_SLOTS.length)) {
    const u = typeof id === 'string' && list.find((x) => x.id === id);
    if (u) picks[u.slot] = id;
  }
  return upgradedDef(gun, picks);
}

// --- Weapons on the ground (game/pickups.js) -------------------------------------------

// A gun's ammunition, as it lies or as he carries it: [rounds in the magazine,
// a round in the chamber, its bolt (1 held back, 2 still to be worked, 4 held
// open on an empty magazine), clips, loose rounds, uses left (-1: not
// counted), its fire mode, then the rounds in each spare magazine].
export function gunState(w) {
  const bolt = (w.boltBack ? 1 : 0) | (w.needsCycle ? 2 : 0) | (w.boltLocked ? 4 : 0);
  return [w.mag | 0, w.chambered ? 1 : 0, bolt, w.clips | 0, w.loose | 0, w.uses ?? -1, w.modeIndex | 0, ...(w.spareMags || []).map((n) => n | 0)];
}

// And back onto a weapon of the same kind: ready, as if just picked up. A
// value that is missing or makes no sense counts as none.
export function setGunState(w, st) {
  if (!w || !Array.isArray(st)) return w;
  const n = (i, most) => Math.max(0, Math.min(most, Number.isFinite(st[i]) ? Math.round(st[i]) : 0));
  const d = w.def;
  const cap = d.capacity || 0;
  w.fill();
  w.mag = n(0, cap);
  w.chambered = !!n(1, 1);
  const bolt = n(2, 7);
  w.boltBack = !!(bolt & 1);
  w.needsCycle = !!(bolt & 2);
  w.boltLocked = !!(bolt & 4);
  w.clips = n(3, 99);
  w.loose = n(4, 999);
  if (w.kit) w.uses = d.uses == null ? null : n(5, 99);
  w.modeIndex = n(6, Math.max(0, (d.modes?.length || 1) - 1));
  if (w.spareMags) w.spareMags = st.slice(7, 40).map((_, i) => n(7 + i, cap));
  return w;
}

// Every weapon lying on the ground.
export function pickupList(game) {
  return {
    k: 'p',
    l: (game.pickups?.list || []).map((d) => {
      const row = [d.id, d.w.def.id, cm(d.x), cm(d.y), cm(d.z), ang(d.yaw), gunState(d.w)];
      const fits = fitsOf(d.w.def);
      if (fits) row.push(fits);
      return row;
    }),
  };
}

// And back: [{ id, gun, x, y, z, yaw, state, def }] (def: the gun as fitted;
// a row that makes no sense is left out).
export function readPickups(m) {
  const out = [];
  for (const r of Array.isArray(m?.l) ? m.l : []) {
    if (!Array.isArray(r) || !Number.isInteger(r[0]) || typeof r[1] !== 'string' || !Object.hasOwn(WEAPONS, r[1])) continue;
    if (![r[2], r[3], r[4]].every(Number.isFinite)) continue;
    out.push({ id: r[0], gun: r[1], x: r[2] / 100, y: r[3] / 100, z: r[4] / 100, yaw: finite(r[5]) / 10000, state: Array.isArray(r[6]) ? r[6] : [], def: fittedDef(r[1], r[7]) });
  }
  return out;
}

// What a player carries, slot by slot, for his own browser: seq, the last of
// his inputs the server has used; taken, the weapon he picked up (and slot,
// where it went); all: every slot as the server has it, ammunition too.
export function armsOf(s, { seq = 0, taken = null, slot = -1, all = false } = {}) {
  const row = (w) => {
    const r = [w.def.id, w.fromPickup || 0, gunState(w)];
    const fits = fitsOf(w.def);
    if (fits) r.push(fits);
    return r;
  };
  const m = { k: 'a', q: seq, t: taken?.id ?? 0, c: slot, w: s.weapons.map((w) => (w ? row(w) : null)) };
  if (all) m.all = 1;
  return m;
}

// And back: { seq, taken, slot, all, weapons: [{ gun, from, state, def } | null | undefined] }
// (def: the gun as fitted)
// (undefined: a slot that makes no sense, left as it is). Null if it isn't one.
export function readArms(m) {
  if (!m || m.k !== 'a' || !Array.isArray(m.w)) return null;
  const weapons = m.w.slice(0, 10).map((x) => {
    if (x === null) return null;
    if (!Array.isArray(x) || typeof x[0] !== 'string' || !Object.hasOwn(WEAPONS, x[0])) return undefined;
    return { gun: x[0], from: Number.isInteger(x[1]) ? x[1] : 0, state: Array.isArray(x[2]) ? x[2] : [], def: fittedDef(x[0], x[3]) };
  });
  return { seq: finite(Number(m.q)), taken: Number.isInteger(m.t) ? m.t : 0, slot: Number.isInteger(m.c) ? m.c : -1, all: !!m.all, weapons };
}

// --- Enemies marked through binoculars (game/spotting.js) -----------------------------

// The marks of one side: who, the tenths of a second left on each, and who spotted him.
export function spotList(game, team) {
  return { k: 'm', l: (game.spotting?.marked(team) || []).map((m) => [m.e.id, Math.max(1, Math.round(m.t * 10)), m.by?.id ?? 0]) };
}

// What tells one side's marks apart from before, for the shared list
// (net/shared.js): who, until when and by whom (the time left in the message
// counts down every step; the marks change only when one is made or goes).
export function spotHint(game, team) {
  const now = game.time;
  return (game.spotting?.marked(team) || []).map((m) => `${m.e.id}:${Math.round((now + m.t) * 100)}:${m.by?.id ?? 0}`).join(',');
}

// And back: [{ id, t (seconds left), by }] (a row that makes no sense is left out).
export function readSpots(m) {
  const out = [];
  for (const r of Array.isArray(m?.l) ? m.l : []) {
    if (!Array.isArray(r) || !Number.isInteger(r[0]) || !Number.isFinite(r[1])) continue;
    out.push({ id: r[0], t: Math.max(0, Math.min(600, r[1])) / 10, by: Number.isInteger(r[2]) ? r[2] : 0 });
  }
  return out;
}

// The name a round's ammunition goes by in a message, and back.
let refs = null;
export function ammoRef(ammo) {
  if (!refs) {
    refs = new Map();
    for (const [k, a] of Object.entries(AMMO)) refs.set(a, `a:${k}`);
    for (const [k, a] of Object.entries(SHELLS)) refs.set(a, `s:${k}`);
  }
  return refs.get(ammo) ?? '';
}
export function ammoOf(ref) {
  if (typeof ref !== 'string') return null;
  return (ref.startsWith('a:') ? AMMO[ref.slice(2)] : ref.startsWith('s:') ? SHELLS[ref.slice(2)] : null) || null;
}

// Shots, deaths and blasts as they happen, for the snapshots' events:
//   ['f', shooter, weapon, x, y, z, vx, vy, vz, tracer, sound, ammo]   a round fired
//       (not grenade fragments); sound: its report (audio.js GUN_TYPES); ammo:
//       'a:<AMMO key>' or 's:<SHELLS key>' (a tank's shell, a vehicle's gun)
//   ['d', soldier, killer, weapon]                         a soldier down
//   ['x', x, y, z, size]                                   a blast
//   ['h', soldier, amount, fromX, fromZ]                   a player hurt (players only: the
//       others don't need it); from: where it came from (null for a fall or a crash)
//   ['vh', vehicle, how, big, fromX, fromZ, shooter]       a vehicle with a player aboard struck:
//       how 2 through its armour, 1 glanced off, 0 stopped; big: a shell or rocket, not small arms
//   ['ve', vehicle, what, by]                              a vehicle with a player aboard, or hit by
//       a player: 'track' (broken) or 'fire' (set alight)
export function watchEvents(game) {
  const list = [];
  const fire = game.projectiles.fire.bind(game.projectiles);
  game.projectiles.fire = (o) => {
    const p = fire(o);
    if (!o.ammo?.fragment) list.push(['f', o.owner?.id ?? 0, o.weapon?.id ?? '', cm(o.x), cm(o.y), cm(o.z), Math.round(o.vx * 10), Math.round(o.vy * 10), Math.round(o.vz * 10), o.tracer ? 1 : 0, o.weapon?.sound ?? '', ammoRef(o.ammo)]);
    return p;
  };
  const death = game.onDeath?.bind(game);
  game.onDeath = (s, cause) => {
    list.push(['d', s.id, cause?.attacker?.id ?? 0, cause?.weapon?.id ?? cause?.kind ?? '']);
    return death?.(s, cause);
  };
  const hurt = game.onDamage?.bind(game);
  game.onDamage = (s, amount, cause) => {
    if (s.remote && amount >= 0.5) {
      const a = cause?.attacker?.body;
      const x = cause?.ox ?? (cause?.kind === 'fall' || cause?.kind === 'crash' ? null : a?.x);
      const z = cause?.oz ?? (x == null ? null : a?.z);
      list.push(['h', s.id, Math.round(amount), x == null ? null : cm(x), z == null ? null : cm(z)]);
    }
    return hurt?.(s, amount, cause);
  };
  // A vehicle struck with a player aboard: his screen shows where from and how
  // badly (small arms rattling off it only now and then).
  game.onVehicleHit = (v, p, info) => {
    if (!v.occupants?.some((o) => o?.remote)) return;
    const big = p.ammo.diameter >= 0.019 || !!p.ammo.heat;
    const through = info.kind === 'penetrate';
    if (!big && !through) {
      if (game.time - (v._hitSaid ?? -9) < 0.3) return;
      v._hitSaid = game.time;
    }
    list.push(['vh', v.id, through ? 2 : info.kind === 'ricochet' ? 1 : 0, big ? 1 : 0, cm(p.ox ?? p.x), cm(p.oz ?? p.z), p.owner?.id ?? 0]);
  };
  const vev = game.onVehicleEvent?.bind(game);
  game.onVehicleEvent = (v, kind, attacker) => {
    if (v.occupants?.some((o) => o?.remote) || attacker?.remote) list.push(['ve', v.id, String(kind), attacker?.id ?? 0]);
    return vev?.(v, kind, attacker);
  };
  const blast = game.effects.explosion;
  game.effects.explosion = (x, y, z, size) => {
    list.push(['x', cm(x), cm(y), cm(z), Math.round(size * 10)]);
    return blast?.call(game.effects, x, y, z, size);
  };
  return {
    take() {
      return list.splice(0, list.length);
    },
  };
}

// A short fingerprint of the battle: every soldier's and vehicle's place and
// health, and the points (FNV-1a over the numbers, in hex).
export function stateHash(game) {
  let h = 0x811c9dc5;
  const mix = (n) => {
    n = Math.round(n * 1000) | 0;
    for (let i = 0; i < 4; i++) {
      h ^= (n >>> (i * 8)) & 255;
      h = Math.imul(h, 0x01000193);
    }
  };
  for (const s of game.soldiers) {
    mix(s.id);
    mix(s.alive ? 1 : 0);
    mix(s.body.x);
    mix(s.body.y);
    mix(s.body.z);
    mix(s.health);
  }
  for (const v of game.vehicles) {
    mix(v.id);
    mix(v.body.position.x);
    mix(v.body.position.z);
    mix(v.hp);
  }
  for (const p of game.mode?.points || []) mix(p.c);
  return (h >>> 0).toString(16).padStart(8, '0');
}
