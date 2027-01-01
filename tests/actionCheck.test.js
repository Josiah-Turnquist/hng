// What a soldier does with his hands and his weapon as other people see him:
// loading each kind of feed, working a bolt, throwing, striking, bandaging,
// taking another weapon, and falling dead on a slope (tools/action_check.mjs
// has all of it, for every weapon). Nothing of him or his gun goes far through
// him or the ground, no wrist breaks, nothing leaps from one frame to the next,
// and the hand is on the magazine, the bolt or the cover it moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAction, checkDeath, LET } from '../tools/action_check.mjs';
import { man } from '../tools/pose_check.mjs';
import * as THREE from 'three';
import { B } from '../src/actors/soldierRig.js';

// All the faults of a test added up (before this was looked after: 368 and 171).
const SUMS = { load: 50, rest: 28 };
// The most of each kind of fault, past what the tool lets go (cm, wrists in degrees).
const MOST = { gun: 3.5, ground: 3, hand: 3.5, arm: 3.5, grip: 4.5, held: 0, off: 3.5, joint: 20, leap: 2 };
const men = new Map();
const manWith = (id) => {
  if (!men.has(id)) men.set(id, Object.assign(man(id, 0), {}));
  const M = men.get(id);
  M.gun0 ||= M.m.gun;
  return M;
};
function look(cases) {
  const bad = [];
  let sum = 0;
  for (const [id, act, ...stances] of cases)
    for (const stance of stances) {
      const r = checkAction(id, act, stance, { M: manWith(id), every: 3 });
      for (const [kind, b] of Object.entries(r.bad)) {
        sum += kind === 'joint' ? b.over / 10 : b.over;
        if (b.over > MOST[kind]) bad.push(`${id}, ${act}, ${stance}: ${b.what} at ${b.at}, ${(b.over + LET[kind]).toFixed(1)}`);
      }
    }
  assert.deepEqual(bad, []);
  return sum;
}

test('loading: every kind of feed by a hand that is on it, nothing through him', () => {
  const sum = look([
    ['kar98k', 'reload', 'standing', 'lying'],
    ['m1_garand', 'reload', 'crouched'],
    ['mp40', 'reload', 'standing', 'lying'],
    ['mp34', 'reload', 'crouched'],
    ['ppsh41', 'reload', 'lying'],
    ['dp28', 'reload', 'standing'],
    ['mg42', 'reload', 'standing', 'lying'],
    ['m1911a1', 'reload', 'standing'],
    ['nagant_m1895', 'reload', 'standing'],
    ['bazooka_m1a1', 'reload', 'standing'],
  ]);
  assert.ok(sum < SUMS.load, `all of it together ${sum.toFixed(0)}`);
});

test('a magazine is held by its sides: no finger goes into it', () => {
  // (Before they were laid on each gun's own: 0.9 to 2 cm deep in all of these.)
  for (const id of ['avs36', 'pps43', 'thompson_m1a1', 'stg44', 'bar_m1918a2', 'fg42', 'dp28', 'm1919a6'])
    assert.equal(checkAction(id, 'reload', 'standing', { M: manWith(id), kinds: ['held'] }).bad.held, undefined, id);
});

test('loading on one knee with the sights still up, a long magazine goes to the pouch clear of that knee', () => {
  // (Up to 4.3 cm in his thigh before.)
  for (const aimYawOffset of [0, 0.3]) {
    const b = checkAction('mp34', 'reload', 'crouched', { M: manWith('mp34'), kinds: ['gun'], more: { aiming: true, aimYawOffset } }).bad.gun;
    assert.ok(!b || b.over < 1.5, `${b?.what}, ${b?.over.toFixed(1)}`);
  }
});

test('the clip or the rounds he loads are seen in his hand, for two more draws at most', () => {
  for (const id of ['kar98k', 'kar98k_zf39', 'c96', 'm1917_revolver', 'nagant_m1895', 'ptrd41']) {
    const r = checkAction(id, 'reload', 'standing', { M: manWith(id), every: 6 });
    assert.ok(r.loose > 20, `${id}: seen for ${r.loose} frames`);
    assert.ok(r.draws <= 2, `${id}: ${r.draws} draws`);
    assert.ok(!r.bad.off, `${id}: ${r.bad.off?.what}`);
  }
  // (And farther men show none of it.)
  const { m } = manWith('kar98k');
  m.arms.near = false;
  const s = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, recoil: 0, action: 'reload', actionT: 0, alive: true, deathT: 0 };
  for (let i = 0; i < 60; i++) {
    m.update(1 / 60, { ...s, actionT: i / 60 });
    assert.ok(!m.gun.children.some((o) => o.name === 'loose' && o.visible));
  }
  m.arms.near = true;
});

