// Procedural infantryman for 1944: US, German and Soviet uniforms and kit built
// from simple shapes at real scale, skinned to a 19-bone skeleton and posed in
// code every frame (gait with planted feet, stances, aiming, actions, ragdoll).
//
//   const m = new SoldierModel('GE', textures, { seed: 7, lod: 0 });
//   scene.add(m.root);                     // root is at the feet, facing -Z at yaw 0
//   m.setWeapon(buildGun('kar98k', mats), 'rifle');
//   m.setGround((x, z) => hf.getHeight(x, z));
//   m.root.position.set(x, y, z);           // each frame: position the feet...
//   m.update(dt, state);                    // ...then pose (also sets root yaw)
//   m.muzzleWorld, m.aimDir                 // where the bore points
//   m.getHitboxes(list); raycastHitboxes(list, ox, oy, oz, dx, dy, dz, maxDist)
//
// Draw calls: 2 skinned meshes at full detail (the outfit, shared by every
// soldier with the same kit, and the person: face, neck, hands), 1 in the middle
// distance and 1 far away (outfit and person merged per soldier). Everything
// uses one material (soldierMaterials.js).
//
// Levels of detail (triangles, about): 0 = 30-46k (fine enough for cloth folds), 1 = 3.5-5.6k, 2 = 0.9-1.3k.
import * as THREE from 'three';
import { B, BONE_NAMES, BODY_BONES, PARENT, BIND, OFFSET, EYE_R } from './soldierRig.js';
import { buildOutfit, storePerson, personParams, variantCount, mulberry, carryKey, clearClothes } from './soldierKit.js';
import './soldierKitUS.js';
import './soldierKitGE.js';
import './soldierKitSU.js';
import { StoredMesh, SoldierGeometry, colorAttribute } from './soldierStore.js';
import { soldierMaterial, setSoldierWear, CELL } from './soldierMaterials.js';
import { camoCell } from './soldierCamo.js';
import { SoldierAnimator, clamp } from './soldierAnim.js';
import { SoldierArms, weaponInfo, Xf, BACK_CELL, BACK_N, BACK_LOW } from './soldierArms.js';
import { Ragdoll } from './soldierRagdoll.js';
import { fillHitboxes, raycastHitboxes, rayCapsule, HITBOX_DEFS } from './soldierHitbox.js';

export { raycastHitboxes, rayCapsule, HITBOX_DEFS };
export const HITBOX_PARTS = HITBOX_DEFS.map((d) => d[0]);
export const LODS = 3;

