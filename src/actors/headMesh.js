// A sculpted head and neck for the soldiers: those of the MakeHuman base mesh
// (headMeshData.js, CC0), shaped for each man and set on the game's skeleton.
//
// MakeHuman's head faces +Z and is measured from the point between its eyes;
// the game's faces -Z with its eyes at soldierRig's HEAD_CENTER and EYE_*.
// So the head is turned round, made a little larger (the game's head is a
// 1.78 m man's) and put with its eyes on the game's. Its neck is shorter than
// the game's body allows for, so below the jaw it is drawn down into the
// collar and kept inside the collar's ring.
//
// Every man's head is his own: MakeHuman's targets (one feature each: nose,
// chin, cheeks, lips, eyes, ears, fat; how young he is; and the heads of its
// asian and african men) are added in the amounts headShape works out from the person's
// parameters (soldierKit.js personParams), and p.face, which names targets
// itself.
//
//   const shape = headShape(params)          // { name: amount } of the targets
//   const m = headMesh(shape, { coarse })    // coarse: the middle distance's few hundred vertices
//     m.count; m.positions, m.normals (Float32Array, model space, bind pose); m.index
//     m.head[i]: 0 the neck .. 1 the head; m.ear, m.lip, m.sky (how much of
//       the sky it sees): 0..1, the same on every man
//     m.eyes: { L: Vector3, R: Vector3, r }   // the eyeballs' centres and radius
//   headUV({ coarse }), faceUV(point): where a vertex, or a point, lies in the face's
//     texture (CELL.face): the same for every man, so lips and brows line up
//   HEAD_SIZE: the plain head's skull, for headgear (soldierGear.js skull)
import * as THREE from 'three';
import { HEAD_DATA } from './headMeshData.js';
import { HEAD_CENTER } from './soldierRig.js';

const bytes = (s) => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const bump = (x, w) => Math.exp(-((x / w) ** 2));

// The game's head against MakeHuman's (a 1.75 m man's): a little larger.
export const HEAD_SCALE = 1.05;
// Where the point between the eyeballs' centres goes (model space).
const EYES_AT = new THREE.Vector3(HEAD_CENTER.x, HEAD_CENTER.y + 0.001, HEAD_CENTER.z - 0.071);
// The neck goes down into the collar to here, from the jaw's level.
const NECK_LOW = 1.405;
const NECK_FROM = 1.545;

// The two sides of a face are never the same: moves (metres, x and y) worked
// out here from where a point is, for the plain head has the same two halves.
// x: how far from the middle; h: above the eyes; f: 0 the back of the head .. 1 the face.
const LOPSIDED = {
  crookedNose: (x, h, f) => [0.003 * f * bump(x, 0.02) * bump(h + 0.034, 0.02), 0],
  crookedMouth: (x, h, f) => [0.0015 * f * bump(x, 0.035) * bump(h + 0.07, 0.014), 0.055 * x * f * bump(x, 0.035) * bump(h + 0.07, 0.016)],
  crookedJaw: (x, h, f) => [0.0055 * f * smooth(-0.045, -0.11, h), 0],
  crookedBrow: (x, h, f) => [0, 0.0035 * f * smooth(0.002, 0.02, x) * bump(h - 0.018, 0.012)],
};

