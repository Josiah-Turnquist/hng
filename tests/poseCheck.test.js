// Soldiers on foot: no weapon inside the man who carries it, in any stance or
// going from one to the next, and nothing that leaps from one frame to the
// next. A sample of what tools/pose_check.mjs measures over every weapon (run
// that to see the whole of it, and to find what broke when this fails). The
// limits lie just above what is reached; before the arms and legs were gone
// over, the same sample had guns 20 cm deep in the ground and 10 in the chest.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { B } from '../src/actors/soldierRig.js';
import { ALL, STATES, CHANGES, check, man, motion } from '../tools/pose_check.mjs';
import { SoldierModel } from '../src/actors/soldierModel.js';

// One of every kind: a rifle, submachine guns with a long, a side
// and a drum magazine, an assault rifle, machine guns with a box and a pan,
// launchers, a pistol, and what is not a gun.
const SAMPLE = ['kar98k', 'mp40', 'mp34', 'ppsh41', 'stg44', 'mg42', 'dp28', 'panzerschreck', 'panzerfaust60', 'm1911a1', 'mk2_grenade', 'spade_m1910', 'medic_ge'];
const DEEPEST = 0.058; // no part of a weapon further inside him or the ground (m)
const MEAN = 0.0125; // and on average over all of these (m)
// Aiming steeply down as he lies, his eye is so low that a machine gun's grip
// is in the ground (its barrel and legs rest on it): that and no more (m).
const STEEP = { 'lie aim down 35': 0.072 };

test('no weapon is inside the man who carries it', () => {
  let sum = 0,
    n = 0;
  for (const id of SAMPLE) {
    assert.ok(ALL.includes(id), `${id} is a weapon`);
    const cache = [man(id, 0)];
    for (const state of [...Object.keys(STATES), ...Object.keys(CHANGES)]) {
      const c = check(id, state, { men: [0], cache });
      assert.ok(c.d < (STEEP[state] ?? DEEPEST), `${id}, ${state}: ${c.what} by ${(c.d * 100).toFixed(1)} cm`);
      const wrist = Math.max(c.bad['right wrist bent'] || 0, c.bad['left wrist bent'] || 0);
      assert.ok(wrist < 52, `${id}, ${state}: a wrist bent ${wrist.toFixed(0)} degrees too far`);
      sum += c.d;
      n++;
    }
    cache[0].m.dispose();
  }
  assert.ok(sum / n < MEAN, `on average ${((sum / n) * 100).toFixed(2)} cm inside`);
});

// (The gun rests on the ground as he aims down; where he looks from does not
// change with it. One with a scope and no other sight, one with sights.)
test('aiming down at the ground, his eye stays where it is', () => {
  for (const id of ['m1903a4', 'kar98k', 'mg42']) {
    const eye = (rests) => {
      const { m } = man(id, 0, { surface: false });
      if (!rests) m.arms._restOn = () => {}; // (as if the ground were not there)
      for (let i = 0; i < 40; i++) m.update(1 / 20, { stance: 2, stanceBlend: 2, aiming: true, speed: 0, localVelX: 0, localVelZ: 0, onGround: true, yaw: 0, aimPitch: -0.6, aimYawOffset: 0, alive: true });
      const at = { y: m.mp.point(B.head, new THREE.Vector3(0.032, 1.648, -0.084), new THREE.Vector3()).y, turned: m.arms.rest?.a || 0 };
      m.dispose();
      return at;
    };
    const a = eye(true),
      b = eye(false);
    assert.ok(a.turned > 0.05, `${id}: the ground holds it up (${a.turned.toFixed(2)})`);
    assert.ok(Math.abs(a.y - b.y) < 0.0003, `${id}: his eye moved ${((a.y - b.y) * 1000).toFixed(1)} mm`);
  }
});

test('nothing leaps from frame to frame', () => {
  const most = { 'elbow leaps (cm)': 11.5, 'knee leaps (cm)': 8.5, 'foot leaps (cm)': 8.5, 'hand leaps (cm)': 13, 'gun leaps (cm)': 6.5, 'muzzle leaps (cm)': 13, 'gun turns at once (degrees)': 0, 'knee snaps (degrees)': 23, 'slides along the gun (m/s)': 5.4 };
  for (const id of ['kar98k', 'mp40', 'mg42', 'medic_ge']) {
    for (const run of ['stand, sprint, stop', 'sprint, take aim', 'stand to lying', 'lying to stand', 'crouch to lying, aiming', 'stand, takes aim']) {
      const M = man(id, 0, { surface: false });
      for (const [what, o] of Object.entries(motion(id, run, { M }))) {
        const limit = Object.entries(most).find(([k]) => what.endsWith(k))?.[1];
        if (limit != null) assert.ok(o.worst < limit, `${id}, ${run}: ${what} ${o.worst.toFixed(1)} at ${o.at.toFixed(2)} s`);
      }
      M.m.dispose();
    }
  }
});

test('a man with empty hands gets about too', () => {
  const m = new SoldierModel('US', null, { seed: 3 });
  const base = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, alive: true };
  for (const s of Object.values(STATES)) for (let i = 0; i < 20; i++) m.update(1 / 30, { ...base, ...s });
  assert.ok(m.mp.p.every((p) => Number.isFinite(p.x + p.y + p.z)));
});
