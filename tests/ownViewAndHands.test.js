// The player's own view and the hands of others: things seen to be wrong in
// pictures of the game. Each of these fails on the code from before it was put
// right.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ownArms, DT } from '../tools/fp_scene.mjs';
import { man, STATES } from '../tools/pose_check.mjs';
import { B } from '../src/actors/soldierRig.js';
import { coverTurn } from '../src/actors/soldierReload.js';
import { carried } from '../src/game/soldierView.js';
import { Effects } from '../src/render/effects.js';
import { HOLDS_FP } from '../src/actors/handHoldsFP.js';
import { ROW, decode } from '../src/actors/handFit.js';
import { makeGunMaterials } from '../src/weapons/models/materials.js';

const DEG = 180 / Math.PI;
const settled = (id, st, n = 150) => {
  const { m } = man(id, 0, { surface: false });
  m.anim.time = 3;
  m.anim.habit = 0.4;
  for (let i = 0; i < n; i++) m.update(1 / 60, { ...STATES.stand, ...st });
  return m;
};

test('the steel of his own gun has a brightest it gets, and nobody else\'s does', async () => {
  await ownArms(); // (a stand-in for the page its small pictures are drawn on)
  const steel = (fp) => Object.entries(makeGunMaterials({ get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) }, { firstPerson: fp })).filter(([k, m]) => /^steel/.test(k) && m.defines);
  const own = steel(true);
  assert.ok(own.length > 1);
  for (const [k, m] of own) assert.ok(+m.defines.GUN_SHEEN > 0 && +m.defines.GUN_SHEEN < 0.4, `${k}: ${m.defines.GUN_SHEEN}`);
  for (const [k, m] of steel(false)) assert.equal(m.defines.GUN_SHEEN, undefined, k);
});

test('aiming a rifle, his right hand is down out of the picture', async () => {
  const { vm, cam, atm, still } = await ownArms();
  const { WEAPONS } = await import('../src/weapons/defs.js');
  for (const id of ['kar98k', 'mp40', 'svt40']) {
    vm.stopAction();
    vm.setWeapon(WEAPONS[id], atm);
    for (let i = 0; i < 40; i++) vm.update(DT, cam, still);
    for (let i = 0; i < 90; i++) vm.update(DT, cam, { ...still, aiming: true });
    vm.fpArms.root.updateMatrixWorld(true);
    const under = cam.position.y - vm.fpArms.bones[B.handR].getWorldPosition(new THREE.Vector3()).y;
    assert.ok(under > 0.15, `${id}: his wrist is ${(under * 100).toFixed(0)} cm under his eye (1 to 5)`);
  }
});

test('a bandage is seen: the gun goes down, the hands work, and it is up again when he aims', async () => {
  const { vm, cam, atm, still } = await ownArms();
  const { WEAPONS } = await import('../src/weapons/defs.js');
  vm.stopAction();
  vm.setWeapon(WEAPONS.kar98k, atm);
  for (let i = 0; i < 40; i++) vm.update(DT, cam, still);
  let t = 0;
  for (; t < 1.6; t += DT) vm.update(DT, cam, { ...still, dressing: { t, dur: 3.2 } });
  assert.equal(vm.gun.root.visible, false, 'the rifle is out of the way');
  assert.equal(vm.dressing?.root.visible, true, 'and the bandage is there');
  for (let i = 0; i < 40; i++, t += DT) vm.update(DT, cam, { ...still, aiming: true, dressing: { t, dur: 3.2 } });
  assert.equal(vm.gun.root.visible, true, 'he aims: the rifle is back');
  assert.equal(vm.dressing.root.visible, false);
});

test('a feed cover opens upward, whichever end its hinge is at', () => {
  for (const id of ['mg42', 'mg34', 'm1919a6']) {
    const cover = man(id, 0, { surface: false }).m.arms.info.parts.cover;
    const box = new THREE.Box3();
    cover.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(cover.matrixWorld).invert();
    cover.traverse((o) => o.isMesh && (o.geometry.computeBoundingBox(), box.union(o.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)))));
    const far = new THREE.Vector3(0, 0, Math.abs(box.min.z) > Math.abs(box.max.z) ? box.min.z : box.max.z);
    assert.ok(far.applyAxisAngle(new THREE.Vector3(1, 0, 0), coverTurn(cover) * 0.8).y > 0.02, id);
  }
});

