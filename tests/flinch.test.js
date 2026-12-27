// A man hit flinches (src/actors/soldierFlinch.js): seen on his body only. The
// eye, the muzzle, the way the gun points and his hit zones stay as they were;
// it ends where it began; nothing leaps; no joint goes past what a man's can do
// (the limits of tools/pose_check.mjs); and hands and feet stay where they were
// on the gun and the ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { man, STATES, wrist, bendAt, WRIST, ELBOW, TWIST } from '../tools/pose_check.mjs';
import { flinch, FLINCH_TIME } from '../src/actors/soldierFlinch.js';
import { hitCode, struck, watchHits } from '../src/net/doing.js';
import { B, BODY_BONES, ModelPose } from '../src/actors/soldierRig.js';
import { Ride } from '../tools/seatScene.mjs';

const BASE = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, sprinting: false, onGround: true, yaw: 0.7, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, recoil: 0, action: null, actionT: 0, alive: true, deathT: 0, seated: false };
const POSES = { ...Object.fromEntries(['stand', 'stand aim', 'stand run', 'stand aim down 60', 'crouch', 'crouch aim', 'lie', 'lie aim', 'lie crawl'].map((n) => [n, STATES[n]])), 'at the wheel': { seated: true, action: 'use', actionT: 0 }, 'in a seat': { seated: true }, 'half way down': { stance: 2, stanceBlend: 1.5 } };
const PARTS = ['chest', 'upperArmL', 'forearmR', 'thighL', 'shinR', 'head'];
const FROM = [[0, 1], [0, -1], [1, 0], [-1, 0], [0.7, 0.7]]; // the way the shot goes
const dt = 1 / 60;

// What is drawn, as the tools read a pose.
const drawn = new ModelPose();
const see = (m) => drawn.fk({ q: m.bones.map((b) => b.quaternion), hips: m.bones[0].position });
const numbers = (m) => [...m.eyeWorld.toArray(), ...m.muzzleWorld.toArray(), ...m.aimDir.toArray(), ...m.getHitboxes().flatMap((h) => [h.ax, h.ay, h.az, h.bx, h.by, h.bz])];
const joints = (mp) => ({
  'right wrist': wrist(mp, B.forearmR, B.handR).bend - WRIST,
  'left wrist': wrist(mp, B.forearmL, B.handL).bend - WRIST,
  'right forearm twisted': wrist(mp, B.forearmR, B.handR).twist - TWIST,
  'left forearm twisted': wrist(mp, B.forearmL, B.handL).twist - TWIST,
  'right elbow': bendAt(mp, B.upperArmR, B.forearmR, B.handR) - ELBOW,
  'left elbow': bendAt(mp, B.upperArmL, B.forearmL, B.handL) - ELBOW,
});

