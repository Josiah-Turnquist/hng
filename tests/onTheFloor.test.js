// Four things whole battles showed wrong with how soldiers are drawn
// (tools/battle_watch.mjs, tools/battle_checks.mjs): a man who thought better of
// lying down leapt, men on floors and stairs stood in them and fell through
// them when killed, nobody else jumped or fell online, and a clip stayed in the
// player's hand after he came back to life.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Body, stanceNow } from '../src/actors/body.js';
import { soldierRow } from '../src/net/protocol.js';
import { Box, FLAG_FOLIAGE } from '../src/physics/collision.js';
import { Underfoot } from '../src/game/underfoot.js';
import { updateSoldierView } from '../src/game/soldierView.js';
import { PlayerController } from '../src/game/player.js';
import { Weapon } from '../src/weapons/weapon.js';
import { WEAPONS } from '../src/weapons/defs.js';
import { makeGame, makeMan } from '../tools/seatScene.mjs';
import { onlineBattle } from '../tools/battleScene.mjs';
import { ownArms } from '../tools/fp_scene.mjs';

const DT = 1 / 120;
const open = { hf: { getHeight: () => 0, getSurface: () => 0, half: 1000, getNormal: (x, z, n) => Object.assign(n, { x: 0, y: 1, z: 0 }) }, query: () => [], resolveSphere: (p, r, out) => (out.hit = false) };
const EYES = [1.64, 1.08, 0.32];
const still = { mx: 0, mz: 0, yaw: 0 };
function bodyIn(stance) {
  const b = new Body(open, 0, 0, 0);
  b.stance = b.targetStance = stance;
  b.eye = EYES[stance];
  b.update(DT, still);
  return b;
}

test('a whole change of stance takes the time and the heights it always did', () => {
  for (const [from, to, takes] of [[0, 1, 0.32], [1, 0, 0.32], [0, 2, 1], [2, 0, 1], [1, 2, 0.75], [2, 1, 0.75]]) {
    const b = bodyIn(from);
    b.setStance(to);
    let t = 0,
      eye = EYES[from];
    for (let i = 0; i < 150; i++) {
      b.update(DT, still);
      t = Math.min(1, t + DT / takes);
      eye += (EYES[to] - eye) * (1 - Math.exp(-(t < 1 ? 7 : 14) * DT));
      const what = `${from} to ${to}, step ${i}`;
      assert.equal(b.stance, t > 0.5 ? to : from, what);
      assert.ok(Math.abs(stanceNow(b) - (from + (to - from) * t * t * (3 - 2 * t))) < 1e-12, what);
      assert.ok(Math.abs(b.eye - eye) < 1e-9, `${what}: eyes at ${b.eye}, before at ${eye}`);
    }
  }
});

test('a change of mind on the way starts from where he is and takes what is left of the time', () => {
  for (const [a, b, c] of [[0, 1, 0], [0, 2, 0], [0, 2, 1], [1, 2, 1], [1, 2, 0], [2, 1, 2], [2, 0, 2], [2, 0, 1], [1, 0, 2]])
    for (let at = 2; at < 118; at += 5) {
      const x = bodyIn(a),
        what = `${a} to ${b}, after ${at} steps to ${c}`;
      x.setStance(b);
      let was = a,
        eye = x.eye;
      for (let i = 0; i < 260; i++) {
        if (i === at) x.setStance(c);
        x.update(DT, still);
        const now = stanceNow(x);
        assert.ok(Math.abs(now - was) < 0.045, `${what}: ${was.toFixed(2)} to ${now.toFixed(2)} in one step`);
        assert.ok(Math.abs(x.eye - eye) < 0.08, `${what}: his eyes`);
        (was = now), (eye = x.eye);
      }
      assert.equal(was, c, what);
      assert.equal(x.stance, c, what);
    }
  // Half way down and up again: half the time.
  const x = bodyIn(1);
  x.setStance(2);
  while (x.stanceT < 0.5) x.update(DT, still);
  x.setStance(1);
  let n = 0;
  for (; x.stanceT < 1; n++) x.update(DT, still);
  assert.ok(Math.abs(n * DT - 0.375) < 0.02, `${(n * DT).toFixed(3)} s`);
});

