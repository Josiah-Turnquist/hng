// A man with a launcher on his shoulder who kneels, lies down and turns round
// half way, over and over: the knee he knelt on goes out along the ground, not
// through it (actors/soldierAnim.js kneeOnGround).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SoldierModel } from '../src/actors/soldierModel.js';
import { buildGun } from '../src/weapons/models/index.js';

const mats = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
const MEN = [['panzerschreck', 'GE', 'launcher'], ['bazooka_m1a1', 'US', 'launcher'], ['panzerfaust60', 'GE', 'launcher'], ['ptrd41', 'SU', 'rifle']];

test('kneeling to lying and back again, his knee stays out of the ground', () => {
  for (const [id, army, kind] of MEN)
    for (const [slope, dir] of [[0, 0], [3, 0], [8, 2]])
      for (const half of [1, 0.25]) {
        const m = new SoldierModel(army, null, { seed: 2, lod: 1 });
        m.setWeapon(buildGun(id, mats, { lod: 1 }), kind);
        const t = Math.tan((slope * Math.PI) / 180),
          ground = (x, z) => t * (x * Math.sin(dir) + z * Math.cos(dir));
        m.setGround(ground);
        let stance = 1,
          to = 1,
          deep = 0,
          when = '';
        for (let k = 0; k < 360; k++) {
          if (k > 60 && k % 90 === 0) to = to === 1 ? 1 + half : 1;
          stance += THREE.MathUtils.clamp(to - stance, -1 / 45, 1 / 45);
          m.update(1 / 60, { stance: Math.round(to), stanceBlend: stance, speed: 0, localVelX: 0, localVelZ: 0, aimPitch: 0.05, aimYawOffset: 0, aiming: true, lean: 0, onGround: true, yaw: 0, alive: true, action: null, actionT: 0 });
          if (k < 60) continue;
          for (const z of m.getHitboxes([])) {
            if (!z.part.startsWith('shin')) continue;
            for (const [x, y, w] of [[z.ax, z.ay, z.az], [z.bx, z.by, z.bz]]) {
              const x_ = 100 * (ground(x, w) - y + z.r);
              if (x_ > deep) (deep = x_), (when = `${z.part}, stance ${stance.toFixed(2)}`);
            }
          }
        }
        assert.ok(deep < 3.5, `${id}, slope ${slope}, half ${half}: ${deep.toFixed(1)} cm in the ground (${when})`);
      }
});
