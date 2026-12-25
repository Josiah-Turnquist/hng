// Checks the soldier's hit capsules, the bullet ray test, aiming, foot planting
// and the ragdoll, without a renderer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { SoldierModel, raycastHitboxes, rayCapsule, HITBOX_PARTS } from '../src/actors/soldierModel.js';
import { buildGun } from '../src/weapons/models/index.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} expected ${b}, got ${a}`);
const mats = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
const idle = (extra = {}) => ({ stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, alive: true, ...extra });
function settle(m, s, frames = 90, dt = 1 / 60) {
  for (let i = 0; i < frames; i++) m.update(dt, s);
  return m;
}

test('ray vs capsule: through the side, along the axis, misses, from inside', () => {
  // Capsule along X from -1 to 1, radius 0.5.
  let span = rayCapsule(0, 0, -5, 0, 0, 1, -1, 0, 0, 1, 0, 0, 0.5);
  near(span[0], 4.5, 1e-9, 'side entry');
  near(span[1], 5.5, 1e-9, 'side exit');
  span = rayCapsule(-5, 0, 0, 1, 0, 0, -1, 0, 0, 1, 0, 0, 0.5);
  near(span[0], 3.5, 1e-9, 'cap entry');
  near(span[1], 6.5, 1e-9, 'cap exit');
  span = rayCapsule(1.2, 3, 0, 0, -1, 0, -1, 0, 0, 1, 0, 0, 0.5); // through the rounded end
  near(span[0], 3 - Math.sqrt(0.25 - 0.04), 1e-9, 'end cap entry');
  assert.equal(rayCapsule(0, 0.6, -5, 0, 0, 1, -1, 0, 0, 1, 0, 0, 0.5), null, 'passes above');
  assert.equal(rayCapsule(-5, 0.6, 0, 1, 0, 0, -1, 0, 0, 1, 0, 0, 0.5), null, 'parallel, outside');
  const inside = raycastHitboxes([{ part: 'chest', ax: -1, ay: 0, az: 0, bx: 1, by: 0, bz: 0, r: 0.5 }], 0, 0, 0, 0, 0, 1, 10);
  assert.equal(inside.t, 0);
  near(inside.tExit, 0.5, 1e-9);
  // Nearest of several, normal faces the shooter, maxDist respected.
  const boxes = [
    { part: 'far', ax: -1, ay: 0, az: 3, bx: 1, by: 0, bz: 3, r: 0.2 },
    { part: 'near', ax: -1, ay: 0, az: 1, bx: 1, by: 0, bz: 1, r: 0.2 },
  ];
  const hit = raycastHitboxes(boxes, 0, 0, -2, 0, 0, 1, 100);
  assert.equal(hit.part, 'near');
  near(hit.t, 2.8, 1e-9);
  near(hit.nz, -1, 1e-9);
  assert.equal(raycastHitboxes(boxes, 0, 0, -2, 0, 0, 1, 2.5), null, 'beyond maxDist');
});

test('every body part has a capsule and a standing soldier is 1.8 m tall', () => {
  const m = settle(new SoldierModel('US', null, { seed: 3 }), idle());
  const hb = m.getHitboxes([]);
  assert.deepEqual(hb.map((h) => h.part), HITBOX_PARTS);
  assert.equal(new Set(HITBOX_PARTS).size, 17);
  let top = -Infinity,
    bottom = Infinity;
  for (const h of hb) {
    top = Math.max(top, h.ay + h.r, h.by + h.r);
    bottom = Math.min(bottom, h.ay - h.r, h.by - h.r);
  }
  near(top, 1.8, 0.04, 'top of the helmet');
  near(bottom, 0, 0.03, 'soles');
});

