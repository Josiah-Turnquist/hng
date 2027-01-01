// A man close to a wall has his gun out of it, as others see him: drawn back
// along its own line and, when he neither aims nor fires, the muzzle carried
// clear (src/actors/soldierRoom.js). Aiming face to a wall a long gun is raised
// clear of it, but never while he fires, nor where he can shoot over or past
// what is in front of him. In the open nothing of him changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { man, deepest, handOff, gunPoints } from '../tools/pose_check.mjs';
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
// The same, having fired a shot a second ago.
function fired(gun, walls, state) {
  const x = stood(gun, walls, state);
  for (let i = 0; i < 66; i++) x.m.update(1 / 60, { ...REST, ...state, recoil: i < 6 ? 1 : 0 });
  return x;
}
const pitch = (m) => Math.asin(along(m).y) * 57.3; // degrees up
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

test('firing at a wall he draws his gun back, points it the same way and keeps his head where it was', () => {
  for (const gun of ['m1_garand', 'mp40', 'mg42', 'bazooka_m1a1', 'm1911a1'])
    for (const stance of [0, 1]) {
      const s = { stance, stanceBlend: stance, aiming: true };
      const a = fired(gun, [], s).m,
        b = fired(gun, [wall], s).m;
      const back = muzzle(b).z - muzzle(a).z;
      assert.ok(back > (gun === 'm1911a1' ? 0.12 : 0.15), `${gun}: back only ${(back * 100).toFixed(1)} cm`);
      // (A stock goes back under his arm: 28 cm left half a rifle in the wall.)
      if (gun === 'm1_garand' || gun === 'mg42') assert.ok(back > 0.3, `${gun}: back only ${(back * 100).toFixed(1)} cm`);
      assert.ok(along(a).angleTo(along(b)) < 0.002, `${gun}: turned`);
      const head = a.mp.p[4].distanceTo(b.mp.p[4]);
      assert.ok(head < 0.01, `${gun}: head moved ${(head * 1000).toFixed(1)} mm`);
    }
});

// How far any part of his gun is past a wall d in front of him (m).
function past(m, d) {
  const gun = m.gun;
  gun.updateMatrixWorld(true);
  const inv = gun.matrixWorld.clone().invert(),
    at = new THREE.Matrix4().compose(m.arms.G.p, m.arms.G.q, new THREE.Vector3(1, 1, 1)),
    M = new THREE.Matrix4(),
    v = new THREE.Vector3();
  let most = -Infinity;
  for (const c of gunPoints(gun)) {
    let o = gun;
    for (const i of c.path) o = o.children[i];
    M.multiplyMatrices(inv, o.matrixWorld).premultiply(at);
    for (let i = 0; i < c.pts.length; i += 3) most = Math.max(most, -v.fromArray(c.pts, i).applyMatrix4(M).z - d);
  }
  return most;
}
const face = (d, top = 3, x0 = -3, x1 = 3) => new Box((x0 + x1) / 2, top / 2, -d - 0.5, (x1 - x0) / 2, top / 2, 0.5);

test('aiming face to a wall and not firing, no part of a long gun is past it, both hands are on it and his head stays', () => {
  for (const gun of ['m1_garand', 'kar98k', 'mp40', 'bar_m1918a2', 'mg42'])
    for (const stance of [0, 1]) {
      const s = { stance, stanceBlend: stance, aiming: true };
      const open = stood(gun, [], s).m.mp.p[4];
      for (const d of [0.3, 0.4, 0.5]) {
        const { m } = stood(gun, [face(d)], s);
        const name = `${gun} ${stance ? 'crouched' : 'standing'} at ${d} m`;
        assert.ok(pitch(m) > 50, `${name}: raised only ${pitch(m).toFixed(0)} degrees`);
        assert.ok(past(m, d) < 0, `${name}: ${(past(m, d) * 100).toFixed(1)} cm of it past the wall`);
        assert.ok(handOff({ m }) < 0.01, `${name}: a hand off it`);
        assert.ok(open.distanceTo(m.mp.p[4]) < 0.003, `${name}: his head moved`);
      }
    }
});

