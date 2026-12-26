// Lying down and kneeling on a hillside: his body along the ground, not level
// in it or over it, and where he aims from and at the same as on level ground.
// And getting down as quickly as others are seen to online, his shins stay out
// of the ground, and nothing of him leaps as a shot is fired or a launcher is
// loaded. (Before, his feet were up to 30 cm in the ground.)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { B, BIND } from '../src/actors/soldierRig.js';
import { Ride } from '../tools/seatScene.mjs';
import { check, man, wrist } from '../tools/pose_check.mjs';

const STILL = { stance: 2, stanceBlend: 2, speed: 0, localVelX: 0, localVelZ: 0, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, alive: true, action: null, actionT: 0, recoil: 0 };
const SLOPES = [[12, 0], [12, 90], [12, 180], [12, 270]]; // [how steep, which way it falls (0: it rises ahead)] (degrees)
const hill = ([steep, way]) => {
  const k = Math.tan((steep * Math.PI) / 180),
    x0 = Math.sin((way * Math.PI) / 180) * k,
    z0 = -Math.cos((way * Math.PI) / 180) * k;
  return (x, z) => x0 * x + z0 * z;
};
const LIMBS = [[B.shinL, B.footL, 0.05], [B.shinR, B.footR, 0.05], [B.thighL, B.shinL, 0.06], [B.thighR, B.shinR, 0.06], [B.hips, B.chest, 0.1]];
const c = new THREE.Vector3();
// How far any of his legs and trunk is in the ground, and how high his feet are over it (m).
function lies(mp, ground) {
  let deep = -1;
  for (const [a, b, thick] of LIMBS)
    for (const k of [0, 0.5, 0.9]) {
      c.lerpVectors(mp.p[a], mp.p[b], k);
      deep = Math.max(deep, ground(c.x, c.z) + thick - c.y);
    }
  const high = Math.max(...[B.footL, B.footR].map((f) => mp.p[f].y - ground(mp.p[f].x, mp.p[f].z)));
  return { deep, high };
}

test('he lies along a slope and kneels on it', () => {
  for (const id of ['kar98k', 'mp34']) {
    for (const [name, st] of [['lying', {}], ['lying, aiming', { aiming: true }], ['crawling', { speed: 0.9, localVelZ: -0.9 }], ['kneeling, aiming', { stance: 1, stanceBlend: 1, aiming: true }]]) {
      const at = (ground) => {
        const { m } = man(id, 0, { surface: false });
        m.setGround(ground);
        for (let i = 0; i < 100; i++) m.update(1 / 60, { ...STILL, ...st });
        const eye = m.mp.point(B.head, new THREE.Vector3(0.032, 1.648, -0.084), new THREE.Vector3());
        const r = { ...lies(m.mp, ground), eye, aim: new THREE.Vector3(0, 0, -1).applyQuaternion(m.arms.G.q) };
        m.dispose();
        return r;
      };
      const level = at(() => 0);
      for (const s of SLOPES) {
        const r = at(hill(s)),
          where = `${id}, ${name}, ${s.join(' degrees, turned ')}`;
        assert.ok(r.deep < 0.05, `${where}: ${(r.deep * 100).toFixed(1)} cm in the ground`);
        assert.ok(r.high < level.high + 0.1, `${where}: his foot ${(r.high * 100).toFixed(1)} cm over it, ${(level.high * 100).toFixed(1)} on level ground`);
        if (!st.aiming) continue;
        assert.ok(Math.abs(r.eye.y - level.eye.y) < 0.003, `${where}: his eye ${((r.eye.y - level.eye.y) * 1000).toFixed(1)} mm higher`);
        if (s[1] === 180) assert.ok(r.aim.angleTo(level.aim) < 0.001, `${where}: his gun points elsewhere`); // (uphill the barrel rests on the ground ahead)
      }
    }
  }
});

test('told to get down in a third of a second, his shins stay out of the ground', () => {
  for (const s of [[0, 0], [6, 90], [12, 180]]) {
    const { m } = man('mp34', 0, { surface: false });
    const ground = hill(s);
    m.setGround(ground);
    const now = { ...STILL, aiming: true };
    for (let i = 0; i < 100; i++) m.update(1 / 60, { ...now, stance: 1, stanceBlend: 1 });
    let deep = 0;
    for (let i = 0; i <= 40; i++) {
      const t = Math.min(1, i / 20);
      m.update(1 / 60, { ...now, stance: t > 0.5 ? 2 : 1, stanceBlend: 1 + t * t * (3 - 2 * t) });
      deep = Math.max(deep, lies(m.mp, ground).deep);
    }
    m.dispose();
    assert.ok(deep < 0.045, `${s[0]} degrees: ${(deep * 100).toFixed(1)} cm in the ground`);
  }
});

