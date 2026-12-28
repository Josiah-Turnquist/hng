// A machine that runs into a wall and falls over, and its people with it: drawn clear of
// the wall, and hit where the game has it. (From flungAndKilled.test.js, which took too long.)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride, CLASSES } from '../tools/seatScene.mjs';

test('run into a wall, a machine that falls over is not drawn lying in it', async () => {
  const { Box } = await import('../src/physics/collision.js');
  const V = THREE.Vector3;
  for (const id of ['bicycle', 'wla', 'm72']) {
    const r = new Ride(id, [{ army: 'US', cls: 'infantry', gun: 'm1_garand' }]),
      { v } = r;
    r.run(0.4);
    const f = new V(0, 0, -1).applyQuaternion(v.body.quaternion),
      n = f.clone().applyAxisAngle(new V(0, 1, 0), 0.8),
      c = v.body.position.clone().addScaledVector(f, 6),
      wall = new Box(c.x, c.y + 1, c.z, 8, 2.5, 0.2, Math.atan2(n.x, n.z)),
      face = c.clone().addScaledVector(n, -0.2);
    r.game.world.collision.add(wall);
    v.vx = f.x * 9;
    v.vz = f.z * 9;
    v.u = 9;
    r.run(3.2, 0.6, 0, { draw: true });
    assert.ok(v.fallen, `${id} fell`);
    let deep = 0;
    v.model.root.updateMatrixWorld(true);
    v.model.root.traverse((o) => {
      if (!o.isMesh || o.parent?.name === 'far') return;
      const P = o.geometry.attributes.position;
      for (let i = 0; i < P.count; i += 11) deep = Math.max(deep, new V().fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld).sub(face).dot(n));
    });
    assert.ok(deep < 0.03, `${id}: ${(deep * 100).toFixed(0)} cm in the wall`);
    r.game.world.collision.remove(wall);
  }
});

test('an outfit that runs into a wall at a slant is drawn clear of it, its people with it, and is hit where the game has it', async () => {
  const { Box } = await import('../src/physics/collision.js');
  const V = THREE.Vector3;
  const r = new Ride('r75_sidecar', [{ army: 'GE', cls: 'infantry', gun: 'kar98k' }]),
    { v } = r;
  r.run(0.4);
  const f = new V(0, 0, -1).applyQuaternion(v.body.quaternion),
    n = f.clone().applyAxisAngle(new V(0, 1, 0), 0.8),
    c = v.body.position.clone().addScaledVector(f, 8),
    wall = new Box(c.x, c.y + 1, c.z, 8, 2.5, 0.2, Math.atan2(n.x, n.z)),
    face = c.clone().addScaledVector(n, -0.2);
  r.game.world.collision.add(wall);
  v.vx = f.x * 9;
  v.vz = f.z * 9;
  v.u = 9;
  r.run(4, 0.6, 0, { draw: true });
  let deep = 0;
  v.model.root.updateMatrixWorld(true);
  v.model.root.traverse((o) => {
    if (!o.isMesh || o.name === 'far' || o.parent?.name === 'far') return;
    const P = o.geometry.attributes.position;
    for (let i = 0; i < P.count; i += 7) deep = Math.max(deep, new V().fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld).sub(face).dot(n));
  });
  assert.ok(deep < 0.05, `${(deep * 100).toFixed(0)} cm in the wall`);
  const by = v.aside;
  assert.ok(by && by.length() > 0.08, 'drawn aside');
  const hip = v.riderPose(0).hip.clone();
  const kept = by.clone();
  v.aside = null;
  assert.ok(hip.sub(v.riderPose(0).hip).sub(kept).length() < 1e-6, 'its driver goes with it');
  // (Its plates: as they are with nothing added.)
  v.aside = kept;
  v.updateArmor();
  const plates = v.plates.map((p) => [p.box.cx, p.box.cz]);
  v.model.root.position.sub(kept);
  v.model.root.updateMatrixWorld(true);
  v.aside = null;
  v.updateArmor();
  v.plates.forEach((p, i) => assert.ok(Math.hypot(p.box.cx - plates[i][0], p.box.cz - plates[i][1]) < 1e-6, 'its plates stay where the game has it'));
  r.game.world.collision.remove(wall);
});
