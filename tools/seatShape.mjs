// The solid shape of a vehicle's parts as grids of small cubes, for measuring
// how the men in it sit (tools/seat_check.mjs, tests/seatCheck.test.js): how
// deep a point is inside the metal or the cushions, or how far off it is.
//
//   const S = vehicleShape(id, model);   // kept: one for each type of vehicle
//   S.parts        // [{ name, hard, soft }]: each a grid in that part's own space, or null
//   S.roof         // { room, isWall }: the closed space under its roof (over 0: out of it), or null
//   grid.at(x, y, z)                     // metres: over 0 outside, under 0 inside
//
// A vehicle is many closed pieces pushed into each other. Along each of the
// three ways every surface met is counted, in and out, and a cube is solid when
// two of the three say so. A closed piece that a man's chest or hips are inside
// of (a sidecar's boat, the canvas top of the GAZ-67) is a shell drawn from
// outside, and so is the hull of the lorry's hollow cab: it counts as walls round him, where it has any
// (WALLS: not above a boat's opening, nor in the open front doors).
import * as THREE from 'three';
import { convexGeo } from '../src/vehicles/models/vkit.js';

const SOFT = /^(canvas|leather)/;
// (Of those, with a roof over some of the men: their guns stay under it.)
export const ROOFED = new Set(['opel_blitz', 'gaz67']);
const boat = (x, y) => y < 0.76;
const WALLS = { opel_blitz: () => true, gaz67: (x, y, z) => y > 1.6 || (Math.abs(x) > 0.63 && z > 0.33 && y > 0.97), wla_sidecar: boat, r75_sidecar: boat, m72_sidecar: boat };

// Each connected piece of a triangle list (9 numbers a triangle).
function pieces(T) {
  const n = T.length / 9;
  const at = new Map(),
    up = [];
  const find = (a) => {
    while (up[a] !== a) a = up[a] = up[up[a]];
    return a;
  };
  const vert = (i) => {
    const k = `${Math.round(T[i] * 2e4)},${Math.round(T[i + 1] * 2e4)},${Math.round(T[i + 2] * 2e4)}`;
    let v = at.get(k);
    if (v === undefined) at.set(k, (v = up.push(up.length) - 1));
    return v;
  };
  const of = new Int32Array(n);
  for (let t = 0; t < n; t++) {
    const a = vert(t * 9),
      b = vert(t * 9 + 3),
      c = vert(t * 9 + 6);
    up[find(b)] = find(a);
    up[find(c)] = find(a);
    of[t] = a;
  }
  const out = new Map();
  for (let t = 0; t < n; t++) {
    const r = find(of[t]);
    (out.get(r) || out.set(r, []).get(r)).push(t);
  }
  return [...out.values()].map((ts) => {
    const F = new Float32Array(ts.length * 9);
    ts.forEach((t, i) => F.set(T.subarray(t * 9, t * 9 + 9), i * 9));
    return F;
  });
}

// Is the point inside the closed piece (surfaces met on the way up).
function holds(F, x, y, z) {
  let w = 0;
  for (let t = 0; t < F.length; t += 9) {
    const ax = F[t] - x, az = F[t + 2] - z, bx = F[t + 3] - x, bz = F[t + 5] - z, cx = F[t + 6] - x, cz = F[t + 8] - z;
    const A = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(A) < 1e-12) continue;
    const u = (-ax * (cz - az) + (cx - ax) * az) / A,
      v = (-(bx - ax) * az + ax * (bz - az)) / A;
    if (u < 0 || v < 0 || u + v > 1) continue;
    if (F[t + 1] + u * (F[t + 4] - F[t + 1]) + v * (F[t + 7] - F[t + 1]) > y) w += A > 0 ? 1 : -1;
  }
  return w !== 0;
}

// Which cubes of the box are inside the triangles.
function fill(list, lo, n, h) {
  const stride = [1, n[0], n[0] * n[1]];
  const votes = new Uint8Array(n[0] * n[1] * n[2]);
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3,
      c = (a + 2) % 3;
    const lines = new Array(n[b] * n[c]);
    for (const T of list)
      for (let t = 0; t < T.length; t += 9) {
        const u0 = (T[t + b] - lo[b]) / h - 0.5137, u1 = (T[t + 3 + b] - lo[b]) / h - 0.5137, u2 = (T[t + 6 + b] - lo[b]) / h - 0.5137;
        const v0 = (T[t + c] - lo[c]) / h - 0.5071, v1 = (T[t + 3 + c] - lo[c]) / h - 0.5071, v2 = (T[t + 6 + c] - lo[c]) / h - 0.5071;
        const area = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
        if (Math.abs(area) < 1e-9) continue;
        const i0 = Math.max(0, Math.ceil(Math.min(u0, u1, u2))), i1 = Math.min(n[b] - 1, Math.floor(Math.max(u0, u1, u2)));
        const j0 = Math.max(0, Math.ceil(Math.min(v0, v1, v2))), j1 = Math.min(n[c] - 1, Math.floor(Math.max(v0, v1, v2)));
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const w1 = ((i - u0) * (v2 - v0) - (u2 - u0) * (j - v0)) / area,
              w2 = ((u1 - u0) * (j - v0) - (i - u0) * (v1 - v0)) / area;
            if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
            const s = T[t + a] + w1 * (T[t + 3 + a] - T[t + a]) + w2 * (T[t + 6 + a] - T[t + a]);
            (lines[j * n[b] + i] ||= []).push([(s - lo[a]) / h - 0.5, area > 0 ? -1 : 1]);
          }
      }
    for (let j = 0; j < n[c]; j++)
      for (let i = 0; i < n[b]; i++) {
        const L = lines[j * n[b] + i];
        if (!L) continue;
        L.sort((x, y) => x[0] - y[0]);
        let k = 0,
          w = 0;
        for (let q = 0; q < n[a]; q++) {
          while (k < L.length && L[k][0] <= q) w += L[k++][1];
          if (w > 0) votes[q * stride[a] + i * stride[b] + j * stride[c]]++;
        }
      }
  }
  for (let i = 0; i < votes.length; i++) votes[i] = votes[i] >= 2 ? 1 : 0;
  return votes;
}

