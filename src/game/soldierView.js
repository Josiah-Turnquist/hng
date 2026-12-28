// The visible soldier: a skinned, procedurally animated model that follows the
// soldier's body and actions (walking, stances, aiming, reloading, bolt work,
// seated in a jeep, riding a bicycle or motorcycle, ragdoll on death). Its posed
// skeleton also provides the bullet hit zones. The uniform and kit follow the
// soldier's army, class and primary weapon; three levels of detail by distance.
import { SoldierModel, OUTFIT_TOOK, Took, LODS } from '../actors/soldierModel.js';
import { Room } from '../actors/soldierRoom.js';
import { FLAG_SOLID } from '../physics/collision.js';
import { stanceNow } from '../actors/body.js';
import { roleOf, carryOf, carryKey } from '../actors/soldierKit.js';
import { looseKit } from '../actors/soldierReload.js';
import { weaponInfo } from '../actors/soldierArms.js';
import { B } from '../actors/soldierRig.js';
import { buildGun, gunLodForDistance, MODELS } from '../weapons/models/index.js';
import { makeGunMaterials } from '../weapons/models/kit.js';
import { doingOf, poseOf, watchHits, struck, REPAIR, RELOAD, THROW } from '../net/doing.js';
import { flinch } from '../actors/soldierFlinch.js';
import { hasGrenade } from './throwing.js';
import { setSoldierShade } from '../actors/soldierMaterials.js';
import { ShaderChunk } from 'three';
import { addPatch, after } from '../render/materialPatch.js';
import { FootShade } from './footShade.js';
import { Sitting, gunOnBack } from '../vehicles/carSeats.js';
import { Underfoot } from './underfoot.js';
import { Mount } from '../vehicles/mount.js';

const KIND = {
  rifle: 'rifle',
  semi: 'rifle',
  sniper: 'rifle',
  assault: 'rifle',
  carbine: 'rifle',
  atRifle: 'rifle',
  smg: 'smg',
  lmg: 'lmg',
  pistol: 'pistol',
  revolver: 'pistol',
  launcher: 'launcher',
  grenade: 'grenade',
  melee: 'melee',
  binoculars: 'binoculars',
  // Kits and the wrench are carried in the hand like a grenade.
  firstaid: 'grenade',
  medkit: 'grenade',
  wrench: 'grenade',
};

// The primary weapon decides the ammunition pouches on the belt.

const gunMats = new WeakMap();

// The materials for guns seen in the world (shared by every soldier's guns and
// thrown grenades).
export function worldGunMaterials(game) {
  const tex = game.world.textures;
  let mats = gunMats.get(tex);
  if (!mats) {
    gunMats.set(tex, (mats = makeGunMaterials(tex)));
    for (const m of new Set(Object.values(mats))) if (m.isMeshStandardMaterial) outdoors(m);
  }
  return mats;
}

// A gun out in the world. Its steel mirrors the bright sky only where it faces
// up; its sides and underneath mirror the ground, which is dark and no color
// much (all sky, the whole gun shone blue). Under trees there is less sky still.
// And, as on the soldiers, which way it faces is read inside each triangle, so
// that thin parts do not sparkle.
const guns = { value: 0 }; // how much of the sky the trees keep off, where the camera is
function outdoors(m) {
  addPatch(m, 'gun-outdoors', (sh) => {
    sh.uniforms.uGunShade = guns;
    const inside = (n) => ShaderChunk[n].replaceAll('varying ', 'centroid varying ');
    sh.vertexShader = sh.vertexShader.replace('#include <normal_pars_vertex>', inside('normal_pars_vertex'));
    sh.fragmentShader = after(
      after(sh.fragmentShader.replace('#include <normal_pars_fragment>', inside('normal_pars_fragment')), '#include <common>', 'uniform float uGunShade;'),
      '#include <aomap_fragment>',
      `{
  float gUp = smoothstep( - 0.7, 0.9, inverseTransformDirection( normal, viewMatrix ).y ) * ( 1.0 - uGunShade );
  float gGrey = dot( reflectedLight.indirectSpecular, vec3( 0.3, 0.59, 0.11 ) );
  reflectedLight.indirectSpecular = mix( vec3( 1.03, 1.0, 0.94 ) * gGrey, reflectedLight.indirectSpecular, 0.5 * gUp ) * ( 0.3 + 0.7 * gUp );
  reflectedLight.indirectDiffuse *= 1.0 - uGunShade;
}`,
    );
  });
}

