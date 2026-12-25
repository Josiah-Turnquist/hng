// The visible soldier: a skinned, procedurally animated model that follows the
// soldier's body and actions (walking, stances, aiming, reloading, bolt work,
// seated in a jeep, riding a bicycle or motorcycle, ragdoll on death). Its posed
// skeleton also provides the bullet hit zones. The uniform and kit follow the
// soldier's army, class and primary weapon; three levels of detail by distance.
import { badgeValue } from './badges.js';
import { SoldierModel } from '../actors/soldierModel.js';
import { roleOf, carryOf, carryKey } from '../actors/soldierKit.js';
import { buildGun, gunLodForDistance, MODELS } from '../weapons/models/index.js';
import { makeGunMaterials } from '../weapons/models/kit.js';
import { throwActionT } from './throwing.js';
import { meleeActionT } from './melee.js';
import { setSoldierShade } from '../actors/soldierMaterials.js';
import { ShaderChunk } from 'three';
import { addPatch, after } from '../render/materialPatch.js';
import { FootShade } from './footShade.js';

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
// loadout, less the grenades once the last is thrown.
const carried = (s) => carryOf((s.weapons || []).map((w) => (w && !(w.def.type === 'grenade' && w.loaded <= 0) ? w.def : null)));
// The same without his grenades (what he will look like when they are gone).
const withoutGrenades = (c) => ({ ...c, grenades: false });

export function attachSoldierModel(game, s) {
  const tex = game.world.textures;
  let model;
  try {
    const primary = s.weapons?.[0]?.def;
    // The player looks like his soldier on the Heroes screen (face and uniform).
    const look = s.look ?? (s.isPlayer ? game.opts?.soldier : null);
    model = new SoldierModel(s.faction, tex, { seed: look?.seed ?? s.id * 7919 + 13, variant: look?.variant, camo: look?.camo, lod: 0, cls: s.cls, role: roleOf(primary), carry: carried(s) });
    // Build every level of detail now so none is first built mid-battle.
    model.prepareLods();
  } catch (e) {
    console.warn('Soldier model failed', e);
    return null;
  }
  const hf = game.world.hf;
  model.setGround((x, z) => hf.getHeight(x, z));
  game.world.add(model.root);
  s.model = model;
  footShade(game.world); // (made before the battle starts, with everything else)
  s.view = { gunId: null, gunLod: 1, guns: new Map(), recoil: 0, lod: 0, deathSeen: false, ride: {}, carryT: 0, carryKey: carryKey(model.carry) };
  // He will throw his grenades: the kit without them is built now, not then.
  if (model.carry?.grenades) model.warmCarry(withoutGrenades(model.carry));
  setSoldierWeapon(game, s);
  // The player's first-person arms wear the same sleeves, cuffs and hands.
  if (s.isPlayer) game.player?.viewmodel?.setOutfit?.({ faction: model.faction, cls: model.cls, seed: model.seed, role: model.role, variant: model.variant });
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

// Put the soldier's current weapon in its hands. Guns are built once per soldier
// and level of detail (copies share their geometry); dist (m from the camera)
// picks the detail: the lighter gun beyond GUN_LOD2_DISTANCE, with a 10% band
// so it doesn't flicker at the boundary. The anchors are the same at every level.
export function setSoldierWeapon(game, s, dist = 0) {
  const m = s.model;
  if (!m) return;
  const w = s.weapon;
  // (Its model as fitted: a scope upgrade puts the rifle in its mount with the scope on it, as in his own hands.)
  const id = w ? (MODELS[w.def.model] ? w.def.model : w.def.id) : null;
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
    gun = buildGun(id, worldGunMaterials(game), { lod });
    game.world.shadows.prepare(gun.root);
    s.view.guns.set(key, gun);
  }
  m.setWeapon(gun, KIND[w.def.type] || 'rifle');
}

