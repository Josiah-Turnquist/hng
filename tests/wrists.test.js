// Third-person soldiers hold their rifles with wrists a real wrist can make:
// the bend between forearm and hand (not counting the forearm's own twist)
// stays under 70 degrees in every pose, for each army's rifle. (It was 115 to
// 120 standing and 87 aiming before the shooting hand could turn round the
// grip and the elbow swing to suit it: soldierArms.js _bestGrip.)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SoldierModel } from '../src/actors/soldierModel.js';
import { buildGun } from '../src/weapons/models/index.js';
import { B, BIND } from '../src/actors/soldierRig.js';
import { Ride } from '../tools/seatScene.mjs';

const mats = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
const base = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, alive: true, onGround: true };
const POSES = {
  standing: {},
  aiming: { aiming: true },
  walking: { localVelZ: -1.4, speed: 1.4 },
  crouched: { stance: 1, stanceBlend: 1 },
  'crouched aiming': { stance: 1, stanceBlend: 1, aiming: true },
};

// Degrees the hand is bent off the line of the forearm.
function wristBend(mp, fore, hand) {
  const axis = BIND[hand].clone().sub(BIND[fore]).normalize();
  const r = mp.q[fore].clone().invert().multiply(mp.q[hand]);
  const v = new THREE.Vector3(r.x, r.y, r.z);
  const p = axis.multiplyScalar(v.dot(axis));
  const twist = new THREE.Quaternion(p.x, p.y, p.z, r.w).normalize();
  const swing = r.clone().multiply(twist.invert());
  return (2 * Math.acos(Math.min(1, Math.abs(swing.w))) * 180) / Math.PI;
}

test('rifles are held with wrists that bend less than 70 degrees', () => {
  for (const [army, gun] of [
    ['US', 'm1_garand'],
    ['GE', 'kar98k'],
    ['SU', 'mosin_9130'],
  ]) {
    const m = new SoldierModel(army, null, { seed: 3 });
    m.setWeapon(buildGun(gun, mats), 'rifle');
    for (const [name, extra] of Object.entries(POSES)) {
      const s = { ...base, ...extra };
      for (let i = 0; i < 150; i++) m.update(1 / 60, s);
      const right = wristBend(m.mp, B.forearmR, B.handR),
        left = wristBend(m.mp, B.forearmL, B.handL);
      assert.ok(right < 70, `${army} ${name}: right wrist bent ${right.toFixed(0)} degrees`);
      assert.ok(left < 70, `${army} ${name}: left wrist bent ${left.toFixed(0)} degrees`);
      // And the rifle stays where the pose puts it (the hand turns, not the gun).
      const turned = (2 * Math.acos(Math.min(1, Math.abs(m.arms.G.q.dot(m.arms.Gt.q)))) * 180) / Math.PI;
      assert.ok(turned < 2, `${army} ${name}: rifle turned ${turned.toFixed(1)} degrees off its pose`);
    }
  }
});

test('men who lie or kneel to shoot rest their elbows', () => {
  for (const [army, gun, kind] of [
    ['US', 'm1_garand', 'rifle'],
    ['US', 'bar_m1918a2', 'lmg'],
    ['GE', 'kar98k', 'rifle'],
    ['GE', 'mp40', 'smg'],
    ['SU', 'svt40', 'rifle'],
    ['SU', 'ppsh41', 'smg'],
  ]) {
    const m = new SoldierModel(army, null, { seed: 3 });
    m.setWeapon(buildGun(gun, mats), kind);
    const run = (s) => {
      for (let i = 0; i < 150; i++) m.update(1 / 60, { ...base, ...s });
    };
    for (const aiming of [true, false]) {
      run({ stance: 2, stanceBlend: 2, aiming });
      const how = `${army} ${gun} lying${aiming ? ' and aiming' : ''}`;
      for (const [side, el, sh, hand] of [
        ['right', B.forearmR, B.upperArmR, B.handR],
        ['left', B.forearmL, B.upperArmL, B.handL],
      ]) {
        const y = m.mp.p[el].y;
        assert.ok(y > 0.03 && y < 0.1, `${how}: ${side} elbow ${(y * 100).toFixed(1)} cm up`);
        // (A straight arm is 0.55 m from shoulder to wrist.)
        const reach = m.mp.p[sh].distanceTo(m.mp.p[hand]);
        assert.ok(reach < 0.52, `${how}: ${side} arm straight, ${(reach * 100).toFixed(0)} cm`);
      }
    }
    if (kind === 'smg') continue; // (a hand on the magazine is too far in for the knee)
    run({ stance: 1, stanceBlend: 1, aiming: true });
    const gap = m.mp.p[B.forearmL].distanceTo(m.mp.p[B.shinL]);
    assert.ok(gap < 0.11, `${army} ${gun} kneeling: left elbow ${(gap * 100).toFixed(1)} cm from the knee`);
  }
});

test("a sidecar gunner's right wrist bends less than 75 degrees, wherever the gun points", () => {
  // (Up to 93 degrees with the gun turned to his right.)
  for (const id of ['r75_sidecar', 'm72_sidecar', 'wla_sidecar'])
    for (const [yaw, pitch] of [[0, 0], [25, 0], [-25, 0], [0, 12], [0, -8]]) {
      const n = new Ride(id, []).v.seats.findIndex((s) => s.style === 'sidecar');
      const r = new Ride(id, Array.from({ length: n + 1 }, (_, i) => (i === n ? { army: 'GE', cls: 'infantry', gun: 'kar98k' } : null)));
      r.v.mgAim.yaw = (yaw * Math.PI) / 180;
      r.v.mgAim.pitch = (pitch * Math.PI) / 180;
      r.run(1, 0, 0, { draw: true });
      const bent = wristBend(r.men[n].model.mp, B.forearmR, B.handR);
      assert.ok(bent < 75, `${id}, gun ${yaw} across and ${pitch} up: right wrist bent ${bent.toFixed(0)} degrees`);
    }
});
