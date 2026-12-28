// Hands and arms at work, things seen to be wrong in films of battles and in
// the player's own view (or, the first, brought in while putting those right).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ownArms } from '../tools/fp_scene.mjs';
import { checkAction } from '../tools/action_check.mjs';
import { man, STATES } from '../tools/pose_check.mjs';
import { B } from '../src/actors/soldierRig.js';
import { ROW, decode } from '../src/actors/handFit.js';
import { HOLDS_FP } from '../src/actors/handHoldsFP.js';
import { grenadeInFist } from '../src/game/soldierView.js';
import { buildGun } from '../src/weapons/models/index.js';
import { makeGunMaterials } from '../src/weapons/models/materials.js';

test('loading a pistol lying down, the magazine does not leap about with the hand', () => {
  for (const gun of ['p38', 'm1911a1']) {
    const { leap } = checkAction(gun, 'reload', 'lying', { kinds: ['leap'] }).bad;
    assert.ok(!(leap?.over > 5), `${gun}: ${leap?.what}, ${leap?.over.toFixed(1)} cm a frame past the limit`);
  }
});

test('lowering a gun they do not swing round all at once', () => {
  for (const gun of ['m1_garand', 'gewehr43']) {
    const { m } = man(gun, 0, { surface: false });
    m.anim.time = 3;
    for (let i = 0; i < 120; i++) m.update(1 / 60, { ...STATES.stand, aiming: true });
    let was = m.anim.standIn,
      most = 0;
    for (let i = 0; i < 60; i++) {
      m.update(1 / 60, { ...STATES.stand, aiming: false });
      most = Math.max(most, Math.abs(m.anim.standIn - was));
      was = m.anim.standIn;
    }
    assert.ok(most < 0.1, `${gun}: ${(most * 100).toFixed(0)} hundredths of the way in one frame`);
  }
});

test('a grenade thrown with another weapon in hand is seen in the fist until it flies', async () => {
  await ownArms(); // (a stand-in for the page its small pictures are drawn on)
  const { m } = man('m1_garand', 0, { surface: false });
  m.arms.near = true;
  const mats = makeGunMaterials({ get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) });
  const game = { world: { shadows: { prepare() {} } } };
  const id = 'mk2_grenade';
  const s = { model: m, view: { guns: new Map([[`${id}@fist`, buildGun(id, mats)]]) }, throwing: { w: { def: { id, type: 'grenade' } } } };
  const st = { action: 'throw', actionT: 0.4, alive: true };
  m.arms.released = false;
  grenadeInFist(game, s, st);
  assert.equal(s.view.fist?.root.visible, true);
  assert.equal(s.view.fist.root.parent, m.bones[B.handR]);
  m.arms.released = true;
  grenadeInFist(game, s, st);
  assert.equal(s.view.fist.root.visible, false, 'it has flown');
});

test('his own hand is round a magazine with all its fingers, and over a bolt handle, not under it', () => {
  for (const gun of ['m1_carbine', 'm1a1_carbine', 'thompson_m1a1', 'mp40', 'pps43']) {
    const row = decode(HOLDS_FP[gun].mag[3]);
    const bent = row[ROW.index] + row[ROW.index + 1];
    assert.ok(bent > 1, `${gun}: the first finger is bent only ${bent.toFixed(2)} rad`);
  }
  // (The gun as it is held at that work: viewmodel.js AT_WORK.)
  const gunQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0.3, 0.12));
  for (const gun of ['mosin_pu', 'm1903a1_unertl', 'kar98k'])
    for (const job of ['bolt', 'boltUp']) {
      const [side, , at] = HOLDS_FP[gun][job];
      const palm = new THREE.Vector3(-side, 0, 0).applyQuaternion(new THREE.Quaternion(at[3], at[4], at[5], at[6]).normalize()).applyQuaternion(gunQ);
      assert.ok(palm.y < 0.1, `${gun} ${job}: the palm faces up, ${palm.y.toFixed(2)}`);
    }
});