// The plain head on the game's skeleton, and how far each face shape at its
// full amount moves each vertex there: worked out once, so that a man's own
// head is only a sum.
let D = null;
function data() {
  if (D) return D;
  const H = HEAD_DATA;
  const half = H.vertices,
    mid = H.middle,
    n = half * 2 - mid;
  const other = half - mid; // from a vertex of the one side to its mirror image
  const mirrored = (src, w = 1) => {
    const o = new Float32Array(n * w);
    o.set(src);
    for (let i = mid; i < half; i++) for (let k = 0; k < w; k++) o[(i + other) * w + k] = src[i * w + k];
    return o;
  };
  const share = (s) => mirrored(Float32Array.from(bytes(s), (x) => x / 255));
  const triangles = (s, count, middle) => {
    const t = new Uint16Array(bytes(s).buffer);
    const o = new Uint16Array(t.length * 2);
    const m = (i) => (i < middle ? i : i + count - middle);
    o.set(t);
    for (let i = 0; i < t.length; i += 3) {
      o[t.length + i] = m(t[i]);
      o[t.length + i + 1] = m(t[i + 2]);
      o[t.length + i + 2] = m(t[i + 1]);
    }
    return o;
  };
  const head = share(H.head);
  // Turned to face -Z, sized, the point between the eyes on the game's.
  const s = HEAD_SCALE;
  const raw = new Int16Array(bytes(H.positions).buffer);
  const base = mirrored(Float32Array.from(raw, (x) => (x / H.steps) * s), 3);
  for (let i = 0; i < n; i++) {
    base[i * 3] = EYES_AT.x + (i < half ? -1 : 1) * base[i * 3];
    base[i * 3 + 1] += EYES_AT.y;
    base[i * 3 + 2] = EYES_AT.z - base[i * 3 + 2];
  }
  // How much of a face shape each vertex takes. None above the brow: every man
  // has the plain head's skull, his helmet and cap are made to that one size
  // (his face, jaw and ears are his own). Little on the neck, which has to stay
  // inside the collar.
  const own = new Float32Array(n);
  for (let i = 0; i < n; i++) own[i] = (1 - smooth(0.045, 0.075, base[i * 3 + 1] - HEAD_CENTER.y)) * lerp(0.1, 1, head[i]);
  fitNeck(base, head, n);

  const blob = bytes(H.targetData);
  const targets = {};
  let at = 0;
  for (const [name, scale, count, listed, spread] of H.targets) {
    const idx = new Uint16Array(count * 2);
    const d = new Float32Array(count * 6);
    const moves = new Int8Array(blob.buffer, at + listed, count * 3);
    let i = 0,
      m = 0;
    const put = (v, x, y, z) => {
      idx[m] = v;
      d[m * 3] = x;
      d[m * 3 + 1] = y;
      d[m++ * 3 + 2] = z;
    };
    for (let j = at, k = 0; k < count; k++) {
      for (; blob[j] === 255; j++) i += 255;
      i += blob[j++];
      const g = scale * s * own[i];
      const x = -moves[k * 3] * g,
        y = moves[k * 3 + 1] * g,
        z = -moves[k * 3 + 2] * g;
      put(i, x, y, z);
      if (i >= mid) put(i + other, -x, y, z);
    }
    at += listed + count * 3;
    targets[name] = { idx: idx.subarray(0, m), d: d.subarray(0, m * 3), spread: spread * s };
  }
  for (const [name, move] of Object.entries(LOPSIDED)) {
    const idx = [],
      d = [];
    for (let i = 0; i < n; i++) {
      const x = base[i * 3] - EYES_AT.x,
        h = base[i * 3 + 1] - EYES_AT.y;
      const [dx, dy] = move(x, h, own[i] * smooth(0.02, -0.03, base[i * 3 + 2] - HEAD_CENTER.z));
      if (Math.abs(dx) + Math.abs(dy) > 1e-5) idx.push(i), d.push(dx, dy, 0);
    }
    targets[name] = { idx: Uint16Array.from(idx), d: Float32Array.from(d), spread: 0 };
  }
  // The ears: what the shape that makes them stand out moves.
  const ear = new Float32Array(n);
  {
    const { idx, d } = targets['earsOut+'];
    let most = 0;
    for (let j = 0; j < idx.length; j++) most = Math.max(most, (ear[idx[j]] = Math.hypot(d[j * 3], d[j * 3 + 1], d[j * 3 + 2])));
    for (let i = 0; i < n; i++) ear[i] /= most;
  }
  const few = new Uint16Array(bytes(H.coarse).buffer);
  const fewMid = few.findIndex((i) => i >= mid);
  D = {
    n,
    base,
    targets,
    index: triangles(H.index, half, mid),
    coarse: Uint16Array.from([...few, ...few.slice(fewMid).map((i) => i + other)]),
    coarseIndex: triangles(H.coarseIndex, few.length, fewMid),
    head,
    ear,
    lip: share(H.lip),
    sky: share(H.sky),
  };
  return D;
}

