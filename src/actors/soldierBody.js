// Body and garment shapes for the procedural soldier, built in the bind pose at
// real scale: the tunic or jacket (with folds gathered at the belt, under the
// arms and in the skirt), the trousers' seat and legs (knee folds, blousing
// over leggings and boots) and sleeves (elbow folds, cuffs or rolled up).
// Boots, shoes, leggings, puttees and gaiters: soldierFeet.js. The outfits (soldierKit*.js) choose
// the cut, cloth and colors and add the equipment on top.
//
// Sizes: a 1.78 m man (US Army 1946 survey mean stature 1.74 m; chest girth
// ~0.95 m, waist ~0.80 m; est.) in a wool uniform. A young soldier's build:
// the chest deeper and wider than the waist and hips, the shoulders square
// out to the arms (the top of the sleeve runs on from the shoulder line).
import * as THREE from 'three';
import { B, BIND, HEAD_CENTER } from './soldierRig.js';
import { torsoWeights, legWeights, armWeights, smooth01 } from './soldierGeo.js';
import { CELL, printSize } from './soldierMaterials.js';
import { sleeveDrape, fineSleeveDrape, trouserDrape } from './soldierDrape.js';
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;
const se = (c, e) => Math.sign(c) * Math.pow(Math.abs(c), e);
export const lerp = (a, b, t) => a + (b - a) * t;
const bump = (x, c, w) => {
  const d = (x - c) / w;
  return Math.abs(d) >= 1 ? 0 : (1 - d * d) * (1 - d * d);
};

// Small deterministic noise for fold phases and irregularity.
export function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
// (What was worked out last for a place is kept: a garment's folds ask for the
// same few angles row after row.)
const KEPT = 2048;
const keptX = new Float64Array(KEPT).fill(NaN),
  keptSeed = new Float64Array(KEPT),
  keptN = new Float64Array(KEPT);
export function noise1(x, seed = 0) {
  const q = (Math.imul((x * 65536) | 0, 0x9e3779b1) ^ Math.imul((seed * 16) | 0, 0x85ebca6b)) >>> 21;
  if (keptX[q] === x && keptSeed[q] === seed) return keptN[q];
  keptX[q] = x;
  keptSeed[q] = seed;
  return (keptN[q] = noiseAt(x, seed));
}
function noiseAt(x, seed) {
  const i = Math.floor(x),
    f = x - i;
  const a = hash1(i + seed * 57.3),
    b = hash1(i + 1 + seed * 57.3);
  const u = f * f * (3 - 2 * f);
  return a + (b - a) * u;
}
const LATTICE = 16384;
const lattice = new Float64Array(LATTICE * 8),
  latticeKey = new Float64Array(LATTICE * 3).fill(NaN);
// Smooth 3D value noise 0..1 (trilinear between hashed lattice values), for
// painting grime and wear without blocky cells.
export function noise3(x, y, z) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    iz = Math.floor(z);
  const fx = x - ix,
    fy = y - iy,
    fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx),
    uy = fy * fy * (3 - 2 * fy),
    uz = fz * fz * (3 - 2 * fz);
  // (The eight corners of the cube it is in, kept: neighbours share them.)
  const q = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & (LATTICE - 1);
  const at = q * 8;
  if (latticeKey[q * 3] !== ix || latticeKey[q * 3 + 1] !== iy || latticeKey[q * 3 + 2] !== iz) {
    latticeKey[q * 3] = ix;
    latticeKey[q * 3 + 1] = iy;
    latticeKey[q * 3 + 2] = iz;
    for (let c = 0; c < 8; c++) lattice[at + c] = hash1((ix + (c & 1)) * 0.1031 + (iy + ((c >> 1) & 1)) * 11.17 + (iz + (c >> 2)) * 97.37);
  }
  const a = lattice[at] + (lattice[at + 1] - lattice[at]) * ux,
    b = lattice[at + 2] + (lattice[at + 3] - lattice[at + 2]) * ux,
    c = lattice[at + 4] + (lattice[at + 5] - lattice[at + 4]) * ux,
    d = lattice[at + 6] + (lattice[at + 7] - lattice[at + 6]) * ux;
  const e = a + (b - a) * uy,
    f = c + (d - c) * uy;
  return e + (f - e) * uz;
}

// Sharp-crested fold profile 0..1 (crests narrower than troughs, like cloth).
export const foldWave = (x) => {
  const s = 0.5 + 0.5 * Math.sin(x);
  return s * s * (1.5 - 0.5 * s);
};

