// Four things a battle shows too rarely to wait for, set up on purpose, in the
// real town (used by tools/battle_watch.mjs --also):
//
//   node tools/battle_checks.mjs [out] [thrown] [lying] [loose] [--list]
//
//   out      men getting off, out of or thrown from everything that drives, close by
//            walls, in corners and between houses: is each put where he has room?
//   thrown   cars full of men turned over, and two-wheelers thrown down, close by
//            walls, trees and other vehicles: is a man in one of them at the end?
//   lying    men lying on upper floors, stairs and broken ground, with every kind
//            of long gun: does the gun point where he looks, is anything of him in
//            the floor, and does he stay on it when he is killed?
//   loose    the player's own reload cut short at every moment by a weapon change,
//            a sprint, getting into a vehicle or death: is a clip, round or rocket
//            still to be seen afterwards?
// Measured with tools/battleLook.mjs and tools/fp_scene.mjs.
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { offlineBattle } from './battleScene.mjs';
import { Watch } from './battleLook.mjs';
import { crewOne, RIDES } from './seatScene.mjs';
import { Soldier } from '../src/game/soldier.js';
import { attachSoldierModel, updateSoldierView } from '../src/game/soldierView.js';
import { ownArms, WEAPON_IDS } from './fp_scene.mjs';
import { VEHICLES } from '../src/vehicles/defs.js';
import { Bike } from '../src/vehicles/bike.js';
import { WheeledVehicle } from '../src/vehicles/wheeled.js';
import { TrackedVehicle } from '../src/vehicles/tracked.js';
import { sphereBox } from '../src/vehicles/vehicle.js';
import { instanceVehicle } from '../src/vehicles/models/index.js';
import { FLAG_SOLID, FLAG_WALKABLE, RayHit } from '../src/physics/collision.js';
import { WEAPONS } from '../src/weapons/defs.js';
import { Weapon } from '../src/weapons/weapon.js';
import { RNG } from '../src/core/math.js';

const DT = 1 / 60,
  DEG = 180 / Math.PI;
const _far = new THREE.Vector3(),
  _p = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _n = new THREE.Vector3(),
  Y = new THREE.Vector3(0, 1, 0);

// The town with nobody in it, and a watcher for whoever is put there.
async function town() {
  const b = await offlineBattle({ seed: 5, perSide: 1, vehicles: false });
  const g = b.game;
  g.soldiers = [];
  g.vehicles = [];
  return { ...b, kind: 'set up' };
}
function man(g, { army = 'US', cls = 'infantry', gun }, x = 0, z = 0) {
  const s = new Soldier(g, { faction: army, cls, loadout: [gun], team: army === 'US' ? 0 : 1, x, z });
  attachSoldierModel(g, s);
  g.soldiers.push(s);
  return s;
}
const draw = (g, men) => {
  for (const v of g.vehicles) v.syncModel(DT);
  for (const s of men) updateSoldierView(g, s, DT, _far.set(s.body.x, s.body.y + 1.5, s.body.z + 8), true);
};
function put(g, id, x, z, yaw) {
  const V = { bike: Bike, tracked: TrackedVehicle }[VEHICLES[id].kind] || WheeledVehicle;
  const v = new V(g, { ...VEHICLES[id], id }, instanceVehicle(id, g.world.textures), x, z, yaw);
  g.world.scene.add(v.model.root);
  g.vehicles.push(v);
  return v;
}
function clear(g) {
  for (const v of g.vehicles) for (const b of new Set(g.world.collision.query(v.body.position.x - 9, v.body.position.y - 9, v.body.position.z - 9, v.body.position.x + 9, v.body.position.y + 9, v.body.position.z + 9, [], 0xffff))) if (b.owner === v) b.enabled = false;
  g.vehicles = [];
  g.soldiers = [];
}

