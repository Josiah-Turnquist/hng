// Fits the soldiers' hands to every weapon and writes how they lie on it to
// src/actors/handHolds.js: run it again when a weapon's shape near its grips,
// or the hand's own shape, changes (tests/handsOnGuns.test.js tells).
//
//   node tools/fit_hands.mjs              all weapons
//   node tools/fit_hands.mjs kar98k mp40  only these, the others kept
//   THUMBS=1 node tools/fit_hands.mjs     the thumbs again, all else as it is
//
// The hands' way of holding (soldierArms.js) has the hand lying round a plain
// cylinder. A real stock is not one. So for each weapon, and for each turn of
// the hand round it that the arms may ask for, the hand's skin is laid against
// the weapon's real shape (gunShape.mjs): the palm is moved until it touches,
// and each finger's two knuckles and the thumb are bent until they lie on the
// surface, neither in it nor off it. The trigger finger is fitted twice: along
// the frame above the trigger, and on the trigger. The game only looks the
// answers up.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import * as THREE from 'three';
import { gunShape } from './gunShape.mjs';
import { MODELS, buildGun } from '../src/weapons/models/index.js';
import { WEAPONS } from '../src/weapons/defs.js';
import { handMesh } from '../src/actors/handMesh.js';
import { HAND_JOINTS, PALM_X, THUMB, thumbRotations } from '../src/actors/soldierRig.js';
import { weaponInfo, handFromGun, SoldierArms, Xf } from '../src/actors/soldierArms.js';
import { HOLD, ROW, ROW_R, ROW_L, decode, encodeHold } from '../src/actors/handFit.js';

const mats = new Proxy({}, { get: (t, k) => (t[k] ??= new THREE.MeshStandardMaterial()) });
const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const mm = 1000;

// ---------------------------------------------------------------------------
// The hand's skin (the right hand; a left one is its mirror image), by finger:
// the vertices each finger's two bones move, with their weights, and which are
// on the inner side of its last part.
const M = handMesh();
const SKIN = {};
{
  const part = ['palm', 'thumb', ...FINGERS];
  for (const f of ['thumb', ...FINGERS]) {
    const J = HAND_JOINTS[f];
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
      w1 /= all;
      w2 /= all;
      const own = part[M.part[i]] === f;
      if (!own && w1 + w2 < 0.35) continue;
      const [x, y, z] = [0, 1, 2].map((k) => M.positions[i * 3 + k]);
      // (The inner side: toward the palm; the thumb's faces back and in.)
      const inner = f === 'thumb' ? M.normals[i * 3] * -0.5 + M.normals[i * 3 + 2] * 0.85 > 0.3 : M.normals[i * 3] < -0.4;
      const last = own && y < J[2][1] + 0.002;
      v.push(x, y, z, w1, w2, inner && last ? 2 : inner && own ? 1 : 0);
    }
    SKIN[f] = Float64Array.from(v);
  }
  // The palm: what no finger moves much; its inner side.
  const v = [];
  for (let i = 0; i < M.count; i++) {
    if (M.part[i]) continue;
    const [x, y, z] = [0, 1, 2].map((k) => M.positions[i * 3 + k]);
    v.push(x, y, z, M.normals[i * 3] < -0.5 && y < -0.03 ? 1 : 0);
  }
  SKIN.palm = Float64Array.from(v);
}

// A finger with its knuckles bent a1, a2 and spread sp, as [R1, R2] row-major.
function fingerMats(a1, a2, sp) {
  // First about z by -a1 (toward the palm), then about x by sp.
  const c1 = Math.cos(a1),
    s1 = -Math.sin(a1),
    cs = Math.cos(sp),
    ss = Math.sin(sp);
  const R1 = [c1, -s1, 0, cs * s1, cs * c1, -ss, ss * s1, ss * c1, cs];
  const c2 = Math.cos(a2),
    s2 = -Math.sin(a2);
  const R2 = [c2, -s2, 0, s2, c2, 0, 0, 0, 1];
  return [R1, R2];
}
const _m = new THREE.Matrix4(),
  _q1 = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion();
const rows = (q) => {
  const e = _m.makeRotationFromQuaternion(q).elements;
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
};
// The thumb by its three turns: off the palm, across it and bent.
function thumbMats(off, across, bend) {
  thumbRotations(1, off, across, bend, _q1, _q2);
  return [rows(_q1), rows(_q2)];
}
const mul = (R, x, y, z, o) => {
  o[0] = R[0] * x + R[1] * y + R[2] * z;
  o[1] = R[3] * x + R[4] * y + R[5] * z;
  o[2] = R[6] * x + R[7] * y + R[8] * z;
  return o;
};

const _a = [0, 0, 0],
  _b = [0, 0, 0];