// Catmull-Rom through profile rows [[key, ...values]] sorted by key. out: an
// optional array to fill (hot paths pass a scratch one).
export function interpRows(rows, y, out = null) {
  let i = 0;
  while (i < rows.length - 2 && rows[i + 1][0] < y) i++;
  const r1 = rows[i],
    r2 = rows[i + 1];
  const r0 = rows[Math.max(0, i - 1)],
    r3 = rows[Math.min(rows.length - 1, i + 2)];
  const t = Math.min(1, Math.max(0, (y - r1[0]) / (r2[0] - r1[0])));
  const t2 = t * t,
    t3 = t2 * t;
  if (!out) out = new Array(r1.length);
  out[0] = y;
  for (let k = 1; k < r1.length; k++) {
    const a = r0[k],
      b = r1[k],
      c = r2[k],
      d = r3[k];
    out[k] = 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Torso at shirt level. Rows: [y, halfWidth, zFront, zBack].
export const TORSO_ROWS = [
  [0.785, 0.008, -0.025, 0.035],
  [0.8, 0.065, -0.058, 0.066],
  [0.83, 0.118, -0.086, 0.097],
  [0.87, 0.152, -0.098, 0.117],
  [0.92, 0.163, -0.1, 0.123],
  [0.98, 0.158, -0.097, 0.112],
  [1.04, 0.147, -0.094, 0.096],
  [1.1, 0.145, -0.097, 0.092],
  [1.17, 0.154, -0.109, 0.097],
  [1.24, 0.166, -0.122, 0.104],
  [1.31, 0.175, -0.13, 0.109],
  [1.37, 0.179, -0.126, 0.112],
  [1.415, 0.178, -0.111, 0.107],
  [1.445, 0.168, -0.093, 0.098],
  [1.47, 0.144, -0.075, 0.086],
  [1.49, 0.107, -0.059, 0.075],
  [1.505, 0.072, -0.048, 0.066],
];
const TORSO_EXP = 2 / 2.3;

// Point on the torso surface: theta 0 = right side (+X), -PI/2 = front, +PI/2 = back.
const _tr = [0, 0, 0, 0];
let trY = NaN; // the height _tr is for
// (And how far across and back each angle reaches, for those asked for last.)
const angle = new Float64Array(1024).fill(NaN),
  angleC = new Float64Array(1024),
  angleS = new Float64Array(1024);
export function torsoPoint(theta, y, out = new THREE.Vector3(), grow = 0, rows = TORSO_ROWS) {
  if (rows !== TORSO_ROWS || y !== trY) {
    interpRows(rows, y, _tr);
    trY = rows === TORSO_ROWS ? y : NaN;
  }
  const a = _tr[1],
    zf = _tr[2],
    zb = _tr[3];
  const q = Math.imul((theta * 65536) | 0, 0x9e3779b1) >>> 22;
  if (angle[q] !== theta) {
    angle[q] = theta;
    angleC[q] = se(Math.cos(theta), TORSO_EXP);
    angleS[q] = se(Math.sin(theta), TORSO_EXP);
  }
  const cz = (zf + zb) / 2,
    d = (zb - zf) / 2;
  out.set(angleC[q] * (a + grow), y, cz + angleS[q] * (d + grow));
  return out;
}
const _p0 = new THREE.Vector3(),
  _p1 = new THREE.Vector3(),
  _p2 = new THREE.Vector3(),
  _p3 = new THREE.Vector3();
export function torsoNormal(theta, y, out = new THREE.Vector3()) {
  torsoPoint(theta + 0.01, y, _p0);
  torsoPoint(theta - 0.01, y, _p1);
  torsoPoint(theta, y + 0.01, _p2);
  torsoPoint(theta, y - 0.01, _p3);
  _p0.sub(_p1);
  _p2.sub(_p3);
  out.crossVectors(_p2, _p0).normalize();
  torsoPoint(theta, y, _p1);
  if (out.x * _p1.x + out.z * (_p1.z - 0.0) < 0) out.negate();
  return out;
}
// Angle on the torso at height y where the surface reaches x (front: side < 0).
export function torsoTheta(x, y, side) {
  const [, a] = interpRows(TORSO_ROWS, y);
  const r = Math.min(0.999, Math.abs(x) / a);
  let c = Math.pow(r, 2.3 / 2);
  c = Math.min(1, c) * Math.sign(x || 1);
  const t = Math.acos(c);
  return side < 0 ? -t : t;
}
// Front / back of the torso as a 0..1 weight from theta.
export const frontness = (theta) => Math.max(0, -Math.sin(theta));
export const backness = (theta) => Math.max(0, Math.sin(theta));

// ---------------------------------------------------------------------------
// Garment cut of the torso piece.
//   hem: bottom edge height; flare: how far the skirt stands off the trousers;
//   grow: cloth thickness over the shirt level; belt: belt height (cloth gathers
//   above and below), cinch: how much the belt pulls it in; blouse: extra
//   fullness puffing over the belt; folds: 0..1 fold strength; seed: fold
//   variation; open: front opening (V of a collarless neck or open collar).
export function garmentOffset(g, theta, y) {
  const fr = frontness(theta),
    bk = backness(theta);
  let o = g.grow ?? 0.008;
  // Skirt stands off the hips and seat below the waist.
  if (g.flare) o += g.flare * smooth01(g.belt ?? 1.04, (g.belt ?? 1.04) - 0.14, y) * (0.7 + 0.3 * bk);
  // Belt pull and blousing over it.
  if (g.belt) {
    const b = g.belt;
    o -= (g.cinch ?? 0.004) * bump(y, b, 0.035);
    // (Fuller at the back and sides than in front, where it made a paunch.)
    o += (g.blouse ?? 0) * bump(y, b + 0.05, 0.07) * (0.55 + 0.05 * fr + 0.45 * bk);
  }
  // Back fullness (a little slack across the shoulder blades).
  o += 0.003 * bk * bump(y, 1.28, 0.12);
  return o;
}
export function garmentFolds(g, theta, y) {
  const k = g.folds ?? 1;
  if (!k) return 0;
  // (An angle always within the one turn the cloth is made over, or a strap
  // would follow other folds than the cloth under it has.)
  if (theta < -1.5 * PI) theta += 2 * PI;
  else if (theta > 0.5 * PI) theta -= 2 * PI;
  const d = foldsAt(g, theta, y);
  // Where the turn closes, down the middle of the back, the folds of the one
  // side run over into those of the other: no step, no crack.
  const w = (theta + 1.5 * PI) / SEAM;
  return (w < 1 ? lerp(foldsAt(g, theta + 2 * PI, y), d, smooth01(0, 1, w)) : d) * k;
}
const SEAM = 0.35;
function foldsAt(g, theta, y) {
  const seed = g.seed ?? 1;
  const fr = frontness(theta),
    bk = backness(theta);
  let d = 0;
  if (g.belt) {
    const b = g.belt;
    // Vertical folds radiating from the belt, above and below it.
    // (About ten around the body: the grid has three vertices per fold.)
    const ph = noise1(theta * 2 + seed, seed) * 3;
    const n = 9 + Math.floor(hash1(seed) * 3);
    // (Above it they are long and low, dying away up the chest: short deep ones
    // there read as patches of dirt.)
    const up = smooth01(b - 0.01, b + 0.035, y) * smooth01(b + 0.2, b + 0.03, y),
      dn = bump(y, b - 0.06, 0.07);
    // (Uneven: some folds stand out, others are barely there.)
    const uneven = 0.55 + 0.9 * noise1(theta * 1.7 + seed * 5, seed + 3);
    d += (up * 0.0048 + dn * 0.0085) * uneven * foldWave(theta * n + ph + (y - b) * 5);
  }
  // Diagonal folds from the armpits toward the chest and shoulder blades.
  for (const s of [-1, 1]) {
    const side = Math.cos(theta) * s; // 1 on this side
    if (side < 0.2) continue;
    const w = bump(y, 1.27, 0.1) * smooth01(0.3, 0.8, side);
    const along = (y - 1.27) * 14 + (s * Math.cos(theta) - 0.75) * 4 * (fr > 0 ? 1 : -1);
    d += w * 0.0078 * foldWave(along * 2.0 + seed * 3 + s);
    // A long fold from the shoulder blade down toward the small of the back.
    if (bk > 0) {
      const t = (1.34 - y) / 0.22;
      if (t > 0 && t < 1) {
        const q = (Math.cos(theta) * 0.17 - s * (0.112 - 0.075 * t + 0.01 * Math.sin(seed + s))) / 0.015;
        if (q < 3 && q > -3) d += 0.007 * bk * 16 * t * t * (1 - t) * (1 - t) * Math.exp(-q * q);
      }
    }
  }
  // Horizontal slack folds across the small of the back.
  d += bk * bump(y, (g.belt ?? 1.04) + 0.12, 0.08) * 0.0065 * foldWave(y * 70 + noise1(theta * 3, seed) * 3);
  // Skirt: soft vertical folds.
  if (g.flare && g.hem < 1.0) {
    const n = 8;
    d += smooth01((g.belt ?? 1.04) - 0.05, g.hem + 0.05, y) * 0.011 * (0.6 + 0.8 * noise1(theta * 1.3 + seed * 3, seed + 4)) * foldWave(theta * n + noise1(theta * 2, seed + 2) * 3);
  }
  return d;
}

// The torso garment surface (outer side). Returns the point.
// Below the hips a skirt hangs nearly straight instead of following the seat
// and the crotch.
// Spheres standing in for the body in the bind pose, for the baked ambient
// occlusion (SkinBuilder.bakeSphereAO): torso slices, neck, head, arms and
// legs, each a little inside the clothes on it. The hands are left out (they
// are on the gun, not by the thighs). headgear 'helmet' | 'tank' adds a ring
// along the brim, which shades the brow and eyes.
export function bodySpheres(headgear = null) {
  const S = [];
  for (const y of [0.94, 1.02, 1.1, 1.18, 1.26, 1.34, 1.41]) {
    const [, a, zf, zb] = interpRows(TORSO_ROWS, y);
    const cz = (zf + zb) / 2,
      d = (zb - zf) / 2;
    const r = Math.min(a, d) * 0.92;
    const n = Math.max(0, Math.round((a - r) / (r * 0.7)));
    for (let k = -n; k <= n; k++) S.push([n ? (k / n) * (a - r) : 0, y, cz, r]);
  }
  S.push([0, 1.53, 0.005, 0.045], [HEAD_CENTER.x, HEAD_CENTER.y, HEAD_CENTER.z, 0.088]);
  const chain = (a, b, ts, r0, r1) => {
    for (const t of ts) S.push([a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t, r0 + (r1 - r0) * t]);
  };
  for (const s of [-1, 1]) {
    const L = s < 0;
    chain(BIND[L ? B.upperArmL : B.upperArmR], BIND[L ? B.forearmL : B.forearmR], [0.15, 0.5, 0.85], 0.044, 0.04);
    chain(BIND[L ? B.forearmL : B.forearmR], BIND[L ? B.handL : B.handR], [0.2, 0.55, 0.85], 0.038, 0.032);
    chain(BIND[L ? B.thighL : B.thighR], BIND[L ? B.shinL : B.shinR], [0.15, 0.5, 0.85], 0.074, 0.056);
    chain(BIND[L ? B.shinL : B.shinR], BIND[L ? B.footL : B.footR], [0.15, 0.5, 0.85], 0.05, 0.04);
  }
  if (headgear === 'helmet' || headgear === 'tank') {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * 2 * PI;
      // (Light: the helmet's own cast shadow darkens the face too.)
      S.push([HEAD_CENTER.x + Math.sin(a) * 0.118, HEAD_CENTER.y + 0.05, HEAD_CENTER.z + 0.005 - Math.cos(a) * 0.136, 0.023]);
    }
  }
  return S;
}

export const SKIRT_Y = 0.91;
// Below this the cloth of a long garment lies over the thighs (g.legs: the
// trousers' cut rows, set when the trousers are built first); higher up the
// tops of the trouser legs are inside the hips.
const LEG_TOP = 0.94;
export function garmentPoint(g, theta, y, out, extra = 0) {
  const off = garmentOffset(g, theta, y) + extra;
  if (y >= SKIRT_Y) torsoPoint(theta, y, out, off);
  else {
    torsoPoint(theta, SKIRT_Y, out, off);
    const [, , zf, zb] = interpRows(TORSO_ROWS, SKIRT_Y);
    const cz = (zf + zb) / 2;
    const k = 1 - 0.18 * (SKIRT_Y - y);
    out.x *= k;
    out.z = cz + (out.z - cz) * k;
    out.y = y;
  }
  // Standing, the thighs fill out the front of a skirt: keep the cloth (and
  // any layer on it, `extra`) clear of the trousers and their folds, a little
  // more toward the hem where a stance spreads the legs.
  if (g.legs && y < LEG_TOP) clearLegs(out, g.legs, 0.007 + 0.06 * (LEG_TOP - y) + extra, smooth01(LEG_TOP, LEG_TOP - 0.02, y));
  return out;
}
const _lr = [0, 0, 0, 0];
function clearLegs(p, rows, clear, w) {
  const s = BIND[B.thighR].y - p.y;
  interpRows(rows, Math.max(rows[0][0], s), _lr);
  const [, , zf, zb] = interpRows(TORSO_ROWS, Math.min(p.y, SKIRT_Y));
  const cz = (zf + zb) / 2;
  // Ray from the skirt's axis out through p; the far crossing of each thigh.
  let dx = p.x,
    dz = p.z - cz;
  const L = Math.hypot(dx, dz);
  if (L < 1e-6) return;
  dx /= L;
  dz /= L;
  let far = 0;
  const a = _lr[1] + clear,
    c = _lr[2] + clear;
  if (a <= 0 || c <= 0) return;
  for (const sx of [-1, 1]) {
    const ox = -(sx * BIND[B.thighR].x) / a,
      oz = (cz - _lr[3]) / c;
    const vx = dx / a,
      vz = dz / c;
    const A = vx * vx + vz * vz,
      Bq = 2 * (ox * vx + oz * vz),
      C = ox * ox + oz * oz - 1;
    const disc = Bq * Bq - 4 * A * C;
    if (disc <= 0) continue;
    far = Math.max(far, (-Bq + Math.sqrt(disc)) / (2 * A));
  }
  if (far > L) {
    const r = L + (far - L) * w;
    p.x = dx * r;
    p.z = cz + dz * r;
  }
}

// How the texture is laid on a surface that goes round him once and meets itself
// down the back: a camouflage print is stretched or drawn in a little so that
// it goes round a whole number of times, and no seam shows. (Null for plain cloth.)
function printRound(cell) {
  const print = printSize(cell);
  if (!print) return null;
  return (i, j, along, down) => {
    const round = along[along.length - 1];
    return [(along[i] / round) * Math.max(1, Math.round(round / print)) * print, down[j]];
  };
}

// Build the torso piece (tunic, jacket, shirt, smock): its outside from the hem
// up to the collar line, the hem turned under, and an optional front placket.
// lod 0/1/2. colorFn(x, y, z, color, theta) may repaint (camouflage, wear).
export function buildTorsoGarment(b, g, lod = 0) {
  const nu = [56, 16, 9][lod];
  const top = g.top ?? 1.505;
  const hem = g.hem;
  // Rows: denser around the belt and the shoulders.
  const ys = [];
  const step = [0.016, 0.06, 0.12][lod];
  for (let y = hem; y < top - 1e-6; y += step) ys.push(y);
  // (Far off the last of them lies on the slope of the shoulders: without it they
  // were cut off so low that sky showed under the collar and the straps.)
  if (lod === 2) ys[ys.length - 1] = Math.max(ys[ys.length - 1], 1.462);
  ys.push(top);
  if (g.belt && lod === 0) for (const dy of [-0.045, -0.02, 0, 0.02, 0.045, 0.07]) ys.push(g.belt + dy);
  if (lod === 0) ys.push(1.44, 1.465, 1.48, 1.493);
  ys.sort((p, q) => p - q);
  const rows = ys.filter((y, i) => y >= hem && y <= top && (i === 0 || y - ys[i - 1] > 0.004));
  const us = [];
  for (let i = 0; i <= nu; i++) us.push(i / nu);
  const thetaOf = (u) => -PI / 2 + (u - 0.5) * 2 * PI; // front center at u = 0.5, seam at the back
  b.bones(torsoWeights);
  const folds = lod === 0 ? 1 : 0;
  const col = b.colorFn;
  if (g.colorFn) b.colorFn = (x, y, z, c) => g.colorFn(x, y, z, c);
  b.part();
  b.grid(
    us,
    rows,
    (u, y, out) => {
      const th = thetaOf(u);
      let e = folds ? garmentFolds(g, th, y) : 0;
      // The hem rolls in a little.
      e -= 0.003 * smooth01(hem + 0.012, hem, y);
      // Front placket: a raised strip over the buttons.
      if (g.placket && lod === 0) {
        const x = Math.cos(th);
        e += 0.0025 * smooth01(0.11, 0.05, Math.abs(x + (g.placketX ?? 0))) * frontness(th) * smooth01(g.placketBottom ?? hem, (g.placketBottom ?? hem) + 0.02, y) * (y < (g.placketTop ?? top) ? 1 : 0);
      }
      garmentPoint(g, th, y, out, e);
    },
    { center: V(0, 1.1, 0), wrapU: true, uv: printRound(b.cell), thin: lod === 0 && { gap: 0.034 } },
  );
  // Inside of the hem (the turned-under edge) so the bottom has thickness.
  if (lod < 2) {
    const ring = [hem, hem + 0.02];
    b.grid(
      us,
      ring,
      (u, y, out) => {
        const th = thetaOf(u);
        garmentPoint(g, th, y, out, -0.006 - 0.003);
      },
      { center: V(0, 1.1, 0), wrapU: true, flip: true },
    );
  }
  b.colorFn = col;
}

// Trousers seat: the pelvis from the crotch up to the waistband (mostly under
// the tunic skirt).
// The seat and hips of the trousers: one skin over the pelvis and the tops of
// both legs, so the legs run out of it without a step. Going round at each
// height it takes whichever lies further out, the hips or a thigh, eased
// together where they meet: a shallow drape across the front between the
// thighs, the seat behind, and the crotch closed underneath. rows: the cut of
// the legs; drape: their folds, by side (-1, 1).
const SEAT_Y = [0.8, 0.811, 0.826, 0.843, 0.862, 0.884, 0.91, 0.94, 0.972, 1.006, 1.036];
const _sr = [0, 0, 0, 0, 0],
  _st = [0, 0, 0, 0];
function seatPoint(rows, drape, theta, y, out, grow) {
  const dx = Math.cos(theta),
    dz = Math.sin(theta);
  interpRows(TORSO_ROWS, Math.max(y, 0.885), _st);
  const cz = (_st[2] + _st[3]) / 2,
    hd = (_st[3] - _st[2]) / 2 + 0.004,
    hw = _st[1] + 0.004;
  // The hips, shrinking toward the crotch.
  let r = 1 / Math.pow(Math.pow(Math.abs(dx) / hw, 2.3) + Math.pow(Math.abs(dz) / hd, 2.3), 1 / 2.3);
  r *= lerp(0.16, 1, smooth01(0.79, 0.905, y));
  if (y < 1.01) {
    const s = BIND[B.thighR].y - y;
    interpRows(rows, Math.max(rows[0][0], s), _sr);
    let far = 0;
    for (const side of [-1, 1]) {
      const a = _sr[1],
        c = _sr[2],
        lx = side * (BIND[B.thighR].x + 0.0118 * Math.max(0, s)),
        lz = _sr[3] - 0.0118 * Math.max(0, s);
      const ox = -lx / a,
        oz = (cz - lz) / c,
        vx = dx / a,
        vz = dz / c;
      const A = vx * vx + vz * vz,
        Bq = 2 * (ox * vx + oz * vz),
        disc = Bq * Bq - 4 * A * (ox * ox + oz * oz - 1);
      if (disc <= 0) continue;
      let t = (-Bq + Math.sqrt(disc)) / (2 * A);
      if (t <= 0) continue;
      if (drape) t += drape[side].at(s, Math.atan2((cz + dz * t - lz) / c, (dx * t - lx) / a));
      far = Math.max(far, t);
    }
    // Eased together: widely in front and behind, hardly at the sides.
    const k = 0.006 + 0.03 * dz * dz;
    const h = Math.max(0, k - Math.abs(far - r)) / k;
    r = Math.max(far, r) + (h * h * k) / 4;
  }
  r += grow;
  return out.set(dx * r, y, cz + dz * r);
}
export function buildSeat(b, { top = 1.06, lod = 0, waistband = false, bulk = 0.004, style = 'straight', drape = null, fly = true } = {}) {
  const rows = trouserRows(bulk, style);
  const ys = (lod === 0 ? SEAT_Y : lod === 1 ? [0.8, 0.83, 0.88, 0.94, 1.0] : [0.8, 0.86, 0.95]).filter((y) => y < top - 0.01);
  ys.push(top);
  const n = [28, 14, 8][lod];
  // (Angles from the middle of the back round to it again; at full detail
  // with close ones either side of the seam there and of the fly.)
  const us = [];
  for (let i = 0; i <= n; i++) us.push(PI / 2 + (i / n) * 2 * PI);
  if (lod === 0) us.push(PI / 2 + 0.03, PI / 2 + 2 * PI - 0.03, 1.5 * PI + 0.05, 1.5 * PI + 0.12);
  us.sort((p, q) => p - q);
  // (It moves as a tunic's skirt over it does.)
  b.bones(torsoWeights);
  b.part();
  const base = b.count;
  b.grid(
    us,
    ys,
    (u, y, out) => {
      // (The bottom edge dips into the thighs it lies on.)
      let g = 0.0008 + 0.0014 * smooth01(0.815, 0.87, y) - 0.007 * smooth01(0.812, 0.8, y);
      if (lod === 0) {
        g -= 0.0022 * bump(u, PI / 2, 0.03) + 0.0022 * bump(u, PI / 2 + 2 * PI, 0.03);
        // The fly: a doubled edge down the front.
        if (fly && y > 0.86) g += 0.0022 * smooth01(1.5 * PI + 0.12, 1.5 * PI + 0.05, u) * smooth01(1.5 * PI - 0.3, 1.5 * PI - 0.05, u);
      }
      seatPoint(rows, drape, u, y, out, g);
    },
    { center: V(0, 0.93, 0), wrapU: true, uv: printRound(b.cell) },
  );
  if (lod === 0) {
    const cols = us.length;
    for (let j = 0; j < ys.length; j++)
      for (let i = 0; i < cols; i++) {
        const u = us[i];
        const f = i === 0 || i === cols - 1 ? 0.5 : fly && ys[j] > 0.85 && Math.abs(u - 1.5 * PI - 0.12) < 0.01 ? 0.62 : 1;
        // (Between the thighs no light comes in from either side.)
        const n = base + j * cols + i;
        const deep = 1 - 0.55 * smooth01(0.875, 0.815, ys[j]) * smooth01(0.055, 0.02, Math.abs(b.pos[n * 3]));
        for (let q = 0; q < 3; q++) b.col[n * 3 + q] *= f * deep;
      }
  }
  if (waistband && lod < 2) {
    // A 4 cm waistband.
    b.part();
    b.grid(us, [top - 0.04, top - 0.035, top - 0.005, top], (u, y, out) => seatPoint(rows, null, u, y, out, 0.001 + 0.0035 * (y > top - 0.038 && y < top - 0.002 ? 1 : 0)), { center: V(0, 0.95, 0), wrapU: true });
  }
}

// ---------------------------------------------------------------------------
// Limbs: rings along a joint chain.
export const armChain = (side) => {
  const s = side < 0;
  return [BIND[s ? B.upperArmL : B.upperArmR], BIND[s ? B.forearmL : B.forearmR], BIND[s ? B.handL : B.handR]];
};
export const legChain = (side) => {
  const s = side < 0;
  return [BIND[s ? B.thighL : B.thighR], BIND[s ? B.shinL : B.shinR], BIND[s ? B.footL : B.footR]];
};
export function chainPoint(points, s, out) {
  let acc = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i],
      b = points[i + 1];
    const len = a.distanceTo(b);
    if (s <= acc + len || i === points.length - 2) {
      const t = (s - acc) / len;
      return out.copy(a).lerp(b, t);
    }
    acc += len;
  }
  return out.copy(points[points.length - 1]);
}
export const chainLength = (points) => points[0].distanceTo(points[1]) + points[1].distanceTo(points[2]);

