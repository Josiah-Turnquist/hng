// Round ten of the men in the vehicles: how they fly out of a car that rolls over,
// what becomes of the guns of the dead, the doors of the lorry's cab, and a man
// who runs on the moment he is out. Each of these fails on the code before it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride, CLASSES } from '../tools/seatScene.mjs';
import { measure as getting } from '../tools/getting_check.mjs';
import { B } from '../src/actors/soldierRig.js';

const at = (m, b) => m.mp.p[b].clone().applyMatrix4(m.root.matrixWorld);
const only = (id, seat, army, gun) => new Ride(id, Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { army, cls: CLASSES[seat % 4], gun } : null)));

test('thrown from a car that rolls over, they tumble: they do not fly along as they sat', () => {
  for (const [id, army, gun, spin] of [['willys_mb', 'US', 'm1_garand', -4.5], ['kubelwagen', 'GE', 'kar98k', 6]]) {
    const r = new Ride(id, Array.from({ length: 4 }, (_, i) => ({ army, cls: CLASSES[i], gun })));
    r.run(1).run(0.1, 1, 0, { draw: true });
    const { v } = r;
    v.body.velocity.set(-spin, 2.2, 0);
    v.body.angular.set(0, 0, spin);
    let air = 0,
      sat = 0;
    for (let k = 0; k < 150; k++) {
      v.driverInput(0, 0);
      v.step(1 / 120);
      v.step(1 / 120);
      r.game.time += 1 / 60;
      r.draw(1 / 60);
      for (const { model: m } of r.men) {
        const M = m.anim.mount;
        if (!M.tumble || !(M.t < M.T) || (M.tumble.out && M.t < M.tumble.out.time)) continue;
        const h = at(m, B.hips);
        if (h.y - m.root.position.y < 0.75) continue;
        air++;
        const up = at(m, B.chest).sub(h).normalize().y;
        if (up > 0.8 && [B.thighL, B.thighR].every((b) => at(m, b + 1).sub(at(m, b)).normalize().y > -0.6)) sat++;
      }
    }
    assert.ok(air > 20, `${id}: ${air} frames in the air`);
    assert.ok(sat < 0.12 * air, `${id}: seated upright in the air for ${sat} of ${air} frames`);
  }
});

test('the rifle of a man killed in his seat lies down with him, it does not stand on the road', () => {
  const p = new THREE.Vector3(),
    q = new THREE.Vector3();
  for (const [id, seat, army, gun] of [['willys_mb', 0, 'US', 'm1_garand'], ['willys_mb', 2, 'US', 'm1_garand'], ['kubelwagen', 0, 'GE', 'kar98k'], ['kubelwagen', 3, 'GE', 'kar98k'], ['gaz67', 1, 'SU', 'mosin_9130']]) {
    const r = only(id, seat, army, gun);
    r.run(0.5).run(0.5, 0, 0, { draw: true });
    const s = r.men[seat],
      m = s.model;
    s.alive = false;
    s.deathTime = 0;
    let stands = 0;
    for (let k = 0; k < 170; k++) {
      r.game.time += 1 / 60;
      s.deathTime += 1 / 60;
      if (k === 1) (r.v.occupants[seat] = null), (s.vehicle = null), (s.seat = -1);
      r.draw(1 / 60);
      const a = m.arms.info.anchors;
      m.gun.updateWorldMatrix(true, false);
      p.copy(a.muzzle).applyMatrix4(m.gun.matrixWorld);
      q.copy(a.shoulder).applyMatrix4(m.gun.matrixWorld);
      if (k > 17 && Math.abs(p.y - q.y) > 0.82 * p.distanceTo(q)) stands++;
    }
    assert.ok(stands / 60 < 0.3, `${id} seat ${seat}, ${gun}: stands on end for ${(stands / 60).toFixed(2)} s`);
  }
});

test("in and out of the lorry's cab they go through its open doors", async () => {
  for (const x of await getting(undefined, ['opel_blitz'], [0])) {
    if (x.seat > 1) continue;
    assert.ok(x.trunk < 4, `seat ${x.seat} ${x.way}: ${x.trunk.toFixed(1)} cm of him in the metal (${x.at.trunk})`);
  }
  const r = only('opel_blitz', 0, 'GE', 'kar98k');
  r.run(0.3).run(0.2, 0, 0, { draw: true });
  r.v.exit(r.men[0]);
  let most = 0;
  for (let k = 0; k < 40; k++) r.draw(1 / 60), (most = Math.max(most, r.v.ajar?.[0] || 0));
  assert.ok(most > 0.9, `his door opened by ${most.toFixed(2)}`);
  for (let k = 0; k < 90; k++) r.draw(1 / 60);
  assert.ok(!(r.v.ajar?.[0] > 0.05), 'and shuts again');
});

