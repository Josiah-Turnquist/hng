// A man close to a wall has his gun out of it, as others see him: drawn back
// along its own line and, when he neither aims nor fires, the muzzle carried
// clear (src/actors/soldierRoom.js). In the open nothing of him changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { man, deepest, handOff } from '../tools/pose_check.mjs';
import { Box } from '../src/physics/collision.js';
import { Room } from '../src/actors/soldierRoom.js';

const REST = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, recoil: 0, action: null, actionT: 0, alive: true };
const GUNS = ['m1_garand', 'kar98k', 'mp40', 'mp34', 'thompson_m1a1', 'mg42', 'dp28', 'bazooka_m1a1', 'panzerschreck', 'm1911a1', 'ptrd41'];
const Z = 0.45; // m to the wall
const wall = new Box(0, 1.5, -Z - 0.5, 3, 1.5, 0.5);

function stood(gun, walls, state, surface = false) {
  const x = man(gun, 0, { surface });
  x.m.setRoom(new Room((a, b, c, d, e, f, list) => void ((list.length = 0), list.push(...walls))));
  for (let i = 0; i < 150; i++) x.m.update(1 / 60, { ...REST, ...state });
  return x;
}
const muzzle = (m) => m.arms.G.point(m.arms.info.anchors.muzzle, new THREE.Vector3());
const along = (m) => new THREE.Vector3(0, 0, -1).applyQuaternion(m.arms.G.q);

test('idle at a wall no part of his gun is in it, his hands are on it and it is not in him', () => {
  for (const gun of GUNS)
    for (const stance of [0, 1]) {
      const { m, S } = stood(gun, [wall], { stance, stanceBlend: stance }, true);
      const name = `${gun} ${stance ? 'crouched' : 'standing'}`;
      const deep = -muzzle(m).z - Z;
      assert.ok(deep < (0.015), `${name}: muzzle ${(deep * 100).toFixed(1)} cm in the wall`);
      assert.ok(handOff({ m }) < 0.02, `${name}: a hand ${(handOff({ m }) * 100).toFixed(1)} cm off it`);
      const o = {};
      deepest({ m, S }, o, () => -99);
      assert.ok(o.body < 0.05, `${name}: ${o.where} ${(o.body * 100).toFixed(1)} cm`);
    }
});

test('the legs of a bipod are folded back out of the wall', () => {
  for (const gun of ['mg42', 'mg34', 'bar_m1918a2', 'dp28'])
    for (const stance of [0, 1]) {
      const { m } = stood(gun, [wall], { stance, stanceBlend: stance });
      const { foot } = m.arms.info.outline;
      const deep = Math.max(...foot.ends.map((e) => -Z - e.clone().applyQuaternion(foot.part.quaternion).add(new THREE.Vector3(0, foot.y, foot.z)).applyQuaternion(m.arms.G.q).add(m.arms.G.p).z));
      assert.ok(deep < 0.02, `${gun} ${stance ? 'crouched' : 'standing'}: a foot ${(deep * 100).toFixed(1)} cm in the wall`); // (18 cm)
    }
});

test('aiming at a wall he draws his gun back, points it the same way and keeps his head where it was', () => {
  for (const gun of ['m1_garand', 'mp40', 'mg42', 'bazooka_m1a1', 'm1911a1'])
    for (const stance of [0, 1]) {
      const s = { stance, stanceBlend: stance, aiming: true };
      const a = stood(gun, [], s).m,
        b = stood(gun, [wall], s).m;
      const back = muzzle(b).z - muzzle(a).z;
      assert.ok(back > (gun === 'm1911a1' ? 0.12 : 0.15), `${gun}: back only ${(back * 100).toFixed(1)} cm`);
      // (A stock goes back under his arm: 28 cm left half a rifle in the wall.)
      if (gun === 'm1_garand' || gun === 'mg42') assert.ok(back > 0.3, `${gun}: back only ${(back * 100).toFixed(1)} cm`);
      assert.ok(along(a).angleTo(along(b)) < 0.002, `${gun}: turned`);
      const head = a.mp.p[4].distanceTo(b.mp.p[4]);
      assert.ok(head < 0.01, `${gun}: head moved ${(head * 1000).toFixed(1)} mm`);
    }
});

test('walking up to a wall, turning at it and away from it, his gun never leaps', () => {
  for (const gun of ['m1_garand', 'mp40', 'mg42', 'bazooka_m1a1', 'm1911a1']) {
    const { m } = man(gun, 0, { surface: false });
    m.setRoom(new Room((a, b, c, d, e, f, list) => void ((list.length = 0), list.push(wall))));
    const H = [];
    for (let i = 0; i < 420; i++) {
      const t = i / 60,
        v = t > 1 && t < 2.3 ? 1.5 : 0;
      m.root.position.set(0, 0, Math.max(0, 1.95 - Math.max(0, Math.min(1.3, t - 1)) * 1.5));
      m.update(1 / 60, { ...REST, speed: v, localVelZ: -v, yaw: t > 4 ? 2 * Math.sin((t - 4) * 1.5) : 0 });
      H.push(muzzle(m));
      if (i < 62) continue;
      const [a, b, c] = H.slice(-3);
      const leap = c.clone().addScaledVector(b, -2).add(a).length();
      assert.ok(leap < 0.075, `${gun}: ${(leap * 100).toFixed(1)} cm at ${t.toFixed(2)} s`);
    }
  }
});

test('with nothing near him, or nobody to ask, he is as he was', () => {
  for (const s of [{}, { aiming: true }, { speed: 3.7, localVelZ: -3.7 }]) {
    const a = stood('kar98k', [], s).m,
      b = man('kar98k', 0, { surface: false }).m;
    for (let i = 0; i < 150; i++) b.update(1 / 60, { ...REST, ...s });
    assert.equal(a.arms.G.p.distanceTo(b.arms.G.p), 0);
    assert.equal(a.arms.atWall ?? null, null);
  }
});