for (const gun of ['kar98k', 'mp40', 'panzerfaust60', 'mk2_grenade', 'p38'])
  test(`${gun}: only the drawn body moves, within its limits, and comes back`, () => {
    const { m } = man(gun, 0, { surface: false }),
      twin = man(gun, 0, { surface: false }).m;
    for (const [name, pose] of Object.entries(POSES)) {
      const s = { ...BASE, ...pose };
      for (let i = 0; i < 90; i++) for (const x of [m, twin]) x.update(1 / 30, s);
      for (const part of PARTS)
        for (const [x, z] of FROM) {
          const what = `${name}, ${part}, shot going ${x},${z}`;
          flinch(m, struck(hitCode(x, z, part)));
          let was = null,
            moved = 0;
          for (let i = 1; i <= Math.ceil(FLINCH_TIME / dt) + 1; i++) {
            m.update(dt, s);
            twin.update(dt, s);
            assert.deepEqual(numbers(m), numbers(twin), `${what}: the eye, the gun's line and the hit zones`);
            const mp = see(m),
              O = twin.mp;
            const calm = joints(O);
            for (const [j, over] of Object.entries(joints(mp))) assert.ok(over <= Math.max(0, calm[j] + 0.3), `${what}: ${j} ${over.toFixed(1)} degrees past its limit (${calm[j].toFixed(1)} at rest)`);
            for (const f of [B.footL, B.footR]) if (!s.seated && !(s.stance === 2)) assert.ok(mp.p[f].distanceTo(O.p[f]) < 0.004, `${what}: a foot slides ${(mp.p[f].distanceTo(O.p[f]) * 1000).toFixed(0)} mm`);
            for (const k of [B.shinL, B.shinR, B.forearmL, B.forearmR]) assert.ok(mp.p[k].y > Math.min(0.03, O.p[k].y) - 0.012, `${what}: a knee or elbow ${(mp.p[k].y * 1000).toFixed(0)} mm off the ground, ${(O.p[k].y * 1000).toFixed(0)} at rest`);
            // (The hands on the gun: as far from each other, and the one on it turned with it.)
            const apart = Math.abs(mp.p[B.handL].distanceTo(mp.p[B.handR]) - O.p[B.handL].distanceTo(O.p[B.handR]));
            assert.ok(apart < 0.006, `${what}: hands ${(apart * 1000).toFixed(1)} mm nearer or further apart`);
            if (s.seated || (s.stance === 2 && s.stanceBlend === 2)) for (const h of [B.handL, B.handR]) assert.ok(mp.p[h].distanceTo(O.p[h]) < 0.004, `${what}: a hand leaves the wheel or the ground`);
            const now = Array.from({ length: BODY_BONES }, (_, b) => mp.p[b].clone().sub(O.p[b]));
            if (was) for (let b = 0; b < BODY_BONES; b++) assert.ok(now[b].distanceTo(was[b]) < 0.08, `${what}: ${b} leaps ${(now[b].distanceTo(was[b]) * 100).toFixed(1)} cm`);
            was = now;
            moved = Math.max(moved, ...now.map((v) => v.length()));
          }
          assert.ok(moved > (s.stance === 2 || s.seated ? 0.004 : 0.03), `${what}: seen (${(moved * 100).toFixed(1)} cm)`);
          assert.ok(moved < 0.25, `${what}: a flinch, not a fall (${(moved * 100).toFixed(1)} cm)`);
          assert.equal(m.flinch, null);
          m.bones.forEach((b, i) => assert.deepEqual(b.quaternion.toArray(), twin.bones[i].quaternion.toArray(), `${what}: back as he was`));
          assert.deepEqual(m.bones[0].position.toArray(), twin.bones[0].position.toArray());
        }
    }
  });

test('it goes the way of the shot: that shoulder back, that hip down, the head down', () => {
  const { m } = man('kar98k', 0, { surface: false });
  const s = { ...BASE, aiming: true };
  const peak = (part, x, z) => {
    for (let i = 0; i < 40; i++) m.update(1 / 30, s);
    // (A shot at a man turned by yaw 0.7, given as he faces: z 1 is at him from the front.)
    const v = new THREE.Vector3(x, 0, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.7);
    flinch(m, struck(hitCode(v.x, v.z, part)));
    for (let i = 0; i < 4; i++) m.update(dt, s);
    const mp = see(m);
    return (b) => mp.p[b].clone().sub(m.mp.p[b]);
  };
  let d = peak('upperArmR', 0, 1);
  assert.ok(d(B.upperArmR).z > 0.03 && d(B.upperArmR).z > d(B.upperArmL).z + 0.03, 'right shoulder back');
  d = peak('forearmL', 0, 1);
  assert.ok(d(B.upperArmL).z > 0.03 && d(B.upperArmL).z > d(B.upperArmR).z + 0.03, 'left shoulder back');
  d = peak('chest', 0, -1);
  assert.ok(d(B.head).z < -0.02, `hit from behind: forward (${d(B.head).z})`);
  d = peak('chest', 1, 0);
  assert.ok(d(B.head).x > 0.02, 'hit from the left: to the right');
  d = peak('thighR', 0, 1);
  assert.ok(d(B.hips).y < -0.03 && d(B.thighR).y < d(B.thighL).y - 0.005 && d(B.hips).z > 0.02, 'the hips give on that side');
  d = peak('head', 0, 1);
  assert.ok(d(B.head).y < -0.02, 'the head goes down');
});