// The neck: drawn down into the collar and kept inside its ring.
function fitNeck(pos, head, n) {
  let low = Infinity,
    zLow = 0,
    nLow = 0;
  for (let i = 0; i < n; i++) low = Math.min(low, pos[i * 3 + 1]);
  for (let i = 0; i < n; i++)
    if (pos[i * 3 + 1] < low + 0.02) {
      zLow += pos[i * 3 + 2];
      nLow++;
    }
  zLow /= nLow;
  const stretch = (NECK_FROM - NECK_LOW) / (NECK_FROM - low);
  for (let i = 0; i < n; i++) {
    let x = pos[i * 3],
      y = pos[i * 3 + 1],
      z = pos[i * 3 + 2];
    if (y >= NECK_FROM || head[i] >= 1) continue;
    // (Only what is of the neck: the jaw and chin stay as they are.)
    y = lerp(NECK_FROM - (NECK_FROM - y) * stretch, y, head[i]);
    const f = smooth(NECK_FROM, 1.5, y) * (1 - head[i]);
    const t = smooth(1.43, 1.6, y);
    // (Below the collar it spreads out over the shoulders and the chest, so no
    // gap shows between a neck and a collar that stands off it.)
    const wide = smooth(1.482, 1.42, y);
    const rx = lerp(0.076, 0.0595, Math.sqrt(t)) + 0.034 * Math.max(wide, smooth(1.527, 1.47, y)),
      rz = lerp(0.07, 0.0625, t) + (z < 0.02 ? 0.03 : 0.014) * wide,
      cz = lerp(0.025, 0.014, t);
    z += f * smooth(1.53, 1.46, y) * (cz - zLow);
    // (Most to the front of each shoulder, where the lapels of an open collar stand away.)
    const lapel = z < cz ? (0.03 * smooth(1.5, 1.45, y) * 2 * Math.abs(x) * (cz - z)) / (x * x + (z - cz) ** 2 + 1e-9) : 0;
    const r = Math.hypot(x / (rx + lapel), (z - cz) / (rz + lapel));
    if (r > 0.97 || y < 1.527) {
      const k = lerp(1, 0.97 / r, r > 0.97 ? f : f * smooth(1.527, 1.47, y));
      x *= k;
      z = cz + (z - cz) * k;
    }
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
  }
}