// The distance (in cubes) from each cube to the nearest one that is `what`, to 40 at most.
function distances(solid, n, what) {
  const D = new Float32Array(solid.length);
  for (let i = 0; i < D.length; i++) D[i] = solid[i] === what ? 0 : 1600;
  const stride = [1, n[0], n[0] * n[1]];
  const m = Math.max(...n);
  const f = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3, c = (a + 2) % 3, L = n[a], s = stride[a];
    for (let j = 0; j < n[c]; j++)
      for (let i = 0; i < n[b]; i++) {
        const o = i * stride[b] + j * stride[c];
        let any = false;
        for (let q = 0; q < L; q++) if ((f[q] = D[o + q * s]) < 1600) any = true;
        if (!any) continue;
        let k = 0;
        v[0] = 0;
        z[0] = -Infinity;
        z[1] = Infinity;
        for (let q = 1; q < L; q++) {
          let x = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * (q - v[k]));
          while (x <= z[k]) {
            k--;
            x = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * (q - v[k]));
          }
          v[++k] = q;
          z[k] = x;
          z[k + 1] = Infinity;
        }
        k = 0;
        for (let q = 0; q < L; q++) {
          while (z[k + 1] < q) k++;
          D[o + q * s] = Math.min(1600, (q - v[k]) ** 2 + f[v[k]]);
        }
      }
  }
  return D;
}

function grid(list, lo, hi, h, walls = null, isWall = null, keep = null) {
  const n = [0, 1, 2].map((k) => Math.max(3, Math.ceil((hi[k] - lo[k]) / h)));
  const solid = fill(list, lo, n, h);
  if (walls) {
    // (What is outside the cab, as far as 8 cm from it, is its walls.)
    const inside = fill([walls], lo, n, h),
      off = distances(inside, n, 1),
      lim = (0.08 / h) ** 2;
    for (let i = 0; i < solid.length; i++) {
      if (inside[i] || off[i] >= lim) continue;
      const k = Math.floor(i / n[0]);
      if (isWall(lo[0] + h * ((i % n[0]) + 0.5), lo[1] + h * ((k % n[1]) + 0.5), lo[2] + h * (Math.floor(k / n[1]) + 0.5))) solid[i] = 1;
    }
  }
  if (keep) keep.room = measure(fill([walls], lo, n, h), lo, hi, n, h);
  return measure(solid, lo, hi, n, h);
}

function measure(solid, lo, hi, n, h) {
  const inD = distances(solid, n, 0),
    outD = distances(solid, n, 1);
  const D = new Float32Array(solid.length);
  for (let i = 0; i < D.length; i++) D[i] = h * (solid[i] ? 0.5 - Math.sqrt(inD[i]) : Math.sqrt(outD[i]) - 0.5);
  const sy = n[0], sz = n[0] * n[1];
  const at = (x, y, z) => {
    let a = (x - lo[0]) / h - 0.5, b = (y - lo[1]) / h - 0.5, c = (z - lo[2]) / h - 0.5;
    // (Outside the box: at least as far off as the box.)
    let out = 0;
    const A = Math.min(Math.max(a, 0), n[0] - 1.001), B = Math.min(Math.max(b, 0), n[1] - 1.001), C = Math.min(Math.max(c, 0), n[2] - 1.001);
    if (A !== a || B !== b || C !== c) out = h * Math.hypot(a - A, b - B, c - C);
    a = A; b = B; c = C;
    const i = a | 0, j = b | 0, k = c | 0, o = i + j * sy + k * sz;
    a -= i; b -= j; c -= k;
    const mix = (p) => {
      const e = D[p] + (D[p + 1] - D[p]) * a,
        f = D[p + sy] + (D[p + sy + 1] - D[p + sy]) * a;
      return e + (f - e) * b;
    };
    const m = mix(o);
    return out + m + (mix(o + sz) - m) * c;
  };
  return { at, lo, hi, h, n, D };
}