// What shows on a soldier of what he carries now (soldierKit.js carryOf): his
// loadout, less the grenades once the last is thrown or is in his hand to be thrown.
const left = (s, w) => w.loaded + (w.spareMags?.length || 0) - (throws(s) || s.weapon === w ? 1 : 0);
export const carried = (s) => carryOf((s.weapons || []).map((w) => (w && !(w.def.type === 'grenade' && left(s, w) <= 0) ? w.def : null)));
// How a soldier looks: the player like his soldier on the Heroes screen (face and uniform).
function lookOf(game, s) {
  const look = s.look ?? (s.isPlayer ? game.opts?.soldier : null);
  return { seed: look?.seed ?? s.id * 7919 + 13, variant: look?.variant, camo: look?.camo, cls: s.cls, role: roleOf(s.weapons?.[0]?.def) };
}
// The player's first-person arms wear the same sleeves, cuffs and hands (weapons/viewmodel.js setOutfit).
export function armsLook(game, s) {
  const { seed, variant, camo, cls, role } = lookOf(game, s);
  return { faction: s.faction, cls, seed, role, variant, camo: camo || null };
}

export function attachSoldierModel(game, s) {
  const tex = game.world.textures;
  const running = !!game.loop?.running;
  let model;
  try {
    // (Come into a battle already going on: he is built a level of detail at a
    // time, the plainest now and the others over the next frames: soldierWork.)
    model = new SoldierModel(s.faction, tex, { ...lookOf(game, s), lod: running ? LODS - 1 : 0, carry: carried(s) });
    // Build every level of detail now so none is first built mid-battle.
    if (!running) model.prepareLods();
  } catch (e) {
    console.warn('Soldier model failed', e);
    return null;
  }
  const under = new Underfoot(game.world);
  model.setGround((x, z) => under.at(x, z));
  // (And the walls, banks and trees round him, for his gun to stay out of.)
  const { collision } = game.world;
  if (collision) model.setRoom(new Room((x0, y0, z0, x1, y1, z1, list) => collision.query(x0, y0, z0, x1, y1, z1, list, FLAG_SOLID)));
  game.world.add(model.root);
  s.model = model;
  watchHits(game);
  footShade(game.world); // (made before the battle starts, with everything else)
  s.view = { under, gunId: null, gunLod: 1, guns: new Map(), recoil: 0, lod: model.lod, deathSeen: false, ride: {}, stanceAt: null, stanceFrom: 0, stanceV: 0, turn: 0, turnV: 0, stepY: null, stepX: 0, stepZ: 0, lag: 0, lagV: 0, carryT: 0, carryKey: carryKey(model.carry), whole: !running, d: Infinity };
  setSoldierWeapon(game, s);
  if (s.isPlayer) game.player?.viewmodel?.setOutfit?.(armsLook(game, s));
  return model;
}

// Level of detail switching distances (m): full detail up close, a lighter model
// in the middle distance, a very cheap one far away. The quality settings scale
// them (soldierLod if a preset defines it, else the general detail level).
function lodDistances(game) {
  const q = game.world.quality || {};
  if (Array.isArray(q.soldierLodDistance)) return q.soldierLodDistance;
  const k = q.soldierLod ?? Math.min(1.3, Math.max(0.6, q.terrainLod ?? 1));
  return [16 * k, 50 * k];
}