// A tube along a chain: profile rows [s, rx, rz, dz, dx]; s along the chain.
// disp(s, a) adds a radial offset at angle a (0 = +X side, PI/2 = back), and
// shade(s, a) darkens the cloth there (1 = as painted).
export function limbTube(b, points, profile, { seg = 10, capStart = 0.6, capEnd = 0.6, side = [1, 0, 0], disp = null, shade = null, thin = null } = {}) {
  const rings = profile.map(([s, rx, rz, dz = 0, dx = 0]) => {
    const c = chainPoint(points, s, new THREE.Vector3());
    c.z += dz;
    c.x += dx;
    return { c, rx, rz, s };
  });
  b.tube(rings, { seg, capStart, capEnd, side, disp: disp ? (k, a, ring) => (ring.s === undefined ? 0 : disp(ring.s, a)) : null, shade: shade ? (k, a, ring) => (ring.s === undefined ? 1 : shade(ring.s, a)) : null, thin });
}
// Angle on a limb tube built with side [1,0,0] and a downward chain: the frame
// is S = +X, F = T x S. For a chain going down (T ~ -Y), F = (0,0,1)... so
// a = 0 is +X (outside of the right limb), a = PI/2 is +Z (back), -PI/2 front.
export const limbFront = (a) => Math.max(0, -Math.sin(a));
export const limbBack = (a) => Math.max(0, Math.sin(a));

