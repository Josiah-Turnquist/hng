// The posed soldier's skin, clothes and gear as something to ask "is this point
// inside him, and how deep": for the tool and the test that keep guns out of
// bodies (pose_check.mjs, tests/poseCheck.test.js).
//
//   const S = bodySurface(model);     // once per outfit (about a third of a second)
//   S.pose(model);                    // after each model.update()
//   S.inside(x, y, z)                 // model space, m: how deep (0: outside); S.part: where
//   S.inside(x, y, z, skip)           // the same, less the bones in skip (a Set)
//
// The drawn mesh (middle level of detail) is turned once, as it stands before
// it is posed, into small cubes, solid where two of the three ways of counting
// its surfaces say so (as tools/gunShape.mjs does for the guns). Every cube
// belongs to the bone that moves it. A posed point is taken back into each
// bone's own place and looked up there, so a pose costs next to nothing.
// The hands are left out: they hold the gun, and tests/handsOnGuns.test.js
// looks after them.
import { B, BIND, BODY_BONES, PARENT } from '../src/actors/soldierRig.js';
import { distances } from './gunShape.mjs';

const H = 0.01; // the cubes (m)
const LO = [-0.46, -0.03, -0.38],
  N = [92, 206, 76];
const STRIDE = [1, N[0], N[0] * N[1]];
const NAMES = Object.keys(B);
const HANDS = new Set([B.handL, B.handR]);
// Which bones' cubes count as "more of him" round a bone's own: those next to
// it, but not the trunk beside a hanging arm, nor one thigh beside the other.
const TRUNK = [B.hips, B.spine, B.chest, B.neck, B.head, B.shoulderL, B.shoulderR];
const ARM = (s) => [B[`upperArm${s}`], B[`forearm${s}`], B[`hand${s}`]];
const LEG = (s) => [B[`thigh${s}`], B[`shin${s}`], B[`foot${s}`]];
const WITH = [];
for (const b of TRUNK) WITH[b] = [...TRUNK, B.thighL, B.thighR];
for (const s of ['L', 'R']) {
  for (const b of ARM(s)) WITH[b] = [...ARM(s), B[`shoulder${s}`]];
  for (const b of LEG(s)) WITH[b] = [...LEG(s), B.hips];
}

// (Standing with his arms hanging, his sleeves touch his sides: below the
// armpit the line between them is 16.5 cm out from the middle.)
const ARMS = new Set([...ARM('L'), ...ARM('R'), B.shoulderL, B.shoulderR]);
const belongs = (b, x, y) => {
  const X = Math.abs((x + 0.5) * H + LO[0]);
  if ((y + 0.5) * H + LO[1] > 1.36) return b !== B.upperArmL && b !== B.upperArmR ? true : X > 0.12;
  return ARMS.has(b) ? X > 0.16 : X < 0.17 || (y + 0.5) * H + LO[1] < 0.8;
};

