// What a soldier wears from the knee down, built in the bind pose at real
// scale: shoes and boots with their soles, canvas leggings, gaiters and
// puttees. The outfits (soldierKit*.js) choose which and in what color.
//
// A shoe is one skin of leather pulled over a last. Here it is a row of cuts
// from the tip of the toe to the top of the shaft: upright ones across the
// toes, then leaning back like the pages of an open book round the heel, until
// they lie level round the ankle and the leg. Each cut is an oval between a
// point in front (or on top) and a point behind (or below).
//
// The ground is at y = 0, where the skeleton expects it: the sole under the
// ball of the foot and the heel both reach down to it.
//
// Sizes: a US 9 1/2 (EU 43): ~30 cm over the sole, 10 cm across the ball, 7.5 cm
// across the heel (est. from surviving pairs). Service shoes stand 15 cm high,
// US jump boots ~28 cm, German marching boots (shafts shortened in 1939 to
// save leather) and Soviet kirza boots ~38 cm with the heel (est.).
import * as THREE from 'three';
import { B, BIND } from './soldierRig.js';
import { legWeights, smooth01 } from './soldierGeo.js';
import { CELL } from './soldierMaterials.js';
import { interpRows, lerp, noise1, hash1, foldWave } from './soldierBody.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;
const se = (c, e) => Math.sign(c) * Math.pow(Math.abs(c), e);
const gauss = (d) => (d > 3 || d < -3 ? 0 : Math.exp(-d * d));
const wrap = (a) => a - 2 * PI * Math.round(a / (2 * PI));

// Footwear and what is wrapped round it bends at the ankle, a little above the
// joint (the leather creases over the instep); from there up it goes with the
// shin, and a tall shaft's top with the knee as the trousers do.
function footLegWeights(side) {
  const s = side < 0;
  const ft = s ? B.footL : B.footR,
    sh = s ? B.shinL : B.shinR;
  const leg = legWeights(side);
  return (x, y, z, o) => {
    if (y > 0.3) return leg(x, y, z, o);
    const t = smooth01(0.085, 0.155, y);
    o[0] = ft;
    o[1] = sh;
    o[2] = o[3] = 0;
    o[4] = 1 - t;
    o[5] = t;
    o[6] = o[7] = 0;
  };
}

// ---------------------------------------------------------------------------
// Cuts: [k, tz, ty, bz, by, w, cx, hc, eb, et]. k: the cut's number (whole
// numbers; a place between two cuts is a fraction). (tz, ty): the front or top
// point; (bz, by): the back or bottom one; w: half the width; cx: how far the
// middle lies to the outside of the foot; hc: how far up from the bottom it is
// widest (0..1); eb, et: how square the lower and upper halves are (1 = oval,
// less = squarer).
const K = { tz: 1, ty: 2, bz: 3, by: 4, w: 5, cx: 6, hc: 7, eb: 8, et: 9 };
const _r = new Array(10).fill(0);
const cut = (rows, k) => interpRows(rows, Math.min(rows.length - 1, Math.max(0, k)), _r);

// The point at angle a on the cut at k: a = 0 the outside of the foot, PI/2 the
// front (top), PI the inside, -PI/2 the back (bottom). lift: that far off the
// leather.
function cutPoint(rows, side, k, a, out, lift = 0) {
  const r = cut(rows, k);
  const c = Math.cos(a),
    s = Math.sin(a);
  const e = s > 0 ? r[K.et] : r[K.eb];
  const h = s > 0 ? r[K.hc] + (1 - r[K.hc]) * se(s, e) : r[K.hc] * (1 + se(s, e));
  let dz = r[K.tz] - r[K.bz],
    dy = r[K.ty] - r[K.by];
  let x = r[K.cx] + r[K.w] * se(c, e);
  let z = r[K.bz] + dz * h,
    y = r[K.by] + dy * h;
  if (lift) {
    const L = Math.hypot(dz, dy) || 1;
    x += c * lift;
    z += (dz / L) * s * lift;
    y += (dy / L) * s * lift;
  }
  return out.set(BIND[side < 0 ? B.footL : B.footR].x + side * x, y, z);
}
// The way out of the leather there.
const _a = V(0, 0, 0),
  _b = V(0, 0, 0),
  _c = V(0, 0, 0),
  _d = V(0, 0, 0);
function cutNormal(rows, side, k, a, out) {
  cutPoint(rows, side, k, a + 0.03, _a);
  cutPoint(rows, side, k, a - 0.03, _b);
  cutPoint(rows, side, k + 0.05, a, _c);
  cutPoint(rows, side, k - 0.05, a, _d);
  _a.sub(_b);
  _c.sub(_d);
  // (The cuts of a boot count upward from the toe, those of a legging down.)
  out.crossVectors(_a, _c).multiplyScalar(rows[0][K.ty] > rows[rows.length - 1][K.ty] ? -side : side);
  return out.lengthSq() < 1e-18 ? out.set(0, 1, 0) : out.normalize();
}

// A skin over the cuts ks at the angles as. lift(k, a) raises it; shade(k, a)
// darkens it (1 = as painted); closed: the angles go all the way round.
function skin(b, rows, side, ks, as, { lift = null, shade = null, closed = false, thin = null } = {}) {
  const x0 = BIND[side < 0 ? B.footL : B.footR].x;
  b.grid(as, ks, (a, k, o) => cutPoint(rows, side, k, a, o, lift ? lift(k, a) : 0), {
    wrapU: closed,
    // (Away from the line through the middle of the foot and the leg.)
    normal: (p, o) => (p.y > 0.11 ? o.set(p.x - x0, 0, p.z - 0.02) : o.set(p.x - x0, p.y - 0.045, p.z - Math.min(0.04, Math.max(-0.17, p.z)))),
    shade: shade && ((i, j) => shade(ks[j], as[i])),
    thin,
  });
}
const around = (n, off = 0) => Array.from({ length: n + 1 }, (_, i) => off + (i / n) * 2 * PI);
const steps = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