const modelOf = (w) => (MODELS[w.def.model] ? w.def.model : w.def.id);
// A copy of a gun, timed the first time it is built.
const GUN_TOOK = new Took(8);
const known = new WeakMap(); // the guns built so far, per world
const gunsOf = (world) => known.get(world) || known.set(world, new Set()).get(world);
function builtGun(game, id, lod) {
  const t = performance.now();
  const gun = buildGun(id, worldGunMaterials(game), { lod });
  // (And the clip or the rounds others see go into it, once for all of its kind.)
  const loose = lod === 1 && looseKit(gun, worldGunMaterials(game));
  if (loose) game.world.shadows.prepare(loose);
  const have = gunsOf(game.world);
  if (!have.has(`${id}@${lod}`)) {
    have.add(`${id}@${lod}`);
    GUN_TOOK.add(performance.now() - t);
  }
  return gun;
}

const throws = (s) => (s.puppet ? s.doing?.kind === THROW : !!s.throwing);

// Put the soldier's current weapon in its hands. Guns are built once per soldier
// and level of detail (copies share their geometry); dist (m from the camera)
// picks the detail: the lighter gun beyond GUN_LOD2_DISTANCE, with a 10% band
// so it doesn't flicker at the boundary. The anchors are the same at every level.
export function setSoldierWeapon(game, s, dist = 0) {
  const m = s.model;
  if (!m) return;
  // (His last grenade thrown, his hand is empty until he takes something else in it.)
  const w = s.weapon?.def.type === 'grenade' && !hasGrenade(s.weapon) && !throws(s) ? null : s.weapon;
  // (Its model as fitted: a scope upgrade puts the rifle in its mount with the scope on it, as in his own hands.)
  const id = w ? modelOf(w) : null;
  const lod = gunLodForDistance(s.view.gunLod === 2 ? dist * 1.1 : dist / 1.1);
  const key = id && MODELS[id] ? `${id}@${lod}` : id;
  if (s.view.gunId === key) return;
  s.view.gunId = key;
  if (!id || !MODELS[id]) {
    m.setWeapon(null, w ? KIND[w.def.type] || 'rifle' : 'none');
    return;
  }
  s.view.gunLod = lod;
  let gun = s.view.guns.get(key);
  if (!gun) {
    gun = builtGun(game, id, lod);
    game.world.shadows.prepare(gun.root);
    s.view.guns.set(key, gun);
  }
  m.setWeapon(gun, KIND[w.def.type] || 'rifle');
}

// He throws a grenade with another weapon in his hands (every soldier the game
// moves does): the grenade is in his fist until it flies. Only near by, and
// nothing else is then drawn in his hands but his weapon (as with a clip).
export function grenadeInFist(game, s, st) {
  const m = s.model,
    V = s.view;
  const w = m.arms && st.action === 'throw' && st.alive && st.actionT > FROM_BELT && !m.arms.released && m.arms.near && m.weaponKind !== 'grenade' ? s.throwing?.w || (s.weapons || []).find((x) => x?.def.type === 'grenade') : null;
  const id = w && modelOf(w.def ? w : { def: w });
  if (V.fist && V.fist.id !== id) V.fist.root.visible = false;
  if (!id || !MODELS[id]) return;
  if (V.fist?.id !== id) {
    // (Not the one he has when it is his weapon: that one is laid in his hand by his model.)
    const key = `${id}@fist`;
    let gun = V.guns.get(key);
    if (!gun) {
      gun = builtGun(game, id, 1);
      game.world.shadows.prepare(gun.root);
      V.guns.set(key, gun);
    }
    const info = weaponInfo(gun.root, 'grenade');
    V.fist = { id, root: gun.root, q: info.qHG, p: info.tHG };
  }
  const { root, q, p } = V.fist;
  const hand = m.bones[B.handR];
  if (root.parent !== hand) hand.add(root);
  root.visible = true;
  root.quaternion.copy(q);
  root.position.copy(p);
}
const FROM_BELT = 0.1; // (of the throw: his hand has it by then)

