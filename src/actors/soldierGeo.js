// Geometry toolkit for the procedural soldier: accumulates skinned vertices
// (position, normal, uv, color, skin index/weight, material cell) from shapes
// built in the bind pose, bakes contact shadows between parts into the vertex
// colors, and turns the result into a BufferGeometry.
//
// UVs are in meters of surface (the material scales each texture cell by its
// own size), so every part tiles its fabric or leather at the real scale.
import * as THREE from 'three';
import { B, BIND } from './soldierRig.js';

const _v = new THREE.Vector3(),
  _w = new THREE.Vector3(),
  _n = new THREE.Vector3(),
  _t = new THREE.Vector3(),
  _s = new THREE.Vector3(),
  _f = new THREE.Vector3(),
  _keep = new THREE.Color(),
  _m = new THREE.Matrix4(),
  _nm = new THREE.Matrix3(),
  _col = new THREE.Color();
const WS = new Float32Array(8); // scratch weights: indices 0..3, weights 4..7

export const smooth01 = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------------------
// Skin weight functions: (x, y, z, out) -> fills out[0..3] bone indices, out[4..7] weights.
export function rigid(bone) {
  return (x, y, z, o) => {
    o[0] = bone;
    o[1] = o[2] = o[3] = 0;
    o[4] = 1;
    o[5] = o[6] = o[7] = 0;
  };
}
function set2(o, b0, b1, t) {
  // weight t on b1, (1 - t) on b0
  o[0] = b0;
  o[1] = b1;
  o[2] = o[3] = 0;
  o[4] = 1 - t;
  o[5] = t;
  o[6] = o[7] = 0;
}
// Up to four weighted bones; normalizes and keeps the four largest (without
// allocating: this runs for every vertex).
const _wb = new Int32Array(4),
  _ww = new Float64Array(4);
export function setN(o, list) {
  let n = 0;
  for (let i = 0; i < list.length; i += 2) {
    const w = list[i + 1];
    if (!(w > 1e-4)) continue;
    // Insert in descending order of weight, dropping the smallest past four.
    let k = Math.min(n, 3);
    if (n === 4 && w <= _ww[3]) continue;
    while (k > 0 && _ww[k - 1] < w) {
      _ww[k] = _ww[k - 1];
      _wb[k] = _wb[k - 1];
      k--;
    }
    _ww[k] = w;
    _wb[k] = list[i];
    if (n < 4) n++;
  }
  let s = 0;
  for (let k = 0; k < n; k++) s += _ww[k];
  if (s <= 0) {
    n = 1;
    _wb[0] = list[0];
    _ww[0] = s = 1;
  }
  for (let k = 0; k < 4; k++) {
    o[k] = k < n ? _wb[k] : 0;
    o[4 + k] = k < n ? _ww[k] / s : 0;
  }
}
// The weights of `fn` at one point, used for every vertex: rigid objects (a
// canteen, a buckle) move with the body there without bending.
export function weightsAt(fn, x, y, z) {
  const o = new Float32Array(8);
  fn(x, y, z, o);
  return (px, py, pz, out) => out.set(o);
}

// Torso: pelvis -> lumbar -> chest by height; the shoulder tops follow the
// clavicles, the collar the neck, the sides by the armpits partly the upper
// arms; a tunic skirt partly follows the thighs.
export function torsoWeights(x, y, z, o) {
  const ax = Math.abs(x);
  const side = x < 0 ? -1 : 1;
  if (y < 1.0) {
    const sp = smooth01(0.93, 1.1, y) * 0.5;
    // Skirt and seat over the thighs.
    // (Enough that a thigh stepping forward, standing easy or walking, carries
    // the front of the skirt with it rather than coming through it.)
    const th = (1 - smooth01(0.74, 1.04, y)) * smooth01(0.015, 0.07, ax) * (z < 0 ? 0.9 : 0.45);
    if (th > 0.001) return setN(o, [B.hips, (1 - sp) * (1 - th), B.spine, sp * (1 - th), side < 0 ? B.thighL : B.thighR, th]);
    return set2(o, B.hips, B.spine, sp);
  }
  if (y < 1.16) return set2(o, B.hips, B.spine, 0.5 + smooth01(1.0, 1.12, y) * 0.5);
  const sh = smooth01(0.07, 0.17, ax) * smooth01(1.32, 1.44, y) * 0.75;
  const nk = smooth01(1.47, 1.53, y) * (1 - smooth01(0.06, 0.1, ax));
  // Below and around the armpit the side of the chest stretches with the arm.
  const ua = smooth01(0.11, 0.17, ax) * smooth01(1.2, 1.34, y) * (1 - smooth01(1.38, 1.46, y)) * 0.3;
  if (y < 1.3) {
    const c = smooth01(1.13, 1.28, y);
    return setN(o, [B.spine, (1 - c) * (1 - ua), B.chest, c * (1 - ua), side < 0 ? B.upperArmL : B.upperArmR, ua]);
  }
  const rest = Math.max(0.0001, 1 - sh - nk - ua);
  setN(o, [B.chest, rest, side < 0 ? B.shoulderL : B.shoulderR, sh, B.neck, nk, side < 0 ? B.upperArmL : B.upperArmR, ua]);
}

// A chain of joints (points) with a bone per segment. Vertices blend across
// each joint over +-radius (meters along the chain). parentBone takes over
// above the first joint.
export function chainWeights(points, bones, radii, parentBone = -1, parentRadius = 0.04) {
  const P = points.map((p) => (p.isVector3 ? p.clone() : new THREE.Vector3(...p)));
  const segs = [];
  let acc = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const d = P[i + 1].clone().sub(P[i]);
    const len = d.length();
    segs.push({ a: P[i], d, len, s0: acc });
    acc += len;
  }
  return (x, y, z, o) => {
    const s = chainS(segs, x, y, z);
    // Blend near the joints.
    for (let j = 1; j < segs.length; j++) {
      const sj = segs[j].s0,
        r = radii[j - 1] ?? 0.04;
      if (Math.abs(s - sj) < r) return set2(o, bones[j - 1], bones[j], smooth01(sj - r, sj + r, s));
    }
    if (parentBone >= 0 && s < parentRadius) return set2(o, parentBone, bones[0], smooth01(-parentRadius, parentRadius, s));
    let k = 0;
    while (k < segs.length - 1 && s > segs[k + 1].s0) k++;
    return set2(o, bones[k], bones[k], 0);
  };
}
// Distance along a chain of segments of the point's projection.
function chainS(segs, x, y, z) {
  _v.set(x, y, z);
  let bestD = Infinity,
    bestS = 0;
  for (let i = 0; i < segs.length; i++) {
    const sg = segs[i];
    const t = _w.copy(_v).sub(sg.a).dot(sg.d) / (sg.len * sg.len);
    const tc = i === 0 ? Math.min(1, t) : i === segs.length - 1 ? Math.max(0, t) : Math.min(1, Math.max(0, t));
    const tt = Math.min(1, Math.max(0, tc));
    const d = _w.copy(sg.a).addScaledVector(sg.d, tt).distanceTo(_v);
    if (d < bestD - 1e-6) {
      bestD = d;
      bestS = sg.s0 + tc * sg.len;
    }
  }
  return bestS;
}

export function legWeights(side) {
  const s = side < 0;
  const th = s ? B.thighL : B.thighR,
    sh = s ? B.shinL : B.shinR,
    ft = s ? B.footL : B.footR;
  return chainWeights([BIND[th], BIND[sh], BIND[ft], BIND[ft].clone().add(new THREE.Vector3(0, -0.1, 0))], [th, sh, ft], [0.06, 0.035], B.hips, 0.08);
}