// A small low cone: a nail, an eyelet. Five triangles.
function stud(b, p, n, r, h, seg = 5) {
  const T = Math.abs(n.y) > 0.8 ? V(1, 0, 0) : V(0, 1, 0);
  T.addScaledVector(n, -T.dot(n)).normalize();
  const S = V(0, 0, 0).crossVectors(n, T);
  const top = b.vertex(p.x + n.x * h, p.y + n.y * h, p.z + n.z * h, n.x, n.y, n.z, 0, 0);
  const q = V(0, 0, 0),
    m = V(0, 0, 0);
  const first = b.count;
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * 2 * PI;
    q.set(0, 0, 0).addScaledVector(T, Math.cos(a)).addScaledVector(S, Math.sin(a));
    m.copy(q).multiplyScalar(0.8).add(n).normalize();
    b.vertex(p.x + q.x * r, p.y + q.y * r, p.z + q.z * r, m.x, m.y, m.z, r, 0);
  }
  for (let i = 0; i < seg; i++) b.tri(top, first + i, first + ((i + 1) % seg));
}

// ---------------------------------------------------------------------------
// The sole.
// Its outline, heel to toe: [z, outside, inside], how far it reaches to either
// side. The inside runs nearly straight to the big toe; the outside swells at
// the little toe's joint.
const OUTLINE = [
  [-0.2095, 0.004, 0.012],
  [-0.2075, 0.0155, 0.0215],
  [-0.2, 0.029, 0.0315],
  [-0.188, 0.0395, 0.0385],
  [-0.17, 0.0475, 0.0435],
  [-0.145, 0.0525, 0.0465],
  [-0.115, 0.0525, 0.047],
  [-0.085, 0.048, 0.0445],
  [-0.05, 0.0425, 0.039],
  [-0.01, 0.0395, 0.036],
  [0.03, 0.0385, 0.037],
  [0.06, 0.037, 0.0365],
  [0.078, 0.03, 0.03],
  [0.088, 0.0185, 0.0185],
  [0.092, 0.005, 0.005],
];
// The top of the sole, where the upper is sewn on: level under the heel, down
// over the arch, flat under the ball, a little up at the toe.
const weltY = (z) => 0.013 + 0.017 * smooth01(-0.075, 0.03, z) + 0.007 * smooth01(-0.13, -0.21, z) ** 1.3;
const HEEL_Z = 0.014; // the front of the heel
const HEEL_H = 0.021;
// Its underside: on the ground at the ball, clear of it under the arch, on top
// of the heel behind, and up a little at the toe.
const underY = (z, low = 0) => low + (HEEL_H - 0.002 - low) * smooth01(-0.07, 0.008, z) + 0.007 * smooth01(-0.13, -0.21, z) ** 1.3;

// The outline as a loop of points [x (outside +), z], from the toe down the
// outside, round the heel and up the inside.
function outline(n, inset = 0) {
  const pick = n >= OUTLINE.length ? OUTLINE : OUTLINE.filter((_, i) => i % Math.ceil((OUTLINE.length - 1) / (n - 1)) === 0 || i === OUTLINE.length - 1);
  const P = [...pick.map((r) => [r[1], r[0]]), ...pick.slice().reverse().map((r) => [-r[2], r[0]])];
  const c = P.map((p) => p.slice());
  if (!inset) return c;
  return P.map((p, i) => {
    const q = P[(i + 1) % P.length],
      o = P[(i + P.length - 1) % P.length];
    const tx = q[0] - o[0],
      tz = q[1] - o[1],
      L = Math.hypot(tx, tz) || 1;
    return [p[0] - (tz / L) * inset, p[1] + (tx / L) * inset];
  });
}

// A band between loops of points (each [x, y, z] in the foot's own frame).
function band(b, side, loops, dir) {
  const ax = BIND[side < 0 ? B.footL : B.footR].x;
  const n = loops[0].length;
  const base = b.count;
  b.grid(
    steps(0, n, n),
    loops.map((_, i) => i),
    (i, j, o) => {
      const p = loops[j][i % n];
      o.set(ax + side * p[0], p[1], p[2]);
    },
    { wrapU: true, normal: (p, o) => (dir === 'out' ? o.set(p.x - ax, 0, p.z - Math.min(0.05, Math.max(-0.16, p.z))) : o.set(0, dir === 'up' ? 1 : -1, 0)) },
  );
  return base;
}