// Outfits are shared by every soldier with the same army, class, variant,
// weapon role and level of detail: the finished geometry for LOD 0, the
// points for merging with each soldier's own person at LOD 1 and 2.
// (Only what is used again is kept, and that in small numbers: soldierStore.js.
// The builders themselves, kept once, were 280 MB for a battle of 48 men, over a
// third of all the page's memory.)
const OUTFIT_CACHE = new Map();
// Grenades are too small to show from far off: from this level of detail on,
// an army's kits look the same with and without them, and one outfit does for
// both. (tests/soldierWork.test.js holds the kits to it.)
export const GRENADES_GONE = { US: 1, GE: 1, SU: 2 };
const nothing = () => {};
const seenAt = (faction, lod, carry) => (carry?.grenades && lod >= GRENADES_GONE[faction] ? { ...carry, grenades: false } : carry);
const outfitKey = (m, lod) => `${m.faction}|${m.cls}|${m.variant}|${m.role}|${lod}|${m.camo || ''}|${carryKey(seenAt(m.faction, lod, m.carry))}`;
// How long something has been taking to build (ms): as a rule, and the longest
// lately, which is forgotten bit by bit.
export class Took {
  constructor(ms) {
    this.rule = this.most = ms;
  }
  add(ms) {
    this.rule += (ms - this.rule) * 0.2;
    this.most = Math.max(ms, this.most + (ms - this.most) * 0.2);
  }
  // Once a frame.
  forget() {
    this.most += (Math.max(1, this.rule) - this.most) * 0.01;
  }
}
// An outfit, at each level of detail: what a frame needs to have to spare for one (game/soldierView.js).
export const OUTFIT_TOOK = [new Took(20), new Took(6), new Took(3)];
// (m: the soldier model it is for.)
function outfitFor(m, lod, key = outfitKey(m, lod)) {
  let g = OUTFIT_CACHE.get(key);
  if (!g) {
    const t = performance.now();
    const { b, info } = buildOutfit(m.faction, m.cls, m.variant, lod, m.role, { camo: m.camo, carry: seenAt(m.faction, lod, m.carry) });
    const s = b.keep();
    g = lod === 0 ? { s: null, info, geo: s.toGeometry() } : { s, info, geo: null };
    OUTFIT_CACHE.set(key, g);
    OUTFIT_TOOK[lod].add(performance.now() - t);
  }
  return g;
}
// Each man's kit has its own wear: per soldier and per material (so a jacket
// and the trousers differ), the colors a little lighter or darker (+-7%) and
// more or less faded (est.; dye lots, washing and sun varied a lot). Applied to
// a copy of the outfit's colors, the rest of the geometry stays shared.
const TINT_SKIP = new Set([CELL.skin, CELL.face, CELL.eye, CELL.metal, CELL.hand]);
// (src, out: the colors as they are kept, four whole numbers a point; mat: the
// materials likewise.)
function tintColors(src, mat, count, seed, out = new Uint16Array(src.length)) {
  // Per material cell, how much of its color and how much of its grey it gets.
  const k = [];
  let last = -1,
    full = 1,
    grey = 0;
  for (let i = 0, j = 0; i < count; i++, j += 4) {
    const m = mat[i * 2];
    if (m !== last) {
      last = m;
      const c = THREE.DataUtils.fromHalfFloat(m);
      if (!k[c]) {
        const h = (n) => {
          const x = Math.sin(seed * 12.9898 + c * 78.233 + n * 37.719) * 43758.5453;
          return x - Math.floor(x);
        };
        const amp = c === CELL.leather || c === CELL.paint ? 0.5 : 1;
        k[c] = TINT_SKIP.has(c) ? [1, 0] : [1 + (h(1) - 0.5) * 0.14 * amp, h(2) * 0.14 * amp];
      }
      [full, grey] = k[c];
    }
    const r = src[j],
      g = src[j + 1],
      b = src[j + 2];
    const L = (r * 0.3 + g * 0.59 + b * 0.11) * grey;
    out[j] = Math.min(65535, (r * (1 - grey) + L) * full + 0.5);
    out[j + 1] = Math.min(65535, (g * (1 - grey) + L) * full + 0.5);
    out[j + 2] = Math.min(65535, (b * (1 - grey) + L) * full + 0.5);
  }
  return out;
}
// The shared outfit geometry with this soldier's own colors (the other
// attributes are the same objects, so they upload once).
function tintedGeometry(geo, seed) {
  const g = new SoldierGeometry();
  for (const [name, attr] of Object.entries(geo.attributes)) g.setAttribute(name, attr);
  g.setIndex(geo.index);
  const col = geo.attributes.color;
  g.setAttribute('color', colorAttribute(tintColors(col.array, geo.attributes.soldierMat.array, col.count, seed)));
  // Freed with him are only his own colors: the rest belongs to the shared outfit.
  g.shared = [...Object.keys(geo.attributes).filter((name) => name !== 'color'), 'index'];
  g.boundingSphere = geo.boundingSphere;
  return g;
}

export function clearOutfitCache() {
  for (const g of OUTFIT_CACHE.values()) g.geo?.dispose();
  OUTFIT_CACHE.clear();
  clearClothes();
}

const FACTIONS = new Set(['US', 'GE', 'SU']);
const CLASSES = new Set(['infantry', 'recon', 'paratrooper', 'tanker']);
const ROLES = new Set(['rifle', 'smg', 'mg', 'mgBelt', 'at']);
const KINDS = new Set(['rifle', 'smg', 'lmg', 'pistol', 'launcher', 'grenade', 'melee', 'binoculars', 'none']);
const _v = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _inv = new THREE.Matrix4();

const BACKS = new Map();

