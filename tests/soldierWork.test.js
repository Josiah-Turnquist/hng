// The gear on a man changes when he throws his last grenade, picks something
// up or comes back in. Building the outfit for it takes long enough to be felt,
// so it is done only where it shows, and only in a frame with the time to spare
// (game/soldierView.js soldierWork); a man who comes into a battle already
// going on is built over several frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../src/server/battle.js'; // (its stand-in for the browser's canvas)
import { SoldierModel, GRENADES_GONE, OUTFIT_TOOK } from '../src/actors/soldierModel.js';
import { buildOutfit, variantCount } from '../src/actors/soldierKit.js';
import { attachSoldierModel, removeSoldierModel, setSoldierWeapon, soldierWork } from '../src/game/soldierView.js';
import { Weapon } from '../src/weapons/weapon.js';
import { WEAPONS } from '../src/weapons/defs.js';

const some = { grenades: true, pistol: true, binoculars: false, knife: false, spade: true, aid: false };
const none = { ...some, grenades: false };

test('from the level of detail said to be too far to show grenades, every kit is the same without them', () => {
  for (const army of ['US', 'GE', 'SU'])
    for (const cls of ['infantry', 'recon', 'paratrooper', 'tanker'])
      for (let v = 0; v < variantCount(army, cls); v++)
        for (const role of ['rifle', 'mg'])
          for (let lod = GRENADES_GONE[army]; lod < 3; lod++) {
            const [a, b] = [some, none].map((carry) => buildOutfit(army, cls, v, lod, role, { carry }).b.keep());
            for (const k of ['pos', 'col', 'idx']) assert.ok(Buffer.compare(new Uint8Array(a[k].buffer, a[k].byteOffset, a[k].byteLength), new Uint8Array(b[k].buffer, b[k].byteOffset, b[k].byteLength)) === 0, `${army} ${cls} ${v} ${role}, detail ${lod}: ${k}`);
          }
});

const lists = (m, lod) => m.meshes[lod].map(({ geometry: g }) => [...Object.keys(g.attributes).sort().map((k) => g.attributes[k].array ?? g.attributes[k].data.array), g.index.array]);

test('his last grenade gone, a man keeps what he wears until the new outfit is built, and only the level that shows it changes', () => {
  const opts = { seed: 41, variant: 3, role: 'smg' };
  const m = new SoldierModel('GE', null, { ...opts, carry: some });
  m.prepareLods();
  const was = m.meshes.map((l) => l.slice());
  assert.equal(m.setCarry(none, { later: true }), true);
  assert.equal(m.behind, 0, 'full detail is still to be done');
  assert.ok(m.meshes.flat().every((x, i) => x === was.flat()[i]), 'nothing taken off him meanwhile');
  // (Seen at full detail all the while.)
  assert.ok(m.meshes[0].every((x) => x.visible && x.parent === m.root));
  m.finish(m.behind);
  assert.equal(m.behind, -1);
  assert.ok(m.meshes[1][0] === was[1][0] && m.meshes[2][0] === was[2][0], 'the levels that do not show grenades are left alone');
  assert.ok(m.meshes[0].every((x) => x.visible && x.parent === m.root));
  assert.equal(m.root.children.filter((c) => c.isSkinnedMesh).length, 4);
  // His outfit is now just that of a man who never had any. (The man in it stays.)
  const other = new SoldierModel('GE', null, { ...opts, carry: none });
  const [now, want] = [m, other].map((x) => lists(x, 0)[0]);
  want.forEach((a, k) => assert.ok(a.length === now[k].length && a.every((x, q) => x === now[k][q]), `list ${k}`));
  // Back in with grenades: that outfit is there already, and goes on at once.
  m.setCarry(some, { later: true });
  assert.equal(m.behind, -1);
  assert.ok(m.stats(0).triangles > other.stats(0).triangles);
  // Changed and changed back before it was built: nothing is left to do.
  m.setCarry({ ...some, binoculars: true }, { later: true });
  assert.notEqual(m.behind, -1);
  m.setCarry(some, { later: true });
  assert.equal(m.behind, -1);
  m.dispose();
  other.dispose();
});