test('off at a run the moment he is out, neither his feet nor his hands leap', () => {
  for (const [id, seat, turn] of [['bicycle', 0, -1.3], ['wla', 0, -1.3]]) {
    const r = only(id, seat, 'US', 'm1_garand');
    r.run(0.5).run(0.2, 0, 0, { draw: true });
    const s = r.men[seat],
      b = s.body,
      m = s.model;
    r.v.exit(s);
    const to = b.yaw + turn;
    let last, went;
    for (let k = 0; k < 40; k++) {
      const goesOn = k >= 8, // (as soon as the keys are down again)
        d = goesOn ? Math.atan2(Math.sin(to - b.yaw), Math.cos(to - b.yaw)) : 0;
      s.yaw = b.yaw += Math.sign(d) * Math.min(Math.abs(d), 0.1);
      const f = goesOn ? 5.5 * Math.min(1, (k - 8) / 14) : 0;
      b.vx = -Math.sin(b.yaw) * f;
      b.vz = -Math.cos(b.yaw) * f;
      b.x += b.vx / 60;
      b.z += b.vz / 60;
      b.sprinting = goesOn;
      r.game.time += 1 / 60;
      r.draw(1 / 60);
      const now = [B.footL, B.footR, B.handL, B.handR].map((x) => at(m, x));
      const goes = last && now.map((p, i) => p.clone().sub(last[i]));
      if (went && k < 30)
        goes.forEach((g, i) => {
          const leap = g.distanceTo(went[i]) * 100;
          assert.ok(leap < 8.8, `${id} seat ${seat}: a ${i < 2 ? 'foot' : 'hand'} leaps ${leap.toFixed(1)} cm (frame ${k})`);
        });
      went = goes;
      last = now;
    }
  }
});

test('the two on a motorcycle do not get off into one another', () => {
  const r = new Ride('r75', [0, 1].map((i) => ({ army: 'GE', cls: CLASSES[i], gun: 'kar98k' })));
  r.run(0.5).run(0.2, 0, 0, { draw: true });
  for (const s of r.men.slice()) r.v.exit(s);
  for (let k = 0; k < 60; k++) r.draw(1 / 60);
  const [a, b] = r.men.map((s) => s.body);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 0.7, `they stand ${(100 * Math.hypot(a.x - b.x, a.z - b.z)).toFixed(0)} cm apart`);
});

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

test('a full lorry is not climbed by all in the same instant, and one alone does not wait', () => {
  const r = new Ride('opel_blitz', Array.from({ length: 14 }, () => ({ army: 'GE', cls: 'infantry', gun: 'mp40' })));
  r.run(0.3).run(0.2, 0, 0, { draw: true });
  for (const s of r.men) r.v.exit(s);
  r.draw(1 / 60);
  const waits = r.men.slice(2).map((s) => s.model.anim.mount.hold);
  assert.ok(new Set(waits.map((w) => w.toFixed(3))).size >= 5, waits.map((w) => w.toFixed(2)).join(' '));
  assert.ok(Math.max(...waits) < 0.45, 'and nobody for long');
  for (let k = 0; k < 120; k++) r.draw(1 / 60);
  for (const s of r.men) assert.ok(!(s.model.anim.mount.t < s.model.anim.mount.T), 'all of them down');
  r.v.enter(r.men[5], 5);
  r.draw(1 / 60);
  assert.equal(r.men[5].model.anim.mount.hold, 0);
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

test('thrown off with the rider, the passenger does not stand up with his long gun in the back in front of him', async () => {
  const { Look } = await import('../tools/seat_check.mjs');
  for (const [id, army, gun] of [['r75', 'GE', 'panzerschreck'], ['m72', 'SU', 'dp28'], ['m72', 'SU', 'ptrd41']]) {
    const r = new Ride(id, [0, 1].map((i) => ({ army, cls: CLASSES[i], gun: i ? gun : army === 'GE' ? 'mp40' : 'ppsh41' })));
    r.run(1.6, 1).run(0.1, 1, 0, { draw: true });
    r.v._fall(1, 'slide');
    let deep = 0;
    for (let k = 0; k < 70; k++) {
      r.game.time += 1 / 60;
      r.draw(1 / 60);
      if (k < 45) continue;
      const L = new Look(r);
      for (const p of L.men[1].gun || [])
        for (const z of Object.values(L.men[0].zones)) {
          const a = new THREE.Vector3(z.ax, z.ay, z.az),
            line = new THREE.Line3(a, new THREE.Vector3(z.bx, z.by, z.bz));
          deep = Math.max(deep, z.r - line.closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p));
        }
    }
    assert.ok(deep < 0.02, `${id} ${gun}: ${(deep * 100).toFixed(1)} cm in the rider`);
  }
});

test("a gun goes out by the door of the lorry's cab, not through its post and roof", async () => {
  const list = await getting(undefined, ['opel_blitz'], [3]);
  const w = list.find((f) => f.seat === 0 && f.way === 'out');
  assert.ok(w.gun < 450, `${w.gunName}: ${w.gun} places of it in the metal`); // (it was 1194)
});
