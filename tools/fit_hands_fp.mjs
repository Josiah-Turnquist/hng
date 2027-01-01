// Fits the player's own hands to the parts of each weapon that they work (the
// bolt and cocking handles, magazines, slides, feed covers, clips) and writes
// how they lie on them to src/actors/handHoldsFP.js: run it again when one of
// those parts, or the hand's own shape, changes.
//
//   node tools/fit_hands_fp.mjs              all weapons
//   node tools/fit_hands_fp.mjs kar98k mp40  only these, the others kept
//   JOBS=bolt,mag node tools/fit_hands_fp.mjs   only these jobs, the others kept
//
// For each job a few ways a person might take hold of the part are tried
// (WAYS). From each, the hand is moved and turned a little and its fingers bent
// until they lie on the part (gunShape.mjs) and nothing of it is in the gun, all
// the way the part travels, with the wrist not bent too far for the forearm as
// it comes into the player's view (viewmodel.js AT_WORK). The best way is kept.
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { gunShape, handTriangles } from './gunShape.mjs';
import { ownArms, WEAPON_IDS } from './fp_scene.mjs';
import { handMesh } from '../src/actors/handMesh.js';
import { HAND_JOINTS, THUMB, thumbRotations } from '../src/actors/soldierRig.js';
import { handAngles, handFaults } from './hand_check.mjs';
import { armIK, FITTED } from '../src/actors/soldierFP.js';
import { ARMS, HANGS, jobOf, workPoint, workPose } from '../src/weapons/viewmodel.js';
import { weaponInfo } from '../src/actors/soldierArms.js';
import { loadOf, coverTurn } from '../src/actors/soldierReload.js';
import { kindOf } from './pose_check.mjs';
import { HOLDS_FP } from '../src/actors/handHoldsFP.js';
import { CRANE } from '../src/weapons/models/rounds.js';

const FOUR = ['index', 'middle', 'ring', 'pinky'];
const mm = 1000;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const M = handMesh();
// The skin by finger: x, y, z, the weights of its two bones, and whether it is the inner side of the last part.
const SKIN = {};
{
  const part = ['palm', 'thumb', ...FOUR];
  for (const f of ['thumb', ...FOUR]) {
    const v = [];
    for (let i = 0; i < M.count; i++) {
      let w1 = 0,
        w2 = 0,
        all = 0;
      for (const [n, x] of M.bones[i]) {
        if (n === f + 1) w1 += x;
        else if (n === f + 2) w2 += x;
        all += x;
      }
      const own = part[M.part[i]] === f;
      if (!own && (w1 + w2) / all < 0.35) continue;
      const [x, y, z] = M.positions.subarray(i * 3, i * 3 + 3);
      const inner = f === 'thumb' ? M.normals[i * 3] * -0.5 + M.normals[i * 3 + 2] * 0.85 > 0.3 : M.normals[i * 3] < -0.4;
      v.push(x, y, z, w1 / all, w2 / all, own && inner ? (y < HAND_JOINTS[f][2][1] + 0.002 ? 2 : 1) : 0);
    }
    SKIN[f] = Float64Array.from(v);
  }
  const v = [];
  for (let i = 0; i < M.count; i++) {
    if (M.part[i]) continue;
    let arm = 0;
    for (const [n, w] of M.bones[i]) if (n === 'fore') arm += w;
    if (arm > 0.2) continue;
    const [x, y, z] = M.positions.subarray(i * 3, i * 3 + 3);
    v.push(x, y, z, M.normals[i * 3] < -0.5 && y < -0.03 ? 1 : 0);
  }
  SKIN.palm = Float64Array.from(v);
}
const _m = new THREE.Matrix4(),
  _q1 = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion();
const rows = (q) => {
  const e = _m.makeRotationFromQuaternion(q).elements;
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
};
function fingerMats(a1, a2) {
  const c1 = Math.cos(a1),
    s1 = -Math.sin(a1),
    c2 = Math.cos(a2),
    s2 = -Math.sin(a2);
  return [
    [c1, -s1, 0, s1, c1, 0, 0, 0, 1],
    [c2, -s2, 0, s2, c2, 0, 0, 0, 1],
  ];
}
function thumbMats([off, across, bend]) {
  thumbRotations(1, off, across, bend, _q1, _q2);
  return [rows(_q1), rows(_q2)];
}
const _a = [0, 0, 0],
  _b = [0, 0, 0];
