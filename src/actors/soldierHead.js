// The person under the uniform: head and face (skull, brow, eye sockets,
// eyes and lids, nose, cheekbones, lips, chin, jaw, ears, hair, stubble), neck,
// hands with jointed fingers and, for rolled sleeves, forearms. Shapes vary by
// a seeded set of person parameters (personParams in soldierKit.js).
//
// Head sizes (US Army 1946 survey, means; est. where not listed): head length
// 196 mm, breadth 153 mm, chin to vertex 232 mm, bizygomatic breadth 140 mm,
// bigonial breadth 110 mm, ear length 63 mm, nose 52 x 35 mm.
import * as THREE from 'three';
import { B, HEAD_CENTER, HAND_JOINTS, FINGER_NAMES, FINGER_BONES, handPoint } from './soldierRig.js';
import { SkinBuilder, smooth01, setN, rigid } from './soldierGeo.js';
import { CELL } from './soldierMaterials.js';
import { interpRows, lerp, noise3, chainPoint, armChain, bodySpheres } from './soldierBody.js';
import { handMesh } from './handMesh.js';
import { headMesh, headShape, headUV, faceUV } from './headMesh.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;
const se = (c, e) => Math.sign(c) * Math.pow(Math.abs(c), e);
const g2 = (dx, dy, rx, ry) => Math.exp(-(dx * dx) / (rx * rx) - (dy * dy) / (ry * ry));
const sstep = (a, b, x) => smooth01(a, b, x);
const HC = HEAD_CENTER;

// Head rows relative to HEAD_CENTER: [y, halfWidth, zFront (midline, before
// features), zBack].
const HEAD_ROWS = [
  [-0.124, 0.006, -0.06, -0.03],
  [-0.119, 0.03, -0.074, -0.012],
  [-0.11, 0.044, -0.083, 0.008],
  [-0.098, 0.052, -0.087, 0.028],
  [-0.083, 0.058, -0.089, 0.048],
  [-0.065, 0.063, -0.09, 0.066],
  [-0.045, 0.067, -0.09, 0.082],
  [-0.025, 0.071, -0.09, 0.094],
  [-0.005, 0.0735, -0.089, 0.101],
  [0.015, 0.0755, -0.091, 0.105],
  [0.035, 0.0765, -0.088, 0.106],
  [0.058, 0.0745, -0.082, 0.104],
  [0.08, 0.068, -0.071, 0.096],
  [0.1, 0.055, -0.055, 0.081],
  [0.113, 0.035, -0.033, 0.057],
  [0.12, 0.012, -0.01, 0.025],
  [0.1225, 0.001, 0.0, 0.006],
];
export const EYE_Y = 0.001; // eye center height relative to HEAD_CENTER
export const EYE_X = 0.0325;
export const EYE_Z = -0.071;
export const EYE_R = 0.0118;

// Face shape from the person parameters (see personParams).
function faceShape(p) {
  const s = p.shape || {};
  return {
    jaw: s.jaw ?? 1,
    chin: s.chin ?? 1,
    width: s.width ?? 1,
    nose: s.nose ?? 1,
    noseW: s.noseW ?? 1,
    noseBridge: s.noseBridge ?? 1, // height of the bridge (low = flatter, Central Asian)
    noseHook: s.noseHook ?? 0, // aquiline (+) / snub (-)
    brow: s.brow ?? 1,
    cheek: s.cheek ?? 1,
    cheekY: s.cheekY ?? 0,
    lips: s.lips ?? 1,
    eyeSize: s.eyeSize ?? 1,
    eyeSpace: s.eyeSpace ?? 1,
    lid: s.lid ?? 0, // upper lid fold (1 = epicanthic)
    lidOpen: s.lidOpen ?? 1,
    length: s.length ?? 1, // face length
    forehead: s.forehead ?? 1,
    earSize: s.earSize ?? 1,
    earOut: s.earOut ?? 1,
    skull: s.skull ?? 1, // head length
    gaunt: s.gaunt ?? 0, // hollow cheeks
  };
}

// The nose, by height (over the length of the face): how far it stands out, and half its width.
const NOSE_OUT = [
  // (The underside is a short step, not a long shelf: lit from above, a
  // long one was a dark patch over the lip, like a small moustache.)
  [-0.056, 0.003],
  [-0.05, 0.0075],
  [-0.045, 0.0145],
  [-0.04, 0.0195],
  [-0.034, 0.021],
  [-0.026, 0.0188],
  [-0.016, 0.0152],
  [-0.006, 0.011],
  [0.004, 0.0065],
  [0.012, 0.0035],
  [0.02, 0.0012],
  [0.028, 0.0],
];
const NOSE_HALF = [
  [-0.05, 0.0105],
  [-0.042, 0.0158],
  [-0.034, 0.0148],
  [-0.02, 0.0115],
  [0.0, 0.0095],
  [0.02, 0.0095],
];

// Feature offsets toward the front (meters, + = forward) at face point (x, y).
function faceRelief(f, x, y) {
  const ax = Math.abs(x);
  let d = 0;
  // Nose: a rounded ridge from the nasion to the tip, then the columella.
  {
    const ny = y / f.length;
    const prof = interpRows(
      NOSE_OUT,
      Math.max(-0.056, Math.min(0.028, ny)),
    )[1];
    const hook = f.noseHook * 0.003 * Math.exp(-(((ny + 0.016) / 0.012) ** 2));
    const bridge = lerp(0.55, 1, f.noseBridge) * (ny > -0.03 ? 1 : 1) ;
    const depth = (prof * (ny > -0.026 ? bridge : 1) + hook) * f.nose;
    const hw = interpRows(
      NOSE_HALF,
      Math.max(-0.05, Math.min(0.02, ny)),
    )[1] * f.noseW;
    const r = ax / hw;
    if (r < 1.6 && ny > -0.058 && ny < 0.03) d += depth * Math.max(0, 1 - r * r * 0.62) ** 1.4;
    // Nostril wings (alae).
    const ay = ny + 0.04;
    d += 0.0085 * f.nose * g2(ax - 0.0145 * f.noseW, ay, 0.008 * f.noseW, 0.007);
    // The groove round the wings.
    d -= 0.002 * Math.exp(-(((Math.hypot((ax - 0.0145 * f.noseW) / 1.1, ay * 1.2) - 0.0095) / 0.0018) ** 2)) * (ay > -0.006 ? 1 : 0.4);
  }
  // Brow ridge and glabella.
  const bY = y - 0.019;
  d += 0.0068 * f.brow * Math.exp(-((bY / 0.0085) ** 2)) * sstep(0.066, 0.036, ax);
  d += 0.0035 * f.brow * g2(x, y - 0.014, 0.013, 0.01);
  // Eye sockets: deep behind the eyeball (its front pokes out through the lids).
  const es = f.eyeSpace;
  const ex = ax - EYE_X * es,
    ey = y - EYE_Y;
  const sock = g2(ex, ey, 0.019 * f.eyeSize, 0.0125 * f.eyeSize);
  d -= 0.0098 * sock;
  // Soft hollow under the brow, above the lid (deeper set eyes with a lower lid fold).
  d -= 0.003 * (1 - f.lid * 0.7) * g2(ex, y - 0.011, 0.016, 0.005);
  // Cheekbones forward and out; hollow cheeks under them.
  d += 0.0085 * f.cheek * g2(ax - 0.052, y + 0.02 + f.cheekY, 0.019, 0.015);
  // (Every soldier a little lean in the cheek; `gaunt` more so.)
  d -= 0.004 * (0.35 + f.gaunt) * g2(ax - 0.045, y + 0.06, 0.016, 0.018);
  // Upper lip, philtrum, lower lip, mouth line.
  const lip = f.lips;
  d += 0.0045 * lip * g2(x, y + 0.059, 0.022, 0.0075) - 0.0013 * g2(x, y + 0.053, 0.0035, 0.006);
  // The upper lip stands forward under the nose (the teeth behind it).
  d += 0.0028 * g2(x, y + 0.051, 0.017, 0.0065);
  d += 0.0055 * lip * g2(x, y + 0.0755, 0.019, 0.0062);
  d -= 0.0026 * Math.exp(-(((y + 0.0675) / 0.0014) ** 2)) * sstep(0.026, 0.018, ax);
  // Mentolabial groove and chin.
  d -= 0.0025 * g2(x, y + 0.088, 0.02, 0.005);
  d += 0.008 * f.chin * g2(x, y + 0.104, 0.024, 0.014);
  // Nasolabial folds.
  const nl = Math.abs(ax - (0.019 + (-(y + 0.04)) * 0.38));
  if (y < -0.035 && y > -0.075) d -= 0.0021 * Math.exp(-((nl / 0.0032) ** 2)) * sstep(-0.035, -0.045, y);
  // Temples.
  d -= 0.003 * g2(ax - 0.062, y - 0.032, 0.012, 0.02);
  return d;
}