// Places by something solid: { x, z, what, dx, dz: the way to it }.
function places(g, want, rng) {
  const out = [],
    { hf, collision } = g.world;
  const hit = new RayHit();
  for (let tries = 0; tries < 60000 && out.length < want; tries++) {
    const x = (rng.next() - 0.5) * 1100,
      z = (rng.next() - 0.5) * 1100,
      y = hf.getHeight(x, z),
      a = rng.next() * Math.PI * 2;
    const dx = Math.sin(a),
      dz = Math.cos(a);
    if (g.world.waterLevelAt?.(x, z) > y || hf.getNormal(x, z, _p).y < 0.94) continue;
    const near = collision.query(x - 2, y + 0.3, z - 2, x + 2, y + 2, z + 2, [], FLAG_SOLID);
    if (near.some((b) => sphere(x, y + 1, z, 1.7, b))) continue;
    if (!collision.raycast(x, y + 0.9, z, dx, 0, dz, 3.4, hit, FLAG_SOLID, false) || hit.t < 1.9) continue;
    const tree = !!(hit.box.tree || hit.box.trunk);
    const n = out.filter((o) => o.what === (tree ? 'a tree' : 'a wall')).length;
    if (n >= want / 2) continue;
    out.push({ x, z, dx, dz, far: hit.t, what: tree ? 'a tree' : 'a wall' });
  }
  return out;
}
const sphere = (x, y, z, r, b) => {
  const p = [x - b.cx, y - b.cy, z - b.cz];
  return ['ax', 'ay', 'az'].reduce((n, a, i) => n + Math.max(0, Math.abs(p[0] * b[a][0] + p[1] * b[a][1] + p[2] * b[a][2]) - [b.hx, b.hy, b.hz][i]) ** 2, 0) < r * r;
};

// How deep a man standing at b would be in a wall or a tree (m): the balls he is
// moved as (actors/body.js).
const inWall = (g, b) => {
  let deep = 0;
  for (const h of [0.55, 1.05, 1.48])
    for (const o of g.world.collision.query(b.x - 0.28, b.y + h - 0.28, b.z - 0.28, b.x + 0.28, b.y + h + 0.28, b.z + 0.28, [], FLAG_SOLID))
      if (!o.owner && o.enabled !== false) deep = Math.max(deep, sphereBox(_p.set(b.x, b.y + h, b.z), 0.28, o, _n));
  return deep;
};
// Everyone out of everything, `each` times by a wall for each machine, upright and
// (two-wheelers) thrown down, and what becomes of him in the next second.
export async function out({ each = 24, ids = Object.keys(VEHICLES), seconds = 1 } = {}) {
  const b = await town(),
    g = b.game,
    rng = new RNG(29);
  const spots = places(g, each, rng, 2);
  const T = { men: 0, blocked: 0, inWall: [], shoved: [], stuck: [], roof: 0, through: 0, at: [] };
  const hit = new RayHit();
  try {
    for (const id of ids)
      for (const [i, spot] of spots.entries()) {
        const bike = VEHICLES[id].kind === 'bike',
          [W, , L] = VEHICLES[id].dims;
        // (Alongside it, or nose to it, as near as it can stand.)
        const nose = i % 3 === 2,
          near = (nose ? L : W) / 2 + 0.08 + 0.25 * (i % 4);
        const yaw = Math.atan2(-spot.dx, -spot.dz) + (nose ? 0 : (i % 2 ? 1 : -1) * (Math.PI / 2 - 0.12 * (i % 5)));
        const x = spot.x + spot.dx * (spot.far - near),
          z = spot.z + spot.dz * (spot.far - near);
        const v = put(g, id, x, z, yaw);
        v.syncModel(DT);
        if (v.proxies) v.updateProxies();
        for (let k = 0; k < Math.min(v.seats.length, 6); k++) {
          const s = new Soldier(g, { faction: 'US', cls: 'infantry', loadout: ['m1_garand'], team: 0, x, z });
          if (!v.enter(s, k)) continue;
          const hip = v.seatPos(k, new THREE.Vector3(), 'hip');
          if (bike && i % 2) v.onStand = false;
          v.exit(s, bike && i % 2 === 1);
          const p = s.body,
            from = { id, seat: k, at: [x, z].map((c) => +c.toFixed(1)), yaw: +yaw.toFixed(2) };
          T.men++;
          T.at.push([p.x, p.y, p.z]);
          const deep = inWall(g, p);
          if (deep > 0.02) T.inWall.push({ ...from, cm: Math.round(deep * 100) });
          if (p.y > hip.y + 0.7) T.roof++;
          for (const o of v.proxies || []) o.box.enabled = false;
          _p.set(p.x - hip.x, p.y + 1 - Math.max(hip.y, p.y + 0.6), p.z - hip.z);
          const d = _p.length();
          if (d > 0.01 && g.world.collision.raycast(hip.x, Math.max(hip.y, p.y + 0.6), hip.z, _p.x / d, _p.y / d, _p.z / d, d, hit, FLAG_SOLID, false) && hit.t > 0) T.through++; // (not if he sat in it)
          for (const o of v.proxies || []) o.box.enabled = true;
          // (He stands still: whatever moves him is a shove.)
          s.body.vx = s.body.vz = 0;
          let shove = 0;
          for (let n = 0; n < seconds * 60; n++) {
            const [x0, z0] = [s.body.x, s.body.z];
            s.update(DT);
            shove = Math.max(shove, Math.hypot(s.body.x - x0, s.body.z - z0));
          }
          if (shove > 0.12) T.shoved.push({ ...from, cm: Math.round(shove * 100) });
          if (inWall(g, s.body) > 0.05) T.stuck.push({ ...from, cm: Math.round(inWall(g, s.body) * 100) });
        }
        clear(g);
      }
  } finally {
    b.close();
  }
  return T;
}