export class SoldierModel {
  // opts: seed (face, variant), lod (0 near, 1 middle, 2 far), cls (infantry |
  // recon | paratrooper | tanker), role (primary weapon: rifle | smg | mg |
  // mgBelt | at: soldierKit.js roleOf; picks the ammunition he carries), variant (outfit variant, else from the seed),
  // camo (a camouflage print his uniform is made in: an id of soldierCamo.js
  // CAMOS; none = his army's own issue), carry (what else he carries, so the
  // grenades, holster, binocular case and knife on him are his own).
  constructor(faction = 'US', textures = null, { seed = 1, lod = 0, variant, cls = 'infantry', role = 'rifle', camo = null, carry = null } = {}) {
    this.faction = FACTIONS.has(faction) ? faction : 'US';
    this.cls = CLASSES.has(cls) ? cls : 'infantry';
    this.role = ROLES.has(role) ? role : 'rifle';
    this.seed = seed;
    this.camo = camoCell(camo) === null ? null : camo;
    // What he carries that shows on him (soldierKit.js carryOf), or null: the kit decides.
    this.carry = carry;
    const rng = mulberry(seed * 9973 + 17);
    this.variant = (variant ?? Math.floor(rng() * 1000)) % variantCount(this.faction, this.cls);
    this.person = personParams(this.faction, rng);
    this.material = soldierMaterial(textures);
    this.mats = { cloth: this.material, gear: this.material, skin: this.material };

    this.root = new THREE.Object3D();
    this.root.name = `soldier-${this.faction}`;
    this.bones = BONE_NAMES.map((n, i) => {
      const b = new THREE.Bone();
      b.name = n;
      b.position.copy(OFFSET[i]);
      b.quaternion._onChange(nothing); // (its angles about x, y and z, which nothing reads, are not worked out)
      return b;
    });
    for (let i = 1; i < this.bones.length; i++) this.bones[PARENT[i]].add(this.bones[i]);
    this.root.add(this.bones[0]);
    const inverses = BIND.map((p) => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
    this.skeleton = new THREE.Skeleton(this.bones, inverses);
    setSoldierWear(this.skeleton, seed, this.person); // his own dirt, fading and sweat, his hair and the look of his face (soldierMaterials.js)
    this.meshes = [[], [], []];
    this._own = [[], [], []]; // at each level, the geometry freed when his outfit there is changed
    this._worn = [null, null, null]; // and which outfit he wears there (outfitKey)
    this.behind = -1;
    this.lod = -1;

    this.anim = new SoldierAnimator();
    this.arms = new SoldierArms(this.anim);
    this.arms.backOf = () => this.backOf();
    this.ragdoll = new Ragdoll();
    this.pose = this.anim.pose;
    this.mp = this.anim.mp;
    this.mp.fk(this.pose);

    this.gun = null;
    this.weaponKind = 'none';
    this.muzzleWorld = new THREE.Vector3();
    this.aimDir = new THREE.Vector3(0, 0, -1);
    this.eyeWorld = new THREE.Vector3();
    this.grenadeReleased = false; // true from the release moment of a throw
    this._groundFn = null;
    this._gunXf = new Xf();
    this._hitboxes = [];
    this._stoodAt = [0, 0, 0, 0, 0]; // (his root last frame: see update)
    this._posed = -1; // (his fingers as last put on his bones: applyPose)
    this._groundModel = (x, z) => {
      if (!this._groundFn) return 0;
      const e = this.root.matrixWorld.elements;
      return this._groundFn(e[0] * x + e[8] * z + e[12], e[2] * x + e[10] * z + e[14]) - e[13];
    };
    this.setLod(lod);
    this.applyPose();
  }

  _mesh(geo, mat) {
    const m = new THREE.SkinnedMesh(geo, mat);
    m.bind(this.skeleton, new THREE.Matrix4());
    m.castShadow = true;
    m.receiveShadow = true;
    // Generous fixed bounds (covers prone, sitting and the ragdoll).
    m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), 1.7);
    this.root.add(m);
    return m;
  }

  // 0 = full detail (outfit and person meshes), 1 = middle distance, 2 = far
  // (one merged mesh each).
  setLod(lod) {
    lod = Math.max(0, Math.min(LODS - 1, lod | 0));
    if (lod === this.lod) return;
    this.lod = lod;
    if (!this.meshes[lod].length) this._dress(lod);
    for (let l = 0; l < LODS; l++) for (const m of this.meshes[l]) m.visible = l === lod;
  }

  // Put the outfit for what he carries now on him, at one level of detail.
  _dress(lod) {
    // (Dead, he may lie away from his feet, and the ball he is looked for in with him.)
    const middle = this.meshes.flat()[0]?.boundingSphere.center;
    for (const m of this.meshes[lod]) this.root.remove(m);
    this._free(lod);
    const key = outfitKey(this, lod);
    const og = outfitFor(this, lod, key);
    this._worn[lod] = key;
    this.outfitInfo = og.info;
    let own;
    if (lod === 0) {
      // (The man himself is built once: a change of what he carries keeps him.)
      const pg = (this._person0 ??= storePerson(this.person, 0, og.info).toGeometry());
      own = tintedGeometry(og.geo, this.seed);
      this.meshes[0] = [this._mesh(own, this.material), this._mesh(pg, this.material)];
    } else {
      const s = StoredMesh.join(og.s, storePerson(this.person, lod, og.info));
      tintColors(s.col, s.mat, og.s.n, this.seed, s.col);
      own = s.toGeometry();
      this.meshes[lod] = [this._mesh(own, this.material)];
    }
    this._own[lod].push(own);
    for (const m of this.meshes[lod]) {
      m.visible = lod === this.lod;
      if (middle) m.boundingSphere.center.copy(middle);
    }
    this._look();
  }

  // What he carries has changed (a grenade thrown, a pistol picked up): the
  // gear on him is changed to match, at every level of detail he has and where
  // it shows. carry: as the constructor's. Returns true if anything changed.
  // later: only the outfits that are ready are put on. Building one takes long
  // enough to be felt, so where one is not ready he keeps what he wears until
  // the caller finds a quiet moment (game/soldierView.js) for finish(m.behind).
  // (Only what he carries, not his weapon's role: a kit's draws depend on the
  // role, and a change of gun would change his helmet with his pouches.)
  setCarry(carry, { later = false } = {}) {
    if (carryKey(carry) === carryKey(this.carry)) return false;
    this.carry = carry;
    for (let l = 0; l < LODS; l++) {
      const key = outfitKey(this, l);
      if (this._worn[l] && this._worn[l] !== key && (!later || OUTFIT_CACHE.has(key))) this._dress(l);
    }
    this._look();
    return true;
  }
  // behind: the level of detail at which he still wears the gear of before
  // (the one he is seen at, if that is one of them), or -1.
  _look() {
    const old = (l) => this._worn[l] && this._worn[l] !== outfitKey(this, l);
    this.behind = old(this.lod) ? this.lod : [0, 1, 2].findIndex(old);
  }
  // The plainest level of detail he does not have yet, or -1.
  missing() {
    let l = LODS - 1;
    while (l >= 0 && this.meshes[l].length) l--;
    return l;
  }
  // One level of detail built, or brought up to date.
  finish(lod) {
    this._dress(lod);
  }

  // Build every level of detail now (avoids a hitch when one is first needed).
  prepareLods() {
    for (let l = 0; l < LODS; l++) if (!this.meshes[l].length) this._dress(l);
  }

  // Triangles and draw calls of a level of detail (for budgets and the viewer).
  stats(lod = this.lod) {
    const ms = this.meshes[lod] || [];
    return { meshes: ms.length, triangles: ms.reduce((n, m) => n + m.geometry.index.count / 3, 0) };
  }

  // How far back what he has on his back goes: for places BACK_CELL apart over
  // his chest, spine and hips as he is built (m; for the gun slung over it:
  // soldierArms.js _sling). Once for each outfit.
  backOf() {
    const l = [1, 0, 2].find((k) => this.meshes[k].length),
      key = this._worn[l];
    let map = BACKS.get(key);
    if (map) return map;
    BACKS.set(key, (map = new Float32Array(BACK_N * BACK_N).fill(-9)));
    for (const mesh of this.meshes[l]) {
      const { position: P, skinIndex: I } = mesh.geometry.attributes,
        T = mesh.geometry.index;
      for (let t = 0; t < T.count; t += 3) {
        const a = T.getX(t), b = T.getX(t + 1), c = T.getX(t + 2),
          bone = I.getX(a);
        if (bone > B.chest) continue;
        const za = P.getZ(a), zb = P.getZ(b), zc = P.getZ(c);
        if (Math.max(za, zb, zc) < 0) continue;
        for (let i = 0; i <= 4; i++)
          for (let j = 0; j <= 4 - i; j++) {
            const u = i / 4, v = j / 4, w = 1 - u - v;
            const x = Math.round((P.getX(a) * u + P.getX(b) * v + P.getX(c) * w) / BACK_CELL + BACK_N / 2),
              y = Math.round((P.getY(a) * u + P.getY(b) * v + P.getY(c) * w - BACK_LOW) / BACK_CELL);
            if (x < 0 || y < 0 || x >= BACK_N || y >= BACK_N) continue;
            const k = y * BACK_N + x;
            map[k] = Math.max(map[k], za * u + zb * v + zc * w);
          }
      }
    }
    return map;
  }

  // Terrain height function groundAt(x, z) -> y (world). Used for foot placement
  // and for the ragdoll to settle on.
  // What stands round him (soldierRoom.js Room), for his gun to stay out of; none
  // given, he does as if there were nothing.
  setRoom(room) {
    this._room = room || null;
  }
  setGround(fn) {
    if ((fn || null) !== this._groundFn) this.anim.moves++;
    this._groundFn = fn || null;
  }

  // Put a gun model (from buildGun) in the hands, or null. kind: rifle | smg |
  // lmg | pistol | launcher | grenade | melee | binoculars | none.
  setWeapon(gun, kind = 'rifle') {
    if (this.gun && this.gun.root?.parent) this.gun.root.parent.remove(this.gun.root);
    if (this.gun?.isObject3D && this.gun.parent) this.gun.parent.remove(this.gun);
    if (!KINDS.has(kind)) kind = 'rifle';
    const obj = gun ? (gun.isObject3D ? gun : gun.root) : null;
    this.gun = obj;
    this.weaponKind = obj ? kind : 'none';
    this.arms.setWeapon(obj && kind !== 'none' ? weaponInfo(obj, kind) : null);
    if (obj) {
      obj.matrixAutoUpdate = true;
      this.root.add(obj);
    }
  }

  // Pose the soldier for this frame. Position the root (feet) first; the root's
  // yaw is set from s.yaw. State fields (all optional):
  //   stance 0 stand / 1 crouch / 2 prone, stanceBlend (continuous 0..2, wins over stance),
  //   localVelX, localVelZ (m/s relative to the facing, -Z forward; drive the gait),
  //   sprinting, onGround, yaw (body facing, rad), aimPitch (rad, + up),
  //   aimYawOffset (rad, upper body twist, + = to the left like yaw), aiming (shouldered),
  //   lean (-1 left .. 1 right), recoil (0..1 kick),
  //   action null | 'reload' | 'bolt' | 'throw' | 'bandage' | 'use' | 'melee', actionT (0..1),
  //   meleeStyle 'stab' | 'swing' and meleeHit (the actionT where a blow lands),
  //   alive, deathT (s since death), hitDir {x, z} (world direction the killing shot
  //   travelled; the body is pushed along it), walls and fallen (dead: the boxes round
  //   him and the models of dead men by him that he keeps out of), seated (the root is then the seat point
  //   under the buttocks; feet rest 0.42 m below it), ride (a rider pose from a
  //   bicycle's or motorcycle's riderPose(seat, out): the root is then at ride.hip and
  //   the yaw is ride.yaw; hands and feet reach the grips, pedals or footboards).
  update(dt, s = {}) {
    const root = this.root;
    const alive = s.alive !== false;
    if (alive || !this.ragdoll.active) {
      if (s.yaw !== undefined) root.rotation.y = s.yaw;
    }
    root.updateWorldMatrix(true, false);
    // (Whether he has stayed where he was: then so has the ground under him.)
    const e = root.matrixWorld.elements,
      at = this._stoodAt;
    if (!(at[0] === e[0] && at[1] === e[8] && at[2] === e[12] && at[3] === e[13] && at[4] === e[14])) {
      this.anim.moves++;
      (at[0] = e[0]), (at[1] = e[8]), (at[2] = e[12]), (at[3] = e[13]), (at[4] = e[14]);
    }
    let holder = 'right';
    this.arms.far = this.anim.far = this.lod === LODS - 1;
    if (!alive) {
      if (!this.ragdoll.active) this._startRagdoll(s);
      this.arms.fall();
      if (!this.ragdoll.asleep) this._others(s.fallen);
      const steps = this._pending || 0;
      this._pending = 0;
      if (steps > 0) for (let i = 0; i < steps; i++) this.ragdoll.update(1 / 60, this._groundModel, 1);
      this.ragdoll.update(dt, this._groundModel);
      this.ragdoll.toPose(this.pose, this.mp);
      // Dead hands fall half open.
      this.arms.grip(1, 0.45, 0.35, 0.3);
      this.arms.grip(-1, 0.45, 0.35, 0.3);
      this.arms.applyFingers(this.pose, dt);
      holder = 'drop';
      this.grenadeReleased = false;
      // Keep the culling spheres around the body.
      const c = this.ragdoll.center(_v);
      for (const l of this.meshes) for (const m of l) m.boundingSphere.center.set(c.x, c.y + 0.2, c.z);
    } else {
      if (this.ragdoll.active) {
        this.ragdoll.active = false;
        this.anim.reset();
        for (const l of this.meshes) for (const m of l) m.boundingSphere.center.set(0, 0.8, 0);
      }
      this.anim.rootY = this.root.matrixWorld.elements[13];
      this.anim.groundOffset = this._groundFn && !s.seated ? this._groundModel : null;
      let pose;
      if (s.ride) {
        // On a bicycle or motorcycle: world targets into model space.
        _inv.copy(root.matrixWorld).invert();
        pose = this.anim.ride(dt, s, s.ride, (v) => v.applyMatrix4(_inv), this._groundFn ? this._groundModel : null);
      } else pose = this.anim.body(dt, s);
      // (Far off nobody sees his gun in a wall.)
      this.arms.room = this._room && this.lod < LODS - 1 && !s.seated && !s.ride && this._room.near(e[12], e[13], e[14]) ? this._room : null;
      this.arms.root = root.matrixWorld;
      this.arms.update(dt, s, pose);
      this.anim.head(pose, this.arms.weld > 0 ? this.arms.sight : null, this.arms.weld);
      holder = this.arms.holderOut || 'right';
      this.grenadeReleased = this.arms.released;
      this._lastVel = s;
    }
    this.applyPose();
    this._placeGun(holder);
    this._outputs();
    this.flinch?.lay(this, dt, s); // (hit a moment ago: soldierFlinch.js, on the drawn bones only)
  }

  // The dead men (their models) he may come to lie on or against, by their hit
  // zones in his own space.
  _others(fallen) {
    const men = this.ragdoll.men;
    if (!fallen?.length) return void (men.length = 0);
    for (let i = men.length; i--; ) if (!fallen.includes(men[i].of)) men.splice(i, 1);
    for (const of of fallen) {
      let m = men.find((x) => x.of === of);
      if (m?.still) continue;
      if (!m) men.push((m = { of, zones: [], still: false }));
      m.still = of.ragdoll.asleep;
      of.getHitboxes(m.zones);
      const to = _inv.copy(this.root.matrixWorld).invert();
      for (const z of m.zones) {
        _v.set(z.ax, z.ay, z.az).applyMatrix4(to);
        (z.ax = _v.x), (z.ay = _v.y), (z.az = _v.z);
        _v.set(z.bx, z.by, z.bz).applyMatrix4(to);
        (z.bx = _v.x), (z.by = _v.y), (z.bz = _v.z);
      }
    }
  }

  _startRagdoll(s) {
    // Body velocity in model space (local velocities are relative to the facing).
    const vel = _v.set(s.localVelX || 0, 0, s.localVelZ || 0);
    let push = null;
    if (!s.hitDir) {
      // No hit direction: fall backward or forward, a little to the side.
      const r = mulberry(this.seed * 31 + ((this._deaths = (this._deaths || 0) + 1) * 7))();
      const a = (r - 0.5) * 1.4 + (r < 0.6 ? 0 : Math.PI);
      push = _v2.set(Math.sin(a) * 0.8, 0, Math.cos(a) * 0.8);
    } else if (s.hitDir.x || s.hitDir.z) {
      // World direction -> model space.
      const yaw = this.root.rotation.y;
      const c = Math.cos(-yaw),
        sn = Math.sin(-yaw);
      const x = s.hitDir.x,
        z = s.hitDir.z;
      const l = Math.hypot(x, z) || 1;
      push = _v2.set((x * c + z * sn) / l, 0, (-x * sn + z * c) / l);
    }
    const info = this.arms.info;
    let gunXf = null,
      pts = null;
    if (this.gun && info) {
      gunXf = this.arms.G;
      const a = info.anchors;
      pts = [a.shoulder ? a.shoulder.clone() : a.gripR.clone().add(new THREE.Vector3(0, 0, 0.1)), a.muzzle.clone(), a.gripR.clone().add(new THREE.Vector3(0, 0.07, 0))];
    }
    this.ragdoll.setSolids(s.walls || [], this.root.matrixWorld, this.mp.p[B.spine]);
    this.ragdoll.start(this.mp, vel, push, gunXf, pts, (this.seed % 97) * 0.137);
    // A soldier who died before we started animating him: settle at once.
    const behind = clamp(s.deathT || 0, 0, 4);
    this._pending = Math.floor(behind * 60);
  }

  _placeGun(holder) {
    const gun = this.gun;
    if (!gun) return;
    const info = this.arms.info;
    if (!info) {
      gun.visible = false; // kind 'none': not in the hands
      return;
    }
    let parent = this.root;
    const g = this._gunXf;
    if (holder === 'drop') {
      if (!this.ragdoll.gunXf(g)) g.copy(this.arms.G);
      gun.visible = this.weaponKind !== 'grenade';
    } else {
      gun.visible = this.arms.gunVisible;
      if (this.arms.loose) g.copy(this.arms.G);
      else if (holder === 'right' && info) {
        parent = this.bones[B.handR];
        g.q.copy(this.arms.qHGcur || info.qHG);
        g.p.copy(this.arms.tHGcur || info.tHG);
      } else if (holder === 'left' && info?.qLG) {
        parent = this.bones[B.handL];
        g.q.copy(this.arms.qLGcur || info.qLG);
        g.p.copy(this.arms.tLGcur || info.tLG);
      } else g.copy(this.arms.G);
    }
    if (gun.parent !== parent) parent.add(gun);
    gun.quaternion.copy(g.q);
    gun.position.copy(g.p);
  }

  _outputs() {
    const mw = this.root.matrixWorld;
    const info = this.arms.info;
    const ragdoll = this.ragdoll.active;
    if (this.gun && info) {
      const G = ragdoll ? this._gunXf : this.arms.G;
      G.point(info.anchors.muzzle, this.muzzleWorld).applyMatrix4(mw);
      this.aimDir.set(0, 0, -1).applyQuaternion(G.q).transformDirection(mw);
    } else {
      this.mp.point(B.head, EYE_R, this.muzzleWorld).applyMatrix4(mw);
      this.aimDir.set(0, 0, -1).applyQuaternion(this.mp.q[B.head]).transformDirection(mw);
    }
    this.mp.point(B.head, EYE_R, this.eyeWorld).applyMatrix4(mw);
  }

  // Write the current pose to the bones.
  applyPose() {
    const pose = this.pose,
      turns = this._turns || (this._turns = this.bones.map((b) => b.quaternion));
    // (At the lowest detail his hands have no fingers, and nearer his fingers
    // are mostly as they were.)
    const near = this.lod < LODS - 1 && this._posed !== this.arms.posed;
    if (near) this._posed = this.arms.posed;
    const n = near ? this.bones.length : BODY_BONES;
    for (let i = 0; i < n; i++) {
      const to = turns[i],
        q = pose.q[i];
      to._x = q._x;
      to._y = q._y;
      to._z = q._z;
      to._w = q._w;
    }
    this.bones[0].position.copy(pose.hips);
  }

  // World-space hit capsules for the current pose (call after update()).
  getHitboxes(out = []) {
    this.root.updateWorldMatrix(true, false);
    return fillHitboxes(this.mp, this.root.matrixWorld, out);
  }

  // World position of a hand (side: 1 right, -1 left), e.g. to spawn a thrown grenade.
  getHandWorld(side, out = new THREE.Vector3()) {
    const h = side < 0 ? B.handL : B.handR;
    return this.mp.point(h, _v.copy(BIND[h]).add(_v2.set(side * -0.03, -0.08, 0)), out).applyMatrix4(this.root.matrixWorld);
  }

  // His own geometry freed (what he shares with other men stays: soldierStore.js SoldierGeometry).
  _free(lod) {
    for (const g of this._own[lod]) g.dispose();
    this._own[lod].length = 0;
  }
  dispose() {
    for (let l = 0; l < LODS; l++) this._free(l);
    this._person0?.dispose();
    this._person0 = null;
    this.root.removeFromParent();
  }
}