// Angles round the far head, and its rows.
const HEAD_ANGLES = Array.from({ length: 9 }, (_, i) => -PI + (i / 8) * 2 * PI);
// (The lowest is the edge of the jaw, not the point under it: from there to the
// next row up every man had a chin like a wedge.)
const HEAD_HEIGHTS = [-0.1135, -0.088, -0.046, 0.004, 0.056, 0.1225];

// A point of the head surface; th: angle from the front (+ = toward +X).
const _hr = [0, 0, 0, 0];
export function headPoint(f, th, y, out) {
  const rows = HEAD_ROWS;
  const yl = y;
  interpRows(rows, yl, _hr);
  const a0 = _hr[1],
    zf0 = _hr[2],
    zb0 = _hr[3];
  const jaw = yl < -0.045 ? lerp(1, f.jaw, smooth01(-0.045, -0.085, yl)) : 1;
  // Broad cheekbones widen the face around their height.
  const a = a0 * jaw * f.width * (1 + (f.cheek - 1) * 0.3 * Math.exp(-(((yl + 0.018) / 0.022) ** 2)));
  const zf = zf0 * (yl < -0.07 ? lerp(1, f.chin, smooth01(-0.07, -0.1, yl)) : 1);
  const zb = zb0 * f.skull;
  const s = Math.sin(th),
    c = Math.cos(th);
  const front = c > 0;
  const e = front ? 2 / 2.5 : 2 / 2.05;
  const cz = (zf + zb) / 2;
  const depth = front ? cz - zf : zb - cz;
  const x = se(s, e) * a;
  let z = cz - se(c, e) * depth;
  // Facial relief on the front.
  if (front) z -= faceRelief(f, x, yl) * smooth01(0.0, 0.5, c);
  // Forehead slope.
  if (yl > 0.03) z += (f.forehead - 1) * 0.02 * (yl - 0.03) * Math.max(0, c);
  out.set(x, yl, z);
  return out.add(HC);
}

// Skin color painter for the far head: his tone as the near one has it, a
// little shade under the jaw; how much hair grows there goes into b.gloss. The
// brows, eyes, lips and stubble are in the face's texture (CELL.face).
function headPainter(b, p, helmet) {
  const tan = tanned(p);
  return (x, y, z, col) => {
    const ly = y - HC.y,
      lz = z - HC.z;
    col.copy(tan);
    // (Only from the corner of the jaw back: its few points are far apart, and
    // shade on the chin spread up over the cheeks like a beard.)
    if (ly < -0.08) col.multiplyScalar(1 - 0.3 * sstep(-0.08, -0.11, ly) * sstep(-0.07, -0.02, lz));
    if (helmet && lz < -0.03) col.multiplyScalar(1 - 0.12 * sstep(-0.01, 0.04, ly));
    // (Below nothing: skin whose drawn stubble and lines the shader lightens, or
    // from far off, smeared over a face of a few pixels, they are a beard.)
    // (Its rows of points are far apart: the hair at the nape needs one of them.)
    const hair = hairMask(x, lz > 0.03 ? ly + 0.02 : ly, lz, p);
    b.gloss = hair < 0.1 ? -0.8 : hair;
  };
}
// (Tanned and weathered like the backs of his hands: a summer outdoors.)
const tanned = (p) =>
  p.skin
    .clone()
    .multiplyScalar(0.86)
    .lerp(new THREE.Color(0.3, 0.168, 0.106), (p.tone ?? 0) >= 5 ? 0.03 : 0.12);
// 0..1 hair coverage on the scalp (ly, lz relative to the head center).
function hairMask(x, ly, lz, p) {
  const ax = Math.abs(x);
  // Hairline: forehead at ~+0.072, temples recede, around the ears, nape at -0.06.
  const front = lz < -0.03;
  let line;
  if (front) line = 0.072 + (p.recede || 0) * 0.02 - 0.03 * sstep(0.03, 0.068, ax) + 0.01 * sstep(0.055, 0.07, ax);
  else line = lz < 0.015 ? 0.022 - 0.02 * sstep(-0.03, 0.01, lz) : -0.058 + 0.02 * sstep(0.03, 0.0, ax);
  // Around the ears (no hair just above and behind them).
  if (!front && ax > 0.06 && lz > -0.02 && lz < 0.035 && ly < 0.025) line = 0.026;
  const sides = p.sides ?? 0.8; // short sides fade toward the skin
  const m = sstep(line - 0.004, line + 0.006, ly);
  const fade = ly < 0.04 && ax > 0.055 ? sides : 1;
  return m * fade * 0.94;
}

// The head: surface, eyes and lids, ears, hair. opts: info (the outfit's: its
// headgear covers the top, and it and the collar shade the face), lod.
export function buildHead(b, p, { lod = 0, info = {} } = {}) {
  // Near and at the middle distance: the sculpted head (with its neck).
  if (lod < 2) return buildSculptedHead(b, p, { lod, info });
  const helmet = info.headgear === 'helmet' || info.headgear === 'tank';
  const f = faceShape(p);
  b.bones(B.head);
  b.material(CELL.face);
  b.paint(p.skin);
  const ths = HEAD_ANGLES,
    ys = HEAD_HEIGHTS;
  const uvs = [];
  b.colorFn = headPainter(b, p, helmet);
  b.part();
  b.grid(ths, ys, (th, y, out) => uvs.push(faceUV(headPoint(f, th, y, out))), { center: HC.clone().add(V(0, 0, 0.01)), wrapU: true, uv: (i, j) => uvs[j * ths.length + i] });
  b.colorFn = null;
  // Ears.
  for (const s of [-1, 1]) buildEar(b, s, f, p);
  shadeByBody(b, info, 0.24);
}