test('bullets hit the zone they are aimed at', () => {
  const m = settle(new SoldierModel('GE', null, { seed: 5 }), idle());
  const hb = m.getHitboxes([]);
  const shoot = (x, y) => raycastHitboxes(hb, x, y, -10, 0, 0, 1, 100);
  assert.equal(shoot(0, 1.65).part, 'head');
  assert.equal(shoot(0, 1.33).part, 'chest');
  assert.equal(shoot(0, 1.12).part, 'abdomen');
  assert.equal(shoot(0, 0.88).part, 'pelvis');
  assert.match(shoot(0.1, 0.65).part, /thigh[LR]/);
  assert.match(shoot(0.1, 0.3).part, /shin[LR]/);
  assert.equal(shoot(0, 2.0), null, 'over the helmet');
  assert.equal(shoot(0.45, 1.2), null, 'beside the body');
  // A torso shot goes in through the front and out through the back.
  const h = shoot(0, 1.33);
  near(h.tExit - h.t, 0.25, 0.05, 'chest depth');
});

test('hitboxes follow the root position and facing', () => {
  const m = new SoldierModel('SU', null, { seed: 2 });
  m.root.position.set(10, 2, -4);
  settle(m, idle({ yaw: Math.PI / 2 })); // facing -X
  const hb = m.getHitboxes([]);
  // From the soldier's front (-X side) at chest height.
  const hit = raycastHitboxes(hb, 0, 2 + 1.33, -4, 1, 0, 0, 100);
  assert.equal(hit.part, 'chest');
  near(hit.nx, -1, 0.2, 'normal points back at the shooter');
});

test('prone soldiers are low, crouched ones lower than standing', () => {
  const heights = {};
  for (const [name, st] of [
    ['stand', 0],
    ['crouch', 1],
    ['prone', 2],
  ]) {
    const m = settle(new SoldierModel('US', null, { seed: 1 }), idle({ stance: st, stanceBlend: st }));
    const head = m.getHitboxes([]).find((h) => h.part === 'head');
    heights[name] = Math.max(head.ay, head.by);
  }
  assert.ok(heights.stand > 1.65 && heights.stand < 1.75, `stand ${heights.stand}`);
  assert.ok(heights.crouch > 0.95 && heights.crouch < 1.25, `crouch ${heights.crouch}`);
  assert.ok(heights.prone < 0.5, `prone ${heights.prone}`);
});

test('the bore points where the soldier aims', () => {
  const m = new SoldierModel('GE', null, { seed: 1 });
  m.setWeapon(buildGun('kar98k', mats), 'rifle');
  for (const [pitch, yaw] of [
    [0, 0],
    [0.3, 0],
    [-0.25, 0.4],
    [0.1, -0.5],
  ]) {
    settle(m, idle({ aiming: true, aimPitch: pitch, aimYawOffset: yaw }), 60);
    const want = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    assert.ok(m.aimDir.angleTo(want) < 0.03, `pitch ${pitch} yaw ${yaw}: off by ${m.aimDir.angleTo(want)}`);
    // The muzzle is in front of the shooter, at about shoulder height when level.
    if (pitch === 0 && yaw === 0) {
      assert.ok(m.muzzleWorld.z < -0.8, `muzzle z ${m.muzzleWorld.z}`);
      near(m.muzzleWorld.y, 1.5, 0.12, 'muzzle height');
    }
  }
});

test('planted feet do not slide while walking, strafing and running', () => {
  for (const [vx, vz] of [
    [0, -1.5],
    [1.2, 0],
    [0, 1.0],
    [0, -3.7],
  ]) {
    const m = new SoldierModel('US', null, { seed: 1 });
    const s = idle({ localVelX: vx, localVelZ: vz, speed: Math.hypot(vx, vz) });
    let x = 0,
      z = 0;
    const dt = 1 / 60;
    let worst = 0;
    const prev = [null, null];
    for (let i = 0; i < 240; i++) {
      x += vx * dt;
      z += vz * dt;
      m.root.position.set(x, 0, z);
      m.update(dt, s);
      m.anim.feet.forEach((f, k) => {
        const flat = f.planted && f.pitch <= 0.02;
        const wx = f.x + x,
          wz = f.z + z;
        if (flat && prev[k] && i > 60) worst = Math.max(worst, Math.hypot(wx - prev[k][0], wz - prev[k][1]));
        prev[k] = flat ? [wx, wz] : null;
      });
    }
    assert.ok(worst < 0.002, `foot slid ${worst} m per frame at (${vx}, ${vz})`);
  }
});