// Sleeve and arm: the shoulder cap blends from the clavicle (and on the inner
// side the chest) into the upper arm; the elbow and wrist blend over a few cm.
export function armWeights(side) {
  const s = side < 0;
  const cl = s ? B.shoulderL : B.shoulderR,
    ua = s ? B.upperArmL : B.upperArmR,
    fa = s ? B.forearmL : B.forearmR,
    hd = s ? B.handL : B.handR;
  const P = [BIND[ua], BIND[fa], BIND[hd], BIND[hd].clone().add(new THREE.Vector3(0, -0.1, 0))];
  const segs = [];
  let acc = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const d = P[i + 1].clone().sub(P[i]);
    const len = d.length();
    segs.push({ a: P[i], d, len, s0: acc });
    acc += len;
  }
  const sE = segs[1].s0,
    sW = segs[2].s0;
  const J = BIND[ua];
  return (x, y, z, o) => {
    const st = chainS(segs, x, y, z);
    if (st < 0.09) {
      // Shoulder cap: inner side (toward the body) keeps more of the chest.
      const inner = smooth01(0.0, -0.05, (x - J.x) * (s ? -1 : 1));
      const u = smooth01(-0.06, 0.09, st);
      return setN(o, [ua, u, cl, (1 - u) * (1 - 0.45 * inner), B.chest, (1 - u) * 0.45 * inner]);
    }
    if (Math.abs(st - sE) < 0.05) return set2(o, ua, fa, smooth01(sE - 0.05, sE + 0.05, st));
    if (st < sE) return set2(o, ua, ua, 0);
    if (Math.abs(st - sW) < 0.025) return set2(o, fa, hd, smooth01(sW - 0.025, sW + 0.025, st));
    return st < sW ? set2(o, fa, fa, 0) : set2(o, hd, hd, 0);
  };
}

// Foot weights: the foot bone, blending into the shin above the ankle.
export function footWeights(side, y0 = 0.1, y1 = 0.17) {
  const s = side < 0;
  const ft = s ? B.footL : B.footR,
    sh = s ? B.shinL : B.shinR;
  return (x, y, z, o) => set2(o, ft, sh, smooth01(y0, y1, y));
}

// ---------------------------------------------------------------------------
// Where a builder's parts come near each other: space in cubes `size` across,
// at(x, y, z, own) true if another part than `own` that casts shadows is in the
// cube there or one beside it.
// And how much surface there is about each spot, spread out softly: haze().
class Near {
  constructor(b, size) {
    // (x and z from -0.5, y from -0.1: what lies further out goes in the last.)
    const nx = (this.nx = Math.ceil(1.0 / size) + 2),
      ny = (this.ny = Math.ceil(2.1 / size) + 2),
      nz = (this.nz = Math.ceil(1.0 / size) + 2);
    const inv = (this.inv = 1 / size);
    // The part in each cube: 0 none yet, -1 several.
    const one = new Int16Array(nx * ny * nz);
    const { pos: P, idx, prim } = b;
    const every = new Int16Array(one.length); // (the same, of all parts)
    // (The surface about is kept in cubes twice as wide: it is spread out anyway.)
    const hx = (this.hx = (nx >> 1) + 2),
      hy = (this.hy = (ny >> 1) + 2),
      hz = (this.hz = (nz >> 1) + 2);
    let thick = new Float32Array(hx * hy * hz);
    let last = -1,
      quiet = false,
      casts = true;
    for (let t = 0; t < idx.length; t += 3) {
      if (prim[idx[t]] !== last) {
        quiet = b.noShadow.has((last = prim[idx[t]]));
        casts = !b.under.has(last);
      }
      if (quiet) continue;
      const pr = last + 1;
      const a = idx[t] * 3,
        c = idx[t + 1] * 3,
        d = idx[t + 2] * 3;
      const ux = P[c] - P[a],
        uy = P[c + 1] - P[a + 1],
        uz = P[c + 2] - P[a + 2],
        vx = P[d] - P[a],
        vy = P[d + 1] - P[a + 1],
        vz = P[d + 2] - P[a + 2];
      const long = Math.max(Math.abs(ux), Math.abs(uy), Math.abs(uz), Math.abs(vx), Math.abs(vy), Math.abs(vz), Math.abs(ux - vx), Math.abs(uy - vy), Math.abs(uz - vz));
      const n = Math.min(16, Math.ceil(long * inv));
      const mx = uy * vz - uz * vy,
        my = uz * vx - ux * vz,
        mz = ux * vy - uy * vx;
      const share = (Math.sqrt(mx * mx + my * my + mz * mz) * 0.25 * inv * inv) / (n * (n + 1));
      for (let r = 0; r < n; r++)
        for (let q = 0; q < n - r; q++) {
          const u = (r + 1 / 3) / n,
            v = (q + 1 / 3) / n,
            w = 1 - u - v;
          const x = P[a] * w + P[c] * u + P[d] * v,
            y = P[a + 1] * w + P[c + 1] * u + P[d + 1] * v,
            z = P[a + 2] * w + P[c + 2] * u + P[d + 2] * v;
          const i = Math.min(nx - 1, Math.max(0, ((x + 0.5) * inv) | 0)),
            j = Math.min(ny - 1, Math.max(0, ((y + 0.1) * inv) | 0)),
            l = Math.min(nz - 1, Math.max(0, ((z + 0.5) * inv) | 0));
          thick[((i >> 1) * hy + (j >> 1)) * hz + (l >> 1)] += share;
          const k = (i * ny + j) * nz + l;
          if (every[k] === 0) every[k] = pr;
          else if (every[k] !== pr) every[k] = -1;
          if (!casts) continue;
          if (one[k] === 0) one[k] = pr;
          else if (one[k] !== pr) one[k] = -1;
        }
    }
    // Each cube's part told to the 26 about it.
    const wide = (this.wide = new Int16Array(one.length)),
      all = (this.all = new Int16Array(one.length));
    const about = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let l = -1; l <= 1; l++) about.push((i * ny + j) * nz + l);
    const edge = (ny + 1) * nz + 1;
    for (let k = edge; k < one.length - edge; k++) {
      const pe = every[k];
      if (pe === 0) continue;
      const pr = one[k];
      for (let q = 0; q < 27; q++) {
        const m = k + about[q];
        const e = all[m];
        if (e !== pe && e !== -1) all[m] = e === 0 ? pe : -1;
        if (pr === 0) continue;
        const w = wide[m];
        if (w !== pr && w !== -1) wide[m] = w === 0 ? pr : -1;
      }
    }
    // Spread over the neighbours, along each axis in turn.
    let next = new Float32Array(thick.length);
    for (const step of [1, hz, hz * hy]) {
      for (let k = step; k < thick.length - step; k++) next[k] = 0.25 * (thick[k - step] + thick[k + step]) + 0.5 * thick[k];
      [thick, next] = [next, thick];
    }
    this.thick = thick;
  }
  haze(x, y, z) {
    const { hx: nx, hy: ny, hz: nz, thick: T } = this;
    const inv = 0.5 * this.inv;
    const fx = Math.min(nx - 1.01, Math.max(0, (x + 0.5) * inv - 0.5)),
      fy = Math.min(ny - 1.01, Math.max(0, (y + 0.1) * inv - 0.5)),
      fz = Math.min(nz - 1.01, Math.max(0, (z + 0.5) * inv - 0.5));
    const i = fx | 0,
      j = fy | 0,
      k = fz | 0;
    const u = fx - i,
      v = fy - j,
      w = fz - k;
    const q = (i * ny + j) * nz + k,
      r = q + nz,
      s = q + nz * ny,
      t = s + nz;
    return (1 - u) * ((1 - v) * ((1 - w) * T[q] + w * T[q + 1]) + v * ((1 - w) * T[r] + w * T[r + 1])) + u * ((1 - v) * ((1 - w) * T[s] + w * T[s + 1]) + v * ((1 - w) * T[t] + w * T[t + 1]));
  }
  cell(x, y, z) {
    const { inv, nx, ny, nz } = this;
    const i = Math.min(nx - 1, Math.max(0, ((x + 0.5) * inv) | 0)),
      j = Math.min(ny - 1, Math.max(0, ((y + 0.1) * inv) | 0)),
      k = Math.min(nz - 1, Math.max(0, ((z + 0.5) * inv) | 0));
    return (i * ny + j) * nz + k;
  }
  // Is there anything there for this part to shade: another part of any kind?
  near(x, y, z, own) {
    const w = this.all[this.cell(x, y, z)];
    return w !== 0 && w !== own + 1;
  }
  at(x, y, z, own) {
    const w = this.wide[this.cell(x, y, z)];
    return w !== 0 && w !== own + 1;
  }
}

