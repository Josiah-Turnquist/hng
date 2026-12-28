// The grass stays under the floors of the open cars, a rider sits back with the
// arms reaching for the bars, and a passenger's rifle leans out of the way.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride } from '../tools/seatScene.mjs';
import { writeFloors, FLOORS_MAX } from '../src/vehicles/floors.js';
import { B } from '../src/actors/soldierRig.js';

const deg = (a) => (a * 180) / Math.PI;
const men = (n, army, gun) => Array.from({ length: n }, () => ({ army, cls: 'infantry', gun }));

test('the floor of a car over the grass: inside its outline, how much room is below', () => {
  const v = new Ride('willys_mb', men(1, 'US', 'm1_garand')).run(0.3).draw(1 / 60).v;
  const rows = Array.from({ length: FLOORS_MAX * 3 }, () => new THREE.Vector4());
  const root = v.model.root;
  assert.equal(writeFloors([v], root.position, rows), 1);
  const at = (x, y, z) => {
    const p = root.localToWorld(new THREE.Vector3(x, y, z));
    return rows.slice(0, 3).map((r) => r.x * p.x + r.y * p.y + r.z * p.z + r.w);
  };
  const [x, h, z] = at(0, 0, 0);
  assert.ok(Math.abs(x) < 1 && Math.abs(z) < 1);
  assert.ok(Math.abs(h + 0.46) < 1e-6, `${h}`);
  assert.ok(Math.abs(at(1, 0, 0)[0]) > 1, 'beside it the grass is as it was');
  assert.ok(Math.abs(at(0, 0, 2.2)[2]) > 1);
  assert.equal(writeFloors([v], root.position.clone().addScalar(200), rows), 0);
});

test('a rider sits back a little, with the bars well ahead of the shoulders', () => {
  for (const [id, gun, army, lean, below] of [['bicycle', 'kar98k', 'GE', 20, 75], ['wla', 'm1_garand', 'US', 29, 65], ['r75', 'kar98k', 'GE', 17, 64], ['m72', 'mosin_9130', 'SU', 17, 64]]) {
    const r = new Ride(id, men(1, army, gun)).run(0.6).run(0.4, 0, 0, { draw: true });
    const p = r.men[0].model.mp.p;
    const hands = p[B.handL].clone().add(p[B.handR]).multiplyScalar(0.5),
      sh = p[B.upperArmL].clone().add(p[B.upperArmR]).multiplyScalar(0.5);
    const trunk = sh.clone().sub(p[B.hips]);
    const tilt = deg(Math.atan2(-trunk.z, trunk.y));
    assert.ok(tilt > 5 && tilt < lean, `${id}: leans ${tilt.toFixed(0)} degrees`);
    const ahead = sh.z - hands.z;
    assert.ok(ahead > 0.29 && ahead < 0.5, `${id}: hands ${(ahead * 100).toFixed(0)} cm ahead`);
    const eye = r.men[0].model.mp.point(B.head, new THREE.Vector3(0, 1.648, -0.095), new THREE.Vector3());
    const down = deg(Math.atan2(eye.y - hands.y, eye.z - hands.z));
    assert.ok(down < below, `${id}: hands ${down.toFixed(0)} degrees below the eyes`);
  }
});