// Where a finger's skin lies against the shape S, the hand at X (hand to gun):
// deep: the deepest point (mm), gap: the nearest its last part's inner side
// comes, off: how far that whole side lies off on average, pad: the middle of
// the fingertip's pad (gun space, m).
const touch = { deep: 0, gap: 0, off: 0, pad: [0, 0, 0] };
function lay(name, [R1, R2], X, S) {
  const V = SKIN[name],
    J0 = HAND_JOINTS[name][0],
    J1 = HAND_JOINTS[name][1];
  const jx = J1[0] - J0[0],
    jy = J1[1] - J0[1],
    jz = J1[2] - J0[2];
  let deep = 0,
    gap = 99,
    off = 0,
    n = 0,
    near = 0;
  const pad = touch.pad;
  pad[0] = pad[1] = pad[2] = 0;
  for (let i = 0; i < V.length; i += 6) {
    const x = V[i],
      y = V[i + 1],
      z = V[i + 2],
      w1 = V[i + 3],
      w2 = V[i + 4],
      w0 = 1 - w1 - w2;
    mul(R1, x - J0[0], y - J0[1], z - J0[2], _a);
    let px = w0 * x + w1 * (_a[0] + J0[0]),
      py = w0 * y + w1 * (_a[1] + J0[1]),
      pz = w0 * z + w1 * (_a[2] + J0[2]);
    if (w2 > 0) {
      mul(R2, x - J1[0], y - J1[1], z - J1[2], _b);
      mul(R1, _b[0] + jx, _b[1] + jy, _b[2] + jz, _a);
      px += w2 * (_a[0] + J0[0]);
      py += w2 * (_a[1] + J0[1]);
      pz += w2 * (_a[2] + J0[2]);
    }
    const gx = X[0] * px + X[1] * py + X[2] * pz + X[3],
      gy = X[4] * px + X[5] * py + X[6] * pz + X[7],
      gz = X[8] * px + X[9] * py + X[10] * pz + X[11];
    const d = S.at(gx, gy, gz) * mm;
    if (-d > deep) deep = -d;
    if (V[i + 5]) {
      off += Math.min(15, Math.max(0, d));
      n++;
      if (V[i + 5] > 1) {
        if (d < gap) gap = d;
        pad[0] += gx;
        pad[1] += gy;
        pad[2] += gz;
        near++;
      }
    }
  }
  for (let k = 0; k < 3; k++) pad[k] /= near;
  touch.deep = deep;
  touch.gap = Math.max(0, gap);
  touch.off = off / n;
  return touch;
}
function palmOn(X, S) {
  const V = SKIN.palm;
  let deep = 0,
    off = 0,
    gap = 99,
    n = 0;
  for (let i = 0; i < V.length; i += 4) {
    const x = V[i],
      y = V[i + 1],
      z = V[i + 2];
    const d = S.at(X[0] * x + X[1] * y + X[2] * z + X[3], X[4] * x + X[5] * y + X[6] * z + X[7], X[8] * x + X[9] * y + X[10] * z + X[11]) * mm;
    if (-d > deep) deep = -d;
    if (V[i + 3]) {
      off += Math.min(15, Math.max(0, d));
      if (d < gap) gap = d;
      n++;
    }
  }
  return { deep, off: off / n, gap: Math.max(0, gap) };
}