// The amounts of MakeHuman's targets for a person (soldierKit.js personParams:
// shape values are mostly round 1, 0.85 to 1.15 or so; tone 0 pale .. 7 dark).
export function headShape(p = {}) {
  const s = p.shape || {};
  const w = {};
  // v round `mid`, `span` either way, onto -1..1 of a pair of targets.
  const pair = (name, v, mid = 1, span = 0.15, gain = 1) => {
    if (v === undefined) return;
    const x = Math.max(-1, Math.min(1, ((v - mid) / span) * gain));
    if (x > 0.01) w[name + '+'] = x;
    else if (x < -0.01) w[name + '-'] = -x;
  };
  pair('jaw', s.jaw, 1, 0.07, 0.7);
  pair('chinWidth', s.jaw, 1, 0.07, 0.6);
  pair('chinOut', s.chin, 1.01, 0.06, 0.6);
  pair('chinHeight', s.length, 1, 0.05, 0.5);
  pair('nose', s.nose, 1.07, 0.15, 0.6);
  pair('noseWidth', s.noseW, 1.05, 0.15, 0.7);
  pair('noseHump', s.noseHook ?? 0, 0.1, 1, 0.6);
  pair('nosePoint', s.noseBridge, 0.9, 0.3, -0.3);
  pair('noseLength', s.length, 1, 0.05, 0.4);
  pair('cheekBones', s.cheek, 1, 0.25, 0.7);
  pair('cheeks', 0.28 - (s.gaunt ?? 0), 0, 0.5, 0.7);
  // (A little of the boy left in the youngest, no more: at a quarter and over
  // they were children in helmets.)
  const young = 0.1 - 0.3 * (p.age ?? 0.3);
  if (young > 0.005) w.young = young;
  pair('fat', 0.25 - (s.gaunt ?? 0), 0, 0.8, 0.5);
  pair('lips', s.lips, 0.97, 0.22, 0.6);
  pair('mouthWidth', s.width, 1, 0.06, 0.4);
  pair('eyes', s.eyeSize, 0.99, 0.07, 0.5);
  pair('eyesApart', s.eyeSpace, 1, 0.04, 0.5);
  pair('brow', s.brow, 1, 0.25, 0.6);
  pair('ears', s.earSize, 1, 0.08, 0.6);
  pair('earsOut', s.earOut, 1.05, 0.45, 0.7);
  if (s.jaw > 1.03) w.square = Math.min(0.6, (s.jaw - 1.03) * 12);
  else if (s.jaw < 0.97) w.oval = Math.min(0.5, (0.97 - s.jaw) * 10);
  // The men MakeHuman has heads for.
  if (p.asian) {
    w.asian = 0.85;
    w.eyeFold = Math.min(1, s.lid ?? 0.8) * 0.6;
  } else if ((p.tone ?? 0) >= 5) w.african = Math.min(1, 0.55 + 0.2 * (p.tone - 5));
  else if (p.tone === 4) w.african = 0.2;
  // The rest of his face, named by the data's own names (soldierKit.js faceOf).
  for (const [name, v] of Object.entries(p.face || {})) if (v > 0.01) w[name] = Math.min(1, (w[name] || 0) + v);
  return w;
}

// Where each vertex lies in the face's own texture (soldierMaterials.js
// soldierFace): the same place on every man, whatever his face's shape. u: from
// the middle of the face (0) round to the back of the head (1), either side
// alike, with more room for the front; v: up the neck, the face and the crown,
// with more room for the face.
export function faceUV(p) {
  const th = Math.atan2(Math.abs(p.x - HEAD_CENTER.x), -(p.z - HEAD_CENTER.z - 0.01)) / Math.PI;
  const k = (p.y - HEAD_CENTER.y + 0.035) / 0.09;
  return [1 - (1 - th) ** 1.8, 0.5 + (0.5 * k) / Math.sqrt(1 + k * k)];
}
let uvs = null;
export function headUV({ coarse = false } = {}) {
  if (!uvs) {
    const P = headMesh({}).positions;
    const all = new Float32Array((P.length / 3) * 2);
    for (let i = 0; i < P.length / 3; i++) {
      const [u, v] = faceUV({ x: P[i * 3], y: P[i * 3 + 1], z: P[i * 3 + 2] });
      all[i * 2] = u;
      all[i * 2 + 1] = v;
    }
    const ix = data().coarse;
    const few = new Float32Array(ix.length * 2);
    for (let i = 0; i < ix.length; i++) for (let k = 0; k < 2; k++) few[i * 2 + k] = all[ix[i] * 2 + k];
    uvs = { all, few };
  }
  return coarse ? uvs.few : uvs.all;
}

// The directions a mesh faces at its vertices, from its triangles.
export function facing(pos, index, n) {
  const N = new Float32Array(n * 3);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3,
      b = index[t + 1] * 3,
      c = index[t + 2] * 3;
    const ux = pos[b] - pos[a],
      uy = pos[b + 1] - pos[a + 1],
      uz = pos[b + 2] - pos[a + 2],
      vx = pos[c] - pos[a],
      vy = pos[c + 1] - pos[a + 1],
      vz = pos[c + 2] - pos[a + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    N[a] += x;
    N[a + 1] += y;
    N[a + 2] += z;
    N[b] += x;
    N[b + 1] += y;
    N[b + 2] += z;
    N[c] += x;
    N[c + 1] += y;
    N[c + 2] += z;
  }
  for (let i = 0; i < n * 3; i += 3) {
    const l = Math.sqrt(N[i] * N[i] + N[i + 1] * N[i + 1] + N[i + 2] * N[i + 2]) || 1;
    N[i] /= l;
    N[i + 1] /= l;
    N[i + 2] /= l;
  }
  return N;
}