// Edges of a mesh, each once, with a value: A and B its ends, V the value.
class Edges {
  constructor() {
    this.A = []; // (the lower-numbered end)
    this.B = [];
    this.V = [];
    this.at = new Int32Array(1 << 14).fill(-1);
  }
  // Where the edge is, or -1. (this.slot: where it would go.)
  find(i, j) {
    if (i > j) [i, j] = [j, i];
    const { A, B, at } = this;
    let h = (Math.imul(i, 0x9e3779b1) ^ Math.imul(j, 0x85ebca6b)) >>> 18;
    while (at[h] >= 0 && (A[at[h]] !== i || B[at[h]] !== j)) h = (h + 1) & 0x3fff;
    this.slot = h;
    return at[h];
  }
  add(i, j, v) {
    if (this.find(i, j) >= 0 || this.V.length > 0x3000) return;
    this.at[this.slot] = this.V.length;
    this.A.push(Math.min(i, j));
    this.B.push(Math.max(i, j));
    this.V.push(v);
  }
}

// The surfaces of a builder's parts as small patches of one size, for its
// contact shadows (SkinBuilder.bakeOutfit): one patch per part in each cube
// `size` across, found again by where it is. reach: how far one casts shade.
// where: only where another part is near (a Near of the same builder), as
// nothing else can cast on anything there.
class Patches {
  constructor(b, size, reach, gain, where = null) {
    this.reach = reach;
    this.gain = gain;
    const P = b.pos,
      N = b.nor,
      idx = b.idx;
    // (A table of the cubes already taken, open addressed: far quicker than a Map.)
    const mask = (1 << 17) - 1;
    const keyA = new Int32Array(mask + 1).fill(-1),
      keyB = new Int32Array(mask + 1);
    const px = [],
      py = [],
      pz = [],
      nx = [],
      ny = [],
      nz = [],
      part = [];
    const inv = 1 / size;
    let last = -1,
      quiet = false;
    for (let t = 0; t < idx.length; t += 3) {
      const i = idx[t],
        pr = b.prim[i];
      if (pr !== last) quiet = b.noShadow.has((last = pr)) || b.under.has(pr);
      if (quiet) continue;
      const a = i * 3,
        c = idx[t + 1] * 3,
        d = idx[t + 2] * 3;
      const ux = P[c] - P[a],
        uy = P[c + 1] - P[a + 1],
        uz = P[c + 2] - P[a + 2],
        vx = P[d] - P[a],
        vy = P[d + 1] - P[a + 1],
        vz = P[d + 2] - P[a + 2];
      const wx = ux - vx,
        wy = uy - vy,
        wz = uz - vz;
      const long = Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, wx * wx + wy * wy + wz * wz));
      let mx = uy * vz - uz * vy,
        my = uz * vx - ux * vz,
        mz = ux * vy - uy * vx;
      const n = Math.min(24, Math.ceil(long * inv));
      if (n < 3 && where && !where.near(P[a], P[a + 1], P[a + 2], pr)) continue;
      const l = Math.sqrt(mx * mx + my * my + mz * mz);
      if (l < 1e-10) continue;
      const f = (mx * N[a] + my * N[a + 1] + mz * N[a + 2] < 0 ? -1 : 1) / l;
      mx *= f;
      my *= f;
      mz *= f;
      // Points spread over the triangle, no further apart than a patch.
      // (Told apart by part and by which way they face, so the two sides of a
      // strap are two patches.)
      const side = Math.abs(mx) > Math.abs(my) && Math.abs(mx) > Math.abs(mz) ? (mx > 0 ? 0 : 1) : Math.abs(my) > Math.abs(mz) ? (my > 0 ? 2 : 3) : mz > 0 ? 4 : 5;
      const kb = pr * 6 + side;
      for (let r = 0; r < n; r++)
        for (let q = 0; q < n - r; q++) {
          const s = (r + 1 / 3) / n,
            e = (q + 1 / 3) / n;
          const x = P[a] + ux * s + vx * e,
            y = P[a + 1] + uy * s + vy * e,
            z = P[a + 2] + uz * s + vz * e;
          if (where && !where.near(x, y, z, pr)) continue;
          const ka = ((((x + 1) * inv) | 0) * 400 + (((y + 0.5) * inv) | 0)) * 400 + (((z + 1) * inv) | 0);
          let h = (Math.imul(ka, 0x9e3779b1) ^ Math.imul(kb, 0x85ebca6b)) >>> 15;
          while (keyA[h] !== -1 && (keyA[h] !== ka || keyB[h] !== kb)) h = (h + 1) & mask;
          if (keyA[h] !== -1 || px.length > mask * 0.8) continue;
          keyA[h] = ka;
          keyB[h] = kb;
          px.push(x);
          py.push(y);
          pz.push(z);
          nx.push(mx);
          ny.push(my);
          nz.push(mz);
          part.push(pr);
        }
    }
    // Sorted into cubes the reach across: x from
    // -0.5, y from -0.1, z from -0.5 (what is further out goes in the last).
    const m = px.length;
    const H = (this.H = 1 / reach);
    const G = (this.G = [Math.ceil(1.0 * H) + 1, Math.ceil(2.1 * H) + 1, Math.ceil(1.0 * H) + 1]);
    const cellOf = (x, y, z) => {
      const i = Math.min(G[0] - 1, Math.max(0, ((x + 0.5) * H) | 0)),
        j = Math.min(G[1] - 1, Math.max(0, ((y + 0.1) * H) | 0)),
        k = Math.min(G[2] - 1, Math.max(0, ((z + 0.5) * H) | 0));
      return (i * G[1] + j) * G[2] + k;
    };
    const start = (this.start = new Uint32Array(G[0] * G[1] * G[2] + 1));
    const cell = new Uint32Array(m);
    for (let i = 0; i < m; i++) start[(cell[i] = cellOf(px[i], py[i], pz[i])) + 1]++;
    for (let i = 1; i < start.length; i++) start[i] += start[i - 1];
    const fill = start.slice();
    const D = (this.D = new Float32Array(m * 6));
    const Q = (this.Q = new Uint32Array(m));
    for (let i = 0; i < m; i++) {
      const at = fill[cell[i]]++;
      D[at * 6] = px[i];
      D[at * 6 + 1] = py[i];
      D[at * 6 + 2] = pz[i];
      D[at * 6 + 3] = nx[i];
      D[at * 6 + 4] = ny[i];
      D[at * 6 + 5] = nz[i];
      Q[at] = part[i];
    }
    this.count = m;
    this.area = size * size;
  }

  // How much of the light at a point (facing n) the other parts near it hide.
  at(px, py, pz, nx, ny, nz, own) {
    const { reach, start, D, Q, H, area } = this;
    const [GX, GY, GZ] = this.G;
    const r2 = reach * reach,
      cube = 1 / H;
    // (A thin strap hardly rises over the cloth beside it, and still shades it:
    // everything stands a little higher than it does.)
    const lift = 0.07 * reach,
      floor = -0.5 * lift;
    // In the grid's own measure.
    const X = px + 0.5,
      Y = py + 0.1,
      Z = pz + 0.5;
    const i1 = Math.min(GX - 1, ((X + reach) * H) | 0),
      j1 = Math.min(GY - 1, ((Y + reach) * H) | 0);
    let o = 0;
    for (let i = Math.max(0, ((X - reach) * H) | 0); i <= i1; i++) {
      const xa = i * cube - X,
        xb = xa + cube;
      const dx = xa > 0 ? xa : xb < 0 ? -xb : 0;
      const mx = nx > 0 ? xb * nx : xa * nx;
      for (let j = Math.max(0, ((Y - reach) * H) | 0); j <= j1; j++) {
        const ya = j * cube - Y,
          yb = ya + cube;
        const dy = ya > 0 ? ya : yb < 0 ? -yb : 0;
        const left = r2 - dx * dx - dy * dy;
        if (left <= 0) continue;
        // The stretch of this column within reach, and not behind the surface.
        let z1 = Math.sqrt(left),
          z0 = -z1;
        const m = mx + (ny > 0 ? yb * ny : ya * ny);
        if (nz > 0.05) z0 = Math.max(z0, (floor - m) / nz);
        else if (nz < -0.05) z1 = Math.min(z1, (floor - m) / nz);
        else if (m + 0.05 * reach < floor) continue;
        if (z0 >= z1) continue;
        const row = (i * GY + j) * GZ;
        const e = start[row + Math.max(0, Math.min(GZ, (((Z + z1) * H) | 0) + 1))];
        for (let q = start[row + Math.max(0, Math.min(GZ, ((Z + z0) * H) | 0))]; q < e; q++) {
          if (Q[q] === own) continue;
          const a = q * 6;
          const ex = D[a] - px,
            ey = D[a + 1] - py,
            ez = D[a + 2] - pz;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 >= r2) continue;
          const up = ex * nx + ey * ny + ez * nz + lift;
          if (up <= lift * 0.5) continue;
          const d = Math.sqrt(d2) + 1e-6;
          const facing = Math.abs(ex * D[a + 3] + ey * D[a + 4] + ez * D[a + 5]) / d;
          const near = 1 - d2 / r2;
          o += (Math.min(1, up / (d + lift)) * (0.4 + 0.6 * facing) * near * near) / (d2 + area);
        }
      }
    }
    return o * this.area * this.gain * 0.55;
  }
}