export function bodySurface(model) {
  model.root.updateMatrixWorld(true);
  const was = model.lod;
  model.setLod(1);
  const total = N[0] * N[1] * N[2];
  const label = new Uint8Array(total).fill(255);
  const votes = new Uint8Array(total);
  const at = (x, y, z) => x + y * STRIDE[1] + z * STRIDE[2];
  for (const mesh of model.meshes[1]) {
    const pos = mesh.geometry.attributes.position,
      si = mesh.geometry.attributes.skinIndex,
      sw = mesh.geometry.attributes.skinWeight,
      idx = mesh.geometry.index;
    const own = new Uint8Array(pos.count);
    const P = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      let best = -1;
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        if (w > best) {
          best = w;
          own[i] = si.getComponent(i, k);
        }
      }
      while (own[i] >= BODY_BONES) own[i] = PARENT[own[i]]; // (a finger's are its hand's)
      P[i * 3] = (pos.getX(i) - LO[0]) / H - 0.5;
      P[i * 3 + 1] = (pos.getY(i) - LO[1]) / H - 0.5;
      P[i * 3 + 2] = (pos.getZ(i) - LO[2]) / H - 0.5;
    }
    // Whose the cubes at the surface are.
    for (let t = 0; t < idx.count; t += 3) {
      const v = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      let size = 0;
      for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) size = Math.max(size, Math.abs(P[v[k] * 3 + j] - P[v[(k + 1) % 3] * 3 + j]));
      const n = Math.max(1, Math.ceil(size * 1.3));
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= n - i; j++) {
          const w = [i / n, j / n, 1 - (i + j) / n];
          const c = [0, 1, 2].map((k) => Math.round(w[0] * P[v[0] * 3 + k] + w[1] * P[v[1] * 3 + k] + w[2] * P[v[2] * 3 + k]));
          if (c.some((x, k) => x < 0 || x >= N[k])) continue;
          const o = own[v[w.indexOf(Math.max(...w))]];
          if (belongs(o, ...c)) label[at(...c)] = o;
        }
    }
    count(P, idx, votes);
  }
  model.setLod(was);
  const solid = new Uint8Array(total);
  for (let i = 0; i < total; i++) solid[i] = votes[i] >= 2 ? 1 : 0;
  // The inside belongs to the nearest surface: grown inward cube by cube.
  let edge = [];
  for (let i = 0; i < total; i++) if (label[i] !== 255) edge.push(i);
  while (edge.length) {
    const next = [];
    for (const i of edge)
      for (const s of STRIDE)
        for (const j of [i - s, i + s])
          if (j >= 0 && j < total && solid[j] && label[j] === 255 && belongs(label[i], j % N[0], Math.floor(j / N[0]) % N[1])) {
            label[j] = label[i];
            next.push(j);
          }
    edge = next;
  }
  // Per bone: the depth of its own cubes, in a box round them.
  const bones = [];
  for (let b = 0; b < BODY_BONES; b++) {
    if (HANDS.has(b)) continue;
    const lo = [...N],
      hi = [0, 0, 0];
    for (let z = 0; z < N[2]; z++)
      for (let y = 0; y < N[1]; y++)
        for (let x = 0; x < N[0]; x++) {
          const i = at(x, y, z);
          if (!solid[i] || label[i] !== b) continue;
          [x, y, z].forEach((v, k) => ((lo[k] = Math.min(lo[k], v)), (hi[k] = Math.max(hi[k], v))));
        }
    if (lo[0] > hi[0]) continue;
    // (Room round it for what of the others counts.)
    const pad = 14,
      a = lo.map((v) => v - pad),
      n = hi.map((v, k) => v + pad + 1 - a[k]);
    const near = new Uint8Array(n[0] * n[1] * n[2]);
    const mates = new Set(WITH[b]);
    const each = (fn) => {
      for (let z = 0; z < n[2]; z++)
        for (let y = 0; y < n[1]; y++)
          for (let x = 0; x < n[0]; x++) {
            const X = x + a[0],
              Y = y + a[1],
              Z = z + a[2];
            if (X < 0 || Y < 0 || Z < 0 || X >= N[0] || Y >= N[1] || Z >= N[2]) continue;
            fn(x + y * n[0] + z * n[0] * n[1], at(X, Y, Z));
          }
    };
    each((i, j) => (near[i] = solid[j] && mates.has(label[j]) ? 1 : 0));
    const D = distances(near, n, 0);
    const depth = new Float32Array(near.length);
    each((i, j) => (depth[i] = solid[j] && label[j] === b ? H * (Math.sqrt(D[i]) - 0.5) : 0));
    // (A ball round it, to pass over it quickly.)
    const mid = lo.map((v, k) => ((v + hi[k] + 1) / 2) * H + LO[k]);
    bones.push({
      b,
      depth,
      n,
      a: a.map((v, k) => v * H + LO[k]),
      cx: mid[0] - BIND[b].x,
      cy: mid[1] - BIND[b].y,
      cz: mid[2] - BIND[b].z,
      r: (Math.hypot(...hi.map((v, k) => v + 1 - lo[k])) * H) / 2,
      m: new Float64Array(9), // model -> bone
      p: [0, 0, 0],
      c: [0, 0, 0],
    });
  }
  const S = {
    part: '',
    solid,
    label,
    pose(m) {
      const { mp } = m;
      for (const Q of bones) {
        const q = mp.q[Q.b],
          p = mp.p[Q.b];
        const { x, y, z, w } = q;
        const M = Q.m;
        // (The bone's turn, its other way round.)
        M[0] = 1 - 2 * (y * y + z * z);
        M[1] = 2 * (x * y + z * w);
        M[2] = 2 * (x * z - y * w);
        M[3] = 2 * (x * y - z * w);
        M[4] = 1 - 2 * (x * x + z * z);
        M[5] = 2 * (y * z + x * w);
        M[6] = 2 * (x * z + y * w);
        M[7] = 2 * (y * z - x * w);
        M[8] = 1 - 2 * (x * x + y * y);
        Q.p[0] = p.x;
        Q.p[1] = p.y;
        Q.p[2] = p.z;
        Q.c[0] = p.x + M[0] * Q.cx + M[3] * Q.cy + M[6] * Q.cz;
        Q.c[1] = p.y + M[1] * Q.cx + M[4] * Q.cy + M[7] * Q.cz;
        Q.c[2] = p.z + M[2] * Q.cx + M[5] * Q.cy + M[8] * Q.cz;
      }
      return S;
    },
    inside(x, y, z, skip = null) {
      let best = 0;
      for (const Q of bones) {
        if (skip?.has(Q.b)) continue;
        const dx = x - Q.c[0],
          dy = y - Q.c[1],
          dz = z - Q.c[2];
        if (dx * dx + dy * dy + dz * dz > Q.r * Q.r) continue;
        const X = x - Q.p[0],
          Y = y - Q.p[1],
          Z = z - Q.p[2],
          M = Q.m,
          o = BIND[Q.b];
        const d = look(Q, M[0] * X + M[1] * Y + M[2] * Z + o.x, M[3] * X + M[4] * Y + M[5] * Z + o.y, M[6] * X + M[7] * Y + M[8] * Z + o.z);
        if (d > best) {
          best = d;
          S.part = NAMES[Q.b];
        }
      }
      return best;
    },
  };
  return S;
}

