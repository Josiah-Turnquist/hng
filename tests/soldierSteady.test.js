import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { man, deepest, wrist } from '../tools/pose_check.mjs';
import { B } from '../src/actors/soldierRig.js';

const STILL = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, recoil: 0, action: null, actionT: 0, alive: true };
const down = (stance) => ({ stance, stanceBlend: stance });
const DT = 1 / 60;
const run = (m, state, n) => {
  for (let i = 0; i < n; i++) m.update(DT, { ...STILL, ...state });
};
// How far a point leaves the line it was on, from one frame to the next (cm).
const jump = ([a, b, c]) => 100 * c.clone().addScaledVector(b, -2).add(a).length();
// Ground that rises by deg the way he faces, turned by way.
const hill = (deg, way = 0) => {
  const k = Math.tan((deg * Math.PI) / 180);
  return (x, z) => k * (-z * Math.cos(way) + x * Math.sin(way));
};

test('standing or kneeling on a steep slope both his feet are on it', () => {
  for (const stance of [0, 1])
    for (const deg of [25, 36])
      for (const way of [0, 4, 4.71, 5.5]) {
        const { m } = man('mp34', 0, { surface: false });
        const ground = hill(deg, way);
        m.setGround(ground);
        run(m, down(stance), 200);
        for (const foot of [B.footL, B.footR]) {
          const p = m.mp.p[foot],
            over = 100 * (p.y - ground(p.x, p.z));
          assert.ok(over < 13.5, `stance ${stance}, ${deg} degrees, way ${way}: an ankle ${over.toFixed(1)} cm up`);
        }
      }
});

test('the knee he kneels on is on the slope, not in it, aiming uphill', () => {
  for (const way of [0, 5.5]) {
    const { m } = man('mp34', 0, { surface: false });
    const ground = hill(25, way);
    m.setGround(ground);
    run(m, { ...down(1), aiming: true }, 200);
    const p = m.mp.p[B.shinR];
    const over = 100 * (p.y - ground(p.x, p.z));
    assert.ok(over > 3 && over < 9, `way ${way}: knee ${over.toFixed(1)} cm over the ground`);
  }
});

test('lying and aiming on a slope, his left hand is not in the ground under the butt', () => {
  for (const gun of ['ptrd41', 'mg42', 'mg34', 'dp28'])
    for (const deg of [7, 13]) {
      const { m } = man(gun, 0, { surface: false });
      const ground = hill(deg);
      m.setGround(ground);
      run(m, { ...down(2), aiming: true }, 240);
      const p = m.mp.p[B.handL];
      const over = 100 * (p.y - ground(p.x, p.z));
      // (With a drum out to the left it stays under the butt, and may touch the
      // ground there: held by the jacket, that arm would go through the drum.)
      if (gun.startsWith('mg')) {
        assert.ok(over > 0.2, `${gun}, ${deg} degrees: wrist ${over.toFixed(1)} cm over the ground`); // (4 cm in it)
        const e = m.mp.p[B.forearmL];
        const { outline } = m.arms.info;
        let near = 1;
        for (let i = 0; i < outline.side.length - 4; i += 4) {
          const c = m.arms.G.point(new THREE.Vector3().fromArray(outline.side, i), new THREE.Vector3());
          near = Math.min(near, new THREE.Line3(e, p).closestPointToPoint(c, true, new THREE.Vector3()).distanceTo(c));
        }
        assert.ok(near > 0.09, `${gun}, ${deg} degrees: arm ${(near * 100).toFixed(1)} cm from the drum`);
      } else assert.ok(over > 2.5, `${gun}, ${deg} degrees: wrist ${over.toFixed(1)} cm over the ground`);
    }
});

test('behind a drum gun on a steep rise his left hand goes round the side of the butt, not into the ground', () => {
  for (const gun of ['mg42', 'mg34']) {
    const { m } = man(gun, 0, { surface: false });
    const ground = hill(16);
    m.setGround(ground);
    run(m, { ...down(2), aiming: true }, 240);
    const p = m.mp.p[B.handL];
    const over = 100 * (p.y - ground(p.x, p.z));
    assert.ok(over > 0.2, `${gun}: wrist ${over.toFixed(1)} cm over the ground`); // (2.5 cm in it)
  }
});

test('a launcher aimed does not bend his right wrist double', () => {
  for (const gun of ['bazooka_m1a1', 'panzerschreck'])
    for (const state of [{}, down(1), down(2), { aimPitch: -0.3 }]) {
      const { m } = man(gun, 0, { surface: false });
      run(m, { ...state, aiming: true }, 160);
      const { bend } = wrist(m.mp, B.forearmR, B.handR);
      assert.ok(bend < 75, `${gun} ${JSON.stringify(state)}: ${bend.toFixed(0)} degrees`);
    }
});