test('where he can shoot over or past what is in front of him his gun stays level', () => {
  const hole = (d) => [face(d, 0.95), new Box(-2, 1.5, -d - 0.2, 1.5, 1.5, 0.2), new Box(2, 1.5, -d - 0.2, 1.5, 1.5, 0.2)];
  for (const gun of ['m1_garand', 'mp40', 'mg42'])
    for (const stance of [0, 1]) {
      const eye = stance ? 1.08 : 1.64;
      for (const [what, walls] of [
        ['a wall to just under his eyes', [face(0.4, eye - 0.06)]],
        ['a wall to just under the barrel', [face(0.4, eye - 0.2)]],
        ['a window', hole(0.4)],
        ['a corner to his right', [face(0.4, 3, 0.05)]],
        ['a corner to his left', [face(0.4, 3, -3, -0.05)]],
        ['a wall beside him', [new Box(0.9, 1.5, -0.5, 0.5, 1.5, 2)]],
      ]) {
        // (Nor on its way up to his shoulder, for a moment.)
        const s = { stance, stanceBlend: stance };
        const { m } = stood(gun, walls, s);
        const from = pitch(m);
        for (let i = 0; i < 120; i++) {
          m.update(1 / 60, { ...REST, ...s, aiming: true });
          assert.ok(pitch(m) < Math.max(20, from + 12), `${gun} ${stance ? 'crouched' : 'standing'}, ${what}: up to ${pitch(m).toFixed(0)} degrees on coming to aim`);
        }
        assert.ok(Math.abs(pitch(m)) < 1, `${gun} ${stance ? 'crouched' : 'standing'}, ${what}: ${pitch(m).toFixed(0)} degrees up`);
      }
    }
});

test('firing once a second at a wall, working the bolt or loading, his gun does not swing up between shots', () => {
  const second = (t) => ({ recoil: t % 1 < 0.1 ? 1 : 0 });
  const bolt = (t) => ({ recoil: t % 2 < 0.1 ? 1 : 0, action: t % 2 > 0.25 && t % 2 < 1.45 ? 'bolt' : null, actionT: ((t % 2) - 0.25) / 1.2 });
  const load = (t) => {
    const u = t % 4,
      r = u > 0.4 && u < 2.9;
    return { recoil: u < 0.1 ? 1 : 0, action: r ? 'reload' : null, actionT: r ? (u - 0.4) / 2.5 : 0, aiming: !r };
  };
  for (const [gun, does] of [['m1_garand', second], ['mg42', second], ['kar98k', bolt], ['mp40', load]]) {
    const s = { aiming: true };
    const a = stood(gun, [], s).m,
      b = stood(gun, [face(0.4)], s).m;
    for (let i = 0; i < 480; i++) {
      const now = { ...REST, ...s, ...does(i / 60) };
      a.update(1 / 60, now);
      b.update(1 / 60, now);
      // (The first coming down may take a moment.)
      if (i < 24) continue;
      const off = Math.abs(pitch(a) - pitch(b));
      assert.ok(off < 5, `${gun}: ${off.toFixed(0)} degrees off where it is in the open, ${(i / 60).toFixed(2)} s in`);
    }
    // And up once when he has stopped.
    let last = pitch(b),
      down = 0;
    for (let i = 0; i < 240; i++) {
      b.update(1 / 60, { ...REST, ...s });
      down = Math.max(down, last - pitch(b));
      last = pitch(b);
    }
    assert.ok(last > 50, `${gun}: not raised again`);
    assert.ok(down < 0.5, `${gun}: went up and down again`);
  }
});

test('stepping to and fro where there is just room, his gun goes up or down once and stays there', () => {
  for (const gun of ['m1_garand', 'mp40', 'mg42'])
    for (const v of [0.3, 1.5])
      for (let d = 0.45; d < 1.2; d += 0.03) {
        const { m } = man(gun, 0, { surface: false });
        m.setRoom(new Room((a, b, c, e, f, g, list) => void ((list.length = 0), list.push(face(0)))));
        let swings = 0,
          lo = 99,
          hi = -99;
        for (let i = 0; i < 480; i++) {
          const u = ((i / 60) * v) / 0.1,
            out = Math.abs(((u % 1) + 1) % 1 - 0.5) * 0.1;
          m.root.position.set(0, 0, d + out);
          m.update(1 / 60, { ...REST, aiming: true, speed: v, localVelZ: u % 1 < 0.5 ? -v : v });
          if (i < 180) continue;
          lo = Math.min(lo, pitch(m));
          hi = Math.max(hi, pitch(m));
          if (hi - lo > 5) {
            swings++;
            lo = hi = pitch(m);
          }
        }
        // (One move is about ten of these.)
        assert.ok(swings < 14, `${gun} at ${d.toFixed(2)} m: swings up and down`);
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