// A house: a floor 3 m up (its top at 53) with stairs to it, a roof over that.
function house() {
  const g = makeGame();
  const add = (...a) => g.world.collision.add(new Box(...a));
  add(0, 52.9, 0, 4, 0.1, 4);
  add(0, 55.6, 0, 4, 0.1, 4);
  // (Stairs down from its edge: a ramp of 30 degrees, its top end level with the floor.)
  const tilt = Math.PI / 6;
  add(0, 53 - 3 * Math.sin(tilt) - 0.1 * Math.cos(tilt), 4 + 3 * Math.cos(tilt) - 0.1 * Math.sin(tilt), 1, 0.1, 3, 0, 'wood', undefined, tilt);
  return g;
}
const cam = new THREE.Vector3();
function draw(g, s, seconds) {
  for (let i = 0; i < seconds * 60; i++) {
    if (!s.alive) s.deathTime += 1 / 60;
    cam.set(s.body.x, s.body.y + 1.5, s.body.z + 8);
    updateSoldierView(g, s, 1 / 60, cam, true);
  }
  return Object.fromEntries(s.model.getHitboxes([]).map((h) => [h.part, h]));
}

test('what is under him: the floor he is on, never the roof over him', () => {
  const g = house(),
    u = new Underfoot(g.world);
  const at = (x, y, z, dx = 0, dz = 0) => (u.near(x, y, z), u.at(x + dx, z + dz));
  assert.equal(at(0, 53, 0), 53);
  assert.equal(at(0, 50, 0), 50, 'on the ground under that floor');
  assert.equal(at(0, 50, 0, 1, 1), 50);
  assert.equal(at(20, 50, 0), 50);
  assert.equal(u.boxes.length, 0, 'nothing is asked for in the open');
  assert.equal(at(3.8, 53, 0, 0.6), 50, 'over the edge');
  // On the stairs: the ramp under him, and the floor it leads to.
  const y = 53 - 1 * Math.tan(Math.PI / 6);
  assert.ok(Math.abs(at(0, y, 5) - y) < 0.01);
  assert.equal(at(0, y, 5, 0, -1.2), 53);
  // Leaves are nothing to stand on.
  g.world.collision.add(new Box(30, 50.1, 0, 1, 0.1, 1, 0, 'foliage', FLAG_FOLIAGE));
  assert.equal(at(30, 50, 0), 50);
});

test('a man on an upper floor stands on it, and lies on it when he is killed', () => {
  const g = house();
  for (const [x, y, z] of [[0, 53, 0], [0, 53 - Math.tan(Math.PI / 6), 5]]) {
    const s = makeMan(g, { gun: 'm1_garand' });
    Object.assign(s.body, { x, y, z });
    const Z = draw(g, s, 1);
    const u = new Underfoot(g.world);
    u.near(x, y, z, true);
    for (const f of ['footL', 'footR']) assert.ok(Math.abs(Z[f].ay - Z[f].r - u.at(Z[f].ax, Z[f].az)) < 0.06, `${f} ${((Z[f].ay - Z[f].r - u.at(Z[f].ax, Z[f].az)) * 100).toFixed(0)} cm over the floor`);
    for (const f of ['shinL', 'shinR']) assert.ok(Math.min(Z[f].ay, Z[f].by) - Z[f].r > u.at(Z[f].bx, Z[f].bz) - 0.035, `${f} in the floor`);
    Object.assign(s, { alive: false, deathTime: 0, lastHitDir: { x: 0.6, y: 0, z: -0.8 } });
    const D = draw(g, s, 3).pelvis;
    const over = (D.ay + D.by) / 2 - u.at((D.ax + D.bx) / 2, (D.az + D.bz) / 2);
    assert.ok(over > 0 && over < 0.4, `his hips ${(over * 100).toFixed(0)} cm over what he fell on`);
  }
});

