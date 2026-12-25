// A sculpted hand for the soldiers: the hand of the MakeHuman base mesh
// (handMeshData.js, CC0), fitted to the game's own hand.
//
// The game's hand is a set of joints (soldierRig.js HAND_JOINTS: the wrist at
// 0, fingers down -Y, the thumb forward to -Z, the back of the hand to +X for
// a right hand) and two bones a finger. MakeHuman's hand stands differently
// (arms out, fingers a little spread and bent), is a different size and has
// three bones a finger. So each of its bones is moved onto the game's bone
// that does its work (turned the shortest way, stretched to length), and each
// vertex goes with its bones by MakeHuman's own skin weights: its fingers end
// up straight along the game's, knuckles on the game's knuckle joints, and the
// flesh between follows smoothly.
//
//   const m = handMesh()   // the right hand, built once
//     m.count; m.positions, m.normals (Float32Array, hand space, metres)
//     m.index (Uint16Array triangles)
//     m.bones[i]: [[name, weight], ...] with name 'fore' | 'hand' |
//       'thumb1' | 'thumb2' | 'index1' ... 'pinky2' (bone 1 or 2 of a finger)
//     m.part[i]: 0 the palm, 1..5 thumb..pinky (the finger a vertex is mostly of)
//     m.arm: the bare forearm besides: { positions, normals, index, shared }, with
//       the hand's last ring again (shared: which of the hand's, or -1); positions up the arm to the elbow
//     m.painted: the same hand laid out for its own picture (soldierMaterials.js
//       CELL.hand): { from: the vertex each is a copy of, uv, index }
//   (A left hand is the same mirrored in x.)
import * as THREE from 'three';
import { HAND_DATA } from './handMeshData.js';
import { HAND_JOINTS, FINGER_NAMES, BIND, B } from './soldierRig.js';
import { facing } from './headMesh.js';

const bytes = (s) => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

// The direction and length of the forearm from the wrist, in the hand's space (bind pose).
const FOREARM_UP = BIND[B.forearmR].clone().sub(BIND[B.handR]);
const FOREARM = FOREARM_UP.length();
FOREARM_UP.divideScalar(FOREARM);

