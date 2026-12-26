// The solid shape of a gun model as a grid of small cubes, for fitting the
// soldiers' hands to it (fit_hands.mjs) and for the test that they do fit
// (tests/handsOnGuns.test.js): how deep a point lies inside the gun, or how far
// it is from it.
//
//   const S = gunShape(gun, [x0, y0, z0], [x1, y1, z1]);   // a box of gun space (m)
//   S.at(x, y, z)   // metres to the surface: over 0 outside, under 0 inside
//
// The models are many closed pieces pushed into each other, so for every line
// of cubes along x, y and z the surfaces met are counted, in and out; a cube is
// in the gun when two of the three ways say so, and none of the six ways out of
// it is free. Hollows shut in on all sides,
// seen along the barrel, count as solid (a receiver's tube, a magazine well).
// The sling is left out: a hand goes over it.
import * as THREE from 'three';
import { handMesh } from '../src/actors/handMesh.js';
import { B, BIND, FINGER_BONES, HAND_JOINTS } from '../src/actors/soldierRig.js';

export function gunShape(gun, lo, hi, h = 0.002, { skip = ['sling'], extra = [], tube = false } = {}) {
  const root = gun.root || gun;
  const parts = gun.parts || root.userData.parts || {};
  const out = new Set(skip.map((n) => parts[n]).filter(Boolean));
  const n = [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k]) / h));
  const N = n[0] * n[1] * n[2];
  const stride = [1, n[0], n[0] * n[1]];
  const votes = new Uint8Array(N);
  // The triangles, in gun space.
  root.updateMatrixWorld(true);
  const Mi = new THREE.Matrix4().copy(root.matrixWorld).invert(),
    M = new THREE.Matrix4(),
    p = new THREE.Vector3();
  const tris = [...extra]; // (lists of triangles to count in: the other hand)
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (let q = o; q; q = q.parent) if (out.has(q)) return;
    M.multiplyMatrices(Mi, o.matrixWorld);
    const pos = o.geometry.attributes.position,
      idx = o.geometry.index,
      c = idx ? idx.count : pos.count;
    const flat = new Float32Array(c * 3);
    for (let i = 0; i < c; i++) p.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(M).toArray(flat, i * 3);
    tris.push(flat);
  });
  // Along each way: where each line of cubes' middles meets a surface.
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3,
      c = (a + 2) % 3;
    const lines = Array.from({ length: n[b] * n[c] }, () => null);
    for (const T of tris)
      for (let t = 0; t < T.length; t += 9) {
        // (A hair off the middle, so no line runs exactly along an edge.)
        const u = [0, 1, 2].map((k) => (T[t + 3 * k + b] - lo[b]) / h - 0.5 - 0.0137),
          v = [0, 1, 2].map((k) => (T[t + 3 * k + c] - lo[c]) / h - 0.5 - 0.0071);
        const area = (u[1] - u[0]) * (v[2] - v[0]) - (u[2] - u[0]) * (v[1] - v[0]);
        if (Math.abs(area) < 1e-12) continue;
        const i0 = Math.max(0, Math.ceil(Math.min(...u))),
          i1 = Math.min(n[b] - 1, Math.floor(Math.max(...u))),
          j0 = Math.max(0, Math.ceil(Math.min(...v))),
          j1 = Math.min(n[c] - 1, Math.floor(Math.max(...v)));
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const w1 = ((i - u[0]) * (v[2] - v[0]) - (u[2] - u[0]) * (j - v[0])) / area,
              w2 = ((u[1] - u[0]) * (j - v[0]) - (i - u[0]) * (v[1] - v[0])) / area;
            if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
            const s = T[t + a] + w1 * (T[t + 3 + a] - T[t + a]) + w2 * (T[t + 6 + a] - T[t + a]);
            (lines[j * n[b] + i] ||= []).push([(s - lo[a]) / h - 0.5, area > 0 ? -1 : 1]);
          }
      }
    for (let j = 0; j < n[c]; j++)
      for (let i = 0; i < n[b]; i++) {
        const L = lines[j * n[b] + i];
        if (!L) {
          for (let q = 0; q < n[a]; q++) votes[q * stride[a] + i * stride[b] + j * stride[c]] = 9;
          continue;
        }
        L.sort((x, y) => x[0] - y[0]);
        let k = 0,
          w = 0;
        for (let q = 0; q < n[a]; q++) {
          while (k < L.length && L[k][0] <= q) w += L[k++][1];
          const at = q * stride[a] + i * stride[b] + j * stride[c];
          if (k === 0 || k === L.length) votes[at] = 9;
          else if (w > 0 && votes[at] < 9) votes[at]++;
        }
      }
  }
  const solid = new Uint8Array(N);
  for (let i = 0; i < N; i++) solid[i] = votes[i] === 2 || votes[i] === 3 ? 1 : 0;
  // Hollows with no way out across the barrel are filled.
  const W = n[0],
    H = n[1];
  const open = new Uint8Array(W * H),
    stack = [];
  for (let z = 0; z < n[2]; z++) {
    const z0 = z * W * H;
    open.fill(0);
    const visit = (x, y) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const i = y * W + x;
      if (open[i] || solid[z0 + i]) return;
      open[i] = 1;
      stack.push(i);
    };
    for (let x = 0; x < W; x++) visit(x, 0), visit(x, H - 1);
    for (let y = 0; y < H; y++) visit(0, y), visit(W - 1, y);
    while (stack.length) {
      const i = stack.pop(),
        x = i % W,
        y = (i / W) | 0;
      visit(x - 1, y), visit(x + 1, y), visit(x, y - 1), visit(x, y + 1);
    }
    for (let i = 0; i < W * H; i++) if (!open[i]) solid[z0 + i] = 1;
  }
  // (tube: a rocket launcher's, open at both ends, round the bore: filled too.)
  if (tube) {
    const x0 = Math.round(-lo[0] / h - 0.5),
      y0 = Math.round(-lo[1] / h - 0.5);
    for (let z = 0; z < n[2]; z++) {
      const o = z * W * H;
      const wall = (way) => {
        for (let r = Math.round(0.052 / h); r > 4; r--) if (solid[o + y0 * W + x0 + way * r]) return r;
        return 0;
      };
      const r = Math.min(wall(-1), wall(1));
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r && y0 + y >= 0 && y0 + y < H) solid[o + (y0 + y) * W + x0 + x] = 1;
    }
  }
  const inside = distances(solid, n, 0),
    outside = distances(solid, n, 1);
  const D = new Float32Array(N);
  for (let i = 0; i < N; i++) D[i] = h * (solid[i] ? 0.5 - Math.sqrt(inside[i]) : Math.sqrt(outside[i]) - 0.5);
  const at = (x, y, z) => {
    let a = (x - lo[0]) / h - 0.5,
      b = (y - lo[1]) / h - 0.5,
      c = (z - lo[2]) / h - 0.5;
    a = a < 0 ? 0 : a > n[0] - 1.001 ? n[0] - 1.001 : a;
    b = b < 0 ? 0 : b > n[1] - 1.001 ? n[1] - 1.001 : b;
    c = c < 0 ? 0 : c > n[2] - 1.001 ? n[2] - 1.001 : c;
    const i = a | 0,
      j = b | 0,
      k = c | 0,
      o = i + j * stride[1] + k * stride[2];
    a -= i;
    b -= j;
    c -= k;
    const X = 1,
      Y = stride[1],
      Z = stride[2];
    const e = D[o] + (D[o + X] - D[o]) * a,
      f = D[o + Y] + (D[o + Y + X] - D[o + Y]) * a,
      g = D[o + Z] + (D[o + Z + X] - D[o + Z]) * a,
      l = D[o + Z + Y] + (D[o + Z + Y + X] - D[o + Z + Y]) * a;
    const m = e + (f - e) * b;
    return m + (g + (l - g) * b - m) * c;
  };
  return { at, lo, hi, h, n, solid };
}

