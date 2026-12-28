// Faults of the picture that were put right once, and stay so: the shade under
// men's feet, the shade built into their clothes, roads laid on the ground, and
// the broken stone lying about.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FootShade } from '../src/game/footShade.js';
import { SoldierModel } from '../src/actors/soldierModel.js';
import { buildOutfit } from '../src/actors/soldierKit.js';
import { CELL } from '../src/actors/soldierMaterials.js';
import { B } from '../src/actors/soldierRig.js';
import { generateTerrain } from '../src/world/terrainGen.js';
import { buildRoads } from '../src/world/roadsWater.js';
import { scatter } from '../src/world/village/parts.js';
import { MAPS } from '../src/world/maps.js';

test('a man shades the ground he stands on, and none when he is off it', () => {
  const m = new SoldierModel('US', null, { seed: 5 });
  const world = { hf: { getHeight: () => 3 }, add() {}, quality: {} };
  const floor = { h: 3, at: () => floor.h };
  const shade = new FootShade(world);
  // How dark his patch is, and how high it lies (null: he has none).
  const patch = (y, up = 0) => {
    m.root.position.set(10, y, 10);
    m.update(1 / 60, { stance: 0, stanceBlend: 0, vx: 0, vz: 0, yaw: 0, pitch: 0 });
    shade.geo.instanceCount = 0;
    shade.add({ model: m, view: { under: floor } }, 5);
    if (!shade.geo.instanceCount) return null;
    const { iLook, iAt } = shade.attrs;
    return { dark: Math.max(iLook.getY(0), iLook.getZ(0)), wide: iLook.getW(0), y: iAt.getY(0) };
  };
  const stands = patch(3);
  assert.ok(stands.dark > 0.3 && stands.dark < 0.65, `soft, not black (${stands.dark})`);
  assert.equal(stands.y, 3);
  // (On his way down from a lorry, his feet a metre up: it lay there, through his hips.)
  for (const y of [3.45, 3.6, 4, 5]) assert.equal(patch(y), null, `${y - 3} m up`);
  const hops = patch(3.25);
  assert.ok(!hops || (hops.wide < stands.wide && hops.y === 3), 'fainter as he leaves the ground, and stays on it');
  // Turned any way and leaning (getting off a machine), it is under his boots.
  for (const yaw of [0.5, 2.6, -2]) {
    m.root.position.set(10, 3, 10);
    m.update(1 / 60, { stance: 0, stanceBlend: 0, vx: 0, vz: 0, yaw, pitch: 0 });
    m.root.quaternion.setFromEuler(new THREE.Euler(0.08, yaw, 0.08, 'YXZ'));
    m.root.updateMatrixWorld(true);
    shade.geo.instanceCount = 0;
    shade.add({ model: m, view: { under: floor } }, 5);
    const { iA, iAt } = shade.attrs;
    const foot = m.mp.p[B.footL].clone().applyMatrix4(m.root.matrixWorld);
    const by = Math.hypot(iAt.getX(0) + (iA.getX(0) + iA.getZ(0)) / 2 - foot.x, iAt.getZ(0) + (iA.getY(0) + iA.getW(0)) / 2 - foot.z);
    assert.ok(by < 0.12, `${by.toFixed(2)} m beside his boot, turned ${yaw}`);
  }
  m.root.rotation.set(0, 0, 0);
  // On a floor over the ground it lies on the floor.
  floor.h = 6;
  assert.equal(patch(6).y, 6);
});

test('a vehicle shades the ground it stands on, and none in the air, on its side or in the river', () => {
  const world = { hf: { getHeight: (x) => 3 + 0.1 * x }, add() {}, quality: {} };
  const shade = new FootShade(world);
  assert.equal(world.footShade, shade);
  const slope = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.atan(0.1)));
  const patch = (y, more = {}, q = slope) => {
    const root = new THREE.Object3D();
    root.position.set(10, y, 10);
    root.quaternion.copy(q);
    root.updateMatrixWorld(true);
    shade.geo.instanceCount = 0;
    shade.under({ body: { position: root.position, quaternion: root.quaternion }, model: { root }, def: { dims: [1.6, 1.8, 3.4] }, waterDepth: 0, ...more }, 10);
    const { iAt, iLook, iSlope } = shade.attrs;
    return shade.geo.instanceCount ? { x: iAt.getX(0), y: iAt.getY(0), slope: iSlope.getX(0), wide: iLook.getW(0) } : null;
  };
  const stands = patch(4);
  assert.ok(stands.wide > 0.3 && stands.wide < 0.6, `soft, not black (${stands.wide})`);
  assert.ok(Math.abs(stands.y - 4) < 1e-3 && Math.abs(stands.slope - 0.1) < 1e-3, 'along the slope');
  assert.equal(patch(4.6), null, 'over a jump');
  assert.equal(patch(4, { waterDepth: 0.5 }), null, 'in the river');
  assert.equal(patch(4, {}, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 1.5))), null, 'on its side');
  // (An outfit's lies between the machine and its sidecar's wheel, not under the machine alone.)
  assert.ok(patch(4, { isBike: true, rig: {}, partPivots: { wheelS: { x: 1.2 } } }).x > 10.5);
});