const over = (x, a) => (x > a ? (x - a) * (x - a) : 0);
// Looks for the least cost from p on, in steps halved each time none helps.
function climb(p, steps, cost, rounds = 5) {
  p = [...p];
  let best = cost(p);
  const s = [...steps];
  for (let r = 0; r < rounds; ) {
    let better = false;
    for (let k = 0; k < p.length; k++)
      for (const g of [1, -1]) {
        if (!s[k]) continue;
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

// The cost of a finger closed on the gun: in the wood it costs much, off it a little.
const DEEP = 1.2; // the flesh gives this much (mm)
// fist: a finger of the shooting hand, bent round the grip in any case, not laid
// out straight beside the trigger guard.
function closed(name, [a1, a2], X, S, fist) {
  if (a1 < -0.1 || a1 > 1.65 || a2 < 0.05 || a2 > 1.95) return 1e6;
  const t = lay(name, fingerMats(a1, a2, 0), X, S);
  // (Fingers bend at both knuckles together: neither a claw nor a flat hand.)
  const claw = a2 - (0.35 + 1.1 * a1);
  const open = fist ? Math.max(0, 1.7 - a1 - a2) : 0;
  return 6 * over(t.deep, DEEP) + 1.5 * t.gap * t.gap + 2.5 * t.off + 5 * claw * claw + 60 * open * open;
}
function fitFinger(name, X, S, from, fist) {
  const cost = (p) => closed(name, p, X, S, fist);
  let best = null;
  const starts = from ? [from] : [];
  if (!from) for (const a1 of [0.2, 0.5, 0.8, 1.1, 1.4]) for (const a2 of [0.3, 0.7, 1.1, 1.5, 1.8]) starts.push([a1, a2]);
  for (const s of starts) {
    const r = climb(s, [0.12, 0.12], cost, from ? 4 : 5);
    if (!best || r.cost < best.cost) best = r;
  }
  return best;
}

// Points along a finger's or the thumb's middle line, in the hand (m).
function line(name, [R1, R2]) {
  const J = HAND_JOINTS[name];
  const A = J[0];
  const e = mul(R1, J[1][0] - A[0], J[1][1] - A[1], J[1][2] - A[2], [0, 0, 0]).map((x, k) => x + A[k]);
  const t2 = mul(R2, J[3][0] - J[1][0], J[3][1] - J[1][1], J[3][2] - J[1][2], [0, 0, 0]);
  const t = mul(R1, ...t2, [0, 0, 0]).map((x, k) => x + e[k]);
  const at = [];
  for (let i = 1; i <= 3; i++) at.push(A.map((x, k) => x + ((e[k] - x) * i) / 3));
  for (let i = 1; i <= 4; i++) at.push(e.map((x, k) => x + ((t[k] - x) * i) / 4));
  return at;
}
const nearest = (a, b) => {
  let m = 1;
  for (const p of a) for (const q of b) m = Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
  return m * mm;
};
// The thumb's three turns that lay it on the weapon, clear of the fingers, its
// tip near the point wanted (mm; pull: how much that counts). It never leaves what a thumb can do, and of two
// that lie as well the less bent is taken.
const BOX = [THUMB.off, THUMB.across, THUMB.bend];
function thumbCost(X, S, want, lines, { pull = 0.012, off = BOX[0], open = BOX[1][0], clear = 6 } = {}) {
  return (p) => {
    if (p[0] < off[0] || p[0] > off[1] || p[1] < open) return 1e6;
    for (let i = 1; i < 3; i++) if (p[i] < BOX[i][0] || p[i] > BOX[i][1]) return 1e6;
    const m = thumbMats(...p);
    const t = lay('thumb', m, X, S);
    const L = line('thumb', m),
      tip = L[L.length - 1];
    const apart = nearest(L, lines);
    const far = Math.hypot(tip[0] * mm - want[0], tip[1] * mm - want[1], tip[2] * mm - want[2]);
    // (Its end in the flesh of the palm.)
    let palm = 0;
    for (const [x, y, z] of L.slice(3)) if (z > -0.026 && y > -0.088) palm = Math.max(palm, x * mm + 22);
    return 6 * over(t.deep, DEEP) + 1.2 * t.gap * t.gap + 1.5 * t.off + clear * over(16.5, apart) + 6 * over(palm, 0) + pull * far * far + 6 * p[2] * p[2];
  };
}
function fitThumb(X, S, want, lines, from, opts = {}) {
  const { near = 25, off = BOX[0], open = BOX[1][0] } = opts;
  const cost = thumbCost(X, S, want, lines, opts);
  // (Tried from all over, and rather near the thumb of the hold beside it, as
  // the hand goes from one to the other.)
  let best = null;
  const starts = from ? [from] : [];
  for (const o of [0, 0.35, 0.7]) for (const across of [-0.7, -0.35, 0, 0.35, 0.7]) for (const bend of [0.1, 0.6]) starts.push([Math.min(off[1], Math.max(off[0], o)), Math.max(open, across), bend]);
  for (const s of starts) {
    const r = climb(s, [0.12, 0.12, 0.12], cost, 5);
    if (from) r.cost += near * Math.hypot(...r.p.map((x, k) => x - from[k]));
    if (!best || r.cost < best.cost) best = r;
  }
  return best;
}

// The shooting hand's thumb belongs on the far side of the grip, opposite the
// fingers. Where the metal behind a grip is in its way it lies along the near side
// instead (never up over the back of a pistol's slide). One or the other for all the turns of the hand, as between two turns it
// would go through the palm. ([far, near]: a fit, starting from the turn beside it.)
// The support hand's the same: up over the wood, or low along its side.
const twoWays = (X, S, want, lines, side) =>
  (side > 0 ? [[20, 90], [-90, 4]] : [[14, 90], [-90, 14]]).map(([lo, hi]) => (from) => {
    const D = Math.PI / 180;
    const r = fitThumb(X, S, want, lines, from, { pull: side > 0 ? 0.03 : 0.012, near: 12, off: [Math.max(lo * D, BOX[0][0]), Math.min(hi * D, BOX[0][1])], open: side > 0 && lo > 0 ? -0.35 : BOX[1][0], clear: side > 0 ? 1.5 : 6 });
    return { ...r, report: { ...lay('thumb', thumbMats(...r.p), X, S), pad: null } };
  });
function oneWay(right, order, turns) {
  const mid = order[0];
  const ways = [0, 1].map((w) => {
    const out = [];
    for (const i of order) out[i] = right[i].thumbs[w](out[i + (i > mid ? -1 : 1)]?.p || null);
    // (The deepest it goes into the metal in the turns that are used.)
    return { out, deep: Math.max(...out.slice(turns[0], turns[1] + 1).map((t) => t.report.deep)) };
  });
  const way = ways[0].deep < Math.max(4.4, ways[1].deep) ? ways[0] : ways[1];
  for (const i of order) {
    right[i].thumb = way.out[i].p;
    right[i].report.thumb = way.out[i].report;
  }
}

// The support hand slides and turns between the places it is fitted at, so its
// thumb is also kept out of the metal half way from each to the next. between:
// [{ of: the places it lies between, X }].
function oneWayLeft(fits, before, between, S) {
  const mean = (all) => [0, 1, 2].map((k) => all.reduce((a, p) => a + p[k], 0) / all.length);
  const mid = (B, out) => 6 * over(lay('thumb', thumbMats(...mean(B.of.map((i) => out[i]))), B.X, S).deep, DEEP);
  const near = fits.map((F, i) => between.filter((B) => B.of.includes(i)));
  const ways = [0, 1].map((w) => {
    const out = [];
    for (let i = 0; i < fits.length; i++) out[i] = fits[i].thumbs[w](out[before(i)]?.p || null);
    const P = out.map((t) => t.p);
    for (let again = 0; again < 3; again++)
      for (let i = 0; i < P.length; i++) {
        const cost = (p) => {
          let c = fits[i].cost1(p);
          if (c > 1e5) return c;
          P[i] = p;
          for (const B of near[i]) c += mid(B, P);
          return c;
        };
        P[i] = climb(P[i], [0.12, 0.12, 0.12], cost, 4).p;
      }
    return { P, cost: P.reduce((a, p, i) => a + fits[i].cost1(p), 0) + between.reduce((a, B) => a + mid(B, P), 0) };
  });
  const { P } = ways[0].cost < ways[1].cost ? ways[0] : ways[1];
  fits.forEach((F, i) => {
    F.thumb = P[i];
    F.report.thumb = { ...lay('thumb', thumbMats(...P[i]), F.X, S), pad: null };
  });
}

// ---------------------------------------------------------------------------
// A hand's place (Xf, hand in gun space) with a shift in its own frame (mm), as
// the twelve numbers lay() takes. side -1: a left hand, its skin mirrored.
function placed(H, side, s) {
  const e = _m.makeRotationFromQuaternion(H.q).elements;
  const R = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
  const p = [H.p.x, H.p.y, H.p.z];
  const o = [];
  for (let r = 0; r < 3; r++) {
    const t = p[r] + (R[r * 3] * s[0] * side + R[r * 3 + 1] * s[1] + R[r * 3 + 2] * s[2]) / mm;
    o.push(R[r * 3] * side, R[r * 3 + 1], R[r * 3 + 2], t);
  }
  return o;
}

// The trigger finger. Where its pad belongs on the trigger's face, and the
// lowest it may lie along the frame (the top of the guard's opening).
function triggerSpots(S, T) {
  let z = T.z - 0.013;
  while (z < T.z + 0.02 && S.at(0, T.y, z) > 0) z += 0.0005;
  let y = T.y;
  const zf = z - 0.009;
  while (y < T.y + 0.05 && S.at(0, y, zf) > 0) y += 0.0005;
  return { face: [0.001, T.y, z], top: y, z: T.z };
}
function fitIndex(spots, X, S, on, from) {
  const cost = ([a1, a2, sp]) => {
    if (a1 < -0.25 || a1 > 1.5 || a2 < 0 || a2 > 1.6 || Math.abs(sp) > 0.42) return 1e6;
    const t = lay('index', fingerMats(a1, a2, sp), X, S);
    const P = t.pad;
    if (on) {
      const d = Math.hypot(P[0] - spots.face[0], (P[1] - spots.face[1]) * 0.7, P[2] - spots.face[2]) * mm;
      return 6 * over(t.deep, DEEP) + 0.6 * d * d + 0.4 * sp * sp;
    }
    // Along the frame: on it, above the guard, the finger nearly straight.
    const low = Math.max(0, (spots.top + 0.004 - P[1]) * mm),
      high = Math.max(0, (P[1] - spots.top - 0.013) * mm),
      left = Math.max(0, -P[0] * mm),
      short = Math.max(0, (P[2] - spots.z) * mm);
    return 6 * over(t.deep, DEEP) + 1.2 * t.gap * t.gap + 1.2 * t.off + 0.4 * low * low + 0.3 * high * high + 3 * left * left + 14 * a2 * a2 + 3 * sp * sp + 0.03 * short * short;
  };
  let best = null;
  const starts = from ? [from] : [];
  if (!from) for (const a1 of on ? [0.1, 0.4, 0.8] : [0, 0.2, 0.5]) for (const a2 of on ? [0.2, 0.6, 1] : [0.1, 0.4]) for (const sp of [-0.2, 0, 0.2]) starts.push([a1, a2, sp]);
  for (const s of starts) {
    const r = climb(s, [0.1, 0.1, 0.08], cost, 5);
    if (!best || r.cost < best.cost) best = r;
  }
  return best;
}

const SHIFT = 60; // the furthest a hand is moved off its plain place (mm)
// One hold: the hand's shift and its fingers. from: a hold near it already fitted.
// row: this hold as it was fitted before, of which only the thumb is fitted again.
function fitHold(S, H, side, { spots, want, from, slack = [8, 6], indexOn = false, row = null, back = 0 }) {
  const kinds = spots ? ['middle', 'ring', 'pinky'] : FINGERS;
  const fist = !!spots;
  if (row) {
    const two = (o) => [row[o], row[o + 1]];
    const three = (o) => [row[o], row[o + 1], row[o + 2]];
    const fit = { shift: [0, 1, 2].map((k) => row[k] * mm), fingers: { middle: two(ROW.middle), ring: two(ROW.ring), pinky: two(ROW.pinky) } };
    if (side < 0) fit.fingers.index = two(ROW.index);
    else (fit.along = three(ROW.index)), (fit.on = three(ROW.on));
    const X = placed(H, side, fit.shift);
    const lines = [];
    for (const f of ['middle', 'ring', 'pinky']) lines.push(...line(f, fingerMats(...fit.fingers[f], 0)));
    lines.push(...line('index', fingerMats(...(side < 0 ? [...fit.fingers.index, 0] : fit.along))));
    if (side > 0) lines.push(...line('index', fingerMats(...fit.on)));
    fit.thumb = fitThumb(X, S, want, lines, from ? from.thumb : null).p;
    fit.thumbs = twoWays(X, S, want, lines, side);
    fit.cost1 = thumbCost(X, S, want, lines);
    fit.X = X;
    fit.report = { thumb: { ...lay('thumb', thumbMats(...fit.thumb), X, S), pad: null } };
    fit.palm = palmOn(X, S);
    return fit;
  }
  // The palm first: out along the way it faces until it touches.
  let sx = from ? from.shift[0] : 45;
  if (!from) while (sx > -SHIFT && palmOn(placed(H, side, [sx, 0, 0]), S).deep < 0.5) sx -= 1;
  let fit = null;
  const start = from ? from.fingers : Object.fromEntries(kinds.map((f) => [f, fitFinger(f, placed(H, side, [sx, 0, 0]), S, null, fist).p]));
  const trig = spots ? (from ? from.on : fitIndex(spots, placed(H, side, [sx, 0, 0]), S, true).p) : null;
  const now = { ...start };
  let on = trig;
  let lie = null; // (the thumb lying along the near side, or on the far one)
  const cost = (s) => {
    if (Math.abs(s[1]) > slack[0] || Math.abs(s[2]) > slack[1] || Math.abs(s[0]) > SHIFT) return 1e6;
    const X = placed(H, side, s);
    const p = palmOn(X, S);
    let c = 5 * over(p.deep, 1.8) + 1.5 * p.off + p.gap * p.gap + 0.1 * s[1] * s[1] + (spots ? 0.03 : 0.1) * (s[2] - back) ** 2;
    for (const f of kinds) {
      const r = climb(now[f], [0.08, 0.08], (q) => closed(f, q, X, S, fist), 2);
      now[f] = r.p;
      c += 0.6 * r.cost;
    }
    if (spots) {
      const r = climb(on, [0.08, 0.08, 0.05], (q) => indexCost(spots, q, X, S), 2);
      on = r.p;
      c += 0.6 * r.cost;
    }
    if (spots) {
      // (Room for the thumb as well, on one side or the other: the shooting hand's.)
      lie ||= [[0.6, 0, 0], [-0.1, 0, 0.3]];
      let least = Infinity;
      lie = lie.map((p) => {
        const t = climb(p, [0.1, 0.1, 0.1], (q) => (q.some((a, i) => a < BOX[i][0] || a > BOX[i][1]) ? 1e6 : over(lay('thumb', thumbMats(...q), X, S).deep, 3)), 2);
        least = Math.min(least, t.cost);
        return t.p;
      });
      c += 3 * least;
    }
    return c;
  };
  const r = climb([sx, from ? from.shift[1] : 0, from ? from.shift[2] : back], [2, 3, 3], cost, 3);
  const X = placed(H, side, r.p);
  fit = { shift: r.p, fingers: {}, cost: r.cost };
  for (const f of kinds) {
    const a = fitFinger(f, X, S, now[f], fist),
      b = from ? a : fitFinger(f, X, S, null, fist);
    fit.fingers[f] = (b.cost < a.cost ? b : a).p;
  }
  const lines = [];
  for (const f of kinds) lines.push(...line(f, fingerMats(...fit.fingers[f], 0)));
  if (spots) {
    fit.on = fitIndex(spots, X, S, true, null).p;
    fit.along = fitIndex(spots, X, S, false, null).p;
    lines.push(...line('index', fingerMats(...fit.along)));
  } else if (indexOn) fit.on = fit.along = [...fit.fingers.index, 0];
  fit.thumb = fitThumb(X, S, want, lines, from ? from.thumb : null).p;
  fit.thumbs = twoWays(X, S, want, lines, side);
  fit.cost1 = thumbCost(X, S, want, lines);
  fit.X = X;
  // What it came to, for the report.
  fit.palm = palmOn(X, S);
  fit.report = {};
  for (const f of kinds) fit.report[f] = { ...lay(f, fingerMats(...fit.fingers[f], 0), X, S), pad: null };
  fit.report.thumb = { ...lay('thumb', thumbMats(...fit.thumb), X, S), pad: null };
  if (spots) {
    const t = lay('index', fingerMats(...fit.on), X, S);
    fit.ahead = (spots.z - t.pad[2]) * mm; // (its pad ahead of the trigger, on it)
    fit.report.on = { deep: t.deep, gap: Math.hypot(t.pad[0] - spots.face[0], (t.pad[1] - spots.face[1]) * 0.7, t.pad[2] - spots.face[2]) * mm };
    const l = lay('index', fingerMats(...fit.along), X, S);
    fit.report.along = { ...l, pad: null };
    fit.behind = (l.pad[2] - spots.z) * mm; // (its tip behind the trigger, lying along the frame)
  }
  return fit;
}
function indexCost(spots, [a1, a2, sp], X, S) {
  if (a1 < -0.25 || a1 > 1.5 || a2 < 0 || a2 > 1.6 || Math.abs(sp) > 0.42) return 1e6;
  const t = lay('index', fingerMats(a1, a2, sp), X, S),
    P = t.pad;
  const d = Math.hypot(P[0] - spots.face[0], (P[1] - spots.face[1]) * 0.7, P[2] - spots.face[2]) * mm;
  return 6 * over(t.deep, DEEP) + 0.6 * d * d;
}

// ---------------------------------------------------------------------------
const KIND = { atRifle: 'lmg', smg: 'smg', lmg: 'lmg', pistol: 'pistol', revolver: 'pistol', launcher: 'launcher', grenade: 'grenade', melee: 'melee', binoculars: 'binoculars' };
// How far back along the handle the fist sits (mm): clear of the arm of the guard that sweeps back over the hand.
const BACK = { knife_nr40: 9 };
const arms = SoldierArms.prototype;

// was: the holds it has now (handHolds.js), to fit only the thumbs again.
export function fitWeapon(id, gun = buildGun(id, mats), log = () => {}, was = null) {
  const rowOf = (k, i) => (was ? decode(was[k]).subarray(i * (k === 'R' ? ROW_R : ROW_L), (i + 1) * (k === 'R' ? ROW_R : ROW_L)) : null);
  const kind = KIND[WEAPONS[id]?.type] || 'rifle';
  const info = weaponInfo(gun.root, kind, { fitted: false });
  const an = info.anchors;
  const around = (c, a, b) => [
    [c.x + a[0], c.y + a[1], c.z + a[2]],
    [c.x + b[0], c.y + b[1], c.z + b[2]],
  ];
  const G = new Xf(),
    H = new Xf();
  const out = {};
  const tube = kind === 'launcher';
  // The right hand, at each turn round the grip.
  const S = gunShape(gun, ...around(an.gripR, [-0.1, -0.14, -0.17], [0.1, 0.16, 0.13]), 0.002, { tube });
  const trigger = kind !== 'grenade' && kind !== 'melee' && kind !== 'binoculars' && id !== 'panzerfaust60';
  const spots = trigger ? triggerSpots(S, an.trigger) : null;
  const wrap = info.meta.gripRake === 0.42 || (kind === 'rifle' && info.meta.gripRake === undefined);
  // (The thumb: over the wrist of a stock onto its far side; along the far side of a pistol grip.)
  const r = info.gripRadius;
  const wantR = wrap ? [-(PALM_X + 2 * r) * mm - 4, -72, -18] : [-(PALM_X + 2 * r) * mm, -80, -34];
  const right = [];
  const N = HOLD.rolls.length,
    mid = HOLD.rolls.indexOf(0);
  // (From the plain place out either way, each from the one before.)
  const order = [mid];
  for (let k = 1; k < N; k++) for (const i of [mid - k, mid + k]) if (i >= 0 && i < N) order.push(i);
  for (const i of order) {
    handFromGun(G, info.qHG, info.tHG, H);
    arms._rollAboutGrip.call({ info }, H, G, HOLD.rolls[i]);
    right[i] = fitHold(S, H, 1, { spots, want: wantR, from: right[i + (i > mid ? -1 : 1)] || null, slack: [12, 36], indexOn: true, back: BACK[id] || 0, row: rowOf('R', i) });
    if (!spots && !was) right[i].on = right[i].along = [...right[i].fingers.index, 0];
  }
  oneWay(right, order, was ? was.turn : [mid - 2, mid + 1]);
  out.R = right;
  // How far round either way the hand still holds it well: the palm and the
  // thumb out of the metal, the trigger in reach (not past it) and the finger straight along
  // the frame at least about as far as it.
  const good = (F) => F.palm.deep < 3.5 && F.report.thumb.deep < 3.5 && F.report.thumb.gap < 4 && (!spots || (F.report.on.gap < Math.max(6.5, right[mid].report.on.gap + 2) && F.ahead < Math.max(10.5, right[mid].ahead + 1.7) && F.behind < 20));
  out.turn = [mid, mid];
  if (was) out.turn = was.turn;
  else for (const [e, d] of [[0, -1], [1, 1]]) while (right[out.turn[e] + d] && good(right[out.turn[e] + d])) out.turn[e] += d;
  log(`${id} right`, [`turns ${out.turn} behind ${right.map((F) => (F.behind ?? 0).toFixed(0))} ahead ${right.map((F) => (F.ahead ?? 0).toFixed(0))} bent ${right.map((F) => F.fingers.middle[0] + F.fingers.middle[1]).map((x) => x.toFixed(1))}`, ...right.map(say)]);
  // The left hand.
  const left = (h, key) => {
    let len = h.slide + 0.03;
    const c = h.c;
    const lo = [c.x - 0.1, c.y - 0.12, c.z - 0.13 - (h.axis.z > 0 ? len : 0)],
      hi = [c.x + 0.1, c.y + 0.13, c.z + 0.13 + len];
    const SL = gunShape(gun, lo, hi, 0.002, { tube });
    const T = HOLD.th,
      A = HOLD.al,
      up = h.axis.y > 0.5;
    const want = (al) => (up ? [-(PALM_X + h.r) * mm, -45, -70] : [-(PALM_X + 1.2 * h.r) * mm, -60 + 70 * Math.tan(al) + h.r * mm + 8, -70]);
    const at = (t, a, back) => arms._holdXf(h, h.th[0] + ((h.th[1] - h.th[0]) * t) / (T - 1), h.al[0] + ((h.al[1] - h.al[0]) * a) / (A - 1), back, H);
    // How far back it may slide: up to where the magazine or the trigger guard
    // would come through the hand that fits further out.
    if (was && was[key] !== undefined) out[key] = len = was[key];
    else if (h.slide > 0) {
      let free = len;
      for (const [t, a] of [[0, 0], [0, A - 1], [T - 1, 0], [T - 1, A - 1]]) {
        const F = fitHold(SL, at(t, a, 0), -1, { want: want(h.al[2]), from: null });
        for (let back = 0; back < free; back += 0.004) {
          const X = placed(at(t, a, back), -1, F.shift);
          let deep = palmOn(X, SL).deep;
          for (const f of FINGERS) deep = Math.max(deep, lay(f, fingerMats(...F.fingers[f], 0), X, SL).deep);
          if (deep > 14) free = Math.max(0, back - 0.004);
        }
      }
      len = free;
      out[key] = Math.round(len * mm) / mm;
    }
    const L = h.slide > 0 && len > 0.008 ? HOLD.slides : 1;
    const fits = [];
    // (Each from the one beside it.)
    const before = (i) => (i % A ? i - 1 : i % (T * A) ? i - A : i - T * A);
    for (let l = 0; l < L; l++)
      for (let t = 0; t < T; t++)
        for (let a = 0; a < A; a++) {
          at(t, a, L > 1 ? (len * l) / (L - 1) : 0);
          const from = fits[before(fits.length)] || null;
          fits.push(fitHold(SL, H, -1, { want: want(h.al[0] + ((h.al[1] - h.al[0]) * a) / (A - 1)), from, row: rowOf(key === 'slide' ? 'L' : 'F', fits.length) }));
        }
    const between = [];
    const back = (l) => (L > 1 ? (len * l) / (L - 1) : 0);
    for (let l = 0; l < L; l++)
      for (let t = 0; t < T; t++)
        for (let a = 0; a < A; a++)
          for (const [dl, dt, da] of [[0, 0, 1], [0, 1, 0], [0, 1, 1], [1, 0, 0]]) {
            if (l + dl >= L || t + dt >= T || a + da >= A) continue;
            const of = [];
            for (let i = 0; i <= dl; i++) for (let j = 0; j <= dt; j++) for (let k = 0; k <= da; k++) of.push((l + i) * T * A + (t + j) * A + a + k);
            at(t + dt / 2, a + da / 2, (back(l) + back(l + dl)) / 2);
            between.push({ of, X: placed(H, -1, [0, 1, 2].map((k) => of.reduce((s, i) => s + fits[i].shift[k], 0) / of.length)) });
          }
    oneWayLeft(fits, before, between, SL);
    return fits;
  };
  if (info.hold) (out.L = left(info.hold, 'slide')), log(`${id} left`, [`slides back ${out.slide}`, ...out.L.map(say)]);
  if (info.front) (out.F = left(info.front, 'slideF')), log(`${id} left, standing`, [`slides back ${out.slideF}`, ...out.F.map(say)]);
  if (!info.hold && info.qLG && kind !== 'grenade') {
    // An upright front grip, or round the firing hand on a pistol's grip.
    handFromGun(G, info.qLG, info.tLG, H);
    const c = an.gripL;
    const SL = gunShape(gun, ...around(c, [-0.12, -0.14, -0.14], [0.12, 0.14, 0.14]), 0.002, { tube, extra: kind === 'pistol' && c.z > 0 ? [handSkin(right, info)] : [] });
    out.V = [fitHold(SL, H, -1, { want: [-(PALM_X + info.vertRadius) * mm - 10, -70, -45], from: null, slack: [14, 14], row: rowOf('V', 0) })];
    log(`${id} left, upright`, out.V.map(say));
  }
  return out;
}
// The firing hand's skin on the grip (gun space triangles), for the other hand to lie round.
function handSkin(right, info) {
  const F = right[HOLD.rolls.indexOf(0)];
  const H = handFromGun(new Xf(), info.qHG, info.tHG, new Xf());
  const X = placed(H, 1, F.shift);
  const R = { thumb: thumbMats(...F.thumb), index: fingerMats(...F.on) };
  for (const f of ['middle', 'ring', 'pinky']) R[f] = fingerMats(...F.fingers[f], 0);
  const P = new Float32Array(M.count * 3);
  for (let i = 0; i < M.count; i++) {
    const v = [0, 1, 2].map((k) => M.positions[i * 3 + k]);
    const p = [0, 0, 0];
    let all = 0;
    for (const [n, w] of M.bones[i]) {
      let q = v;
      const f = n.slice(0, -1);
      if (R[f]) {
        const [A, C] = HAND_JOINTS[f];
        if (n.endsWith('2')) q = mul(R[f][1], v[0] - C[0], v[1] - C[1], v[2] - C[2], [0, 0, 0]).map((x, k) => x + C[k]);
        q = mul(R[f][0], q[0] - A[0], q[1] - A[1], q[2] - A[2], [0, 0, 0]).map((x, k) => x + A[k]);
      }
      for (let k = 0; k < 3; k++) p[k] += w * q[k];
      all += w;
    }
    for (let k = 0; k < 3; k++) p[k] /= all;
    for (let r = 0; r < 3; r++) P[i * 3 + r] = X[r * 4] * p[0] + X[r * 4 + 1] * p[1] + X[r * 4 + 2] * p[2] + X[r * 4 + 3];
  }
  const out = new Float32Array(M.index.length * 3);
  M.index.forEach((i, k) => out.set(P.subarray(i * 3, i * 3 + 3), k * 3));
  return out;
}
const f0 = (x) => x.toFixed(1);
const say = (F) => `shift ${F.shift.map(f0)} palm ${f0(F.palm.deep)}/${f0(F.palm.gap)} ${Object.entries(F.report).map(([k, t]) => `${k} ${f0(t.deep)}/${f0(t.gap)}`).join(' ')}`;

// The same shape near the hands (two rifles that differ only in their sights).
function sameAs(a, b) {
  for (const k of ['R', 'L', 'F', 'V']) {
    if (!a[k] !== !b[k] || (a[k] && a[k].length !== b[k].length)) return false;
    if (a[k]) for (let i = 0; i < a[k].length; i++) for (let j = 0; j < 3; j++) if (Math.abs(a[k][i].shift[j] - b[k][i].shift[j]) > 0.01 || Math.abs(a[k][i].thumb[j] - b[k][i].thumb[j]) > 0.001) return false;
  }
  return true;
}

if (process.argv[1]?.endsWith('fit_hands.mjs')) {
  const file = new URL('../src/actors/handHolds.js', import.meta.url);
  const quiet = !process.env.VERBOSE,
    thumbs = !!process.env.THUMBS; // (only the thumbs)
  const want = process.argv.slice(2);
  const { HOLDS } = existsSync(file) ? await import(file) : { HOLDS: {} };
  const ids = want.length ? want : Object.keys(MODELS).filter((id) => WEAPONS[id] && !['firstaid', 'medkit', 'wrench'].includes(WEAPONS[id].type)).concat('m1_garand_downloaded');
  const done = want.length || thumbs ? { ...HOLDS } : {};
  const kept = [];
  for (const id of ids) {
    if (thumbs && typeof HOLDS[id] !== 'object') continue; // (held as another one is)
    const t = performance.now();
    let gun;
    if (id === 'm1_garand_downloaded') {
      const { loadDownloadedGarand, buildDownloadedGarand } = await import('../src/weapons/models/downloaded.js');
      const f = readFileSync(new URL('../assets/models/m1_garand_rookieray.glb', import.meta.url));
      globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) });
      if (!(await loadDownloadedGarand(['m1_garand_rookieray.glb']))) throw new Error('no downloaded Garand');
      gun = buildDownloadedGarand();
    }
    const fit = fitWeapon(id, gun, quiet ? undefined : (n, s) => console.log(n + '\n  ' + s.join('\n  ')), thumbs ? HOLDS[id] : null);
    const twin = !thumbs && kept.find(([, f]) => sameAs(f, fit));
    if (twin) done[id] = twin[0];
    else {
      kept.push([id, fit]);
      done[id] = encodeHold(fit);
    }
    console.log(`${id}${twin ? ` = ${twin[0]}` : ''} ${((performance.now() - t) / 1000).toFixed(1)} s`);
  }
  const text = Object.entries(done)
    .map(([id, d]) => `  ${/^\w+$/.test(id) ? id : `'${id}'`}: ${typeof d === 'string' ? `'${d}'` : `{ ${Object.entries(d).map(([k, s]) => `${k}: ${typeof s === 'string' ? `'${s}'` : JSON.stringify(s)}`).join(', ')} }`},`)
    .join('\n');
  writeFileSync(file, `// How the hands lie on each weapon, worked out from its shape and the hand's by\n// tools/fit_hands.mjs (handFit.js reads it). Do not edit: run the tool again.\n// (A name in place of the numbers: that weapon is held just as the named one.)\nexport const HOLDS = {\n${text}\n};\n`);
  console.log(`${(text.length / 1024).toFixed(0)} KB`);
}