const _doing = {};
const _state = {
  stance: 0,
  stanceBlend: 0,
  speed: 0,
  localVelX: 0,
  localVelZ: 0,
  sprinting: false,
  water: 0,
  onGround: true,
  yaw: 0,
  aimPitch: 0,
  aimYawOffset: 0,
  aiming: false,
  lean: 0,
  recoil: 0,
  action: null,
  actionT: 0,
  alive: true,
  deathT: 0,
  hitDir: null,
  seated: false,
};

// How much of a wood stands over a point: 0 in the open .. 1 among the trees.
// (The map's own number for it is over 0 in a wood, from a little at its edge,
// and well under 0 in the open: used as it was, it made every man in a village
// a third brighter than the street he stood in, and hardly darker in a wood.)
function underTrees(game, x, z) {
  const f = game.world.vegetation?.site?.forest(x, z) ?? 0;
  const t = Math.min(1, Math.max(0, (f + 0.02) / 0.16));
  return t * t * (3 - 2 * t);
}

// How much the view is magnified over the normal field of view (1 unless
// looking through a scope or zoomed sights).
const DEG = Math.PI / 180;
export function viewZoom(game) {
  const base = game.player?.baseFov ?? game.camera.fov;
  return Math.max(1, Math.tan((base * DEG) / 2) / Math.tan((game.camera.fov * DEG) / 2));
}

// The soft dark on the ground under every soldier of a world (footShade.js).
const shades = new WeakMap();
function footShade(world) {
  let f = shades.get(world);
  if (!f) shades.set(world, (f = new FootShade(world)));
  return f;
}

// A man who thinks better of lying down or getting up half way stops at once and
// starts back (actors/body.js turnStance): his knees leapt. He is drawn going on
// a little the way he was going first: by how much of a stance just now.
const TURN_PACE = 15; // 1/s
export function turnLag(v, b, dt) {
  const now = stanceNow(b),
    was = v.stanceAt,
    off = b.turnedBack && b.stanceFrom !== v.stanceFrom;
  v.stanceAt = now;
  v.stanceFrom = b.stanceFrom;
  if (was == null || !(dt > 0) || Math.abs(now - was) > 0.3) return (v.stanceV = v.turn = v.turnV = 0);
  const pace = (now - was) / dt;
  if (off) v.turnV += v.stanceV - pace;
  v.stanceV = pace;
  if (v.turn === 0 && v.turnV === 0) return 0;
  const e = Math.exp(-TURN_PACE * dt),
    k = v.turnV + TURN_PACE * v.turn;
  v.turn = (v.turn + k * dt) * e;
  v.turnV = (v.turnV - TURN_PACE * k * dt) * e;
  if (Math.abs(v.turn) < 1e-3 && Math.abs(v.turnV) < 0.02) v.turn = v.turnV = 0;
  return Math.max(-now, Math.min(2 - now, v.turn));
}

// Up or down a step the game lifts a man all at once (actors/body.js), 18 cm on a
// stair. He is drawn going up it in a good tenth of a second: how far over
// (or, under 0, under) his real place he is drawn just now (m). The player's own
// view and where anyone really is have nothing to do with it.
const STEP_MOST = 0.5, // more at once is no step: he was put somewhere else
  STEP_PACE = 24; // 1/s
export function stepLag(v, b, dt, on) {
  const was = v.stepY,
    x = v.stepX,
    z = v.stepZ;
  (v.stepY = b.y), (v.stepX = b.x), (v.stepZ = b.z);
  if (was == null || !on || !(dt > 0)) return (v.lag = v.lagV = 0);
  // (What a slope as steep as stairs, or a jump, does in a frame is no step.)
  const up = b.y - was,
    far = Math.hypot(b.x - x, b.z - z);
  if (Math.abs(up) > STEP_MOST || far > 1) return (v.lag = v.lagV = 0);
  if (Math.abs(up) > 0.03 + far + Math.abs(b.vy) * dt) v.lag -= up;
  if (v.lag === 0) return 0;
  // (It gathers speed and loses it, as his own legs would lift him.)
  const w = STEP_PACE,
    e = Math.exp(-w * dt),
    k = v.lagV + w * v.lag;
  v.lag = (v.lag + k * dt) * e;
  v.lagV = (v.lagV - w * k * dt) * e;
  if (Math.abs(v.lag) < 5e-4 && Math.abs(v.lagV) < 5e-3) v.lag = v.lagV = 0;
  return (v.lag = Math.max(-STEP_MOST, Math.min(STEP_MOST, v.lag)));
}