test('a dead soldier falls and comes to rest on the ground', () => {
  const ground = (x, z) => 0.2 * Math.sin(x * 0.5) + 0.1 * z;
  const m = new SoldierModel('SU', null, { seed: 4 });
  m.setWeapon(buildGun('kar98k', mats), 'rifle');
  m.setGround(ground);
  m.root.position.set(1, ground(1, 2), 2);
  const s = idle();
  settle(m, s, 30);
  s.alive = false;
  s.hitDir = { x: 0, z: 1 };
  for (let i = 0; i < 300; i++) {
    s.deathT = i / 60;
    m.update(1 / 60, s);
  }
  const hb = m.getHitboxes([]);
  for (const h of hb) {
    for (const [px, py, pz] of [
      [h.ax, h.ay, h.az],
      [h.bx, h.by, h.bz],
    ]) {
      const g = ground(px, pz);
      assert.ok(py - g > -0.03, `${h.part} under the ground by ${g - py}`);
      assert.ok(py - g < 0.45, `${h.part} still ${py - g} m up`);
    }
  }
  assert.ok(m.ragdoll.asleep || m.ragdoll.still > 0, 'ragdoll settled');
  // The dropped rifle lies on the ground too.
  assert.ok(m.muzzleWorld.y - ground(m.muzzleWorld.x, m.muzzleWorld.z) < 0.15, 'rifle on the ground');
});

test('levels of detail: 2 skinned meshes up close, 1 in the middle distance and far away', () => {
  const m = new SoldierModel('GE', null, { seed: 1 });
  const count = (lod) => m.meshes[lod].filter((x) => x.visible).length;
  assert.equal(count(0), 2);
  m.setLod(1);
  assert.equal(count(1), 1);
  assert.equal(count(0), 0);
  m.setLod(2);
  assert.equal(count(2), 1);
  assert.equal(count(1), 0);
  for (const mesh of m.meshes.flat()) assert.equal(mesh.skeleton.bones.length, 39);
});

// The most triangles any man may have, close up, in the middle distance and far
// away. (Of the first, 6.7k are the two sculpted hands: handMesh.js.)
const MOST_TRIANGLES = [46000, 5700, 1400];

test('every army and class builds at every level of detail within its triangle budget', () => {
  // (Full detail, within about 16 m and on the Heroes screen, has finer cloth
  // for its folds, closest at the elbows and knees where they are deep.)
  for (const f of ['US', 'GE', 'SU']) {
    for (const cls of ['infantry', 'recon', 'paratrooper', 'tanker']) {
      for (const role of ['rifle', 'smg']) {
        const m = new SoldierModel(f, null, { seed: 11, cls, role });
        m.prepareLods();
        for (let lod = 0; lod < 3; lod++) {
          const { meshes, triangles } = m.stats(lod);
          assert.ok(meshes >= 1 && meshes <= 2, `${f} ${cls} lod ${lod}: ${meshes} meshes`);
          assert.ok(triangles <= MOST_TRIANGLES[lod], `${f} ${cls} ${role} lod ${lod}: ${triangles} triangles`);
          for (const mesh of m.meshes[lod]) {
            const pos = mesh.geometry.attributes.position.array;
            for (let i = 0; i < pos.length; i += 97) assert.ok(Number.isFinite(pos[i]), `${f} ${cls} lod ${lod}: bad vertex`);
            const sw = mesh.geometry.attributes.skinWeight.array;
            for (let i = 0; i < sw.length; i += 4 * 13) near(sw[i] + sw[i + 1] + sw[i + 2] + sw[i + 3], 1, 1e-3, `${f} ${cls} skin weights`);
          }
        }
      }
    }
  }
});

