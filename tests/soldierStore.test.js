// What a soldier is kept in (soldierStore.js): numbers small enough to save
// memory, close enough that the picture is the same, and what is the same on
// several men kept once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SoldierModel } from '../src/actors/soldierModel.js';
import { buildOutfit, buildPerson, storePerson, personParams, mulberry } from '../src/actors/soldierKit.js';
import { packNormals, packColors, packWeights, unpack, packMaterials } from '../src/actors/soldierStore.js';

// The most a stored number may be off, as the graphics card reads it back.
const OFF = { position: 0, uv: 0, skinIndex: 0, normal: 1.6e-5, color: 0.8e-5, skinWeight: 2.4e-5, soldierMat: 5e-4 };
const LIST = { position: 'pos', normal: 'nor', uv: 'uv', color: 'col', skinIndex: 'si', skinWeight: 'sw', soldierMat: 'mat' };
const GET = ['getX', 'getY', 'getZ', 'getW'];

test('stored small, a soldier is drawn from the same numbers', () => {
  for (const lod of [0, 1, 2]) {
    const { b, info } = buildOutfit('GE', 'infantry', 1, lod, 'mg');
    for (const [what, m] of [['outfit', b], ['person', buildPerson(personParams('GE', mulberry(7)), lod, info)]]) {
      const g = m.toGeometry();
      for (const [name, k] of Object.entries(LIST)) {
        const a = g.attributes[name];
        const wide = m[k].length / m.count;
        assert.equal(a.count, m.count);
        let worst = 0;
        for (let i = 0; i < a.count; i++) for (let q = 0; q < wide; q++) worst = Math.max(worst, Math.abs(a[GET[q]](i) - m[k][i * wide + q]));
        assert.ok(worst <= OFF[name], `${what} lod ${lod}: ${name} off by ${worst}`);
      }
      // (The material's number picks the cloth: it must be exact. A point whose
      // weights do not add up to one is pulled out of place.)
      const mat = g.attributes.soldierMat,
        sw = g.attributes.skinWeight.array;
      for (let i = 0; i < m.count; i++) {
        assert.equal(mat.getX(i), m.mat[i * 2]);
        assert.equal(sw[i * 4] + sw[i * 4 + 1] + sw[i * 4 + 2] + sw[i * 4 + 3], 65535);
      }
      assert.deepEqual(g.index.array, m.idx);
      // (Three numbers to a color: with four, the last is taken for how see-through he is.)
      assert.equal(g.attributes.color.itemSize, 3);
    }
  }
});

test('numbers at the ends of their range, and stored twice, come out the same', () => {
  assert.deepEqual([...packNormals([-1, 1, 0], 1)], [-32767, 32767, 0, 0]);
  assert.deepEqual([...packColors([0, 1, 1.2], 1)].slice(0, 3), [0, 65535, 65535]);
  for (const w of [[1, 0, 0, 0], [0, 1, 0, 0], [0.5, 0.5, 0, 0], [0, 0.5, 0.5, 0], [0.25, 0.25, 0.25, 0.25], [1 / 3, 1 / 3, 1 / 3, 0]]) {
    const p = packWeights(w, 1);
    assert.equal(p[0] + p[1] + p[2] + p[3], 65535);
    w.forEach((x, k) => assert.ok(Math.abs(p[k] / 65535 - x) < 2.4e-5));
  }
  const s = { nor: packNormals([0.3, -0.7, 0.648], 1), sw: packWeights([0.61, 0.27, 0.12, 0], 1), mat: packMaterials([19, 0.337], 1) };
  const back = { nor: new Float32Array(3), sw: new Float32Array(4), mat: new Float32Array(2) };
  unpack(s, 1, back);
  assert.deepEqual(packNormals(back.nor, 1), s.nor);
  assert.deepEqual(packWeights(back.sw, 1), s.sw);
  assert.deepEqual(packMaterials(back.mat, 1), s.mat);
});

// (MB in number lists of a man's own, at all three levels of detail; he was
// 1.27 before his points were stored small and what men have in common kept once.)
const MOST_PER_MAN = 0.62;

test('men share what is the same on them, and each keeps little of his own', () => {
  const men = [];
  // (Four different men in one uniform.)
  for (let i = 0; i < 4; i++) {
    const m = new SoldierModel('US', null, { seed: 50 + i, variant: 1 });
    m.prepareLods();
    men.push(m);
  }
  const lists = (m) => m.meshes.flat().flatMap(({ geometry: g }) => [...Object.values(g.attributes).map((a) => a.array), g.index.array]);
  const others = new Set(men.slice(1).flatMap(lists));
  const own = lists(men[0]).filter((l) => !others.has(l));
  const mb = own.reduce((n, l) => n + l.byteLength, 0) / 1e6;
  assert.ok(mb < MOST_PER_MAN, `${mb.toFixed(2)} MB of his own`);
  const face = (m) => m.meshes[0][1].geometry;
  assert.notDeepEqual(face(men[0]).attributes.position.array, face(men[1]).attributes.position.array);
  for (const name of ['uv', 'skinIndex', 'skinWeight']) assert.equal(face(men[0]).attributes[name], face(men[1]).attributes[name], `${name} is kept once`);
  assert.equal(face(men[0]).index, face(men[1]).index);
  // One of them gone: only what was his own is freed.
  const gone = [];
  const g = face(men[0]);
  g.addEventListener('dispose', () => gone.push(...Object.keys(g.attributes), g.index ? 'index' : ''));
  men[0].dispose();
  assert.deepEqual(gone.filter(Boolean).sort(), ['color', 'normal', 'position', 'soldierMat']);
  assert.ok(face(men[1]).attributes.uv && face(men[1]).index);
});

test('men said to be made of the same parts are, whatever their faces', () => {
  for (const lod of [0, 1])
    for (const info of [{ headgear: 'helmet' }, { headgear: 'tank' }, { headgear: 'cap' }, { headgear: 'helmet', rolled: 0.36 }, { headgear: 'cap', gloves: { color: 0x443322, cell: 1 } }, {}]) {
      const kinds = new Set();
      for (const [f, seed] of [['US', 3], ['SU', 8], ['GE', 21], ['US', 977]]) {
        const p = personParams(f, mulberry(seed));
        const own = buildPerson(p, lod, info),
          kept = storePerson(p, lod, info);
        kinds.add(kept.uv);
        assert.equal(kept.n, own.count);
        assert.deepEqual(kept.uv, own.uv);
        assert.deepEqual(kept.si, own.si);
        assert.deepEqual(kept.sw, packWeights(own.sw, own.count));
        assert.deepEqual(kept.idx, own.idx);
      }
      // (A man without headgear has his own hair.)
      assert.equal(kinds.size, info.headgear ? 1 : 4, `lod ${lod} ${JSON.stringify(info)}`);
    }
});