test('a bolt handle on the right is drawn by the right hand', () => {
  for (const id of ['thompson_m1a1', 'svt40', 'm1919a6', 'mg42', 'mp34', 'fg42']) {
    const m = settled(id, {}, 60);
    const { info } = m.arms;
    let best = 9;
    const at = new THREE.Vector3(),
      hand = new THREE.Vector3();
    for (let t = 0.8; t < 1; t += 1 / 240) {
      m.update(1 / 60, { ...STATES.stand, action: 'reload', actionT: t });
      const wrist = m.mp.p[B.handR];
      m.arms.G.point(info.anchors.boltHandle, at);
      best = Math.min(best, hand.copy(wrist).distanceTo(at));
    }
    assert.ok(best < 0.14, `${id}: his right wrist comes no nearer than ${(best * 100).toFixed(0)} cm`);
  }
});

test('aiming men stand over bent knees', () => {
  for (const id of ['m1_garand', 'mp40', 'mg42']) {
    const { p } = settled(id, { aiming: true }).mp;
    for (const [a, b, c] of [[B.thighL, B.shinL, B.footL], [B.thighR, B.shinR, B.footR]]) {
      const bend = 180 - p[a].clone().sub(p[b]).angleTo(p[c].clone().sub(p[b])) * DEG;
      if (a === B.thighL) assert.ok(bend > 16, `${id}: the left knee bent ${bend.toFixed(0)} degrees (13)`);
      assert.ok(bend > 14 && bend < 40, `${id}: ${bend.toFixed(0)}`);
    }
  }
});

test('the grenade he throws is not at his belt as well', () => {
  const grenade = { def: { id: 'stielhandgranate24', type: 'grenade' }, loaded: 1, spareMags: [] },
    rifle = { def: { id: 'kar98k', type: 'rifle' }, loaded: 5, spareMags: [] };
  const s = { weapons: [rifle, null, grenade], weapon: rifle };
  const there = JSON.stringify(carried(s));
  s.weapon = grenade;
  assert.notEqual(JSON.stringify(carried(s)), there);
});

test('the flash of another man\'s shot is at the muzzle that is drawn', () => {
  const g = Object.assign(Object.create(Effects.prototype), { camPos: new THREE.Vector3(50, 0, 0), lights: [], flashes: [], q: { count: 1 }, add: { list: [] }, alpha: { list: [] } });
  // (Fired beside his eye, as shots come in online.)
  g.muzzle(0, 1.6, -0.3, 0, 0, -1, 0.8);
  const man1 = {},
    muzzle = new THREE.Vector3(0.1, 1.2, -0.9);
  g.flashAt(man1, new THREE.Vector3(0, 1.6, 0), muzzle, new THREE.Vector3(0, 0, -1));
  for (const p of g.add.list) assert.ok(Math.hypot(p.x - muzzle.x, p.y - muzzle.y) < 1e-6 && p.z < muzzle.z && p.z > muzzle.z - 0.2);
  g.flashAt({}, new THREE.Vector3(0, 1.6, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1));
  assert.ok(g.add.list.every((p) => p.y > 1), 'and no other man takes it');
});

test('his left sleeve is not wrung thin at the elbow', async () => {
  const own = await ownArms();
  const { BIND } = await import('../src/actors/soldierRig.js');
  const b = BIND[B.handL].clone().sub(BIND[B.forearmL]).normalize();
  for (const id of ['kar98k', 'thompson_m1a1', 'mg42']) {
    own.play(id, () => {}, ['hold']);
    const A = own.vm.fpArms.bones;
    // How far the forearm is turned about its own length against the upper arm.
    const q = A[B.upperArmL].quaternion.clone().invert().multiply(A[B.forearmL].quaternion);
    const t = new THREE.Quaternion().setFromUnitVectors(b, b.clone().applyQuaternion(q)).invert().multiply(q);
    const turn = Math.abs(2 * Math.atan2(t.x * b.x + t.y * b.y + t.z * b.z, t.w)) * DEG;
    assert.ok(Math.min(turn, 360 - turn) < 50, `${id}: ${turn.toFixed(0)} degrees`);
  }
});