// Another player's soldier faces where his mouse has just thrown him: half way
// round between two pictures. He is drawn turning no faster than a man can spin
// on his heel, and slowing as he gets there: how far behind where he really faces
// he is drawn just now (radians). Any turn slower than that is drawn as it is, so a
// computer's soldier (5 a second at most) never lags. Only the picture: nothing
// about where he aims or is hit goes by it.
const SPIN_MOST = 14, // radians a second
  SPIN_SLOWS = 200; // radians a second, each second
export function spinLag(v, b, dt, on) {
  const was = v.spinAt;
  v.spinAt = b.yaw;
  // (Put somewhere else, or out of a seat: he faces as he does there.)
  if (was == null || !on || !(dt > 0) || v.stepY == null || Math.abs(b.x - v.stepX) + Math.abs(b.z - v.stepZ) > 1) return (v.spin = 0);
  const turned = b.yaw - was;
  if (!v.spin && Math.abs(turned) <= SPIN_MOST * dt) return 0;
  const off = (v.spin || 0) - Math.atan2(Math.sin(turned), Math.cos(turned));
  const lag = Math.atan2(Math.sin(off), Math.cos(off)),
    far = Math.abs(lag);
  const left = far - Math.min(SPIN_MOST, Math.sqrt(2 * SPIN_SLOWS * far)) * dt;
  return (v.spin = left > 1e-3 ? Math.sign(lag) * left : 0);
}

// The dead men lying where one more falls (their models).
const _fallen = [];
function fallenBy(game, s, at) {
  _fallen.length = 0;
  for (const o of game.soldiers) {
    if (o === s || o.alive || !o.model?.ragdoll?.active || !o.model.root.visible || !(o.deathTime > s.deathTime || (o.deathTime === s.deathTime && o.id < s.id))) continue;
    const p = o.model.root.position;
    if ((p.x - at.x) ** 2 + (p.z - at.z) ** 2 < 12 && Math.abs(p.y - at.y) < 2) _fallen.push(o.model);
  }
  return _fallen;
}