// The vertices of the middle distance's head out of a list of all of them.
const pick = (src, w) => {
  const c = data().coarse;
  const o = new Float32Array(c.length * w);
  for (let i = 0; i < c.length; i++) for (let k = 0; k < w; k++) o[i * w + k] = src[c[i] * w + k];
  return o;
};
let fewOf = null; // (what is the same on every man, for the middle distance)

// A man's own head: { positions, normals, eyes } in full, kept while his other
// levels of detail are made.
const own = new Map();
function ownHead(shape) {
  const key = JSON.stringify(shape);
  const hit = own.get(key);
  if (hit) return hit;
  const d = data();
  const pos = d.base.slice();
  let apart = HEAD_DATA.eye[0] * HEAD_SCALE;
  for (const name in shape) {
    const t = d.targets[name],
      w = shape[name];
    if (!t || !w) continue;
    const { idx, d: m } = t;
    for (let j = 0, k = 0; j < idx.length; j++, k += 3) {
      const i = idx[j] * 3;
      pos[i] += m[k] * w;
      pos[i + 1] += m[k + 1] * w;
      pos[i + 2] += m[k + 2] * w;
    }
    apart += t.spread * w;
  }
  const eyes = {
    L: new THREE.Vector3(EYES_AT.x - apart, EYES_AT.y, EYES_AT.z),
    R: new THREE.Vector3(EYES_AT.x + apart, EYES_AT.y, EYES_AT.z),
    r: HEAD_DATA.eye[1] * HEAD_SCALE,
  };
  const out = { positions: pos, normals: facing(pos, d.index, d.n), eyes };
  // (The plain head, asked for first, is the one everything is measured by.)
  if (own.size > 8) own.delete([...own.keys()].find((k) => k !== '{}'));
  own.set(key, out);
  return out;
}
export function headMesh(shape = {}, { coarse = false } = {}) {
  const d = data();
  const { positions, normals, eyes } = ownHead(shape);
  if (!coarse) return { count: d.n, positions, normals, index: d.index, head: d.head, ear: d.ear, lip: d.lip, sky: d.sky, eyes };
  // Some of the same vertices, with their own triangles.
  fewOf ??= { count: d.coarse.length, index: d.coarseIndex, head: pick(d.head, 1), ear: pick(d.ear, 1), lip: pick(d.lip, 1), sky: pick(d.sky, 1) };
  // (They face half as the fine head does there, half as their own triangles:
  // a point in a fold would otherwise shade the whole of the big ones round it.)
  const pos = pick(positions, 3);
  const nor = pick(normals, 3),
    own = facing(pos, d.coarseIndex, d.coarse.length);
  for (let i = 0; i < nor.length; i += 3) {
    const x = nor[i] + own[i],
      y = nor[i + 1] + own[i + 1],
      z = nor[i + 2] + own[i + 2];
    const l = Math.hypot(x, y, z) || 1;
    nor[i] = x / l;
    nor[i + 1] = y / l;
    nor[i + 2] = z / l;
  }
  return { ...fewOf, positions: pos, normals: nor, eyes };
}

// How far the plain head's skull reaches from its upright axis (through
// soldierRig's HEAD_CENTER, 2 mm back) at height y above the centre, toward
// th (0 the front, round by the wearer's right): soft headgear is built
// round it (soldierGear.js skull). Above the crown, 0.
const TH = 48,
  Y0 = -0.03,
  DY = 0.0025;