export async function thrown({ each = 10, seconds = 5, ids = RIDES } = {}) {
  const b = await town(),
    g = b.game,
    rng = new RNG(41);
  const spots = places(g, each, rng);
  const T = { runs: 0, men: 0, out: 0, endWall: [], endCar: [], during: 0 };
  try {
    for (const id of ids) {
      const bike = VEHICLES[id].kind === 'bike';
      // (Every spot for a wall or a tree; as often another vehicle in the way.)
      for (const [i, spot] of [...spots, ...spots.slice(0, each >> 1).map((s) => ({ ...s, what: 'another vehicle' }))].entries()) {
        const yaw = Math.atan2(-spot.dx, -spot.dz) + (bike ? 0 : Math.PI / 2);
        const v = put(g, id, spot.x, spot.z, yaw);
        if (spot.what === 'another vehicle') put(g, ids[i % ids.length], spot.x - spot.dx * 3.2, spot.z - spot.dz * 3.2, yaw + 0.4);
        const way = spot.what === 'another vehicle' ? -1 : 1;
        const men = v.seats.slice(0, 6).map((_, k) => {
          const s = man(g, crewOne(i % 2 ? 'US' : 'GE', k), spot.x, spot.z);
          v.enter(s, k);
          return s;
        });
        const w = new Watch(b, { every: 4, alike: true });
        for (let n = 0; n < 40; n++) v.step(DT), (g.time += DT);
        for (let n = 0; n < 3; n++) draw(g, men), w.frame();
        if (bike) v.body.velocity.set(spot.dx * way * 5, 0, spot.dz * way * 5), v._fall(i % 2 ? 1 : -1, 'crash');
        else {
          v.body.velocity.set(spot.dx * way * 5, 2.4, spot.dz * way * 5);
          v.body.angular.set(spot.dz * way * (i % 2 ? 6 : 4.2), 0, -spot.dx * way * (i % 2 ? 6 : 4.2));
        }
        for (let n = 0; n < seconds * 60; n++) {
          for (const o of g.vehicles) o.driverInput?.(0, 0), o.step(DT / 2), o.step(DT / 2);
          g.time += DT;
          for (const s of men) s.update(DT / 2), s.update(DT / 2);
          draw(g, men);
          w.frame();
        }
        const { faults, seconds: t } = w.done();
        T.runs++;
        T.men += men.length;
        T.out += men.filter((s) => s.model.anim.mount?.clear || !s.vehicle).length;
        for (const f of faults) {
          if (!/man in a (wall|vehicle)/.test(f.measure)) continue;
          if (f.last < t - 0.2) T.during++;
          else (f.measure.endsWith('wall') ? T.endWall : T.endCar).push({ id, cm: Math.round(f.x), what: f.what, by: spot.what, doing: f.doing, at: [spot.x, spot.z].map((c) => +c.toFixed(1)) });
        }
        clear(g);
      }
    }
  } finally {
    b.close();
  }
  return T;
}