function buildEar(b, s, f, p) {
  const c = V(HC.x + s * 0.0735 * f.width, HC.y - 0.012, HC.z + 0.012);
  const out = 0.32 * f.earOut;
  b.bones(B.head);
  b.material(CELL.skin);
  b.paint(tanned(p).lerp(p.lips, 0.12 * (p.ruddy || 1)));
  b.part();
  b.ellipsoid([c.x + s * Math.cos(out) * 0.004, c.y, c.z + 0.004], [0.006, 0.031 * f.earSize, 0.017 * f.earSize], { nu: 4, nv: 2 });
}

// The head and neck are shaded by the body, the collar and the headgear (the
// hands are on the gun, so not by where they hang in the bind pose).
function shadeByBody(b, info, strength, from = 0) {
  b.bakeSphereAO(info.spheres || bodySpheres(info.headgear), strength, from, b.count, { inside: 'edge' });
}

// Adds ready made lists to a builder: what does not differ from man to man is
// kept as lists (o: pos, nor, uv, si, sw, mat, idx), and only colors are worked
// out for each. col: r, g, b a vertex.
function put(b, o, col, pos = o.pos, nor = o.nor, mat = o.mat) {
  const base = b.count,
    n = pos.length / 3,
    idx = o.idx;
  const from = { pos, nor, uv: o.uv, col, si: o.si, sw: o.sw, mat };
  b.part();
  if (b.fast) {
    while (b.prim.length < base + n || b.idx.length < b.ni + idx.length) b._longer();
    for (const k in from) b[k].set(from[k], base * (from[k].length / n));
    b.prim.fill(b.primId, base, base + n);
    const to = b.idx;
    for (let i = 0, q = b.ni; i < idx.length; i++) to[q++] = base + idx[i];
    b.n = base + n;
    b.ni += idx.length;
    return;
  }
  for (const k in from) for (let i = 0, a = b[k], l = from[k]; i < l.length; i++) a.push(l[i]);
  for (let i = 0; i < n; i++) b.prim.push(b.primId);
  for (let i = 0; i < idx.length; i++) b.idx.push(base + idx[i]);
}
// The lists of a small builder, as put() takes them.
const listsOf = (w) => ({ pos: new Float32Array(w.pos), nor: new Float32Array(w.nor), uv: new Float32Array(w.uv), si: new Uint8Array(w.si), sw: new Float32Array(w.sw), idx: new Uint16Array(w.idx), n: w.count });
// Lists of numbers that are only needed until put() has copied them, used again
// for the next man: `n` long, their numbers whatever was left in them.
const spare = {};
function scratch(name, n) {
  if (!(spare[name]?.length >= n)) spare[name] = new Float32Array(n);
  return spare[name].subarray(0, n);
}

// Men whose heads and hands are made of the same parts have the same texture
// places, bones and triangles in them, whoever they are (soldierStore.js keeps
// them once): the name of the set, or null if this man's are his own (far off
// they are cut to his face, and without headgear his hair is).
export function personKind(lod, info) {
  const { headgear, gloves, rolled } = info;
  if (lod > 1 || !(headgear === 'helmet' || headgear === 'tank' || headgear === 'cap')) return null;
  return `${lod}|${headgear === 'cap' ? 'cap' : 'helmet'}|${gloves ? 'gloves' : ''}|${rolled ? armFrom(rolled - 0.03) : ''}`;
}
const armFrom = (from) => from.toFixed(3);