function buildSole(b, side, { lod, sole, upper, edge, nails, iron, rubber }) {
  const n = [15, 8, 8][lod];
  const low = nails || iron ? 0.0022 : 0;
  b.material(CELL.leather, 0);
  b.paint(sole);
  b.part();
  const at = (inset, y) => outline(n, inset).map(([x, z]) => [x, y(z), z]);
  const wy = (z) => weltY(z);
  if (lod < 2) {
    // The welt: a strip of leather standing out round the upper.
    b.paint(edge);
    band(b, side, [at(0.014, (z) => wy(z) + 0.0006), at(0.0001, wy)], 'up');
    if (lod === 0) {
      b.part();
      band(b, side, [at(0, wy), at(-0.0004, (z) => wy(z) - 0.0035)], 'out');
      b.paint(sole);
      band(b, side, [at(0.0012, (z) => wy(z) - 0.0036), at(0.0008, (z) => lerp(wy(z), underY(z, low), 0.6)), at(0.002, (z) => underY(z, low))], 'out');
    } else {
      b.paint(sole);
      band(b, side, [at(0, wy), at(0.0015, (z) => underY(z, low))], 'out');
    }
  } else {
    // (Far off, heel and sole in one, dark as the shoe, its underside level.)
    b.paint(new THREE.Color(sole).lerp(new THREE.Color(upper), 0.5));
    band(b, side, [at(0.009, (z) => wy(z) + 0.006), at(0.003, (z) => 0.007 * smooth01(-0.13, -0.21, z))], 'out');
    band(b, side, [at(0.003, (z) => 0.007 * smooth01(-0.13, -0.21, z)), outline(n).map(([x, z], i, P) => [(x + P[P.length - 1 - i][0]) / 2, 0.007 * smooth01(-0.13, -0.21, z), z])], 'down');
    return;
  }
  // The underside, closed along its middle.
  band(b, side, [at(lod === 2 ? 0.004 : 0.0018, (z) => underY(z, low)), outline(n).map(([x, z], i, P) => [(x + P[P.length - 1 - i][0]) / 2, underY(z, low), z])], 'down');
  // The heel: a block a little narrower at the bottom, its front edge hollow.
  const heel = (inset, y) => {
    const P = outline([15, 8, 5][lod], inset).filter(([, z]) => z > HEEL_Z);
    P.unshift([P[0][0], HEEL_Z]); // outside front corner
    P.push([P[P.length - 1][0], HEEL_Z]);
    if (lod === 0) P.push([-0.018, HEEL_Z + 0.004], [0.018, HEEL_Z + 0.004]);
    return P.map(([x, z]) => [x, y, z]);
  };
  if (lod < 2) {
    b.part();
    const top = heel(0.0008, HEEL_H),
      bot = heel(0.0035, low);
    const ax = BIND[side < 0 ? B.footL : B.footR].x;
    b.grid(
      steps(0, top.length, top.length),
      [0, 1],
      (i, j, o) => {
        const p = (j ? bot : top)[i % top.length];
        o.set(ax + side * p[0], p[1], p[2]);
      },
      { wrapU: true, normal: (p, o) => o.set(p.x - ax, 0, p.z - 0.045) },
    );
    band(b, side, [bot, bot.map((p) => [p[0] * 0.05, low, 0.02 + (p[2] - 0.02) * 0.9])], 'down');
    if (rubber && lod === 0) {
      // The line between the rubber heel and the leather lift above it.
      b.paint(new THREE.Color(edge).multiplyScalar(0.6));
      b.part(false);
      const l0 = heel(0.0002, HEEL_H - 0.0045),
        l1 = heel(0.0004, HEEL_H - 0.0062);
      band(b, side, [l0, l1], 'out');
    }
  } else b.box([BIND[side < 0 ? B.footL : B.footR].x, HEEL_H / 2 + 0.003, 0.045], [0.056, HEEL_H + 0.006, 0.066]);
  if (lod > 0) return;
  const ax = BIND[side < 0 ? B.footL : B.footR].x;
  if (nails) {
    // Hobnails on the ball of the foot, in rows, and a few on the heel: iron,
    // worn bright. (About 35 to 45 to a German boot; est. from surviving pairs.)
    b.material(CELL.metal, 0.4);
    b.paint(0x827e76);
    b.part(false);
    const N = V(0, -1, 0);
    for (let j = 0; j < 7; j++) {
      const z = -0.178 + j * 0.0185;
      const [, o, i] = interpRows(OUTLINE, z);
      const cols = j === 0 ? 3 : j % 2 ? 4 : 5;
      for (let c = 0; c < cols; c++) {
        const x = lerp(-i + 0.011, o - 0.011, c / (cols - 1));
        stud(b, V(ax + side * x, underY(z, low), z), N, 0.0047, 0.0024, 6);
      }
    }
    for (const [x, z] of [[-0.012, 0.03], [0.012, 0.03], [0, 0.045], [-0.012, 0.06], [0.012, 0.06]]) stud(b, V(ax + side * x, low, z), N, 0.0043, 0.0022, 6);
  }
  if (iron) {
    // The heel iron: a horseshoe let in round the edge of the heel.
    b.material(CELL.metal, 0.35);
    b.paint(0x86827a);
    b.part(false);
    const strip = (z0, sgn, y) => {
      const O = outline(15, 0.003).filter(([, z]) => sgn * (z - z0) > 0),
        I = outline(15, 0.0125).filter((_, i) => sgn * (outline(15, 0.003)[i][1] - z0) > 0);
      if (sgn < 0) for (const L of [O, I]) L.push(...L.splice(0, L.length / 2)); // from heelside round the tip
      const row = (L, dy) => L.map(([x, z]) => V(ax + side * x, y(z) + dy, z));
      const R = [row(O, 0.004), row(O, -0.0021), row(I, -0.0021)];
      for (const pr of [[R[0], R[1]], [R[1], R[2]]])
        b.grid(steps(0, O.length - 1, O.length - 1), [0, 1], (i, j, o) => o.copy(pr[j][i]), { normal: (p, o) => (pr[0] === R[0] ? o.set(p.x - ax, 0, p.z - (sgn > 0 ? 0.05 : -0.16)) : o.set(0, -1, 0)) });
    };
    strip(0.026, 1, () => low);
    if (iron === 2) strip(-0.186, -1, (z) => underY(z, low));
  }
}

// ---------------------------------------------------------------------------
// The foot of every shoe and boot, from the tip of the toe to the ankle.
// (w null: from the outline of the sole.)
const FOOT = [
  // tz, ty, bz, w, hc, eb, et
  [-0.2045, 0.029, -0.2045, 0, 0.4, 0.8, 0.9], // (the tip: one point)
  [-0.2025, 0.041, -0.2045, 0.0175, 0.35, 0.4, 0.85],
  [-0.196, 0.049, -0.199, 0.0288, 0.32, 0.28, 0.85],
  [-0.184, 0.055, -0.187, 0.0366, 0.3, 0.24, 0.85],
  [-0.167, 0.0586, -0.17, null, 0.3, 0.24, 0.86],
  [-0.147, 0.0612, -0.149, null, 0.3, 0.24, 0.88],
  [-0.126, 0.0653, -0.126, null, 0.3, 0.24, 0.92],
  [-0.105, 0.0725, -0.101, null, 0.29, 0.24, 1],
  [-0.084, 0.082, -0.074, null, 0.28, 0.26, 1],
  [-0.066, 0.0935, -0.045, 0.0395, 0.28, 0.28, 1],
  [-0.053, 0.1055, -0.013, 0.0375, 0.28, 0.3, 1],
  [-0.044, 0.1165, 0.022, 0.0365, 0.3, 0.36, 1],
  [-0.0385, 0.127, 0.06, 0.036, 0.32, 0.5, 1],
];
// Up the heel and round the ankle: [tz, ty, bz, by, w, hc, eb, et].
const ANKLE = [
  [-0.036, 0.1355, 0.0815, 0.0295, 0.0365, 0.36, 0.8, 1],
  [-0.035, 0.143, 0.0875, 0.052, 0.0375, 0.42, 0.98, 1],
  [-0.0345, 0.15, 0.0865, 0.082, 0.0395, 0.46, 1, 1],
  [-0.034, 0.158, 0.082, 0.111, 0.041, 0.48, 1, 1],
];
const rowOf = (k, tz, ty, bz, by, w, cx, hc, eb, et) => [k, tz, ty, bz, by, w, cx, hc, eb, et];