const LONG = ['m1_garand', 'mp34', 'bar_m1918a2', 'm1919a6', 'panzerschreck', 'kar98k_zf39'].filter((id) => WEAPONS[id]);
export async function lying({ each = 14 } = {}) {
  const b = await town(),
    g = b.game,
    rng = new RNG(17),
    { hf, collision } = g.world,
    hit = new RayHit();
  // Floors well above the ground, steps, and broken ground, with room to lie.
  const spots = { 'upper floor': [], stairs: [], 'broken ground': [], 'flat ground': [] };
  const room = (x, y, z, yaw) => [-1.1, -0.5, 0.2, 0.9].every((k) => {
    const px = x - Math.sin(yaw) * k,
      pz = z - Math.cos(yaw) * k;
    return !collision.query(px - 0.3, y + 0.3, pz - 0.3, px + 0.3, y + 0.9, pz + 0.3, [], FLAG_SOLID).some((o) => sphere(px, y + 0.62, pz, 0.28, o));
  });
  const floorAt = (x, z, from) => (collision.raycast(x, from, z, 0, -1, 0, 12, hit, FLAG_WALKABLE, false) && hit.t > 0.002 ? Math.max(from - hit.t, hf.getHeight(x, z)) : hf.getHeight(x, z));
  const all = collision.query(-700, -50, -700, 700, 90, 700, [], FLAG_WALKABLE).filter((o) => !o.owner);
  for (let tries = 0; tries < 200000 && Object.values(spots).some((l) => l.length < each); tries++) {
    const yaw = rng.next() * Math.PI * 2;
    let x = (rng.next() - 0.5) * 1000,
      z = (rng.next() - 0.5) * 1000,
      y = hf.getHeight(x, z),
      kind = '';
    if (tries % 4) {
      const o = all[Math.floor(rng.next() * all.length)];
      if (!o) continue;
      (x = o.cx + (rng.next() - 0.5) * o.hx), (z = o.cz + (rng.next() - 0.5) * o.hz);
      y = floorAt(x, z, o.cy + o.hy + 0.3);
      if (y < hf.getHeight(x, z) + 0.2) continue;
      const ends = [-1.2, -0.6, 0.5, 1].map((k) => floorAt(x - Math.sin(yaw) * k, z - Math.cos(yaw) * k, y + 0.7) - y);
      // (Level beside him too: across a flight of stairs it is level from his head to his feet.)
      const beside = [-0.6, 0.6].flatMap((r) => [-0.8, 0, 0.8].map((k) => floorAt(x + Math.cos(yaw) * r - Math.sin(yaw) * k, z - Math.sin(yaw) * r - Math.cos(yaw) * k, y + 0.7) - y));
      const flat = [...ends, ...beside].every((d) => Math.abs(d) < 0.03);
      if (flat && y > hf.getHeight(x, z) + 1) kind = 'upper floor';
      else if (!flat && ends.every((d) => Math.abs(d) < 0.8) && Math.max(...ends) - Math.min(...ends) > 0.3) kind = 'stairs';
    } else {
      const n = hf.getNormal(x, z, _p).y;
      if (g.world.waterLevelAt?.(x, z) > y) continue;
      kind = n < 0.94 && n > 0.75 ? 'broken ground' : n > 0.998 ? 'flat ground' : '';
      // (Bare ground: no plank or step on it.)
      if ([-1.2, -0.6, 0, 0.5, 1].some((k) => [-0.3, 0.3].some((o) => floorAt(x - Math.sin(yaw) * k + Math.cos(yaw) * o, z - Math.cos(yaw) * k - Math.sin(yaw) * o, y + 1) > hf.getHeight(x - Math.sin(yaw) * k + Math.cos(yaw) * o, z - Math.cos(yaw) * k - Math.sin(yaw) * o) + 0.02))) continue;
    }
    if (!kind || spots[kind].length >= each || !room(x, y, z, yaw)) continue;
    spots[kind].push({ x, y, z, yaw });
  }
  const out = {};
  try {
    for (const [kind, list] of Object.entries(spots)) {
      const R = (out[kind] = { places: list.length, gunOff: [], gunIn: 0, limbs: [], standing: [], sunk: [], through: [], each: [], worst: null });
      for (const [i, at] of list.entries()) {
        const id = LONG[i % LONG.length];
        const s = man(g, { army: i % 2 ? 'US' : 'GE', gun: id }, at.x, at.z);
        const w = new Watch(b, { every: 6, alike: true });
        const pose = (stance, aiming, seconds) => {
          Object.assign(s, { yaw: at.yaw, pitch: 0, aiming });
          Object.assign(s.body, { x: at.x, y: at.y, z: at.z, yaw: at.yaw, stance, targetStance: stance, stanceFrom: stance, moving: 0, onGround: true });
          for (let n = 0; n < 90; n++) (g.time += DT), draw(g, [s]);
          const from = w.t + 0.05;
          for (let n = 0; n < seconds * 60; n++) (g.time += DT), draw(g, [s]), w.frame();
          return w.faults.filter((f) => f.last > from);
        };
        const deepest = (faults, what) => Math.max(0, ...faults.filter((f) => what.test(f.measure)).map((f) => f.x));
        R.standing.push(deepest(pose(0, false, 0.3), /^limb/));
        w.men.clear();
        for (const aiming of [false, true]) {
          const late = pose(2, aiming, 0.5);
          R.gunIn = Math.max(R.gunIn, deepest(late, /^gun in the ground/));
          R.limbs.push(deepest(late, /^limb/));
          w.men.clear();
          // (Not aiming it lies across him: only how steep it is counts then.)
          const G = s.model.arms.G;
          _p.set(0, 0, -1).applyQuaternion(G.q).applyQuaternion(s.model.root.quaternion);
          const aside = Math.acos(Math.min(1, -(_p.x * Math.sin(at.yaw) + _p.z * Math.cos(at.yaw)) / Math.hypot(_p.x, _p.z))) * DEG,
            up = Math.asin(_p.y) * DEG,
            off = Math.max(aiming ? aside : 0, Math.abs(up));
          R.gunOff.push(off);
          if (off >= Math.max(...R.gunOff)) R.worst = { gun: id, up: Math.round(up), aside: Math.round(aside), aiming, at: [at.x, at.y, at.z].map((c) => +c.toFixed(1)), yaw: +at.yaw.toFixed(2) };
        }
        // Killed there.
        Object.assign(s, { alive: false, deathTime: 0, lastHitDir: { x: 0.6, y: 0, z: 0.8 }, lastHitZone: 'chest' });
        for (let n = 0; n < 180; n++) (g.time += DT), (s.deathTime += DT), draw(g, [s]);
        const Z = Object.fromEntries(s.model.getHitboxes([]).map((h) => [h.part, h]));
        R.sunk.push(at.y - (Z.pelvis.ay + Z.pelvis.by) / 2 + 0.1);
        // (Down the stairs or over the edge he may have gone, but not into what is there.)
        const P = Z.pelvis,
          px = (P.ax + P.bx) / 2,
          py = (P.ay + P.by) / 2,
          pz = (P.az + P.bz) / 2;
        const through = floorAt(px, pz, at.y + 0.45 + Math.hypot(px - at.x, pz - at.z)) - py + 0.1;
        R.through.push(through);
        R.each.push({ gun: id, at: [at.x, at.y, at.z].map((c) => +c.toFixed(1)), yaw: +at.yaw.toFixed(2), standing: Math.round(R.standing.at(-1)), lying: R.limbs.slice(-2).map(Math.round), gunOff: R.gunOff.slice(-2).map(Math.round), lower: Math.round(100 * R.sunk.at(-1)), inIt: Math.round(100 * through), went: +Math.hypot(px - at.x, pz - at.z).toFixed(1) });
        clear(g);
      }
    }
  } finally {
    b.close();
  }
  return out;
}