// What is the same on every man's head at a level of detail: where it lies in
// its picture, the bones it moves with, and how much each vertex takes of the
// things that color a face. In the face's picture (headMesh.js headUV) u runs
// from the middle of the face (0) by the eye (0.19) and the ear (0.71) to the
// back (1), v from the collar up by the lips (0.3) and eyes (0.67) to the crown.
const LOOKS = [];
function headLook(lod) {
  if (LOOKS[lod]) return LOOKS[lod];
  const M = headMesh({}, { coarse: lod > 0 });
  const uv = headUV({ coarse: lod > 0 }).slice();
  const n = M.count;
  const P = M.positions;
  const si = new Uint16Array(n * 4),
    sw = new Float32Array(n * 4),
    o = new Float32Array(8);
  const list = () => new Float32Array(n);
  if (lod) {
    // The coarse socket has so few sides that the drawn line of the lashes would
    // smear into the lids: its rim is laid just outside the line.
    for (let i = 0; i < n; i++) {
      const ex = (uv[i * 2] - 0.193) / 0.069,
        ey = uv[i * 2 + 1] - 0.672;
      if (Math.abs(ex) > 1.5 || Math.abs(ey) > 0.035) continue;
      const near = smooth01(1.5, 1.1, Math.abs(ex)) * smooth01(0.035, 0.026, Math.abs(ey));
      uv[i * 2] += Math.sign(ex) * 0.012 * near * smooth01(0.5, 1, Math.abs(ex));
      uv[i * 2 + 1] += (ey > 0 ? 0.0085 : -0.008) * near;
    }
  }
  // (What the head is painted by goes by where a point is; the picture it is
  // drawn with turns back on itself behind the ear, for at the very back of the
  // head it is so coarse that no strand of hair would show.)
  const drawn = uv.slice();
  for (let i = 0; i < n; i++) {
    const back = 1 - (1 - uv[i * 2]) ** (1 / 1.8); // 0 the face .. 1 the back of the head
    const over = Math.max(0, back - 0.59);
    if (over > 0) drawn[i * 2] = 0.8 + 0.88 * Math.min(over, 0.28 - over);
  }
  // The coarse mouth has one point at its corner and a few of the inside of the
  // lips left over, dark ones: together they pinched it small and open. Its lips
  // go by where they are in the picture instead, as wide as the line drawn there.
  let lip = M.lip;
  if (lod) {
    lip = list();
    for (let i = 0; i < n; i++) {
      const u = uv[i * 2],
        v = uv[i * 2 + 1];
      lip[i] = smooth01(0.034, 0.012, Math.abs(v - 0.298)) * smooth01(0.17, 0.1, u);
      if (lip[i] > 0 && u > 0.13) drawn[i * 2 + 1] = 0.301;
    }
  }
  // (And they face ahead of him (mouth: how much): the few points between them
  // looked up and shone white under the dark line, like a mouth hanging open.)
  const mouth = [];
  if (lod)
    for (let i = 0; i < n; i++) {
      const w = 0.85 * smooth01(0.055, 0.03, Math.abs(uv[i * 2 + 1] - 0.3)) * smooth01(0.2, 0.13, uv[i * 2]);
      if (w) mouth.push([i * 3, w]);
    }
  const L = { lip, mouth, uv: drawn, si, sw, sky: new Float32Array(n * 3), blood: list(), burn: list(), brow: list(), thin: list(), socket: list(), shade: list(), hollow: list(), brim: list(), high: list(), low: list(), side: list(), flap: list() };
  const spot = (u, v, cu, cv, ru, rv) => Math.exp(-(((u - cu) / ru) ** 2) - ((v - cv) / rv) ** 2);
  for (let i = 0; i < n; i++) {
    const u = uv[i * 2],
      v = uv[i * 2 + 1],
      ax = Math.abs(P[i * 3] - HC.x),
      ly = P[i * 3 + 1] - HC.y,
      lz = P[i * 3 + 2] - HC.z;
    const h = M.head[i];
    const chest = (1 - h) * smooth01(1.5, 1.44, P[i * 3 + 1]);
    setN(o, [B.head, h, B.neck, 1 - h - chest, B.chest, chest]);
    for (let k = 0; k < 4; k++) (si[i * 4 + k] = o[k]), (sw[i * 4 + k] = o[4 + k]);
    // The sky it sees. (Light that gets into a hollow of skin comes out of it red.)
    // (The few points of the coarse face are not each to stand for a deep fold.)
    // (Never quite dark: between the lips and in the nostrils a black point would show from far off.)
    // (The mouth's hardly at all, its line is drawn; the ear's as it is, or the ear is a flat flap.)
    const open = M.ear[i] > 0.1 ? 0.15 : Math.abs(v - 0.3) < 0.05 && u < 0.2 ? 0.93 : 0.45;
    const sky = lod ? open + (1 - open) * M.sky[i] : Math.min(1, Math.max(0.22, M.sky[i] * 1.12));
    L.sky[i * 3] = sky ** 0.8;
    L.sky[i * 3 + 1] = sky ** 0.95;
    L.sky[i * 3 + 2] = sky ** 1.02;
    // Blood near the surface: cheeks, the end of the nose, ears, round the eyes, the chin.
    L.blood[i] = 0.34 * spot(u, v, 0.25, 0.49, 0.13, 0.1) + 0.42 * spot(u, v, 0.02, 0.49, 0.075, 0.08) + 0.75 * M.ear[i] + 0.2 * spot(u, v, 0.19, 0.66, 0.11, 0.05) + 0.16 * spot(u, v, 0.02, 0.2, 0.08, 0.05);
    // Where the sun burns: the nose, the cheekbones, the tops of the ears, the back of the neck; without a helmet the brow.
    const lids = 1 - 0.8 * spot(u, v, 0.19, 0.67, 0.12, 0.045);
    L.burn[i] = lids * (spot(u, v, 0.03, 0.55, 0.08, 0.12) + 0.8 * spot(u, v, 0.28, 0.58, 0.14, 0.08) + 0.7 * spot(u, v, 0.72, 0.68, 0.09, 0.08) + 0.7 * smooth01(0.7, 0.9, u) * smooth01(0.35, 0.2, v));
    L.brow[i] = lids * 0.5 * spot(u, v, 0, 0.82, 0.3, 0.06);
    // Thin skin round the eyes: darker, more so on a tired man.
    L.thin[i] = spot(u, v, 0.175, 0.628, 0.075, 0.022);
    L.socket[i] = 0.42 * spot(u, v, 0.105, 0.67, 0.034, 0.04) + 0.3 * spot(u, v, 0.18, 0.7, 0.1, 0.028);
    // Under the jaw.
    L.shade[i] = 1 - 0.2 * smooth01(0.185, 0.13, v) * smooth01(0.62, 0.45, u);
    L.hollow[i] = 0.12 * spot(u, v, 0.33, 0.37, 0.13, 0.12);
    L.brim[i] = u < 0.5 ? 0.1 * smooth01(0.6, 0.78, v) : 0;
    // His hair: the height it starts at (`high`: further up on a man whose
    // hairline recedes), over how much height it thickens, and how far it is
    // the cropped sides. Over the temple, down before the ear as a sideburn,
    // round over the ear, and down behind it to the nape.
    const fore = smooth01(0.5, 0.36, u);
    const burnside = smooth01(0.53, 0.58, u) * smooth01(0.69, 0.66, u);
    const nape = smooth01(0.77, 0.84, u);
    let line = lerp(lerp(0.004, 0.032, smooth01(0.6, 0.52, u)), 0.064 + 0.01 * smooth01(0.035, 0.06, ax), fore);
    line = lerp(line, -0.024, burnside);
    line = lerp(line, lerp(-0.03, -0.062, smooth01(0.82, 0.95, u)), nape);
    L.low[i] = M.ear[i] > 0.12 ? 9 : line;
    L.high[i] = fore;
    L.side[i] = smooth01(0.42, 0.54, u) * smooth01(0.055, 0.02, ly);
    if (lod === 0 && M.ear[i] > 0.05) L.flap[i] = 1;
  }
  // The triangles under a helmet's shell, which nobody sees, are left out.
  const covered = [];
  for (let t = 0; t < M.index.length; t += 3) {
    let low = Infinity;
    for (let k = 0; k < 3; k++) low = Math.min(low, P[M.index[t + k] * 3 + 1] - HC.y);
    if (low < 0.1) covered.push(M.index[t], M.index[t + 1], M.index[t + 2]);
  }
  L.covered = Uint16Array.from(covered);
  return (LOOKS[lod] = L);
}

// How the kit shades the head, for each outfit once (on the plain head: the
// same for every man in it to within a shade nobody could tell). What the body
// and headgear hide of the sky is kept for all outfits, what the clothes hide
// for all with those clothes: only the gear is new each time.
const KIT_SHADE = new WeakMap(); // the outfit's info, and each set of clothes' spheres -> [by level of detail]
const BODY_SHADE = {};
function kitShade(info, lod) {
  const M = headMesh({}, { coarse: lod > 0 });
  const n = M.count;
  const w = new SkinBuilder(1);
  w.pos = M.positions;
  w.nor = M.normals;
  const light = (spheres) => w.sphereLight(new Float32Array(n).fill(1), spheres, 0, n, 'edge');
  const once = (of, make) => {
    let kept = KIT_SHADE.get(of);
    if (!kept) KIT_SHADE.set(of, (kept = []));
    return (kept[lod] ??= make());
  };
  return once(info, () => {
    const [body, clothes, gear] = info.sphereSets || [info.spheres || bodySpheres(info.headgear), [], []];
    const vis = light(gear);
    const a = info.sphereSets ? (BODY_SHADE[`${info.headgear}|${lod}`] ??= light(body)) : light(body),
      c = once(clothes, () => light(clothes));
    for (let i = 0; i < n; i++) vis[i] = 1 - 0.75 * (1 - vis[i] * a[i] * c[i]);
    return vis;
  });
}