test('no man is over his triangle budget: every uniform, with every kind of weapon and all he can carry', async () => {
  const { buildOutfit, buildPerson, personParams, mulberry, variantCount } = await import('../src/actors/soldierKit.js');
  // (The heaviest that fits a man's slots and equipment points: a knife and a
  // spade share a slot, and a belt-fed gun leaves no points for grenades.)
  const everything = (role) => ({ grenades: role !== 'mgBelt', pistol: true, binoculars: true, spade: true });
  const count = (b) => b.idx.length / 3;
  for (let lod = 0; lod < 3; lod++) {
    // The heaviest uniform and gear, and the heaviest head and hands, of each army.
    for (const f of ['US', 'GE', 'SU']) {
      let most = 0,
        who = '',
        bare = null;
      for (const cls of ['infantry', 'recon', 'paratrooper', 'tanker']) {
        for (let v = 0; v < variantCount(f, cls); v++) {
          for (const role of ['rifle', 'smg', 'mg', 'mgBelt', 'at']) {
            const { b, info } = buildOutfit(f, cls, v, lod, role, { carry: everything(role) });
            if (count(b) > most) [most, who] = [count(b), `${cls} ${v} ${role}`];
            bare ??= info;
          }
        }
      }
      let person = 0;
      for (let seed = 1; seed <= 12; seed++) person = Math.max(person, count(buildPerson(personParams(f, mulberry(seed * 977)), lod, bare)));
      assert.ok(most + person <= MOST_TRIANGLES[lod], `${f} ${who} lod ${lod}: ${most} and ${person} triangles`);
    }
  }
});

test('men in the same uniform share the work on it, whatever they are armed with and carry', async () => {
  const { buildOutfit, clearClothes, clothesKept } = await import('../src/actors/soldierKit.js');
  for (const [f, cls, v] of [
    ['US', 'infantry', 2],
    ['GE', 'infantry', 0],
    ['GE', 'paratrooper', 0],
    ['SU', 'recon', 0],
    ['SU', 'tanker', 0],
  ]) {
    for (const lod of [0, 1, 2]) {
      const say = `${f} ${cls} lod ${lod}`;
      const other = () => buildOutfit(f, cls, v, lod, 'mgBelt', { carry: { grenades: true, spade: true } });
      clearClothes();
      const fresh = other();
      clearClothes();
      const first = buildOutfit(f, cls, v, lod, 'rifle');
      const kept = clothesKept();
      const second = other();
      assert.equal(kept, 1, `${say}: clothes kept`);
      assert.equal(clothesKept(), 1, `${say}: made again for another weapon`);
      // The clothes are the first points of both, and the second man looks as
      // he would have if he had been first.
      let same = 0;
      while (same < first.b.pos.length && first.b.pos[same] === second.b.pos[same]) same++;
      assert.ok(same / 3 > first.b.count * 0.3, `${say}: ${same / 3} of ${first.b.count} points shared`);
      assert.deepEqual(second.info, fresh.info, `${say}: what the man is told of it`);
      for (const list of ['pos', 'nor', 'uv', 'col', 'si', 'sw', 'mat', 'idx']) assert.deepEqual(second.b[list], fresh.b[list], `${say}: ${list}`);
    }
  }
  clearClothes();
});

test('the fingers close round the grip of a held rifle', () => {
  const m = new SoldierModel('US', null, { seed: 2 });
  m.setWeapon(buildGun('kar98k', mats), 'rifle');
  settle(m, idle({ aiming: true }), 40);
  const bend = (name) => 2 * Math.acos(Math.min(1, Math.abs(m.pose.q[m.bones.findIndex((b) => b.name === name)].w)));
  // (Both joints together: how the bend is shared follows the shape of the wood.)
  const closed = (f) => bend(`${f}1`) + bend(`${f}2`);
  for (const f of ['middleR', 'ringR', 'pinkyR', 'middleL']) assert.ok(closed(f) > 1.2, `${f} bent ${closed(f)}`);
  // The trigger finger stays straighter than the others.
  assert.ok(closed('indexR') < closed('middleR'), 'trigger finger');
});