// Per rendered frame.
export function updateSoldierView(game, s, dt, camPos, firstPersonPlayer) {
  const m = s.model;
  if (!m) return;
  const hit = s.struck ?? null;
  s.struck = null;
  const b = s.body;
  // Getting in and out, and killed in his seat (until he is out of it he is posed
  // as if he still sat there).
  const mount = (m.anim.mount ??= new Mount(m));
  mount.watch(s, dt);
  // (Thrown out of a car that rolled over he is on the ground beside it, though
  // the game has him in his seat.)
  const clear = mount.clear;
  const v = clear ? null : s.vehicle || mount.dying?.v,
    seat = mount.dying ? mount.dying.seat : s.seat,
    alive = s.alive || !!mount.dying;
  // Hidden: the player's own body in first person, and crews inside tanks.
  const hidden = mount.inside || (s.isPlayer && firstPersonPlayer && !s.vehicle && !v && s.alive) || (v && v.def.kind === 'tracked') || (!s.alive && s.deathTime > 90);
  m.root.visible = !hidden;
  // A hidden model isn't posed, so its skeleton can't stand in for the soldier's
  // hit zones (hitboxes.js builds them from his body instead).
  m.poseValid = !(hidden && s.alive);
  if (hidden) footShade(game.world).add(null);
  if (hidden && s.alive) return mount.forget();
  // The gear on him follows what he carries: looked at twice a second (a
  // thrown grenade, a weapon picked up or put back at a crate).
  const threw = throws(s);
  if (threw !== s.view.threw) (s.view.threw = threw), (s.view.carryT = 0);
  if (s.alive && (s.view.carryT -= dt) <= 0) {
    s.view.carryT = 0.5;
    s.view.wood = underTrees(game, b.x, b.z);
    guns.value = 0.45 * underTrees(game, camPos.x, camPos.z);
    const c = carried(s);
    const k = carryKey(c);
    if (k !== s.view.carryKey) {
      s.view.carryKey = k;
      m.setCarry(c, { later: true });
    }
  }
  // Under the trees of a wood less of the sky reaches him (the sun's shadows
  // are drawn; this is the light from all round, which has none), easing in and
  // out as he walks: without it he shone against the dark between the trunks.
  s.view.shade ??= 0.5 * (s.view.wood ?? 0);
  s.view.shade += (0.5 * (s.view.wood ?? 0) - s.view.shade) * Math.min(1, dt * 1.5);
  setSoldierShade(m.skeleton, s.view.shade);
  const st = _state;
  const smooth = (t) => t * t * (3 - 2 * t);
  st.stance = b.targetStance;
  st.stanceBlend = stanceNow(b) + (s.isPlayer ? 0 : turnLag(s.view, b, dt));
  const yaw = b.yaw + (!s.puppet ? 0 : !alive ? s.view.spin || 0 : spinLag(s.view, b, dt, !v && !clear && mount.t >= mount.T));
  const fx = -Math.sin(yaw),
    fz = -Math.cos(yaw);
  const rx = Math.cos(yaw),
    rz = -Math.sin(yaw);
  st.localVelX = b.vx * rx + b.vz * rz;
  st.localVelZ = -(b.vx * fx + b.vz * fz);
  st.speed = Math.hypot(b.vx, b.vz);
  st.sprinting = b.sprinting;
  // How deep he stands in the river (a player online is told only where he is, not that).
  st.water = v ? 0 : s.puppet ? Math.max(0, (game.world.waterLevelAt?.(b.x, b.z) ?? -1e9) - b.y) : b.inWater || 0;
  st.onGround = b.onGround || !!v;
  st.yaw = yaw;
  st.aimPitch = s.pitch;
  st.aimYawOffset = 0;
  st.aiming = s.aiming && !s.vehicle;
  st.lean = b.lean;
  if (clear) {
    // (Down on one knee there, and out of its way if it rolls at him.)
    clear.low = Math.max(0, Math.min(1, (clear.low ?? 1) + (clear.up ? -4 : 4) * dt));
    st.stance = clear.up ? 0 : 1;
    st.stanceBlend = smooth(clear.low);
    st.yaw = clear.yaw;
    const c = Math.cos(st.yaw),
      n = Math.sin(st.yaw);
    st.localVelX = clear.vel.x * c - clear.vel.z * n;
    st.localVelZ = clear.vel.x * n + clear.vel.z * c;
    st.speed = Math.hypot(clear.vel.x, clear.vel.z);
    st.sprinting = false;
    st.onGround = true;
    st.aimPitch = st.lean = 0;
  }
  s.view.recoil = Math.max(0, s.view.recoil - dt * 6);
  st.recoil = s.view.recoil;
  st.alive = alive;
  st.deathT = alive ? 0 : s.deathTime;
  st.hitDir = s.lastHitDir ? { x: -s.lastHitDir.x, z: -s.lastHitDir.z } : null;
  st.seated = !!v;
  // Bicycles and motorcycles pose their riders (saddle, grips, pedals, lean).
  st.ride = v?.riderPose && alive ? v.riderPose(seat, s.view.ride) : null;
  // A close-combat weapon's carry and blow (soldierArms.js).
  const md = s.weapon?.def;
  st.meleeStyle = md?.type === 'melee' ? md.style : null;
  st.meleeHit = md?.type === 'melee' ? md.attack.hit / md.attack.period : 0;
  if (st.ride) {
    st.seated = false;
    st.ride.arms = m.arms;
  }
  // In a car: as that seat has him (vehicles/carSeats.js).
  const sit = v && !st.ride && alive ? (s.view.sit ??= new Sitting()) : null;
  const carry = v && s.weapon ? modelOf(s.weapon) : null;
  if (sit) sit.gun = carry;
  if (st.ride) {
    const V = s.view;
    if (V.slungOf !== carry || V.slungBy !== st.ride.who) (V.slungOf = carry), (V.slungBy = st.ride.who), (V.slung = carry && gunOnBack(st.ride.who, carry));
    st.ride.slung = V.slung;
  }
  st.sit = sit?.take(v, seat) ? sit : null;
  // Actions: what he is doing with his hands (net/doing.js). Online, another
  // man's is as the server has it (net/online.js).
  const w = s.weapon;
  st.action = null;
  st.actionT = 0;
  let doing = s.puppet ? s.doing : doingOf(s, _doing);
  // (Sitting down with a reload or the bolt half done, he does not go on with it
  // before he is out again: his hands are not held up at it all the way. As
  // doingOf has it; another man online is seen in his seat a moment before that comes.)
  if (v && doing?.kind >= RELOAD) doing = null;
  if (v && seat === 0 && !st.ride && !(doing?.kind <= REPAIR)) st.action = 'use'; // (at the wheel, unless he sees to a wound)
  else if (doing) poseOf(doing, st);
  let onFoot = false;
  // Placement: at the feet, on the saddle (the root is then the hip point), or
  // on the seat.
  if (st.ride) {
    m.root.position.copy(st.ride.hip);
    st.yaw = st.ride.yaw;
  } else if (st.sit) {
    // (He pitches and rolls with the car.)
    sit.arms = m.arms;
    sit.busy = !!st.action && !(seat === 0 && st.action === 'use');
    m.root.position.copy(sit.at);
    m.root.quaternion.copy(sit.q);
    st.yaw = undefined;
    st.aimPitch = 0;
  } else if (v) {
    const p = v.seatPos(seat, m.root.position, 'hip');
    m.root.position.copy(p);
    const f = v.forward;
    st.yaw = Math.atan2(-f.x, -f.z);
  } else if (mount.fell) mount.falls(st);
  else if (clear) m.root.position.copy(clear.at);
  else {
    onFoot = true;
    m.root.position.set(b.x, b.y + stepLag(s.view, b, dt, !s.isPlayer), b.z);
  }
  if (!onFoot) s.view.stepY = null;
  if (!st.sit && s.view.tilted && !mount.fell) {
    m.root.rotation.set(0, st.yaw, 0); // (out of the car: upright again)
    m.anim.prevYaw = null;
  }
  s.view.tilted = !!st.sit || mount.t < mount.T || !!mount.dying;
  // Detail by how big he looks, with a little hysteresis so it doesn't flicker:
  // through a scope's magnification he is as near as he looks. (Picked by the
  // bare distance, a man 150 m off seen through a 4x scope kept the far,
  // stripped-down gun, its thin parts gone.)
  const d = (s.view.d = m.root.position.distanceTo(camPos) / viewZoom(game));
  setSoldierWeapon(game, s, d);
  // A fired launcher's tube stays empty until it's reloaded.
  const gun = s.view.guns.get(s.view.gunId);
  if (gun && (gun.parts.rocket || gun.parts.warhead)) {
    const loading = s.puppet ? s.doing?.kind === RELOAD : w?.state === 'reloading';
    const empty = w?.def.type === 'launcher' && w.loaded === 0 && !loading;
    for (const r of [gun.parts.rocket, gun.parts.warhead]) if (r) r.visible = !empty;
  }
  const [d0, d1] = lodDistances(game);
  const cur = s.view.lod;
  const h = cur === 0 ? 1.1 : 1.0;
  const h1 = cur <= 1 ? 1.1 : 1.0;
  const lod = d > d1 * h1 ? 2 : d > d0 * h ? 1 : 0;
  if (lod !== cur) {
    s.view.lod = lod;
    m.setLod(lod);
  }
  if (hit !== null && alive) flinch(m, struck(hit));
  // What he stands, kneels or lies on, or falls on (on a saddle his root is at
  // his hips; a car or a tank counts only for a man on his feet, who may be on it).
  const at = m.root.position;
  if (!st.sit) s.view.under?.near(at.x, onFoot ? b.y : at.y - (st.ride ? 0.9 : 0), at.z, !alive, alive && !v && !clear && !(mount.t < mount.T));
  // (And what he falls against: walls and trees, and the dead who lay there before him.)
  st.walls = st.fallen = null;
  if (!alive && !(m.ragdoll?.active && m.ragdoll.asleep)) {
    st.walls = s.view.under?.walls;
    st.fallen = fallenBy(game, s, at);
  }
  m.anim.steps = onFoot && !s.isPlayer && !!s.view.under?.boxes.length;
  if (m.arms) m.arms.near = lod === 0; // (the clip or round in his hand is only shown that near)
  m.update(dt, st);
  if (st.action === 'throw' || s.view.fist) grenadeInFist(game, s, st);
  // (The flash of a shot he has just fired, at the muzzle as it is now.)
  if (!v && s.view.recoil > 0.5 && game.effects?.flashes?.length) game.effects.flashAt(s, m.eyeWorld, m.muzzleWorld, m.aimDir);
  if (!hidden) footShade(game.world).add(v ? null : s, d);
  // His gun was dropped (it lies on the ground as a pickup): not in the dead hands.
  if (!s.alive && s.gunDropped && m.gun) m.gun.visible = false;
}

