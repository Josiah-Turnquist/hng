// Geometry toolkit for the procedural soldier: accumulates skinned vertices
// (position, normal, uv, color, skin index/weight, material cell) from shapes
// built in the bind pose, bakes contact shadows between parts into the vertex
// colors, and turns the result into a BufferGeometry.
//
// UVs are in meters of surface (the material scales each texture cell by its
// own size), so every part tiles its fabric or leather at the real scale.
import * as THREE from 'three';
import { B, BIND } from './soldierRig.js';
import { StoredMesh, unpack } from './soldierStore.js';

const _v = new THREE.Vector3(),
  _w = new THREE.Vector3(),
  _n = new THREE.Vector3(),
  _f = new THREE.Vector3(),
  _p = new THREE.Vector3(),
  _m = new THREE.Matrix4(),
  _nm = new THREE.Matrix3(),
  _col = new THREE.Color();
const _c0 = new THREE.Vector3(),
  _c1 = new THREE.Vector3(),
  _c2 = new THREE.Vector3(),
  _c3 = new THREE.Vector3(),
  _c4 = new THREE.Vector3(),
  _cq = new THREE.Quaternion(),
  _up = new THREE.Vector3(0, 1, 0);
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
export function setN(o, list, len = list.length) {
  let n = 0;
  for (let i = 0; i < len; i += 2) {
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

// The same for up to four bones, each with its weight.
const _wl = new Float64Array(8);
export function set4(o, b0, w0, b1, w1, b2, w2, b3 = 0, w3 = 0) {
  _wl[0] = b0;
  _wl[1] = w0;
  _wl[2] = b1;
  _wl[3] = w1;
  _wl[4] = b2;
  _wl[5] = w2;
  _wl[6] = b3;
  _wl[7] = w3;
  setN(o, _wl);
}

// Torso: pelvis -> lumbar -> chest by height; the shoulder tops follow the
// clavicles, the collar the neck, the sides by the armpits partly the upper
// arms; a tunic skirt partly follows the thighs.
export function torsoWeights(x, y, z, o) {
  const ax = Math.abs(x);
  const side = x < 0 ? -1 : 1;
  if (y < 1.0) {
    const sp = smooth01(0.93, 1.0, y) * 0.5;
    // Skirt and seat over the thighs: exactly as the trouser legs under them
    // move (legWeights), or those come through when he lies down or steps out.
    // (Across the middle it goes over from the one thigh to the other, so the
    // hem hangs in one line whatever they do.)
    const th = 1 - smooth01(0.845, 1.005, y);
    if (th > 0.001) {
      const r = smooth01(-0.06, 0.06, x);
      return set4(o, B.hips, (1 - sp) * (1 - th), B.spine, sp * (1 - th), B.thighR, th * r, B.thighL, th * (1 - r));
    }
    return set2(o, B.hips, B.spine, sp);
  }
  if (y < 1.16) return set2(o, B.hips, B.spine, 0.5 + smooth01(1.0, 1.12, y) * 0.5);
  const sh = smooth01(0.07, 0.17, ax) * smooth01(1.32, 1.44, y) * 0.75;
  const nk = smooth01(1.47, 1.53, y) * (1 - smooth01(0.06, 0.1, ax));
  // Below and around the armpit the side of the chest stretches with the arm.
  const ua = smooth01(0.11, 0.17, ax) * smooth01(1.2, 1.34, y) * (1 - smooth01(1.38, 1.46, y)) * 0.3;
  if (y < 1.3) {
    const c = smooth01(1.13, 1.28, y);
    return set4(o, B.spine, (1 - c) * (1 - ua), B.chest, c * (1 - ua), side < 0 ? B.upperArmL : B.upperArmR, ua);
  }
  const rest = Math.max(0.0001, 1 - sh - nk - ua);
  set4(o, B.chest, rest, side < 0 ? B.shoulderL : B.shoulderR, sh, B.neck, nk, side < 0 ? B.upperArmL : B.upperArmR, ua);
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
  let bestD = Infinity,
    bestS = 0;
  for (let i = 0; i < segs.length; i++) {
    const { a, d, len, s0 } = segs[i];
    const t = ((x - a.x) * d.x + (y - a.y) * d.y + (z - a.z) * d.z) / (len * len);
    const tc = i === 0 ? Math.min(1, t) : i === segs.length - 1 ? Math.max(0, t) : Math.min(1, Math.max(0, t));
    const tt = Math.min(1, Math.max(0, tc));
    const ex = a.x + d.x * tt - x,
      ey = a.y + d.y * tt - y,
      ez = a.z + d.z * tt - z;
    const dist = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (dist < bestD - 1e-6) {
      bestD = dist;
      bestS = s0 + tc * len;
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
      return set4(o, ua, u, cl, (1 - u) * (1 - 0.45 * inner), B.chest, (1 - u) * 0.45 * inner);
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
// The most the soft shade round things takes of the light (as a depth: 0.45 is a third).
const SOFT_MOST = 0.45;

// The surfaces of an outfit's parts, for its shadows (SkinBuilder.bakeOutfit).
// Everything here is kept in lists that are used again for the next outfit:
// making and clearing them anew cost more than the shadows did.

// How much surface there is about each spot (Patches.gather adds it), spread out
// softly: space in cubes `size` across (x and z from -0.5, y from -0.1: what
// lies further out goes in the last).
class Haze {
  constructor() {
    this.T = this.S = new Float32Array(0);
  }
  start(size) {
    this.inv = 1 / size;
    this.nx = Math.ceil(1.0 / size) + 3;
    this.ny = Math.ceil(2.1 / size) + 3;
    this.nz = Math.ceil(1.0 / size) + 3;
    const n = this.nx * this.ny * this.nz;
    if (this.T.length === n) this.T.fill(0);
    else {
      this.T = new Float32Array(n);
      this.S = new Float32Array(n);
    }
    // (A triangle's area comes in square metres; here it is in cube faces.)
    this.unit = this.inv * this.inv;
    return this;
  }
  // All added: spread over the neighbours, along each axis in turn.
  spread() {
    const { ny, nz } = this;
    for (const step of [1, nz, nz * ny]) {
      const from = this.T,
        to = this.S;
      for (let k = step; k < from.length - step; k++) to[k] = 0.25 * (from[k - step] + from[k + step]) + 0.5 * from[k];
      this.T = to;
      this.S = from;
    }
    return this;
  }
  // (out: that far in front of the point whose numbers start at i in P and N.)
  at(P, N, i0, out) {
    const { nx, ny, nz, T, inv } = this;
    const x = P[i0] + N[i0] * out,
      y = P[i0 + 1] + N[i0 + 1] * out,
      z = P[i0 + 2] + N[i0 + 2] * out;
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
}
const HAZE = new Haze();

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

// The surfaces of a run of a builder's triangles as small patches of one size:
// one patch per part (and per side it faces) in each cube `size` across, found
// again by where it is. reach: how far one casts shade.
// (A table of the cubes already taken, open addressed, with the number of the
// run that took each: far quicker than a Map, and never cleared.)
const TAKEN = 1 << 15;
const takenA = new Int32Array(TAKEN),
  takenB = new Int32Array(TAKEN),
  takenBy = new Uint32Array(TAKEN);
let runs = 0;
const MOST = 20000; // patches (a soldier's gear and clothes have 13000)
const F = new Float32Array(MOST * 6), // as found: place and facing
  part = new Int16Array(MOST), // and part
  cell = new Uint32Array(MOST);
let last = new Int16Array(0);
class Patches {
  constructor() {
    this.D = new Float32Array(MOST * 6); // the same, sorted by where they are
    this.Q = new Int16Array(MOST);
    this.start = new Uint16Array(0);
  }
  // The triangles t0 .. t1 (counted in points) of the builder b. haze: gets
  // their surface too.
  gather(b, t0, t1, size, reach, haze) {
    this.reach = reach;
    this.area = size * size;
    const { pos: P, nor: N, idx, prim } = b;
    const { T, inv: hv, nx: hx, ny: hy, nz: hz, unit } = haze;
    const run = ++runs;
    const mask = TAKEN - 1;
    const inv = 1 / size;
    let m = 0;
    let own = -1,
      quiet = false,
      casts = true;
    for (let t = t0; t < t1; t += 3) {
      const i = idx[t],
        pr = prim[i];
      if (pr !== own) {
        own = pr;
        quiet = b.noShadow.has(pr);
        casts = !b.under.has(pr);
      }
      if (quiet) continue;
      const a = i * 3,
        c = idx[t + 1] * 3,
        d = idx[t + 2] * 3;
      const x0 = P[a],
        y0 = P[a + 1],
        z0 = P[a + 2];
      const ux = P[c] - x0,
        uy = P[c + 1] - y0,
        uz = P[c + 2] - z0,
        vx = P[d] - x0,
        vy = P[d + 1] - y0,
        vz = P[d + 2] - z0;
      const wx = ux - vx,
        wy = uy - vy,
        wz = uz - vz;
      let mx = uy * vz - uz * vy,
        my = uz * vx - ux * vz,
        mz = ux * vy - uy * vx;
      const l = Math.sqrt(mx * mx + my * my + mz * mz);
      if (l < 1e-10) continue;
      // Points spread over the triangle, no further apart than a patch: in rows
      // along its longest side, as many as it is high.
      const uu = ux * ux + uy * uy + uz * uz,
        vv = vx * vx + vy * vy + vz * vz,
        ww = wx * wx + wy * wy + wz * wz;
      const long = Math.sqrt(Math.max(uu, vv, ww));
      const along = Math.min(24, Math.ceil(long * inv)),
        high = Math.min(24, Math.ceil((l / long) * inv));
      // (e: the longest side, g: from its start to the corner across from it.)
      let ax = x0,
        ay = y0,
        az = z0,
        ex = ux,
        ey = uy,
        ez = uz,
        gx = vx,
        gy = vy,
        gz = vz;
      if (vv >= uu && vv >= ww) {
        ex = vx;
        ey = vy;
        ez = vz;
        gx = ux;
        gy = uy;
        gz = uz;
      } else if (ww > uu) {
        ax = x0 + vx;
        ay = y0 + vy;
        az = z0 + vz;
        ex = wx;
        ey = wy;
        ez = wz;
        gx = -vx;
        gy = -vy;
        gz = -vz;
      }
      const f = (mx * N[a] + my * N[a + 1] + mz * N[a + 2] < 0 ? -1 : 1) / l;
      mx *= f;
      my *= f;
      mz *= f;
      // (Told apart by part and by which way they face, so the two sides of a
      // strap are two patches.)
      const side = Math.abs(mx) > Math.abs(my) && Math.abs(mx) > Math.abs(mz) ? (mx > 0 ? 0 : 1) : Math.abs(my) > Math.abs(mz) ? (my > 0 ? 2 : 3) : mz > 0 ? 4 : 5;
      const kb = pr * 6 + side;
      for (let r = 0; r < high; r++) {
        const e = (r + 1 / 3) / high,
          n = Math.ceil(along * (1 - e)),
          share = ((l / 2) * unit * (2 * high - 2 * r - 1)) / (high * high * n);
        for (let q = 0; q < n; q++) {
          const s = ((q + 0.5) / n) * (1 - e);
          const x = ax + ex * s + gx * e,
            y = ay + ey * s + gy * e,
            z = az + ez * s + gz * e;
          const hi = Math.min(hx - 1, Math.max(0, ((x + 0.5) * hv) | 0)),
            hj = Math.min(hy - 1, Math.max(0, ((y + 0.1) * hv) | 0)),
            hk = Math.min(hz - 1, Math.max(0, ((z + 0.5) * hv) | 0));
          T[(hi * hy + hj) * hz + hk] += share;
          if (!casts || m === MOST) continue;
          const ka = ((((x + 1) * inv) | 0) * 400 + (((y + 0.5) * inv) | 0)) * 400 + (((z + 1) * inv) | 0);
          let h = (Math.imul(ka, 0x9e3779b1) ^ Math.imul(kb, 0x85ebca6b)) >>> 17;
          while (takenBy[h] === run && (takenA[h] !== ka || takenB[h] !== kb)) h = (h + 1) & mask;
          if (takenBy[h] === run) continue;
          takenBy[h] = run;
          takenA[h] = ka;
          takenB[h] = kb;
          const o = m * 6;
          F[o] = x;
          F[o + 1] = y;
          F[o + 2] = z;
          F[o + 3] = mx;
          F[o + 4] = my;
          F[o + 5] = mz;
          part[m++] = pr;
        }
      }
    }
    this.count = m;
    return this._sort();
  }
  // Sorted into boxes the reach across and half as deep, from the corner
  // (X0, Y0, Z0) of the space they take up, those along z next to each other.
  _sort() {
    const { D, Q, count: m, reach } = this;
    const H = (this.H = 1 / reach),
      HZ = 2 * H;
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity;
    for (let o = 0; o < m * 6; o += 6) {
      const x = F[o],
        y = F[o + 1],
        z = F[o + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    if (!m) x0 = y0 = z0 = x1 = y1 = z1 = 0;
    this.X0 = x0;
    this.Y0 = y0;
    this.Z0 = z0;
    const GX = (this.GX = (((x1 - x0) * H) | 0) + 1),
      GY = (this.GY = (((y1 - y0) * H) | 0) + 1),
      WZ = (this.WZ = (((z1 - z0) * H) | 0) + 1),
      GZ = (this.GZ = WZ * 2);
    const n = GX * GY * GZ,
      nw = GX * GY * WZ;
    if (this.start.length < n + 2) {
      this.start = new Uint16Array(n * 1.3 + 2);
      // The part about each cube: 0 none, -1 several.
      this.wide = new Int16Array(n * 0.65 + 2);
    }
    if (last.length < nw) last = new Int16Array(nw * 1.3);
    const { start, wide } = this;
    start.fill(0, 0, n + 2);
    wide.fill(0, 0, nw);
    last.fill(0, 0, nw);
    for (let i = 0; i < m; i++) {
      const o = i * 6;
      const x = ((F[o] - x0) * H) | 0,
        y = ((F[o + 1] - y0) * H) | 0,
        z = ((F[o + 2] - z0) * HZ) | 0;
      const c = (cell[i] = (x * GY + y) * GZ + z);
      start[c + 2]++;
      // (Told once for a run of a part's patches in one cube.)
      const p = part[i] + 1;
      const Z = z >> 1;
      const w = (x * GY + y) * WZ + Z;
      if (last[w] === p) continue;
      last[w] = p;
      const xb = Math.min(GX - 1, x + 1),
        yb = Math.min(GY - 1, y + 1),
        zb = Math.min(WZ - 1, Z + 1);
      for (let a = Math.max(0, x - 1); a <= xb; a++)
        for (let b = Math.max(0, y - 1); b <= yb; b++)
          for (let q = Math.max(0, Z - 1), k = (a * GY + b) * WZ + q; q <= zb; q++, k++) if (wide[k] !== p) wide[k] = wide[k] === 0 ? p : -1;
    }
    // (start[c + 1] runs on as the patches of cube c are put in their places,
    // and ends where the next one begins.)
    for (let i = 2; i < n + 2; i++) start[i] += start[i - 1];
    for (let i = 0; i < m; i++) {
      const o = i * 6,
        at = start[cell[i] + 1]++,
        e = at * 6;
      for (let k = 0; k < 6; k++) D[e + k] = F[o + k];
      Q[at] = part[i];
    }
    return this;
  }

  // How much of the light at a point (its numbers from i0 on in the places P and
  // the normals N) the other parts near it hide (own: the number of its own part).
  // (Numbers handed over one by one are each put in a box of their own; asked
  // for this often, that costs more than the sums.)
  at(P, N, i0, own) {
    const px = P[i0],
      py = P[i0 + 1],
      pz = P[i0 + 2],
      nx = N[i0],
      ny = N[i0 + 1],
      nz = N[i0 + 2];
    const { reach, start, D, Q, H, GX, GY, GZ, WZ, area } = this;
    // In the grid's own measure.
    const X = px - this.X0,
      Y = py - this.Y0,
      Z = pz - this.Z0,
      HZ = 2 * H;
    const w = this.wide[(Math.min(GX - 1, Math.max(0, (X * H) | 0)) * GY + Math.min(GY - 1, Math.max(0, (Y * H) | 0))) * WZ + Math.min(WZ - 1, Math.max(0, (Z * H) | 0))];
    if (w === 0 || w === own + 1) return 0;
    const r2 = reach * reach,
      cube = 1 / H;
    // (A thin strap hardly rises over the cloth beside it, and still shades it:
    // everything stands a little higher than it does.)
    const lift = 0.07 * reach,
      floor = -0.5 * lift,
      per = 1 / nz;
    const i1 = Math.min(GX - 1, ((X + reach) * H) | 0),
      j1 = Math.min(GY - 1, ((Y + reach) * H) | 0);
    let o = 0;
    for (let i = Math.max(0, ((X - reach) * H) | 0); i <= i1; i++) {
      const xa = i * cube - X,
        xb = xa + cube;
      const dx = xa > 0 ? xa : xb < 0 ? -xb : 0;
      const mx = nx > 0 ? xb * nx : xa * nx;
      for (let j = Math.max(0, ((Y - reach) * H) | 0); j <= j1; j++) {
        const c = (i * GY + j) * GZ;
        if (start[c] === start[c + GZ]) continue;
        const ya = j * cube - Y,
          yb = ya + cube;
        const dy = ya > 0 ? ya : yb < 0 ? -yb : 0;
        const left = r2 - dx * dx - dy * dy;
        if (left <= 0) continue;
        // The stretch of this column within reach, and not behind the surface.
        let z1 = Math.sqrt(left),
          z0 = -z1;
        const m = mx + (ny > 0 ? yb * ny : ya * ny);
        if (nz > 0.05) z0 = Math.max(z0, (floor - m) * per);
        else if (nz < -0.05) z1 = Math.min(z1, (floor - m) * per);
        else if (m + 0.05 * reach < floor) continue;
        if (z0 >= z1) continue;
        const e = start[c + Math.min(GZ - 1, Math.max(0, ((Z + z1) * HZ) | 0)) + 1];
        for (let q = start[c + Math.min(GZ - 1, Math.max(0, ((Z + z0) * HZ) | 0))]; q < e; q++) {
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
    return o * area * 0.55;
  }
}
// (The shirt, trousers and boots; and what is put on over them.)
let ON_BASE = null,
  ON_TOP = null;

// ---------------------------------------------------------------------------
// The shapes of a builder that packs its lists are worked out in one set of
// long lists, used again for the next builder, and cut to length when it is
// done: they never have to grow, and nothing is left over to be cleared away.
const LISTS = { pos: [3, Float32Array], nor: [3, Float32Array], uv: [2, Float32Array], col: [3, Float32Array], si: [4, Uint8Array], sw: [4, Float32Array], mat: [2, Float32Array], prim: [1, Uint16Array] };
const makeLists = (room, idxRoom) => {
  const L = { idx: new Uint32Array(idxRoom) };
  for (const [k, [n, T]] of Object.entries(LISTS)) L[k] = new T(room * n);
  return L;
};
let shelf = null; // the long lists, when no builder is using them

// How far above and below an elbow or knee the cloth bends with it.
const JOINT = 0.055,
  JOINT_GAP = 0.0125;

// Lists of numbers used again from one man to the next: `n` long, their
// numbers whatever was left in them.
const drawer = {};
function scratch(name, Type, n) {
  if (!(drawer[name]?.length >= n)) drawer[name] = new Type(Math.ceil(n * 1.2));
  return drawer[name].subarray(0, n);
}

// Of the spheres in A (x, y, z, radius squared; n numbers), those that any of
// the points i..e can see, into B. far: leave out those more than eight times
// their radius away. Returns how many numbers of B are used.
function facing(P, N, i, e, A, n, B, far) {
  let x0 = Infinity,
    y0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity,
    z1 = -Infinity;
  let a0 = 1,
    b0 = 1,
    c0 = 1,
    a1 = -1,
    b1 = -1,
    c1 = -1;
  for (let q = i * 3; q < e * 3; q += 3) {
    const x = P[q],
      y = P[q + 1],
      z = P[q + 2],
      a = N[q],
      b = N[q + 1],
      c = N[q + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
    if (a < a0) a0 = a;
    if (a > a1) a1 = a;
    if (b < b0) b0 = b;
    if (b > b1) b1 = b;
    if (c < c0) c0 = c;
    if (c > c1) c1 = c;
  }
  let used = 0;
  for (let k = 0; k < n; k += 4) {
    const r2 = A[k + 3];
    const ax = A[k] - x1,
      bx = A[k] - x0,
      ay = A[k + 1] - y1,
      by = A[k + 1] - y0,
      az = A[k + 2] - z1,
      bz = A[k + 2] - z0;
    if (far) {
      const dx = ax > 0 ? ax : bx < 0 ? bx : 0,
        dy = ay > 0 ? ay : by < 0 ? by : 0,
        dz = az > 0 ? az : bz < 0 ? bz : 0;
      if (dx * dx + dy * dy + dz * dz > r2 * 64) continue;
    }
    // (The most any of them can face it.)
    if (Math.max(ax * a0, ax * a1, bx * a0, bx * a1) + Math.max(ay * b0, ay * b1, by * b0, by * b1) + Math.max(az * c0, az * c1, bz * c0, bz * c1) <= 0) continue;
    B[used] = A[k];
    B[used + 1] = A[k + 1];
    B[used + 2] = A[k + 2];
    B[used + 3] = r2;
    used += 4;
  }
  return used;
}

// Scratch for one surface (grid, tube): places, normals, lengths along and
// across, how much of its color each point keeps, and which are built.
let gP = new Float64Array(3 * 4096),
  gN = new Float64Array(3 * 4096),
  gU = new Float64Array(4096),
  gV = new Float64Array(4096),
  gL = new Float32Array(4096),
  gKeep = new Uint8Array(4096),
  gId = new Int32Array(4096);
function roomFor(n) {
  if (gU.length >= n) return;
  n = Math.max(n, gU.length * 2);
  gP = new Float64Array(3 * n);
  gN = new Float64Array(3 * n);
  gU = new Float64Array(n);
  gV = new Float64Array(n);
  gL = new Float32Array(n);
  gKeep = new Uint8Array(n);
  gId = new Int32Array(n);
}

// ---------------------------------------------------------------------------
// fast: its lists are packed numbers from the start (an outfit's), and can only
// be added to through it: vertex(), tri(). Without, they are plain arrays.
export class SkinBuilder {
  constructor(texWorld = 1, fast = false) {
    this.fast = fast;
    if (fast) {
      const L = shelf || makeLists(24000, 120000);
      shelf = null;
      for (const k in L) this[k] = L[k];
      this.n = this.ni = 0; // points, and numbers in idx
    } else {
      this.pos = [];
      this.nor = [];
      this.uv = [];
      this.col = [];
      this.si = [];
      this.sw = [];
      this.mat = []; // material cell, gloss
      this.prim = []; // primitive id per vertex (contact shadows)
      this.idx = [];
    }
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
    return this.fast ? this.n : this.pos.length / 3;
  }
  get triangles() {
    return (this.fast ? this.ni : this.idx.length) / 3;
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

  // light: how much of its color the point keeps.
  vertex(x, y, z, nx, ny, nz, u, v, light = 1) {
    let c = this.color;
    if (this.colorFn) this.colorFn(x, y, z, (c = _col.copy(c)), nx, ny, nz);
    this.weights(x, y, z, WS);
    if (!this.fast) {
      this.pos.push(x, y, z);
      this.nor.push(nx, ny, nz);
      this.uv.push(u, v);
      this.col.push(c.r * light, c.g * light, c.b * light);
      this.si.push(WS[0], WS[1], WS[2], WS[3]);
      this.sw.push(WS[4], WS[5], WS[6], WS[7]);
      this.mat.push(this.cell, this.gloss);
      this.prim.push(this.primId);
      return this.pos.length / 3 - 1;
    }
    const n = this.n++;
    if (n >= this.prim.length) this._longer();
    const { pos, nor, col, si, sw } = this;
    const a = n * 3,
      b = n * 4;
    pos[a] = x;
    pos[a + 1] = y;
    pos[a + 2] = z;
    nor[a] = nx;
    nor[a + 1] = ny;
    nor[a + 2] = nz;
    col[a] = c.r * light;
    col[a + 1] = c.g * light;
    col[a + 2] = c.b * light;
    this.uv[n * 2] = u;
    this.uv[n * 2 + 1] = v;
    this.mat[n * 2] = this.cell;
    this.mat[n * 2 + 1] = this.gloss;
    for (let k = 0; k < 4; k++) {
      si[b + k] = WS[k];
      sw[b + k] = WS[4 + k];
    }
    this.prim[n] = this.primId;
    return n;
  }
  // The point k of the scratch lists of a surface (grid, tube), as vertex().
  _point(k) {
    const q = k * 3;
    if (!this.fast || this.colorFn) return this.vertex(gP[q], gP[q + 1], gP[q + 2], gN[q], gN[q + 1], gN[q + 2], gU[k], gV[k], gL[k]);
    const n = this.n++;
    if (n >= this.prim.length) this._longer();
    this.weights(gP[q], gP[q + 1], gP[q + 2], WS);
    const { pos, nor, col, si, sw, color } = this;
    const a = n * 3,
      b = n * 4,
      light = gL[k];
    pos[a] = gP[q];
    pos[a + 1] = gP[q + 1];
    pos[a + 2] = gP[q + 2];
    nor[a] = gN[q];
    nor[a + 1] = gN[q + 1];
    nor[a + 2] = gN[q + 2];
    col[a] = color.r * light;
    col[a + 1] = color.g * light;
    col[a + 2] = color.b * light;
    this.uv[n * 2] = gU[k];
    this.uv[n * 2 + 1] = gV[k];
    this.mat[n * 2] = this.cell;
    this.mat[n * 2 + 1] = this.gloss;
    for (let j = 0; j < 4; j++) {
      si[b + j] = WS[j];
      sw[b + j] = WS[4 + j];
    }
    this.prim[n] = this.primId;
    return n;
  }
  // The first points of another outfit, taken over as they were before any
  // shadows (soldierKit.js clothes): the first of this one.
  // (All but their colors.)
  take({ n, ni, idx, split, pos, nor, uv, si, sw, mat, prim }) {
    while (this.prim.length < n || this.idx.length < ni) this._longer();
    const from = { pos, uv, si, prim, idx };
    for (const k in from) this[k].set(from[k]);
    unpack({ nor, sw, mat }, n, this);
    // (Their triangles as they were before any were split for the shadows.)
    for (let q = 0; q < split.length; q += 4) for (let k = 0; k < 3; k++) this.idx[split[q] + k] = split[q + 1 + k];
    this.n = n;
    this.ni = ni;
  }
  // One triangle, as given.
  tri(i, j, k) {
    if (!this.fast) return void this.idx.push(i, j, k);
    if (this.ni + 3 > this.idx.length) this._longer();
    this.idx[this.ni++] = i;
    this.idx[this.ni++] = j;
    this.idx[this.ni++] = k;
  }
  // (More than any soldier needs: the lists doubled.)
  _longer() {
    const L = makeLists(this.prim.length * 2, this.idx.length * 2);
    for (const k in L) {
      L[k].set(this[k]);
      this[k] = L[k];
    }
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
        if (flip) this.tri(base + ix[i], base + ix[i + 2], base + ix[i + 1]);
        else this.tri(base + ix[i], base + ix[i + 1], base + ix[i + 2]);
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        if (flip) this.tri(base + i, base + i + 2, base + i + 1);
        else this.tri(base + i, base + i + 1, base + i + 2);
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

  // Cylinder from a to b with radii r0 (at a) and r1 (at b). caps: true, false,
  // or only the one 'a' or 'b' (the other end being out of sight).
  // (UVs as geometry() lays them: from the side each point mostly faces.)
  cylinder(a, b, r0, r1 = r0, { seg = 10, caps = true } = {}) {
    const A = a.isVector3 ? _c0.copy(a) : _c0.set(...a),
      Bv = b.isVector3 ? _c1.copy(b) : _c1.set(...b);
    const T = _c2.copy(Bv).sub(A);
    const len = T.length();
    T.divideScalar(len || 1);
    const q = _cq.setFromUnitVectors(_up, T);
    const X = _c3.set(1, 0, 0).applyQuaternion(q),
      Z = _c4.set(0, 0, 1).applyQuaternion(q);
    const s = 1 / this.texWorld;
    const put = (p, n) => {
      const ax = Math.abs(n.x),
        ay = Math.abs(n.y),
        az = Math.abs(n.z);
      const side = ax >= ay && ax >= az;
      return this.vertex(p.x, p.y, p.z, n.x, n.y, n.z, (side ? p.z : p.x) * s, (!side && ay >= az ? p.z : p.y) * s);
    };
    const base = this.count;
    const slope = (r0 - r1) / (len || 1);
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        const x = Math.sin(t),
          z = Math.cos(t);
        const r = j ? r1 : r0;
        _n.set(0, 0, 0).addScaledVector(X, x).addScaledVector(Z, z).addScaledVector(T, slope).normalize();
        put(_v.copy(j ? Bv : A).addScaledVector(X, x * r).addScaledVector(Z, z * r), _n);
      }
    for (let i = 0; i < seg; i++) {
      const k = (i + 1) % seg;
      this.tri(base + i, base + k, base + seg + i);
      this.tri(base + k, base + seg + k, base + seg + i);
    }
    // (An end is a fan from its first point: it needs none in the middle.)
    for (let j = 0; j < 2; j++) {
      const r = j ? r1 : r0;
      if (!caps || (caps !== true && caps !== (j ? 'b' : 'a')) || r <= 0) continue;
      const first = this.count;
      _n.copy(T).multiplyScalar(j ? 1 : -1);
      for (let i = 0; i < seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        put(_v.copy(j ? Bv : A).addScaledVector(X, Math.sin(t) * r).addScaledVector(Z, Math.cos(t) * r), _n);
      }
      for (let i = 1; i < seg - 1; i++) {
        if (j) this.tri(first, first + i, first + i + 1);
        else this.tri(first, first + i + 1, first + i);
      }
    }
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
  // thin: leave out the points the surface can do without (_surface).
  grid(us, vs, fn, { center = null, wrapU = false, flip = false, uvScale = 1, normal = null, uv = null, shade = null, thin = null } = {}) {
    const nu = us.length - 1,
      nv = vs.length - 1;
    const cols = nu + 1;
    roomFor((nv + 1) * cols);
    const P = gP,
      N = gN,
      U = gU,
      Vv = gV,
      L = gL;
    for (let j = 0, q = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++, q += 3) {
        fn(us[i], vs[j], _p.set(0, 0, 0), i, j);
        P[q] = _p.x;
        P[q + 1] = _p.y;
        P[q + 2] = _p.z;
      }
    }
    const far = (a, b) => {
      const x = P[a] - P[b],
        y = P[a + 1] - P[b + 1],
        z = P[a + 2] - P[b + 2];
      return Math.sqrt(x * x + y * y + z * z);
    };
    // (Once round, the last column's neighbour is the second; the first's, the last but one.)
    const at = (i, j) => (j * cols + (wrapU ? (i < 0 ? i + nu : i >= nu ? i - nu : i) : i)) * 3;
    const s = uvScale / this.texWorld;
    // Arc-length UVs: u along each row (from the middle row), v down the middle column.
    const mid = nv >> 1;
    const uacc = [0];
    for (let i = 1; i <= nu; i++) uacc.push(uacc[i - 1] + far(at(i, mid), at(i - 1, mid)));
    const vacc = [0];
    const vcol = Math.min(nu, nu >> 1);
    for (let j = 1; j <= nv; j++) vacc.push(vacc[j - 1] + far(at(vcol, j), at(vcol, j - 1)));
    // Normals from the grid's own orientation; one sign for the whole surface,
    // chosen so most normals point away from `center` (or along `normal(p)`).
    // Per-vertex flipping would turn concave places (eye sockets) inside out.
    const PK = gKeep; // (borrowed: which points are poles)
    let vote = 0;
    for (let j = 0, n = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++, n++) {
        const q = n * 3;
        const ip = at(wrapU || i < nu ? i + 1 : i, j),
          im = at(wrapU || i > 0 ? i - 1 : i, j),
          jp = at(i, j < nv ? j + 1 : j),
          jm = at(i, j > 0 ? j - 1 : j);
        const tx = P[ip] - P[im],
          ty = P[ip + 1] - P[im + 1],
          tz = P[ip + 2] - P[im + 2],
          sx = P[jp] - P[jm],
          sy = P[jp + 1] - P[jm + 1],
          sz = P[jp + 2] - P[jm + 2];
        let x = sy * tz - sz * ty,
          y = sz * tx - sx * tz,
          z = sx * ty - sy * tx;
        let l = x * x + y * y + z * z;
        const pole = l < 1e-14;
        if (pole) {
          // Pole: average the ring next to it.
          const jj = j === 0 ? 1 : nv - 1;
          x = y = z = 0;
          for (let k = 0; k < nu; k++) {
            const a = at(k, jj);
            x += P[a];
            y += P[a + 1];
            z += P[a + 2];
          }
          x = P[q] - x / nu;
          y = P[q + 1] - y / nu;
          z = P[q + 2] - z / nu;
          l = x * x + y * y + z * z;
          if (l < 1e-14) {
            x = z = 0;
            y = l = 1;
          }
        }
        l = Math.sqrt(l);
        x /= l;
        y /= l;
        z /= l;
        let ref = 0;
        if (normal) {
          const r = normal(_p.set(P[q], P[q + 1], P[q + 2]), _f);
          ref = x * r.x + y * r.y + z * r.z;
        } else if (center) ref = x * (P[q] - center.x) + y * (P[q + 1] - center.y) + z * (P[q + 2] - center.z);
        // Pole normals are radial: fix them alone, and leave the vote to the
        // rest (a coarse box has as many pole vertices as ring ones).
        let k = 1;
        if (pole) {
          if (ref < 0) k = -1;
        } else if (ref) vote += ref < 0 ? -1 : 1;
        N[q] = x * k;
        N[q + 1] = y * k;
        N[q + 2] = z * k;
        PK[n] = pole ? 1 : 0;
      }
    }
    const sign = vote < 0 ? -1 : 1;
    for (let j = 0, n = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++, n++) {
        const q = n * 3;
        const k = (PK[n] ? 1 : sign) * (flip ? -1 : 1);
        N[q] *= k;
        N[q + 1] *= k;
        N[q + 2] *= k;
        // (uv: a painted layout instead: (i, j, lengths along the row, lengths down the column) => [u, v].)
        const t = uv ? uv(i, j, uacc, vacc) : null;
        U[n] = t ? t[0] : uacc[i] * s;
        Vv[n] = t ? t[1] : vacc[j] * s;
        L[n] = shade ? shade(i, j) : 1;
      }
    }
    return this._surface(cols, nv + 1, thin, wrapU);
  }

  // The points worked out in the scratch lists (a grid's or a tube's), added
  // as a surface of `rows` rows of `cols` points.
  //   thin (metres): going down each column, the points are left out that lie
  // that close to the straight line between those kept, where the surface also
  // bends no more than a little and the color runs even: a long flat stretch
  // of cloth needs few, a fold keeps all of its own. Neighbouring columns are
  // then sewn together point by point, so there are no gaps.
  //   gap: the furthest apart those kept may be (cloth must bend with the body).
  //   joint: the height of an elbow or knee: about it the points kept are no
  // further apart than JOINT_GAP, as what is straight here is round when bent.
  _surface(cols, rows, thin, wrap) {
    const base = this.count;
    const P = gP,
      N = gN,
      L = gL;
    if (!thin || rows < 4) {
      const n = rows * cols;
      for (let k = 0; k < n; k++) this._point(k);
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols - 1; i++) {
          const a = base + j * cols + i;
          this._quad(a, a + 1, a + cols + 1, a + cols);
        }
      }
      return this;
    }
    const { off = 0.0004, bend = 0.09, gap = 0.028, light = 0.05, joint = -1 } = thin === true ? {} : thin;
    const keep = gKeep,
      id = gId;
    const off2 = off * off,
      bend2 = bend * bend,
      gap2 = gap * gap;
    for (let i = 0; i < cols; i++) {
      if (wrap && i === cols - 1) {
        // (The seam: the same points on both sides of it.)
        for (let j = 0; j < rows; j++) keep[j * cols + i] = keep[j * cols];
        break;
      }
      keep[i] = 1;
      let from = 0;
      for (let to = 1; to < rows; to++) {
        keep[to * cols + i] = 1;
        if (to < from + 2) continue;
        // Can the points between `from` and `to` go?
        const a = from * cols + i,
          b = to * cols + i;
        const a3 = a * 3,
          b3 = b * 3;
        const dx = P[b3] - P[a3],
          dy = P[b3 + 1] - P[a3 + 1],
          dz = P[b3 + 2] - P[a3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        const near = d2 > JOINT_GAP * JOINT_GAP && P[a3 + 1] > joint - JOINT && P[b3 + 1] < joint + JOINT;
        let ok = d2 <= gap2 && d2 > 1e-10 && !near;
        for (let m = a + cols; ok && m < b; m += cols) {
          const q = m * 3;
          const ex = P[q] - P[a3],
            ey = P[q + 1] - P[a3 + 1],
            ez = P[q + 2] - P[a3 + 2];
          const t = (ex * dx + ey * dy + ez * dz) / d2;
          const rx = ex - dx * t,
            ry = ey - dy * t,
            rz = ez - dz * t;
          const nx = N[q] - N[a3] - (N[b3] - N[a3]) * t,
            ny = N[q + 1] - N[a3 + 1] - (N[b3 + 1] - N[a3 + 1]) * t,
            nz = N[q + 2] - N[a3 + 2] - (N[b3 + 2] - N[a3 + 2]) * t;
          ok = t > 0 && t < 1 && rx * rx + ry * ry + rz * rz <= off2 && nx * nx + ny * ny + nz * nz <= bend2 && Math.abs(L[m] - L[a] - (L[b] - L[a]) * t) <= light;
        }
        if (ok) for (let j = from + 1; j < to; j++) keep[j * cols + i] = 0;
        else {
          from = to - 1;
        }
      }
    }
    for (let k = 0; k < rows * cols; k++) if (keep[k]) id[k] = this._point(k);
    const last = (rows - 1) * cols;
    for (let i = 0; i < cols - 1; i++) {
      let a = i,
        b = i + 1;
      while (a < last || b < last) {
        let a2 = a,
          b2 = b;
        if (a < last) do a2 += cols; while (!keep[a2]);
        if (b < last) do b2 += cols; while (!keep[b2]);
        // (Down whichever side has its next point sooner, or both together.)
        const ra = a2 - i,
          rb = b2 - i - 1;
        if (ra === rb && a2 !== a && b2 !== b) {
          this._quad(id[a], id[b], id[b2], id[a2]);
          a = a2;
          b = b2;
        } else if (b2 === b || (a2 !== a && ra < rb)) {
          this._tri(id[a], id[b], id[a2]);
          a = a2;
        } else {
          this._tri(id[a], id[b], id[b2]);
          b = b2;
        }
      }
    }
    return this;
  }

  // Adds two triangles for quad a-b-c-d, choosing the winding that agrees with
  // the stored vertex normals and the shorter diagonal. Skips degenerate ones.
  _quad(a, b, c, d) {
    const P = this.pos;
    const i = a * 3,
      j = b * 3,
      k = c * 3,
      l = d * 3;
    const x = P[i] - P[k],
      y = P[i + 1] - P[k + 1],
      z = P[i + 2] - P[k + 2],
      u = P[j] - P[l],
      v = P[j + 1] - P[l + 1],
      w = P[j + 2] - P[l + 2];
    if (x * x + y * y + z * z <= (u * u + v * v + w * w) * 1.02) {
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
    if (x * (N[a] + N[b] + N[c]) + y * (N[a + 1] + N[b + 1] + N[c + 1]) + z * (N[a + 2] + N[b + 2] + N[c + 2]) >= 0) this.tri(i, j, k);
    else this.tri(i, k, j);
  }

  // Generalized tube through rings { c: [x,y,z], rx, rz, side? }. The cross-
  // section is a superellipse (exp 2 = ellipse) whose rx axis follows `side`.
  // capStart/capEnd: length of rounded end caps (fraction of the radius).
  // disp(k, a, ring) -> radial offset for ring k at angle a (folds); shade(k,
  // a, ring): how much of its color the point keeps (the hollow of a fold).
  // thin: as grid's.
  tube(rings, { seg = 12, side = [1, 0, 0], capStart = 0, capEnd = 0, exp = 2, twist = 0, disp = null, shade = null, thin = null } = {}) {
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
    const cols = seg + 1;
    const e = 2 / exp;
    const se = (c) => (e === 1 ? c : Math.sign(c) * Math.pow(Math.abs(c), e));
    roomFor(R.length * cols);
    const P = gP,
      N = gN;
    // Parallel transport of the side vector keeps the rings from twisting.
    const S = new THREE.Vector3(),
      F = new THREE.Vector3();
    const Ts = [];
    for (let k = 0, q = 0, n = 0; k < R.length; k++) {
      const T = tangent(k);
      Ts.push(T);
      const { c, rx, rz, side: own, cap } = R[k];
      if (own) own.isVector3 ? S.copy(own) : S.set(...own);
      else if (!k) S.copy(sideV);
      S.addScaledVector(T, -T.dot(S));
      if (S.lengthSq() < 1e-8) S.copy(sideV).addScaledVector(T, -T.dot(sideV));
      if (S.lengthSq() < 1e-8) S.set(0, 1, 0).addScaledVector(T, -T.y);
      S.normalize();
      F.crossVectors(T, S);
      for (let i = 0; i <= seg; i++, q += 3, n++) {
        const a = (i / seg) * Math.PI * 2 + twist;
        // (Once round: the last is the first again, to the last digit.)
        const b = i === seg ? twist : a;
        let x = se(Math.cos(b)) * rx,
          z = se(Math.sin(b)) * rz;
        if (disp && !cap) {
          const d = disp(k, b, R[k]);
          const l = Math.hypot(x, z) || 1;
          x += (x / l) * d;
          z += (z / l) * d;
        }
        gL[n] = shade && !cap ? shade(k, b, R[k]) : 1;
        P[q] = c.x + S.x * x + F.x * z;
        P[q + 1] = c.y + S.y * x + F.y * z;
        P[q + 2] = c.z + S.z * x + F.z * z;
      }
    }
    let acc = 0;
    const s = 1 / this.texWorld;
    for (let k = 0, n = 0; k < R.length; k++) {
      if (k > 0) acc += R[k].c.distanceTo(R[k - 1].c);
      const { c, rx, rz } = R[k];
      const circ = Math.PI * (rx + rz);
      const row = k * cols,
        up = Math.max(0, k - 1) * cols,
        down = Math.min(R.length - 1, k + 1) * cols;
      const end = k < R.length / 2 ? -1 : 1;
      for (let i = 0; i <= seg; i++, n++) {
        const q = n * 3,
          i0 = i === seg ? 0 : i;
        const a = (row + (i0 + 1 === seg ? 0 : i0 + 1)) * 3,
          b = (row + (i0 ? i0 - 1 : seg - 1)) * 3,
          d = (down + i0) * 3,
          u = (up + i0) * 3;
        const tx = P[a] - P[b],
          ty = P[a + 1] - P[b + 1],
          tz = P[a + 2] - P[b + 2],
          sx = P[d] - P[u],
          sy = P[d + 1] - P[u + 1],
          sz = P[d + 2] - P[u + 2];
        let x = ty * sz - tz * sy,
          y = tz * sx - tx * sz,
          z = tx * sy - ty * sx;
        const l2 = x * x + y * y + z * z;
        if (l2 < 1e-14 || rx < 0.0002) {
          x = Ts[k].x * end;
          y = Ts[k].y * end;
          z = Ts[k].z * end;
        } else {
          const l = Math.sqrt(l2) * (x * (P[q] - c.x) + y * (P[q + 1] - c.y) + z * (P[q + 2] - c.z) < 0 ? -1 : 1);
          x /= l;
          y /= l;
          z /= l;
        }
        N[q] = x;
        N[q + 1] = y;
        N[q + 2] = z;
        gU[n] = (i / seg) * circ * s;
        gV[n] = acc * s;
      }
    }
    return this._surface(cols, R.length, thin, true);
  }

  // Strap along a path of points, lying on a surface whose outward normal at
  // each point is given by normalFn(point): a flat face with its edges rounded
  // off, darker down the sides, its ends closed. The side it lies on is not
  // built; under: true builds it too, for a strap that hangs free.
  // edge: how light the rounded edge is (1 as the face; web is bound in the
  // weave there and a little darker, worn leather paler).
  // Low-poly builders (and flat: true) make one quad strip.
  // lie(p, S, N, k): how far under the strap's edge toward S what it lies on is
  // (its side reaches down to it, and the strap leans that way a little).
  strap(points, width, thick, normalFn, { lie = null, flat = false, coarse = false, under = false, edge = 0.86 } = {}) {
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
        : width < 0.0145
          ? [[-0.5, 0, -1, 0.3, 0.6], [bev - 0.5, 1, -0.25, 1, 1], [0.5 - bev, 1, 0.25, 1, 1], [0.5, 0, 1, 0.3, 0.6]] // (narrow: its edge is a line)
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
    let acc = 0,
      last = 0;
    for (const [k, up] of at) {
      T.subVectors(P[Math.min(P.length - 1, k + 1)], P[Math.max(0, k - 1)]).normalize();
      N.copy(normalFn(P[k], k));
      N.addScaledVector(T, -T.dot(N)).normalize();
      S.crossVectors(T, N).normalize();
      if (k !== last) acc += P[k].distanceTo(P[last]);
      last = k;
      const low = lie && [lie(P[k], n.copy(S).negate(), N, k), lie(P[k], S, N, k)];
      for (const [x, y, nx, ny, sh] of row) {
        const under = low ? low[x < 0 ? 0 : 1] : 0;
        p.copy(P[k]).addScaledVector(S, x * width).addScaledVector(N, y * thick * up - under * (y ? 0.3 : 1));
        n.set(0, 0, 0).addScaledVector(S, nx).addScaledVector(N, ny);
        if (!up) n.addScaledVector(T, k ? 1 : -1);
        n.normalize();
        this.vertex(p.x, p.y, p.z, n.x, n.y, n.z, x * width * s, acc * s, up ? sh : 0.6);
      }
    }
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
    const start = scratch('start', Uint32Array, NX * NY * NZ + 1).fill(0),
      only = scratch('only', Int32Array, NX * NY * NZ).fill(-1); // the one part in a cube that casts, -2 several
    const cellOf = scratch('cellOf', Uint32Array, n);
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
    const fill = scratch('fill', Uint32Array, start.length);
    fill.set(start);
    const D = scratch('D', Float64Array, n * 6),
      part = scratch('part', Int32Array, n),
      own = scratch('own', Uint32Array, n);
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
    const near = [],
      found = scratch('found', Uint32Array, n);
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
      // Those of one part at a time (they lie together): what stands within reach
      // of them, and in front of any, is gathered once for them all.
      const end = start[cube + 1];
      for (let v0 = start[cube], v1; v0 < end; v0 = v1) {
        const pi = prim[own[v0]];
        let x0 = Infinity,
          y0 = Infinity,
          z0 = Infinity,
          x1 = -Infinity,
          y1 = -Infinity,
          z1 = -Infinity,
          a0 = 1,
          b0 = 1,
          c0 = 1,
          a1 = -1,
          b1 = -1,
          c1 = -1;
        for (v1 = v0; v1 < end && prim[own[v1]] === pi; v1++) {
          const j = v1 * 6;
          const x = D[j],
            y = D[j + 1],
            z = D[j + 2],
            a = D[j + 3],
            b = D[j + 4],
            c = D[j + 5];
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          if (z < z0) z0 = z;
          if (z > z1) z1 = z;
          if (a < a0) a0 = a;
          if (a > a1) a1 = a;
          if (b < b0) b0 = b;
          if (b > b1) b1 = b;
          if (c < c0) c0 = c;
          if (c > c1) c1 = c;
        }
        if (one === pi) continue;
        let m = 0;
        for (let k = 0; k < near.length; k++) {
          const c = near[k];
          if (only[c] === pi) continue;
          const to = start[c + 1];
          for (let q = start[c]; q < to; q++) {
            if (part[q] === pi || part[q] < 0) continue;
            const j = q * 6;
            const ax = D[j] - x1,
              bx = D[j] - x0,
              ay = D[j + 1] - y1,
              by = D[j + 1] - y0,
              az = D[j + 2] - z1,
              bz = D[j + 2] - z0;
            const dx = ax > 0 ? ax : bx < 0 ? bx : 0,
              dy = ay > 0 ? ay : by < 0 ? by : 0,
              dz = az > 0 ? az : bz < 0 ? bz : 0;
            if (dx * dx + dy * dy + dz * dz > r2 * 1.000001) continue;
            if (Math.max(ax * a0, ax * a1, bx * a0, bx * a1) + Math.max(ay * b0, ay * b1, by * b0, by * b1) + Math.max(az * c0, az * c1, bz * c0, bz * c1) <= 0) continue;
            found[m++] = q;
          }
        }
        if (!m) continue;
        for (let v = v0; v < v1; v++) {
          const px = D[v * 6],
            py = D[v * 6 + 1],
            pz = D[v * 6 + 2],
            nx = D[v * 6 + 3],
            ny = D[v * 6 + 4],
            nz = D[v * 6 + 5];
          let o = 0;
          for (let k = 0; k < m; k++) {
            const j = found[k] * 6;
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
          occ[own[v]] = o;
        }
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
  //   under: { n, ni, occ }: the first n points and ni numbers of the triangle
  // list are the clothes, which other outfits share (soldierKit.js): how much
  // they shade each other is worked out once and kept in occ, or taken from it.
  bakeOutfit({ strength = 0.8, near = 0.02, out = near * 2.1, soft = 1.8, splits = 0, minEdge = 0.009, cut = null, under = null } = {}) {
    const size = near;
    const nBase = under ? under.n : 0;
    const haze = HAZE.start(near * 2);
    const base = (ON_BASE ??= new Patches()).gather(this, 0, under ? under.ni : 0, size, near, haze),
      top = (ON_TOP ??= new Patches()).gather(this, under ? under.ni : 0, this.ni, size, near, haze);
    haze.spread();
    const known = under && under.occ;
    if (under && !known) under.occ = new Uint16Array(nBase);
    // (Room for the new points first: the lists must not be changed for longer ones on the way.)
    while (this.prim.length < this.count + splits || this.idx.length < this.ni + splits * 18) this._longer();
    const occ = new Float32Array(this.count + splits);
    const P = this.pos,
      N = this.nor,
      C = this.col,
      prim = this.prim;
    const shadowAt = (i) => {
      const at = i * 3,
        own = prim[i];
      let o;
      if (i >= nBase) o = base.at(P, N, at, own);
      else {
        // (Kept in 1/8000ths, up to 8: past that it is black.)
        if (!known) under.occ[i] = Math.min(65535, base.at(P, N, at, own) * 8192 + 0.5);
        o = under.occ[i] / 8192;
      }
      o += top.at(P, N, at, own);
      const h = haze.at(P, N, at, out) - 0.07;
      // (Never deep on its own: it counts the arms, which hang by his sides in the
      // bind pose, and each layer of cloth under the others. Unchecked, the waist
      // and the sides of the chest were a black blotch once he raised his arms.)
      if (h > 0) o += SOFT_MOST * (1 - Math.exp((-h * soft) / SOFT_MOST));
      return o > 0 ? 1 - Math.exp(-o) : 0;
    };
    const n = this.count;
    for (let i = 0; i < n; i++) occ[i] = shadowAt(i);
    if (splits) this._splitShadows(occ, shadowAt, splits, minEdge, cut, known ? null : under);
    for (let i = 0; i < this.count; i++) {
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
  // (cut: a test of the material's cell, for which surfaces are split at all.
  // under: as bakeOutfit's: its triangles that are split are noted as they were.)
  _splitShadows(occ, shadowAt, budget, minEdge, cut, under = null) {
    const P = this.pos,
      mat = this.mat;
    const idx = this.idx;
    const n = this.count;
    const edges = new Edges(); // (value: how much each needs splitting)
    const min2 = minEdge * minEdge;
    const was = this.ni;
    const noted = under && under.split;
    for (let t = 0; t < was; t += 3) {
      const o0 = occ[idx[t]],
        o1 = occ[idx[t + 1]],
        o2 = occ[idx[t + 2]];
      const a01 = o0 - o1,
        a12 = o1 - o2,
        a20 = o2 - o0;
      if ((a01 < 0.12 && a01 > -0.12 && a12 < 0.12 && a12 > -0.12 && a20 < 0.12 && a20 > -0.12) || (cut && !cut(mat[idx[t] * 2]))) continue;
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
      if (noted && t < under.ni) noted.push(t, a, b, c);
      if (k === 3) {
        idx[t + 1] = ab;
        idx[t + 2] = ca;
        this.tri(ab, b, bc);
        this.tri(ca, bc, c);
        this.tri(ab, bc, ca);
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
      if (k === 1) this.tri(ab, b, c);
      else {
        this.tri(ca, a, bc);
        this.tri(a, b, bc);
      }
    }
  }

  // A new vertex halfway between two: place, normal, cloth, color and bones.
  _midpoint(i, j) {
    const m = this.n++;
    const half = (list, k) => {
      for (let q = 0; q < k; q++) list[m * k + q] = (list[i * k + q] + list[j * k + q]) / 2;
    };
    half(this.pos, 3);
    const N = this.nor;
    _n.set(N[i * 3] + N[j * 3], N[i * 3 + 1] + N[j * 3 + 1], N[i * 3 + 2] + N[j * 3 + 2]);
    if (_n.lengthSq() < 1e-8) _n.set(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
    _n.normalize();
    N[m * 3] = _n.x;
    N[m * 3 + 1] = _n.y;
    N[m * 3 + 2] = _n.z;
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
    for (let k = 0; k < 4; k++) {
      this.si[m * 4 + k] = WS[k];
      this.sw[m * 4 + k] = WS[4 + k];
    }
    this.mat[m * 2] = this.mat[i * 2];
    this.mat[m * 2 + 1] = (this.mat[i * 2 + 1] + this.mat[j * 2 + 1]) / 2;
    this.prim[m] = this.prim[i];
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
    const vis = new Float32Array(to - from).fill(1);
    this.sphereLight(vis, spheres, from, to, inside);
    return this.dim(vis, strength, from, to);
  }
  // The colors of the points from..to by the light that reaches them (vis).
  dim(vis, strength, from = 0, to = this.count) {
    const C = this.col;
    for (let i = from; i < to; i++) {
      const a = 1 - strength * (1 - vis[i - from]);
      C[i * 3] *= a;
      C[i * 3 + 1] *= a;
      C[i * 3 + 2] *= a;
    }
    return this;
  }
  // How much of the sky the spheres leave each point from..to: vis (one for
  // each of them), lowered by what they hide.
  sphereLight(vis, spheres, from, to, inside = 'skip') {
    const P = this.pos,
      N = this.nor,
      prim = this.prim;
    const skip = inside === 'skip';
    // (With 'skip', a sphere more than eight times its radius away is too far
    // off to show. Vertices come in runs of neighbours, so the far ones, and
    // those behind them all, are left out for a whole run at once: first for a
    // long run, then of those left for each short one in it.)
    const all = new Float64Array(spheres.length * 4),
      some = new Float64Array(spheres.length * 4),
      S = new Float64Array(spheres.length * 4);
    spheres.forEach((s, k) => all.set([s[0], s[1], s[2], s[3] * s[3]], k * 4));
    let left = 0,
      used = 0;
    const run = 24,
      long = run * 6;
    const got = skip ? new Float32Array(to - from) : null;
    for (let first = from; first < to; first += run) {
      if ((first - from) % long === 0) left = facing(P, N, first, Math.min(to, first + long), all, all.length, some, skip);
      const e = Math.min(to, first + run);
      used = facing(P, N, first, e, some, left, S, skip);
      if (!used) {
        if (skip) got.fill(1, first - from, e - from);
        continue;
      }
      // (On the outfit's smooth surfaces it changes slowly: every other point
      // is worked out, and those between two such take their mean.)
      for (let i = first; i < e; i++) {
        const a = i * 3;
        const px = P[a],
          py = P[a + 1],
          pz = P[a + 2];
        const nx = N[a],
          ny = N[a + 1],
          nz = N[a + 2];
        if (skip && (i - from) & 1 && i + 1 < to && prim[i - 1] === prim[i + 1] && nx * N[a - 3] + ny * N[a - 2] + nz * N[a - 1] > 0.95 && nx * N[a + 3] + ny * N[a + 4] + nz * N[a + 5] > 0.95) {
          const x = (P[a - 3] + P[a + 3]) / 2 - px,
            y = (P[a - 2] + P[a + 4]) / 2 - py,
            z = (P[a - 1] + P[a + 5]) / 2 - pz;
          if (x * x + y * y + z * z < 1.6e-5) {
            got[i - from] = -1;
            continue;
          }
        }
        let v = 1;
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
          v *= 1 - Math.min(0.95, (r2 * toward) / ((d2 > r2 * 1.02 ? d2 : r2 * 1.02) * Math.sqrt(d2)));
        }
        if (skip) got[i - from] = v;
        else vis[i - from] *= v;
      }
    }
    if (skip) for (let k = 0; k < to - from; k++) vis[k] *= got[k] < 0 ? (got[k - 1] + got[k + 1]) / 2 : got[k];
    return vis;
  }

  // Spheres around this builder's larger parts (pouches, bags, packs, cans),
  // for bakeSphereAO: one per part between minSize and maxSize across. from,
  // to: of these points only.
  partSpheres(minSize = 0.05, maxSize = 0.4, from = 0, to = this.count) {
    const { pos: P, prim } = this;
    const out = [];
    const add = (x0, y0, z0, x1, y1, z1) => {
      const e = [x1 - x0, y1 - y0, z1 - z0].sort((x, y) => x - y);
      // The middle extent: a sphere that fits the item's bulk, not its length.
      if (e[2] < minSize || e[2] > maxSize || e[1] < minSize * 0.6) return;
      out.push([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, e[1] * 0.45]);
    };
    // (A part's points are all together.)
    for (let i = from; i < to; ) {
      const p = prim[i];
      let x0 = Infinity,
        y0 = Infinity,
        z0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity,
        z1 = -Infinity;
      for (; i < to && prim[i] === p; i++) {
        const x = P[i * 3],
          y = P[i * 3 + 1],
          z = P[i * 3 + 2];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
      add(x0, y0, z0, x1, y1, z1);
    }
    return out;
  }

  // Append another builder's vertices (to a builder of plain arrays).
  append(o) {
    const base = this.count;
    for (const k in LISTS) {
      if (k === 'prim') continue;
      const a = this[k],
        b = o[k],
        n = o.count * LISTS[k][0];
      for (let i = 0; i < n; i++) a.push(b[i]);
    }
    const pb = this.primId + 1;
    for (let i = 0; i < o.count; i++) this.prim.push(o.prim[i] + pb);
    this.primId = pb + o.primId + 1;
    const n = o.triangles * 3;
    for (let i = 0; i < n; i++) this.idx.push(base + o.idx[i]);
    return this;
  }

  // Done adding: the lists as packed numbers cut to their length, a quarter of
  // the memory of plain arrays, still in the numbers they are built in (what is
  // kept and drawn is smaller again: store). Nothing more can be added to it
  // after this.
  pack() {
    if (this.packed) return this;
    const n = this.count,
      ni = this.triangles * 3;
    const long = this.fast ? {} : null;
    for (const k in LISTS) {
      const [w, T] = LISTS[k];
      if (long) long[k] = this[k];
      this[k] = long ? this[k].slice(0, n * w) : new T(this[k]);
    }
    if (long) long.idx = this.idx;
    const Index = n > 65535 ? Uint32Array : Uint16Array;
    this.idx = new Index(long ? this.idx.subarray(0, ni) : this.idx);
    // (The long lists back on the shelf for the next builder.)
    if (long) shelf = long;
    this.n = n;
    this.ni = ni;
    this.fast = this.packed = true;
    return this;
  }

  // The finished points as they are kept and drawn (soldierStore.js), in under
  // three quarters of the memory of pack's. Nothing more can be added or changed after this.
  store() {
    return (this.stored ??= new StoredMesh(this.pack()));
  }
  // Stored, and the working lists let go. (The shared clothes keep functions
  // that hold on to the builder they were made with: soldierKit.js clothes.)
  keep() {
    const s = this.store();
    for (const k in LISTS) this[k] = null;
    this.idx = null;
    return s;
  }
  // Two finished builders (or what they stored) as one mesh, a's points first.
  static join(a, b) {
    return StoredMesh.join(a.store?.() ?? a, b.store?.() ?? b);
  }
  toGeometry() {
    return this.store().toGeometry();
  }
}