test('the support hand takes a front grip, a fore-end or a bare launcher tube, at every gun detail', () => {
  const cases = [
    ['kar98k', 'rifle', 'fore'],
    ['panzerschreck', 'launcher', 'vertical'],
    ['bazooka_m1a1', 'launcher', 'tube'],
  ];
  for (const [id, kind, grip] of cases) {
    for (const lod of [0, 1, 2]) {
      const m = new SoldierModel('US', null, { seed: 4 });
      m.setWeapon(buildGun(id, mats, { lod }), kind);
      assert.equal(m.arms.info.leftGrip, grip, `${id} at gun LOD ${lod}`);
      settle(m, idle({ aiming: true }), 40);
      // The left hand reaches its hold on the gun (within 4 cm).
      const want = m.arms.handL.p;
      const hand = m.bones.find((b) => b.name === 'handL').getWorldPosition(new THREE.Vector3());
      assert.ok(hand.distanceTo(want) < 0.04, `${id} LOD ${lod}: left hand ${hand.distanceTo(want).toFixed(3)} m off its hold`);
    }
  }
});

test('riders sit on the saddle and reach the grips and pedals', () => {
  for (const style of ['bicycle', 'motorcycle']) {
    const m = new SoldierModel('GE', null, { seed: 3 });
    m.setWeapon(buildGun('kar98k', mats), 'rifle');
    const hip = new THREE.Vector3(5, 0.95, -2);
    const ride = {
      style,
      hip,
      yaw: 0.6,
      lean: 0.1,
      pitch: 0,
      handL: null,
      handR: null,
      footL: null,
      footR: null,
      pedal: style === 'bicycle' ? 1 : null,
      footDown: 0,
    };
    // Grips 55 cm ahead and 8 cm above the saddle, 52 cm apart; pedals or footboards below.
    const local = (x, y, z) => new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), ride.yaw).add(hip);
    ride.handL = local(-0.26, 0.08, -0.55);
    ride.handR = local(0.26, 0.08, -0.55);
    ride.footL = local(-0.12, style === 'bicycle' ? -0.55 : -0.5, style === 'bicycle' ? -0.12 : -0.15);
    ride.footR = local(0.12, style === 'bicycle' ? -0.75 : -0.5, style === 'bicycle' ? 0.05 : -0.15);
    m.root.position.copy(hip);
    settle(m, idle({ yaw: ride.yaw, ride }), 30);
    m.root.updateMatrixWorld(true);
    const world = (bone, out = new THREE.Vector3()) => m.bones[bone].getWorldPosition(out);
    // Hips between the hip joints on the saddle point.
    const mid = world(13).add(world(16)).multiplyScalar(0.5);
    assert.ok(mid.distanceTo(hip) < 0.03, `${style}: hips ${mid.distanceTo(hip)} m off the saddle`);
    // Hands at the grips (the grip passes ~3 cm in front of the wrist axis, 8 cm down the hand).
    for (const [b, t] of [
      [8, ride.handL],
      [12, ride.handR],
    ])
      assert.ok(world(b).distanceTo(t) < 0.12, `${style}: hand ${world(b).distanceTo(t)} m from its grip`);
    // Ankles near their pedal or footboard (the ball of the foot is on it).
    for (const [b, t] of [
      [15, ride.footL],
      [18, ride.footR],
    ])
      assert.ok(world(b).distanceTo(t) < 0.2, `${style}: foot ${world(b).distanceTo(t)} m from its target`);
    // The weapon is slung, and the hit zones follow the rider.
    assert.equal(m.arms.holderOut, 'sling');
    const head = m.getHitboxes([]).find((h) => h.part === 'head');
    assert.ok(head.ay > hip.y + 0.4, `${style}: head at ${head.ay}`);
  }
});