export async function loose({ ids = WEAPON_IDS } = {}) {
  const { vm, cam, atm, still } = await ownArms();
  const T = { guns: 0, cuts: 0, left: [] };
  const other = WEAPONS.m1911 ? 'm1911' : Object.keys(WEAPONS).find((k) => WEAPONS[k].type === 'pistol');
  const shown = (gun) => {
    const L = gun.loose;
    return L?.root.visible && L.root.parent ? Object.entries(L.items).filter(([, p]) => p.visible).map(([k]) => k) : [];
  };
  for (const id of ids) {
    const [name, model = 'code'] = id.split(':'),
      def = WEAPONS[name];
    vm.garandModel = model;
    vm.stopAction();
    vm.setWeapon(def, atm);
    if (!vm.gun?.loose) continue;
    T.guns++;
    const make = () => {
      const w = new Weapon(def);
      Object.assign(w, { mag: 0, chambered: false, boltBack: false, boltLocked: !!def.holdOpen && !def.openBolt });
      return w;
    };
    let whole = 0;
    for (const w = make(); (w.startReload(), w.state === 'reloading') && whole < 12; ) for (; w.state === 'reloading' && whole < 12; whole += DT) w.update(DT);
    for (const cut of ['weapon change', 'sprint', 'vehicle', 'death'])
      for (let at = 0.05; at < Math.min(whole, 12); at += 0.12) {
        vm.stopAction();
        vm.setWeapon(def, atm);
        const w = make(),
          gun = vm.gun;
        let ctx = { ...still };
        const run = (seconds, seen) => {
          for (let t = 0; t < seconds; t += DT) {
            if (ctx) {
              w.update(DT);
              for (const e of w.takeEvents()) e.type === 'step' ? vm.playStep(e.name, e.t) : e.type === 'reloadCancel' && vm.stopAction();
              vm.update(DT, cam, { ...ctx, boltLocked: !!w.boltLocked, emptyTube: def.type === 'launcher' && w.loaded === 0 && w.state !== 'reloading' });
            }
            seen?.(t);
          }
        };
        run(0.2);
        w.startReload();
        run(at);
        if (w.state !== 'reloading') continue;
        T.cuts++;
        // What the game does then (player.js: _requestSwitch, _tryEnterVehicle, render).
        if (cut === 'weapon change') w.cancelReload(), vm.setWeapon(WEAPONS[other], atm), run(0.5), vm.setWeapon(def, atm);
        else if (cut === 'sprint') ctx.sprinting = true;
        else if (cut === 'vehicle') w.cancelReload(), (ctx = null), run(1), (ctx = { ...still });
        else (ctx = null), run(1), (ctx = { ...still }), w.fill(), vm.setWeapon(def, atm); // (the same gun again when he comes back: Soldier.revive, PlayerController._equip)
        let left = 0,
          what = [];
        run(1.5, () => {
          // (A reload that goes on, or a round being pushed home first, may show them.)
          if (w.state !== 'reloading' && shown(gun).length) (left += DT), (what = shown(gun));
        });
        if (left > 0.05) T.left.push({ id, cut, at: +at.toFixed(2), seconds: +left.toFixed(2), what });
      }
  }
  return T;
}