// ---------------------------------------------------------------------------
export class SkinBuilder {
  constructor(texWorld = 1) {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
    this.si = [];
    this.sw = [];
    this.mat = []; // material cell, gloss
    this.prim = []; // primitive id per vertex (contact shadows)
    this.idx = [];
    this.texWorld = texWorld;
    this.color = new THREE.Color(1, 1, 1);
    this.weights = rigid(B.hips);
    this.colorFn = null; // optional per-vertex tint: (x, y, z, color, nx, ny, nz) => void
    this.lowPoly = false; // distant LOD: plain boxes
    this.lod = 0;
    this.cell = 0;
    this.gloss = 0;
    this.primId = 0;
    this.shadowless = false; // parts that cast no contact shadow (thin cords)
    this.noShadow = new Set();
    this.under = new Set(); // parts with nothing beneath them to shade (sleeves, trouser legs): shaded, but not casting
  }

  get count() {
    return this.pos.length / 3;
  }
  get triangles() {
    return this.idx.length / 3;
  }

  // Color in sRGB hex (or a THREE.Color in linear).
  paint(c) {
    if (c.isColor) this.color.copy(c);
    else this.color.set(c);
    return this;
  }
  // Material cell (see soldierMaterials.js CELL) and gloss (0 = the texture's
  // roughness, 1 = wet / polished).
  material(cell, gloss = 0) {
    this.cell = cell;
    this.gloss = gloss;
    return this;
  }
  bones(fn) {
    this.weights = typeof fn === 'number' ? rigid(fn) : fn;
    return this;
  }
  // Start a new part: contact shadows are only cast between different parts.
  part(castsShadow = true) {
    this.primId++;
    if (!castsShadow) this.noShadow.add(this.primId);
    return this;
  }

