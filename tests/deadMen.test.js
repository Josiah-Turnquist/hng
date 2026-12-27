// A dead man lies beside the wall, round the tree and on top of the man who lay
// there before him, not in them (actors/soldierRagdoll.js; the battles
// themselves are gone through by tools/dead_check.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { B } from '../src/actors/soldierRig.js';
import { SoldierModel } from '../src/actors/soldierModel.js';
import { Box, CollisionWorld } from '../src/physics/collision.js';
import { Underfoot } from '../src/game/underfoot.js';
import { makeGame, makeMan } from '../tools/seatScene.mjs';
import { updateSoldierView } from '../src/game/soldierView.js';
import { inSolid, inMen, WALL } from '../tools/dead_check.mjs';

const hf = { size: 64, half: 32, getHeight: () => 0 };
const base = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, onGround: true };
const PLACES = {
  // [x, y, z, half sizes, turned]; he stands at 0, 0 and is shot toward -z
  tree: [[0, 1.5, -0.65, 0.2, 1.5, 0.2, 0.3]],
  wall: [[0, 1.5, -0.6, 4, 1.5, 0.15]],
  corner: [[0, 1.5, -0.6, 4, 1.5, 0.15], [0.75, 1.5, 0, 0.15, 1.5, 4]],
  'low wall': [[0, 0.45, -0.7, 2, 0.45, 0.25]],
  'dead man': [],
};

// (Each man stands a little his own way, by chance; here each way in its turn.)
const stands = (m, own) => (m.anim.habit = own, m.anim.time = 10 * own, m);
function killed(place, i, own = 0.5, sits = false) {
  const collision = new CollisionWorld(hf);
  for (const b of PLACES[place]) collision.add(new Box(...b));
  const under = new Underfoot({ hf, collision });
  const yaw = (i * Math.PI) / 3 + 0.3;
  let first = null;
  if (place === 'dead man') {
    first = stands(new SoldierModel('GE', null, { seed: 50 + i, lod: 2 }), 1 - own);
    first.root.position.set(0, 0, -0.5);
    for (let k = 0; k < 10; k++) first.update(1 / 60, { ...base, yaw: yaw + 2, alive: true });
    for (let k = 0; k < 300; k++) first.update(1 / 60, { ...base, alive: false, hitDir: { x: 1, z: 0.3 } });
  }
  const m = stands(new SoldierModel('US', null, { seed: 3 + i, lod: 2 }), own);
  m.setGround((x, z) => under.at(x, z));
  for (let k = 0; k < 20; k++) m.update(1 / 60, { ...base, yaw, alive: true });
  const at = m.root.position.clone();
  for (let k = 0; k < 300; k++) {
    under.near(0, 0, 0, true);
    m.update(1 / 60, { ...base, yaw, alive: false, deathT: k / 60, hitDir: { x: Math.sin(i * 2.4) * 0.7, z: -0.7 }, walls: under.walls, fallen: first ? [first] : [] });
  }
  assert.ok(m.root.position.equals(at), 'he stays where he died');
  if (sits) return (Math.asin((m.mp.p[B.head].y - m.mp.p[B.hips].y) / m.mp.p[B.head].distanceTo(m.mp.p[B.hips])) * 180) / Math.PI;
  const Z = m.getHitboxes([]);
  // (He lies down all the same, he does not lean there like a plank.)
  const chest = Z.find((z) => z.part === 'chest');
  assert.ok(chest.ay < 0.62, `${place}, ${i}: his chest is ${(chest.ay * 100).toFixed(0)} cm up`);
  return first ? inMen(Z, [first.getHitboxes([])]).cm : inSolid(Z, collision).cm;
}

test('a dead man lies in no tree, no wall and no other dead man', () => {
  // (It was up to 21, 27, 27, 32 and 22 cm.)
  for (const place of Object.keys(PLACES))
    for (let i = 0; i < 6; i++)
      for (const own of place === 'dead man' ? [0.1, 0.3, 0.5, 0.7, 0.9] : [0.5]) {
        const cm = killed(place, i, own);
        assert.ok(cm < WALL + 2, `${place}, ${i}, ${own}: ${cm.toFixed(1)} cm in it`);
      }
});

test('he does not stay sitting up against what he fell on', () => {
  // (Three of these 32 did, up to 48 degrees.)
  for (const place of ['corner', 'low wall'])
    for (let i = 0; i < 8; i++)
      for (const own of [0.3, 0.7]) {
        const up = killed(place, i, own, true);
        assert.ok(up < 25, `${place}, ${i}, ${own}: his trunk leans up ${up.toFixed(0)} degrees`);
      }
});

test('a wall that is knocked down no longer holds him', () => {
  const collision = new CollisionWorld(hf);
  const wall = collision.add(new Box(0, 1.5, -0.5, 4, 1.5, 0.15));
  const m = new SoldierModel('US', null, { seed: 5, lod: 2 });
  m.update(1 / 60, { ...base, yaw: 0, alive: true });
  wall.enabled = false;
  for (let k = 0; k < 200; k++) m.update(1 / 60, { ...base, alive: false, hitDir: { x: 0, z: -1 }, localVelZ: -3, walls: [wall] });
  const to = Math.min(...m.getHitboxes([]).map((z) => new THREE.Vector3(z.ax, z.ay, z.az).z));
  assert.ok(to < -0.4, `he fell as far as ${to.toFixed(2)} m`);
});

test('in the game too, and the second time he is killed as the first', () => {
  const game = makeGame();
  game.world.collision.add(new Box(0, 51.5, -0.6, 4, 1.5, 0.15));
  const s = makeMan(game, { gun: 'm1_garand' });
  const far = new THREE.Vector3(0, 52, 5);
  for (let life = 0; life < 2; life++) {
    Object.assign(s, { alive: true, deathTime: 0, lastHitDir: { x: 0.2, z: 0.7 } });
    for (let k = 0; k < 20; k++) updateSoldierView(game, s, 1 / 60, far, false);
    s.alive = false;
    for (let k = 0; k < 400; k++) (s.deathTime += 1 / 60), updateSoldierView(game, s, 1 / 60, far, false);
    const { cm, part } = inSolid(s.model.getHitboxes([]), game.world.collision);
    assert.ok(cm < WALL, `life ${life + 1}: his ${part} is ${cm.toFixed(1)} cm in the wall`);
  }
});