// The cuts of a boot: the foot, then up the leg to `high` along `leg`: rows
// [y, front, back, half width] from the ankle up.
function bootCuts(high, leg) {
  const R = [];
  const push = (...a) => R.push(rowOf(R.length, ...a));
  for (const [tz, ty, bz, w, hc, eb, et] of FOOT) {
    const [, o, i] = interpRows(OUTLINE, bz);
    const tip = bz < -0.18 ? -0.004 + 0.0045 * smooth01(-0.21, -0.18, bz) : 0;
    push(tz, ty, bz, w === 0 ? ty : weltY(bz) - 0.0006, w ?? (o + i) / 2 - 0.004, w === null ? (o - i) / 2 : tip, hc, eb, et);
  }
  for (const [tz, ty, bz, by, w, hc, eb, et] of ANKLE) push(tz, ty, bz, by, w, 0, hc, eb, et);
  const foot = R.length - 1;
  // Level cuts up the shaft: the first ones still lean a little.
  const y0 = 0.158;
  const n = Math.max(1, Math.round((high - y0) / 0.0085));
  for (let i = 1; i <= n; i++) {
    const y = y0 + ((high - y0) * i) / n;
    const [, f, bk, w] = interpRows(leg, y);
    const lean = 0.047 * (1 - smooth01(0, 0.075, y - y0));
    push(f, y, bk, y - lean, w, 0, 0.49, 1, 1);
  }
  return { rows: R, foot, top: R.length - 1 };
}
// The leg in a shaft: [y, front, back, half width].
const SHAFT = {
  // A shoe or ankle boot laced close, and a jump boot over the calf.
  laced: [
    [0.15, -0.0345, 0.08, 0.041],
    [0.18, -0.035, 0.0765, 0.0435],
    [0.22, -0.038, 0.078, 0.0465],
    [0.26, -0.042, 0.081, 0.051],
    [0.32, -0.048, 0.0855, 0.056],
    [0.4, -0.053, 0.0855, 0.06],
  ],
  // A boot pulled on: the shaft wide enough for the heel to pass.
  pulled: [
    [0.15, -0.0365, 0.082, 0.042],
    [0.18, -0.041, 0.081, 0.047],
    [0.22, -0.046, 0.0825, 0.0515],
    [0.26, -0.05, 0.0865, 0.0555],
    [0.32, -0.0555, 0.0915, 0.061],
    [0.36, -0.0585, 0.093, 0.0645],
    [0.42, -0.061, 0.093, 0.067],
  ],
};

// Soft creases across the ankle of a pulled-on boot: ridges [angle, height,
// reach round the leg, how far they droop at the ends], deepest in front over
// the instep and behind above the heel.
function creases(seed, k) {
  const j = (i) => hash1(seed * 13.7 + i * 5.1) * 2 - 1;
  const L = [];
  const add = (a, y, half, h, droop, w = 0.0062) => L.push([a, y, half, h * k, droop, w]);
  const F = PI / 2;
  add(F + 0.25 * j(1), 0.149 + 0.003 * j(2), 1.5, 0.0052, 0.02);
  add(F + 0.35 * j(3), 0.171 + 0.004 * j(4), 1.9, 0.0056, 0.013);
  add(F - 0.5 + 0.4 * j(5), 0.194 + 0.004 * j(6), 1.5, 0.0044, 0.006, 0.0075);
  add(F + 0.9 + 0.4 * j(7), 0.215 + 0.006 * j(8), 1.3, 0.0034, 0.002, 0.008);
  add(-F + 0.3 * j(9), 0.128 + 0.003 * j(10), 1.3, 0.0042, -0.012);
  add(-F + 0.4 * j(11), 0.155 + 0.004 * j(12), 1.5, 0.0046, -0.014, 0.0072);
  add(-F + 0.5 * j(13), 0.184 + 0.005 * j(14), 1.2, 0.0034, -0.008, 0.008);
  add(0.3 * j(15), 0.243 + 0.012 * j(16), 1.2, 0.0022, 0.012, 0.011);
  add(PI + 0.4 * j(17), 0.262 + 0.012 * j(18), 1.2, 0.0022, 0.014, 0.011);
  return (y, a) => {
    let d = 0,
      hollow = 0;
    for (const [ac, yc, half, h, droop, w] of L) {
      const t = wrap(a - ac) / half;
      if (t >= 1 || t <= -1) continue;
      const q = (y - yc + droop * t * t) / w;
      const e = (1 - t * t) * (1 - t * t);
      const g = gauss(q);
      d += h * e * g;
      hollow += h * e * (gauss(q * 0.5) - g);
    }
    return [d, hollow];
  };
}

