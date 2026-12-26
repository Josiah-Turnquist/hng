// The outline the game pushes men out of fits the whole of a motorcycle with a
// sidecar: the boat is all to the right of the motorcycle. (It was taken about
// the motorcycle alone: a man who got off stood in it with nothing near him, and
// was moved 60 cm at once a second and a half later; the far half of the boat
// pushed nobody.)
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { makeBattle } from "./helpers/battle.js";

test("a man who gets off a sidecar outfit is left where he stands", async () => {
  const g = await makeBattle({ perSide: 4, vehicles: false, seed: 3 });
  const hf = g.world.hf;
  const s = g.soldiers.find((x) => x.brain && x !== g.player.soldier);
  s.alive = true; // (before the battle starts nobody is in play)
  for (const o of g.soldiers)
    if (o !== s)
      Object.assign(o.body, {
        x: 600,
        z: -600 + o.id * 3,
        y: hf.getHeight(600, -600),
      });
  // (A level, open place.)
  let x = 0,
    z = 0;
  find: for (x = -300; x <= 300; x += 20)
    for (z = -300; z <= 300; z += 20) {
      const h = [-3, 0, 3].flatMap((a) =>
        [-3, 0, 3].map((b) => hf.getHeight(x + a, z + b)),
      );
      if (
        Math.max(...h) - Math.min(...h) < 0.1 &&
        !g.world.collision.query(
          x - 4,
          h[4] - 1,
          z - 4,
          x + 4,
          h[4] + 3,
          z + 4,
          [],
        ).length
      )
        break find;
    }
  const p = new THREE.Vector3();
  for (const id of [
    "wla_sidecar",
    "r75_sidecar",
    "m72_sidecar",
    "bicycle",
    "wla",
    "r75",
    "m72",
  ]) {
    const v = g.spawnVehicle(id, x, z, 0.4);
    for (let i = 0; i < 60; i++) v.step(1 / 60);
    for (const seat of v.rig ? [0, 1] : [0]) {
      s.vehicle = null;
      assert.ok(v.enter(s, seat), `${id}: he gets into seat ${seat}`);
      assert.ok(v.exit(s), `${id}: and out of it`);
      g.time += 1.6; // (past the moment in which the machine he left does not touch him)
      const was = { x: s.body.x, z: s.body.z };
      g._runOver();
      const moved = Math.hypot(s.body.x - was.x, s.body.z - was.z);
      assert.ok(
        moved < 0.12,
        `${id}, seat ${seat}: moved ${(moved * 100).toFixed(0)} cm as he stood beside it`,
      );
    }
    // And a man in the far half of the boat is put out of it.
    if (v.rig) {
      v._modelToWorld(p.set(v.def.sidecar.track + 0.3, 0, 0), p);
      Object.assign(s.body, {
        x: p.x,
        z: p.z,
        y: hf.getHeight(p.x, p.z),
        vx: 0,
        vz: 0,
      });
      g.time += 2;
      g._runOver();
      assert.ok(
        Math.hypot(s.body.x - p.x, s.body.z - p.z) > 0.1,
        `${id}: a man in the far side of its boat is pushed off`,
      );
    }
    g.vehicles.splice(g.vehicles.indexOf(v), 1);
    v.removeFromWorld();
  }
});

test('a machine lying on the ground, and another player online, are left alone', async () => {
  const g = await makeBattle({ perSide: 4, vehicles: false, seed: 3 });
  const hf = g.world.hf;
  const s = g.soldiers.find((x) => x.brain && x !== g.player.soldier);
  s.alive = true;
  s.vehicle = null;
  for (const o of g.soldiers) if (o !== s) Object.assign(o.body, { x: 600, z: -600 + o.id * 3, y: hf.getHeight(600, -600) });
  const at = (x, z) => Object.assign(s.body, { x, z, y: hf.getHeight(x, z), vx: 0, vz: 0 });
  const moved = (x, z) => Math.hypot(s.body.x - x, s.body.z - z);
  for (const id of ['bicycle', 'r75', 'kubelwagen']) {
    const v = g.spawnVehicle(id, 40, 40, 0.4);
    const { x, z } = v.body.position;
    g.time += 5;
    // Standing in it: put out of it.
    at(x, z);
    g._runOver();
    assert.ok(moved(x, z) > 0.1, `${id}: a man standing in it is put out of it`);
    // The figure of another player online: not by this page.
    at(x, z);
    s.puppet = true;
    g._runOver();
    s.puppet = false;
    assert.equal(moved(x, z), 0, `${id}: another player's figure is left where the server has him`);
    // Lying on the ground: he steps over it.
    if (v.isBike) {
      v.fallen = -1;
      at(x, z);
      g._runOver();
      assert.equal(moved(x, z), 0, `${id}: lying on the ground it moves nobody`);
    }
    g.vehicles.splice(g.vehicles.indexOf(v), 1);
    v.removeFromWorld();
  }
});