const kept = new Map();
// How fine the body is cut up (m). The quick test takes it coarser.
export const FINE = { h: 0.01 };
// chests: points in the vehicle where a man's chest is. box: only this much of
// the body is looked at (round the men: a lorry whole would be slow).
export function vehicleShape(id, model, { chests, box, h = FINE.h }) {
  const key = `${id}@${h}`;
  if (kept.has(key)) return kept.get(key);
  const nameOf = new Map(Object.keys(model.mats).map((k) => [model.mats[k], k]));
  const parts = [];
  const keep = ROOFED.has(id) ? { room: null, isWall: WALLS[id] } : null;
  for (const [name, g] of Object.entries(model.parts)) {
    if (name === 'far' || name === 'stand') continue;
    const body = name === 'body';
    const sets = { hard: [], soft: [] };
    let walls = null;
    for (const m of g.children) {
      if (!m.isMesh || m.userData.shadowProxy || m.userData.marking) continue;
      // (The black of a sidecar's opening is painted on a lid he sits through.)
      if (id.endsWith('_sidecar') && nameOf.get(m.material) === 'dark') continue;
      const p = m.geometry.attributes.position,
        ix = m.geometry.index,
        c = ix ? ix.count : p.count;
      const F = new Float32Array(c * 3);
      for (let i = 0; i < c; i++) {
        const k = ix ? ix.getX(i) : i;
        F[i * 3] = p.getX(k);
        F[i * 3 + 1] = p.getY(k);
        F[i * 3 + 2] = p.getZ(k);
      }
      const set = sets[SOFT.test(nameOf.get(m.material) || '') ? 'soft' : 'hard'];
      if (!body) set.push(F);
      else
        for (const P of pieces(F)) {
          if (!chests.some((q) => holds(P, q.x, q.y, q.z))) set.push(P);
          else if (WALLS[id]) walls = P;
        }
    }
    // (The lorry's cab is hollow, with windows: the closed hull its plates make.)
    if (body && chests.length && model.root?.userData.meta?.cabHull) {
      const g = convexGeo(model.root.userData.meta.cabHull).attributes.position;
      walls = Float32Array.from(g.array);
    }
    const out = { name, hard: null, soft: null };
    for (const k of ['hard', 'soft']) {
      const list = sets[k];
      if (!list.length) continue;
      const lo = [Infinity, Infinity, Infinity],
        hi = [-Infinity, -Infinity, -Infinity];
      for (const F of k === 'hard' && walls ? [...list, walls] : list) for (let i = 0; i < F.length; i++) (lo[i % 3] = Math.min(lo[i % 3], F[i])), (hi[i % 3] = Math.max(hi[i % 3], F[i]));
      for (let q = 0; q < 3; q++) (lo[q] -= 0.03), (hi[q] += 0.03);
      if (body)
        for (let q = 0; q < 3; q++) {
          lo[q] = Math.max(lo[q], box.min.getComponent(q));
          hi[q] = Math.min(hi[q], box.max.getComponent(q));
        }
      if (hi.some((x, q) => x <= lo[q])) continue;
      out[k] = grid(list, lo, hi, body ? h : 0.0075, k === 'hard' ? walls : null, WALLS[id], k === 'hard' && walls ? keep : null);
    }
    if (out.hard || out.soft) parts.push(out);
  }
  const S = { parts, roof: keep?.room ? keep : null };
  kept.set(key, S);
  return S;
}

// Points of a gun (its own space), one to each cube of 8 mm, the sling left out.
const gunPts = new WeakMap();
export function gunPoints(gun) {
  const key = gun.children[0] || gun;
  let P = gunPts.get(key);
  if (P) return P;
  const sling = (gun.userData.parts || {}).sling;
  gun.updateMatrixWorld(true);
  const Mi = new THREE.Matrix4().copy(gun.matrixWorld).invert(),
    M = new THREE.Matrix4(),
    v = new THREE.Vector3(),
    w = new THREE.Vector3(),
    u = new THREE.Vector3();
  const seen = new Map();
  gun.traverse((o) => {
    if (!o.isMesh || o.userData.shadowProxy) return;
    for (let q = o; q; q = q.parent) if (sling && q === sling) return;
    M.multiplyMatrices(Mi, o.matrixWorld);
    const p = o.geometry.attributes.position,
      ix = o.geometry.index,
      c = ix ? ix.count : p.count;
    const add = (x) => {
      const k = `${Math.round(x.x / 0.012)},${Math.round(x.y / 0.012)},${Math.round(x.z / 0.012)}`;
      if (!seen.has(k)) seen.set(k, x.clone());
    };
    // (Along each edge too: a barrel is a few long triangles.)
    for (let t = 0; t + 2 < c; t += 3)
      for (let e = 0; e < 3; e++) {
        v.fromBufferAttribute(p, ix ? ix.getX(t + e) : t + e).applyMatrix4(M);
        w.fromBufferAttribute(p, ix ? ix.getX(t + ((e + 1) % 3)) : t + ((e + 1) % 3)).applyMatrix4(M);
        const k = Math.ceil(v.distanceTo(w) / 0.02);
        for (let i = 0; i < k; i++) add(u.lerpVectors(v, w, i / k));
      }
  });
  P = [...seen.values()];
  gunPts.set(key, P);
  return P;
}