const worst = (l) => (l.length ? Math.max(...l) : 0);
export async function all({ list = false, which = ['out', 'thrown', 'lying', 'loose'] } = {}) {
  const lines = [];
  if (which.includes('out')) {
    const T = await out();
    lines.push(`Getting out by a wall: ${T.men} men; put in a wall ${T.inWall.length} (worst ${worst(T.inWall.map((f) => f.cm))} cm), through one ${T.through}, on the roof ${T.roof}; shoved more than 12 cm in one step ${T.shoved.length} (off a machine that takes up the place itself; worst ${worst(T.shoved.map((f) => f.cm))} cm); still in a wall a second later ${T.stuck.length}.`);
    if (list) for (const f of [...T.inWall, ...T.stuck].sort((a, b) => b.cm - a.cm).slice(0, 60)) lines.push('   ' + JSON.stringify(f));
  }
  if (which.includes('thrown')) {
    const T = await thrown();
    lines.push(`\nThrown by a wall, a tree or another vehicle: ${T.runs} times, ${T.men} men, ${T.out} of them out of it. At the end ${T.endWall.length} places in a wall or a tree (worst ${worst(T.endWall.map((f) => f.cm))} cm), ${T.endCar.length} in a vehicle (worst ${worst(T.endCar.map((f) => f.cm))} cm); on the way ${T.during} more.`);
    if (list) for (const f of [...T.endWall, ...T.endCar].sort((a, b) => b.cm - a.cm)) lines.push('   ' + JSON.stringify(f));
  }
  if (which.includes('lying'))
    for (const [kind, R] of Object.entries(await lying())) {
      lines.push(`Lying, ${kind}: ${R.places} places; gun off where he looks by at most ${worst(R.gunOff).toFixed(0)} deg (half over ${[...R.gunOff].sort((a, b) => a - b)[R.gunOff.length >> 1]?.toFixed(0)}), ${R.gunIn.toFixed(0)} cm in what he lies on, a limb at most ${worst(R.limbs).toFixed(0)} cm in it (in ${R.limbs.filter((x) => x).length} of ${R.limbs.length}); standing there, a limb at most ${worst(R.standing).toFixed(0)} cm in it (in ${R.standing.filter((x) => x).length} of ${R.standing.length}); killed there, his hips end at most ${(100 * worst(R.sunk)).toFixed(0)} cm lower and ${(100 * worst(R.through)).toFixed(0)} cm in what is there (${R.through.filter((x) => x > 0.3).length} men fell through). Worst gun: ${JSON.stringify(R.worst)}`);
      if (list) for (const e of R.each) lines.push('   ' + JSON.stringify(e));
    }
  if (which.includes('loose')) {
    const T = await loose();
    lines.push(`Reloads cut short: ${T.guns} guns with something loose, ${T.cuts} cuts; still to be seen afterwards in ${T.left.length}${T.left.length ? ` (${Object.entries(T.left.reduce((m, f) => ((m[f.cut] = Math.max(m[f.cut] || 0, f.seconds)), m), {})).map(([k, x]) => `${k}: up to ${x} s`).join(', ')})` : ''}. (Sprinting does not cut a reload: it goes on.)`);
    if (list) for (const f of T.left.slice(0, 60)) lines.push('   ' + JSON.stringify(f));
  }
  return lines;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2),
    which = a.filter((x) => !x.startsWith('--'));
  for (const text of await all({ list: a.includes('--list'), ...(which.length && { which }) })) console.log(text);
  process.exit(0);
}