// Resample a profile into dense rings between s0 and s1 (step ds), keeping the
// listed rows' values interpolated.
export function denseProfile(rows, s0, s1, ds) {
  // Pad every row to [s, rx, rz, dz, dx] so they interpolate column by column.
  rows = rows.map((r) => [r[0], r[1], r[2], r[3] ?? 0, r[4] ?? 0]);
  const out = [];
  const n = Math.max(1, Math.round((s1 - s0) / ds));
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const r = interpRows(rows, s);
    out.push([s, ...r.slice(1)]);
  }
  return out;
}

// The same with closer rings (`fine` apart) within `reach` of each place in
// `near`: where the cloth folds deep (an elbow, a knee, a cuff).
export function foldProfile(rows, s0, s1, ds, near, { fine = ds / 2, reach = 0.075 } = {}) {
  rows = rows.map((r) => [r[0], r[1], r[2], r[3] ?? 0, r[4] ?? 0]);
  const out = [];
  let s = s0;
  for (;;) {
    out.push([s, ...interpRows(rows, s).slice(1)]);
    if (s >= s1 - 1e-6) break;
    const close = near.some((c) => Math.abs(s + fine - c) < reach);
    s = Math.min(s1, s + (close ? fine : ds));
    if (s1 - s < fine * 0.5) s = s1;
  }
  return out;
}