test('first person: with every gun the hands stay on the forearms and on their holds, at the hip, aimed, sprinting, reloading and on the bolt', async () => {
  // A stand-in for the page's canvas (the view model paints a few small textures).
  const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {}, data: new Uint8ClampedArray(16) })), set: (t, k, v) => ((t[k] = v), true) });
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
  const { ViewModel } = await import('../src/weapons/viewmodel.js');
  const { WEAPONS } = await import('../src/weapons/defs.js');
  const { Atmosphere } = await import('../src/ballistics/atmosphere.js');
  const vm = new ViewModel({ get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) }, 'US', null);
  const cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.01, 30);
  cam.position.set(0, 1.6, 0);
  cam.updateMatrixWorld();
  const base = { aiming: false, sprinting: false, speed: 0, onGround: true, stance: 0, lookDelta: [0, 0], sway: { yaw: 0, pitch: 0 }, blocked: false, light: 1, sunDir: new THREE.Vector3(0.4, 0.8, 0.3).normalize(), sunColor: new THREE.Color(1, 1, 1), sunIntensity: 3, ambient: 1 };
  const atm = new Atmosphere(0, 15);
  const steps = ['boltOpen', 'boltBack', 'boltForward', 'clip', 'round', 'clipIn', 'boltRelease', 'magOut', 'magIn', 'charge', 'coverOpen', 'load'];
  const arms = vm.fpArms;
  let n = 0;
  for (const [id, def] of Object.entries(WEAPONS)) {
    if (def.type === 'grenade') continue;
    vm.setWeapon(def, atm);
    const check = (what) => {
      n++;
      for (const side of [1, -1]) {
        const gap = arms.wristGap(side);
        assert.ok(gap < 1e-4, `${id} ${what}: ${side > 0 ? 'right' : 'left'} hand ${(gap * 100).toFixed(1)} cm off the end of the forearm`);
      }
    };
    const run = (ctx, frames) => {
      vm.stopAction();
      for (let i = 0; i < frames; i++) vm.update(1 / 60, cam, ctx);
    };
    run(base, 90);
    check('at the hip');
    // At the hip the support hand closes on the fore-end (its palm within 1.2 cm
    // of where it was fitted to the wood).
    if (arms.foreHeld) {
      const H = arms.bones[8];
      const fit = arms.info.fit ? arms.rowL : [0, 0, 0];
      const palm = new THREE.Vector3(0.019 + arms.fore.r + fit[0], -0.06 - fit[1], -fit[2]).applyQuaternion(H.quaternion).add(H.position);
      const axis = arms.fore.c.clone().applyQuaternion(vm.gun.root.quaternion).add(vm.gun.root.position);
      const dir = arms.fore.axis.clone().applyQuaternion(vm.gun.root.quaternion);
      const off = palm.sub(axis);
      off.addScaledVector(dir, -off.dot(dir));
      assert.ok(off.length() < 0.012, `${id}: the left hand ${(off.length() * 100).toFixed(1)} cm from the fore-end`);
    }
    run({ ...base, aiming: true }, 90);
    check('aimed');
    run({ ...base, sprinting: true }, 90);
    check('sprinting');
    for (const st of steps) {
      run(base, 20);
      vm.playStep(st, 0.6);
      for (let i = 0; i < 18; i++) vm.update(1 / 60, cam, base);
      check(st);
    }
  }
  assert.ok(n > 400, `checked ${n} poses`);
});