let table = null;
export let SKULL_TOP = 0;
export function skullRadius(th, y) {
  if (!table) {
    const rows = Math.ceil((0.13 - Y0) / DY) + 1;
    const raw = Array.from({ length: rows }, () => new Float32Array(TH));
    // (The plain head and the biggest the men come with: one cap fits them all.)
    for (const shape of [{}, { 'fat+': 0.5 }, { square: 0.6 }, { asian: 0.85 }, { african: 1 }]) measure(headMesh(shape), raw, rows);
    // (A cell nothing fell in takes the most of its neighbours.)
    table = raw.map((row, j) => row.map((r, k) => r || Math.max(...[-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => raw[j + a]?.[(k + b + TH) % TH] ?? 0)))));
  }
  const fj = Math.max(0, Math.min(table.length - 1.001, (y - Y0) / DY));
  const fk = ((((th / (2 * Math.PI)) * TH) % TH) + TH) % TH;
  const j = Math.floor(fj),
    k = Math.floor(fk);
  const tj = fj - j,
    tk = fk - k;
  const at = (a, b) => table[a][b % TH];
  return lerp(lerp(at(j, k), at(j, k + 1), tk), lerp(at(j + 1, k), at(j + 1, k + 1), tk), tj);
}
function measure(m, raw, rows) {
  {
    // (Points all over each triangle, not only its corners: the scalp's
    // triangles are bigger than the cells.)
    const P = m.positions;
    const low = HEAD_CENTER.y + Y0 - DY; // (the face and neck, under the lowest row)
    const put = (x, y, z) => {
      const dx = x - HEAD_CENTER.x,
        dy = y - HEAD_CENTER.y,
        dz = z - HEAD_CENTER.z + 0.002;
      SKULL_TOP = Math.max(SKULL_TOP, dy);
      const j = Math.round((dy - Y0) / DY);
      if (j < 0 || j >= rows) return;
      // (Not the ears: they count as the side of the head they stand on.)
      const ex = dy < 0.03 ? Math.max(-0.07, Math.min(0.07, dx)) : dx;
      const k = ((Math.round((Math.atan2(ex, -dz) / (2 * Math.PI)) * TH) % TH) + TH) % TH;
      raw[j][k] = Math.max(raw[j][k], Math.sqrt(ex * ex + dz * dz));
    };
    for (let t = 0; t < m.index.length; t += 3) {
      const a = m.index[t] * 3,
        b = m.index[t + 1] * 3,
        c = m.index[t + 2] * 3;
      if (Math.max(P[a + 1], P[b + 1], P[c + 1]) < low) continue;
      const long = (i, j) => Math.hypot(P[i] - P[j], P[i + 1] - P[j + 1], P[i + 2] - P[j + 2]);
      const S = Math.max(1, Math.ceil(Math.max(long(a, b), long(b, c), long(c, a)) / 0.002));
      for (let u = 0; u <= S; u++)
        for (let v = 0; u + v <= S; v++) {
          const wa = u / S,
            wb = v / S,
            wc = 1 - wa - wb;
          put(P[a] * wa + P[b] * wb + P[c] * wc, P[a + 1] * wa + P[b + 1] * wb + P[c + 1] * wc, P[a + 2] * wa + P[b + 2] * wb + P[c + 2] * wc);
        }
    }
  }
}

// The plain head's skull, from the head's centre (soldierRig HEAD_CENTER):
// half its width over the ears, how far it reaches forward (the forehead) and
// back, and its top. Headgear is built round these.
export function headSize() {
  const m = headMesh({});
  let rx = 0,
    front = 0,
    back = 0,
    top = 0;
  for (let i = 0; i < m.count; i++) {
    const x = m.positions[i * 3],
      y = m.positions[i * 3 + 1] - HEAD_CENTER.y,
      z = m.positions[i * 3 + 2] - HEAD_CENTER.z;
    top = Math.max(top, y);
    if (y < 0.035) continue; // above the ears and brows
    rx = Math.max(rx, Math.abs(x));
    front = Math.max(front, -z);
    back = Math.max(back, z);
  }
  return { rx, front, back, top };
}