// Sleeve from the shoulder to the cuff. opts: bulk (extra fullness), cuff
// ('band' | 'knit' | 'tab' | null), cuffLen, end (where the sleeve stops: 0.56 at
// the wrist, ~0.22 rolled above the elbow), roll (rolled-up sleeve thickness),
// folds.
const sleeveRows = (k, wide) => [
  // (The head of the sleeve: narrow where it leaves the shoulder line and set
  // in toward the neck, so it runs on from the shoulder's slope instead of
  // standing up beside it; full over the shoulder muscle, then down to the elbow.)
  [-0.036, 0.02 + k * 0.3, 0.03 + k * 0.4, 0, -0.026],
  [-0.021, 0.0355 + k * 0.4, 0.0425 + k * 0.5, 0, -0.017],
  [-0.002, 0.047 + k * 0.6, 0.0515 + k * 0.7, 0, -0.009],
  [0.055, 0.0535 + k * 0.8 + wide * 0.3, 0.0565 + k * 0.8 + wide * 0.3, 0, -0.002],
  // (Full over the upper arm, drawn in above the elbow, full again over the
  // forearm's muscle and down to a cuff a hand can just pass: an arm in a
  // sleeve, not a pipe. A wool sleeve: ~38 cm round the upper arm, 27 at the cuff.)
  [0.13, 0.0515 + k + wide * 0.6, 0.055 + k + wide * 0.6],
  [0.22, 0.048 + k + wide, 0.0515 + k + wide],
  [0.285, 0.0455 + k + wide, 0.047 + k + wide],
  [0.335, 0.0475 + k + wide, 0.0485 + k + wide],
  [0.4, 0.0455 + k + wide * 0.8, 0.0445 + k + wide * 0.8],
  [0.47, 0.0405 + k + wide * 0.6, 0.039 + k + wide * 0.6],
  [0.53, 0.0375 + k, 0.036 + k],
  [0.56, 0.0375 + k, 0.036 + k],
];
export function buildSleeve(b, side, { lod = 0, bulk = 0, cuff = 'band', end = 0.555, roll = 0, folds = 1, seed = 1, cuffColor = null, wide = 0, ownView = false } = {}) {
  const rows = sleeveRows(bulk, wide);
  const sE = BIND[B.upperArmR].distanceTo(BIND[B.forearmR]);
  const ds = [0.012, 0.05, 0.1][lod];
  // The folds (soldierDrape.js): gathered inside the elbow, slanting down the
  // upper arm and round the forearm, stacked on the cuff. At full detail they
  // are in the mesh, with closer rings where they are deep.
  const drape = lod === 0 && folds ? (ownView ? fineSleeveDrape : sleeveDrape)({ side, seed, elbow: sE, end, cuff: !!cuff, roll, k: folds }) : null;
  // (ownView: his own arm before his eyes. Small folds close together, so close
  // rings from above the elbow to the cuff; few on the upper arm, hardly seen.)
  const prof = drape && ownView ? foldProfile(rows, rows[0][0], end, 0.02, [(sE - 0.07 + end) / 2], { fine: 0.0062, reach: (end - sE + 0.07) / 2 }) : drape ? foldProfile(rows, rows[0][0], end, ds, roll ? [] : [sE, end - 0.1], { reach: 0.07 }) : denseProfile(rows, rows[0][0], end, ds);
  b.bones(armWeights(side));
  b.part();
  // (A rounded head at the shoulder, mostly inside the shoulder of the garment.)
  // (Set in toward the neck on either arm.)
  for (const r of prof) r[4] *= side;
  b.under.add(b.primId);
  limbTube(b, armChain(side), prof, { seg: ownView ? 24 : [20, 8, 5][lod], capStart: 0.25, capEnd: 0, disp: drape && drape.at, shade: drape && drape.shade, thin: lod === 0 && { joint: BIND[B.forearmR].y } });
  // The end: a cuff band, a knit cuff or the rolled-up sleeve.
  const P = armChain(side);
  const ringAt = (s, rx, rz) => {
    const r = interpRows(rows, Math.min(0.56, s));
    return { c: chainPoint(P, s, new THREE.Vector3()), rx: r[1] + rx, rz: r[2] + rz };
  };
  if (lod === 2) {
    b.tube([ringAt(end - 0.005, 0, 0), ringAt(end, -0.015, -0.015)], { seg: 5 });
    return;
  }
  if (roll) {
    // Two or three turns of the cuff, 6 to 7 cm deep: the last turn's edge
    // steps up from the cloth, and the bottom rounds under against the arm.
    b.part();
    const jag = (k, a) => (lod ? 0 : 0.0022 * Math.sin(a * 2 + seed * 1.7 + k) + 0.0012 * Math.sin(a * 5 + seed + k * 2));
    b.tube(
      [ringAt(end - 0.052, -0.002, -0.002), ringAt(end - 0.051, roll * 0.62, roll * 0.62), ringAt(end - 0.03, roll, roll), ringAt(end - 0.004, roll + 0.001, roll + 0.001), ringAt(end + 0.009, roll * 0.55, roll * 0.55), ringAt(end + 0.011, -0.003, -0.003), ringAt(end - 0.006, -0.009, -0.009)],
      { seg: [14, 8][lod], disp: jag, shade: (k) => [0.6, 0.85, 1, 1, 0.8, 0.5, 0.35][k] },
    );
    return;
  }
  const col = b.color.clone();
  if (cuffColor) b.paint(cuffColor);
  b.part();
  if (cuff === 'knit') {
    const kc = b.cell;
    b.material(CELL.knit);
    b.tube([ringAt(end - 0.075, -0.002, -0.002), ringAt(end - 0.07, -0.008, -0.008), ringAt(end - 0.005, -0.009, -0.009), ringAt(end, -0.014, -0.014)], { seg: [12, 8][lod] });
    b.material(kc);
  } else {
    // Cuff band with a turned edge; the opening inside.
    b.tube([ringAt(end - 0.06, 0.001, 0.001), ringAt(end - 0.055, 0.003, 0.003), ringAt(end - 0.004, 0.003, 0.003), ringAt(end, 0.0, 0.0), ringAt(end, -0.006, -0.006), ringAt(end - 0.02, -0.008, -0.008)], { seg: [12, 8][lod] });
    if (lod === 0) {
      // The cuff button on the outside, toward the back of the wrist (plastic
      // or painted, ~15 mm; est.).
      const cell = b.cell;
      b.material(CELL.paint, 0.25);
      b.paint(0x26231d);
      b.part(false);
      const a = 0.55;
      const s = end - 0.03;
      const r = ringAt(s, 0.003, 0.003);
      const p = r.c.clone().add(V(Math.cos(a) * r.rx * side, 0, Math.sin(a) * r.rz));
      const n = V(Math.cos(a) * side, 0, Math.sin(a) * (r.rx / r.rz)).normalize();
      b.cylinder(p.clone().addScaledVector(n, -0.0005), p.clone().addScaledVector(n, 0.0028), 0.0075, 0.0068, { seg: 10 });
      b.material(cell);
    }
  }
  b.paint(col);
}