// A shoe or boot with its sole. high: the top of the leather (m).
//   shaft   'laced' (close round the ankle) | 'pulled' (a tall boot)
//   laces   pairs of eyelets up the front (0: none); laceTo: only so many of
//           them are built, the rest being under a legging or gaiter
//   toeCap  a cap sewn over the toe
//   folds   creases round the ankle (tall boots)
//   nails, iron: hobnails and a heel iron (iron 2: a toe plate too)
//   rubber  a rubber heel (a line between it and the leather lift)
//   lift    the top stands this far off the leg
export function buildBoot(b, side, { lod = 0, upper = 0x3a2a1e, sole = 0x1a1612, edge = null, high = 0.15, shaft = 'laced', cell = CELL.leather, gloss = 0, laces = 0, laceTo = laces, laceColor = null, eyelet = 0x4a4438, toeCap = false, folds = 0, seed = 1, suede = false, nails = false, iron = 0, rubber = false, loops = null, backstay = true } = {}) {
  const { rows, foot, top } = bootCuts(high, SHAFT[shaft]);
  const up = new THREE.Color(upper);
  b.bones(footLegWeights(side));
  b.material(suede ? CELL.suede : cell, gloss);
  b.paint(up);
  b.part();
  const pulled = shaft === 'pulled';
  // Where the toe cap ends, and the throat where the lacing begins, as places
  // between the cuts.
  const CAP = 4.55;
  const THROAT = 8.35;
  const kY = (y) => {
    // The cut that meets the front of the leg at height y.
    let k = 0;
    while (k < top && rows[k][K.ty] < y) k++;
    return k === 0 ? 0 : k - 1 + (y - rows[k - 1][K.ty]) / (rows[k][K.ty] - rows[k - 1][K.ty]);
  };
  const cr = folds && lod === 0 ? creases(seed + (side > 0 ? 40 : 0), folds * 1.35) : null;
  const pt = V(0, 0, 0);
  // Leather settles over the foot: two soft creases across the ball where it
  // bends at every step, and the seam of the vamp.
  const wear = (k, a) => {
    if (k < 5 || k > 8.2) return 0;
    const top_ = Math.max(0, Math.sin(a));
    const bow = 0.35 * Math.cos(a) * Math.cos(a) + 0.12 * Math.sin(seed + side + a * 2);
    return top_ ** 0.7 * (0.0013 * gauss((k - 5.95 - bow) / 0.3) + 0.0015 * gauss((k - 6.8 - bow) / 0.34) - 0.0011 * gauss((k - 6.4 - bow) / 0.22));
  };
  const liftAt = (k, a) => {
    let d = 0;
    if (toeCap) d += 0.0014 * (1 - smooth01(CAP - 0.02, CAP + 0.06, k));
    d += wear(k, a);
    if (cr && k > 9) {
      cutPoint(rows, side, k, a, pt);
      if (pt.y > 0.1) d += cr(pt.y, a)[0] * smooth01(0.1, 0.125, pt.y);
    }
    if (pulled) d += 0.0018 * smooth01(foot - 1.2, foot - 1.05, k) * smooth01(foot + 3, foot, k) * 0.4;
    return d;
  };
  const shadeAt = (k, a) => {
    let f = 1;
    if (toeCap) f *= 1 - 0.5 * gauss((k - CAP - 0.04) / 0.05);
    if (k > 5 && k < 8.2 && Math.sin(a) > 0) f *= 1 - 0.2 * gauss((k - 6.4 - 0.35 * Math.cos(a) ** 2) / 0.25);
    if (cr && k > 9) {
      cutPoint(rows, side, k, a, pt);
      const [d, h] = cr(pt.y, a);
      f *= 1 - Math.min(0.55, h * 190) + Math.min(0.3, d * 34);
    }
    // The tongue, in the shadow of the lacing.
    if (laces && k >= THROAT - 0.1 && Math.abs(wrap(a - PI / 2)) < 0.24) f *= 0.62;
    return f;
  };
  let ks, as;
  if (lod === 0) {
    ks = [0, 1, 2, 3, 4];
    if (toeCap) ks.push(CAP - 0.05, CAP + 0.04, CAP + 0.12);
    ks.push(5, 5.6, 6, 6.4, 6.8, 7.25);
    for (let k = 8; k <= foot; k++) ks.push(k);
    if (!folds) {
      const n = Math.max(1, Math.round((top - foot) / 2.4));
      for (let i = 1; i <= n; i++) ks.push(foot + ((top - foot) * i) / n);
    } else
      for (let k = foot + 1; k <= top; k++) {
        // (Close together where the shaft creases, wide apart above.)
        const y = rows[k][K.ty];
        if (y < 0.245 || k === top || (k - foot) % (y < 0.29 ? 2 : 4) === 0) ks.push(k);
      }
    as = around(18, -PI / 2);
  } else if (lod === 1) {
    ks = [0, 1.4, 3, 5, 7, 9, 11, 13, 14.4, foot];
    const n = high > 0.2 ? 3 : 1;
    for (let i = 1; i <= n; i++) ks.push(foot + ((top - foot) * i) / n);
    as = around(10, -PI / 2);
  } else {
    ks = high > 0.2 ? [0, 2.2, 6, 10, 12.7, 14.4, foot, top] : [0, 2.2, 6, 10, 12.7, 14.4, top];
    as = around(6, -PI / 2);
  }
  skin(b, rows, side, ks, as, { closed: true, lift: lod ? null : liftAt, shade: lod ? null : shadeAt, thin: lod === 0 && { off: 0.0003 } });
  // The turned edge at the top, and the dark inside.
  if (lod < 2) {
    b.paint(up.clone().multiplyScalar(0.45));
    skin(b, rows, side, lod ? [top, top - 2.2] : [top, top - 0.01, top - 2.2], as, { closed: true, lift: (k) => (k === top ? 0 : -0.0026), shade: (k) => (k === top ? 1.6 : k < top - 1 ? 0.5 : 1) });
    b.paint(up);
  }
  if (lod === 0) {
    if (laces) {
      // The two edges the eyelets are in, either side of the tongue, meeting
      // at the throat.
      const kT = kY(high) - 0.15;
      const n = Math.max(5, Math.round((kT - THROAT) / 1.1));
      const rowsK = [THROAT - 0.55, THROAT - 0.2, ...steps(THROAT + 0.15, kT, n)];
      for (const s of [-1, 1]) {
        const d = [0.15, 0.17, 0.55, 1.05];
        skin(b, rows, side, rowsK, d.map((q) => PI / 2 + s * q), {
          lift: (k, a) => {
            const q = Math.abs(wrap(a - PI / 2));
            const e = smooth01(THROAT - 0.6, THROAT - 0.1, k);
            return wear(k, a) + (q < 0.16 ? 0.0002 : q < 0.2 ? 0.0032 : q < 0.6 ? 0.0028 : -0.0006) * e;
          },
          shade: (k, a) => {
            const q = Math.abs(wrap(a - PI / 2));
            return (q < 0.16 ? 0.35 : q < 0.2 ? 0.75 : 1) * (k < THROAT - 0.3 ? 0.55 : 1);
          },
        });
      }
      // The lace, crossing from eyelet to eyelet, and the eyelets.
      const E = 0.31;
      const nrm = V(0, 0, 0);
      const at = (i, a, l) => cutPoint(rows, side, lerp(THROAT + 0.12, kT - 0.12, i / (laces - 1)), PI / 2 + a, V(0, 0, 0), l);
      const kOf = (i) => lerp(THROAT + 0.12, kT - 0.12, i / (laces - 1));
      b.part(false);
      b.material(CELL.duck);
      b.paint(laceColor ?? up.clone().multiplyScalar(0.4));
      for (let i = 0; i < laceTo; i++) {
        const N = () => cutNormal(rows, side, kOf(i), PI / 2, nrm).clone();
        if (i === 0) b.strap([at(i, E, 0.0036), at(i, 0, 0.0046), at(i, -E, 0.0036)], 0.0036, 0.0012, N, { flat: true });
        if (i < laces - 1) for (const s of [-1, 1]) b.strap([at(i, s * E, 0.0034), at(i + 0.5, 0, 0.0046 + s * 0.0003), at(i + 1, -s * E, 0.0034)], 0.0036, 0.0012, N, { flat: true });
      }
      b.material(CELL.metal, 0);
      b.paint(eyelet);
      for (let i = 0; i < laceTo; i++) for (const s of [-1, 1]) stud(b, at(i, s * E, 0.0029), cutNormal(rows, side, kOf(i), PI / 2 + s * E, nrm), 0.0034, 0.0009);
    }
    b.material(suede ? CELL.suede : cell, gloss);
    if (backstay) {
      // The strip sewn over the seam up the back.
      b.paint(up.clone().multiplyScalar(0.85));
      b.part(false);
      const nrm = V(0, 0, 0);
      const kb = [];
      for (let k = 13.4; k < top; k += k < foot ? 0.7 : Math.max(1, (top - foot) / (folds ? 16 : 8))) kb.push(k);
      kb.push(top);
      const N = (p, i) => cutNormal(rows, side, kb[i], -PI / 2, nrm).clone();
      b.strap(
        kb.map((k) => cutPoint(rows, side, k, -PI / 2, V(0, 0, 0), 0.0004 + liftAt(k, -PI / 2))),
        0.013,
        0.0014,
        N,
      );
    }
    if (loops) {
      // Linen loops sewn inside the top, to pull the boot on by.
      b.material(CELL.duck);
      b.paint(loops);
      b.part(false);
      for (const a of [0, PI]) {
        const P = [
          [top - 1.6, -0.0042],
          [top - 0.3, -0.0042],
          [top - 0.02, -0.0038],
        ].map(([k, l]) => cutPoint(rows, side, k, a, V(0, 0, 0), l));
        const upv = P[2].clone().add(V(-Math.sign(P[2].x - BIND[side < 0 ? B.footL : B.footR].x) * 0.001, 0.0085, 0));
        const o = V(a === 0 ? side : -side, 0, 0);
        b.strap([P[0], P[1], P[2], upv], 0.02, 0.0012, () => o, {});
      }
    }
  }
  buildSole(b, side, { lod, sole, upper, edge: edge ?? new THREE.Color(sole).lerp(up, 0.3).multiplyScalar(0.62), nails, iron, rubber });
}