function look({ a, n, depth }, x, y, z) {
  x = (x - a[0]) / H - 0.5;
  y = (y - a[1]) / H - 0.5;
  z = (z - a[2]) / H - 0.5;
  const i = Math.floor(x),
    j = Math.floor(y),
    k = Math.floor(z);
  if (i < 0 || j < 0 || k < 0 || i >= n[0] - 1 || j >= n[1] - 1 || k >= n[2] - 1) return 0;
  x -= i;
  y -= j;
  z -= k;
  const Y = n[0],
    Z = n[0] * n[1],
    o = i + j * Y + k * Z,
    D = depth;
  const c = (o) => (D[o] * (1 - x) + D[o + 1] * x) * (1 - y) + (D[o + Y] * (1 - x) + D[o + Y + 1] * x) * y;
  return c(o) * (1 - z) + c(o + Z) * z;
}

// One vote for each way in which a cube lies between a surface going in and one
// going out.
function count(P, idx, votes) {
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3,
      c = (a + 2) % 3;
    const lines = new Map();
    for (let t = 0; t < idx.count; t += 3) {
      const v = [idx.getX(t) * 3, idx.getX(t + 1) * 3, idx.getX(t + 2) * 3];
      const u0 = P[v[0] + b] - 0.0137,
        u1 = P[v[1] + b] - 0.0137,
        u2 = P[v[2] + b] - 0.0137,
        w0 = P[v[0] + c] - 0.0071,
        w1 = P[v[1] + c] - 0.0071,
        w2 = P[v[2] + c] - 0.0071;
      const area = (u1 - u0) * (w2 - w0) - (u2 - u0) * (w1 - w0);
      if (Math.abs(area) < 1e-9) continue;
      const i0 = Math.max(0, Math.ceil(Math.min(u0, u1, u2))),
        i1 = Math.min(N[b] - 1, Math.floor(Math.max(u0, u1, u2))),
        j0 = Math.max(0, Math.ceil(Math.min(w0, w1, w2))),
        j1 = Math.min(N[c] - 1, Math.floor(Math.max(w0, w1, w2)));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const e = ((i - u0) * (w2 - w0) - (u2 - u0) * (j - w0)) / area,
            f = ((u1 - u0) * (j - w0) - (i - u0) * (w1 - w0)) / area;
          if (e < 0 || f < 0 || e + f > 1) continue;
          const key = j * N[b] + i;
          if (!lines.has(key)) lines.set(key, []);
          lines.get(key).push([P[v[0] + a] + e * (P[v[1] + a] - P[v[0] + a]) + f * (P[v[2] + a] - P[v[0] + a]), area > 0 ? -1 : 1]);
        }
    }
    for (const [key, L] of lines) {
      const base = (key % N[b]) * STRIDE[b] + Math.floor(key / N[b]) * STRIDE[c];
      L.sort((x, y) => x[0] - y[0]);
      let k = 0,
        w = 0;
      for (let q = Math.max(0, Math.ceil(L[0][0])); q < N[a]; q++) {
        while (k < L.length && L[k][0] <= q) w += L[k++][1];
        if (k === L.length) break;
        if (w > 0) votes[base + q * STRIDE[a]]++;
      }
    }
  }
}