// A point on the outside of a sleeve, for what is sewn on it: s down the arm
// from the shoulder, across: metres round it from the middle of its outer
// face (+ to the right as one looks at it), lift: off the cloth. side: -1 the
// left arm, 1 the right.
export function sleevePoint(side, s, across, lift, out, { bulk = 0, wide = 0 } = {}) {
  const r = interpRows(sleeveRows(bulk, wide), s);
  const a = across / r[2];
  chainPoint(armChain(side), s, out);
  out.x += side * Math.cos(a) * (r[1] + lift);
  out.z -= side * Math.sin(a) * (r[2] + lift);
  return out;
}

// A patch sewn over the back of the elbow (field reinforcement): a panel
// following the sleeve (same bulk and wide), raised in the middle and flat at
// the seams. half: half its width as an angle round the arm.
export function buildElbowPatch(b, side, { bulk = 0, wide = 0, s0 = 0.245, s1 = 0.375, half = 0.95 } = {}) {
  const rows = sleeveRows(bulk, wide);
  const P = armChain(side);
  const c = new THREE.Vector3();
  const us = [],
    vs = [];
  for (let i = 0; i <= 6; i++) us.push(PI / 2 - half + (2 * half * i) / 6);
  // Rows close enough to follow the sleeve round the bent elbow.
  for (let j = 0; j <= 8; j++) vs.push(s0 + ((s1 - s0) * j) / 8);
  b.bones(armWeights(side));
  b.part();
  b.grid(
    us,
    vs,
    (a, s, o) => {
      const r = interpRows(rows, s);
      const e = Math.sin((PI * (a - us[0])) / (2 * half)) * Math.sin((PI * (s - s0)) / (s1 - s0));
      // Clear of the sleeve's own folds there (up to ~2 mm).
      const lift = 0.0025 + 0.0012 * e;
      chainPoint(P, s, c);
      o.set(c.x + Math.cos(a) * (r[1] + lift), c.y, c.z + Math.sin(a) * (r[2] + lift));
    },
    { center: chainPoint(P, (s0 + s1) / 2, new THREE.Vector3()) },
  );
}