// ---------------------------------------------------------------------------
// Wraps over the shoe: leggings, gaiters, puttees. Cuts from the top down, the
// lowest ones leaning out over the instep and back over the heel.
// [y in front, front, y behind, back, half width].
const WRAP = [
  [0.41, -0.058, 0.41, 0.083, 0.0625],
  [0.385, -0.0575, 0.385, 0.0855, 0.0625],
  [0.355, -0.056, 0.355, 0.0875, 0.0618],
  [0.32, -0.0535, 0.32, 0.088, 0.06],
  [0.28, -0.05, 0.28, 0.0865, 0.0565],
  [0.24, -0.046, 0.24, 0.0835, 0.0525],
  [0.2, -0.0425, 0.2, 0.081, 0.049],
  [0.165, -0.041, 0.165, 0.0805, 0.0468],
  [0.14, -0.0415, 0.138, 0.083, 0.045],
  [0.12, -0.0485, 0.112, 0.0865, 0.0438],
  [0.1035, -0.0605, 0.086, 0.0915, 0.0425],
];
const wrapCuts = WRAP.map(([ty, tz, by, bz, w], i) => rowOf(i, tz, ty, bz, by, w, i === 10 ? 0.001 : 0, 0.5, 0.95, 0.98));
// The cut at height y (above the ankle, where they lie level).
function wrapK(y) {
  let k = 1;
  while (k < WRAP.length - 1 && WRAP[k][0] > y) k++;
  return k - 1 + (WRAP[k - 1][0] - y) / (WRAP[k - 1][0] - WRAP[k][0]);
}

// The cloth of a legging or gaiter from the cut k0 down to the instep, with a
// hem at either end and, laced or strapped tight as it is, a few creases at
// the ankle.
function wrapCloth(b, side, k0, { lod, seed, color, fit = 0 }) {
  const kEnd = WRAP.length - 1;
  const j = (i) => hash1(seed * 9.1 + side * 3.3 + i * 4.7) * 2 - 1;
  const fold = (k, a) => {
    if (lod) return fit;
    // Creases where the foot bends, and long soft ones up the calf.
    const f = Math.sin(a);
    let d = fit;
    d += 0.0026 * gauss((k - 8.35 - 0.25 * j(1) + 0.5 * Math.cos(a + j(2)) ** 2) / 0.28) * (0.35 + 0.65 * Math.abs(f));
    d += 0.0022 * gauss((k - 7.4 - 0.3 * j(3) - 0.4 * Math.sin(a * 2 + j(4))) / 0.3) * (0.5 + 0.5 * Math.sin(a + j(5) * 3));
    d += 0.0016 * foldWave(a * 4 + j(6) * 3 + k * 0.5) * smooth01(k0 + 0.3, k0 + 1.4, k) * smooth01(8, 6.5, k);
    return d;
  };
  const ks = lod === 0 ? [k0, k0 + 0.12, k0 + 0.3, k0 + 0.34] : [k0];
  if (lod === 0) {
    for (let k = Math.ceil(k0 + 0.4); k < 7; k++) ks.push(k, k + 0.5);
    ks.push(7, 7.35, 7.7, 8, 8.3, 8.6, 9, 9.5, kEnd - 0.12, kEnd);
  } else if (lod === 1) ks.push((k0 + 7) / 2, 7, 8.6, kEnd);
  else ks.push(kEnd);
  const hem = (k) => (lod ? 0 : 0.0009 * (k < k0 + 0.32 || k > kEnd - 0.13 ? 1 : 0));
  const as = around([20, 10, 6][lod], -PI / 2);
  skin(b, wrapCuts, side, ks, as, {
    closed: true,
    lift: (k, a) => fold(k, a) + hem(k),
    shade: lod ? null : (k) => (Math.abs(k - k0 - 0.34) < 0.01 ? 0.72 : k === kEnd ? 0.8 : 1),
    thin: lod === 0 && { off: 0.0003 },
  });
  if (lod < 2) {
    // The edges turned in: dark inside.
    b.paint(new THREE.Color(color).multiplyScalar(0.4));
    skin(b, wrapCuts, side, [kEnd, kEnd - 0.05], as, { closed: true, lift: (k, a) => fold(k, a) + (k === kEnd ? 0.0008 : -0.003) });
    skin(b, wrapCuts, side, [k0, k0 + 0.4], as, { closed: true, lift: (k, a) => fold(k, a) + (k === k0 ? 0.0008 : -0.004) });
    b.paint(color);
  }
  return fold;
}
// The strap under the instep, just in front of the heel. a: how far round from
// the outside it starts.
function instepStrap(b, side, color, cell, w = 0.015) {
  const ax = BIND[side < 0 ? B.footL : B.footR].x;
  b.material(cell);
  b.paint(color);
  b.part(false);
  const P = [
    [0.043, 0.1, 0.006],
    [0.0415, 0.07, -0.003],
    [0.0425, 0.036, -0.012],
    [0.036, 0.0125, -0.015],
    [0, 0.0095, -0.015],
    [-0.033, 0.0125, -0.015],
    [-0.0405, 0.036, -0.012],
    [-0.0405, 0.07, -0.003],
    [-0.042, 0.1, 0.006],
  ];
  const N = [[1, 0.1], [1, 0], [1, -0.2], [0.6, -0.8], [0, -1], [-0.6, -0.8], [-1, -0.2], [-1, 0], [-1, 0.1]].map(([x, y]) => V(side * x, y, 0).normalize());
  b.strap(P.map(([x, y, z]) => V(ax + side * x, y, z)), w, 0.0016, (p, i) => N[i]);
}

