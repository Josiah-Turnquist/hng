// How a soldier's finished points are kept: in the smallest numbers that draw
// the same picture. SkinBuilder (soldierGeo.js) works in fractions of 4 bytes
// each; what is kept in memory, and sent to the graphics card, is
//   place, texture place   fractions of 4 bytes, as built
//   normal                 whole numbers of 2 bytes, -32767..32767 for -1..1
//   color                  whole numbers of 2 bytes, 0..65535 for 0..1
//   bones                  whole numbers of 1 byte
//   bone weights           whole numbers of 2 bytes that add up to 65535
//   material and gloss     fractions of 2 bytes (whole numbers up to 2048 and
//                          gloss to one part in 2000)
// 52 bytes a point in place of 72. The graphics card turns them back into
// fractions by itself: the shaders do not know the difference. (Normals and
// colors take four places a point, the last one unused, because graphics cards
// want every point to start on a multiple of 4 bytes.)
//
//   const s = new StoredMesh(b)      // from a packed builder
//   StoredMesh.join(s, t)            // one mesh, t's points after s's
//   s.toGeometry()                   // a SoldierGeometry: its lists are s's own
//   settle(b, n)                     // round a builder's first n points as they will be kept
//   unpack(s, n, to)                 // the lists in full again, into a builder's
import * as THREE from 'three';

const UNIT = 32767,
  FULL = 65535;
const { toHalfFloat, fromHalfFloat } = THREE.DataUtils;

export function packNormals(from, n) {
  const o = new Int16Array(n * 4);
  for (let i = 0, a = 0, b = 0; i < n; i++, a += 3, b += 4)
    for (let k = 0; k < 3; k++) {
      const x = from[a + k] * UNIT;
      o[b + k] = x < 0 ? x - 0.5 : x + 0.5;
    }
  return o;
}
export function packColors(from, n) {
  const o = new Uint16Array(n * 4);
  for (let i = 0, a = 0, b = 0; i < n; i++, a += 3, b += 4) for (let k = 0; k < 3; k++) o[b + k] = Math.max(0, Math.min(FULL, from[a + k] * FULL + 0.5));
  return o;
}
// (The first takes what the others leave, so that they always add up to one:
// a point whose weights do not would be pulled toward the ground.)
export function packWeights(from, n) {
  const o = new Uint16Array(n * 4);
  for (let a = 0; a < n * 4; a += 4) {
    let left = FULL;
    for (let k = 3; k > 0; k--) {
      const w = Math.min(left, (from[a + k] * FULL + 0.5) | 0);
      o[a + k] = w;
      left -= w;
    }
    o[a] = left;
  }
  return o;
}
// (Neighbours mostly have the same material and gloss.)
export function packMaterials(from, n) {
  const o = new Uint16Array(n * 2);
  for (let k = 0; k < 2; k++) {
    let last = NaN,
      half = 0;
    for (let i = k; i < n * 2; i += 2) {
      if (from[i] !== last) half = toHalfFloat((last = from[i]));
      o[i] = half;
    }
  }
  return o;
}

// The lists that are kept smaller than they are built, back in full: the first
// n points of `s` into the lists of `to`.
const full = {
  nor(from, n, o) {
    for (let i = 0, a = 0, b = 0; i < n; i++, a += 3, b += 4) {
      o[a] = from[b] / UNIT;
      o[a + 1] = from[b + 1] / UNIT;
      o[a + 2] = from[b + 2] / UNIT;
    }
  },
  sw(from, n, o) {
    for (let i = 0; i < n * 4; i++) o[i] = from[i] / FULL;
  },
  mat(from, n, o) {
    for (let k = 0; k < 2; k++) {
      let last = -1,
        x = 0;
      for (let i = k; i < n * 2; i += 2) {
        if (from[i] !== last) x = fromHalfFloat((last = from[i]));
        o[i] = x;
      }
    }
  },
};
export function unpack(s, n, to) {
  for (const k in full) full[k](s[k], n, to[k]);
}
// The first n points of a builder rounded just as they will be kept, so that
// what is worked out from them now comes out the same from the kept ones.
export function settle(b, n) {
  unpack({ nor: packNormals(b.nor, n), sw: packWeights(b.sw, n), mat: packMaterials(b.mat, n) }, n, b);
}