// Trouser leg from inside the pelvis down to `end` (distance along the leg).
// style: 'straight' | 'breeches' (sharovary: full thighs, tight calves) |
// 'jump' (full, bloused). blouse: overhang where the leg goes into a boot,
// legging or gaiter (m) whose top edge is at `tuck` (default 3 cm above the
// end): below it the cloth is drawn in, inside. folds 0..1.
// The cut of a trouser leg: rows [s, rx, rz, dz] down the leg from inside the
// pelvis (s from the hip joint). k: extra fullness; style 'straight' |
// 'breeches' | 'jump'. Wool service trousers were cut full: ~64 cm round the
// thigh, ~44 cm at the knee (est. from 1940s patterns), over a 56 / 38 cm leg.
export function trouserRows(k = 0.004, style = 'straight') {
  const br = style === 'breeches' ? 1 : 0;
  const jp = style === 'jump' ? 1 : 0;
  return [
    [-0.09, 0.072, 0.076, 0],
    [-0.02, 0.093 + k, 0.097 + k, 0],
    // (Breeches: the fullness starts below the tunic's skirt, which a full
    // upper thigh swinging forward would push through.)
    [0.06, 0.095 + k + br * 0.004 + jp * 0.008, 0.1 + k + br * 0.005 + jp * 0.008, 0.002],
    [0.16, 0.088 + k + br * 0.011 + jp * 0.012, 0.093 + k + br * 0.012 + jp * 0.012, 0.004],
    [0.26, 0.079 + k + br * 0.008 + jp * 0.012, 0.084 + k + br * 0.009 + jp * 0.012, 0.004],
    // (Drawn in to the knee and out again over the calf, which stands behind
    // the shin: a leg in a trouser leg, not a column.)
    [0.34, 0.068 + k + jp * 0.01, 0.074 + k + jp * 0.01, 0.0],
    [0.425, 0.0615 + k + jp * 0.008, 0.066 + k + jp * 0.008, -0.005],
    [0.5, 0.0605 + k - br * 0.008 + jp * 0.008, 0.067 + k - br * 0.008 + jp * 0.008, 0.007],
    [0.6, 0.059 + k - br * 0.012 + jp * 0.008, 0.068 + k - br * 0.012 + jp * 0.008, 0.013],
    [0.72, 0.052 + k - br * 0.008, 0.056 + k - br * 0.008, 0.006],
    [0.84, 0.049 + k, 0.053 + k, 0.004],
  ];
}

// What the folds of a trouser leg are worked out from (soldierDrape.js); the
// seat follows the same ones where it lies over the top of the leg.
export function legDrape(side, { end = 0.84, style = 'straight', blouse = 0, tuck = end - 0.03, folds = 1, seed = 1 } = {}) {
  return trouserDrape({ side, seed: seed + side, knee: BIND[B.thighR].distanceTo(BIND[B.shinR]), end, style, tuck: blouse ? tuck : 0, k: folds });
}

// into: the leg goes down inside a boot, whose top edge (at `tuck`) stands
// round it. Without: it blouses out over the top of a legging, gaiter or boot,
// and hangs a finger's breadth below that edge. No blouse: an open hem over
// the shoe.
export function buildTrouserLeg(b, side, { lod = 0, bulk = 0.004, end = 0.84, style = 'straight', blouse = 0, tuck = end - 0.03, folds = 1, seed = 1, into = false } = {}) {
  const rows = trouserRows(bulk, style).map((r) => [...r, 0]);
  // (An issue trouser leg is cut nearly straight: ~46 cm round the hem; est.)
  if (!blouse)
    for (const r of rows) {
      const w = smooth01(0.55, 0.84, r[0]);
      r[1] += 0.008 * w;
      r[2] += 0.013 * w;
    }
  const sK = BIND[B.thighR].distanceTo(BIND[B.shinR]);
  const ds = [0.0135, 0.06, 0.12][lod];
  // (The top is inside the seat, which reaches down to s ~0.12.)
  const s0 = lod < 2 ? 0.05 : -0.09;
  const stop = blouse ? tuck - 0.045 : end;
  const prof = lod === 0 && folds ? foldProfile(rows, s0, stop, ds, [sK + 0.005], { reach: 0.08 }) : denseProfile(rows, s0, stop, ds);
  const ring = (s) => [s, ...interpRows(rows, s).slice(1)];
  if (blouse && into) {
    // Drawn in over the last few centimetres to go down inside the boot.
    for (const d of [[-0.034, -0.024, -0.014, -0.004, 0.012], [-0.02, -0.002, 0.012], [0.002]][lod]) {
      const r = ring(tuck + d);
      const t = smooth01(-0.036, 0.0, d);
      const z = -0.005 + ((r[0] - sK) / 0.4157) * 0.025; // the middle of the leg there
      const slack = blouse * bump(d, -0.034, 0.03);
      // (Flat-sided at a distance, the leg must be slimmer not to come through.)
      const slim = [1, 0.92, 0.82][lod];
      prof.push([r[0], lerp(r[1], 0.0585 * slim, t) + slack, lerp(r[2], 0.0685 * slim, t) + slack, lerp(r[3], 0.0165 - z, t), 0]);
    }
  } else if (blouse) {
    // The roll of cloth: out over the edge, round under it and back in.
    const over = blouse + 0.005;
    for (const [d, k, q] of [
      [[-0.034, 0.45, 1], [-0.022, 0.8, 1], [-0.01, 1, 1], [0.002, 0.95, 1], [0.009, 0.6, 1], [0.0125, 0, 0.98], [0.0135, 0, 0.8]],
      [[-0.015, 1, 1], [0.008, 0.6, 1], [0.012, 0, 0.8]],
      [[0.008, 1, 1]],
    ][lod]) {
      const r = ring(tuck + d);
      prof.push([r[0], (r[1] + over * k) * q, (r[2] + over * k) * q, r[3], 0]);
    }
  } else if (lod < 2) {
    // The hem, turned up inside.
    const r = ring(end);
    prof.push([end + 0.0012, r[1] - 0.004, r[2] - 0.004, r[3], 0], [end + 0.0014, r[1] * 0.6, r[2] * 0.6, r[3], 0]);
  }
  b.bones(legWeights(side));
  b.part();
  // The folds (soldierDrape.js): gathered behind the knee, bagging over it,
  // pulled across the thigh from the crotch, stacked over a boot or legging.
  const drape = lod === 0 && folds ? legDrape(side, { end, style, blouse, tuck, folds, seed }) : null;
  const disp = drape
    ? (s, a) => {
        let d = drape.at(s, a);
        if (blouse && !into) {
          // The roll sags unevenly, in a few soft folds.
          const w = bump(s, tuck - 0.008, 0.062) * (s > tuck + 0.011 ? 0 : 1);
          d += folds * w * (0.0035 + blouse * 0.5) * (foldWave(a * 5 + (s - tuck) * 25 + noise1(Math.sin(a) * 2 + 3, seed + side) * 4) - 0.35);
        }
        return d;
      }
    : null;
  b.under.add(b.primId);
  limbTube(b, legChain(side), prof, { seg: [22, 8, 5][lod], capStart: lod < 2 ? 0 : 0.8, capEnd: 0, disp, shade: drape && drape.shade, thin: lod === 0 && { joint: BIND[B.shinR].y } });
}