// The square of the distance (in cubes) from each cube to the nearest one that
// is (what 1) or is not (what 0) solid.
export function distances(solid, n, what) {
  const BIG = 1e9;
  const D = new Float64Array(solid.length);
  for (let i = 0; i < D.length; i++) D[i] = solid[i] === what ? 0 : BIG;
  const stride = [1, n[0], n[0] * n[1]];
  const m = Math.max(...n);
  const f = new Float64Array(m),
    v = new Int32Array(m),
    z = new Float64Array(m + 1);
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3,
      c = (a + 2) % 3,
      L = n[a],
      s = stride[a];
    for (let j = 0; j < n[c]; j++)
      for (let i = 0; i < n[b]; i++) {
        const o = i * stride[b] + j * stride[c];
        for (let q = 0; q < L; q++) f[q] = D[o + q * s];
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
          D[o + q * s] = (q - v[k]) ** 2 + f[v[k]];
        }
      }
  }
  return D;
}

// How the drawn hand lies on a gun: for the palm and each finger, how deep it
// goes into it, the gap left to it and where the finger's tip is (m, gun space).
// side: 1 right, -1 left; bones: the skeleton's bones, their matrices up to
// date; S: the shape of the gun round that hand (gunShape).
export function handOnGun(bones, gunRoot, side, S) {
  const M = handMesh();
  const toGun = new THREE.Matrix4().copy(gunRoot.matrixWorld).invert();
  const wrist = BIND[side > 0 ? B.handR : B.handL];
  const mats = new Map();
  const put = (name, bone) => {
    const at = BIND[bone];
    mats.set(name, new THREE.Matrix4().multiplyMatrices(toGun, bones[bone].matrixWorld).multiply(new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z)));
  };
  put('hand', side > 0 ? B.handR : B.handL);
  put('fore', side > 0 ? B.forearmR : B.forearmL);
  for (const f of PARTS.slice(1)) FINGER_BONES[side][f].forEach((bone, i) => put(f + (i + 1), bone));
  const out = {};
  for (const n of PARTS) out[n] = { deep: 0, gap: 1, tip: null };
  const bind = new THREE.Vector3(),
    p = new THREE.Vector3(),
    q = new THREE.Vector3();
  for (let i = 0; i < M.count; i++) {
    const y = M.positions[i * 3 + 1];
    bind.set(side * M.positions[i * 3], y, M.positions[i * 3 + 2]).add(wrist);
    p.set(0, 0, 0);
    let all = 0,
      arm = 0;
    for (const [n, w] of M.bones[i]) {
      p.addScaledVector(q.copy(bind).applyMatrix4(mats.get(n)), w);
      all += w;
      if (n === 'fore') arm += w;
    }
    // (The end of the forearm lies against the stock as the arm does.)
    if (arm > 0.2 * all) continue;
    const d = S.at(...p.divideScalar(all).toArray());
    const o = out[PARTS[M.part[i]]];
    if (-d > o.deep) o.deep = -d;
    if (d < o.gap) o.gap = d;
  }
  for (const f of PARTS.slice(1)) {
    const J = HAND_JOINTS[f];
    out[f].tip = new THREE.Vector3(side * (J[3][0] - J[1][0]), J[3][1] - J[1][1], J[3][2] - J[1][2]).applyMatrix4(bones[FINGER_BONES[side][f][1]].matrixWorld).applyMatrix4(toGun);
  }
  return out;
}
const PARTS = ['palm', 'thumb', 'index', 'middle', 'ring', 'pinky'];

