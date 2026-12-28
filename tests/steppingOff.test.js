// How the riders get off and out: with a foot on something the whole way, and a dead
// rider's rifle does not stand on end beside the machine. Each fails on the code before it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride, CLASSES } from '../tools/seatScene.mjs';
import { B } from '../src/actors/soldierRig.js';

const only = (id, seat, army, gun) => new Ride(id, Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { army, cls: CLASSES[1], gun } : null)));
// His feet as the machine has them, each frame of the way out.
function feet(id, seat, army, gun) {
  const r = only(id, seat, army, gun);
  r.run(0.5).run(0.3, 0, 0, { draw: true });
  const s = r.men[seat],
    m = s.model,
    car = r.v.model.root.matrixWorld.clone().invert(),
    out = [];
  r.v.exit(s);
  for (let k = 0; k < 60; k++) {
    r.game.time += 1 / 60;
    r.draw(1 / 60);
    const M = m.anim.mount;
    m.root.updateMatrixWorld(true);
    // (the ball of his foot, where it touches first)
    const at = (b) => new THREE.Vector3(0, -0.05, -0.17).applyQuaternion(m.mp.q[b]).add(m.mp.p[b]).applyMatrix4(m.root.matrixWorld).applyMatrix4(car);
    const hips = m.mp.p[B.hips].clone().applyMatrix4(m.root.matrixWorld).applyMatrix4(car);
    out.push({ u: M.t / M.T, L: at(B.footL), R: at(B.footR), hips });
    if (!(M.t < M.T)) break;
  }
  return out;
}

test('off a saddle one foot stands on the road before the other leg swings over', () => {
  for (const [id, seat, army, gun] of [['bicycle', 0, 'GE', 'mp40'], ['wla', 0, 'US', 'm3_greasegun'], ['r75', 1, 'GE', 'mp40'], ['m72_sidecar', 2, 'SU', 'mosin_9130']])
    for (const f of feet(id, seat, army, gun)) {
      if (f.u < 0.55) continue;
      const low = Math.min(f.L.y, f.R.y);
      assert.ok(low < 0.22, `${id} seat ${seat}: both feet ${(low * 100).toFixed(0)} cm up, ${f.u.toFixed(2)} of the way`);
    }
});

test('out of a sidecar he stands on its floor and steps over: never both feet in the air', () => {
  for (const [id, army, gun] of [['wla_sidecar', 'US', 'm3_greasegun'], ['r75_sidecar', 'GE', 'mp40'], ['m72_sidecar', 'SU', 'ppsh41']])
    {
      // (As one foot comes down outside the other leaves the floor: a moment, no more.)
      const up = feet(id, 1, army, gun).filter((f) => Math.min(f.L.y, f.R.y) > 0.6).length;
      assert.ok(up < 4, `${id}: both feet in the air for ${up} frames`);
    }
});

test('the rifle on the back of a rider killed as he rides does not stand on end beside the machine', () => {
  const p = new THREE.Vector3(),
    q = new THREE.Vector3();
  for (const [id, army, gun] of [['m72', 'SU', 'mosin_9130'], ['r75', 'GE', 'kar98k'], ['wla', 'US', 'm1_garand']]) {
    const r = only(id, 0, army, gun);
    r.run(0.5).run(0.5, 0, 0, { draw: true });
    const s = r.men[0],
      m = s.model;
    s.alive = false;
    s.deathTime = 0;
    let stands = 0;
    for (let k = 0; k < 120; k++) {
      r.game.time += 1 / 60;
      s.deathTime += 1 / 60;
      if (k === 1) (r.v.occupants[0] = null), (s.vehicle = null), (s.seat = -1);
      r.draw(1 / 60);
      const a = m.arms.info.anchors;
      m.gun.updateWorldMatrix(true, false);
      p.copy(a.muzzle).applyMatrix4(m.gun.matrixWorld);
      q.copy(a.shoulder).applyMatrix4(m.gun.matrixWorld);
      if (k > 30 && Math.abs(p.y - q.y) > 0.75 * p.distanceTo(q)) stands++;
    }
    assert.ok(stands < 5, `${id}, ${gun}: stands on end for ${stands} frames`);
  }
});