// The sculpted head and neck (headMesh.js: MakeHuman's, shaped for this man).
// Painted on the mesh here: his skin tone, blood near the surface (cheeks,
// nose, ears, lids), the sun, the shade in the hollows and under the jaw. The
// fine things (pores, brows, lash lines, the line of the lips, stubble, strands
// of hair, lines of age, dirt) come from the face's own texture and shader
// (soldierMaterials.js CELL.face), point by point, with the man's coloring in
// setSoldierWear. Its eyes are the game's own.
function buildSculptedHead(b, p, { lod = 0, info = {} } = {}) {
  const helmet = info.headgear === 'helmet' || info.headgear === 'tank';
  const earsIn = info.headgear === 'tank';
  const covers = helmet || info.headgear === 'cap';
  const M = headMesh(headShape(p), { coarse: lod > 0 });
  const L = headLook(lod);
  const kit = kitShade(info, lod);
  const n = M.count;
  const P = M.positions,
    N = M.normals;
  // (The coarse head's normals are his alone: headMesh picks them out anew.)
  for (const [q, w] of L.mouth) {
    const y = lerp(N[q + 1], 0.12, w),
      z = lerp(N[q + 2], -0.95, w);
    const l = Math.hypot(N[q], y, z);
    N[q] /= l;
    N[q + 1] = y / l;
    N[q + 2] = z / l;
  }
  const dark = smooth01(3.5, 6, p.asian ? 0 : (p.tone ?? 0));
  const tan = tanned(p);
  // Blood under the skin, a burn from the sun, the paler brow a helmet has kept.
  const blood = [1.04, 0.75, 0.7],
    burn = [1.0, 0.84, 0.77],
    hollow = [0.74, 0.63, 0.64];
  const lipC = p.lips.clone().multiplyScalar(0.86);
  const ruddy = (p.ruddy ?? 1) * (1 - 0.55 * dark);
  const sunned = (p.burn || 0) * (1 - dark);
  const tired = 0.18 + 0.55 * (p.tired ?? 0.3);
  const gaunt = p.shape?.gaunt ?? 0;
  const T = [tan.r, tan.g, tan.b],
    LIP = [lipC.r, lipC.g, lipC.b];
  const col = scratch('col', n * 3),
    mat = scratch('mat', n * 2);
  const pos = earsIn ? P.slice() : P;
  const recede = (p.recede || 0) * 0.016,
    sides = p.sides ?? 0.8;
  for (let i = 0; i < n; i++) {
    const lip = 0.8 * L.lip[i];
    const wb = Math.min(0.85, L.blood[i] * ruddy) * (1 - lip);
    const ws = sunned > 0 ? sunned * Math.min(1, L.burn[i] + (helmet ? 0 : L.brow[i])) : 0;
    const wh = Math.min(0.8, tired * L.thin[i] + L.socket[i]);
    const sh = kit[i] * L.shade[i] * (1 - gaunt * L.hollow[i]) * (helmet ? 1 - L.brim[i] : 1);
    for (let k = 0; k < 3; k++) {
      const t = T[k];
      let c = t + (LIP[k] - t) * lip;
      c += (t * blood[k] - c) * wb;
      c += (t * burn[k] - c) * ws;
      c += (t * hollow[k] - c) * wh;
      col[i * 3 + k] = c * sh * L.sky[i * 3 + k];
    }
    // How much hair grows there. (The shader turns it into strands that thin
    // out one by one: cropped short at the sides and the nape.)
    const ly = P[i * 3 + 1] - HC.y;
    const line = L.low[i] + recede * L.high[i];
    const over = lerp(0.014, 0.034, L.side[i]);
    mat[i * 2] = CELL.face;
    mat[i * 2 + 1] = smooth01(line - 0.003, line + over, ly) * lerp(1, 0.62 + 0.4 * sides, L.side[i]);
    // (A tank helmet's flaps press the ears flat.)
    if (earsIn && L.flap[i]) pos[i * 3] = Math.min(0.07, Math.max(-0.07, P[i * 3]));
  }
  L.idx = helmet ? L.covered : M.index;
  put(b, L, col, pos, N, mat);
  // The hair itself, on a man without headgear: a thin cap over the scalp,
  // clipped short at the sides; drawn like the scalp under it, so its edge does
  // not show.
  if (!covers) {
    const top = p.hairTop ?? 0.012;
    const slot = new Map();
    const at = [];
    const idx = [];
    const vert = (i) => {
      if (!slot.has(i)) slot.set(i, at.push(i) - 1);
      return slot.get(i);
    };
    for (let t = 0; t < M.index.length; t += 3) {
      const [i0, i1, i2] = [M.index[t], M.index[t + 1], M.index[t + 2]];
      // (Where there is hair at any corner: the cap's edge lies on the skin.)
      if (Math.max(mat[i0 * 2 + 1], mat[i1 * 2 + 1], mat[i2 * 2 + 1]) < 0.45) continue;
      idx.push(vert(i0), vert(i1), vert(i2));
    }
    const pick = (src, w) => Float32Array.from({ length: at.length * w }, (_, k) => src[at[Math.floor(k / w)] * w + (k % w)]);
    const out = pick(P, 3);
    at.forEach((i, k) => {
      const ha = mat[i * 2 + 1];
      const thick = ha > 0.45 ? lerp(0.0008, top, smooth01(0.035, 0.09, P[i * 3 + 1] - HC.y)) * smooth01(0.45, 1, ha) + 0.0003 : 0;
      for (let c = 0; c < 3; c++) out[k * 3 + c] += N[i * 3 + c] * thick;
    });
    put(b, { uv: pick(L.uv, 2), si: pick(L.si, 4), sw: pick(L.sw, 4), idx }, pick(col, 3), out, pick(N, 3), pick(mat, 2));
  }
  const from = b.count;
  for (const c of [M.eyes.L, M.eyes.R]) {
    const eye = kept(`eye|${lod}`, () => (lod > 0 ? flatEye(M.eyes.r) : eyeball(M.eyes.r * 0.99)));
    const at = scratch('eye', eye.n * 3);
    for (let i = 0; i < eye.n * 3; i += 3) {
      at[i] = c.x + eye.pos[i];
      at[i + 1] = c.y + eye.pos[i + 1];
      at[i + 2] = c.z + eye.pos[i + 2];
    }
    put(b, eye, oneColor(eye.n, p.eyeColor), at);
  }
  shadeByBody(b, info, 0.75, from);
}

// The eyes, about their own middle: the same on every man, but for their color.
// The middle distance: a flat lens of an eye in the few-sided socket, with the
// same white and iris drawn on it.
function flatEye(r) {
  const b = new SkinBuilder(1);
  b.bones(B.head);
  const [ex, ey, ez] = [0.0155, 0.0088, 0.0066];
  const us = [0, 1, 2, 3, 4, 5, 6].map((i) => i / 6),
    vs = [0, 0.25, 0.5, 0.75, 1];
  const on = (u, v) => [Math.sin(v * PI) * Math.sin(u * 2 * PI) * ex, Math.cos(v * PI) * ey, -Math.sin(v * PI) * Math.cos(u * 2 * PI) * ez];
  b.grid(us, vs, (u, v, o) => o.set(...on(u, v)).add(V(0, -0.0005, -r * 0.47)), { center: V(0, 0, 0), wrapU: true, uv: (i, j) => on(us[i], vs[j]).slice(0, 2).map((q) => q / r) });
  return { ...listsOf(b), mat: oneCell(b.count, CELL.eye) };
}
// An eyeball: the front half, which is all that shows; its white, iris and
// pupil are drawn by the shader (soldierMaterials.js CELL.eye), which reads
// from the uv where on it a point is, in radii from the middle of its front.
function eyeball(r) {
  const b = new SkinBuilder(1);
  b.bones(B.head);
  const azs = [];
  for (let i = 0; i <= 16; i++) azs.push((i / 16) * 2 * PI);
  const at = (az, pol) => [Math.sin(pol) * Math.cos(az), Math.sin(pol) * Math.sin(az)];
  const pols = [0, 0.2, 0.4, 0.62, 0.86, 1.12, 1.4];
  b.grid(azs, pols, (az, pol, out) => out.set(at(az, pol)[0] * r, at(az, pol)[1] * r, -Math.cos(pol) * r), { center: V(0, 0, 0), wrapU: true, uv: (i, j) => at(azs[i], pols[j]) });
  return { ...listsOf(b), mat: oneCell(b.count, CELL.eye) };
}