test('a launcher reload broken off anywhere does not fling the tube or his arm', () => {
  for (const gun of ['bazooka_m1a1', 'panzerschreck'])
    for (const cut of [0.5, 0.96, 1])
      for (const sprints of [false, true]) {
        const { m } = man(gun, 0, { surface: false });
        run(m, down(1), 60);
        const gunAt = [],
          hand = [];
        for (let i = 0; i < 6 * 60 * cut + 60; i++) {
          const t = i / 360;
          const past = Math.max(0, (t - cut) * 6), // s
            speed = sprints ? 5.5 * Math.min(1, past / 0.4) : 0;
          const up = sprints && past > 0 ? { stance: 0, stanceBlend: 1 - Math.min(1, past / 0.35), speed, localVelZ: -speed, sprinting: true } : {};
          m.update(DT, { ...STILL, ...down(1), ...(t < cut ? { action: 'reload', actionT: t } : up) });
          // (As it is drawn, not as the arms have it.)
          m.root.updateMatrixWorld(true);
          gunAt.push(m.gun.localToWorld(m.arms.info.anchors.muzzle.clone()));
          hand.push(m.mp.p[B.handL].clone());
          if (t < cut - 0.03 || i < 3) continue;
          const g = jump(gunAt.slice(-3)),
            h = jump(hand.slice(-3));
          assert.ok(g < 9, `${gun}, broken off at ${cut}: the muzzle jumps ${g.toFixed(1)} cm`);
          assert.ok(h < 12, `${gun}, broken off at ${cut}: his left hand jumps ${h.toFixed(1)} cm`);
        }
      }
});

test('coming to a halt out of a turn he does not stand with both feet off the ground', () => {
  // (As men in the battles were held up: m/s, a thirtieth of a second each.)
  const pace = [2.9, 2.9, 3, 2.1, 2.1, 1.2, 0.9, 0.9, 0];
  let off = 0;
  for (const turn of [1.3, 1.8])
    for (let q = 0; q < 40; q++) {
      const { m } = man('m1_garand', 0, { surface: false });
      m.setGround(() => 0);
      const from = 1 + q * 0.02;
      let x = 0,
        z = 0;
      for (let i = 0; i < 168; i++) {
        const t = i * DT - from;
        const v = t < 0 ? 3.4 : pace[Math.min(pace.length - 1, Math.floor(t * 30))],
          way = t < -0.25 ? 0 : turn * Math.min(1, (t + 0.25) / 0.2);
        const vx = v * Math.sin(way),
          vz = -v * Math.cos(way);
        x += vx * DT;
        z += vz * DT;
        m.root.position.set(x, 0, z);
        m.update(DT, { ...STILL, speed: v, localVelX: vx, localVelZ: vz });
        if (v < 0.3 && Math.min(m.mp.p[B.footL].y, m.mp.p[B.footR].y) > 0.14) off++;
      }
    }
  assert.ok(off < 8, `${off} frames with neither foot down`);
});

test('running over an edge his knee does not leap, nor is his foot in the step', () => {
  const { m } = man('m1_garand', 0, { surface: false });
  let z = 0;
  const at = [];
  let leaps = 0,
    low = 0;
  const step = (w) => (Math.floor(w / 2.3) % 2 ? 0.16 : 0);
  m.setGround((x, zz) => step(-zz));
  for (let i = 0; i < 700; i++) {
    z -= 3.3 * DT;
    m.root.position.set(0, 0.08, z);
    m.update(DT, { ...STILL, speed: 3.3, localVelZ: -3.3 });
    at.push([B.shinL, B.shinR].map((b) => m.mp.p[b].clone()));
    if (i < 60) continue;
    for (const j of [0, 1]) if (jump(at.slice(-3).map((p) => p[j])) > 7) leaps++;
    for (const b of [B.footL, B.footR]) {
      const p = m.mp.p[b],
        over = 100 * (p.y + 0.08 - step(-(z + p.z)));
      if (over < 4) low++;
    }
  }
  assert.ok(leaps < 28, `${leaps} leaps of a knee`);
  assert.ok(low < 5, `${low} times an ankle in the step`);
});

test('kneeling and lying he fires with the butt at his chest, not in it', () => {
  for (const gun of ['gewehr43', 'svt40', 'ppsh41'])
    for (const stance of [1, 2]) {
      if (gun === 'gewehr43' && stance === 2) continue;
      const { m, S } = man(gun, 1);
      let most = 0;
      for (let i = 0; i < 190; i++) {
        const t = i * DT;
        m.update(DT, { ...STILL, ...down(stance), aiming: true, recoil: Math.max(0, 1 - (t % 0.25) / 0.12) });
        if (i < 70 || i % 3) continue;
        const o = {};
        deepest({ m, S }, o, () => -99);
        most = Math.max(most, o.body * 100);
      }
      // (The Gewehr 43 would need 2 cm more, and then his elbow is off his knee: tests/wrists.test.js.)
      assert.ok(most < (gun === 'gewehr43' ? 2.8 : 2.4), `${gun}, stance ${stance}: ${most.toFixed(1)} cm into him`);
    }
});