test('hit again in the middle of it: on from there; killed: over', () => {
  const { m } = man('mp40', 0, { surface: false });
  const s = { ...BASE };
  for (let i = 0; i < 40; i++) m.update(1 / 30, s);
  flinch(m, struck(hitCode(0, 1, 'upperArmR')));
  for (let i = 0; i < 4; i++) m.update(dt, s);
  const at = see(m).p[B.head].clone();
  flinch(m, struck(hitCode(0, -1, 'chest')));
  m.update(0, s);
  assert.ok(see(m).p[B.head].distanceTo(at) < 1e-9);
  m.update(dt, { ...s, alive: false });
  assert.equal(m.flinch, null);
});

test('hit just before, as or after he gets out or off, his hands do not leap', () => {
  // (In a seat they stay where they are, on his feet they go with his chest: from
  // the one to the other in one frame they leapt 21 cm.)
  for (const id of ['bicycle', 'm72_sidecar', 'wla', 'willys_mb'])
    for (const at of [-3, 0, 2, 8])
      for (const part of ['upperArmL', 'forearmR', 'chest']) {
        const r = new Ride(id, [{ army: 'GE', gun: 'mp40' }]);
        r.game.world.quality.soldierLodDistance = [0, 50]; // (at the plainest it is not drawn)
        r.far.set(4, 52, 4);
        const [s] = r.men,
          m = s.model;
        r.run(0.6);
        for (let i = 0; i < 5; i++) r.draw(dt);
        let was = null;
        for (let i = -3; i < 30; i++) {
          if (i === 0) r.v.exit(s);
          if (i === at) flinch(m, struck(hitCode(0, 1, part)));
          r.draw(dt);
          const mp = see(m);
          // (What the flinch alone moves them.)
          const now = [B.handL, B.handR].map((b) => mp.p[b].clone().sub(m.mp.p[b]).applyQuaternion(m.root.quaternion));
          if (was) now.forEach((p, h) => assert.ok(p.distanceTo(was[h]) < 0.075, `${id}, ${part} hit at ${at}, frame ${i}: a hand leaps ${(p.distanceTo(was[h]) * 100).toFixed(1)} cm`));
          was = now;
        }
      }
});

test('who is noted as hit, where and which way', () => {
  for (const [part, zone, side] of [['head', 'head', 1], ['neck', 'head', 1], ['upperArmL', 'arm', -1], ['handR', 'arm', 1], ['footL', 'leg', -1], ['thighR', 'leg', 1], ['pelvis', 'chest', -1], [undefined, 'chest', -1]])
    for (let a = 0; a < 6.28; a += 0.3) {
      const h = struck(hitCode(3 * Math.sin(a), 3 * Math.cos(a), part));
      assert.deepEqual([h.zone, h.side], [zone, side]);
      assert.ok(h.x * Math.sin(a) + h.z * Math.cos(a) > 0.97);
    }
  let passed = 0;
  const game = { time: 3, onDamage: () => passed++ };
  watchHits(game);
  watchHits(game); // (once is enough)
  const hit = (health, amount, cause, dir = null) => {
    const s = { health, body: { x: 5, y: 0, z: 0 }, lastHitDir: dir };
    game.onDamage(s, amount, cause);
    return s.struck == null ? null : struck(s.struck);
  };
  assert.deepEqual([hit(50, 30, { kind: 'bullet', part: 'handL' }, { x: 0, z: -1 }).zone, hit(50, 30, { kind: 'bullet', part: 'handL' }, { x: 0, z: -1 }).z], ['arm', 1]);
  assert.ok(hit(50, 30, { kind: 'explosion', ox: 0, oz: 0 }).x > 0.99, 'away from a blast');
  assert.equal(hit(-5, 80, { kind: 'bullet' }, { x: 0, z: 1 }), null, 'killed');
  assert.equal(hit(50, 0.5, { kind: 'explosion', ox: 0, oz: 0 }), null, 'a scratch');
  for (const kind of ['fall', 'crash', 'fire']) assert.equal(hit(50, 30, { kind, attacker: { body: { x: 0, z: 0 } } }), null, kind);
  assert.equal(passed, 8);
});