// The far head's neck, from inside the collar up into the head (the sculpted
// head has its own).
export function buildNeck(b, { lod = 0, person, info = {} } = {}) {
  if (lod < 2) return;
  const from = b.count;
  b.bones((x, y, z, o) => {
    if (y < 1.5) setN(o, [B.chest, 1 - smooth01(1.44, 1.5, y), B.neck, smooth01(1.44, 1.5, y)]);
    else setN(o, [B.neck, 1 - smooth01(1.55, 1.6, y), B.head, smooth01(1.55, 1.6, y)]);
  });
  b.material(CELL.skin);
  b.part();
  const ths = [];
  for (let i = 0; i <= 5; i++) ths.push(-PI + (i / 5) * 2 * PI);
  const sk = tanned(person);
  b.colorFn = (x, y, z, col) => {
    col.copy(sk).multiplyScalar(0.9 + 0.1 * smooth01(1.45, 1.55, y));
  };
  b.grid(
    ths,
    [1.43, 1.5, 1.56, 1.6],
    (th, y, o) => {
      const t = smooth01(1.43, 1.6, y);
      // (A soldier's neck: about 40 cm round, and wider into the shoulders.)
      o.set(Math.sin(th) * lerp(0.08, 0.0635, Math.sqrt(t)), y, lerp(0.025, 0.014, t) - Math.cos(th) * lerp(0.071, 0.064, t));
    },
    { center: V(0, 1.52, 0.02), wrapU: true },
  );
  b.colorFn = null;
  shadeByBody(b, info, 0.35, from);
}

// ---------------------------------------------------------------------------
// Hands. They stand straight in the bind pose (fingers down, palm toward the
// body, thumb forward) and are skinned to the finger bones, which close them
// around a grip. In full detail a sculpted hand (handMesh.js); further off a
// mitten of two blocks and a thumb, then a plain closed hand.
function fingerWeights(side, name) {
  const [b1, b2] = FINGER_BONES[side][name];
  const hand = side < 0 ? B.handL : B.handR;
  const J = HAND_JOINTS[name].map((p) => handPoint(side, p));
  const d1 = J[1].clone().sub(J[0]);
  const l1 = d1.length();
  d1.divideScalar(l1);
  const _q = new THREE.Vector3();
  return (x, y, z, o) => {
    const s = _q.set(x, y, z).sub(J[0]).dot(d1); // along the finger from the base knuckle
    if (s < l1 - 0.006) {
      const t = smooth01(-0.008, 0.006, s);
      return setN(o, [hand, 1 - t, b1, t]);
    }
    const t = smooth01(l1 - 0.006, l1 + 0.005, s);
    setN(o, [b1, 1 - t, b2, t]);
  };
}

// The skin of the hands and forearms: his own, tanned and weathered by a
// summer outdoors on the back, paler and pinker on the palm.
function handTones(p) {
  const skin = p.skin;
  return {
    tan: skin.clone().multiplyScalar(0.76).lerp(new THREE.Color(0.27, 0.15, 0.094), 0.16),
    inside: skin.clone().multiplyScalar(0.84),
    palm: skin.clone().multiplyScalar(0.84).lerp(new THREE.Color(0.6, 0.35, 0.28), 0.18),
  };
}
const RUDDY = [0.42, 0.19, 0.13],
  GRIME = [0.1, 0.075, 0.055];

// Things built the same for every man, kept: the shapes of the hands and
// forearms at each level of detail, for each side, bare or gloved.
const KEPT = new Map();
function kept(key, make) {
  let o = KEPT.get(key);
  if (!o) KEPT.set(key, (o = make()));
  return o;
}

// Which way a surface bends at each vertex: over 0 in a hollow, under 0 on a
// ridge, from where its neighbours lie. (Knuckles, tendons and the grooves
// between them are only a millimetre or two high; a little shade brings them out.)
function bend(pos, nor, index) {
  const n = pos.length / 3;
  const sum = new Float32Array(n * 3),
    len = new Float32Array(n),
    num = new Float32Array(n);
  const edge = (a, b) => {
    const x = pos[b * 3] - pos[a * 3],
      y = pos[b * 3 + 1] - pos[a * 3 + 1],
      z = pos[b * 3 + 2] - pos[a * 3 + 2];
    sum[a * 3] += x;
    sum[a * 3 + 1] += y;
    sum[a * 3 + 2] += z;
    len[a] += Math.hypot(x, y, z);
    num[a]++;
  };
  for (let t = 0; t < index.length; t += 3)
    for (let k = 0; k < 3; k++) {
      edge(index[t + k], index[t + ((k + 1) % 3)]);
      edge(index[t + k], index[t + ((k + 2) % 3)]);
    }
  return num.map((c, i) => (len[i] ? (sum[i * 3] * nor[i * 3] + sum[i * 3 + 1] * nor[i * 3 + 1] + sum[i * 3 + 2] * nor[i * 3 + 2]) / len[i] : 0));
}

// The sculpted hand (handMesh.js: the hand of the MakeHuman base mesh, fitted to
// this hand's joints and finger bones), bare or gloved. Bare, it is laid out for
// its own picture (CELL.hand: creases, veins, nails).
function sculptedHand(side, gloved) {
  const M = handMesh();
  const from = gloved ? Uint16Array.from({ length: M.count }, (_, i) => i) : M.painted.from;
  const index = gloved ? M.index : M.painted.index;
  const n = from.length;
  const hand = side < 0 ? B.handL : B.handR;
  const boneOf = { fore: side < 0 ? B.forearmL : B.forearmR, hand };
  for (const f of FINGER_NAMES) [boneOf[f + 1], boneOf[f + 2]] = FINGER_BONES[side][f];
  const J = FINGER_NAMES.map((f) => HAND_JOINTS[f].map((q) => new THREE.Vector3(...q)));
  const w = new SkinBuilder(1);
  const cur = [];
  w.bones((x, y, z, o) => setN(o, cur));
  const bends = bend(M.positions, M.normals, M.index);
  const back = new Float32Array(n),
    palm = new Float32Array(n),
    red = new Float32Array(n),
    grain = new Float32Array(n),
    grime = new Float32Array(n);
  const q = new THREE.Vector3();
  // A glove is the hand a little thicker (leather or wool, ~1.5 mm).
  const thick = gloved ? 0.0015 : 0;
  for (let k = 0; k < n; k++) {
    const i = from[k];
    const [px, py, pz] = [0, 1, 2].map((c) => M.positions[i * 3 + c]);
    const [nx, ny, nz] = [0, 1, 2].map((c) => M.normals[i * 3 + c]);
    cur.length = 0;
    for (const [name, x] of M.bones[i].slice(0, 4)) cur.push(boneOf[name], x);
    // (nx > 0: the back of the hand, in the hand's own frame.)
    back[k] = smooth01(-0.25, 0.35, nx);
    palm[k] = (1 - back[k]) * smooth01(0.02, -0.02, py);
    // Red on the back of each finger's knuckles, and at the fingertips' pads.
    const part = M.part[i];
    let r = 0;
    for (let f = 0; f < 5; f++) {
      if (part !== f + 1 && part !== 0) continue;
      q.set(px, py, pz);
      for (let j = f ? 0 : 1; j < 3; j++) r += 0.5 * back[k] * Math.exp(-((q.distanceTo(J[f][j]) / (j ? 0.008 : 0.011)) ** 2));
    }
    if (part) r += 0.12 * (1 - back[k]) * smooth01(-0.02, 0.02, q.set(px, py, pz).sub(J[part - 1][2]).dot(q.clone().copy(J[part - 1][3]).sub(J[part - 1][2]).normalize()));
    red[k] = Math.min(0.6, r);
    grain[k] = (0.9 + 0.2 * noise3(px * 90 + side, py * 90, pz * 90)) * (1 - Math.max(-0.12, Math.min(0.45, 1.5 * bends[i])));
    grime[k] = 0.1 + 0.32 * smooth01(0.4, 0.8, noise3(px * 110, py * 110 + 3, pz * 110)) + 0.5 * Math.max(0, Math.min(0.6, 2 * bends[i]));
    const at = handPoint(side, [px + nx * thick, py + ny * thick, pz + nz * thick]);
    let u, v;
    if (gloved) {
      // Texture placed by the side the glove faces (it has no layout of its own).
      const ax = Math.abs(nx),
        ay = Math.abs(ny),
        az = Math.abs(nz);
      u = ax >= ay && ax >= az ? pz : px;
      v = ay > ax && ay >= az ? pz : py;
    } else (u = M.painted.uv[k * 2]), (v = M.painted.uv[k * 2 + 1]);
    // (Each finger its own part, so the baked contact shade falls between them.)
    w.primId = part + 1;
    w.vertex(at.x, at.y, at.z, side < 0 ? -nx : nx, ny, nz, u, v);
  }
  w.bakeContact(0.012, 0.3);
  for (let k = 0; k < n; k++) grain[k] *= w.col[k * 3];
  // (A left hand is the right one mirrored: its triangles wind the other way.)
  const idx = index.slice();
  if (side < 0) for (let t = 0; t < idx.length; t += 3) (idx[t + 1] = index[t + 2]), (idx[t + 2] = index[t + 1]);
  return { ...listsOf(w), idx, back, palm, red, grain, grime };
}

