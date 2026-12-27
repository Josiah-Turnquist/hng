// The gun is no more than 4 cm into him where it used to run deeper: slung over
// his back and on its way there, and a rifle carried in one hand at a sprint
// (actors/soldierArms.js; tools/battle_watch.mjs counts it in the battles).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SoldierModel } from '../src/actors/soldierModel.js';
import { buildGun } from '../src/weapons/models/index.js';
import { WEAPONS } from '../src/weapons/defs.js';
import { deepest, kindOf } from '../tools/pose_check.mjs';
import { bodySurface } from '../tools/bodySurface.mjs';

const mats = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
const LIMIT = 4; // cm
const ARMS = 4.5; // (his arms, which go round it as it passes)
const base = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, onGround: true, yaw: 0, alive: true, action: null, actionT: 0 };

function worst(id, army, seconds, state, { habit = 0.6, seed = 3 } = {}) {
  const m = new SoldierModel(army, null, { seed, lod: 1 });
  m.anim.habit = habit;
  m.setWeapon(buildGun(WEAPONS[id].model, mats, { lod: 1 }), kindOf(id));
  m.arms.near = true;
  const who = { m, S: bodySurface(m) },
    out = {};
  for (let k = 0; k < 40; k++) m.update(1 / 60, { ...base, ...state(0) });
  let deep = 0,
    where = '';
  for (let k = 0; k < seconds * 60; k++) {
    m.update(1 / 60, { ...base, ...state(k / 60) });
    if (k % 2) continue;
    deepest(who, out, () => -99);
    const x = 100 * out.body - (/arm/i.test(out.where) ? ARMS - LIMIT : 0);
    if (x > deep) (deep = x), (where = `${out.where} at ${(k / 60).toFixed(2)} s`);
  }
  return { deep, where };
}

for (const [id, army] of [['ppsh41', 'SU'], ['svt40', 'SU'], ['m1_garand', 'US'], ['gewehr43', 'GE'], ['panzerschreck', 'GE']])
  test(`binding a wound, the ${id} on his back is not in it`, () => {
    for (const stance of [0, 1, 2])
      for (const aiming of [false, true]) {
        const r = worst(id, army, 4, (t) => ({ stance, stanceBlend: stance, aiming, action: 'bandage', actionT: t / 4 }));
        assert.ok(r.deep < LIMIT, `stance ${stance}, ${aiming ? 'aiming' : 'not aiming'}: ${r.deep.toFixed(1)} cm, ${r.where}`);
      }
  });

test('at a sprint the rifle in one hand does not run into his leg', () => {
  for (const [id, army] of [['mosin_9130', 'SU'], ['gewehr43', 'GE'], ['svt40', 'SU']])
    for (const seed of [1, 2]) {
      const r = worst(id, army, 5, (t) => ({ speed: t > 4 ? 3.7 : 6.1, localVelZ: t > 4 ? -3.7 : -6.1, localVelX: 0, sprinting: t < 4 && t > 0.1, yaw: 1.2 * Math.max(0, Math.sin(3 * t)) }), { habit: 0.2, seed });
      assert.ok(r.deep < LIMIT, `${id}: ${r.deep.toFixed(1)} cm, ${r.where}`);
    }
});