// What is left to build for the soldiers, one piece at a time, once a frame is drawn:
//   the other levels of detail of a man who came into a battle already going
//     on, one a frame (all of him in one frame stopped the picture for longer)
//   the gear of a man who no longer carries what he set out with, and the guns
//     the soldiers carry that have not been in anyone's hands yet: only in
//     frames with the time to spare. Until then he keeps what he wears.
// (Few men ever need the first: his last grenade is too small to show from 16 m
// or so. Building every man a second outfit before the battle, in case, took a
// quarter of the time his soldiers took, and 37 MB.)
// spent: how long this frame has taken so far; frame: the time from the last
// one to it (ms). Time to spare: the piece fits in before the next frame is
// due, or before a sixtieth of a second is up (a thirtieth while the player is
// down and has nothing to aim at; and with the game paused there is no hurry).
let usual = 1000 / 60,
  gunLook = 0;
export function soldierWork(game, spent, frame) {
  usual += (Math.min(frame, 100) - usual) * 0.1;
  for (const x of OUTFIT_TOOK) x.forget();
  GUN_TOOK.forget();
  const down = game.player?.soldier?.alive === false;
  const spare = game.paused ? Infinity : Math.max(1000 / (down ? 30 : 60), Math.min(frame, usual)) - spent;
  // (Further off than this it will not show soon.)
  const reach = lodDistances(game)[0] * 2.5;
  let near = null;
  for (const s of game.soldiers) {
    const m = s.model,
      v = s.view;
    if (!m) continue;
    if (!v.whole) {
      const l = m.missing();
      if (l >= 0) return m.finish(l), true;
      v.whole = true;
    }
    if (m.behind >= 0 && (v.d < reach || m.behind === v.lod) && !(near?.view.d <= v.d)) near = s;
  }
  if (near && spare > OUTFIT_TOOK[near.model.behind].most) return near.model.finish(near.model.behind), true;
  if (spare < GUN_TOOK.most || (gunLook -= frame / 1000) > 0) return false;
  const have = gunsOf(game.world);
  for (const s of game.soldiers)
    for (const w of s.weapons)
      for (const lod of [1, 2]) {
        const id = w && modelOf(w);
        if (!id || !MODELS[id] || have.has(`${id}@${lod}`)) continue;
        builtGun(game, id, lod);
        return true;
      }
  gunLook = 1; // (none left: looked at again in a second)
  return false;
}

export function removeSoldierModel(s) {
  if (!s.model) return;
  s.model.root.removeFromParent();
  s.model.dispose?.();
  s.model = null;
}