const _state = {
  stance: 0,
  stanceBlend: 0,
  speed: 0,
  localVelX: 0,
  localVelZ: 0,
  sprinting: false,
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

// Per rendered frame.
export function updateSoldierView(game, s, dt, camPos, firstPersonPlayer) {
  const m = s.model;
  if (!m) return;
  const b = s.body;
  const v = s.vehicle;
  // Hidden: the player's own body in first person, and crews inside tanks.
  const hidden = (s.isPlayer && firstPersonPlayer && !v && s.alive) || (v && v.def.kind === 'tracked') || (!s.alive && s.deathTime > 90);
  m.root.visible = !hidden;
  // A hidden model isn't posed, so its skeleton can't stand in for the soldier's
  // hit zones (hitboxes.js builds them from his body instead).
  m.poseValid = !(hidden && s.alive);
  if (hidden) footShade(game.world).add(null);
  if (hidden && s.alive) return;
  // The gear on him follows what he carries: looked at twice a second (a
  // thrown grenade, a weapon picked up or put back at a crate).
  if (s.alive && (s.view.carryT -= dt) <= 0) {
    s.view.carryT = 0.5;
    s.view.wood = underTrees(game, b.x, b.z);
    guns.value = 0.45 * underTrees(game, camPos.x, camPos.z);
    const c = carried(s);
    const k = carryKey(c);
    if (k !== s.view.carryKey) {
      s.view.carryKey = k;
      if (m.setCarry(c)) m.setLod(s.view.lod ?? m.lod);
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
  st.stanceBlend = b.stanceT < 1 ? b.stanceFrom + (b.targetStance - b.stanceFrom) * smooth(b.stanceT) : b.stance;
  const fx = -Math.sin(b.yaw),
    fz = -Math.cos(b.yaw);
  const rx = Math.cos(b.yaw),
    rz = -Math.sin(b.yaw);
  st.localVelX = b.vx * rx + b.vz * rz;
  st.localVelZ = -(b.vx * fx + b.vz * fz);
  st.speed = Math.hypot(b.vx, b.vz);
  st.sprinting = b.sprinting;
  st.onGround = b.onGround || !!v;
  st.yaw = b.yaw;
  st.aimPitch = s.pitch;
  st.aimYawOffset = 0;
  st.aiming = s.aiming;
  st.lean = b.lean;
  s.view.recoil = Math.max(0, s.view.recoil - dt * 6);
  st.recoil = s.view.recoil;
  st.alive = s.alive;
  st.deathT = s.alive ? 0 : s.deathTime;
  st.hitDir = s.lastHitDir ? { x: -s.lastHitDir.x, z: -s.lastHitDir.z } : null;
  st.seated = !!v;
  // Bicycles and motorcycles pose their riders (saddle, grips, pedals, lean).
  st.ride = v?.riderPose && s.alive ? v.riderPose(s.seat, s.view.ride) : null;
  // A close-combat weapon's carry and blow (soldierArms.js).
  const md = s.weapon?.def;
  st.meleeStyle = md?.type === 'melee' ? md.style : null;
  st.meleeHit = md?.type === 'melee' ? md.attack.hit / md.attack.period : 0;
  if (st.ride) st.seated = false;
  // Actions.
  const w = s.weapon;
  st.action = null;
  st.actionT = 0;
  if (s.action === 'bandage' || s.action === 'firstaid') {
    st.action = 'bandage';
    st.actionT = Math.min(1, s.actionT / ((s.action === 'bandage' ? 3.2 : 4.5) * badgeValue(s, 'firstAid', 1)));
  } else if (s.action === 'kit' && s.kitUse) {
    // A kit: on himself as a bandage, on another man both hands out in front.
    st.action = s.kitUse.target === s ? 'bandage' : 'use';
    st.actionT = Math.min(1, s.actionT / s.kitUse.dur);
  } else if (s.action === 'repair') {
    // Working the wrench: the hands go back and forth in front of him.
    const u = (s.actionT * 0.4) % 1;
    st.action = 'use';
    st.actionT = 0.3 + 0.4 * (u < 0.5 ? u * 2 : 2 - u * 2);
  } else if (v && s.seat === 0 && !st.ride) {
    st.action = 'use';
  } else if (s.throwing) {
    st.action = 'throw';
    st.actionT = throwActionT(s.throwing);
  } else if (s.melee) {
    st.action = 'melee';
    st.actionT = meleeActionT(s.melee);
  } else if (w?.sequence) {
    st.action = w.sequence.kind === 'cycle' ? 'bolt' : 'reload';
    const steps = w.sequence.steps;
    let total = 0,
      done = 0;
    steps.forEach((x, i) => {
      total += x.t;
      if (i < w.stepIndex) done += x.t;
    });
    st.actionT = total > 0 ? Math.min(1, (done + w.stepT) / total) : 0;
  }
  // Placement: at the feet, on the saddle (the root is then the hip point), or
  // on the seat.
  if (st.ride) {
    m.root.position.copy(st.ride.hip);
    st.yaw = st.ride.yaw;
  } else if (v) {
    const p = v.seatPos(s.seat, m.root.position, 'hip');
    m.root.position.copy(p);
    const f = v.forward;
    st.yaw = Math.atan2(-f.x, -f.z);
  } else m.root.position.set(b.x, b.y, b.z);
  // Detail by how big he looks, with a little hysteresis so it doesn't flicker:
  // through a scope's magnification he is as near as he looks. (Picked by the
  // bare distance, a man 150 m off seen through a 4x scope kept the far,
  // stripped-down gun, its thin parts gone.)
  const d = m.root.position.distanceTo(camPos) / viewZoom(game);
  setSoldierWeapon(game, s, d);
  // A fired launcher's tube stays empty until it's reloaded.
  const gun = s.view.guns.get(s.view.gunId);
  if (gun && (gun.parts.rocket || gun.parts.warhead)) {
    const empty = w?.def.type === 'launcher' && w.loaded === 0 && w.state !== 'reloading';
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
  m.update(dt, st);
  if (!hidden) footShade(game.world).add(v ? null : s, d);
  // His gun was dropped (it lies on the ground as a pickup): not in the dead hands.
  if (!s.alive && s.gunDropped && m.gun) m.gun.visible = false;
}

export function removeSoldierModel(s) {
  if (!s.model) return;
  s.model.root.removeFromParent();
  s.model.dispose?.();
  s.model = null;
}