test('the sides and the waist of the clothes are not black', () => {
  for (const faction of ['US', 'GE', 'SU'])
    for (const lod of [0, 1]) {
      const [bare, made] = [false, true].map((bakes) => buildOutfit(faction, 'infantry', 0, lod, 'rifle', { bakes }).b.toGeometry().attributes);
      const left = { trunk: [], leg: [] };
      for (let i = 0; i < bare.position.count; i++) {
        if (made.soldierMat.getX(i) > CELL.hbt) continue;
        const bone = made.skinIndex.getX(i);
        const out = made.normal.getX(i) * Math.sign(made.position.getX(i));
        const y = made.position.getY(i);
        if (out < 0.7) continue;
        if (bone <= B.chest && y > 0.95 && y < 1.22) left.trunk.push(made.color.getX(i) / bare.color.getX(i));
        else if (bone >= B.thighL && y < 0.8) left.leg.push(made.color.getX(i) / bare.color.getX(i));
      }
      const mid = (l) => l.sort((a, b) => a - b)[l.length >> 1];
      assert.ok(left.trunk.length > 20 && left.leg.length > 20);
      // (They were left a sixth of their color, beside legs with four fifths.)
      assert.ok(mid(left.trunk) > 0.4, `${faction} ${lod}: ${mid(left.trunk).toFixed(2)} of the light left on the trunk's sides`);
      assert.ok(mid(left.leg) > mid(left.trunk), 'and still more shade there than on the legs');
    }
});

test('no ground stands out of the roads', () => {
  const terrain = generateTerrain(MAPS.town);
  const roads = buildRoads(terrain, { get: () => ({ map: null, normalMap: null, ormMap: null }) });
  const [a, b, c, p] = [0, 0, 0, 0].map(() => new THREE.Vector3());
  let least = Infinity,
    most = 0,
    gaps = 0,
    tris = 0;
  for (const { geometry: g } of roads.children) {
    const P = g.attributes.position;
    tris += g.index.count / 3;
    // (No gap between two pieces of it: an edge that only one has is on its rim.)
    const uv = g.attributes.uv,
      edges = new Map();
    let long = 0;
    for (let i = 0; i < uv.count; i++) long = Math.max(long, uv.getY(i));
    for (let i = 0; i < g.index.count; i++) {
      const [a, b] = [g.index.getX(i), g.index.getX(i % 3 === 2 ? i - 2 : i + 1)].sort((p, q) => p - q);
      edges.set(a * 1e6 + b, (edges.get(a * 1e6 + b) || 0) + 1);
    }
    for (const [k, n] of edges) {
      if (n > 1) continue;
      const ends = [Math.floor(k / 1e6), k % 1e6];
      const on = (f, x) => ends.every((i) => Math.abs(f.call(uv, i) - x) < 2e-3);
      if (!on(uv.getX, 0) && !on(uv.getX, 1) && !on(uv.getY, 0) && !on(uv.getY, long)) gaps++;
    }
    for (let i = 0; i < g.index.count; i += 3) {
      a.fromBufferAttribute(P, g.index.getX(i));
      b.fromBufferAttribute(P, g.index.getX(i + 1));
      c.fromBufferAttribute(P, g.index.getX(i + 2));
      for (const [u, v] of [[1 / 3, 1 / 3], [0.5, 0.5], [0.5, 0], [0, 0.5], [0.6, 0.2], [0.2, 0.6]]) {
        p.set(0, 0, 0).addScaledVector(a, u).addScaledVector(b, v).addScaledVector(c, 1 - u - v);
        const d = p.y - terrain.hf.getHeight(p.x, p.z);
        least = Math.min(least, d);
        most = Math.max(most, d);
      }
    }
  }
  assert.equal(gaps, 0, 'gaps between its pieces');
  assert.ok(least > -0.01, `${(-least * 100).toFixed(0)} cm of ground over the road`);
  assert.ok(most < 0.17, `the road ${(most * 100).toFixed(0)} cm off the ground`);
  assert.ok(tris < 45000, `${tris} triangles`);
});

test('stone lying about is dirty and broken, and nothing is in the way of it', () => {
  const made = [];
  const f = { obox: (mat, x, y, z, hx, hy, hz, o) => made.push({ mat, ...o }) };
  scatter(f, 0, 0, 0, 5, 60, { seed: 4 });
  const pale = made.filter((o) => o.mat === 'ashlar' || o.mat === 'plaster');
  assert.ok(pale.length > 10);
  for (const o of pale) assert.ok(o.color && Math.max(...o.color) < 0.65, 'not as pale as a clean wall');
  for (const o of made) assert.ok(o.broken > 0.2 && !o.col);
});

test('the dust of a burst knows the ground it thins out toward, and its smoke darkens over a burning wreck', async () => {
  const { Effects } = await import('../src/render/effects.js');
  const fx = Object.create(Effects.prototype);
  Object.assign(fx, { world: { hf: { getHeight: () => 7 } }, q: { count: 1 }, alpha: { list: [] }, add: { list: [] }, lights: [] });
  fx.explosion(0, 7.1, 0, 1.6);
  const puffs = fx.alpha.list.filter((p) => p.wisp);
  assert.ok(puffs.length > 10 && puffs.every((p) => p.floor === 7));
  const smoke = puffs.filter((p) => p.smoke);
  assert.ok(smoke.length && smoke.every((p) => p.r > 0.15));
  smoke[0].x = 9;
  const [far, dust] = [smoke[0].r, puffs.find((p) => !p.smoke)],
    was = dust.r;
  for (let i = 0; i < 90; i++) fx.soot(0, 0, 0.6, 2.2, [0.09, 0.087, 0.082], 1 - Math.exp(-2 / 60));
  assert.ok(smoke[1].r < 0.12, 'over it: dark');
  assert.equal(smoke[0].r, far, 'far off: as it was');
  assert.equal(dust.r, was, 'dust stays dust');
});