// What is the same on every man at a level of detail, kept once: the texture
// places, bones, weights and triangles of heads and hands, by the parts they
// are made of (SkinBuilder.same).
const SAME = new Map();
const COMMON = ['uv', 'si', 'sw', 'idx'];
const WIDE = { pos: 3, nor: 4, uv: 2, col: 4, si: 4, sw: 4, mat: 2 };

export class StoredMesh {
  constructor(b) {
    if (!b) return;
    const n = (this.n = b.count);
    this.ni = b.triangles * 3;
    this.pos = b.pos;
    this.nor = packNormals(b.nor, n);
    this.col = packColors(b.col, n);
    this.mat = packMaterials(b.mat, n);
    this.same = b.same || null; // (which set of COMMON lists it has, if it shares them)
    let c = this.same && SAME.get(this.same);
    if (!c) {
      c = { uv: b.uv, si: b.si, sw: packWeights(b.sw, n), idx: b.idx };
      if (this.same) SAME.set(this.same, c);
    }
    for (const k of COMMON) this[k] = c[k];
  }

  // (Men in the same outfit whose heads and hands are of the same parts share
  // what is the same on both: kept with the outfit, a.)
  static join(a, b) {
    const o = new StoredMesh();
    const n = (o.n = a.n + b.n);
    o.ni = a.ni + b.ni;
    const joined = (k) => {
      const l = new a[k].constructor(n * WIDE[k]);
      l.set(a[k]);
      l.set(b[k], a.n * WIDE[k]);
      return l;
    };
    for (const k of ['pos', 'nor', 'col', 'mat']) o[k] = joined(k);
    o.same = b.same || null;
    let c = b.same && a.with?.get(b.same);
    if (!c) {
      c = { uv: joined('uv'), si: joined('si'), sw: joined('sw'), idx: new (n > 65535 ? Uint32Array : Uint16Array)(o.ni) };
      c.idx.set(a.idx);
      for (let i = 0; i < b.ni; i++) c.idx[a.ni + i] = b.idx[i] + a.n;
      if (b.same) (a.with ??= new Map()).set(b.same, c);
    }
    for (const k of COMMON) o[k] = c[k];
    return o;
  }

  toGeometry() {
    const g = new SoldierGeometry();
    const colors = this.col;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 4, true));
    g.setAttribute('uv', this._common('uv', () => new THREE.BufferAttribute(this.uv, 2)));
    g.setAttribute('color', colorAttribute(colors));
    g.setAttribute('skinIndex', this._common('si', () => new THREE.BufferAttribute(this.si, 4)));
    g.setAttribute('skinWeight', this._common('sw', () => new THREE.BufferAttribute(this.sw, 4, true)));
    g.setAttribute('soldierMat', halves(this.mat, 2));
    g.setIndex(this._common('idx', () => new THREE.BufferAttribute(this.idx, 1)));
    if (this.same) g.shared = ['uv', 'skinIndex', 'skinWeight', 'index'];
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.2);
    return g;
  }
  // (Lists that are shared go to the graphics card once: one attribute for each.)
  _common(k, make) {
    if (!this.same) return make();
    let a = ATTRIBUTES.get(this[k]);
    if (!a) ATTRIBUTES.set(this[k], (a = make()));
    return a;
  }
}
const ATTRIBUTES = new WeakMap();

// Red, green and blue out of the four places a point has. (Said to be four, the
// last would be taken for how see-through he is.)
export const colorAttribute = (list) => new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(list, 4), 3, 0, true);
// (Made empty first: it would copy the list.)
function halves(list, wide) {
  const a = new THREE.Float16BufferAttribute(0, wide);
  a.array = list;
  a.count = list.length / wide;
  return a;
}

// A soldier's geometry. shared: the names of the attributes other men's have
// too; they stay on the graphics card when this man's are freed.
export class SoldierGeometry extends THREE.BufferGeometry {
  constructor() {
    super();
    this.shared = null;
  }
  dispose() {
    for (const name of this.shared || []) {
      if (name === 'index') this.setIndex(null);
      else this.deleteAttribute(name);
    }
    super.dispose();
  }
}