test('a bolt, a throw, a blow, a bandage, another weapon', () => {
  const sum = look([
    ['kar98k', 'bolt', 'standing'],
    ['kar98k', 'throw', 'standing'],
    ['mk2_grenade', 'throw', 'standing', 'lying'],
    ['spade_ge', 'blow', 'standing', 'crouched'],
    ['m1911a1', 'bandage', 'standing'],
    ['medic_ge', 'use', 'standing'],
    ['mp40', 'change weapon', 'standing'],
  ]);
  assert.ok(sum < SUMS.rest, `all of it together ${sum.toFixed(0)}`);
});

test('a dead man lies on the slope, not in it, and his gun beside or on him', () => {
  for (const [id, slope, k] of [['kar98k', 'level', 0], ['kar98k', 'a slope aside', 3], ['mg42', 'a steep slope', 1]]) {
    const { bad } = checkDeath(id, slope, k);
    assert.ok(!(bad.ground?.over > 7), `${id}, ${slope}: ${bad.ground?.what}, ${bad.ground?.over.toFixed(1)} cm`);
    assert.ok(!(bad.gun?.over > 8), `${id}, ${slope}: ${bad.gun?.what}, ${bad.gun?.over.toFixed(1)} cm`);
  }
});

test('a reload broken off leaves the magazine in the gun', () => {
  const { m } = man('mp40', 0, { surface: false });
  const mag = m.gun.userData.parts.mag,
    at = mag.position.clone();
  const s = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, recoil: 0, action: null, actionT: 0, alive: true, deathT: 0 };
  const go = (n, x) => {
    for (let i = 0; i < n; i++) m.update(1 / 60, { ...s, ...x(i / n) });
  };
  go(30, () => ({}));
  go(60, (t) => ({ action: 'reload', actionT: 0.3 * t }));
  assert.ok(mag.position.distanceTo(at) > 0.05, 'the magazine comes out with his hand');
  go(1, () => ({}));
  assert.ok(mag.visible && mag.position.distanceTo(at) < 1e-6, 'and is back when he stops');
  // (Or falls dead with it in his hand.)
  go(60, (t) => ({ action: 'reload', actionT: 0.3 * t }));
  go(1, () => ({ alive: false, hitDir: { x: 0, z: 1 } }));
  assert.ok(mag.visible && mag.position.distanceTo(at) < 1e-6, 'or when he falls');
});

test('loading a Panzerschreck the left arm passes the edge of its shield, not through it', () => {
  // (Up to 21 cm in from its edge before, in every picture of it.)
  const M = manWith('panzerschreck'),
    m = M.m,
    { arms, mp } = m,
    update = m.update;
  const q = new THREE.Quaternion(),
    v = new THREE.Vector3();
  for (const stance of ['standing', 'crouched', 'lying']) {
    let deep = 0,
      seen = 0;
    m.update = function (...a) {
      const r = update.apply(this, a),
        s = a.find((x) => x && x.actionT !== undefined);
      if (s?.action === 'reload' && s.actionT > 0.2 && s.actionT < 0.8) {
        seen++;
        q.copy(arms.G.q).invert();
        for (const [from, to, thick] of [[B.upperArmL, B.forearmL, 0.055], [B.forearmL, B.handL, 0.042]])
          for (let i = 0; i <= 20; i++) {
            v.lerpVectors(mp.p[from], mp.p[to], i / 20).sub(arms.G.p).applyQuaternion(q);
            // (The shield: a plate 3 cm ahead of the grip, german.js.)
            if (Math.abs(v.z + 0.03) < thick) deep = Math.max(deep, thick + Math.min(v.x + 0.29, 0.076 - v.x, v.y + 0.13, 0.3 - v.y));
          }
      }
      return r;
    };
    checkAction('panzerschreck', 'reload', stance, { M, every: 3 });
    m.update = update;
    assert.ok(seen > 10, 'watched');
    assert.ok(deep < 0.03, `${stance}: ${(deep * 100).toFixed(1)} cm of the arm in the shield`);
  }
});