// Cloth sewn onto a trouser leg, following it and its folds: from s0 to s1
// down the leg, `half` radians either way of the angle a0 (0 = the outside of
// the leg, -PI/2 = the front). lift(u, v), shade(u, v): how far it stands off
// and how dark it is, u and v running -1..1 across and down it. width(v)
// narrows it.
function legPanel(b, side, { bulk, style, drape }, { s0, s1, a0, half, nu = 10, nv = 12, lift, shade, width = null, snug = false }) {
  const rows = trouserRows(bulk, style);
  const P = legChain(side);
  const c = new THREE.Vector3();
  const us = [],
    vs = [];
  if (snug) {
    // (Lying close: its columns where the leg's own are, or the leg's flat
    // faces would come through between them.)
    const step = (2 * PI) / 22;
    us.push(-1, 1);
    for (let i = -11; i <= 11; i++) {
      const u = (i * step - a0) / half;
      if (u > -0.97 && u < 0.97) us.push(u);
    }
    us.sort((p, q) => p - q);
    nu = us.length - 1;
  } else for (let i = 0; i <= nu; i++) us.push((2 * i) / nu - 1);
  for (let i = 0; i <= nv; i++) vs.push((2 * i) / nv - 1);
  b.bones(legWeights(side));
  const base = b.count;
  b.grid(
    us,
    vs,
    (u, v, o) => {
      const s = (s0 + s1) / 2 + (v * (s1 - s0)) / 2;
      const w = width ? width(v) : 1;
      let a = a0 + (snug ? Math.max(-w, Math.min(w, u)) : u * w) * half;
      if (side < 0) a = PI - a;
      const r = interpRows(rows, s);
      const d = lift(u, v) + (drape ? drape.at(s, a) : 0);
      chainPoint(P, s, c);
      o.set(c.x + Math.cos(a) * (r[1] + d), c.y, c.z + r[3] + Math.sin(a) * (r[2] + d));
    },
    { center: chainPoint(P, (s0 + s1) / 2, new THREE.Vector3()) },
  );
  vs.forEach((v, j) => us.forEach((u, i) => {
    const f = shade(u, v);
    for (let q = 0; q < 3; q++) b.col[(base + j * (nu + 1) + i) * 3 + q] *= f;
  }));
}

// A patch sewn over the front of the knee, oval or square-cornered. leg: the
// cut of the trousers { bulk, style, drape }.
export function buildKneePatch(b, side, leg, { s0 = 0.36, s1 = 0.5, half = 0.85, oval = false } = {}) {
  const rim = (u, v) => Math.max(Math.abs(u), Math.abs(v)) > 0.98;
  b.part(false);
  legPanel(b, side, leg, {
    s0,
    s1,
    half,
    a0: -PI / 2,
    nv: 18,
    snug: true,
    lift: (u, v) => (rim(u, v) ? 0.0016 : 0.0036),
    shade: (u, v) => (rim(u, v) ? 0.6 : 1),
    width: oval ? (v) => Math.sqrt(Math.max(0.02, 1 - v * v * 0.98)) : null,
  });
}

// The cargo pocket of jump trousers: a bellows pocket on the outer front of
// the thigh, sagging with what is in it, under a buttoned-down flap. fill: how
// far it stands out (m).
export function buildThighPocket(b, side, leg, { fill = 0.02, lod = 0, metal = 0x48463e } = {}) {
  const at = { a0: -0.42, half: 0.68 };
  const edge = (u, v) => Math.max(Math.abs(u), Math.abs(v));
  const box = (u, v) => 1 - smooth01(0.72, 0.99, edge(u, v));
  b.part();
  legPanel(b, side, leg, {
    ...at,
    s0: 0.175,
    s1: 0.365,
    nu: lod ? 4 : 10,
    nv: lod ? 4 : 11,
    lift: (u, v) => (edge(u, v) > 0.98 ? 0.0008 : 0.005 + fill * box(u, v) * (0.45 + 0.55 * smooth01(-0.7, 0.5, v)) + (lod ? 0 : 0.003 * Math.sin(u * 7 + side) * box(u, v))),
    shade: (u, v) => (edge(u, v) > 0.98 ? 0.55 : 1),
  });
  if (lod) return;
  b.part();
  legPanel(b, side, leg, {
    a0: at.a0,
    half: at.half * 1.05,
    s0: 0.168,
    s1: 0.225,
    nu: 8,
    nv: 4,
    lift: (u, v) => (v < -0.9 || Math.abs(u) > 0.98 ? 0.001 : v > 0.98 ? 0.007 : 0.0095) + fill * 0.55 * smooth01(-1, 0.5, v) * (1 - smooth01(0.7, 1, Math.abs(u))),
    shade: (u, v) => (v > 0.98 ? 0.6 : Math.abs(u) > 0.98 ? 0.65 : 1),
  });
  // Two snap fasteners.
  b.material(CELL.metal);
  b.paint(metal);
  b.part(false);
  const P = legChain(side);
  const r = interpRows(trouserRows(leg.bulk, leg.style), 0.212);
  for (const u of [-0.55, 0.55]) {
    const a = at.a0 + u * at.half;
    const d = 0.0108 + fill * 0.55 + (leg.drape ? leg.drape.at(0.212, side < 0 ? PI - a : a) : 0);
    const c = chainPoint(P, 0.212, new THREE.Vector3());
    b.ellipsoid([c.x + side * Math.cos(a) * (r[1] + d), c.y, c.z + r[3] + Math.sin(a) * (r[2] + d)], [0.0055, 0.0055, 0.0055], { nu: 6, nv: 3 });
  }
}
