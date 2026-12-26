// Every soldier's hands lie on his gun: no finger more than a few millimetres
// into the wood or the steel, the fingers round the grip and up the far side of
// the fore-end, the trigger finger along the frame until he aims and on the
// trigger when he does. Measured on the drawn hand against the gun's own solid
// shape (tools/gunShape.mjs), standing, kneeling and lying.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SoldierModel } from '../src/actors/soldierModel.js';
import { buildGun } from '../src/weapons/models/index.js';
import { WEAPONS } from '../src/weapons/defs.js';
import { FINGER_BONES } from '../src/actors/soldierRig.js';
import { HOLDS } from '../src/actors/handHolds.js';
import { gunShape, handOnGun } from '../tools/gunShape.mjs';

const mats = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
const KIND = { smg: 'smg', lmg: 'lmg', atRifle: 'lmg', pistol: 'pistol', revolver: 'pistol', launcher: 'launcher' };
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const POSES = { idle: {}, aiming: { aiming: true }, 'kneeling and aiming': { aiming: true, stance: 1, stanceBlend: 1 }, 'lying and aiming': { aiming: true, stance: 2, stanceBlend: 2 } };
// (One or two of every kind: bolt and self-loading rifles, carbines, box and
// drum submachine guns, machine guns, the anti-tank rifle, launchers, pistols.)
const GUNS = ['m1_garand', 'm1903a4', 'm1_carbine', 'kar98k', 'mosin_9130', 'svt40', 'stg44', 'thompson_m1a1', 'm3_greasegun', 'mp40', 'ppsh41', 'pps43', 'bar_m1918a2', 'm1919a6', 'mg42', 'dp28', 'ptrd41', 'bazooka_m1a1', 'panzerschreck', 'panzerfaust60', 'm1911a1', 'p38', 'nagant_m1895'];

test('every gun a soldier can hold has its hands fitted', () => {
  for (const [id, def] of Object.entries(WEAPONS)) if (KIND[def.type] || def.type === 'rifle') assert.ok(HOLDS[id], `${id}: run node tools/fit_hands.mjs`);
});

for (const id of GUNS)
  test(`${id}: the fingers lie on it, not in it, and the trigger finger where it should be`, () => {
    const def = WEAPONS[id];
    const m = new SoldierModel(def.faction || 'US', null, { seed: 3, lod: 1 });
    m.setWeapon(buildGun(id, mats, { lod: 1 }), KIND[def.type] || 'rifle');
    m.setGround(() => 0);
    const fresh = buildGun(id, mats);
    const an = fresh.anchors;
    const box = (a, dz0, dz1) => [
      [a.x - 0.07, a.y - 0.1, a.z - dz0],
      [a.x + 0.07, Math.max(0.05, a.y + 0.1), a.z + dz1],
    ];
    const tube = def.type === 'launcher';
    const R = gunShape(fresh, ...box(an.gripR, 0.14, 0.08), 0.002, { tube });
    const L = KIND[def.type] === 'pistol' ? null : gunShape(fresh, [-0.09, -0.32, Math.min(an.gripL.z, -0.3) - 0.24], [0.09, 0.08, 0.06], 0.002, { tube });
    for (const [pose, extra] of Object.entries(POSES)) {
      const s = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, alive: true, onGround: true, ...extra };
      for (let i = 0; i < 150; i++) m.update(1 / 60, s);
      m.root.updateMatrixWorld(true);
      const right = handOnGun(m.bones, m.gun, 1, R);
      for (const f of FINGERS) assert.ok(right[f].deep < 0.005, `${pose}: the right ${f} ${(right[f].deep * 1000).toFixed(1)} mm deep`);
      for (const f of ['middle', 'ring', 'pinky']) assert.ok(right[f].gap < 0.004, `${pose}: the right ${f} ${(right[f].gap * 1000).toFixed(1)} mm off the grip`);
      if (def.type !== 'launcher' || an.trigger.y < 0) {
        const t = right.index.tip,
          ahead = an.trigger.z - t.z,
          below = an.trigger.y - t.y;
        if (s.aiming) assert.ok(Math.abs(t.x) < 0.02 && ahead > -0.006 && ahead < 0.026 && Math.abs(below) < 0.016, `${pose}: the fingertip ${[t.x * 1000, below * 1000, ahead * 1000].map((v) => v.toFixed(0))} mm right of, below and ahead of the trigger`);
        else {
          // (Straight ahead along the near side, and out of the guard.)
          const knuckle = m.bones[FINGER_BONES[1].index[0]].getWorldPosition(new THREE.Vector3()).applyMatrix4(new THREE.Matrix4().copy(m.gun.matrixWorld).invert());
          assert.ok(knuckle.z - t.z > 0.04 && t.x > -0.015 && below < 0.012, `idle: the trigger finger does not lie forward along the frame (${[t.x * 1000, below * 1000, ahead * 1000].map((v) => v.toFixed(0))}, reaching ${((knuckle.z - t.z) * 1000).toFixed(0)} mm)`);
        }
      }
      if (m.arms.letGo > 0.5) continue; // (a Panzerschreck on the shoulder, not aimed: that hand is free)
      if (!L || (an.gripL.z > 0.1 && pose.startsWith('lying'))) continue; // (behind a bipod the left hand is back on the butt, out of the box)
      const left = handOnGun(m.bones, m.gun, -1, L);
      for (const f of FINGERS) assert.ok(left[f].deep < 0.008, `${pose}: the left ${f} ${(left[f].deep * 1000).toFixed(1)} mm deep`);
      const on = FINGERS.slice(1).filter((f) => left[f].gap < 0.005).length;
      assert.ok(on >= 3, `${pose}: only ${on} fingers of the left hand touch it`);
    }
  });