// Their colors on a man: o has how much each vertex takes of each.
function paintSkin(o, p) {
  const { tan, inside, palm } = handTones(p);
  const T = tan.toArray(),
    I = inside.toArray(),
    A = palm.toArray();
  const dirt = p.dirt || 0;
  const col = scratch('col', o.n * 3);
  for (let i = 0; i < o.n; i++)
    for (let k = 0; k < 3; k++) {
      let c = I[k] + (T[k] - I[k]) * o.back[i];
      c += (A[k] - c) * o.palm[i];
      c += (RUDDY[k] - c) * o.red[i] * 0.6;
      c += (GRIME[k] - c) * o.grime[i] * (0.25 + 0.75 * dirt);
      col[i * 3 + k] = c * o.grain[i];
    }
  return col;
}
const oneColor = (n, c) => {
  const col = scratch('col', n * 3);
  for (let i = 0; i < n; i++) (col[i * 3] = c.r), (col[i * 3 + 1] = c.g), (col[i * 3 + 2] = c.b);
  return col;
};
const oneCell = (n, cell, gloss = null) => {
  const m = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) (m[i * 2] = cell), (m[i * 2 + 1] = gloss ? gloss[i] : 0);
  return m;
};

// Further off: a mitten of two blocks and a thumb, then a plain closed hand.
function plainHand(side, lod) {
  const hand = side < 0 ? B.handL : B.handR;
  const H = (x, y, z) => handPoint(side, [x, y, z]);
  const w = new SkinBuilder(1);
  w.lod = lod;
  w.lowPoly = lod === 2;
  w.bones(rigid(hand));
  if (lod === 2) {
    // A hand half closed: the wrist, the knuckles, and the fingers bent in toward
    // the palm, closing to an edge. (The far level's fingers are never posed.)
    const rings = [[0, 0.004, 0.013, 0.026, 0.95], [-0.002, -0.082, 0.015, 0.041, 1.02], [-0.044, -0.112, 0.0015, 0.034, 0.62]]; // across, down, half thick, half wide, how light
    const turn = (i) => ((i + 0.5) / 4) * 2 * PI;
    w.grid(
      [0, 1, 2, 3, 4],
      [0, 1, 2],
      (i, j, o) => {
        const [x, y, a, c] = rings[j];
        o.copy(H(x + 1.3 * a * Math.cos(turn(i)), y, 1.3 * c * Math.sin(turn(i)) - 0.004));
      },
      { center: H(-0.008, -0.06, -0.004), wrapU: true, shade: (i, j) => rings[j][4] * (Math.cos(turn(i)) > 0 ? 1.04 : 0.84) },
    );
  }
  else {
    // Mitten: palm and a finger block that curls with the middle finger.
    w.box(H(-0.004, -0.05, -0.004).toArray(), [0.03, 0.085, 0.08], { r: 0.012 });
    w.bones(fingerWeights(side, 'middle'));
    w.box(H(-0.004, -0.13, 0.0).toArray(), [0.022, 0.09, 0.074], { r: 0.01 });
    w.bones(fingerWeights(side, 'thumb'));
    w.cylinder(H(-0.012, -0.03, -0.026).toArray(), H(-0.026, -0.1, -0.046).toArray(), 0.011, 0.009, { seg: 5 });
    // (Darker inside the hand and toward the fingertips, or it is a pale block.)
    const at = handPoint(side, [0, 0, 0]);
    for (let i = 0; i < w.count; i++) {
      const k = (0.82 + 0.22 * smooth01(-0.4, 0.5, w.nor[i * 3] * (side < 0 ? -1 : 1))) * (1 - 0.26 * smooth01(0.1, 0.17, at.y - w.pos[i * 3 + 1]));
      for (let c = 0; c < 3; c++) w.col[i * 3 + c] *= k;
    }
  }
  return { ...listsOf(w), grain: Float32Array.from({ length: w.count }, (_, i) => w.col[i * 3]) };
}

export function buildHand(b, side, { lod = 0, person, glove = null } = {}) {
  const o = kept(`${side}|${lod}|${lod || !glove ? '' : 'glove'}`, () => (lod ? plainHand(side, lod) : sculptedHand(side, !!glove)));
  let col;
  if (glove) {
    col = oneColor(o.n, _glove.set(glove.color));
  } else col = lod ? oneColor(o.n, handTones(person).tan) : paintSkin(o, person);
  if ((glove || lod) && o.grain) for (let i = 0; i < o.n; i++) for (let k = 0; k < 3; k++) col[i * 3 + k] *= o.grain[i];
  const cell = glove ? glove.cell : lod ? CELL.skin : CELL.hand;
  put(b, o, col, o.pos, o.nor, kept(`cell|${o.n}|${cell}`, () => oneCell(o.n, cell)));
}
const _glove = new THREE.Color();