test('first person: on long guns the fingers close on the wood, not through it', async () => {
  const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {}, data: new Uint8ClampedArray(16) })), set: (t, k, v) => ((t[k] = v), true) });
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
  const { ViewModel } = await import('../src/weapons/viewmodel.js');
  const { WEAPONS } = await import('../src/weapons/defs.js');
  const { Atmosphere } = await import('../src/ballistics/atmosphere.js');
  const { gunShape, handOnGun } = await import('../tools/gunShape.mjs');
  const { loadDownloadedGarand } = await import('../src/weapons/models/downloaded.js');
  // The downloaded Garand too (the game's default), read from its file.
  const file = readFileSync(new URL('../assets/models/m1_garand_rookieray.glb', import.meta.url));
  const fetch0 = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) });
  assert.ok(await loadDownloadedGarand(['m1_garand_rookieray.glb']), 'the downloaded Garand');
  globalThis.fetch = fetch0;
  const vm = new ViewModel({ get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) }, 'US', null);
  const cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.01, 30);
  cam.position.set(0, 1.6, 0);
  cam.updateMatrixWorld();
  const base = { aiming: false, sprinting: false, speed: 0, onGround: true, stance: 0, lookDelta: [0, 0], sway: { yaw: 0, pitch: 0 }, blocked: false, light: 1, sunDir: new THREE.Vector3(0.4, 0.8, 0.3).normalize(), sunColor: new THREE.Color(1, 1, 1), sunIntensity: 3, ambient: 1 };
  const atm = new Atmosphere(0, 15);
  const arms = vm.fpArms;
  let checked = 0;
  for (const gun of ['m1_garand', 'm1_garand:download', 'm1903', 'm1_carbine', 'bar_m1918a2', 'kar98k', 'gewehr43', 'mosin_9130', 'svt40']) {
    const [id, model = 'code'] = gun.split(':');
    vm.garandModel = model;
    vm.setWeapon(WEAPONS[id], atm);
    assert.equal(vm.variant, model, `${gun}: the model`);
    for (let i = 0; i < 90; i++) vm.update(1 / 60, cam, base);
    // No finger goes into the gun (the reported fault: closed round a circle, they
    // came out through the top of the handguard), and they wrap it: measured on
    // the drawn hand against the gun's own solid shape.
    const at = arms.fore.c;
    const S = gunShape(vm.gun, [at.x - 0.08, at.y - 0.1, at.z - 0.13], [at.x + 0.08, at.y + 0.1, at.z + 0.13], 0.0025);
    vm.gun.root.updateMatrixWorld(true);
    arms.root.updateMatrixWorld(true);
    const hand = handOnGun(arms.bones, vm.gun.root, -1, S);
    // With a peep sight close to the eye (the Garand's) the left fingers also keep
    // out of what the eye sees through it (the reported fault: a fingertip in the
    // lower right of the peep). Every hole is taken as the Garand's, 3 mm in
    // radius, the widest we have.
    const V = vm.sighting?.kind === 'aperture' && vm.sighting.eyeRelief <= 0.12 ? vm.sighting : null;
    if (id === 'm1_garand') assert.ok(V, `${gun}: the peep`);
    for (const name of ['index', 'middle', 'ring', 'pinky']) {
      const f = hand[name];
      assert.ok(f.deep < 0.004, `${gun}: the left ${name} finger is ${(f.deep * 1000).toFixed(1)} mm in the wood`);
      assert.ok(f.gap < 0.004, `${gun}: the left ${name} finger is ${(f.gap * 1000).toFixed(1)} mm off the wood`);
      if (V) {
        const rel = f.tip.clone().sub(V.eye);
        const along = rel.dot(V.losDir);
        assert.ok(rel.addScaledVector(V.losDir, -along).length() > (along * 0.003) / V.eyeRelief + 0.004, `${gun}: the left ${name} fingertip shows through the peep (${((rel.length() - (along * 0.003) / V.eyeRelief) * 1000).toFixed(1)} mm, ${f.tip.toArray().map((x) => (x * 1000).toFixed(0))})`);
      }
      checked++;
    }
  }
  assert.equal(checked, 36);
});