// US M1938 dismounted leggings: canvas to the calf, closed on the outside of
// the leg by one lace running through eyelets in the front edge and round
// hooks on the back one, a strap under the instep.
export function buildLegging(b, side, { lod = 0, color, lace = 0x6e6244, hooks = 0x6a6048, seed = 1 } = {}) {
  b.bones(footLegWeights(side));
  b.material(CELL.duck);
  b.paint(color);
  b.part();
  const k0 = wrapK(0.402);
  const fold = wrapCloth(b, side, k0, { lod, seed, color });
  if (lod) return;
  // The front edge lapped over the back one: a doubled strip with a hard edge.
  const kEnd = WRAP.length - 1;
  const A = 0.12; // where the edge is, a little in front of the outside
  const ks = [k0 + 0.02, ...steps(Math.ceil(k0 + 0.3), 7, 7 - Math.ceil(k0 + 0.3)), 7.7, 8.4, 9.2, kEnd - 0.02];
  b.part(false);
  skin(b, wrapCuts, side, ks, [A - 0.02, A, A + 0.3, A + 0.33], {
    lift: (k, a) => fold(k, a) + (a < A - 0.01 || a > A + 0.31 ? 0.0002 : 0.0028),
    shade: (k, a) => (a < A - 0.01 ? 0.35 : a > A + 0.31 ? 0.6 : 1.04),
  });
  // Eyelets in the front strip, hooks behind the edge, and the lace between.
  const n = 8;
  const kAt = (i) => lerp(k0 + 0.45, 9.35, i / (n - 1));
  const nrm = V(0, 0, 0);
  const at = (i, a, l) => cutPoint(wrapCuts, side, kAt(i), a, V(0, 0, 0), fold(kAt(i), a) + l);
  const eyeA = A + 0.15,
    hookA = A - 0.22;
  b.material(CELL.metal, 0);
  b.paint(hooks);
  for (let i = 0; i < n; i++) {
    stud(b, at(i, eyeA, 0.0029), cutNormal(wrapCuts, side, kAt(i), eyeA, nrm), 0.005, 0.0008, 6);
    if (i < n - 1) {
      const p = at(i + 0.5, hookA, 0.0012);
      b.strap([p.clone().add(V(0, 0, -0.005)), p.clone().add(V(side * 0.0035, 0, -0.001)), p.clone().add(V(side * 0.0008, 0, 0.005))], 0.0065, 0.001, () => V(side, 0, 0.1), { flat: true });
    }
  }
  b.material(CELL.duck);
  b.paint(lace);
  const N = () => V(side, 0, -0.1);
  for (let i = 0; i < n - 1; i++) {
    b.strap([at(i, eyeA, 0.0042), at(i + 0.25, A - 0.03, 0.0042), at(i + 0.5, hookA - 0.03, 0.0046)], 0.0038, 0.001, N, { flat: true });
    b.strap([at(i + 0.5, hookA - 0.03, 0.0046), at(i + 0.75, A - 0.03, 0.0042), at(i + 1, eyeA, 0.0042)], 0.0038, 0.001, N, { flat: true });
  }
  instepStrap(b, side, new THREE.Color(color).multiplyScalar(0.8), CELL.webbing);
}