// The skin of a drawn hand (world space, m), for many looks at it: p has three
// numbers a point, part says which finger each belongs to (0 the palm). The end of the
// forearm is left out. The lists are used again by the next call.
const skins = new Map();
export function handSkinPoints(bones, side) {
  let K = skins.get(side);
  if (!K) {
    const M = handMesh();
    const wrist = BIND[side > 0 ? B.handR : B.handL];
    const boneOf = (n) => (n === 'hand' ? (side > 0 ? B.handR : B.handL) : n === 'fore' ? (side > 0 ? B.forearmR : B.forearmL) : FINGER_BONES[side][n.slice(0, -1)][Number(n.slice(-1)) - 1]);
    const bind = [],
      wt = [],
      part = [];
    for (let i = 0; i < M.count; i++) {
      let all = 0,
        arm = 0;
      for (const [n, w] of M.bones[i]) {
        all += w;
        if (n === 'fore') arm += w;
      }
      if (arm > 0.2 * all) continue;
      bind.push(side * M.positions[i * 3] + wrist.x, M.positions[i * 3 + 1] + wrist.y, M.positions[i * 3 + 2] + wrist.z);
      wt.push(M.bones[i].map(([n, w]) => [boneOf(n), w / all]));
      part.push(M.part[i]);
    }
    skins.set(side, (K = { bind, wt, part, count: part.length, p: new Float32Array(bind.length) }));
  }
  const mats = new Map();
  for (let i = 0; i < K.count; i++) {
    let x = 0,
      y = 0,
      z = 0;
    const bx = K.bind[i * 3],
      by = K.bind[i * 3 + 1],
      bz = K.bind[i * 3 + 2];
    for (const [b, w] of K.wt[i]) {
      let e = mats.get(b);
      if (!e) mats.set(b, (e = new THREE.Matrix4().makeTranslation(-BIND[b].x, -BIND[b].y, -BIND[b].z).premultiply(bones[b].matrixWorld).elements));
      x += w * (e[0] * bx + e[4] * by + e[8] * bz + e[12]);
      y += w * (e[1] * bx + e[5] * by + e[9] * bz + e[13]);
      z += w * (e[2] * bx + e[6] * by + e[10] * bz + e[14]);
    }
    K.p[i * 3] = x;
    K.p[i * 3 + 1] = y;
    K.p[i * 3 + 2] = z;
  }
  return K;
}
// A drawn hand's whole skin as triangles in the space M takes the world to (for
// gunShape's extra: something the other hand must keep out of).
export function handTriangles(bones, side, M) {
  const H = handMesh();
  const wrist = BIND[side > 0 ? B.handR : B.handL];
  const boneOf = (n) => (n === 'hand' ? (side > 0 ? B.handR : B.handL) : n === 'fore' ? (side > 0 ? B.forearmR : B.forearmL) : FINGER_BONES[side][n.slice(0, -1)][Number(n.slice(-1)) - 1]);
  const mats = new Map();
  const at = [];
  const v = new THREE.Vector3(),
    q = new THREE.Vector3(),
    p = new THREE.Vector3();
  for (let i = 0; i < H.count; i++) {
    v.set(side * H.positions[i * 3], H.positions[i * 3 + 1], H.positions[i * 3 + 2]).add(wrist);
    p.set(0, 0, 0);
    let all = 0;
    for (const [n, w] of H.bones[i]) {
      const b = boneOf(n);
      let m = mats.get(b);
      if (!m) mats.set(b, (m = new THREE.Matrix4().makeTranslation(-BIND[b].x, -BIND[b].y, -BIND[b].z).premultiply(bones[b].matrixWorld)));
      p.addScaledVector(q.copy(v).applyMatrix4(m), w);
      all += w;
    }
    at.push(...p.divideScalar(all).applyMatrix4(M).toArray());
  }
  const out = new Float32Array(H.index.length * 3);
  for (let i = 0; i < H.index.length; i += 3)
    for (let k = 0; k < 3; k++) {
      // (Turned round for a left hand, whose skin is the right one's mirror image.)
      const j = H.index[i + (side < 0 && k ? 3 - k : k)];
      out.set(at.slice(j * 3, j * 3 + 3), (i + k) * 3);
    }
  return out;
}