let cached = null;
export function handMesh() {
  if (cached) return cached;
  const D = HAND_DATA;
  const n = D.vertices,
    all = n + D.armVertices;
  const raw = new Int16Array(bytes(D.positions).buffer);
  const skin = bytes(D.skin);
  const index = new Uint16Array(bytes(D.index).buffer);
  const of = Object.fromEntries(D.bones.map(([name, hx, hy, hz, tx, ty, tz]) => [name, { h: new THREE.Vector3(hx, hy, hz), t: new THREE.Vector3(tx, ty, tz) }]));
  const J = Object.fromEntries(FINGER_NAMES.map((f) => [f, HAND_JOINTS[f].map((p) => new THREE.Vector3(...p))]));

  // MakeHuman's hand axes: along the fingers, across the knuckles toward the
  // thumb, out of the back of the hand.
  const along = of['finger3-1.R'].h.clone().normalize();
  const across = of['finger2-1.R'].h.clone().sub(of['finger5-1.R'].h).normalize();
  const back = new THREE.Vector3().crossVectors(along, across).normalize();
  across.crossVectors(back, along).normalize();
  // ... onto the game's: back +X, fingers -Y, thumb -Z.
  const R0 = new THREE.Matrix4().makeBasis(back, along.clone().negate(), across.clone().negate()).transpose();
  const q0 = new THREE.Quaternion().setFromRotationMatrix(R0);
  // One size for the whole hand: by the length of the middle finger's line
  // from the wrist to its tip, and the breadth across the knuckles.
  const len = (pts) => pts.reduce((a, p, i) => (i ? a + p.distanceTo(pts[i - 1]) : 0), 0);
  const mhMiddle = [new THREE.Vector3(), of['finger3-1.R'].h, of['finger3-2.R'].h, of['finger3-3.R'].h, of['finger3-3.R'].t];
  const sLen = len([new THREE.Vector3(), ...J.middle]) / len(mhMiddle);
  const sBreadth = J.index[0].distanceTo(J.pinky[0]) / of['finger2-1.R'].h.distanceTo(of['finger5-1.R'].h);
  const s = (sLen + sBreadth) / 2;
  const toGame = (p, o = new THREE.Vector3()) => o.copy(p).applyQuaternion(q0).multiplyScalar(s);

  // Each MakeHuman bone: where its head and tail go in the game's hand, and
  // which of the game's bones it moves with.
  const order = D.bones.map((b) => b[0]);
  const fit = order.map((name) => {
    const b = of[name];
    let head, tail, bone;
    const m = /^finger(\d)-(\d)\.R$/.exec(name);
    if (m) {
      const f = FINGER_NAMES[m[1] - 1];
      head = J[f][m[2] - 1];
      tail = J[f][+m[2]];
      bone = f + (m[2] === '1' ? 1 : 2);
    } else if (name.startsWith('metacarpal')) {
      // The bones of the palm: from where they start in MakeHuman's hand to
      // the game's knuckle of their finger.
      head = toGame(b.h);
      tail = J[FINGER_NAMES[+name[10]]][0];
      bone = 'hand';
    } else if (name === 'lowerarm02.R') {
      // (Its head is up the arm: the stub of forearm, straight up into the cuff.)
      head = FOREARM_UP.clone().multiplyScalar(b.h.length() * s);
      tail = new THREE.Vector3();
      bone = 'fore';
    } else {
      head = new THREE.Vector3();
      tail = toGame(b.t);
      bone = 'hand';
    }
    const dm = toGame(b.t).sub(toGame(b.h));
    const lm = dm.length();
    dm.divideScalar(lm);
    const dg = tail.clone().sub(head);
    const lg = dg.length();
    dg.divideScalar(lg);
    return { h: b.h, head, dm, k: lg / lm, q: new THREE.Quaternion().setFromUnitVectors(dm, dg), bone };
  });

  const positions = new Float32Array(all * 3);
  const lower = fit[order.indexOf('lowerarm02.R')];
  const longer = FOREARM / (new THREE.Vector3(...D.elbow).length() * s) - 1;
  const bones = new Array(n);
  const part = new Uint8Array(n);
  const p = new THREE.Vector3(),
    v = new THREE.Vector3(),
    acc = new THREE.Vector3();
  // (The forearm, made as long as the game's from a little above the wrist up.)
  const place = (i, at) => {
    const up = at.dot(FOREARM_UP);
    if (up > 0) at.addScaledVector(FOREARM_UP, up * longer * smooth(0, 0.08, up));
    at.toArray(positions, i * 3);
  };
  for (let i = n; i < all; i++) {
    toGame(v.set(raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]).divideScalar(D.steps).sub(lower.h), v);
    v.addScaledVector(lower.dm, (lower.k - 1) * v.dot(lower.dm));
    place(i, v.applyQuaternion(lower.q).add(lower.head));
  }
  for (let i = 0; i < n; i++) {
    p.set(raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]).divideScalar(D.steps);
    acc.set(0, 0, 0);
    let total = 0;
    const w = {};
    for (let k = 0; k < 4; k++) {
      const wk = skin[i * 8 + k * 2 + 1] / 255;
      if (!wk) continue;
      const f = fit[skin[i * 8 + k * 2]];
      // Into the game's frame and size about the bone's head, stretched along
      // the bone to the game's length, turned onto the game's bone.
      toGame(v.copy(p).sub(f.h), v);
      v.addScaledVector(f.dm, (f.k - 1) * v.dot(f.dm));
      v.applyQuaternion(f.q).add(f.head);
      acc.addScaledVector(v, wk);
      total += wk;
      w[f.bone] = (w[f.bone] || 0) + wk;
    }
    acc.divideScalar(total);
    place(i, acc);
    bones[i] = Object.entries(w)
      .map(([name, x]) => [name, x / total])
      .sort((a, b) => b[1] - a[1]);
    // The finger it is mostly of (for the shade between fingers), else the palm.
    const fw = FINGER_NAMES.map((f) => (w[f + 1] || 0) + (w[f + 2] || 0));
    const best = fw.indexOf(Math.max(...fw));
    part[i] = fw[best] / total > 0.5 ? best + 1 : 0;
  }

  // (The hand and the forearm face as one: no seam where they meet.)
  const normals = facing(positions, index, all);
  const hand = index.slice(0, D.triangles * 3),
    fore = index.slice(D.triangles * 3);
  cached = { count: n, positions: positions.slice(0, n * 3), normals: normals.slice(0, n * 3), index: hand, bones, part, scale: s };
  // The forearm: its own vertices, and the hand's that its triangles use.
  const slot = new Map();
  const at = [];
  for (const i of fore) if (!slot.has(i)) slot.set(i, at.push(i) - 1);
  const pick = (src) => Float32Array.from({ length: at.length * 3 }, (_, k) => src[at[(k / 3) | 0] * 3 + (k % 3)]);
  cached.arm = { positions: pick(positions), normals: pick(normals), index: Uint16Array.from(fore, (i) => slot.get(i)), shared: at.map((i) => (i < n ? i : -1)), long: FOREARM, up: FOREARM_UP };
  cached.painted = layOut(cached, J);
  return cached;
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Where each vertex lies in the hand's picture (soldierMaterials.js soldierHand
// has the layout): the palm and back wrapped round into one piece, each finger
// a strip. A vertex on the edge of two pieces, or where a piece closes on
// itself, is there twice.
function layOut(m, J) {
  const P = m.positions;
  const q = new THREE.Vector3(),
    d = new THREE.Vector3();
  // Round the hand: 0 the little finger's edge, 0.25 the palm, 0.5 the thumb's edge, 0.75 the back.
  const palm = (i) => {
    const y = P[i * 3 + 1];
    const k = smooth(0.0, -0.05, y);
    const a = Math.atan2((P[i * 3] + 0.004 * k) / (0.019 - 0.005 * k), -(P[i * 3 + 2] - 0.006 * k) / (0.027 + 0.013 * k));
    return [0.5 + a / (2 * Math.PI), Math.min(1, Math.max(0, (-y / 0.0925 + 0.5) / 1.5))];
  };
  // Round a finger from the middle of its pad (0.5: the nail), and along it.
  const finger = (f, i) => {
    const K = J[FINGER_NAMES[f]];
    const marks = [0.19, 0.52, 0.76, 0.94];
    q.fromArray(P, i * 3);
    let b = 0;
    for (let k = 1; k < 3; k++) if (d.copy(K[k + 1]).sub(K[k]).normalize().dot(_w.copy(q).sub(K[k])) > 0) b = k;
    d.copy(K[b + 1]).sub(K[b]);
    const L = d.length();
    d.divideScalar(L);
    const t = q.sub(K[b]).dot(d) / L;
    q.addScaledVector(d, -t * L);
    // (The nail faces out of the back of the finger; the thumb's forward and out.)
    _n.set(f ? 1 : 0.5, 0, f ? 0 : -0.85);
    _n.addScaledVector(d, -_n.dot(d)).normalize();
    _w.crossVectors(d, _n);
    return [0.5 + Math.atan2(q.dot(_w), q.dot(_n)) / (2 * Math.PI), Math.min(1, Math.max(0, marks[b] + (marks[b + 1] - marks[b]) * t))];
  };
  const from = [],
    uv = [],
    index = [];
  const slot = new Map();
  for (let t = 0; t < m.index.length; t += 3) {
    const c = [m.index[t], m.index[t + 1], m.index[t + 2]];
    const parts = c.map((i) => m.part[i]);
    const part = parts[1] === parts[2] ? parts[1] : parts[0];
    const w = c.map((i) => (part ? finger(part - 1, i) : palm(i)));
    const wraps = Math.max(w[0][0], w[1][0], w[2][0]) - Math.min(w[0][0], w[1][0], w[2][0]) > 0.5;
    for (let k = 0; k < 3; k++) {
      let u = w[k][0];
      const over = wraps && u < 0.5;
      if (over) u = 1;
      const key = c[k] * 16 + part * 2 + (over ? 1 : 0);
      let s = slot.get(key);
      if (s === undefined) {
        slot.set(key, (s = from.push(c[k]) - 1));
        uv.push(part ? 0.5 + 0.1 * (part - 1 + 0.01 + 0.98 * u) : 0.01 + 0.48 * u, 0.005 + 0.99 * w[k][1]);
      }
      index.push(s);
    }
  }
  return { from: Uint16Array.from(from), uv: Float32Array.from(uv), index: Uint16Array.from(index) };
}
const _n = new THREE.Vector3(),
  _w = new THREE.Vector3();