test('no hand or elbow leaps as he fires or loads a launcher', () => {
  const leap = (id, stance, seconds, now) => {
    const { m } = man(id, 0, { surface: false });
    m.setGround(() => 0);
    const base = { ...STILL, stance, stanceBlend: stance, aiming: true };
    for (let i = 0; i < 100; i++) m.update(1 / 60, base);
    const was = [];
    let most = 0;
    for (let i = 0; i < seconds * 60; i++) {
      m.update(1 / 60, { ...base, ...now(i / 60) });
      was.unshift([B.handL, B.handR, B.forearmL, B.forearmR].map((b) => m.mp.p[b].clone()));
      if (was.length > 3) was.pop();
      if (was[2]) was[0].forEach((p, j) => (most = Math.max(most, c.copy(p).addScaledVector(was[1][j], -2).add(was[2][j]).length())));
    }
    m.dispose();
    return most * 100;
  };
  for (const [id, stance] of [['gewehr43', 1], ['bar_m1918a2', 2], ['kar98k', 0]]) {
    const x = leap(id, stance, 1, (t) => ({ recoil: Math.max(0, 1 - 6 * (t % 0.5)) }));
    assert.ok(x < 6, `${id} fired: ${x.toFixed(1)} cm`);
  }
  for (const [id, stance] of [['bazooka_m1a1', 1], ['panzerschreck', 1], ['panzerschreck', 0]]) {
    const x = leap(id, stance, 4.5, (t) => (t < 4 ? { action: 'reload', actionT: t / 4 } : {}));
    assert.ok(x < 8, `${id} loaded: ${x.toFixed(1)} cm`);
  }
});

test('no forearm wrung round too far, no arm through his own chest', () => {
  for (const [gun, who] of [['mp34', 0], ['mp34', 1], ['m1919a6', 0], ['fg42', 0], ['panzerfaust60', 0]])
    for (const state of ['stand', 'stand walk', 'stand run', 'crouch walk']) {
      const { bad } = check(gun, state, { men: [who] });
      for (const [what, over] of Object.entries(bad)) assert.ok(!/twisted|own body/.test(what), `${gun}, ${state}: ${what} by ${over.toFixed(0)}`);
    }
});

test('a dead man lies with his heels on the ground, not in it', () => {
  const v = new THREE.Vector3();
  for (let k = 0; k < 6; k++) {
    const { m } = man('m1_garand', k % 2, { surface: false });
    m.setGround(() => 0);
    const s = { ...STILL, stance: 0, stanceBlend: 0, hitDir: new THREE.Vector3(Math.cos(k), 0, Math.sin(k)), deathSeed: k };
    for (let i = 0; i < 40; i++) m.update(1 / 60, s);
    for (let i = 0; i < 240; i++) m.update(1 / 60, { ...s, alive: false, deathTime: i / 60 });
    for (const [foot, side] of [[B.footL, -1], [B.footR, 1]]) {
      v.set(0.1 * side, 0.055, 0.045).sub(BIND[foot]).applyQuaternion(m.mp.q[foot]).add(m.mp.p[foot]);
      assert.ok(v.y > 0.05 - 0.015, `man ${k}: a heel ${(100 * (0.05 - v.y)).toFixed(1)} cm in the ground`);
    }
  }
});

test('turning on a bicycle, neither forearm is wrung round nor a wrist broken', () => {
  // (He was taken for a man lying down, his elbows lifted off the ground: 137 and 114 degrees.)
  for (const way of [-1, 1]) {
    const r = new Ride('bicycle', [{ army: 'GE', gun: 'mp40' }]);
    r.run(1.2, 0.5);
    for (let i = 0; i < 150; i++) {
      r.run(1 / 60, Math.abs(r.v.speed) < 6 ? 0.5 : 0, way).draw(1 / 60);
      const { mp } = r.men[0].model;
      for (const [f, h] of [[B.forearmL, B.handL], [B.forearmR, B.handR]]) {
        const w = wrist(mp, f, h);
        assert.ok(w.twist < 90 && w.bend < 75, `${way < 0 ? 'left' : 'right'}: twisted ${w.twist.toFixed(0)}, bent ${w.bend.toFixed(0)} degrees`);
      }
    }
  }
});