// German ankle gaiters (Gamaschen): a short canvas cuff over the top of the
// ankle boot and the trouser bottom, drawn tight by two leather straps with
// buckles on the outside.
export function buildGaiter(b, side, { lod = 0, color, strap, metal = 0x8c8a7c, seed = 1 } = {}) {
  b.bones(footLegWeights(side));
  b.material(CELL.duck);
  b.paint(color);
  b.part();
  const k0 = wrapK(0.245);
  const fold = wrapCloth(b, side, k0, { lod, seed, color, fit: 0.0015 });
  if (lod) return;
  const nrm = V(0, 0, 0);
  for (const y of [0.212, 0.163]) {
    const k = wrapK(y);
    const h = 0.17; // half the strap's width, in cuts (~6.5 mm)
    // The canvas pinched in under the strap would hide it: it lies on top.
    b.material(CELL.leather, 0.1);
    b.paint(strap);
    b.part();
    skin(b, wrapCuts, side, [k - h, k - h, k + h, k + h].map((q, i) => q + (i === 0 ? -0.004 : i === 3 ? 0.004 : 0)), around(20, -PI / 2), {
      closed: true,
      lift: (q, a) => fold(k, a) + (Math.abs(q - k) > h + 0.002 ? 0 : 0.0021),
    });
    // The buckle, and the free end of the strap past it.
    const at = (a, l) => cutPoint(wrapCuts, side, k, a, V(0, 0, 0), fold(k, a) + l);
    b.part(false);
    b.strap([at(0.05, 0.0024), at(-0.25, 0.0042), at(-0.5, 0.0036), at(-0.72, 0.005)], 0.0125, 0.0014, (p, i) => cutNormal(wrapCuts, side, k, [0.05, -0.25, -0.5, -0.72][i], nrm).clone(), { flat: true });
    b.material(CELL.metal, 0.3);
    b.paint(metal);
    const c = at(0.08, 0.0032);
    const n = cutNormal(wrapCuts, side, k, 0.08, nrm).clone();
    const t = V(0, 0, 0).crossVectors(V(0, 1, 0), n).normalize();
    for (const [du, dv, w, l] of [[0, 0.0085, 0.0026, 0.0175], [0, -0.0085, 0.0026, 0.0175], [0.0085, 0, 0.0196, 0.0026], [-0.0085, 0, 0.0196, 0.0026], [0.001, 0, 0.0024, 0.0125]]) {
      const p = c.clone().addScaledVector(t, du).add(V(0, dv, 0));
      const u = t.clone().multiplyScalar(l / 2);
      b.strap([p.clone().sub(u), p.clone().add(u)], w, 0.001, () => n, { flat: true });
    }
  }
}

// Soviet puttees (obmotki): a two-metre strip of wool ~10 cm wide wound from
// the ankle up, so each turn lies over the top edge of the one below, tied off
// with tape under the knee. The rows of the grid follow the winding; it closes
// on itself one turn further on.
export function buildPuttee(b, side, { lod = 0, color, tape = 0x8a8064, turns = 7, seed = 1 } = {}) {
  b.bones(footLegWeights(side));
  // (The cell of a coarse plain weave: wool cloth's would draw a trouser seam
  // down them.)
  b.material(CELL.duck);
  b.paint(color);
  b.part();
  const k0 = wrapK(0.409),
    kEnd = WRAP.length - 1 - 0.35;
  if (lod) {
    const ks = lod === 1 ? [k0, 3, 5.5, 7.6, 9, kEnd] : [k0, kEnd];
    skin(b, wrapCuts, side, ks, around([0, 10, 6][lod], -PI / 2), { closed: true });
    return;
  }
  const seg = 18;
  // Rows: where in each turn, how far out. Going down a turn: from under the
  // turn above, over the leg, out to the turn's own lower edge, and in again.
  const ROW = [[0, 0], [0.45, 0.0012], [0.94, 0.0029], [0.985, 0.0021]];
  const vs = [];
  for (let t = -1; t <= turns; t++) for (let r = 0; r < ROW.length; r++) vs.push(t * ROW.length + r);
  const base = b.count;
  const as = around(seg, -PI / 2);
  const place = (a, v) => {
    const t = Math.floor(v / ROW.length);
    const [ph, l] = ROW[v - t * ROW.length];
    // (The winding is never quite even.)
    const un = 0.13 * (noise1(t * 3.1 + (a + PI / 2) * 0.48, seed) - 0.5);
    const T = t + ph + (a + PI / 2) / (2 * PI) + un * Math.sin(ph * PI) * 0.6;
    const f = T / turns;
    return [k0 + (kEnd - k0) * Math.min(1, Math.max(0, f)), f > 0 && f < 1 ? l : f >= 1 ? 0.0005 : 0];
  };
  b.grid(
    as,
    vs,
    (a, v, o) => {
      const [k, l] = place(a, v);
      cutPoint(wrapCuts, side, k, a, o, l + 0.0004);
    },
    { normal: (p, o) => o.set(p.x - BIND[side < 0 ? B.footL : B.footR].x, 0, p.z - 0.02) },
  );
  // Where the winding meets itself, both sides take the same normal; and the
  // cloth is darker in the step under each edge.
  const cols = seg + 1;
  for (let j = 0; j + ROW.length < vs.length; j++) {
    const p = (base + j * cols + seg) * 3,
      q = (base + (j + ROW.length) * cols) * 3;
    const N = b.nor;
    const x = N[p] + N[q],
      y = N[p + 1] + N[q + 1],
      z = N[p + 2] + N[q + 2];
    const L = Math.hypot(x, y, z) || 1;
    N[p] = N[q] = x / L;
    N[p + 1] = N[q + 1] = y / L;
    N[p + 2] = N[q + 2] = z / L;
  }
  for (let j = 0; j < vs.length; j++) {
    const r = ((vs[j] % ROW.length) + ROW.length) % ROW.length;
    const f = [0.55, 0.95, 1.1, 0.6][r];
    for (let i = 0; i < cols; i++) for (let q = 0; q < 3; q++) b.col[(base + j * cols + i) * 3 + q] *= f;
  }
  // The inside of the lower edge.
  b.paint(new THREE.Color(color).multiplyScalar(0.4));
  skin(b, wrapCuts, side, [kEnd, kEnd - 0.05], as, { closed: true, lift: (k) => (k === kEnd ? 0.0009 : -0.0035) });
  // The tape, twice round, and its two ends hanging from the knot outside.
  b.material(CELL.cotton);
  b.paint(tape);
  b.part(false);
  const kt = wrapK(0.374);
  skin(b, wrapCuts, side, [kt - 0.17, kt + 0.17], as, { closed: true, lift: (k, a) => 0.0044 + 0.0004 * Math.sin(a * 5) });
  const nrm = V(0, 0, 0);
  const at = (k, a, l) => cutPoint(wrapCuts, side, k, a, V(0, 0, 0), l);
  b.strap([at(kt, 0.05, 0.005), at(kt + 0.5, 0.0, 0.007), at(kt + 1.05, 0.1, 0.0045)], 0.009, 0.001, () => cutNormal(wrapCuts, side, kt, 0, nrm).clone(), { flat: true });
  b.strap([at(kt, 0.12, 0.005), at(kt + 0.4, 0.25, 0.007), at(kt + 0.75, 0.24, 0.0045)], 0.009, 0.001, () => cutNormal(wrapCuts, side, kt, 0.1, nrm).clone(), { flat: true });
  b.box(at(kt, 0.08, 0.006), [0.009, 0.011, 0.012], { r: 0.003, seg: [6, 2] });
}