// The forearm a rolled-up sleeve shows, from inside the roll (`from`: metres
// down the arm from the shoulder) to where it goes over into the hand: the
// MakeHuman arm's, which is one surface with its hand.
function sculptedArm(side, from) {
  const M = handMesh(),
    A = M.arm;
  const [fa, ua] = side < 0 ? [B.forearmL, B.upperArmL] : [B.forearmR, B.upperArmR];
  const P = armChain(side);
  const sE = P[0].distanceTo(P[1]);
  const all = A.positions.length / 3;
  const up = (i) => A.positions[i * 3] * A.up.x + A.positions[i * 3 + 1] * A.up.y + A.positions[i * 3 + 2] * A.up.z; // metres above the wrist
  const slot = new Int32Array(all).fill(-1);
  const use = [];
  const idx = [];
  for (let t = 0; t < A.index.length; t += 3) {
    const c = [A.index[t], A.index[t + 1], A.index[t + 2]];
    if (sE + A.long - Math.max(...c.map(up)) < from - 0.012) continue;
    const [i, j, k] = c.map((v) => (slot[v] < 0 ? (slot[v] = use.push(v) - 1) : slot[v]));
    idx.push(i, side < 0 ? k : j, side < 0 ? j : k);
  }
  const bends = bend(A.positions, A.normals, A.index);
  const n = use.length;
  const w = new SkinBuilder(1);
  const hd = side < 0 ? B.handL : B.handR;
  let ring = null;
  w.bones((x, y, z, o) => {
    // (The ring it shares with the hand moves just as the hand's does.)
    if (ring) return setN(o, ring.flatMap(([name, x]) => [name === 'fore' ? fa : hd, x]));
    const t = smooth01(sE - 0.04, sE + 0.04, P[0].y - y); // approximately along the hanging arm
    setN(o, [ua, 1 - t, fa, t]);
  });
  const [back, palm, red, grain, grime, hairy] = Array.from({ length: 6 }, () => new Float32Array(n));
  for (let k = 0; k < n; k++) {
    const i = use[k];
    const [px, py, pz] = [0, 1, 2].map((c) => A.positions[i * 3 + c]);
    const [nx, ny, nz] = [0, 1, 2].map((c) => A.normals[i * 3 + c]);
    const h = up(i);
    // (At the hand's end as the hand has it; further up the tan is on the
    // outside and the thumb's side of the arm, the inside paler.)
    const high = smooth01(0.05, 0.12, h);
    back[k] = smooth01(-0.25 - 0.2 * high, 0.35 + 0.25 * high, nx - 0.35 * high * nz);
    // The elbow's point: rough and red.
    const point = Math.exp(-(((h - A.long) / 0.035) ** 2)) * smooth01(0.3, 0.8, nz);
    red[k] = 0.35 * point + 0.1 * smooth01(0.3, 0.7, noise3(px * 45, py * 30, pz * 45 + 7)) * back[k];
    grain[k] = (0.9 + 0.2 * noise3(px * 90 + side, py * 90, pz * 90)) * (1 - Math.max(-0.14, Math.min(0.3, 2.2 * bends[i])));
    grime[k] = 0.1 + 0.3 * point + lerp(0.32 * smooth01(0.4, 0.8, noise3(px * 110, py * 110 + 3, pz * 110)), 0.34 * smooth01(0.45, 0.8, noise3(px * 40 + 9, py * 24, pz * 40)) * (0.4 + 0.6 * back[k]), high);
    // Hair on the back and outside of the arm, thin toward the wrist.
    hairy[k] = smooth01(0.02, 0.1, h) * (0.25 + 0.75 * back[k]) * smooth01(A.long + 0.01, A.long - 0.04, h);
    const at = handPoint(side, [px, py, pz]);
    ring = A.shared[i] < 0 ? null : M.bones[A.shared[i]];
    // (Round the arm its picture repeats twice, so it closes on itself; its
    // join runs down the inside, against the body.)
    w.vertex(at.x, at.y, at.z, side < 0 ? -nx : nx, ny, nz, 0, h);
  }
  const uv = armUV(use, A, idx, side);
  const o = { idx: uv.idx, uv: uv.uv, n: uv.from.length };
  const pick = (src, wide) => Float32Array.from({ length: o.n * wide }, (_, j) => src[uv.from[Math.floor(j / wide)] * wide + (j % wide)]);
  for (const k of ['pos', 'nor']) o[k] = pick(w[k], 3);
  for (const k of ['si', 'sw']) o[k] = pick(w[k], 4);
  Object.assign(o, { back: pick(back, 1), palm: pick(palm, 1), red: pick(red, 1), grain: pick(grain, 1), grime: pick(grime, 1) });
  o.mat = oneCell(o.n, CELL.skin, pick(hairy, 1));
  return o;
}
// How far round and up the arm each vertex is, for the picture of its skin
// (a 10 cm square that repeats). The join's vertices are there twice.
function armUV(use, A, idx, side) {
  const c = new THREE.Vector3();
  const round = use.map((i) => {
    const p = c.fromArray(A.positions, i * 3);
    const h = p.dot(A.up);
    p.addScaledVector(A.up, -h);
    return [0.5 + Math.atan2(p.z - 0.012 * smooth01(0, 0.15, h), p.x + 0.01 * smooth01(0, 0.15, h)) / (2 * PI), h];
  });
  const from = [],
    uv = [],
    out = [],
    slot = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const us = [0, 1, 2].map((k) => round[idx[t + k]][0]);
    const wraps = Math.max(...us) - Math.min(...us) > 0.5;
    for (let k = 0; k < 3; k++) {
      const i = idx[t + k];
      const over = wraps && us[k] < 0.5;
      const key = i * 2 + (over ? 1 : 0);
      if (!slot.has(key)) {
        slot.set(key, from.push(i) - 1);
        uv.push((us[k] + (over ? 1 : 0)) * 0.2 * side, round[i][1]);
      }
      out.push(slot.get(key));
    }
  }
  return { from, uv, idx: out };
}
// Further off: a plain tapering tube.
function plainArm(side, from) {
  const P = armChain(side);
  const fa = side < 0 ? B.forearmL : B.forearmR,
    ua = side < 0 ? B.upperArmL : B.upperArmR,
    hd = side < 0 ? B.handL : B.handR;
  const sE = P[0].distanceTo(P[1]),
    sW = sE + P[1].distanceTo(P[2]);
  const w = new SkinBuilder(1);
  w.bones((x, y, z, o) => {
    const s = P[0].y - y; // approximately along the hanging arm
    if (s < sE + 0.04) return setN(o, [ua, 1 - smooth01(sE - 0.04, sE + 0.04, s), fa, smooth01(sE - 0.04, sE + 0.04, s)]);
    setN(o, [fa, 1 - smooth01(sW - 0.02, sW + 0.02, s), hd, smooth01(sW - 0.02, sW + 0.02, s)]);
  });
  const rows = [];
  for (let i = 0; i <= 3; i++) {
    const s = from + ((sW + 0.01 - from) * i) / 3;
    const t = (s - sE) / (sW - sE);
    // (The wrist is wide front to back and thin across, as the hand hangs.)
    rows.push({ c: chainPoint(P, s, new THREE.Vector3()), rx: lerp(0.04, 0.019, Math.max(0, Math.min(1, t)) ** 0.85) + 0.004 * Math.exp(-(((t - 0.2) / 0.25) ** 2)), rz: lerp(0.041, 0.0265, Math.max(0, Math.min(1, t))) + 0.005 * Math.exp(-(((t - 0.2) / 0.25) ** 2)) });
  }
  w.tube(rows, { seg: 6, capStart: 0, capEnd: 0 });
  return { ...listsOf(w), mat: oneCell(w.count, CELL.skin) };
}
export function buildForearm(b, side, { lod = 0, person, from = 0.24 } = {}) {
  const o = kept(`arm|${side}|${lod}|${armFrom(from)}`, () => (lod ? plainArm(side, from) : sculptedArm(side, from)));
  put(b, o, lod ? oneColor(o.n, handTones(person).tan) : paintSkin(o, person));
}