const mul = (R, x, y, z, o) => {
  o[0] = R[0] * x + R[1] * y + R[2] * z;
  o[1] = R[3] * x + R[4] * y + R[5] * z;
  o[2] = R[6] * x + R[7] * y + R[8] * z;
  return o;
};
// (Metres to a shape, over 0 outside it, also from outside its box.)
const dist = (S, x, y, z) => {
  let d = 0;
  if (x < S.lo[0]) d += S.lo[0] - x;
  else if (x > S.hi[0]) d += x - S.hi[0];
  if (y < S.lo[1]) d += S.lo[1] - y;
  else if (y > S.hi[1]) d += y - S.hi[1];
  if (z < S.lo[2]) d += S.lo[2] - z;
  else if (z > S.hi[2]) d += z - S.hi[2];
  return d > 0 ? d + Math.max(0, S.at(x, y, z)) : S.at(x, y, z);
};
// How a finger (or the palm, R null) lies: deep: the deepest in the part or the
// gun (mm), gap: the nearest its inner side comes to the part, off: the average.
const touch = { deep: 0, gap: 0, off: 0 };
function lay(name, R, X, J) {
  const S = SKIN[name];
  let deep = 0,
    gap = 99,
    off = 0,
    n = 0;
  const palm = !R;
  const step = palm ? 4 : 6;
  const J0 = palm ? null : HAND_JOINTS[name][0],
    J1 = palm ? null : HAND_JOINTS[name][1];
  for (let i = 0; i < S.length; i += step) {
    const x = S[i],
      y = S[i + 1],
      z = S[i + 2];
    let px = x,
      py = y,
      pz = z,
      inner;
    if (palm) inner = S[i + 3];
    else {
      const w1 = S[i + 3],
        w2 = S[i + 4],
        w0 = 1 - w1 - w2;
      mul(R[0], x - J0[0], y - J0[1], z - J0[2], _a);
      px = w0 * x + w1 * (_a[0] + J0[0]);
      py = w0 * y + w1 * (_a[1] + J0[1]);
      pz = w0 * z + w1 * (_a[2] + J0[2]);
      if (w2 > 0) {
        mul(R[1], x - J1[0], y - J1[1], z - J1[2], _b);
        mul(R[0], _b[0] + J1[0] - J0[0], _b[1] + J1[1] - J0[1], _b[2] + J1[2] - J0[2], _a);
        px += w2 * (_a[0] + J0[0]);
        py += w2 * (_a[1] + J0[1]);
        pz += w2 * (_a[2] + J0[2]);
      }
      inner = S[i + 5];
    }
    const gx = X[0] * px + X[1] * py + X[2] * pz + X[3],
      gy = X[4] * px + X[5] * py + X[6] * pz + X[7],
      gz = X[8] * px + X[9] * py + X[10] * pz + X[11];
    const d = dist(J.part, gx, gy, gz) * mm;
    if (-d > deep) deep = -d;
    if (J.gun) for (const D of J.moves) {
      // (Moved along with the part, or turned with it about its hinge: a cover.)
      const e = (D.turn ? J.gun.at(gx, D.y + (gy - D.y) * D.c + (gz - D.z) * D.s, D.z - (gy - D.y) * D.s + (gz - D.z) * D.c) : J.gun.at(gx + D[0], gy + D[1], gz + D[2])) * mm;
      if (-e > deep) deep = -e;
    }
    if (inner) {
      // (The place it is to be held at, where the part is longer than that.)
      const N = J.nearOf?.[name] || J.near;
      const far = N ? Math.max(0, Math.hypot(gx - N.x, gy - N.y, gz - N.z) * mm - (J.nearOf?.[name] ? 9 : J.reach)) : 0;
      const g = Math.max(0, d) + far;
      if (g < gap) gap = g;
      off += Math.min(15, g);
      n++;
    }
  }
  touch.deep = deep;
  touch.gap = gap;
  touch.off = n ? off / n : 0;
  return touch;
}
const over = (x, a) => (x > a ? (x - a) * (x - a) : 0);
function climb(p, steps, cost, rounds = 5) {
  p = [...p];
  let best = cost(p);
  const s = [...steps];
  for (let r = 0; r < rounds; ) {
    let better = false;
    for (let k = 0; k < p.length; k++)
      for (const g of [1, -1]) {
        const was = p[k];
        p[k] = was + g * s[k];
        const c = cost(p);
        if (c < best - 1e-9) {
          best = c;
          better = true;
          break;
        }
        p[k] = was;
      }
    if (!better) {
      for (let k = 0; k < s.length; k++) s[k] /= 2;
      r++;
    }
  }
  return { p, cost: best };
}
const near2 = (gap) => Math.min(gap, 14) ** 2;
// A finger's cost: deep in anything much, off the part as much as it matters
// (w), and else relaxed: a little bent.
let now0 = null; // (the fingers as they are being fitted)
function fingerCost(f, [a1, a2], X, J) {
  if (a1 < -0.1 || a1 > 1.6 || a2 < 0.1 || a2 > 1.9) return 1e6;
  const t = lay(f, fingerMats(a1, a2), X, J);
  const w = J.hold[f];
  const claw = a2 - (0.35 + 1.0 * a1);
  // (Seen from outside: no finger stretched out beside bent ones, nor hooked up
  // tight, which the thumb would have to go through on the way there.)
  const by = J.seen && f !== 'index' ? now0[FOUR[FOUR.indexOf(f) - 1]] : null;
  const even = J.seen ? 60 * over(a2, 1.35) + (by ? 40 * over(Math.abs(a1 + a2 - by[0] - by[1]), 0.35) : 0) : 0;
  // (A knob is pulled with bent fingers, not with a flat hand laid beside it.)
  const bent = J.fist ? 90 * over(J.fist - a1 - a2, 0) : 0;
  // (The first finger round a magazine with the others, not pointing up along it.)
  const point = J.round && f === 'index' ? 60 * over(J.round - a1 - a2, 0) : 0;
  // (A finger with nothing to hold is half closed, not held out stiff.)
  const easy = J.easy?.[f] ? 45 * over(J.easy[f] - a1 - a2, 0) : 0;
  return easy + point + bent + even + 6 * over(t.deep, 1.2) + w * (1.3 * near2(t.gap) + 1.5 * t.off) + 6 * claw * claw + (1 - w) * 25 * (a1 - (J.easy?.[f] && J.knuckle ? 0.47 * J.easy[f] : 0.45)) ** 2;
}
function line(name, [R1, R2]) {
  const J = HAND_JOINTS[name];
  const e = mul(R1, J[1][0] - J[0][0], J[1][1] - J[0][1], J[1][2] - J[0][2], [0, 0, 0]).map((x, k) => x + J[0][k]);
  const t = mul(R1, ...mul(R2, J[3][0] - J[1][0], J[3][1] - J[1][1], J[3][2] - J[1][2], [0, 0, 0]), [0, 0, 0]).map((x, k) => x + e[k]);
  const at = [];
  for (let i = 1; i <= 3; i++) at.push(J[0].map((x, k) => x + ((e[k] - x) * i) / 3));
  for (let i = 1; i <= 4; i++) at.push(e.map((x, k) => x + ((t[k] - x) * i) / 4));
  return at;
}
// How far (mm) the thumb lies in the palm and the fingers, as tools/hand_check.mjs measures it.
let strict = null; // (looked at last: the fingers as they lie then)
const turned = ([a1, a2]) => [a1, a2].map((a) => new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), -a));
function thumbIn(p) {
  const t = [new THREE.Quaternion(), new THREE.Quaternion()];
  thumbRotations(1, ...p, t[0], t[1]);
  let c = 0;
  for (const [kind, , x] of handFaults(handAngles((f, i) => (f === 'thumb' ? t : strict[f])[i], 1))) if (kind.startsWith('thumb')) c += (x + 0.5) ** 2;
  return c;
}
const BOX = [THUMB.off, THUMB.across, THUMB.bend];
function thumbCost(p, X, J, lines) {
  if (J.seen && p[1] > 0.12) return 1e6;
  for (let i = 0; i < 3; i++) if (p[i] < BOX[i][0] || p[i] > BOX[i][1]) return 1e6;
  const m = thumbMats(p);
  const t = lay('thumb', m, X, J);
  const L = line('thumb', m);
  let apart = 1,
    palm = 0;
  for (const a of L.slice(1)) for (const b of lines) apart = Math.min(apart, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  for (const [x, y, z] of L.slice(3)) if (z > -0.026 && y > -0.088) palm = Math.max(palm, x * mm + 22);
  const w = J.hold.thumb;
  // (J.whole: how deep a thin thing may go into the thumb, seen from its other side.)
  return (strict ? 60 * thumbIn(p) : 0) + (J.whole != null ? 60 * over(t.deep, J.whole) : 6 * over(t.deep, 1.2)) + w * (1.2 * near2(t.gap) + 1.2 * t.off) + 4 * over(17, apart * mm) + 6 * over(palm, 0) + 8 * p[2] * p[2] + 4 * p[1] * p[1] + (1 - w) * 6 * (p[0] - 0.15) ** 2;
}

// The hand taken as [shift x, y, z (mm), turned about x, y, z (rad)] from a way of holding.
const _e = new THREE.Euler();
function placed(W, s) {
  const q = W.q.clone().multiply(_q1.setFromEuler(_e.set(s[3], s[4] * W.side, s[5] * W.side)));
  const p = V(W.at[0] * W.side, W.at[1], W.at[2]).addScaledVector(V(W.side, 0, 0), -s[0] / mm).add(V(0, -s[1] / mm, -s[2] / mm)).applyQuaternion(q).negate().add(W.c);
  const R = rows(q);
  const X = [R[0] * W.side, R[1], R[2], p.x, R[3] * W.side, R[4], R[5], p.y, R[6] * W.side, R[7], R[8], p.z];
  return { q: q, p, X };
}
// How badly the wrist bends and the forearm lies in the gun, in the player's view.
const _S = V(0, 0, 0),
  _E = V(0, 0, 0);
function armCost(H, W, J) {
  // (Another man's: his arm comes to it as soldierReload.js has it, so his hand
  // stays turned much as that puts it.)
  if (J.seen) return { c: J.seen * W.q.angleTo(H.q) ** 2, wrist: 0 };
  const w = H.p.clone().applyQuaternion(J.G.q).add(J.G.p);
  armIK(J.shoulder, w, J.pole, _S, _E);
  const arm = w.clone().sub(_E).normalize();
  const f = V(0, -1, 0).applyQuaternion(H.q).applyQuaternion(J.G.q);
  const a = (Math.acos(Math.max(-1, Math.min(1, arm.dot(f)))) * 180) / Math.PI;
  let c = 0.0035 * a * a + 0.05 * over(a, 45);
  // (How far it is turned about itself: the palm of a hand held out in front
  // faces up, in or down, never out.)
  const out = V(-W.side, 0, 0).applyQuaternion(H.q).applyQuaternion(J.G.q).x * W.side;
  c += 60 * over(out, 0.35);
  // (A bolt's handle is taken from above or beside, not from under with an open palm to him.)
  if (J.down) c += 60 * over(V(-W.side, 0, 0).applyQuaternion(H.q).applyQuaternion(J.G.q).y, 0);
  if (J.gun) {
    const back = arm.negate().applyQuaternion(J.G.q.clone().invert());
    for (const d of [0.035, 0.07, 0.11, 0.16, 0.21]) {
      const r = 27 + d * 60;
      const P = H.p.clone().addScaledVector(back, d);
      for (const D of J.moves) if (!D.turn) c += 0.5 * over(r - J.gunFar(P.x + D[0], P.y + D[1], P.z + D[2]) * mm, 0);
    }
  }
  return { c, wrist: a };
}
function fit(W, J) {
  const start = { index: [0.6, 0.9], middle: [0.6, 0.9], ring: [0.6, 0.9], pinky: [0.6, 0.9], thumb: [0.2, -0.1, 0.2] };
  let now = structuredClone(start);
  const fingersOf = (X, rounds, wide) => {
    let c = 0;
    const lines = [];
    now0 = now;
    for (const f of FOUR) {
      let best = climb(now[f], [0.15, 0.15], (q) => fingerCost(f, q, X, J), rounds);
      if (wide) for (const a of [[0.1, 0.3], [0.4, 1.2], [0.9, 0.6], [1.2, 1.4]]) {
        const r = climb(a, [0.15, 0.15], (q) => fingerCost(f, q, X, J), rounds);
        if (r.cost < best.cost) best = r;
      }
      now[f] = best.p;
      c += best.cost;
      lines.push(...line(f, fingerMats(...best.p)));
    }
    let best = climb(now.thumb, [0.15, 0.15, 0.15], (q) => thumbCost(q, X, J, lines), rounds);
    if (wide) for (const a of [[0, -0.5, 0.1], [0.5, -0.3, 0.3], [0.5, 0.2, 0.3], [0, 0.1, 0]]) {
      const r = climb(a, [0.15, 0.15, 0.15], (q) => thumbCost(q, X, J, lines), rounds);
      if (r.cost < best.cost) best = r;
    }
    now.thumb = best.p;
    return c + best.cost;
  };
  const cost = (s) => {
    if (Math.hypot(s[0], s[1], s[2]) > 70 || Math.max(Math.abs(s[3]), Math.abs(s[4]), Math.abs(s[5])) > 0.8) return 1e6;
    const H = placed(W, s);
    const p = lay('palm', null, H.X, J);
    let c = 6 * over(p.deep, 1.5) + J.hold.palm * (near2(p.gap) + 1.5 * p.off) + armCost(H, W, J).c;
    c += (J.seen ? 0.03 : 0.002) * (s[0] * s[0] + s[1] * s[1] + s[2] * s[2]) + 4 * (s[3] ** 2 + s[4] ** 2 + s[5] ** 2);
    return c + fingersOf(H.X, 1, false);
  };
  // (First out along the way the palm faces, until it is clear.)
  let s0 = [0, 0, 0, 0, 0, 0];
  let best = Infinity;
  for (const x of [-10, 0, 10, 20, 32]) {
    now = structuredClone(start);
    const c = cost([x, 0, 0, 0, 0, 0]);
    if (c < best) (best = c), (s0 = [x, 0, 0, 0, 0, 0]);
  }
  now = structuredClone(start);
  let r = climb(s0, [8, 8, 8, 0.2, 0.2, 0.2], cost, 4);
  const H = placed(W, r.p);
  fingersOf(H.X, 4, true);
  r = climb(r.p, [2, 2, 2, 0.06, 0.06, 0.06], cost, 2);
  const H2 = placed(W, r.p);
  fingersOf(H2.X, 5, true);
  strict = Object.fromEntries(FOUR.map((f) => [f, turned(now[f])]));
  const c = fingersOf(H2.X, 5, true);
  strict = null;
  const rep = {};
  for (const f of ['palm', ...FOUR, 'thumb']) {
    const t = lay(f, f === 'palm' ? null : f === 'thumb' ? thumbMats(now.thumb) : fingerMats(...now[f]), H2.X, J);
    rep[f] = `${t.deep.toFixed(1)}/${Math.min(99, t.gap).toFixed(0)}`;
  }
  const A = armCost(H2, W, J);
  const t = lay('palm', null, H2.X, J);
  return { q: H2.q, p: H2.p, fingers: structuredClone(now), cost: c + A.c + 6 * over(t.deep, 1.5) + J.hold.palm * near2(t.gap), wrist: A.wrist, rep, way: W.name, side: W.side };
}

// ---------------------------------------------------------------------------
// The ways to take hold of a part: n the way the palm faces, f the way the
// fingers point (gun space), at: what of the hand is at c (its own frame).
const PALM = [-0.021, -0.078, 0],
  CROOK = [-0.026, -0.125, -0.008],
  THUMB_TIP = [-0.034, -0.105, -0.048];
function way(name, side, n, f, at, c) {
  n = V(...n).normalize();
  f = V(...f);
  f.addScaledVector(n, -f.dot(n)).normalize();
  const X = n.clone().multiplyScalar(-side),
    Y = f.clone().negate(),
    Z = V(0, 0, 0).crossVectors(X, Y);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
  return { name, side, q, at, c: c.clone() };
}
const handleWays = (s, c) => [
  way('over', s, [0, -1, 0], [-0.2 * s, 0, -1], CROOK, c),
  way('over, across', s, [0, -1, 0.1], [-0.7 * s, 0, -0.75], CROOK, c),
  way('beside', s, [-s, 0, 0], [0, 0.3, -1], CROOK, c),
  way('beside, down', s, [-0.7 * s, -0.7, 0], [0, 0, -1], CROOK, c),
  way('under', s, [-0.3 * s, 1, 0], [-0.2 * s, 0.3, -1], CROOK, c),
];

const own = await ownArms();
const gunMats = own.vm.mats;
function boxOf(part) {
  // (The part's box in gun space, the gun at the origin.)
  return new THREE.Box3().setFromObject(part);
}
const root0 = (gun) => gun.root;
// A loose thing's triangles where it stands (gun space).
function trianglesOf(o) {
  const g = o.children[0].geometry,
    at = g.attributes.position,
    out = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) V(0, 0, 0).fromBufferAttribute(at, i).add(o.userData.home).toArray(out, i * 3);
  return out;
}
// Weapons whose plain holds (handHolds.js) do not fit them in his own view: 1 the right hand, -1 the left.
// (And the binoculars, grenades, kits and the wrench, below.)
const HELD = { mp40: [-1], m1a1_carbine: [1], panzerfaust60: [1, -1], m3_greasegun: [-1], pps43: [-1, 1], ppsh41: [-1], mp34: [-1], beretta_1934: [1], korovin_tk: [1] };
// How dear it is to turn another man's hand on the magazine (magSeen) from how his
// arm comes to it, or less where the hand finds no hold that way.
const TURNED = { m1_carbine: 250, m1a1_carbine: 500, m2_carbine: 250, ppsh41: 6000, ppd40: 6000, korovin_tk: 6000 };
// And from where on it (m, gun space) the fit starts.
const SHIFT = { ppsh41: [0, -0.006, 0.015], ppd40: [0, -0.006, 0.015] };
function fitWeapon(id) {
  const { vm } = own;
  // The gun as it is held, for the shooting hand, then set at the origin with its parts at rest.
  own.play(id, () => {}, ['hold']);
  const def = vm.def,
    gun = vm.gun;
  vm.fpArms.root.updateMatrixWorld(true);
  // (Where it is in his view at the hip.)
  const hip = { q: root0(gun).quaternion.clone(), p: root0(gun).position.clone().sub(own.cam.position) };
  const inGun = new THREE.Matrix4().copy(gun.root.matrixWorld).invert();
  const short = def.type === 'pistol' || def.type === 'revolver' || def.type === 'grenade';
  const holding = short ? { [-1]: handTriangles(vm.fpArms.bones, 1, inGun), [1]: handTriangles(vm.fpArms.bones, -1, inGun) } : null;
  const root = gun.root;
  const keep = root.parent;
  keep.remove(root);
  root.position.set(0, 0, 0);
  root.quaternion.identity();
  // (What he loads it with is looked at by itself.)
  const loose = gun.loose;
  if (loose) root.remove(loose.root);
  const reset = () => {
    if (loose) for (const p of Object.values(loose.items)) p.position.copy(p.userData.home), p.quaternion.identity(), p.scale.set(1, 1, 1);
    for (const [n, r] of Object.entries(vm.rest)) gun.parts[n].position.copy(r.p), gun.parts[n].quaternion.copy(r.q), (gun.parts[n].visible = true);
    root.updateMatrixWorld(true);
  };
  reset();
  const A = gun.anchors,
    P = gun.parts,
    meta = gun.meta || {};
  const out = {};
  const leftFore = vm.fpArms.info.leftGrip === 'fore';
  const jobs = new Set(['boltUp', 'charge', 'boltRelease', 'magOut', 'coverOpen', 'clip', 'clipIn'].map((s) => jobOf(s, gun, def)).filter(Boolean));
  if (def.feed !== 'stripper' && def.feed !== 'enbloc') jobs.delete('clip');
  if (loose) for (const s of Object.keys(loose.steps)) for (let u = 0; u < 1; u += 0.05) if (jobOf(s, gun, def, false, u)) jobs.add(jobOf(s, gun, def, false, u));
  jobs.delete('loadBolt');
  if (def.type === 'pistol' && def.feed === 'box') jobs.add('slide');
  const kit = def.type === 'firstaid' || def.type === 'medkit';
  for (const s of kit || def.type === 'grenade' || def.type === 'wrench' ? [1] : def.type === 'binoculars' ? [1, -1] : HELD[id] || []) jobs.add(s > 0 ? 'hold' : 'holdL');
  if (kit) jobs.add('touch');
  if (def.type === 'grenade' && A.pin) jobs.add('pin');
  if (def.scopeReturn) jobs.add('scope');
  if (P.mag && jobs.size) jobs.add('magSeen');
  const only = process.env.JOBS?.split(',');
  for (const job of jobs) {
    const key = FITTED[job] || job;
    if (key in out) continue;
    if (only && !only.includes(key)) continue;
    reset();
    const J = { hold: {}, moves: [[0, 0, 0]] };
    let part = null,
      ways = [];
    const throwD = meta.boltThrow ?? 0.06;
    const holds = key === 'hold' || key === 'holdL' || key === 'touch';
    const c = holds || key === 'pin' || key === 'magSeen' ? V(0, 0, 0) : workPoint(job, gun, def, V(0, 0, 0));
    let lifts = [0];
    if (key === 'touch') {
      // The fingertips on the face of the kit, from the lower left.
      J.hold = { index: 1, middle: 1, ring: 0.7, pinky: 0.2, thumb: 0.2, palm: 0 };
      J.near = A.work;
      // (It goes round on it: viewmodel.js.)
      J.moves = [0, 1, 2, 3, 4].map((i) => (i ? [0.016 * Math.cos(i * 1.571), 0.01 * Math.sin(i * 1.571), 0.003] : [0, 0, 0]));
      J.reach = 22;
      const tips = [-0.012, -0.165, -0.005];
      ways = [way('on its face', -1, [0.2, 0.2, -1], [0.8, 0.6, -0.3], tips, A.work), way('on its face, from below', -1, [0, 0.3, -1], [0.3, 1, -0.2], tips, A.work), way('on its face, across', -1, [0.2, 0, -1], [1, 0.2, -0.2], tips, A.work)];
    } else if (holds) {
      const s = key === 'hold' ? 1 : -1;
      const g = s > 0 ? A.gripR : A.gripL;
      J.hold = { index: 0.9, middle: 1, ring: 1, pinky: 0.8, thumb: 1, palm: 0.9 };
      J.near = g;
      J.reach = 70;
      const R = [-0.04, -0.078, 0];
      const D = def.type === 'binoculars';
      if (id === 'ppsh41') J.near = V(-0.031, -0.15, -0.15);
      if (id === 'mp34') J.reach = 90;
      if (s > 0 && (id === 'm1a1_carbine' || id === 'pps43' || short)) J.nearOf = { index: A.trigger };
      ways = id === 'ppsh41'
        ? [way('against the drum', s, [1, 0.2, 0], [0, 0.35, -1], R, J.near), way('against the drum, lower', s, [0.8, 0.6, 0], [0.1, 0.2, -1], R, V(-0.02, -0.2, -0.14)), way('against the drum, from below', s, [1, 0.3, 0], [0, 1, -0.5], R, J.near)]
        : D
        ? [way('round it', s, [-s, -0.1, 0.1], [0, 0.6, -0.8], R, g), way('round it, over', s, [-0.8 * s, -0.5, 0], [-0.3 * s, 0.7, -0.6], R, g), way('round it, from below', s, [-0.9 * s, 0.4, 0], [0, 0.4, -0.9], R, g)]
        : def.type === 'wrench'
        ? [-0.8, -0.4, 0, 0.4, 0.8].map((t, i) => way(`in the fist ${i}`, s, [-Math.cos(t), 0, -Math.sin(t)], [Math.sin(t), 0, -Math.cos(t)], R, g))
        : kit
        ? [way('its edge in the fist', 1, [-1, 0, 0], [0, 0, -1], R, g), way('its edge, the thumb in front', 1, [-0.8, 0.2, -0.6], [-0.7, 0.2, -0.7], R, g), way('its edge, from below', 1, [-0.8, 0.6, 0], [-0.3, 0.3, -1], R, g), way('its edge, the thumb in front, higher', 1, [-0.9, 0, -0.4], [-0.4, 0.5, -0.8], R, g)]
        : id === 'panzerfaust60'
          ? [way('from below', s, [-0.3 * s, 1, 0], [-0.9 * s, 0.1, -0.4], R, V(0, 0, g.z)), way('from below, beside', s, [-0.8 * s, 0.6, 0], [-0.3 * s, 0.5, -0.8], R, V(0, 0, g.z)), way('from below, along', s, [-0.5 * s, 1, 0], [-0.4 * s, 0.1, -0.9], R, V(0, 0, g.z))]
          : id === 'm1a1_carbine'
          // (Below the hinge of the wire stock, whose bars ran through the hand behind the grip.)
          ? [-0.02, -0.028, -0.036].flatMap((d) => [[0, 0.25], [0.3, 0.45], [0.5, 0.45], [0.3, 0.1]].map(([in_, up]) => way(`below the hinge ${d} ${in_} ${up}`, s, [-1, 0, -in_], [-in_, up, -1], R, g.clone().add(V(0, d, -d * 0.45)))))
          : [way('in the fist', s, [-s, 0, 0], [0, 0, -1], R, g), way('in the fist, slanting', s, [-s, 0, 0], [0, 0.5, -0.9], R, g), way('in the fist, from behind', s, [-0.8 * s, 0, -0.6], [-0.6 * s, 0, -0.8], R, g)];
    } else if (key === 'pin') {
      // The ring (or the cord, or the lever) between his thumb and finger.
      J.hold = { index: 1, middle: 0.4, ring: 0, pinky: 0, thumb: 1, palm: 0 };
      J.near = A.pin;
      J.reach = 9;
      const TIP = [-0.03, -0.128, -0.03];
      ways = [way('from the left', -1, [0.3, -0.3, -0.8], [1, 0.2, -0.3], TIP, A.pin), way('from the left, over it', -1, [0.3, -0.9, -0.3], [0.8, -0.2, -0.6], TIP, A.pin), way('from below', -1, [0.7, 0.2, -0.7], [0.5, 0.8, -0.3], TIP, A.pin), way('from the front', -1, [0.8, -0.2, 0.5], [0.6, 0, -0.8], TIP, A.pin)];
    } else if (key === 'scope') {
      // Round the scope near its eyepiece, from the right.
      const at = V(A.scopeEye.x, A.scopeEye.y, A.scopeEye.z - 0.085);
      J.hold = { index: 1, middle: 1, ring: 0.6, pinky: 0.2, thumb: 0.9, palm: 0.2 };
      J.near = at;
      J.reach = 30;
      ways = [way('over it', 1, [0, -1, 0], [-1, 0, -0.3], CROOK, at), way('over it, slanting', 1, [-0.4, -0.9, 0], [-0.6, 0, -0.8], CROOK, at), way('beside it', 1, [-1, 0, 0], [0, 0.3, -1], CROOK, at)];
    } else if (key === 'bolt') {
      part = 'bolt';
      J.hold = { index: 1, middle: 1, ring: 0.3, pinky: 0, thumb: 0.7, palm: 0 };
      J.moves = [[0, 0, 0]];
      lifts = [0, 1];
    } else if (key === 'charge') {
      part = P.opRod ? 'opRod' : 'bolt';
      // (A handle that is no part of the bolt drawn: it stays, and the hand with it.)
      if (!boxOf(P[part]).expandByScalar(0.006).containsPoint(A.chargingHandle)) part = null;
      J.hold = { index: 1, middle: 1, ring: 0.3, pinky: 0, thumb: 0.4, palm: 0 };
      const t = part === 'opRod' ? (meta.opRodThrow ?? throwD) : throwD;
      J.moves = part ? [0, 0.33, 0.67, 1].map((k) => [0, 0, t * k]) : [[0, 0, 0]];
      const s = A.chargingHandle.x < -0.01 ? -1 : 1;
      ways = handleWays(s, c);
      if (meta.belt) {
        // A machine gun's stiff bolt: the bent fingers hooked in front of its
        // handle, the palm to him.
        J.fist = 1.75;
        J.hold.ring = 0;
        ways = [way('hooked over it', s, [-0.5 * s, -0.5, 0.7], [-0.6 * s, -0.2, -0.8], CROOK, c), way('hooked beside it', s, [-0.8 * s, 0, 0.6], [-0.4 * s, 0.3, -0.9], CROOK, c), way('hooked under it', s, [-0.5 * s, 0.5, 0.7], [-0.6 * s, 0.3, -0.7], CROOK, c), way('hooked across', s, [-0.3 * s, -0.2, 0.9], [-1 * s, 0.1, -0.2], CROOK, c), ...ways];
      }
    } else if (key === 'slide') {
      part = 'bolt';
      const b = boxOf(P.bolt);
      const top = V(0, b.max.y, b.max.z - 0.022);
      J.hold = { index: 1, middle: 1, ring: 0.6, pinky: 0.2, thumb: 1, palm: 0.2 };
      J.moves = [0, 1].map((k) => [0, 0, throwD * k]);
      J.near = top;
      J.reach = 34;
      ways = [way('over the top', -1, [0.1, -1, 0], [1, 0, -0.25], [-0.03, -0.1, -0.01], top), way('over the top, slanting', -1, [0.1, -1, 0], [0.8, 0, -0.7], [-0.03, -0.1, -0.01], top), way('from the side', -1, [0.7, -0.7, 0], [0.5, 0.2, -0.8], [-0.03, -0.11, -0.02], top)];
    } else if (key === 'magSeen') {
      // The magazine in another soldier's hand, as others see him change it.
      const L = loadOf(weaponInfo(gun, kindOf(id)));
      const H = L?.carry?.find((k) => k[0] === 'mag')?.[3];
      if (!H) continue;
      part = 'mag';
      const w = H.plain || H;
      J.seen = TURNED[id] || 1200;
      // (A pistol's is short: by its foot, in front of the fingers that hold the grip.)
      J.hold = def.type === 'pistol' ? { index: 0.8, middle: 0.8, ring: 0.3, pinky: 0, thumb: 0.8, palm: 0.6 } : { index: 1, middle: 1, ring: 1, pinky: 0.8, thumb: 0.9, palm: 0.8 };
      const ax = V(...(meta.magAxis || [0, -1, 0]));
      if (meta.belt) ax.set(-1, -0.2, 0).normalize();
      J.moves = [0, 0.03, 0.08].map((d) => ax.clone().multiplyScalar(d).toArray());
      ways = [{ name: 'as it was', side: -1, q: w.q.clone(), at: PALM, c: V(-PALM[0], PALM[1], PALM[2]).applyQuaternion(w.q).add(w.p).add(V(...(SHIFT[id] || [0, 0, 0]))) }];
    } else if (key === 'mag') {
      part = 'mag';
      if (def.type !== 'pistol') J.round = /carbine/.test(id) ? 1.1 : 1.6;
      const b = boxOf(P.mag),
        m = b.getCenter(V(0, 0, 0)),
        s = b.getSize(V(0, 0, 0));
      J.hold = { index: 0.8, middle: 1, ring: 1, pinky: 0.7, thumb: 0.8, palm: 0.6 };
      const ax = V(...(meta.magAxis || [0, -1, 0]));
      J.moves = [0, 0.03, 0.08, 0.14].map((d) => ax.clone().multiplyScalar(d).toArray());
      if (def.type === 'pistol') {
        const base = V(0, b.min.y, m.z + (b.max.z - m.z) * 0.6);
        J.hold = { index: 0.6, middle: 0.8, ring: 0.8, pinky: 0.4, thumb: 0.4, palm: 0.8 };
        J.near = base;
        J.reach = 45;
        ways = [way('under its foot', -1, [0, 1, -0.2], [0.55, 0.1, -0.8], PALM, base), way('under its foot, across', -1, [0.1, 1, -0.2], [0.95, 0, -0.3], PALM, base), way('beside its foot', -1, [0.8, 0.6, 0], [0, 0.2, -1], PALM, base)];
      } else if (ax.y < -0.7 && !meta.belt && s.x < 0.06) {
        // A box under the gun: round its lower half from the left.
        const low = V(b.min.x, Math.max(b.min.y + 0.035, b.min.y + s.y * 0.5), m.z);
        // (Curved ones: where it is at that height.)
        const slope = (ax.z / -ax.y) * (P.mag.position.y - low.y);
        if (Math.abs(ax.z) > 0.01) low.z = P.mag.position.z + slope;
        J.near = low;
        J.reach = 60;
        ways = [way('round it from the left', -1, [1, 0, 0], [0, 0.1, -1], PALM, low), way('round it, from below', -1, [1, 0.2, 0], [0, 0.7, -1], PALM, low), way('round it from behind', -1, [0.75, 0, -0.65], [0.4, 0.2, -0.9], PALM, low), way('under it', -1, [0.2, 1, 0], [0.3, 0, -1], PALM, V(0, b.min.y, m.z))];
      } else if (ax.x < -0.7 && !meta.belt) {
        const end = V(b.min.x + 0.05, m.y, m.z);
        J.near = end;
        J.reach = 60;
        ways = [way('under it', -1, [0, 1, 0], [0.1, 0, -1], PALM, V(end.x, b.min.y, end.z)), way('round its end', -1, [1, 0.1, 0], [0, 0.2, -1], PALM, V(b.min.x, m.y, m.z)), way('under it, slanting', -1, [0.4, 0.9, 0], [0.4, 0, -1], PALM, V(end.x, b.min.y, end.z))];
      } else {
        // A drum, a pan or a box of belt.
        J.hold = { index: 0.8, middle: 1, ring: 1, pinky: 0.7, thumb: 0.6, palm: 0.5 };
        ways = [
          way('under it', -1, [0, 1, 0], [0.4, 0, -0.9], PALM, V(m.x, b.min.y, m.z)),
          way('against its side', -1, [1, 0, 0], [0, 0.1, -1], PALM, V(b.min.x, m.y, m.z)),
          way('under its edge', -1, [0.7, 0.7, 0], [0.1, 0.1, -1], PALM, V(b.min.x + 0.02, b.min.y + 0.02, m.z)),
          way('under it, from behind', -1, [0, 0.8, -0.6], [0.5, 0.4, -0.6], PALM, V(m.x, b.min.y + 0.03, b.max.z - 0.03)),
          way('its edge, from behind', -1, [0.7, 0, -0.7], [0.5, 0.1, -0.7], PALM, V(b.min.x + 0.03, m.y, b.max.z - 0.03)),
        ];
      }
    } else if (key === 'cover') {
      part = 'cover';
      const b = boxOf(P.cover);
      const o = P.cover.position,
        up = coverTurn(P.cover); // (hinged in front, or behind)
      const top = V(0.01, b.max.y - 0.006, up < 0 ? b.max.z - 0.03 : b.min.z + 0.035);
      J.moves = [[0, 0, 0], ...[0.35, 0.7, 1.2].map((a) => ({ turn: a, c: Math.cos(a), s: -up * Math.sin(a), y: o.y, z: o.z }))];
      // (His fingers over it and bent down its far side, the thumb down the near one.)
      J.fist = 1.3;
      J.hold = { index: 1, middle: 1, ring: 0.8, pinky: 0.5, thumb: 0.8, palm: 0.5 };
      J.near = top;
      J.reach = 45;
      const mid = top.clone().setY(b.max.y);
      ways = [way('grasped across', 1, [0, -1, 0], [-1, 0, -0.25], PALM, mid), way('grasped across, slanting', 1, [0, -1, 0], [-0.8, 0, -0.6], PALM, mid), way('grasped, from the right', 1, [-0.4, -0.9, 0], [-0.9, 0.2, -0.4], PALM, mid.clone().setX(0.02)), way('over it', 1, [0, -1, 0], [-0.7, 0, -0.7], [-0.022, -0.1, 0], top), way('over it, across', 1, [-0.1, -1, 0], [-1, 0, -0.1], [-0.022, -0.1, 0], top), way('beside it', 1, [-0.8, -0.6, 0], [-0.3, 0, -1], [-0.022, -0.1, 0], top.clone().setX(b.max.x))];
    } else if (key === 'crane') {
      // The cylinder pushed out and in, from the left.
      part = 'cylinder';
      J.hold = { index: 0.8, middle: 1, ring: 0.3, pinky: 0, thumb: 0.5, palm: 0.4 };
      J.easy = { index: 0.9, middle: 1.1, ring: 1.6, pinky: 1.8 };
      J.moves = [[0, 0, 0], CRANE.clone().multiplyScalar(0.5).toArray(), CRANE.toArray()];
      ways = [way('beside it', -1, [1, 0, 0], [0, 0.2, -1], CROOK, c), way('beside it, up', -1, [1, 0, 0], [0, 1, -0.4], CROOK, c), way('under it', -1, [0.6, 0.8, 0], [0.5, 0, -1], CROOK, c)];
    } else if (loose?.at[job]) {
      // What he puts in: held as he brings it, all the way it goes at the gun.
      const s = /^pistol|^moon/.test(job) ? -1 : 1;
      const at = loose.at[job];
      if (P.bolt) {
        if (meta.boltLift) P.bolt.rotateZ(meta.boltLift);
        P.bolt.position.z += throwD;
      }
      if (P.cylinder && job === 'moon') P.cylinder.position.add(CRANE);
      root.updateMatrixWorld(true);
      J.loose = loose.held(job);
      if (key === 'clip') J.stays = loose.items.strip;
      J.moves = loose.moves[job].map((m) => m.toArray());
      J.near = at;
      const TIP = [-0.03, -0.128, -0.03]; // (between the tips of the thumb and the first two fingers)
      if (key === 'clip') {
        J.hold = { index: 0.6, middle: 0.35, ring: 0.1, pinky: 0, thumb: 1, palm: 0 };
        J.reach = 12;
        ways = [way('thumb over it', s, [-0.9 * s, -0.3, 0], [-0.1 * s, -0.35, -1], THUMB_TIP, at), way('thumb on it, from above', s, [-0.5 * s, -0.85, 0.1], [-0.2 * s, -0.2, -1], THUMB_TIP, at), way('thumb on it, from behind', s, [-0.3 * s, -0.9, -0.3], [-0.1 * s, -0.8, -0.7], THUMB_TIP, at), way('thumb on it, across', s, [-0.2 * s, -1, -0.1], [-0.8 * s, -0.2, -0.6], THUMB_TIP, at)];
      } else if (key.startsWith('round') || key === 'shell' || key === 'gate') {
        J.hold = { index: 1, middle: 0.8, ring: 0.1, pinky: 0, thumb: 1, palm: 0 };
        J.reach = key === 'shell' ? 25 : 12;
        if (key === 'gate') (J.hold.middle = 0.3), (J.knuckle = true), (J.whole = 0.6), (J.easy = { index: 1.05, middle: 1.4, ring: 1.9, pinky: 2.1 });
        ways = key === 'gate'
          ? [way('from behind', s, [-0.6, -0.4, -0.5], [-0.6, 0.1, -0.8], TIP, at), way('from behind, over it', s, [-0.2, -0.9, -0.4], [-0.5, -0.2, -0.8], TIP, at), way('from the right', s, [-0.5, 0, -0.8], [-0.9, 0.1, 0.1], TIP, at), way('from below', s, [-0.5, 0.1, -0.8], [-0.6, 0.7, -0.4], TIP, at), way('over it, its end', s, [-0.2, -1, 0], [-0.4, -0.2, -0.9], TIP, at.clone().add(V(0, 0, 0.006))), way('from the right, its end', s, [-0.6, -0.8, 0], [-0.6, -0.4, -0.7], TIP, at.clone().add(V(0, 0, 0.006))), way('from the right, along', s, [-0.9, -0.3, 0], [-0.3, 0, -1], TIP, at.clone().add(V(0, 0, 0.006)))]
          : [way('over it', s, [-0.2 * s, -1, 0], [-0.4 * s, -0.2, -0.9], TIP, at), way('over it, across', s, [-0.1 * s, -1, 0], [-0.9 * s, -0.3, -0.3], TIP, at), way('from the right', s, [-0.6 * s, -0.8, 0], [-0.6 * s, -0.4, -0.7], TIP, at), way('from behind', s, [-0.3 * s, -0.7, -0.6], [-0.3 * s, -0.8, -0.5], TIP, at)];
      } else if (key === 'moon') {
        J.hold = { index: 1, middle: 0.5, ring: 0, pinky: 0, thumb: 1, palm: 0 };
        J.knuckle = true;
        J.easy = { index: 0.9, middle: 1.4, ring: 1.8, pinky: 2 };
        J.reach = 16;
        ways = [way('from behind', s, [0.6, -0.4, -0.5], [0.6, 0.1, -0.8], TIP, at), way('from behind, over it', s, [0.2, -0.9, -0.4], [0.5, -0.2, -0.8], TIP, at), way('from the left', s, [0.5, 0, -0.8], [0.9, 0.1, 0.1], TIP, at), way('from below', s, [0.5, 0.1, -0.8], [0.6, 0.7, -0.4], TIP, at)];
      } else if (key === 'rocket') {
        // Round its tail, the arm coming up from the right of the picture.
        J.hold = { index: 1, middle: 1, ring: 1, pinky: 0.7, thumb: 1, palm: 0.7 };
        J.reach = 55;
        ways = [[[0, 1, 0], [-1, 0.2, 0]], [[0, 1, 0], [1, 0.2, 0]], [[-1, 0.2, 0], [0, 1, 0]], [[-1, 0.2, 0], [0, 0.4, -1]], [[1, 0.2, 0], [0, 1, 0]], [[0.4, 0.9, 0], [0.6, 0, -0.8]], [[0, -1, 0], [-1, 0, -0.3]], [[0, -1, 0], [1, 0, -0.3]]].map(([n, f], i) => way(`its tail in the fist ${i}`, s, n, f, PALM, at));
      } else {
        // The flat of the hand against its tail.
        J.hold = { index: 0.4, middle: 0.6, ring: 0.6, pinky: 0.3, thumb: 0.2, palm: 1 };
        J.reach = 45;
        ways = [[0, 1, 0], [0.5, 0.9, 0], [-0.5, 0.9, 0], [-1, 0.1, 0], [1, 0.1, 0]].map((f, i) => way(`the flat of the hand ${i}`, s, [0, 0, -1], f, PALM, at));
      }
    } else if (key === 'clip') {
      // (With the bolt open behind it.)
      if (P.bolt) {
        P.bolt.position.z += throwD;
        if (P.opRod) P.opRod.position.z += meta.opRodThrow ?? throwD;
        root.updateMatrixWorld(true);
      }
      J.hold = { index: 0.3, middle: 0.3, ring: 0.2, pinky: 0, thumb: 1, palm: 0 };
      part = 'clip';
      const b = boxOf(P.clip);
      const top = V(0, b.max.y, (b.min.z + b.max.z) / 2);
      J.moves = [0, 0.05, 0.1].map((y) => [0, y, 0]);
      J.near = top;
      J.reach = 14;
      ways = [way('thumb over it', 1, [-0.9, -0.3, 0], [-0.1, -0.35, -1], THUMB_TIP, top), way('thumb on it, from above', 1, [-0.5, -0.85, 0.1], [-0.2, -0.2, -1], THUMB_TIP, top), way('thumb on it, from behind', 1, [-0.3, -0.9, -0.3], [-0.1, -0.8, -0.7], THUMB_TIP, top)];
    }
    const best = [];
    const tried = lifts.map((lift) => {
      if (key === 'bolt') {
        J.down = true;
        reset();
        P.bolt.rotateZ((meta.boltLift ?? Math.PI / 2) * lift);
        root.updateMatrixWorld(true);
        const K = A.boltHandle.clone().sub(vm.rest.bolt.p).applyAxisAngle(V(0, 0, 1), (meta.boltLift ?? Math.PI / 2) * lift).add(vm.rest.bolt.p);
        ways = handleWays(1, K);
        J.near = K;
        J.reach = 9;
        J.moves = lift ? [0, 0.5, 1].map((k) => [0, 0, throwD * k]) : [[0, 0, 0]];
      } else if (key === 'charge') {
        J.near = c;
        J.reach = 9;
      }
      const mid = ways[0].c;
      const lo = [mid.x - 0.17, mid.y - 0.17, mid.z - 0.17],
        hi = [mid.x + 0.17, mid.y + 0.17, mid.z + 0.17 + Math.max(...J.moves.map((D) => D[2] || 0))];
      const names = Object.keys(P).filter((n) => n !== 'body' && n !== part);
      const others = part ? [part] : J.loose === P.rocket ? ['rocket'] : [];
      const h = 0.0025;
      const tube = def.type === 'launcher';
      J.gun = gunShape(gun, lo, hi, h, { tube, skip: ['sling', 'pin', ...others], extra: [...(holding && !holds && !(P.clip && key === 'clip') ? [holding[ways[0].side]] : []), ...(J.stays ? [trianglesOf(J.stays)] : [])] });
      J.gunFar = (x, y, z) => dist(J.gun, x, y, z);
      J.part = part ? gunShape(gun, lo, hi, h, { skip: ['sling', 'pin', 'body', ...names] }) : J.gun;
      // (Models with loose pieces outside every part: the part alone.)
      if (part || J.loose) {
        const only = new THREE.Group();
        const o = J.loose || P[part],
          home = o.parent;
        only.add(o);
        only.updateMatrixWorld(true);
        J.part = gunShape({ root: only, parts: {} }, lo, hi, h, { skip: [] });
        home.add(o);
        root.updateMatrixWorld(true);
      }
      // Where the gun and the arm are in the player's view, at this work.
      if (holds || key === 'pin') J.G = hip;
      const G = { p: V(0, 0, 0), q: new THREE.Quaternion() };
      const at = holds ? null : workPose(job, gun, def, G.p, G.q);
      if (at) J.G = G;
      const [er, eu] = at?.elbow || HANGS;
      return ways.map((w) => {
        const set = w.side < 0 && leftFore ? ARMS.fore : ARMS[w.side];
        J.shoulder = V(set.shoulder[0], set.shoulder[1], -set.shoulder[2]);
        J.pole = w.side < 0 && !holds ? V(er, eu, 0) : V(set.pole[0], set.pole[1], -(set.pole[2] || 0));
        return fit(w, J);
      });
    });
    // (A bolt's handle is taken the same way with it down and up.)
    const sum = tried[0].map((_, i) => tried.reduce((a, t) => a + t[i].cost, 0) + (tried[1] ? 6 * tried[0][i].q.angleTo(tried[1][i].q) ** 2 : 0));
    const i = sum.indexOf(Math.min(...sum));
    tried.forEach((t, l) => (best[l] = t[i]));
    best.forEach((F, l) => {
      out[l ? 'boltUp' : key] = pack(F, part);
      console.log(`${id} ${l ? 'boltUp' : key}: ${F.way}, cost ${F.cost.toFixed(0)} (${tried[l].map((t) => t.cost.toFixed(0))}), wrist ${F.wrist.toFixed(0)}, deep/gap ${JSON.stringify(F.rep).replace(/["{}]/g, '')}`);
    });
  }
  reset();
  if (loose) root.add(loose.root);
  keep.add(root);
  return out;
}
function pack(F, part) {
  const f = F.fingers;
  const row = [0, 0, 0, ...f.thumb, ...f.middle, ...f.ring, ...f.pinky, ...f.index, 0];
  const b = new Uint8Array(Int16Array.from(row.map((x) => Math.round(x * 1e4))).buffer);
  return [F.side, part, [...F.p.toArray().map((x) => Math.round(x * 1e4)), ...F.q.toArray().map((x) => Math.round(x * 1e4) / 1e4)], btoa(String.fromCharCode(...b))];
}

const ids = process.argv.slice(2);
const done = { ...HOLDS_FP };
for (const id of ids.length ? ids : WEAPON_IDS) {
  const t = performance.now();
  own.vm.garandModel = id.endsWith(':download') ? 'download' : 'code';
  const got = fitWeapon(id);
  const name = own.vm.gun.root.name.split('+')[0];
  if (Object.keys(got).length) done[name] = { ...(typeof done[name] === 'object' ? done[name] : null), ...got };
  if (Object.keys(got).length) console.log(`${id} (${name}) ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
const file = process.env.OUT || new URL('../src/actors/handHoldsFP.js', import.meta.url);
writeFileSync(file, `// How the player's own hands lie on the parts of each weapon that they work,\n// worked out from its shape and the hand's by tools/fit_hands_fp.mjs (soldierFP.js\n// reads it). Do not edit: run the tool again. For each job: the hand (1 right, -1\n// left), the part it goes with, where the hand is and how it is turned (gun space, the part at\n// rest; tenths of a millimetre), and its fingers (handFit.js ROW).\nexport const HOLDS_FP = {\n${Object.entries(done).map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`).join('\n')}\n};\n`);