test('online, another man who jumps is seen in the air, and on the ground again after', async () => {
  const b = await onlineBattle({ seed: 3, perSide: 2, vehicles: false });
  try {
    for (let i = 0; i < 60; i++) b.frame();
    const s = b.game.soldiers.find((x) => !x.isPlayer && x.alive && b.truth(x)?.body.onGround);
    assert.ok(s.body.onGround);
    const t = b.truth(s).body;
    Object.assign(t, { vy: 3.3, onGround: false, y: t.y + 0.01 });
    let up = 0,
      truly = 0;
    for (let i = 0; i < 80; i++) {
      b.frame();
      if (!s.body.onGround) up++;
      if (!t.onGround) truly++;
    }
    assert.ok(truly > 25 && Math.abs(up - truly) < 14, `in the air for ${up} frames, on the server for ${truly}`);
    assert.ok(s.body.onGround, 'down again');
    // Killed lying down and back in, he stands there: he does not get up from the ground.
    const on = b.game.online,
      row = on.snaps.at(-1).soldiers.find((x) => x.id === s.id);
    const show = (extra) => {
      const snap = { soldiers: [{ ...row, ...extra }] };
      on._soldiersAt(snap, snap, { t: 1, span: 1 / 30, dt: 1 / 60 });
    };
    // Told to lie down, he takes as long over it as he does on the server (a
    // whole second from standing), and is not through it in a third of one:
    // his knees and feet leapt.
    let frames = 0,
      most = 0;
    for (let was = stanceNow(s.body); stanceNow(s.body) < 2 && frames < 200; frames++) {
      show({ stance: 2 });
      most = Math.max(most, stanceNow(s.body) - was);
      was = stanceNow(s.body);
    }
    assert.ok(frames >= 58 && frames <= 62, `lying after ${frames} frames`);
    assert.ok(most < 0.06, `${most.toFixed(3)} of a stance in one frame at the most`);
    assert.equal(stanceNow(s.body), 2);
    // And the server says where he is going from the moment he sets off.
    const sent = b.truth(s);
    sent.body.setStance(0);
    sent.body.setStance(2);
    assert.equal(sent.body.stance, 0, 'he does not count as lying yet');
    assert.equal(soldierRow(sent)[6], 2, 'but that is where he is sent as going');
    sent.body.setStance(0);
    show({ stance: 2, alive: false });
    show({ stance: 0 });
    assert.equal(stanceNow(s.body), 0);
  } finally {
    b.close();
  }
});

test('killed during a reload and back in with the same gun, nothing is left in his hand', async () => {
  const { vm, cam: view, atm, still: calm } = await ownArms();
  const def = WEAPONS.kar98k,
    w = new Weapon(def);
  const pc = { soldier: { weapons: [w], current: 0 }, hold: { lower() {} }, viewmodel: vm, game: { world: { atmosphere: atm } }, lastWeapon: 0 };
  const equip = () => PlayerController.prototype._equip.call(pc, 0);
  equip();
  Object.assign(w, { mag: 0, chambered: false, boltLocked: false });
  const run = (seconds) => {
    let seen = 0;
    for (let t = 0; t < seconds; t += 1 / 60) {
      w.update(1 / 60);
      for (const e of w.takeEvents()) if (e.type === 'step') vm.playStep(e.name, e.t);
      vm.update(1 / 60, view, { ...calm, boltLocked: !!w.boltLocked });
      const L = vm.gun.loose;
      if (L.root.visible && Object.values(L.items).some((p) => p.visible)) seen++;
    }
    return seen;
  };
  run(0.2);
  w.startReload();
  let n = 0;
  while (!run(1 / 60) && n++ < 300);
  assert.equal(w.state, 'reloading');
  assert.ok(n < 300, 'the clip is seen as he puts it in');
  w.fill();
  assert.notEqual(w.state, 'reloading');
  equip();
  assert.equal(run(1.5), 0);
});