  vertex(x, y, z, nx, ny, nz, u, v) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    let c = this.color;
    if (this.colorFn) this.colorFn(x, y, z, (c = _col.copy(c)), nx, ny, nz);
    this.col.push(c.r, c.g, c.b);
    this.weights(x, y, z, WS);
    this.si.push(WS[0], WS[1], WS[2], WS[3]);
    this.sw.push(WS[4], WS[5], WS[6], WS[7]);
    this.mat.push(this.cell, this.gloss);
    this.prim.push(this.primId);
    return this.pos.length / 3 - 1;
  }

  // Append a BufferGeometry, transformed by matrix (model space). UVs are
  // projected from the dominant normal axis.
  geometry(geo, matrix = null, flip = false) {
    const pos = geo.attributes.position,
      nor = geo.attributes.normal;
    if (matrix) _nm.getNormalMatrix(matrix);
    const base = this.count;
    const s = 1 / this.texWorld;
    for (let i = 0; i < pos.count; i++) {
      _v.fromBufferAttribute(pos, i);
      _n.fromBufferAttribute(nor, i);
      if (matrix) {
        _v.applyMatrix4(matrix);
        _n.applyMatrix3(_nm).normalize();
      }
      if (flip) _n.negate();
      const ax = Math.abs(_n.x),
        ay = Math.abs(_n.y),
        az = Math.abs(_n.z);
      let u, v;
      if (ax >= ay && ax >= az) {
        u = _v.z;
        v = _v.y;
      } else if (ay >= az) {
        u = _v.x;
        v = _v.z;
      } else {
        u = _v.x;
        v = _v.y;
      }
      this.vertex(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z, u * s, v * s);
    }
    if (geo.index) {
      const ix = geo.index.array;
      for (let i = 0; i < ix.length; i += 3) {
        if (flip) this.idx.push(base + ix[i], base + ix[i + 2], base + ix[i + 1]);
        else this.idx.push(base + ix[i], base + ix[i + 1], base + ix[i + 2]);
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        if (flip) this.idx.push(base + i, base + i + 2, base + i + 1);
        else this.idx.push(base + i, base + i + 1, base + i + 2);
      }
    }
    return this;
  }

  // Rounded box: center, size [w, h, d], optional euler rotation [rx, ry, rz]
  // or quaternion. seg sets the grid: the default 8 x 3 (48 triangles) is a
  // rounded-rectangle prism, finer grids a superellipsoid (flat faces with
  // rounded edges). Low-poly builders use a plain box.
  box(c, size, { rot = null, r = 0.004, quat = null, seg = null } = {}) {
    const [w, h, d] = size;
    const q = quat || new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot || [0, 0, 0])));
    const C = c.isVector3 ? c.clone() : new THREE.Vector3(...c);
    if (this.lowPoly) {
      const geo = new THREE.BoxGeometry(w, h, d);
      _m.compose(C, q, _w.set(1, 1, 1));
      this.geometry(geo, _m.clone());
      geo.dispose();
      return this;
    }
    const [nu, nv] = seg || [8, 3];
    if (nv === 3) {
      // Four rows: a rounded-rectangle section with upright sides and nearly
      // flat (slightly crowned) top and bottom. A superellipsoid sampled this
      // coarsely would come to a point top and bottom.
      const exz = Math.min(1, Math.max(0.1, (2.4 * r) / Math.min(w, d)));
      const px = (x) => Math.sign(x) * Math.pow(Math.abs(x), exz);
      const k = Math.min(h * 0.2, r * 0.6);
      const ys = [h / 2, h / 2 - k, k - h / 2, -h / 2];
      return this.param(
        nu,
        3,
        (u, v, out, i, j) => {
          const az = u * Math.PI * 2 + Math.PI / nu;
          const s = j === 0 || j === 3 ? 0 : 1;
          out.set((px(Math.cos(az)) * s * w) / 2, ys[j], (px(Math.sin(az)) * s * d) / 2).applyQuaternion(q).add(C);
        },
        { center: C },
      );
    }
    const eps = Math.min(1, Math.max(0.1, (2.4 * r) / Math.min(w, h, d)));
    const pw = (x) => Math.sign(x) * Math.pow(Math.abs(x), eps);
    return this.param(
      nu,
      nv,
      (u, v, out) => {
        const az = u * Math.PI * 2 + Math.PI / nu,
          pol = v * Math.PI;
        const rr = Math.pow(Math.sin(pol), eps);
        out.set((pw(Math.cos(az)) * rr * w) / 2, (pw(Math.cos(pol)) * h) / 2, (pw(Math.sin(az)) * rr * d) / 2).applyQuaternion(q).add(C);
      },
      { center: C },
    );
  }

  // Cylinder from a to b with radii r0 (at a) and r1 (at b).
  cylinder(a, b, r0, r1 = r0, { seg = 10, caps = true } = {}) {
    const A = a.isVector3 ? a.clone() : new THREE.Vector3(...a),
      Bv = b.isVector3 ? b.clone() : new THREE.Vector3(...b);
    const len = A.distanceTo(Bv);
    const geo = new THREE.CylinderGeometry(r1, r0, len, seg, 1, !caps);
    const dir = Bv.clone().sub(A).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    _m.compose(A.clone().add(Bv).multiplyScalar(0.5), q, _w.set(1, 1, 1));
    this.geometry(geo, _m.clone());
    geo.dispose();
    return this;
  }

  // Ellipsoid with radii [rx, ry, rz], optional quaternion.
  ellipsoid(c, radii, { nu = 10, nv = 7, quat = null } = {}) {
    const [rx, ry, rz] = radii;
    const C = c.isVector3 ? c.clone() : new THREE.Vector3(...c);
    const q = quat || new THREE.Quaternion();
    return this.param(
      nu,
      nv,
      (u, v, out) => {
        const az = u * Math.PI * 2,
          pol = v * Math.PI;
        out.set(Math.sin(pol) * Math.sin(az) * rx, Math.cos(pol) * ry, -Math.sin(pol) * Math.cos(az) * rz).applyQuaternion(q).add(C);
      },
      { center: C },
    );
  }

  // Parametric surface on a (nu x nv) grid, u wrapping around. fn(u, v, out).
  param(nu, nv, fn, opts = {}) {
    const us = [],
      vs = [];
    for (let i = 0; i <= nu; i++) us.push(i / nu);
    for (let j = 0; j <= nv; j++) vs.push(j / nv);
    return this.grid(us, vs, fn, { wrapU: true, ...opts });
  }

  // Parametric surface sampled at the given u and v values (non-uniform grids
  // put the vertices where the detail is). With wrapU the last u should equal
  // the first one plus a period (the seam is shared). Normals point away from
  // `center` (or follow the surface orientation if null), flip reverses them.
  // shade(i, j): how much of its color the point in column i, row j keeps.
  grid(us, vs, fn, { center = null, wrapU = false, flip = false, uvScale = 1, normal = null, uv = null, shade = null } = {}) {
    const base = this.count;
    const nu = us.length - 1,
      nv = vs.length - 1;
    const cols = nu + 1;
    const P = new Array((nv + 1) * cols);
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const p = new THREE.Vector3();
        fn(us[i], vs[j], p, i, j);
        P[j * cols + i] = p;
      }
    }
    const at = (i, j) => {
      j = Math.min(nv, Math.max(0, j));
      if (wrapU) i = ((i % nu) + nu) % nu;
      else i = Math.min(nu, Math.max(0, i));
      return P[j * cols + i];
    };
    const s = uvScale / this.texWorld;
    // Arc-length UVs: u along each row (from the middle row), v down column 0.
    const mid = nv >> 1;
    const uacc = [0];
    for (let i = 1; i <= nu; i++) uacc.push(uacc[i - 1] + at(i, mid).distanceTo(at(i - 1, mid)));
    const vacc = [0];
    const vcol = Math.min(nu, nu >> 1);
    for (let j = 1; j <= nv; j++) vacc.push(vacc[j - 1] + at(vcol, j).distanceTo(at(vcol, j - 1)));
    // Normals from the grid's own orientation; one sign for the whole surface,
    // chosen so most normals point away from `center` (or along `normal(p)`).
    // Per-vertex flipping would turn concave places (eye sockets) inside out.
    const NS = new Float32Array((nv + 1) * cols * 4);
    let vote = 0;
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const p = P[j * cols + i];
        const ip = wrapU || i < nu ? i + 1 : i,
          im = wrapU || i > 0 ? i - 1 : i;
        const jp = j < nv ? j + 1 : j,
          jm = j > 0 ? j - 1 : j;
        _t.copy(at(ip, j)).sub(at(im, j));
        _s.copy(at(i, jp)).sub(at(i, jm));
        _n.crossVectors(_s, _t);
        let pole = false;
        if (_n.lengthSq() < 1e-14) {
          // Pole: average the ring next to it.
          const jj = j === 0 ? 1 : nv - 1;
          _f.set(0, 0, 0);
          for (let k = 0; k < nu; k++) _f.add(at(k, jj));
          _f.divideScalar(nu);
          _n.copy(p).sub(_f);
          if (_n.lengthSq() < 1e-14) _n.set(0, 1, 0);
          pole = true;
        }
        _n.normalize();
        let ref = 0;
        if (normal) ref = _n.dot(normal(p, _f));
        else if (center) ref = _n.dot(_f.copy(p).sub(center));
        // Pole normals are radial: fix them alone, and leave the vote to the
        // rest (a coarse box has as many pole vertices as ring ones).
        if (pole) {
          if (ref < 0) _n.negate();
        } else vote += Math.sign(ref);
        const q = (j * cols + i) * 4;
        NS[q] = _n.x;
        NS[q + 1] = _n.y;
        NS[q + 2] = _n.z;
        NS[q + 3] = pole ? 1 : 0;
      }
    }
    const sign = (vote < 0 ? -1 : 1) * (flip ? -1 : 1);
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const p = P[j * cols + i];
        const q = (j * cols + i) * 4;
        const k = NS[q + 3] ? (flip ? -1 : 1) : sign;
        // (uv: a painted layout instead: (i, j, lengths along the row, lengths down the column) => [u, v].)
        const t = uv ? uv(i, j, uacc, vacc) : null;
        const sh = shade ? shade(i, j) : 1;
        if (sh !== 1) {
          _keep.copy(this.color);
          this.color.multiplyScalar(sh);
        }
        this.vertex(p.x, p.y, p.z, NS[q] * k, NS[q + 1] * k, NS[q + 2] * k, t ? t[0] : uacc[i] * s, t ? t[1] : vacc[j] * s);
        if (sh !== 1) this.color.copy(_keep);
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = base + j * cols + i,
          b = a + 1,
          c = a + cols,
          d = c + 1;
        this._quad(a, b, d, c);
      }
    }
    return this;
  }

  // Adds two triangles for quad a-b-c-d, choosing the winding that agrees with
  // the stored vertex normals and the shorter diagonal. Skips degenerate ones.
  _quad(a, b, c, d) {
    const P = this.pos;
    const d2 = (i, j) => (P[i * 3] - P[j * 3]) ** 2 + (P[i * 3 + 1] - P[j * 3 + 1]) ** 2 + (P[i * 3 + 2] - P[j * 3 + 2]) ** 2;
    if (d2(a, c) <= d2(b, d) * 1.02) {
      this._tri(a, b, c);
      this._tri(a, c, d);
    } else {
      this._tri(a, b, d);
      this._tri(b, c, d);
    }
  }
  _tri(i, j, k) {
    const P = this.pos,
      N = this.nor;
    const a = i * 3,
      b = j * 3,
      c = k * 3;
    const ux = P[b] - P[a],
      uy = P[b + 1] - P[a + 1],
      uz = P[b + 2] - P[a + 2],
      vx = P[c] - P[a],
      vy = P[c + 1] - P[a + 1],
      vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    if (x * x + y * y + z * z < 1e-16) return;
    if (x * (N[a] + N[b] + N[c]) + y * (N[a + 1] + N[b + 1] + N[c + 1]) + z * (N[a + 2] + N[b + 2] + N[c + 2]) >= 0) this.idx.push(i, j, k);
    else this.idx.push(i, k, j);
  }

  // Generalized tube through rings { c: [x,y,z], rx, rz, side? }. The cross-
  // section is a superellipse (exp 2 = ellipse) whose rx axis follows `side`.
  // capStart/capEnd: length of rounded end caps (fraction of the radius).
  // disp(k, a, ring) -> radial offset for ring k at angle a (folds).
  tube(rings, { seg = 12, side = [1, 0, 0], capStart = 0, capEnd = 0, exp = 2, twist = 0, disp = null, shade = null } = {}) {
    const R = rings.map((r) => ({ ...r, c: r.c.isVector3 ? r.c.clone() : new THREE.Vector3(...r.c), rx: r.rx, rz: r.rz ?? r.rx }));
    const sideV = new THREE.Vector3(...side);
    const tangent = (k) => {
      const a = R[Math.max(0, k - 1)].c,
        b = R[Math.min(R.length - 1, k + 1)].c;
      return new THREE.Vector3().subVectors(b, a).normalize();
    };
    const addCap = (atStart, frac) => {
      if (!frac) return;
      const k = atStart ? 0 : R.length - 1;
      const T = tangent(k).multiplyScalar(atStart ? -1 : 1);
      const r0 = R[k];
      const len = Math.max(r0.rx, r0.rz) * frac;
      const extra = [];
      for (let i = 1; i <= 2; i++) {
        const a = (i / 2) * (Math.PI / 2);
        const sc = i === 2 ? 0.0001 : Math.cos(a);
        extra.push({ c: r0.c.clone().addScaledVector(T, Math.sin(a) * len), rx: r0.rx * sc, rz: r0.rz * sc, side: r0.side, cap: true });
      }
      if (atStart) R.unshift(...extra.reverse());
      else R.push(...extra);
    };
    addCap(true, capStart);
    addCap(false, capEnd);
    const base = this.count;
    const cols = seg + 1;
    const e = 2 / exp;
    const se = (c) => Math.sign(c) * Math.pow(Math.abs(c), e);
    const P = [];
    const frames = [];
    // Parallel transport of the side vector keeps the rings from twisting.
    let prevS = null;
    for (let k = 0; k < R.length; k++) {
      const T = tangent(k);
      let S;
      if (R[k].side) S = R[k].side.isVector3 ? R[k].side.clone() : new THREE.Vector3(...R[k].side);
      else if (prevS) S = prevS.clone();
      else S = sideV.clone();
      S.addScaledVector(T, -T.dot(S));
      if (S.lengthSq() < 1e-8) S.copy(sideV).addScaledVector(T, -T.dot(sideV));
      if (S.lengthSq() < 1e-8) S.set(0, 1, 0).addScaledVector(T, -T.y);
      S.normalize();
      prevS = S;
      const F = new THREE.Vector3().crossVectors(T, S);
      frames.push({ T, S, F });
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2 + twist;
        let x = se(Math.cos(a)) * R[k].rx,
          z = se(Math.sin(a)) * R[k].rz;
        if (disp && !R[k].cap) {
          const d = disp(k, a, R[k]);
          const l = Math.hypot(x, z) || 1;
          x += (x / l) * d;
          z += (z / l) * d;
        }
        P.push(R[k].c.clone().addScaledVector(S, x).addScaledVector(F, z));
      }
    }
    const at = (i, k) => P[Math.min(R.length - 1, Math.max(0, k)) * cols + (((i % seg) + seg) % seg)];
    let acc = 0;
    const s = 1 / this.texWorld;
    for (let k = 0; k < R.length; k++) {
      if (k > 0) acc += R[k].c.distanceTo(R[k - 1].c);
      const circ = Math.PI * (R[k].rx + R[k].rz);
      for (let i = 0; i <= seg; i++) {
        const p = at(i, k);
        _t.copy(at(i + 1, k)).sub(at(i - 1, k));
        _s.copy(at(i, k + 1)).sub(at(i, k - 1));
        _n.crossVectors(_t, _s);
        _f.copy(p).sub(R[k].c);
        if (_n.lengthSq() < 1e-14 || R[k].rx < 0.0002) {
          _n.copy(frames[k].T).multiplyScalar(k < R.length / 2 ? -1 : 1);
        } else if (_n.dot(_f) < 0) _n.negate();
        _n.normalize();
        // shade(k, a, ring): this vertex's color darkened (the hollow of a fold).
        const sh = shade && !R[k].cap ? shade(k, (i / seg) * Math.PI * 2 + twist, R[k]) : 1;
        if (sh !== 1) {
          _keep.copy(this.color);
          this.color.multiplyScalar(sh);
        }
        this.vertex(p.x, p.y, p.z, _n.x, _n.y, _n.z, (i / seg) * circ * s, acc * s);
        if (sh !== 1) this.color.copy(_keep);
      }
    }
    for (let k = 0; k < R.length - 1; k++) {
      for (let i = 0; i < seg; i++) {
        const a = base + k * cols + i,
          b = a + 1,
          c = a + cols,
          d = c + 1;
        this._quad(a, b, d, c);
      }
    }
    return this;
  }

  // Strap along a path of points, lying on a surface whose outward normal at
  // each point is given by normalFn(point): a flat face with its edges rounded
  // off, darker down the sides, its ends closed. The side it lies on is not
  // built; under: true builds it too, for a strap that hangs free.
  // edge: how light the rounded edge is (1 as the face; web is bound in the
  // weave there and a little darker, worn leather paler).
  // Low-poly builders (and flat: true) make one quad strip.
  strap(points, width, thick, normalFn, { flat = false, coarse = false, under = false, edge = 0.86 } = {}) {
    const P = points.map((p) => (p.isVector3 ? p : new THREE.Vector3(...p)));
    const s = 1 / this.texWorld;
    const plain = flat || this.lowPoly;
    // The section: [across (share of the width), up (share of the thickness),
    // the normal's share across and up, shade].
    const bev = Math.min(0.24, (thick * 0.9) / width);
    const row = plain
      ? [[-0.5, 1, 0, 1, 1], [0.5, 1, 0, 1, 1]]
      : coarse
        ? [[-0.5, 0, -1, 0.3, 0.7], [-0.46, 1, -0.4, 1, 1], [0.46, 1, 0.4, 1, 1], [0.5, 0, 1, 0.3, 0.7]]
        : [[-0.5, 0, -1, 0.15, 0.55], [-0.5, 0.55, -0.8, 0.6, edge], [bev - 0.5, 1, -0.2, 1, 1], [0.5 - bev, 1, 0.2, 1, 1], [0.5, 0.55, 0.8, 0.6, edge], [0.5, 0, 1, 0.15, 0.55]];
    const cols = row.length;
    // Sections along the strap; the ends come down to the surface.
    const at = [];
    for (let k = 0; k < P.length; k++) at.push([k, 1]);
    if (!plain && !coarse) {
      at.unshift([0, 0]);
      at.push([P.length - 1, 0]);
    }
    const base = this.count;
    const T = new THREE.Vector3(),
      N = new THREE.Vector3(),
      S = new THREE.Vector3(),
      p = new THREE.Vector3(),
      n = new THREE.Vector3();
    _keep.copy(this.color);
    let acc = 0,
      last = 0;
    for (const [k, up] of at) {
      T.subVectors(P[Math.min(P.length - 1, k + 1)], P[Math.max(0, k - 1)]).normalize();
      N.copy(normalFn(P[k], k));
      N.addScaledVector(T, -T.dot(N)).normalize();
      S.crossVectors(T, N).normalize();
      if (k !== last) acc += P[k].distanceTo(P[last]);
      last = k;
      for (const [x, y, nx, ny, sh] of row) {
        p.copy(P[k]).addScaledVector(S, x * width).addScaledVector(N, y * thick * up);
        n.set(0, 0, 0).addScaledVector(S, nx).addScaledVector(N, ny);
        if (!up) n.addScaledVector(T, k ? 1 : -1);
        n.normalize();
        this.color.copy(_keep);
        if (sh !== 1 || !up) this.color.multiplyScalar(up ? sh : 0.6);
        this.vertex(p.x, p.y, p.z, n.x, n.y, n.z, x * width * s, acc * s);
      }
    }
    this.color.copy(_keep);
    for (let k = 0; k < at.length - 1; k++) {
      for (let f = 0; f < cols - 1; f++) {
        const a = base + k * cols + f,
          c = a + cols;
        this._quad(a, a + 1, c + 1, c);
      }
    }
    if (under && !this.lowPoly) {
      const b2 = this.count;
      acc = 0;
      for (let k = 0; k < P.length; k++) {
        T.subVectors(P[Math.min(P.length - 1, k + 1)], P[Math.max(0, k - 1)]).normalize();
        N.copy(normalFn(P[k], k));
        N.addScaledVector(T, -T.dot(N)).normalize();
        S.crossVectors(T, N).normalize();
        if (k) acc += P[k].distanceTo(P[k - 1]);
        for (const x of [-0.5, 0.5]) {
          p.copy(P[k]).addScaledVector(S, x * width);
          this.vertex(p.x, p.y, p.z, -N.x, -N.y, -N.z, x * width * s, acc * s);
        }
      }
      for (let k = 0; k < P.length - 1; k++) {
        const a = b2 + k * 2;
        this._quad(a, a + 1, a + 3, a + 2);
      }
    }
    return this;
  }

  // Multiply vertex colors from index `from` by fn(x, y, z, nx, ny, nz, color).
  recolor(fn, from = 0) {
    const P = this.pos,
      N = this.nor,
      C = this.col;
    for (let i = from; i < this.count; i++) {
      _col.setRGB(C[i * 3], C[i * 3 + 1], C[i * 3 + 2]);
      fn(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N[i * 3], N[i * 3 + 1], N[i * 3 + 2], _col, this.mat[i * 2]);
      C[i * 3] = _col.r;
      C[i * 3 + 1] = _col.g;
      C[i * 3 + 2] = _col.b;
    }
    return this;
  }

  // Creases of the skin: darken each vertex by the other parts' surfaces close in
  // front of it (a strap on a jacket, a pouch on a belt, the collar on the neck
  // band). radius: reach (m). Cheap stand-in for baked ambient occlusion.
  bakeContact(radius = 0.035, strength = 0.55) {
    const n = this.count;
    const P = this.pos,
      N = this.nor,
      C = this.col,
      prim = this.prim;
    // Space in cubes `radius` across, with one empty one all round so none has
    // to ask if it is at the edge, and the vertices sorted into them, side by
    // side in memory: position, normal, part, own number.
    const inv = 1 / radius;
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 3; k++) {
        const v = P[i * 3 + k];
        if (v < lo[k]) lo[k] = v;
        if (v > hi[k]) hi[k] = v;
      }
    const [NX, NY, NZ] = lo.map((v, k) => (n ? Math.floor((hi[k] - v) * inv) : 0) + 3);
    const start = new Uint32Array(NX * NY * NZ + 1),
      only = new Int32Array(NX * NY * NZ).fill(-1); // the one part in a cube that casts, -2 several
    const cellOf = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const k = ((((P[i * 3] - lo[0]) * inv + 1) | 0) * NY + (((P[i * 3 + 1] - lo[1]) * inv + 1) | 0)) * NZ + (((P[i * 3 + 2] - lo[2]) * inv + 1) | 0);
      cellOf[i] = k;
      start[k + 1]++;
      if (only[k] !== prim[i] && !this.noShadow.has(prim[i])) only[k] = only[k] === -1 ? prim[i] : -2;
    }
    const filled = [];
    for (let k = 1; k < start.length; k++) {
      if (start[k]) filled.push(k - 1);
      start[k] += start[k - 1];
    }
    const fill = start.slice();
    const D = new Float64Array(n * 6),
      part = new Int32Array(n),
      own = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const q = fill[cellOf[i]]++;
      part[q] = this.noShadow.has(prim[i]) ? -1 : prim[i];
      own[q] = i;
      const a = q * 6,
        b = i * 3;
      D[a] = P[b];
      D[a + 1] = P[b + 1];
      D[a + 2] = P[b + 2];
      D[a + 3] = N[b];
      D[a + 4] = N[b + 1];
      D[a + 5] = N[b + 2];
    }
    const occ = new Float32Array(n);
    const r2 = radius * radius;
    const near = [];
    for (const cube of filled) {
      // The cubes about this one with anything that casts in them. (A vertex is
      // only shaded by other parts, and most of its neighbours are of its own.)
      near.length = 0;
      let one = -1;
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            const c = cube + (dx * NY + dy) * NZ + dz;
            if (only[c] === -1) continue;
            near.push(c);
            one = one === -1 || one === only[c] ? only[c] : -2;
          }
      for (let v = start[cube]; v < start[cube + 1]; v++) {
        const i = own[v],
          pi = prim[i];
        if (one === pi) continue;
        const px = D[v * 6],
          py = D[v * 6 + 1],
          pz = D[v * 6 + 2],
          nx = D[v * 6 + 3],
          ny = D[v * 6 + 4],
          nz = D[v * 6 + 5];
        let o = 0;
        for (let k = 0; k < near.length; k++) {
          const c = near[k];
          if (only[c] === pi) continue;
          const to = start[c + 1];
          for (let q = start[c]; q < to; q++) {
            if (part[q] === pi || part[q] < 0) continue;
            const j = q * 6;
            const ex = D[j] - px,
              ey = D[j + 1] - py,
              ez = D[j + 2] - pz;
            const toward = ex * nx + ey * ny + ez * nz;
            if (toward <= 0) continue;
            const d2 = ex * ex + ey * ey + ez * ez;
            if (d2 > r2 || d2 < 1e-10) continue;
            const d = Math.sqrt(d2);
            const front = toward / d; // occluder in front of the surface
            if (front < 0.05) continue;
            // The occluding surface faces back toward us (its underside).
            const facing = -(ex * D[j + 3] + ey * D[j + 4] + ez * D[j + 5]) / d;
            o += front * (0.35 + 0.65 * Math.max(0, facing)) * (1 - d / radius);
          }
        }
        occ[i] = o;
      }
    }
    for (let i = 0; i < n; i++) {
      const a = 1 - strength * (1 - Math.exp(-occ[i] * 0.9));
      C[i * 3] *= a;
      C[i * 3 + 1] *= a;
      C[i * 3 + 2] *= a;
    }
    return this;
  }

  // Contact shadows of an outfit: every vertex is darkened by the surfaces of the other
  // parts that stand close in front of it and to the side of it: a strap on a
  // jacket, a pouch on a belt, the collar on the shoulders, a pack on the
  // back. A cheap stand-in for baked ambient occlusion, over the finished
  // outfit in its bind pose.
  //   The parts' surfaces are first broken into small patches of the same
  // size (one per part in each cube of space), so a shadow is as deep beside a
  // long smooth strap as beside a finely built buckle: the dark line along an
  // edge. The soft shade round a pouch or under a pack is from how much
  // surface there is about a spot a little way out in front of the vertex
  // (`out` metres; soft: how dark it makes it).
  //   Where the shadow changes faster than the mesh can show, the mesh is
  // split along those edges, up to `splits` new points, so the line beside a
  // strap is a line and not a row of blots.
  bakeOutfit({ strength = 0.8, near = 0.02, out = near * 2.1, soft = 1.8, splits = 0, minEdge = 0.009, cut = null, from = 0 } = {}) {
    const close = new Near(this, near);
    const small = new Patches(this, near * 0.75, near, 1.0, close);
    const occ = new Float64Array(this.count + splits);
    const P = this.pos,
      N = this.nor,
      C = this.col,
      prim = this.prim;
    const shadowAt = (i) => {
      let o = 0;
      const at = i * 3;
      const x = P[at],
        y = P[at + 1],
        z = P[at + 2],
        nx = N[at],
        ny = N[at + 1],
        nz = N[at + 2];
      if (close.at(x, y, z, prim[i])) o = small.at(x, y, z, nx, ny, nz, prim[i]);
      const h = close.haze(x + nx * out, y + ny * out, z + nz * out) - 0.07;
      if (h > 0) o += h * soft;
      return o > 0 ? 1 - Math.exp(-o) : 0;
    };
    for (let i = from; i < this.count; i++) occ[i] = shadowAt(i);
    if (splits) this._splitShadows(occ, shadowAt, splits, minEdge, cut);
    for (let i = from; i < this.count; i++) {
      const a = 1 - strength * occ[i];
      C[i * 3] *= a;
      // (The light left in a crease of cloth has bounced off it: a touch warmer.)
      C[i * 3 + 1] *= a * (0.97 + 0.03 * a);
      C[i * 3 + 2] *= a * (0.92 + 0.08 * a);
    }
    return this;
  }

  // Splits the mesh's edges where the shadow steps from one end to the other,
  // the worst ones. The surface keeps its shape: the new points lie on the
  // old edges, with everything halfway between their ends.
  // (cut: a test of the material's cell, for which surfaces are split at all.)
  _splitShadows(occ, shadowAt, budget, minEdge, cut) {
    const P = this.pos,
      mat = this.mat;
    const idx = this.idx;
    const n = this.count;
    const edges = new Edges(); // (value: how much each needs splitting)
    const min2 = minEdge * minEdge;
    for (let t = 0; t < idx.length; t += 3) {
      const o0 = occ[idx[t]],
        o1 = occ[idx[t + 1]],
        o2 = occ[idx[t + 2]];
      if (Math.max(o0, o1, o2) - Math.min(o0, o1, o2) < 0.12 || (cut && !cut(mat[idx[t] * 2]))) continue;
      for (let e = 0; e < 3; e++) {
        const i = idx[t + e],
          j = idx[t + ((e + 1) % 3)];
        const d = Math.abs(occ[i] - occ[j]);
        if (d < 0.12) continue;
        const a = i * 3,
          b = j * 3;
        const l2 = (P[a] - P[b]) ** 2 + (P[a + 1] - P[b + 1]) ** 2 + (P[a + 2] - P[b + 2]) ** 2;
        if (l2 < min2) continue;
        edges.add(i, j, d * d * l2);
      }
    }
    const { A, B, V } = edges;
    if (!V.length) return;
    let least = 0;
    if (V.length > budget) least = Float64Array.from(V).sort()[V.length - budget];
    // (Only triangles with two ends of a split edge are looked at again.)
    const end = new Uint8Array(n);
    for (let k = 0; k < V.length; k++) {
      if (V[k] < least || budget <= 0) {
        V[k] = -1;
        continue;
      }
      budget--;
      end[A[k]] = end[B[k]] = 1;
      V[k] = this._midpoint(A[k], B[k]);
      occ[V[k]] = shadowAt(V[k]);
    }
    const of = (i, j) => {
      const k = end[i] && end[j] ? edges.find(i, j) : -1;
      return k < 0 || V[k] < 0 ? undefined : V[k];
    };
    const was = idx.length;
    for (let t = 0; t < was; t += 3) {
      let a = idx[t],
        b = idx[t + 1],
        c = idx[t + 2];
      if (end[a] + end[b] + end[c] < 2) continue;
      let ab = of(a, b),
        bc = of(b, c),
        ca = of(c, a);
      const k = (ab !== undefined) + (bc !== undefined) + (ca !== undefined);
      if (!k) continue;
      if (k === 3) {
        idx[t + 1] = ab;
        idx[t + 2] = ca;
        idx.push(ab, b, bc, ca, bc, c, ab, bc, ca);
        continue;
      }
      // (Turned so that the split edge, or the one not split, is a-b.)
      while (k === 1 ? ab === undefined : ab !== undefined) {
        [a, b, c] = [b, c, a];
        [ab, bc, ca] = [bc, ca, ab];
      }
      idx[t] = k === 1 ? a : c;
      idx[t + 1] = k === 1 ? ab : ca;
      idx[t + 2] = k === 1 ? c : bc;
      if (k === 1) idx.push(ab, b, c);
      else idx.push(ca, a, bc, a, b, bc);
    }
  }

  // A new vertex halfway between two: place, normal, cloth, color and bones.
  _midpoint(i, j) {
    const half = (list, k) => {
      for (let q = 0; q < k; q++) list.push((list[i * k + q] + list[j * k + q]) / 2);
    };
    const m = this.count;
    half(this.pos, 3);
    const N = this.nor;
    _n.set(N[i * 3] + N[j * 3], N[i * 3 + 1] + N[j * 3 + 1], N[i * 3 + 2] + N[j * 3 + 2]);
    if (_n.lengthSq() < 1e-8) _n.set(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
    _n.normalize();
    N.push(_n.x, _n.y, _n.z);
    half(this.uv, 2);
    half(this.col, 3);
    const w = [];
    for (const v of [i, j])
      for (let q = 0; q < 4; q++) {
        const s = this.sw[v * 4 + q],
          bone = this.si[v * 4 + q];
        if (!s) continue;
        let k = 0;
        while (k < w.length && w[k] !== bone) k += 2;
        if (k < w.length) w[k + 1] += s;
        else w.push(bone, s);
      }
    setN(WS, w);
    this.si.push(WS[0], WS[1], WS[2], WS[3]);
    this.sw.push(WS[4], WS[5], WS[6], WS[7]);
    this.mat.push(this.mat[i * 2], (this.mat[i * 2 + 1] + this.mat[j * 2 + 1]) / 2);
    this.prim.push(this.prim[i]);
    return m;
  }

  // Ambient occlusion from spheres standing in for the body and the larger
  // kit (bind pose): each sphere of radius r at distance d darkens a vertex
  // facing it by (r/d)^2 times the cosine (its share of the sky it hides).
  // Darkens armpits, inner arms and thighs, the crotch, under the chin and the
  // helmet brim. spheres: [[x, y, z, r], ...]; vertices from..to.
  // (inside: what a point inside a sphere gets. 'skip': nothing (the sphere is
  // its own part's). 'edge': as at the sphere's surface, so a sphere of some
  // other thing cutting into it (a helmet brim's into the face) shades evenly
  // across, with no hard edge where the surface goes in.)
  bakeSphereAO(spheres, strength = 0.6, from = 0, to = this.count, { inside = 'skip' } = {}) {
    const P = this.pos,
      N = this.nor,
      C = this.col;
    const skip = inside === 'skip';
    // (With 'skip', a sphere more than eight times its radius away is too far
    // off to show. Vertices come in runs of neighbours, so the far ones are
    // left out for a whole run at once.)
    const S = new Float64Array(spheres.length * 4);
    let used = 0;
    const run = 40;
    for (let i = from; i < to; i++) {
      if ((i - from) % run === 0) {
        let x0 = Infinity,
          y0 = Infinity,
          z0 = Infinity,
          x1 = -Infinity,
          y1 = -Infinity,
          z1 = -Infinity;
        for (let q = i * 3, e = Math.min(to, i + run) * 3; q < e; q += 3) {
          x0 = Math.min(x0, P[q]);
          x1 = Math.max(x1, P[q]);
          y0 = Math.min(y0, P[q + 1]);
          y1 = Math.max(y1, P[q + 1]);
          z0 = Math.min(z0, P[q + 2]);
          z1 = Math.max(z1, P[q + 2]);
        }
        used = 0;
        for (const s of spheres) {
          const r2 = s[3] * s[3];
          if (skip) {
            const dx = Math.max(x0 - s[0], 0, s[0] - x1),
              dy = Math.max(y0 - s[1], 0, s[1] - y1),
              dz = Math.max(z0 - s[2], 0, s[2] - z1);
            if (dx * dx + dy * dy + dz * dz > r2 * 64) continue;
          }
          S[used] = s[0];
          S[used + 1] = s[1];
          S[used + 2] = s[2];
          S[used + 3] = r2;
          used += 4;
        }
      }
      const px = P[i * 3],
        py = P[i * 3 + 1],
        pz = P[i * 3 + 2];
      const nx = N[i * 3],
        ny = N[i * 3 + 1],
        nz = N[i * 3 + 2];
      let vis = 1;
      for (let k = 0; k < used; k += 4) {
        const ex = S[k] - px,
          ey = S[k + 1] - py,
          ez = S[k + 2] - pz;
        const toward = ex * nx + ey * ny + ez * nz;
        if (toward <= 0) continue;
        const d2 = ex * ex + ey * ey + ez * ez;
        const r2 = S[k + 3];
        // (Not if inside it: its own surface.)
        if (skip && (d2 <= r2 * 1.02 || d2 > r2 * 64)) continue;
        const c = toward / Math.sqrt(d2);
        vis *= 1 - Math.min(0.95, (r2 / Math.max(d2, r2 * 1.02)) * c);
      }
      const a = 1 - strength * (1 - vis);
      C[i * 3] *= a;
      C[i * 3 + 1] *= a;
      C[i * 3 + 2] *= a;
    }
    return this;
  }

  // Spheres around this builder's larger parts (pouches, bags, packs, cans),
  // for bakeSphereAO: one per part between minSize and maxSize across.
  partSpheres(minSize = 0.05, maxSize = 0.4, from = 0) {
    const box = new Map();
    for (let i = from; i < this.count; i++) {
      const p = this.prim[i];
      let b = box.get(p);
      if (!b) box.set(p, (b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]));
      for (let k = 0; k < 3; k++) {
        const v = this.pos[i * 3 + k];
        if (v < b[k]) b[k] = v;
        if (v > b[k + 3]) b[k + 3] = v;
      }
    }
    const out = [];
    for (const b of box.values()) {
      const e = [b[3] - b[0], b[4] - b[1], b[5] - b[2]].sort((x, y) => x - y);
      // The middle extent: a sphere that fits the item's bulk, not its length.
      if (e[2] < minSize || e[2] > maxSize || e[1] < minSize * 0.6) continue;
      out.push([(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2, e[1] * 0.45]);
    }
    return out;
  }

  // Append another builder's vertices.
  append(o) {
    const base = this.count;
    const cat = (a, b) => {
      for (let i = 0; i < b.length; i++) a.push(b[i]);
    };
    cat(this.pos, o.pos);
    cat(this.nor, o.nor);
    cat(this.uv, o.uv);
    cat(this.col, o.col);
    cat(this.si, o.si);
    cat(this.sw, o.sw);
    cat(this.mat, o.mat);
    const pb = this.primId + 1;
    for (let i = 0; i < o.prim.length; i++) this.prim.push(o.prim[i] + pb);
    this.primId = pb + o.primId + 1;
    for (const i of o.idx) this.idx.push(base + i);
    return this;
  }

  // Done adding: the lists as packed numbers, a quarter of the memory of
  // plain arrays, for a builder that is kept to be appended to others. (The
  // same number types toGeometry makes of them, so nothing built from it
  // changes.) Nothing more can be added to it after this.
  pack() {
    for (const k of ['pos', 'nor', 'uv', 'col', 'sw', 'mat']) this[k] = new Float32Array(this[k]);
    this.si = new Uint16Array(this.si);
    this.prim = new Uint32Array(this.prim);
    this.idx = new Uint32Array(this.idx);
    return this;
  }

  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setAttribute('soldierMat', new THREE.Float32BufferAttribute(this.mat, 2));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.2);
    return g;
  }
}