function field() {
  const root = new THREE.Group();
  const plain = { get: () => ({ map: null, normalMap: null, ormMap: null, world: 1 }) };
  const world = { textures: plain, hf: { getHeight: () => 0 }, scene: root, add: (o) => root.add(o), shadows: { prepare() {}, setup() {} }, quality: {} };
  const man = (id, weapons) => ({ id, faction: 'US', cls: 'infantry', alive: true, weapons: weapons.map((w) => new Weapon(WEAPONS[w])), get weapon() { return this.weapons[0]; } });
  return { world, man, soldiers: [], opts: {}, paused: false, loop: { running: false }, player: null };
}

test('outfits and guns are built only in frames with the time to spare', () => {
  const g = field();
  const s = g.man(3, ['m1_garand', 'm1911a1', 'mk2_grenade']);
  g.soldiers.push(s);
  const m = attachSoldierModel(g, s);
  assert.deepEqual(m.meshes.map((l) => l.length), [2, 1, 1], 'before the battle every level is built');
  s.view.d = 5;
  // A binocular case and no grenades: a kit nobody has worn yet.
  m.setCarry({ ...m.carry, grenades: false, binoculars: true }, { later: true });
  assert.equal(m.behind, 0);
  for (let i = 0; i < 30; i++) assert.equal(soldierWork(g, 16, 1000 / 60), false, 'a full frame');
  assert.equal(m.behind, 0);
  // Slower frames that are waiting for the graphics card have the time.
  OUTFIT_TOOK[0].rule = OUTFIT_TOOK[0].most = 20;
  let frames = 0;
  while (m.behind >= 0 && frames++ < 60) soldierWork(g, 5, 50);
  assert.equal(m.behind, -1);
  assert.ok(frames < 60);
  // Then the guns he has not had in his hands: each its middle and far model, one a frame.
  assert.equal(soldierWork(g, 50, 50), false);
  let guns = 0;
  g.paused = true; // (nobody is waiting)
  while (soldierWork(g, 0, 50)) guns++;
  g.paused = false;
  assert.ok(guns >= 5, `${guns} guns built ahead`);
  // One far off waits; paused, there is all the time in the world.
  m.setCarry({ ...m.carry, knife: true, binoculars: false }, { later: true });
  s.view.d = 200;
  s.view.lod = 2;
  g.paused = true;
  while (m.behind === 2) assert.ok(soldierWork(g, 0, 100));
  g.paused = false;
  assert.equal(soldierWork(g, 0, 100), false);
  s.view.d = 5;
  g.paused = true;
  assert.equal(soldierWork(g, 500, 16), true);
  removeSoldierModel(s);
});

test('a man who comes into a battle already going on is built a level a frame, and at once if he is seen first', () => {
  const g = field();
  g.loop.running = true;
  const late = g.man(8, ['m1_garand', 'mk2_grenade']),
    near = g.man(9, ['m1_garand']);
  g.soldiers.push(late, near);
  for (const s of g.soldiers) attachSoldierModel(g, s);
  const m = late.model;
  assert.deepEqual(m.meshes.map((l) => l.length), [0, 0, 1]);
  assert.equal(late.view.lod, m.lod, 'the level he is shown at is known');
  soldierWork(g, 16, 16);
  assert.deepEqual(m.meshes.map((l) => l.length), [0, 1, 1]);
  assert.equal(m.meshes[1][0].visible, false, 'not shown until it is his turn');
  soldierWork(g, 16, 16);
  assert.deepEqual(m.meshes.map((l) => l.length), [2, 1, 1]);
  assert.ok(m.meshes[2][0].visible && !m.meshes[0][0].visible);
  // The other comes close before his turn.
  near.model.setLod(0);
  assert.ok(near.model.meshes[0].length === 2 && near.model.meshes[0].every((x) => x.visible));
  assert.equal(near.model.meshes[2][0].visible, false);
  setSoldierWeapon(g, near, 100);
  assert.ok(near.model.gun);
});