test('first person: a hit knocks the gun once and it settles, with no shaking', async () => {
  const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {}, data: new Uint8ClampedArray(16) })), set: (t, k, v) => ((t[k] = v), true) });
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
  const { ViewModel } = await import('../src/weapons/viewmodel.js');
  const { WEAPONS } = await import('../src/weapons/defs.js');
  const { Atmosphere } = await import('../src/ballistics/atmosphere.js');
  const vm = new ViewModel({ get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) }, 'US', null);
  const cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.01, 30);
  cam.position.set(0, 1.6, 0);
  cam.updateMatrixWorld();
  const base = { aiming: false, sprinting: false, speed: 0, onGround: true, stance: 0, lookDelta: [0, 0], sway: { yaw: 0, pitch: 0 }, blocked: false, light: 1, sunDir: new THREE.Vector3(0.4, 0.8, 0.3).normalize(), sunColor: new THREE.Color(1, 1, 1), sunIntensity: 3, ambient: 1 };
  for (const id of ['m1911a1', 'bazooka_m1a1', 'm1_garand']) {
    vm.setWeapon(WEAPONS[id], new Atmosphere(0, 15));
    for (let i = 0; i < 60; i++) vm.update(1 / 60, cam, base);
    const rest = vm.gun.root.getWorldQuaternion(new THREE.Quaternion());
    vm.jolt(1.3); // a heavy hit
    const q = new THREE.Quaternion();
    let far = 0;
    for (let i = 0; i < 45; i++) {
      vm.update(1 / 60, cam, base);
      far = Math.max(far, vm.gun.root.getWorldQuaternion(q).angleTo(rest));
    }
    assert.ok(far > 0.01 && far < 0.06, `${id}: knocked ${far} rad`);
    assert.ok(q.angleTo(rest) < 0.004, `${id}: settled back within 0.75 s (${q.angleTo(rest)} rad off)`);
  }
  // And the hold's sway (breathing, drift) stays smooth after a hit: no new random
  // push every frame (which read as the gun shaking for a second after each hit).
  const { PlayerController } = await import('../src/game/player.js');
  const s = { body: { stance: 0, breath: 0, moving: 0 }, weapon: { def: { mass: 1.1 } }, armWound: 0.5, supported: false, aiming: false, hitFlinch: 1 };
  const p = { soldier: s, sway: { pitch: 0, yaw: 0 }, drift: { yaw: 0, pitch: 0, vy: 0, vp: 0 }, adsTime: 0, holdingBreath: false, breathHold: 0, breathDebt: 0, swayT: 0 };
  let last = null,
    jump = 0;
  for (let i = 0; i < 60; i++) {
    PlayerController.prototype._updateSway.call(p, 1 / 60);
    if (last) jump = Math.max(jump, Math.abs(p.sway.pitch - last[0]), Math.abs(p.sway.yaw - last[1]));
    last = [p.sway.pitch, p.sway.yaw];
  }
  assert.ok(jump < 0.0005, `the sway jumps ${jump} rad in a frame`);
});

test('a kept outfit, packed small, builds the very same soldier', async () => {
  // (The outfits kept for the middle and far levels of detail are packed into
  // plain number lists a quarter the size: soldierGeo.js pack.)
  const { buildOutfit, buildPerson, personParams, mulberry } = await import('../src/actors/soldierKit.js');
  const { SkinBuilder } = await import('../src/actors/soldierGeo.js');
  for (const [faction, lod] of [
    ['US', 1],
    ['GE', 2],
  ]) {
    const { b, info } = buildOutfit(faction, 'infantry', 1, lod, 'rifle');
    const person = personParams(faction, mulberry(7));
    const whole = () => new SkinBuilder(1).append(b).append(buildPerson(person, lod, info)).toGeometry();
    const loose = whole();
    const count = b.count;
    assert.equal(b.pack(), b);
    assert.equal(b.count, count);
    const packed = whole();
    for (const name of Object.keys(loose.attributes)) assert.deepEqual(packed.attributes[name].array, loose.attributes[name].array, `${faction} lod ${lod}: ${name}`);
    assert.deepEqual(packed.index.array, loose.index.array, `${faction} lod ${lod}: triangles`);
    assert.ok(count > 300, `${count} points`);
    // (How the game puts the two together.)
    const joined = SkinBuilder.join(b, buildPerson(person, lod, info)).toGeometry();
    for (const name of Object.keys(loose.attributes)) assert.deepEqual(joined.attributes[name].array, loose.attributes[name].array, `${faction} lod ${lod}: ${name}, joined`);
    assert.deepEqual(joined.index.array, loose.index.array, `${faction} lod ${lod}: triangles, joined`);
  }
});