test('a knife is held by its handle, which is right side out, below the guard', async () => {
  const { WEAPONS } = await import('../src/weapons/defs.js');
  const { buildGun } = await import('../src/weapons/models/index.js');
  const { gunShape } = await import('../tools/gunShape.mjs');
  const mats = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
  for (const id of ['knife_m3', 'knife_nr40']) {
    assert.ok(WEAPONS[id]);
    const S = gunShape(buildGun(id, mats), [-0.1, -0.14, -0.17], [0.1, 0.16, 0.13], 0.002);
    assert.ok(S.at(0, 0, 0) < -0.005, `${id}: the handle is hollow`);
  }
  const own = await ownArms();
  const { fitOf, ROW_R } = await import('../src/actors/handFit.js');
  for (const id of ['knife_m3', 'knife_nr40']) {
    own.play(id, () => {}, ['hold']);
    const A = own.vm.fpArms;
    // (The thumb as it was fitted to it, not by an older hand's.)
    const mid = fitOf(id).R.slice(3 * ROW_R + 3, 3 * ROW_R + 6);
    [...A.rowR.slice(3, 6)].forEach((x, i) => assert.ok(Math.abs(x - mid[i]) < 0.15, `${id}: the thumb is bent ${x.toFixed(2)}, fitted ${mid[i].toFixed(2)}`));
  }
});

test('loading a revolver, the fingers that hold nothing are half closed, not spread stiff', () => {
  for (const [gun, job] of [['m1917_revolver', 'crane'], ['m1917_revolver', 'moon'], ['nagant_m1895', 'gate']]) {
    const row = decode(HOLDS_FP[gun][job][3]);
    for (const f of ['ring', 'pinky']) {
      const bend = (row[ROW[f]] + row[ROW[f] + 1]) * DEG;
      assert.ok(bend > 80, `${gun}, ${job}: the ${f} finger is bent ${bend.toFixed(0)} degrees`);
    }
  }
});

test("a wrench in another soldier's hand does not flash white in the sun", async () => {
  await ownArms(); // (a stand-in for the page, as above)
  const mats = makeGunMaterials({ get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) });
  for (const k of ['toolSteel', 'toolBright']) assert.ok(+mats[k]?.defines.GUN_SHEEN <= 0.5, `${k}: ${mats[k]?.defines.GUN_SHEEN}`);
});

test('a rifle slung on the back lies against it, not a hand off it', () => {
  // (26 cm behind the middle of the chest at the shoulder before; its muzzle
  // stood away from them.)
  const { m } = man('m1_garand', 0, { surface: false });
  for (let i = 0; i < 90; i++) m.update(1 / 60, { ...STATES.stand, action: 'bandage', actionT: 0.5 });
  const { arms, mp } = m;
  arms._sling(arms.G);
  const q = mp.q[B.chest].clone().invert(),
    { trigger } = arms.info.anchors;
  const off = arms.G.point(new THREE.Vector3(0, 0, trigger.z - 0.28), new THREE.Vector3()).sub(mp.p[B.chest]).applyQuaternion(q).z;
  assert.ok(off > 0.08 && off < 0.2, `${(off * 100).toFixed(1)} cm behind the middle of the chest`);
});

test('firing right at a wall, the elbow of the shooting arm hangs below the shoulder', async () => {
  // (It stood out sideways, up to 6 cm higher than the shoulder, like a sleeve cut off beside the ear.)
  const { man } = await import('../tools/pose_check.mjs');
  const { Box } = await import('../src/physics/collision.js');
  const { Room } = await import('../src/actors/soldierRoom.js');
  const { B: bones } = await import('../src/actors/soldierRig.js');
  const wall = new Box(0, 1.5, -0.95, 3, 1.5, 0.5);
  for (const gun of ['m1_garand', 'kar98k', 'svt40', 'ppsh41', 'bar_m1918a2', 'mg42'])
    for (const stance of [0, 1]) {
      const { m } = man(gun, 0, { surface: false });
      m.setRoom(new Room((a, b, c, d, e, f, list) => void ((list.length = 0), list.push(wall))));
      const state = { stance, stanceBlend: stance, speed: 0, localVelX: 0, localVelZ: 0, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: true, recoil: 0, action: null, actionT: 0, alive: true };
      for (let i = 0; i < 210; i++) m.update(1 / 60, { ...state, recoil: i > 140 && i < 147 ? 1 : 0 });
      const up = m.mp.p[bones.forearmR].y - m.mp.p[bones.upperArmR].y;
      assert.ok(up < -0.04, `${gun} ${stance ? 'crouched' : 'standing'}: elbow ${(up * 100).toFixed(1)} cm over the shoulder`);
    }
});
