// Headgear and equipment of 1944 soldiers, built at real size around the body:
// steel helmets (US M1 / M2, German M40 and Fallschirmjäger M38, Soviet SSh-40)
// with nets, scrim, covers and chin straps; tank crew helmets; side caps and
// field caps; and the kit that hangs on the belt and harness (pouches,
// canteens, entrenching tools, bayonets, bread bags, gas mask cans, packs,
// rolls, bandoliers, holsters, binoculars, knives).
//
// Dimensions are from surviving examples and quartermaster drawings where
// known (sources in comments), otherwise estimated ("est.").
import * as THREE from 'three';
import { B, HEAD_CENTER } from './soldierRig.js';
import { rigid, torsoWeights, weightsAt, smooth01 } from './soldierGeo.js';
import { CELL, PACK_UV, PACK_SIDE } from './soldierMaterials.js';
import { skullRadius, SKULL_TOP } from './headMesh.js';
import { torsoPoint, torsoNormal, torsoTheta, garmentOffset, garmentFolds, garmentPoint, lerp, hash1, noise1, foldWave } from './soldierBody.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;
const HC = HEAD_CENTER;
const _q = new THREE.Quaternion();

// ---------------------------------------------------------------------------
// A local frame (position + rotation): X right (as seen facing the surface),
// Y up, Z out of the surface. hold(): what is built in this frame, and in
// frames taken from it, all moves as one piece with the body at this spot (a
// mess tin strapped to a pack stays on the pack however he bends).
export class Frame {
  constructor(p = new THREE.Vector3(), q = new THREE.Quaternion()) {
    this.p = p;
    this.q = q;
  }
  point(x, y, z, out = new THREE.Vector3()) {
    return out.set(x, y, z).applyQuaternion(this.q).add(this.p);
  }
  dir(x, y, z, out = new THREE.Vector3()) {
    return out.set(x, y, z).applyQuaternion(this.q);
  }
  // A child frame offset by (x, y, z) and rotated by euler angles (rx, ry, rz).
  sub(x, y, z, rx = 0, ry = 0, rz = 0) {
    const q = this.q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)));
    const f = new Frame(this.point(x, y, z), q);
    f.held = this.held;
    return f;
  }
  // What hangs here keeps its shape: it moves as its place does (drop: that
  // place is so far down, for something long on a pack that gives).
  hold(drop = 0) {
    this.held = weightsAt(this.held ?? torsoWeights, this.p.x, this.p.y - drop, this.p.z);
    return this;
  }
  quat(rx = 0, ry = 0, rz = 0) {
    return this.q.clone().multiply(_q.setFromEuler(new THREE.Euler(rx, ry, rz)));
  }
  box(b, x, y, z, w, h, d, { r = 0.004, rot = null, seg = null } = {}) {
    b.box(this.point(x, y, z), [w, h, d], { quat: this.quat(...(rot || [0, 0, 0])), r, seg });
  }
  cyl(b, a, c, r0, r1 = r0, opts = {}) {
    b.cylinder(this.point(...a), this.point(...c), r0, r1, opts);
  }
  ell(b, x, y, z, rx, ry, rz, { nu = 8, nv = 5, rot = null } = {}) {
    b.ellipsoid(this.point(x, y, z), [rx, ry, rz], { nu, nv, quat: this.quat(...(rot || [0, 0, 0])) });
  }
}

// Frame on the torso at (theta, y), `out` meters off the garment surface,
// facing out horizontally (things hang plumb).
export function torsoFrame(g, theta, y, out = 0, { tilt = 0, plumb = true } = {}) {
  const off = g ? garmentOffset(g, theta, y) : 0;
  const p = torsoPoint(theta, y, new THREE.Vector3(), off + out);
  const n = torsoNormal(theta, y, new THREE.Vector3());
  if (plumb) n.y = 0;
  n.normalize();
  const Y = V(0, 1, 0);
  const X = new THREE.Vector3().crossVectors(Y, n).normalize();
  const Yc = new THREE.Vector3().crossVectors(n, X);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Yc, n));
  if (tilt) q.multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), tilt));
  return new Frame(p, q);
}

// A frame on the back for packs and bags hung from the shoulders: centered,
// its top edge at yTop, `gap` behind the fullest point of the garment over the
// w x h area the load covers. X to the wearer's right, Z out of the back.
export function backFrame(g, yTop, w, h, gap = 0.01) {
  // (Leaning in at the top with the slope of the upper back.)
  const p = new THREE.Vector3();
  const back = [];
  for (let j = 0; j <= 4; j++) {
    let z = 0;
    const y = yTop - (h * j) / 4;
    for (let i = 0; i <= 4; i++) {
      const th = torsoTheta((i / 4 - 0.5) * w, y, 1);
      torsoPoint(th, y, p, g ? garmentOffset(g, th, y) : 0);
      z = Math.max(z, p.z);
    }
    back.push(z);
  }
  const lean = Math.min(0.17, Math.max(0, (Math.max(...back) - back[0]) / (h * 0.5)));
  let z = -1;
  for (let j = 0; j <= 4; j++) z = Math.max(z, back[j] - (lean * h * j) / 4);
  const f = new Frame(V(0, yTop, z + gap), new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -Math.atan(lean)));
  // (It goes with the back it lies on at every height, as the straps pull it
  // to him: held by its top alone, its bottom swung clear when he bent.)
  // (Not all the way down to the small of the back, or it would fold in two.)
  f.held = (px, py, pz, out) => torsoWeights(0, Math.min(Math.max(py, 1.17), yTop), pz, out);
  return f;
}

// The weights of the torso at a frame's origin, for a rigid item there.
export const rigidAt = (f) => f.held || weightsAt(torsoWeights, f.p.x, f.p.y, f.p.z);

// A band around the torso garment between y0 and y1 (belts, waistbands).
export function torsoBand(b, g, y0, y1, thick, { nu = 28, lod = 0, extra = 0 } = {}) {
  const n = [nu, 14, 8][lod];
  const us = [];
  for (let i = 0; i <= n; i++) us.push(i / n);
  const rows = lod ? [y0, y1] : [y0, y0 + 0.002, y1 - 0.002, y1];
  const rowsOut = lod ? [thick, thick] : [0.0005, thick, thick, 0.0005];
  // (Drawn tight, over the folds it gathers in the cloth.)
  const folds = !lod && g?.folded;
  b.bones(torsoWeights);
  b.part();
  b.grid(
    us,
    rows.map((y, i) => i),
    (u, j, out) => {
      const th = -PI / 2 + (u - 0.5) * 2 * PI;
      const y = rows[j];
      const off = (g ? garmentOffset(drawnIn(g), th, y) : 0) + extra;
      torsoPoint(th, y, out, off + rowsOut[j] + (folds ? 0.0038 + 0.6 * Math.max(0, garmentFolds(g, th, y)) : 0));
    },
    { center: V(0, (y0 + y1) / 2, 0), wrapU: true },
  );
}

// What already lies on a garment, so that the next thing put on goes over it
// (a strap over a pocket and its flap, a bandolier over the straps): how far
// it stands off the cloth, on a grid round the torso and up it.
const OVER_N = 120,
  OVER_M = 92,
  OVER_Y = 0.62,
  OVER_D = 0.01;
const overCell = (t, y) => {
  const i = Math.round(((t / (2 * PI)) % 1) * OVER_N + OVER_N) % OVER_N,
    j = Math.min(OVER_M - 1, Math.max(0, Math.round((y - OVER_Y) / OVER_D)));
  return j * OVER_N + i;
};
export function layOver(g, t, y, h) {
  if (!g) return;
  g.over ??= new Float32Array(OVER_N * OVER_M);
  const c = overCell(t, y);
  if (h > g.over[c]) g.over[c] = h;
}
export const overAt = (g, t, y) => (g?.over ? g.over[overCell(t, y)] : 0);

// The control points of a strap going straight over a shoulder, from the front
// of the chest to the back (s: 1 the right shoulder, -1 the left; x: how far
// out from the middle; to: the same behind). Given point by point: left to
// itself a path swings out round the shoulder's end.
export function overShoulder(s, x = 0.1, to = x) {
  const at = (u, y, side) => ({ x: s * lerp(x, to, u), y, side });
  return [at(0, 1.425, -1), at(0.2, 1.46, -1), at(0.35, 1.478, -1), { t: s < 0 ? PI : 0, y: 1.4885 }, at(0.65, 1.478, 1), at(0.8, 1.46, 1), at(1, 1.425, 1)];
}

// The same for a strap or belt hung round the neck: up the left side of the
// chest, x from the middle, behind the neck under the collar, and down the right.
export const roundNeck = (x) => [
  { x: -x, y: 1.43, side: -1 },
  { x: -x * 0.93, y: 1.462, side: -1 },
  { x: -x * 0.93, y: 1.49, side: -1 },
  { t: PI, y: 1.503 },
  { t: PI * 0.62, y: 1.503 },
  { t: PI * 0.38, y: 1.503 },
  { t: 0, y: 1.503 },
  { x: x * 0.93, y: 1.49, side: -1 },
  { x: x * 0.93, y: 1.462, side: -1 },
  { x, y: 1.43, side: -1 },
];
// A garment as a belt draws it in: without its fullness and flare (loose: worn
// over a short jacket's fullness, which it does not gather).
export const drawnIn = (g) => (g ? { ...g, flare: 0, blouse: g.loose ? g.blouse : 0 } : g);

// Path over the torso through control points {x, y, side} (side -1 front, 1
// back) or {t, y}; returns {t, y, p} samples `out` off the garment, `step`
// apart. The corners at the control points are rounded off (soft: how far
// round them, in cm; 0 leaves them). over: half the width of a strap that is
// to lie over whatever is already there (layOver).
function cpTheta(c) {
  return c.t !== undefined ? c.t : torsoTheta(c.x, c.y, c.side);
}
export function torsoPath(g, cps, out, step = 0.03, { soft = 5, over = 0 } = {}) {
  // (The highest fold under a strap's width.)
  const dt = over / 0.15;
  const fold = (t, y) => (over ? Math.max(garmentFolds(g, t, y), garmentFolds(g, t - dt, y), garmentFolds(g, t + dt, y)) : garmentFolds(g, t, y));
  const at = (t, y, more) => {
    // (Over the cloth's folds, where they are in the mesh: a strap lies on
    // their crests, so most of a fold's height is added.)
    // (A strap presses into the fullness over the belt, but not out of sight.)
    const off = g ? garmentOffset({ ...g, blouse: (g.blouse ?? 0) * 0.92 }, t, y) + (g.folded ? 0.85 * fold(t, y) : 0) : 0;
    return torsoPoint(t, y, new THREE.Vector3(), off + out + more);
  };
  // About a centimetre apart first, then smoothed.
  let q = [];
  const a = new THREE.Vector3(),
    b = new THREE.Vector3();
  for (let i = 0; i < cps.length - 1; i++) {
    const t0 = q.length ? q[q.length - 1].next : cpTheta(cps[i]);
    let t1 = cpTheta(cps[i + 1]);
    while (t1 - t0 > PI) t1 -= 2 * PI;
    while (t1 - t0 < -PI) t1 += 2 * PI;
    const n = Math.max(1, Math.ceil(torsoPoint(t0, cps[i].y, a).distanceTo(torsoPoint(t1, cps[i + 1].y, b)) / 0.011));
    for (let k = 0; k < n; k++) q.push({ t: t0 + ((t1 - t0) * k) / n, y: cps[i].y + ((cps[i + 1].y - cps[i].y) * k) / n, next: t1 });
  }
  const last = cps[cps.length - 1];
  q.push({ t: q[q.length - 1].next, y: last.y });
  for (let r = 0; r < soft; r++) {
    q = q.map((c, i) => {
      if (!i || i === q.length - 1) return c;
      const p = q[i - 1],
        n = q[i + 1];
      return { t: (p.t + 2 * c.t + n.t) / 4, y: (p.y + 2 * c.y + n.y) / 4 };
    });
  }
  // What it has to go over: the highest thing under its width, rising and
  // falling no faster than a strap can bend.
  const lift = q.map((c) => {
    if (!over || !g?.over) return 0;
    return Math.max(overAt(g, c.t, c.y), overAt(g, c.t - dt, c.y), overAt(g, c.t + dt, c.y), overAt(g, c.t, c.y - over), overAt(g, c.t, c.y + over));
  });
  if (over) {
    for (let i = 1; i < q.length; i++) lift[i] = Math.max(lift[i], lift[i - 1] - 0.0075);
    for (let i = q.length - 2; i >= 0; i--) lift[i] = Math.max(lift[i], lift[i + 1] - 0.0075);
  }
  // Then only as many points as the strap needs: close together where it
  // bends, up to `step` apart where it runs straight.
  const all = q.map((c, i) => ({ t: c.t, y: c.y, h: lift[i], p: at(c.t, c.y, lift[i]) }));
  if (!over) {
    const every = Math.max(1, Math.round(step / 0.011));
    return all.filter((c, i) => i % every === 0 || i === all.length - 1);
  }
  const pts = [all[0]];
  const chord = new THREE.Vector3(),
    off = new THREE.Vector3();
  const slack = step > 0.1 ? 0.012 : step > 0.05 ? 0.004 : 0.0011;
  let from = 0;
  for (let i = 1; i < all.length; i++) {
    let far = all[i].p.distanceTo(all[from].p) > step * 1.6;
    if (!far) {
      chord.copy(all[i].p).sub(all[from].p).normalize();
      for (let k = from + 1; k < i && !far; k++) {
        off.copy(all[k].p).sub(all[from].p);
        far = off.addScaledVector(chord, -off.dot(chord)).length() > slack;
      }
    }
    if (far && i - 1 > from) pts.push(all[(from = i - 1)]);
  }
  pts.push(all[all.length - 1]);
  return pts;
}

// How far below one edge of a strap (S: the way to that edge from its middle,
// half: how far; N: up from the strap) the cloth is, or the pocket or strap that
// lies there: its side comes down to that, or where it rides over the edge of a
// pocket daylight showed under it.
const _pt = new THREE.Vector3(),
  _py = new THREE.Vector3(),
  _pq = new THREE.Vector3();
function lieOf(g, q, p, S, N, half) {
  if (!g) return 0;
  torsoPoint(q.t + 0.02, q.y, _pt).sub(torsoPoint(q.t - 0.02, q.y, _pq)).multiplyScalar(25);
  torsoPoint(q.t, q.y + 0.004, _py).sub(torsoPoint(q.t, q.y - 0.004, _pq)).multiplyScalar(125);
  // (That edge's place on the garment, by how the surface runs there.)
  const tt = _pt.dot(_pt),
    yy = _py.dot(_py),
    ty = _pt.dot(_py),
    st = S.dot(_pt),
    sy = S.dot(_py),
    det = tt * yy - ty * ty;
  if (det < 1e-6) return 0;
  const t = q.t + ((st * yy - sy * ty) / det) * half,
    y = q.y + ((sy * tt - st * ty) / det) * half;
  garmentPoint(g, t, y, _pq, overAt(g, t, y) + (g.folded ? garmentFolds(g, t, y) : 0));
  return Math.max(-0.003, Math.min(0.02, _pt.copy(p).addScaledVector(S, half).sub(_pq).dot(N)));
}

// A strap lying on the garment, and on what is already on it, through control points.
export function torsoStrap(b, g, cps, width, thick, { out = 0.002, lod = 0, edge, flat = false } = {}) {
  // (Far off a few flat pieces, clear of the garment's own coarse shape.)
  if (lod === 2) {
    out += 0.006;
    flat = true;
  }
  const path = torsoPath(g, cps, out, [0.034, 0.09, 0.16][lod], { over: width * 0.45 });
  const normals = path.map((q) => torsoNormal(q.t, q.y, new THREE.Vector3()));
  // (Over the top of the shoulder the garment's few points cut the curve short,
  // and sky showed under the strap: there it is sunk in.)
  if (lod === 2) path.forEach((q, k) => q.p.addScaledVector(normals[k], -0.007 * smooth01(1.44, 1.475, q.y)));
  b.bones(torsoWeights);
  b.part();
  b.strap(
    path.map((q) => q.p),
    width,
    thick,
    (p, k) => normals[k],
    { edge, coarse: !!lod, flat, lie: lod ? null : (p, S, N, k) => lieOf(g, path[k], p, S, N, width / 2) },
  );
  const half = width * 0.4;
  for (let i = 0; i < path.length - 1; i++) {
    const p = path[i],
      n = path[i + 1];
    for (let k = 0; k < 4; k++) {
      const t = lerp(p.t, n.t, k / 4),
        y = lerp(p.y, n.y, k / 4),
        h = lerp(p.h, n.h, k / 4) + out + thick;
      for (const [dt, dy] of [[0, 0], [half / 0.15, 0], [-half / 0.15, 0], [0, half], [0, -half]]) layOver(g, t + dt, y + dy, h);
    }
  }
  return path;
}

// ---------------------------------------------------------------------------
// Steel helmets. u = azimuth (0 front), v = 0 crown .. 1 rim. Shape terms fit
// f(phi) = A + B cos(phi) + C cos(2 phi) through front / side / back values.
const fit = (front, side, back) => {
  const A = (front + back + 2 * side) / 4;
  const C = A - side;
  const Bc = (front - back) / 2;
  return (phi) => A + Bc * Math.cos(phi) + C * Math.cos(2 * phi);
};
// rx, rz: shell half width / length at the base of the dome; top: crown above
// the head center; base: dome base height (front/side/back); out: skirt flare;
// drop: skirt depth below the dome base; vDome: share of v on the dome.
// US M1: 24 x 29 cm, crown ~2.5 cm over the head (liner suspension).
// German M40 (size 64 shell): 26 x 31 cm, flared skirt and visor.
// FJ M38: rimless, lower. SSh-40: tall dome, small brim, six liner rivets.
export const HELMETS = {
  US: { rx: 0.112, rz: 0.133, cz: 0.006, top: 0.156, base: fit(0.042, 0.004, -0.012), out: fit(0.008, 0.008, 0.009), drop: fit(0.004, 0.006, 0.006), vDome: 0.86, ne: 2.3, skirtPow: 2 },
  GE: { rx: 0.105, rz: 0.129, cz: 0.008, top: 0.151, base: fit(0.054, 0.036, 0.028), out: fit(0.03, 0.03, 0.037), drop: fit(0.014, 0.072, 0.086), vDome: 0.7, ne: 2.15, skirtPow: 1.7 },
  FJ: { rx: 0.106, rz: 0.127, cz: 0.006, top: 0.146, base: fit(0.036, 0.004, -0.018), out: fit(0.003, 0.003, 0.003), drop: fit(0.002, 0.008, 0.008), vDome: 0.9, ne: 2.05, skirtPow: 1.5 },
  SU: { rx: 0.112, rz: 0.134, cz: 0.004, top: 0.166, base: fit(0.046, 0.012, -0.004), out: fit(0.015, 0.01, 0.017), drop: fit(0.008, 0.01, 0.014), vDome: 0.83, ne: 2.05, skirtPow: 1.5 },
};

export function helmetPoint(spec, u, v, out, inset = 0) {
  const phi = u * PI * 2;
  const sp = Math.sin(phi),
    cp = Math.cos(phi);
  const base = spec.base(phi);
  let h, y, ext;
  if (v <= spec.vDome) {
    const a = (v / spec.vDome) * (PI / 2);
    const e = 2 / spec.ne;
    h = Math.pow(Math.sin(a), e);
    y = base + (spec.top - base) * Math.pow(Math.cos(a), e);
    ext = 0;
  } else {
    const w = (v - spec.vDome) / (1 - spec.vDome);
    h = 1;
    y = base - spec.drop(phi) * w;
    ext = spec.out(phi) * Math.pow(w, spec.skirtPow);
  }
  const rx = spec.rx * h + ext - inset,
    rz = spec.rz * h + ext - inset;
  out.set(sp * Math.max(0, rx), y - inset * 0.6, spec.cz - cp * Math.max(0, rz));
  return out.add(HC);
}
function helmetNormalOut(spec, u, v, inset = 0) {
  const p = helmetPoint(spec, u, v, new THREE.Vector3(), inset);
  return p.sub(HC.clone().add(V(0, 0.02, spec.cz))).normalize();
}

// kind: 'US' | 'M2' | 'GE' | 'M42' | 'FJ' | 'SU'. opts: net, scrim (burlap
// strips), cover ('splinter' | null), band (rubber band over a net), chin
// ('chin' | 'back' | 'loose' | 'none'), linerStrap (US liner strap over the brim),
// paint (color), seed.
export function buildHelmet(b, kind, st, { lod = 0, net = false, scrim = false, cover = null, band = false, chin = 'chin', linerStrap = false, seed = 1, paint = null, decal = null } = {}) {
  const fam = kind === 'M2' ? 'US' : kind === 'M42' ? 'GE' : kind;
  const spec = HELMETS[fam];
  const nu = [24, 14, 9][lod],
    nv = [10, 6, 4][lod];
  b.bones(rigid(B.head));
  const hc = HC.clone().add(V(0, 0.02, spec.cz));
  const us = [],
    vs = [];
  for (let i = 0; i <= nu; i++) us.push(i / nu);
  for (let j = 0; j <= nv; j++) vs.push(j / nv);
  let shellColor = paint ?? st.helmet;
  // (Far off the net is no more than its color over the paint.)
  if (net && lod === 2) shellColor = new THREE.Color(shellColor).lerp(new THREE.Color(st.net ?? 0x4f452d), 0.35);
  // Shell (or its cloth cover).
  if (cover) {
    // (cover: 'splinter', a camouflage print's cell number, or true for plain cloth.)
    const printed = cover === 'splinter' || typeof cover === 'number';
    b.material(cover === 'splinter' ? CELL.splinter : typeof cover === 'number' ? cover : CELL.cotton);
    b.paint(printed ? 0xbcbcbc : st.cover ?? 0x7a7458);
  } else {
    b.material(CELL.paint);
    b.paint(shellColor);
  }
  b.part();
  const coverPuff = cover ? 0.004 : 0;
  b.grid(us, vs, (u, v, o) => {
    helmetPoint(spec, u, v, o);
    if (coverPuff) o.addScaledVector(helmetNormalOut(spec, u, v), coverPuff * (1 + 0.5 * Math.sin(u * 12 * PI + v * 9)) * smooth01(1, 0.86, v));
  }, { center: hc, wrapU: true });
  // Inside: the liner seen from below, closed over the crown (or the sky would
  // show through).
  b.material(fam === 'US' ? CELL.paint : CELL.leather);
  b.paint(st.helmetIn);
  b.part();
  const vin = [[0, 0.4, 0.76, 1], [0, 0.6, 1], [0, 1]][lod];
  // (Closed against the shell at the rim; darker the deeper in.)
  b.grid(us, vin, (u, v, o) => helmetPoint(spec, u, v, o, v > 0.99 ? 0.0006 : fam === 'US' ? 0.006 : 0.0045), { center: hc, wrapU: true, flip: true, shade: (i, j) => (lod === 2 ? 0.5 : 0.35 + 0.65 * (j / (vin.length - 1))) });
  if (lod === 2) return;
  if (lod) {
    buildChinStrap(b, fam, kind, st, chin, spec, lod);
    if (net || scrim) buildHelmetNet(b, spec, hc, st, { seed, scrim, netless: !net, lod });
    return;
  }
  // Rolled rim (M1: stainless rim with the seam at the back; M40: rolled edge;
  // M42 and FJ: plain cut edge).
  b.material(CELL.paint);
  b.paint(cover ? st.helmetIn : shellColor);
  b.part();
  const rimR = kind === 'M42' || kind === 'FJ' ? 0.0016 : 0.0033;
  const rim = [];
  for (let i = 0; i <= nu; i++) rim.push({ c: helmetPoint(spec, (i % nu) / nu, 1, new THREE.Vector3(), rimR * 0.6), rx: rimR, rz: rimR });
  b.tube(rim, { seg: 4, side: [0, 1, 0] });
  if (fam === 'GE') {
    // Ventilation lugs on both sides.
    for (const s of [-1, 1]) {
      const u = s > 0 ? 0.24 : 0.76;
      const p = helmetPoint(spec, u, spec.vDome * 0.74, new THREE.Vector3());
      const n = helmetNormalOut(spec, u, spec.vDome * 0.74);
      b.cylinder(p.clone().addScaledVector(n, -0.002), p.clone().addScaledVector(n, 0.0035), 0.0058, 0.0048, { seg: 10 });
      b.paint(0x111110);
      b.cylinder(p.clone().addScaledVector(n, 0.0034), p.clone().addScaledVector(n, 0.0038), 0.0022, 0.0022, { seg: 8 });
      b.paint(cover ? st.helmetIn : shellColor);
    }
    // Liner rivets: three around the skirt.
    for (const u of [0.0, 0.33, 0.67]) {
      const p = helmetPoint(spec, u + 0.5 / nu, spec.vDome + 0.08, new THREE.Vector3());
      b.ellipsoid(p, [0.0035, 0.0035, 0.0035], { nu: 5, nv: 3 });
    }
  }
  if (fam === 'SU') {
    // Six liner rivets around the dome.
    for (let i = 0; i < 6; i++) {
      const p = helmetPoint(spec, (i + 0.5) / 6, spec.vDome * 0.64, new THREE.Vector3());
      b.ellipsoid(p, [0.004, 0.004, 0.004], { nu: 5, nv: 3 });
    }
  }
  if (fam === 'US') {
    // Chin strap bails (M1: swivel loops; M2: fixed D bails).
    b.material(CELL.metal);
    b.paint(st.helmetIn);
    for (const s of [-1, 1]) {
      const u = s > 0 ? 0.25 : 0.75;
      const p = helmetPoint(spec, u, 0.98, new THREE.Vector3());
      const n = helmetNormalOut(spec, u, 0.98);
      b.box(p.clone().addScaledVector(n, 0.0015), [0.004, 0.018, 0.012], { quat: new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), V(s, 0, 0)), r: 0.0015 });
    }
  }
  // Chin straps.
  buildChinStrap(b, fam, kind, st, chin, spec);
  if (linerStrap && fam === 'US') {
    // The liner's brown leather strap worn up over the front brim.
    b.material(CELL.leather);
    b.paint(0x4a2f1c);
    b.part();
    const pts = [];
    for (let i = 0; i <= 14; i++) {
      const u = 0.75 + (i / 14) * 0.5;
      pts.push(helmetPoint(spec, u % 1, 0.9, new THREE.Vector3()).addScaledVector(helmetNormalOut(spec, u % 1, 0.9), 0.0018));
    }
    b.strap(pts, 0.011, 0.0016, (p) => p.clone().sub(hc).normalize());
  }
  if (decal) {
    // Small painted insignia (e.g. a red star on a Soviet helmet).
    b.material(CELL.paint);
    b.paint(decal.color);
    b.part(false);
    const p = helmetPoint(spec, 0, spec.vDome * 0.45, new THREE.Vector3());
    const n = helmetNormalOut(spec, 0, spec.vDome * 0.45);
    starDecal(b, p.addScaledVector(n, 0.0009), n, decal.size ?? 0.022);
  }
  if (net) buildHelmetNet(b, spec, hc, st, { seed, band, scrim });
  else if (scrim) buildHelmetNet(b, spec, hc, st, { seed, band: false, scrim, netless: true });
}

// The way a chin strap goes on his right side, from where it meets the cheek to
// the middle under his chin (m, from the head's center): measured round the
// jaws of ninety different heads, to lie on all but the broadest.
const JAW = [[0.0655, -0.073, -0.0355], [0.053, -0.1005, -0.0476], [0.0455, -0.111, -0.052], [0.033, -0.1222, -0.057], [0.02, -0.13, -0.0603], [0.008, -0.1342, -0.062]];

// A strap from one side (a point, seen from the head's center) down the cheek,
// under the chin and up to the same place on the other side.
function strapUnderChin(b, from, width, thick, lod = 0) {
  const right = [from, ...(lod ? [JAW[0], JAW[2], JAW[4]] : JAW).map((p) => V(...p))];
  const pts = [...right, ...right.map((p) => V(-p.x, p.y, p.z)).reverse()].map((p) => p.add(HC));
  b.strap(pts, width, thick, (p) => p.clone().sub(HC).normalize(), lod ? { flat: true } : { under: true });
}

function buildChinStrap(b, fam, kind, st, chin, spec, lod = 0) {
  if (chin === 'none') return;
  const isUS = fam === 'US';
  // (A strap left hanging open swings about: worn so it was hooked up over the
  // back of an American helmet, and other men did theirs up.)
  if (chin === 'loose') chin = kind === 'US' ? 'back' : 'chin';
  b.material(isUS ? CELL.webbing : CELL.leather);
  b.paint(st.chinstrap ?? st.strap ?? 0x1e1b18);
  b.part();
  const w = isUS ? 0.019 : 0.014;
  if (chin === 'back') {
    // Up over the back of the brim, hooked together there.
    const pts = [];
    const n = lod ? 6 : 16;
    for (let i = 0; i <= n; i++) {
      const u = 0.25 + (i / n) * 0.5;
      pts.push(helmetPoint(spec, u, 0.93, new THREE.Vector3()).addScaledVector(helmetNormalOut(spec, u, 0.93), lod ? 0.005 : 0.002));
    }
    b.strap(pts, w, 0.0022, (p) => p.clone().sub(HC).normalize(), { flat: !!lod });
    return;
  }
  // From the fixings inside the rim (an American helmet's hang below it).
  strapUnderChin(b, helmetPoint(spec, 0.25, isUS ? 0.98 : 0.9, new THREE.Vector3(), isUS ? 0.001 : 0.006).sub(HC), w, 0.0022, lod);
  if (!isUS && !lod) {
    b.material(CELL.metal);
    b.paint(0x6a6a62);
    const p = V(...JAW[0]).lerp(V(...JAW[1]), 0.5);
    b.box(p.clone().multiplyScalar(1.02).add(HC), [0.003, 0.012, 0.015], { quat: new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), p.clone().normalize()), r: 0.001 });
  }
}

// A five-pointed star lying on a surface (normal n), size = tip to tip.
export function starDecal(b, c, n, size) {
  const up = Math.abs(n.y) > 0.9 ? V(0, 0, -1) : V(0, 1, 0);
  const X = new THREE.Vector3().crossVectors(up, n).normalize();
  const Y = new THREE.Vector3().crossVectors(n, X).normalize();
  const R = size / 2,
    r = R * 0.38;
  const base = b.count;
  b.vertex(c.x, c.y, c.z, n.x, n.y, n.z, 0, 0);
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * 2 * PI;
    const rr = i % 2 === 0 ? R : r;
    const p = c.clone().addScaledVector(X, Math.sin(a) * rr).addScaledVector(Y, Math.cos(a) * rr);
    b.vertex(p.x, p.y, p.z, n.x, n.y, n.z, 0, 0);
  }
  // (Seen from outside X runs to the right and Y up, so round from the top
  // the points go clockwise.)
  for (let i = 1; i <= 10; i++) b.tri(base, base + i + 1, base + i);
}

// Helmet net: a lattice of cords over the dome, its edge tucked under the rim,
// with an optional band and burlap scrim strips tied in.
function buildHelmetNet(b, spec, hc, st, { seed = 1, band = false, scrim = false, netless = false, lod = 0 }) {
  const cord = 0.0022,
    lift = lod ? 0.0045 : 0.0032;
  b.material(CELL.duck);
  b.paint(st.net ?? 0x4f452d);
  if (!netless) {
    b.part(false);
    // Diagonal lattice (nets were knotted in diamonds of ~3-4 cm); each cord a
    // thin flat strip lying on the dome.
    // (From some way off fewer, broader ones, dulled as much as they are broader.)
    const nMer = lod ? 7 : 12,
      n = lod ? 4 : 6;
    if (lod) b.paint(new THREE.Color(st.net ?? 0x4f452d).lerp(new THREE.Color(st.helmet), 0.3));
    for (let k = 0; k < nMer; k++) {
      for (const dir of [-1, 1]) {
        const pts = [];
        for (let j = 0; j <= n; j++) {
          const v = lod ? 0.16 + (j / n) * 0.8 : 0.06 + (j / n) * 0.92;
          const u = (k + 0.25) / nMer + dir * v * 0.13;
          pts.push(netPoint(spec, ((u % 1) + 1) % 1, v, hc, lift + 0.0006 * Math.sin(j * 1.7 + k)));
        }
        b.strap(pts, cord * (lod ? 2 : 1.6), cord, (p) => p.clone().sub(hc).normalize(), { flat: true });
      }
    }
  }
  if (band) {
    // Rubber band (cut from an inner tube) around the dome.
    b.material(CELL.leather);
    b.paint(0x1a1918);
    b.part();
    const ring = [];
    for (let i = 0; i <= 32; i++) ring.push({ c: netPoint(spec, (i % 32) / 32, 0.72, hc, lift + 0.003), rx: 0.004, rz: 0.0016 });
    b.tube(ring, { seg: 4, side: [0, 1, 0] });
  }
  if (scrim) {
    // Burlap strips tied into the net: short tufts lying on the dome.
    b.material(CELL.burlap);
    b.paint(0xbcbcbc);
    const n = 26;
    for (let i = 0; i < n; i++) {
      const u = hash1(seed * 7 + i * 3.1),
        v = 0.15 + 0.75 * hash1(seed * 13 + i * 5.7);
      const dirU = (hash1(i * 9.3 + seed) - 0.5) * 0.12;
      const len = 0.04 + 0.04 * hash1(i * 2.2 + seed);
      const pts = [];
      for (let k = 0; k <= 3; k += lod ? 3 : 1) {
        const vv = Math.min(1.05, v + (k / 3) * len * 3);
        pts.push(netPoint(spec, (((u + dirU * k) % 1) + 1) % 1, vv, hc, lift + 0.004 + 0.002 * k));
      }
      // Ends hang off the rim a little.
      if (v + len * 3 > 1) pts[pts.length - 1].y -= 0.01;
      b.part(false);
      b.strap(pts, 0.012 + 0.008 * hash1(i * 4.4), 0.0014, (p) => p.clone().sub(hc).normalize(), { flat: true });
    }
  }
}
function netPoint(spec, u, v, hc, lift) {
  const p = helmetPoint(spec, u, Math.min(1, v), new THREE.Vector3());
  const n = p.clone().sub(hc).normalize();
  return p.addScaledVector(n, lift);
}

// ---------------------------------------------------------------------------
// Soft headgear.
// The head's surface, for caps and soft helmets: the sculpted head's own skull
// (headMesh.js skullRadius), `pad` off it, closing over the crown.
function skullR(th, y, pad) {
  skullRadius(0, 0);
  const top = SKULL_TOP + pad;
  // (Over the crown the cloth rounds over, a pad's thickness above the skull.)
  const yRef = SKULL_TOP - 0.035;
  let r = skullRadius(th, Math.min(y, SKULL_TOP)) + pad;
  if (y > yRef) {
    const dome = (skullRadius(th, yRef) + pad) * Math.sqrt(Math.max(0, 1 - ((y - yRef) / (top - yRef)) ** 2));
    r = y >= SKULL_TOP ? dome : Math.max(dome, r - pad * smooth01(SKULL_TOP - 0.012, SKULL_TOP, y));
  }
  return r;
}
function skull(th, y, out, pad = 0) {
  // th: azimuth (0 front), y relative to the head center.
  const r = skullR(th, y, pad);
  out.set(Math.sin(th) * r, y, -Math.cos(th) * r - 0.002);
  return out.add(HC);
}
// A point of a cap's side pushed out, if need be, to clear the head by `pad`.
function outsideSkull(o, pad) {
  const dx = o.x - HC.x,
    dz = o.z - HC.z + 0.002;
  const r = Math.hypot(dx, dz),
    need = skullR(Math.atan2(dx, -dz), o.y - HC.y, pad);
  if (r < need && r > 1e-6) {
    o.x = HC.x + (dx * need) / r;
    o.z = HC.z - 0.002 + (dz * need) / r;
  }
  return o;
}
// A point of a cap's top lifted, if need be, to clear the head by `pad`.
function overSkull(o, pad) {
  const dx = o.x - HC.x,
    dz = o.z - HC.z + 0.002;
  const th = Math.atan2(dx, -dz),
    r = Math.hypot(dx, dz);
  let lo = 0.03,
    hi = SKULL_TOP + pad;
  if (skullR(th, lo, pad) <= r) return o;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (skullR(th, mid, pad) > r) lo = mid;
    else hi = mid;
  }
  o.y = Math.max(o.y, HC.y + hi);
  return o;
}

// Side cap: Soviet pilotka or German M40 Feldmütze (Schiffchen). A boat-shaped
// crown over a folded curtain, worn tilted to the right.
export function buildSideCap(b, st, { lod = 0, color, badge = 'star', tilt = 0.12, german = false } = {}) {
  b.bones(rigid(B.head));
  b.material(CELL.wool);
  b.paint(color);
  b.part();
  const nu = [24, 12, 6][lod];
  const us = [];
  for (let i = 0; i <= nu; i++) us.push(i / nu);
  // (Rows enough over the crown that the flat cloth between them clears the round head.)
  const rows = lod ? [0, 0.3, 0.6, 0.85, 1.0] : [0, 0.25, 0.5, 0.58, 0.66, 0.74, 0.82, 0.91, 1.0];
  const rot = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), -tilt);
  const lean = (p) => p.sub(HC).applyQuaternion(rot).add(HC);
  // Band (curtain) around the head from y = +0.05 (front) .. +0.035 (sides)
  // to the crown ridge 7-8 cm above it, pinched along the top.
  b.grid(
    us,
    rows,
    (u, v, o) => {
      const th = u * 2 * PI;
      const c = Math.cos(th);
      const yb = 0.052 + 0.012 * Math.abs(c) - (german && c > 0.9 ? 0.012 * (c - 0.9) * 10 : 0);
      if (v < 0.5) {
        // Curtain: hugs the head.
        skull(th, yb + v * 0.06, o, 0.004 + 0.002 * v);
        outsideSkull(lean(o), 0.006);
      } else {
        // Crown: folded up to a narrow top running front to back (a side cap
        // stands ~8 cm high at its front and back points, est.).
        const w = (v - 0.5) / 0.5;
        const y = yb + 0.03 + w * (0.022 + 0.012 * Math.abs(c));
        skull(th, yb + 0.03, o, 0.006);
        // (Pinched shut along the top, and nowhere lower than the head under it.)
        const ridge = 1 - w * 0.62 - 0.3 * smooth01(0.7, 1, w);
        o.x = HC.x + (o.x - HC.x) * ridge;
        o.y = HC.y + y;
        o.z = HC.z + (o.z - HC.z) * (1 - w * 0.05);
        // (Low on the crown the cloth is pushed out to clear the head, higher up lifted.)
        if (w < 0.3) outsideSkull(lean(o), 0.007);
        else overSkull(lean(o), lod ? 0.013 : 0.011);
        if (w >= 1) o.y += 0.004;
      }
    },
    { center: HC.clone().add(V(0, 0.09, 0)), wrapU: true },
  );
  if (lod) return;
  // Badge: red enamel star (Soviet) or eagle and cockade (German).
  const front = lean(skull(0, 0.075, new THREE.Vector3(), 0.0075));
  const n = front.clone().sub(HC).setY(0).normalize();
  b.part(false);
  if (badge === 'star') {
    b.material(CELL.metal, 0.6);
    b.paint(0xa02a20);
    starDecal(b, front.addScaledVector(n, 0.0012), n, 0.024);
  } else {
    b.material(CELL.metal);
    b.paint(0x8a8a80);
    b.box(front.clone().addScaledVector(n, 0.001).add(V(0, 0.016, 0)), [0.035, 0.01, 0.002], { r: 0.0008, quat: new THREE.Quaternion().setFromUnitVectors(V(0, 0, -1), n) });
    b.paint(0x1c1c1c);
    b.ellipsoid(front.clone().addScaledVector(n, 0.001).add(V(0, -0.004, 0)), [0.006, 0.006, 0.002], { nu: 8, nv: 3 });
    b.paint(0xd8d8d0);
    b.ellipsoid(front.clone().addScaledVector(n, 0.0016).add(V(0, -0.004, 0)), [0.0035, 0.0035, 0.0015], { nu: 8, nv: 3 });
    b.paint(0x9e2a22);
    b.ellipsoid(front.clone().addScaledVector(n, 0.0021).add(V(0, -0.004, 0)), [0.0017, 0.0017, 0.001], { nu: 6, nv: 3 });
  }
}

// German M43 Einheitsfeldmütze: crown, short peak, curtain with two buttons.
export function buildFieldCap(b, st, { lod = 0, color }) {
  b.bones(rigid(B.head));
  b.material(CELL.wool);
  b.paint(color);
  b.part();
  const nu = [24, 12, 6][lod];
  const us = [];
  for (let i = 0; i <= nu; i++) us.push(i / nu);
  b.grid(
    us,
    [0, 0.35, 0.7, 0.9, 1.0],
    (u, v, o) => {
      const th = u * 2 * PI;
      const c = Math.cos(th);
      const yb = 0.045 + 0.01 * Math.max(0, -c);
      if (v <= 0.7) skull(th, yb + (v / 0.7) * 0.05, o, 0.005 + 0.004 * (v / 0.7));
      else {
        // Flat-ish top, higher at the front.
        const w = (v - 0.7) / 0.3;
        skull(th, yb + 0.05, o, 0.009);
        o.x = HC.x + (o.x - HC.x) * (1 - w);
        o.z = HC.z + (o.z - HC.z) * (1 - w);
        o.y = HC.y + yb + 0.05 + 0.03 * (1 - w * 0.2) + 0.012 * Math.max(0, c) * (1 - w);
        overSkull(o, 0.006);
      }
    },
    { center: HC.clone().add(V(0, 0.08, 0)), wrapU: true },
  );
  // Peak.
  b.part();
  const peak = [];
  for (let i = 0; i <= 8; i++) {
    const th = -0.9 + (i / 8) * 1.8;
    peak.push(th);
  }
  b.grid(
    peak,
    [0, 1],
    (th, v, o) => {
      skull(th, 0.047, o, 0.006);
      const n = o.clone().sub(HC).setY(0).normalize();
      o.addScaledVector(n, v * 0.05 * Math.cos(th * 0.8)).add(V(0, -v * 0.012, 0));
    },
    { center: HC.clone().add(V(0, 0.2, 0)) },
  );
  if (lod) return;
  b.material(CELL.metal);
  b.paint(0x7a7a72);
  for (const s of [-1, 1]) b.ellipsoid(skull(s * 0.18, 0.058, new THREE.Vector3(), 0.0095), [0.0055, 0.0055, 0.0055], { nu: 6, nv: 3 });
}

// Tank crew helmets. US M1938 (leather over a fiber shell, ventilation ribs,
// ear flaps with receivers, goggles on the front) and the Soviet shlemofon
// (canvas or leather, padded rolls). kind: 'US' | 'SU'.
export function buildTankHelmet(b, kind, st, { lod = 0, goggles = false, color } = {}) {
  b.bones(rigid(B.head));
  b.material(CELL.leather);
  b.paint(color);
  b.part();
  const nu = [26, 12, 7][lod],
    nv = [10, 5, 3][lod];
  const us = [],
    vs = [];
  for (let i = 0; i <= nu; i++) us.push(i / nu);
  for (let j = 0; j <= nv; j++) vs.push(j / nv);
  const lowSide = kind === 'SU' ? -0.07 : -0.055;
  b.grid(
    us,
    vs,
    (u, v, o) => {
      const th = u * 2 * PI;
      const c = Math.cos(th);
      // Edge: forehead in front, down over the ears at the sides, nape at the back.
      const side = Math.abs(Math.sin(th));
      // (In front it stays up on the brow as far round as the temple, then
      // drops in front of the ear.)
      const edge = c > 0 ? lerp(0.055, lowSide, Math.pow(side, 9)) : lerp(-0.035, lowSide, Math.pow(side, 1.5));
      const y = lerp(0.1225, edge, Math.pow(v, 1.2));
      let pad = 0.012;
      // Padded rolls (US: ventilation ribs) running front to back over the top.
      const ribs = kind === 'SU' ? 3 : 5;
      const lat = Math.sin(th);
      pad += (kind === 'SU' ? 0.009 : 0.0045) * Math.pow(Math.abs(Math.cos(lat * ribs * PI * 0.5)), 4) * smooth01(0.04, 0.09, y);
      // Ear flaps bulge over the ears (receivers).
      pad += 0.012 * Math.exp(-(((side - 1) / 0.12) ** 2)) * Math.exp(-(((y + 0.012) / 0.03) ** 2));
      // (Its edge drawn in against the head: no gap to see the sky through.)
      pad *= lerp(1, 0.12, smooth01(0.88, 1, v));
      skull(th, y, o, pad);
    },
    { center: HC.clone().add(V(0, 0.03, 0)), wrapU: true },
  );
  if (lod) return;
  // Front roll / brow pad.
  b.part();
  const ring = [];
  for (let i = 0; i <= 16; i++) {
    const th = -1.2 + (i / 16) * 2.4;
    ring.push({ c: skull(th, 0.06, new THREE.Vector3(), 0.016), rx: kind === 'SU' ? 0.011 : 0.007, rz: kind === 'SU' ? 0.011 : 0.007 });
  }
  b.tube(ring, { seg: 8, side: [0, 1, 0], capStart: 0.8, capEnd: 0.8 });
  // Chin strap.
  b.paint(new THREE.Color(color).multiplyScalar(0.8));
  b.part();
  // (From under the ear flaps.)
  strapUnderChin(b, skull(1.65, lowSide + 0.014, new THREE.Vector3(), 0.007).sub(HC), 0.016, 0.002);
  if (goggles) {
    // M1944 goggles: rubber frame with a one-piece lens, on the helmet front.
    b.material(CELL.leather);
    b.paint(0x2a2826);
    b.part();
    const gy = 0.085;
    const lens = [];
    for (let i = 0; i <= 14; i++) {
      const th = -0.75 + (i / 14) * 1.5;
      lens.push({ c: skull(th, gy, new THREE.Vector3(), 0.024), rx: 0.016, rz: 0.009 });
    }
    b.tube(lens, { seg: 8, side: [0, 1, 0], capStart: 0.6, capEnd: 0.6 });
    b.material(CELL.metal, 1);
    b.paint(0x2a3436);
    b.part(false);
    const glass = [];
    for (let i = 0; i <= 12; i++) {
      const th = -0.62 + (i / 12) * 1.24;
      glass.push({ c: skull(th, gy, new THREE.Vector3(), 0.031), rx: 0.011, rz: 0.003 });
    }
    b.tube(glass, { seg: 6, side: [0, 1, 0] });
    // Strap around the back.
    b.material(CELL.webbing);
    b.paint(0x5b5440);
    b.part();
    const strap = [];
    for (let i = 0; i <= 16; i++) strap.push(skull(0.75 + (i / 16) * (2 * PI - 1.5), gy - 0.004, new THREE.Vector3(), 0.0205));
    b.strap(strap, 0.02, 0.002, (p) => p.clone().sub(HC).setY(0).normalize());
  }
}

// ---------------------------------------------------------------------------
// Equipment items. Each takes a frame on the body (see torsoFrame) and builds
// the item hanging from it; geometry is rigid with the body weights there.

// A filled pouch or bag: flat against the body, its corners rounded, its front
// bulging with what is in it, a little fuller toward the bottom. The frame is
// at its top against the body (X across, Y up, Z out); it hangs down from
// there. Its back is not built.
//   w, h, d: width, height and depth; r: corner radius seen from above; rt,
//   rb: the same at the top and the bottom edge; bulge: how far the middle of
//   the front stands out past d; taper: how much narrower the bottom is than
//   the top (share of w); from: where down it starts (what a flap hides).
//   round: more points round the corners, for the bigger bags.
export function filled(b, f, { x = 0, y = 0, z = 0, w, h, d, r = 0.01, rt = 0.006, rb = 0.01, bulge = 0.004, taper = 0, from = 0, round = false, lod = 0, lean = 0 }) {
  r = Math.min(r, w * 0.48, d * 0.9);
  const plan = lod
    ? [[-1, 0, 0], [-1, 0, -r], [-1, r, 0], [1, -r, 0], [1, 0, -r], [1, 0, 0]]
    : round
      ? [[-1, 0, 0], [-1, 0, -r], [-1, 0.09 * r, -0.62 * r], [-1, 0.36 * r, -0.2 * r], [-1, r, 0], [-0.4, 0, 0], [0.4, 0, 0], [1, -r, 0], [1, -0.36 * r, -0.2 * r], [1, -0.09 * r, -0.62 * r], [1, 0, -r], [1, 0, 0]]
      : [[-1, 0, 0], [-1, 0, -r], [-1, 0.29 * r, -0.29 * r], [-1, r, 0], [0, 0, 0], [1, -r, 0], [1, -0.29 * r, -0.29 * r], [1, 0, -r], [1, 0, 0]];
  // Rows: [height, how much of the depth, how far in from the sides].
  const rows = [];
  if (!from) {
    rows.push([0, 0, rt], [0, (d - rt) / d, rt]);
    if (!lod) rows.push([-0.29 * rt, 1 - (0.29 * rt) / d, 0.29 * rt]);
    rows.push([-rt, 1, 0]);
    if (round && !lod) rows.push([-h * 0.3, 1, 0]);
  } else rows.push([-from, 1, 0]);
  if (!lod) rows.push([-lerp(from, h, 0.62), 1, 0]);
  rows.push([rb - h, 1, 0]);
  if (!lod) rows.push([0.29 * rb - h, 1 - (0.29 * rb) / d, 0.29 * rb]);
  if (!lod) rows.push([-h, (d - rb) / d, rb]);
  rows.push([-h, 0, rb]);
  const us = plan.map((_, i) => i),
    vs = rows.map((_, j) => j);
  b.grid(
    us,
    vs,
    (i, j, o) => {
      const [sx, dx, dz] = plan[i],
        [ry, kd, inset] = rows[j];
      const t = -ry / h;
      const hw = (w / 2) * (1 - taper * t) - inset;
      const back = i === 0 || i === plan.length - 1;
      const full = back ? 0 : (d + dz) * kd;
      const belly = back || Math.abs(sx) === 1 ? 0 : bulge * Math.sin(PI * Math.min(1, 0.12 + t * 0.8)) * kd;
      o.copy(f.point(x + sx * hw + dx, y + ry, z + full + belly + (back ? 0 : lean * t), o));
    },
    {
      center: f.point(x, y - h / 2, z + d * 0.3),
      // (Darker where it meets the body.)
      shade: (i, j) => ((i === 0 || i === plan.length - 1 ? 0.6 : 1) * (j === rows.length - 1 ? 0.6 : 1)),
    },
  );
}

// Any of these bags far off: a soft wedge, drawn in at the top and the bottom and
// round at the sides, lighter where the sky falls on it, in no more triangles
// than a box (its back lies on him, unseen). As filled(): its top at y.
export function farBag(b, f, { x = 0, y = 0, z = 0, w, h, d }) {
  const across = [[-0.5, 0], [-0.33, 1], [0.33, 1], [0.5, 0]];
  const down = [[0, 0.45, 0.9, 1.04], [-0.4, 1, 1, 1], [-1, 0.5, 0.86, 0.6]]; // how far down, out, wide; how light
  b.grid([0, 1, 2, 3], [0, 1, 2], (i, j, o) => o.copy(f.point(x + across[i][0] * w * down[j][2], y + down[j][0] * h, z + across[i][1] * d * down[j][1], o)), {
    center: f.point(x, y - h / 2, z - d * 0.3),
    shade: (i, j) => down[j][3] * (i % 3 ? 1 : 0.62),
  });
}

// The flap of a pouch: from its back edge over the top and down the front, with
// the thickness of its cloth or leather and its lower edge standing off the
// front. fh: how far down the front it comes; shape: its lower edge, 'round'
// (corners rounded), 'point' (drawn down to the middle) or 'square'; side: how
// far it comes down at the sides (share of fh); t: how far it stands off.
export function flapOver(b, f, { x = 0, y = 0, z = 0, w, d, fh, r = 0.008, bulge = 0.003, shape = 'round', side = 0.5, t = 0.0025, lod = 0 }) {
  const W = w / 2 + t,
    D = d + t;
  r = Math.min(r + t, W * 0.6);
  const cols = [[-W, D * 0.3, -1], [-W, D - r, -1], [-W + 0.29 * r, D - 0.29 * r, -0.9], [-W + r, D, -0.75], [0, D + bulge, 0], [W - r, D, 0.75], [W - 0.29 * r, D - 0.29 * r, 0.9], [W, D - r, 1], [W, D * 0.3, 1]];
  const low = (k) => {
    const a = Math.abs(k);
    if (a >= 1) return side;
    if (shape === 'point') return 1 - 0.42 * a;
    if (shape === 'square') return a > 0.8 ? lerp(1, side, 0.35) : 1;
    return a > 0.8 ? lerp(1, side, 0.7) : a > 0.5 ? 0.93 : 1;
  };
  const top = 0.45 * r;
  const rows = lod ? [0, 1, 3, 4] : [0, 1, 2, 3, 4, 5];
  b.grid(
    cols.map((_, i) => i),
    rows,
    (i, j, o) => {
      const [cx, cz, k] = cols[i];
      const e = Math.max(top * 1.4, fh * low(k));
      const yy = j === 0 ? t : j === 1 ? t : j === 2 ? t - 0.35 * top : j === 3 ? -top : -e;
      const zz = j === 0 ? 0 : j === 1 ? Math.max(0, cz - top) : j === 2 ? cz - 0.3 * top : j === 5 ? cz - t - 0.0015 : cz;
      const xx = j < 2 ? cx * (1 - (0.6 * top) / W) : j === 5 && Math.abs(k) === 1 ? cx - Math.sign(cx) * (t + 0.001) : cx;
      o.copy(f.point(x + xx, y + yy, z + zz, o));
    },
    { center: f.point(x, y - fh * 0.6, z + d * 0.3), shade: (i, j) => (j === 5 ? 0.45 : j === 4 ? 0.9 : j === 0 ? 0.7 : 1) },
  );
}

// A round button, stud or snap on a frame at (x, y, z): a raised rim round a
// dished middle. h: how far it stands up; dish: how dark the middle is.
export function button(b, f, x, y, z, r, { h = 0.0028, seg = 8, dish = 0.62, dome = false } = {}) {
  const ring = dome ? [[1, 0], [0.95, 0.45], [0.6, 0.88], [0, 1]] : [[1, 0], [0.9, 1], [0.62, 0.55], [0, 0.5]];
  const us = [];
  for (let i = 0; i <= seg; i++) us.push((i / seg) * 2 * PI + PI / seg);
  b.grid(
    us,
    ring.map((_, j) => j),
    (a, j, o) => o.copy(f.point(x + Math.cos(a) * r * ring[j][0], y + Math.sin(a) * r * ring[j][0], z + h * ring[j][1], o)),
    { center: f.point(x, y, z - r), wrapU: true, shade: (i, j) => (j === 0 ? 0.55 : !dome && j > 1 ? dish : 1.12) },
  );
}

// An open buckle frame (a wire or stamped rectangle with a bar and tongue) on
// a frame at (x, y, z), w across the strap by h along it.
export function wireBuckle(b, f, x, y, z, w, h, { t = 0.0028, tongue = true } = {}) {
  const ring = [];
  const c = Math.min(w, h) * 0.22;
  for (const [sx, sy] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
    const cx = sx * (w / 2 - c * 0.3),
      cy = sy * (h / 2 - c * 0.3);
    ring.push(f.point(x + cx, y + cy, z + t * 0.5));
  }
  for (let i = 0; i < 4; i++) b.cylinder(ring[i], ring[(i + 1) % 4], t * 0.62, t * 0.62, { seg: 5, caps: false });
  if (tongue) f.box(b, x, y, z + t * 1.1, t * 1.1, h * 0.98, t * 0.8, { r: 0.0008 });
}

// Generic pouch: a filled body, a flap over the top front, and a fastener
// ('snap' lift-the-dot, 'strap' leather tab and stud, 'button', 'none').
export function pouch(b, f, { w, h, d, flap = 0.5, color, flapColor = null, fastener = 'snap', cell = CELL.webbing, lod = 0, r = 0.008, metal = 0x56544c, bulge = 0.004, shape = null, taper = 0, round = false } = {}) {
  b.bones(rigidAt(f));
  b.material(cell);
  b.paint(color);
  b.part();
  if (lod === 2) {
    farBag(b, f, { w, h, d });
    return;
  }
  const fh = h * flap;
  filled(b, f, { w, h, d, r, rb: r, bulge, lod, from: flap && !lod ? fh * 0.6 : 0, taper, round });
  if (lod) return;
  if (flap) {
    b.paint(flapColor ?? color);
    b.part();
    flapOver(b, f, { w, d, fh, r, bulge: bulge * 0.7, shape: shape ?? (cell === CELL.leather ? 'square' : 'round'), side: cell === CELL.leather ? 0.35 : 0.6 });
    b.part();
    const z = d + bulge * 0.7 + 0.002;
    if (fastener === 'snap') {
      b.material(CELL.metal);
      b.paint(metal);
      button(b, f, 0, -fh + 0.01, z, 0.0058, { h: 0.003, seg: 6, dome: true });
    } else if (fastener === 'strap') {
      // The tab from under the flap's edge down to its stud.
      const out = f.dir(0, 0, 1);
      b.material(CELL.leather);
      b.paint(cell === CELL.leather ? (flapColor ?? color) : 0x33261b);
      const zb = d + bulge + 0.001;
      b.strap([f.point(0, -fh * 0.72, z + 0.0005), f.point(0, -fh - 0.004, z), f.point(0, -fh - 0.026, zb)], 0.014, 0.0028, () => out);
      b.material(CELL.metal);
      b.paint(metal);
      button(b, f, 0, -fh - 0.017, zb + 0.0028, 0.0042, { h: 0.0026, seg: 6, dome: true });
    } else if (fastener === 'button') {
      b.material(CELL.paint, 0.2);
      b.paint(0x2e2b22);
      button(b, f, 0, -fh + 0.012, z, 0.0075, { h: 0.003, seg: 8 });
    }
    b.material(cell);
  }
}

// Buckle or plate on a belt (frame on the belt surface).
//   kind: 'plate' (a stamped rectangular plate), 'eagle' (the German box
//   buckle with its roundel), 'star' (the Soviet one with the star), 'frame'
//   (an open frame with a tongue), 'hook' (the US belt's hook and T fitting).
export function buckle(b, f, { w = 0.05, h = 0.045, color = 0x6e6e66, frame = false, lod = 0, star = false, kind = null } = {}) {
  kind ??= frame ? 'frame' : star ? 'star' : 'plate';
  b.bones(rigidAt(f));
  b.material(CELL.metal);
  b.paint(color);
  b.part();
  if (lod) {
    f.box(b, 0, 0, 0.003, w, h, 0.005, { r: 0.002 });
    return;
  }
  if (kind === 'frame') {
    wireBuckle(b, f, 0, 0, 0.001, w, h, { t: 0.0042 });
    return;
  }
  if (kind === 'hook') {
    // The US web belt's fitting: a T on one end through the loop of the other.
    b.strap([f.point(-w / 2, 0, 0.0008), f.point(-w * 0.12, 0, 0.0016)], h * 0.92, 0.0026, () => f.dir(0, 0, 1));
    b.strap([f.point(w * 0.12, 0, 0.0008), f.point(w / 2, 0, 0.0008)], h * 0.92, 0.0026, () => f.dir(0, 0, 1));
    f.cyl(b, [-w * 0.16, -h * 0.4, 0.004], [-w * 0.16, h * 0.4, 0.004], 0.0021, 0.0021, { seg: 6 });
    f.cyl(b, [w * 0.13, -h * 0.4, 0.004], [w * 0.13, h * 0.4, 0.004], 0.0021, 0.0021, { seg: 6 });
    f.box(b, 0, 0, 0.0048, w * 0.42, h * 0.3, 0.0022, { r: 0.001 });
    return;
  }
  // A plate pressed from sheet, its edge turned back.
  filled(b, f, { y: h / 2, w, h, d: 0.0045, r: 0.004, rt: 0.0022, rb: 0.0022, bulge: 0.0012 });
  const z = 0.0052;
  if (kind === 'eagle') {
    // The roundel: a rope rim round the eagle.
    const ring = [];
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * 2 * PI;
      ring.push({ c: f.point(Math.cos(a) * 0.0195, Math.sin(a) * 0.0195, z), rx: 0.0013, rz: 0.0013 });
    }
    b.tube(ring, { seg: 4, side: f.dir(0, 0, 1).toArray() });
    b.paint(new THREE.Color(color).multiplyScalar(1.35));
    for (const d of [-1, 1]) f.box(b, d * 0.0072, 0.003, z + 0.0006, 0.0125, 0.0058, 0.0016, { r: 0.0012, rot: [0, 0, d * 0.32] });
    f.ell(b, 0, -0.0005, z + 0.0004, 0.0035, 0.0085, 0.0016, { nu: 6, nv: 3 });
  } else if (kind === 'star') {
    b.paint(new THREE.Color(color).multiplyScalar(0.6));
    starDecal(b, f.point(0, 0, z + 0.0007), f.dir(0, 0, 1), h * 0.86);
    b.paint(new THREE.Color(color).multiplyScalar(1.25));
    starDecal(b, f.point(0, 0, z + 0.0014), f.dir(0, 0, 1), h * 0.74);
  }
}

// US M1910 canteen in its cover (khaki duck, two flaps over the shoulders of
// the bottle, each on a lift-the-dot) on the M1910 hanger; 0.95 l aluminum
// canteen with nested cup, 19 x 14 x 8 cm in the cover.
export function canteenUS(b, f, st, lod) {
  b.bones(rigidAt(f));
  const cloth = st.canteen ?? 0x857a58;
  b.material(CELL.duck);
  b.paint(cloth);
  b.part();
  if (lod === 2) return farBag(b, f, { y: -0.005, w: 0.15, h: 0.2, d: 0.082 });
  filled(b, f, { y: -0.012, w: 0.145, h: 0.182, d: 0.07, r: 0.034, rt: 0.03, rb: 0.03, bulge: 0.009, taper: 0.06, round: true, lod });
  if (lod) return;
  // The flaps, meeting in the middle, bound with tape.
  for (const s of [-1, 1]) {
    b.part();
    flapOver(b, f, { x: s * 0.035, y: -0.013, w: 0.062, d: 0.074, fh: 0.062, r: 0.02, bulge: 0.003, side: 0.7 });
    b.material(CELL.metal);
    b.paint(0x4c4a42);
    button(b, f, s * 0.033, -0.064, 0.0805, 0.0058, { h: 0.003, seg: 7, dish: 0.8 });
    b.material(CELL.duck);
    b.paint(cloth);
  }
  // The cap (black plastic) between them, and the wire hanger in the belt.
  b.material(CELL.paint, 0.2);
  b.paint(0x1d1c1a);
  b.part();
  f.cyl(b, [0, -0.02, 0.036], [0, 0.006, 0.036], 0.0165, 0.0155, { seg: 10 });
  b.material(CELL.metal);
  b.paint(0x3e3d38);
  for (const s of [-1, 1]) f.box(b, s * 0.014, 0.002, 0.007, 0.004, 0.03, 0.003, { r: 0.001 });
}

// German M31 Feldflasche: aluminum bottle in a brown felt cover with a leather
// strap, black-painted cup on top. ~0.8 l, 22 cm with the cup, 12 x 7 cm.
export function canteenGE(b, f, st, lod) {
  b.bones(rigidAt(f));
  b.material(CELL.wool);
  b.paint(st.felt ?? 0x5e4632);
  b.part();
  if (lod === 2) return farBag(b, f, { y: -0.005, w: 0.125, h: 0.2, d: 0.075 });
  filled(b, f, { y: -0.03, w: 0.12, h: 0.165, d: 0.06, r: 0.03, rt: 0.034, rb: 0.026, bulge: 0.01, round: true, lod });
  // The cup over the neck: oval, tapering up, with a turned rim.
  b.material(CELL.paint, 0.15);
  b.paint(0x1e1d1b);
  b.part();
  const o = f.dir(0, 0, 1).toArray();
  b.tube(
    [
      { c: f.point(0, -0.052, 0.034), rx: 0.0335, rz: 0.05, side: o },
      { c: f.point(0, -0.047, 0.034), rx: 0.0335, rz: 0.05, side: o },
      { c: f.point(0, -0.044, 0.034), rx: 0.031, rz: 0.0475, side: o },
      { c: f.point(0, -0.002, 0.034), rx: 0.027, rz: 0.042, side: o },
      { c: f.point(0, 0.002, 0.034), rx: 0.022, rz: 0.037, side: o },
      { c: f.point(0, 0.002, 0.034), rx: 0.0002, rz: 0.0002, side: o },
    ],
    { seg: lod ? 6 : 12 },
  );
  if (lod) return;
  // Its strap: up the front and over the cup, a buckle, and a snap hook.
  const out = f.dir(0, 0, 1),
    up = f.dir(0, 1, 0);
  b.material(CELL.leather);
  b.paint(st.leather ?? 0x1e1b18);
  b.part();
  b.strap([f.point(0, -0.19, 0.056), f.point(0, -0.15, 0.0715), f.point(0, -0.1, 0.072), f.point(0, -0.06, 0.071), f.point(0, -0.03, 0.0665), f.point(0, -0.002, 0.062), f.point(0, 0.005, 0.045), f.point(0, 0.006, 0.014)], 0.016, 0.0026, (p, k) => (k < 6 ? out : up));
  b.material(CELL.metal);
  b.paint(0x5a5a54);
  wireBuckle(b, f, 0, -0.085, 0.0745, 0.024, 0.018, { t: 0.0026 });
}

// Soviet canteen (glass or aluminum, 0.75 l) in a khaki cloth cover: round
// shouldered, the neck standing out of the cover with its stopper, a cloth
// loop to the belt and a button closing the cover.
export function canteenSU(b, f, st, lod) {
  b.bones(rigidAt(f));
  const cloth = st.canteen ?? 0x6e6a4c;
  b.material(CELL.duck);
  b.paint(cloth);
  b.part();
  if (lod === 2) return farBag(b, f, { y: -0.02, w: 0.132, h: 0.18, d: 0.075 });
  filled(b, f, { y: -0.028, w: 0.124, h: 0.165, d: 0.058, r: 0.03, rt: 0.042, rb: 0.03, bulge: 0.012, round: true, lod });
  if (lod) return;
  b.part();
  const out = f.dir(0, 0, 1);
  b.strap([f.point(-0.028, 0.02, 0.006), f.point(-0.028, -0.02, 0.03), f.point(-0.028, -0.05, 0.062), f.point(-0.028, -0.09, 0.0695)], 0.024, 0.0026, () => out);
  b.strap([f.point(0.028, 0.02, 0.006), f.point(0.028, -0.02, 0.03), f.point(0.028, -0.05, 0.062), f.point(0.028, -0.09, 0.0695)], 0.024, 0.0026, () => out);
  b.material(CELL.paint, 0.2);
  b.paint(0x2e2b22);
  for (const s of [-1, 1]) button(b, f, s * 0.028, -0.08, 0.072, 0.0062, { seg: 7 });
  b.material(CELL.metal);
  b.paint(0x6d6b62);
  f.cyl(b, [0, -0.036, 0.034], [0, 0.0, 0.034], 0.0135, 0.0125, { seg: 9 });
  b.paint(0x4e4b42);
  f.cyl(b, [0, -0.006, 0.034], [0, 0.012, 0.034], 0.0155, 0.015, { seg: 9 });
}

// US first aid pouch (M1942): 11 x 9 x 4.5 cm with a lift-the-dot flap.
export function firstAidUS(b, f, st, lod) {
  pouch(b, f, { w: 0.095, h: 0.108, d: 0.036, flap: 0.46, color: st.web, lod, r: 0.012, bulge: 0.007, shape: 'point' });
}

// The blade of an entrenching tool, or the cover it is carried in, flat against
// the body: square across the top, drawn in to its point below, its face bowed
// out a little with the rib of the handle's socket down the middle. The frame
// is at the top of the blade (X across, Y up, Z out from the body).
//   w, h: width and height (m); t: thickness; back: how far it stands off;
//   v0: how far down the sides run straight (0..1); tip: the width at the
//   point, as a share of w; pw: 1 straight sides to the point, 2 rounded;
//   dish, rib: how far the face and the rib stand out; uv: a painted rectangle
//   to lay it in (its sides on the blade's edges, its bottom at the point).
function spadeBlade(b, f, { w, h, t = 0.014, back = 0.004, v0 = 0.45, tip = 0.12, pw = 2, dish = 0.005, rib = 0.005, lod = 0, uv = null }) {
  const nu = lod ? 8 : 20,
    nv = lod ? 4 : 10;
  const us = [],
    vs = [0, 0.004];
  for (let i = 0; i <= nu; i++) us.push((i / nu) * 2 * PI);
  for (let j = 1; j < nv; j++) vs.push(j / nv);
  vs.push(0.996, 1);
  const se = (c, e) => Math.sign(c) * Math.pow(Math.abs(c), e);
  const p = new THREE.Vector3();
  b.part();
  b.grid(
    us,
    vs,
    (a, v, o) => {
      const s = Math.max(0, (v - v0) / (1 - v0));
      const end = v <= 0 || v >= 1 ? 0.02 : 1;
      const hw = (w / 2) * lerp(1, tip, Math.pow(s, pw));
      const sn = Math.sin(a);
      const k = se(Math.cos(a), 0.4);
      const x = hw * k * end;
      let z = t / 2 + (t / 2) * se(sn, 0.5) * end;
      if (sn > 0) z += (dish * (1 - k * k) * (1 - 0.6 * s) + rib * Math.exp(-((x / 0.013) ** 2)) * (1 - smooth01(0.15, 0.7, v))) * sn * end;
      o.copy(f.point(x, -h * v, back + z, p));
    },
    {
      center: f.point(0, -h * 0.5, back + t / 2),
      wrapU: true,
      thin: !lod,
      uv: uv ? (i, j) => [lerp(uv[0], uv[2], 0.5 + 0.5 * se(Math.cos(us[i]), 0.4)), lerp(uv[1], uv[3], vs[j])] : null,
    },
  );
}

// US M1910 entrenching shovel, T handle up, the bare steel blade hanging
// below it, held to the pack or belt by a web strap across it. (The real one
// rode in a canvas cover; the game shows the blade so it reads as a shovel.)
// Frame: where the handle crosses the top of the pack or the belt.
//   lean: how much nearer the body the handle's top is than its foot (m): on a
//   pack, which falls away from him where it is fullest.
export function shovelUS(b, f, st, lod, lean = 0) {
  b.bones(rigidAt(f));
  const w = 0.165,
    h = 0.215;
  const fc = f.sub(0, -0.035, 0.004);
  // (Olive drab paint worn down to steel, with a dull shine.)
  b.material(CELL.paint, 0.45);
  b.paint(0x55574b);
  spadeBlade(b, fc, { w, h, t: 0.007, v0: 0.4, tip: 0.16, pw: 2, dish: 0.008, rib: 0.006, lod });
  if (lod) return;
  const out = f.dir(0, 0, 1);
  b.material(CELL.webbing);
  b.paint(st.web);
  b.part();
  b.strap([fc.point(-w / 2 + 0.001, -h * 0.3, 0.012), fc.point(-w * 0.22, -h * 0.3, 0.018), fc.point(0, -h * 0.3, 0.0225), fc.point(w * 0.22, -h * 0.3, 0.018), fc.point(w / 2 - 0.001, -h * 0.3, 0.012)], 0.022, 0.0025, () => out);
  b.material(CELL.metal);
  b.paint(0x33312b);
  fc.box(b, w * 0.24, -h * 0.3, 0.0205, 0.012, 0.026, 0.003, { r: 0.001 });
  // The T handle sticking up (wood, OD painted).
  b.material(CELL.paint);
  b.paint(0x3c3a2a);
  b.part();
  f.cyl(b, [0, -0.04, 0.017], [0, 0.15, 0.017 - lean], 0.0135, 0.0145, { seg: 8 });
  f.cyl(b, [-0.045, 0.158, 0.017 - lean], [0.045, 0.158, 0.017 - lean], 0.014, 0.014, { seg: 8 });
  b.material(CELL.paint, 0.4);
  b.paint(0x4a4c42);
  f.cyl(b, [0, -0.06, 0.016], [0, -0.02, 0.017], 0.018, 0.016, { seg: 8 });
}
// German short spade, blade down; ~55 cm overall. Its carrier is a leather
// frame round the edges of the blade with a strap across, so the square steel
// blade shows.
export function spadeGE(b, f, st, lod) {
  b.bones(rigidAt(f));
  const w = 0.15,
    h = 0.185;
  // (Out from the hip, clear of the tunic's skirt, in line with the handle.)
  const fb = f.sub(0, -0.005, 0.02);
  // (Black paint worn down to grey steel, with a dull shine: it must not read as more leather.)
  b.material(CELL.paint, 0.45);
  b.paint(0x54564f);
  spadeBlade(b, fb, { w, h, t: 0.008, v0: 0.8, tip: 0.8, pw: 2, dish: 0.006, rib: 0.004, lod });
  if (lod) return;
  // The leather frame: down each side, round the bottom, a band across the
  // top and a strap across the middle with its stud.
  const out = f.dir(0, 0, 1);
  const zE = 0.004 + 0.008 + 0.0005;
  b.material(CELL.leather);
  b.paint(st.leather);
  b.part();
  for (const sd of [-1, 1]) b.strap([fb.point(sd * (w / 2 - 0.009), 0.004, zE), fb.point(sd * (w / 2 - 0.009), -h * 0.78, zE), fb.point(sd * (w / 2 - 0.016), -h + 0.012, zE)], 0.02, 0.003, () => out);
  b.strap([fb.point(-w / 2 + 0.012, -h + 0.01, zE + 0.001), fb.point(0, -h + 0.008, zE + 0.0025), fb.point(w / 2 - 0.012, -h + 0.01, zE + 0.001)], 0.02, 0.003, () => out);
  b.strap([fb.point(-w / 2 + 0.002, -0.012, zE + 0.001), fb.point(0, -0.012, zE + 0.0075), fb.point(w / 2 - 0.002, -0.012, zE + 0.001)], 0.026, 0.003, () => out);
  b.strap([fb.point(-w / 2 + 0.002, -h * 0.5, zE + 0.001), fb.point(-w * 0.22, -h * 0.5, zE + 0.005), fb.point(0, -h * 0.5, zE + 0.0065), fb.point(w * 0.22, -h * 0.5, zE + 0.005), fb.point(w / 2 - 0.002, -h * 0.5, zE + 0.001)], 0.018, 0.003, () => out);
  b.material(CELL.metal);
  b.paint(0x55554e);
  fb.cyl(b, [w * 0.2, -h * 0.5, zE + 0.008], [w * 0.2, -h * 0.5, zE + 0.0105], 0.0045, 0.004, { seg: 6 });
  // Wooden handle up to the belt.
  b.material(CELL.paint);
  b.paint(0x5a4630);
  f.cyl(b, [0, -0.0, 0.025], [0, 0.17, 0.03], 0.015, 0.016, { seg: 8 });
  b.material(CELL.leather);
  b.paint(st.leather);
  f.box(b, 0, 0.015, 0.03, 0.03, 0.04, 0.03, { r: 0.006 });
}
// Soviet MPL-50 small infantry shovel, blade down: the bare five-sided steel
// blade with a strap buttoned across it and the steel collar that holds the
// handle. (The real one rode in a canvas cover; the game shows the blade so it
// reads as a shovel.)
export function shovelSU(b, f, st, lod) {
  // (Clear of the tunic's skirt, which flares out below the belt.)
  f = f.sub(0, 0, 0.012);
  b.bones(rigidAt(f));
  const w = 0.15,
    h = 0.19;
  const fb = f.sub(0, -0.025, 0.024);
  // (Dark paint worn down to steel, with a dull shine.)
  b.material(CELL.paint, 0.45);
  b.paint(0x54564f);
  spadeBlade(b, fb, { w, h, t: 0.007, v0: 0.5, tip: 0.1, pw: 1.25, dish: 0.007, rib: 0.006, lod });
  if (lod) return;
  const out = f.dir(0, 0, 1);
  b.material(CELL.webbing);
  b.paint(new THREE.Color(st.pouchCloth ?? 0x6e6648).multiplyScalar(0.8));
  b.part();
  b.strap([fb.point(-w / 2 + 0.001, -h * 0.3, 0.012), fb.point(-w * 0.2, -h * 0.3, 0.017), fb.point(0, -h * 0.3, 0.0215), fb.point(w * 0.2, -h * 0.3, 0.017), fb.point(w / 2 - 0.001, -h * 0.3, 0.012)], 0.02, 0.0025, () => out);
  b.material(CELL.metal);
  b.paint(0x4c4a40);
  fb.cyl(b, [w * 0.24, -h * 0.3, 0.0185], [w * 0.24, -h * 0.3, 0.021], 0.005, 0.0045, { seg: 6 });
  // The collar that holds the handle, and the handle.
  b.material(CELL.paint, 0.4);
  b.paint(0x484a44);
  b.part();
  f.cyl(b, [0, -0.035, 0.03], [0, 0.03, 0.03], 0.0175, 0.016, { seg: 8 });
  b.material(CELL.paint);
  b.paint(0x6a5238);
  f.cyl(b, [0, -0.02, 0.03], [0.0, 0.2, 0.034], 0.014, 0.015, { seg: 8 });
}

// Bayonet in its scabbard hanging along the hip (frame: top of the frog).
export function bayonet(b, f, { len = 0.3, color = 0x23231f, grip = 0x3a2a1a, lod = 0, tilt = 0.12, frog = null } = {}) {
  b.bones(rigidAt(f));
  const g = f.sub(0, 0, 0.01, 0, 0, tilt);
  if (frog !== null) {
    b.material(CELL.leather);
    b.paint(frog);
    b.part();
    g.box(b, 0, -0.04, 0.0, 0.035, 0.08, 0.012, { r: 0.004 });
  }
  // The scabbard: an oval steel or fibre sheath, narrowing to its ball tip.
  b.material(CELL.paint, 0.2);
  b.paint(color);
  b.part();
  const o = g.dir(1, 0, 0).toArray();
  b.tube(
    [
      { c: g.point(0, 0, 0.012), rx: 0.0165, rz: 0.0095, side: o },
      { c: g.point(0, -0.012, 0.012), rx: 0.0165, rz: 0.0095, side: o },
      { c: g.point(0, -0.016, 0.012), rx: 0.015, rz: 0.0082, side: o },
      { c: g.point(0, -len * 0.7, 0.012), rx: 0.0135, rz: 0.0076, side: o },
      { c: g.point(0, -len, 0.012), rx: 0.0095, rz: 0.0062, side: o },
    ],
    { seg: lod ? 5 : 8, capEnd: 0.7 },
  );
  if (lod) return;
  // Hilt sticking out of the top: two wood or plastic scales with rivets, the
  // guard, the pommel.
  b.material(CELL.leather);
  b.paint(grip);
  b.part();
  b.tube(
    [
      { c: g.point(0, 0.01, 0.012), rx: 0.0115, rz: 0.0098, side: o },
      { c: g.point(0, 0.05, 0.012), rx: 0.0125, rz: 0.0105, side: o },
      { c: g.point(0, 0.088, 0.012), rx: 0.0115, rz: 0.0095, side: o },
    ],
    { seg: 8 },
  );
  b.material(CELL.metal);
  b.paint(0x4a4a44);
  g.box(b, 0, 0.004, 0.012, 0.048, 0.007, 0.017, { r: 0.002 });
  g.box(b, 0.002, 0.099, 0.012, 0.028, 0.022, 0.018, { r: 0.005 });
  for (const y of [0.03, 0.068]) button(b, g, 0, y, 0.0215, 0.0032, { h: 0.0016, seg: 6, dome: true });
}

// German M31 Brotbeutel: canvas bag 27 x 25 x 8 cm, its large flap held down by
// two leather straps, hung from the belt by two loops and a hook. Its frame
// holds: what hangs on the bag (bottle, mess tin) moves with it.
export function breadBag(b, f, st, lod) {
  b.bones(rigidAt(f));
  b.material(CELL.duck);
  b.paint(st.bag);
  b.part();
  if (lod === 2) return farBag(b, f, { y: -0.012, w: 0.262, h: 0.222, d: 0.07 });
  filled(b, f, { y: -0.012, w: 0.255, h: 0.215, d: 0.05, r: 0.028, rt: 0.02, rb: 0.03, bulge: 0.016, taper: -0.05, round: true, lod, from: lod ? 0 : 0.05 });
  if (lod) return;
  b.part();
  flapOver(b, f, { y: -0.008, w: 0.257, d: 0.052, fh: 0.165, r: 0.03, bulge: 0.014, side: 0.8 });
  const out = f.dir(0, 0, 1);
  for (const s of [-1, 1]) {
    b.material(CELL.leather);
    b.paint(st.leather);
    b.part();
    b.strap([f.point(s * 0.075, -0.118, 0.0655), f.point(s * 0.075, -0.16, 0.066), f.point(s * 0.075, -0.196, 0.0665)], 0.016, 0.0028, () => out);
    b.material(CELL.metal);
    b.paint(0x5a5a52);
    wireBuckle(b, f, s * 0.075, -0.15, 0.0685, 0.024, 0.016, { t: 0.0024 });
    // The loop over the belt, buttoned at the back.
    b.material(CELL.duck);
    b.paint(st.bag);
    b.part();
    b.strap([f.point(s * 0.085, 0.045, 0.001), f.point(s * 0.085, 0.02, 0.008), f.point(s * 0.085, -0.008, 0.016), f.point(s * 0.085, -0.03, 0.05)], 0.026, 0.0028, () => out);
  }
}

// German M38 gas mask can: fluted steel cylinder 27 cm x 11 cm on its strap.
export function gasMaskCan(b, f, st, lod, { cape = true } = {}) {
  b.bones(rigidAt(f));
  b.material(CELL.paint);
  b.paint(st.can);
  b.part();
  const axis = f.dir(-0.25, -0.96, 0.0).normalize();
  const p = f.point(0, -0.13, 0.065);
  const a = p.clone().addScaledVector(axis, -0.135),
    c = p.clone().addScaledVector(axis, 0.135);
  const rings = [];
  const n = lod ? 3 : 10;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const rib = !lod && i % 2 === 1 && i > 2 && i < n - 1 ? 0.0035 : 0;
    rings.push({ c: a.clone().lerp(c, t), rx: 0.054 + rib, rz: 0.054 + rib });
  }
  // (Darker in the flutes between the ribs.)
  b.tube(rings, { seg: lod ? 6 : 14, capStart: 0.12, capEnd: 0.12, side: [1, 0, 0], shade: lod ? null : (k, an, r) => (r.rx > 0.055 ? 1.12 : 0.78) });
  if (lod) return;
  // Lid band and clasp.
  b.part();
  b.tube([{ c: a.clone().addScaledVector(axis, 0.03), rx: 0.0575, rz: 0.0575 }, { c: a.clone().addScaledVector(axis, 0.045), rx: 0.0575, rz: 0.0575 }], { seg: 14 });
  b.material(CELL.metal);
  b.paint(0x4a4c44);
  b.box(a.clone().addScaledVector(axis, 0.042).addScaledVector(f.dir(1, 0, 0.35).normalize(), 0.058), [0.008, 0.045, 0.016], { r: 0.002, quat: f.q });
  if (cape) {
    // Gas cape bag strapped to the can (rubberized cloth, darker).
    b.material(CELL.duck);
    b.paint(new THREE.Color(st.can).multiplyScalar(0.8));
    b.part();
    const cf = new Frame(p.clone().addScaledVector(f.dir(0, 0, 1), 0.046).addScaledVector(axis, -0.085), f.q.clone().premultiply(new THREE.Quaternion().setFromUnitVectors(V(0, -1, 0), axis)));
    filled(b, cf, { w: 0.105, h: 0.17, d: 0.026, r: 0.014, rt: 0.01, rb: 0.012, bulge: 0.008 });
    b.part();
    flapOver(b, cf, { w: 0.105, d: 0.028, fh: 0.062, r: 0.014, bulge: 0.006 });
    b.material(CELL.leather);
    b.paint(0x1e1b18);
    for (const e of [-0.035, 0.09]) {
      b.part();
      const q = p.clone().addScaledVector(axis, e);
      b.tube([{ c: q.clone().addScaledVector(axis, -0.007), rx: 0.0595, rz: 0.082 }, { c: q.clone().addScaledVector(axis, 0.007), rx: 0.0595, rz: 0.082 }].map((r) => ({ ...r, c: r.c.addScaledVector(f.dir(0, 0, 1), 0.02), side: f.dir(1, 0, 0).toArray() })), { seg: 14 });
    }
  }
}

// German M31 mess tin (field grey painted aluminum, kidney shaped, its lid
// down a third of the front, held shut by a strap), 17 cm wide, 14 high; the
// Soviet pot of 1938 is a copy of it.
export function messTin(b, f, st, lod) {
  b.bones(rigidAt(f));
  const paint = st.messTin ?? 0x4e5246;
  b.material(CELL.paint, 0.2);
  b.paint(paint);
  b.part();
  if (lod === 2) return f.box(b, 0, -0.08, 0.055, 0.17, 0.14, 0.1);
  filled(b, f, { y: -0.012, w: 0.158, h: 0.142, d: 0.078, r: 0.05, rt: 0.008, rb: 0.012, bulge: 0.006, taper: 0.03, round: true, lod, from: lod ? 0 : 0.045 });
  if (lod) return;
  // The lid: a little wider, with a rolled edge.
  b.part();
  filled(b, f, { y: -0.008, w: 0.166, h: 0.058, d: 0.083, r: 0.052, rt: 0.012, rb: 0.0015, bulge: 0.006, round: true });
  b.material(CELL.leather);
  b.paint(st.leather);
  b.part();
  const out = f.dir(0, 0, 1),
    up = f.dir(0, 1, 0);
  b.strap([f.point(0, -0.156, 0.05), f.point(0, -0.15, 0.081), f.point(0, -0.08, 0.0865), f.point(0, -0.02, 0.0905), f.point(0, -0.006, 0.075), f.point(0, -0.006, 0.02)], 0.016, 0.0026, (p, k) => (k < 4 ? out : up));
  b.material(CELL.metal);
  b.paint(0x5a5a54);
  wireBuckle(b, f, 0, -0.06, 0.0915, 0.024, 0.018, { t: 0.0025 });
}

// A soft cloth bag lying against the back: full and sagging toward the bottom,
// flat where it rests on the back, its cloth creased. The frame is on the
// upper back facing backward (X to the wearer's right, Y up, Z out of the
// back); the bag hangs from the frame's origin down.
//   w, h, d: width, height and depth (m); neck: the width of its top as a
//   share of w (a drawstring sack's gathered mouth; 1 for a pack with a flat
//   top); boxy: 0 a pillow .. 1 square corners; sag: how much fuller the
//   bottom is than the top; lean: how far the top stands off the back less
//   than the bottom (m); seed: crease variation; skin: 'pack' or 'sack' to
//   lay it in that painted cloth (set the material to CELL.pack or CELL.sack).
export function softBag(b, f, { w, h, d, neck = 1, boxy = 0.4, sag = 0.35, seed = 1, lod = 0, creases = 1, skin = null } = {}) {
  const nu = lod ? 8 : 22,
    nv = lod ? 5 : 14;
  const us = [],
    vs = [];
  for (let i = 0; i <= nu; i++) us.push((i / nu) * 2 * PI);
  for (let j = 0; j <= nv; j++) vs.push(j / nv);
  const e = lerp(0.95, 0.42, boxy); // superellipse exponent of the cross-section
  const se = (c) => Math.sign(c) * Math.pow(Math.abs(c), e);
  const p = new THREE.Vector3();
  b.part();
  b.grid(
    us,
    vs,
    (a, v, o) => {
      // Closed at the top (to the neck's width) and rounded under at the bottom.
      const topIn = lerp(neck, 1, smooth01(0, neck < 1 ? 0.42 : 0.12, v)) * (neck < 1 ? 1 : lerp(0.86, 1, smooth01(0, 0.1, v)));
      const under = Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (v - 0.8) / 0.2), 2.4)));
      const cap = v <= 0 ? (neck < 1 ? 1 : 0.02) : 1;
      const hw = (w / 2) * topIn * lerp(0.55, 1, under) * (v >= 1 ? 0.02 : 1) * cap;
      const full = lerp(1 - sag, 1, smooth01(0.05, 0.7, v));
      const dd = d * full * lerp(0.35, 1, under) * (neck < 1 ? lerp(0.5, 1, smooth01(0, 0.35, v)) : 1) * (v >= 1 ? 0.02 : 1) * cap;
      const c = Math.cos(a),
        sn = Math.sin(a);
      let x = hw * se(c);
      // Against the back the cloth lies nearly flat; outward it bellies.
      let z = sn < 0 ? dd * 0.5 * (1 + se(sn) * 0.82) : dd * 0.5 * (1 + se(sn));
      if (creases && !lod) {
        const outer = Math.max(0, sn);
        // Gathers running down from a drawn mouth; slack creases across the belly.
        const g = neck < 1 ? (1 - smooth01(0.05, 0.5, v)) * 0.007 * foldWave(a * 7 + seed) : 0;
        const k = 0.0045 * outer * foldWave(v * 17 + noise1(a * 2.2, seed) * 4 + seed) * smooth01(0, 0.15, v) * (1 - smooth01(0.85, 1, v));
        const r = 1 + (g + k * creases) / Math.max(0.03, Math.hypot(x, z - dd * 0.5));
        x *= r;
        z = dd * 0.5 + (z - dd * 0.5) * r;
      }
      o.copy(f.point(x, -h * v, Math.max(0, z), p));
    },
    {
      center: f.point(0, -h * 0.55, d * 0.5),
      wrapU: true,
      thin: !lod && { gap: 0.06 },
      // Unrolled into its painted cloth: from the middle of the wearer's left
      // side round the outside to the middle of his right (the half against
      // his back, never seen, gets the same cloth mirrored).
      uv: skin
        ? (i, j, ua, va) => {
            const half = nu / 2;
            let U = i <= half ? 1 - ua[i] / ua[half] : (ua[i] - ua[half]) / (ua[nu] - ua[half]);
            if (skin === 'pack') {
              // (The side panels to their painted width, whatever the pack's depth.)
              const g = Math.min(0.3, (d * 0.5) / (w + d));
              const e = Math.min(U, 1 - U);
              const m = e < g ? (e / g) * PACK_SIDE : PACK_SIDE + ((e - g) / (0.5 - g)) * (0.5 - PACK_SIDE);
              U = U < 0.5 ? m : 1 - m;
            }
            const r = skin === 'pack' ? PACK_UV.body : PACK_UV.sack;
            return [lerp(r[0], r[2], U), lerp(r[1], r[3], va[j] / va[nv])];
          }
        : null,
    },
  );
}

// Lays every point added since `from` into a painted rectangle [u0, v0, u1,
// v1] by where it is on a frame: across its width w (centered), and from y0
// (the rectangle's top) to y1 (its bottom).
export function layFlat(b, from, f, w, y0, y1, r) {
  const qi = f.q.clone().invert();
  const p = new THREE.Vector3();
  const c01 = (x) => Math.min(1, Math.max(0, x));
  for (let k = from; k < b.count; k++) {
    p.set(b.pos[k * 3], b.pos[k * 3 + 1], b.pos[k * 3 + 2]).sub(f.p).applyQuaternion(qi);
    b.uv[k * 2] = lerp(r[0], r[2], c01(p.x / w + 0.5));
    b.uv[k * 2 + 1] = lerp(r[1], r[3], c01((p.y - y0) / (y1 - y0)));
  }
}

// Pack on the back (US M1928 haversack rolled, musette bag). The frame is on
// the upper back facing backward. In plain canvas (the default) it is laid in
// the painted pack cloth: seams, stitching, a bound flap (stencil: with "U.S."
// on it), stains and wear.
export function backpack(b, f, { w, h, d, color, cell = CELL.duck, lod = 0, round = 0.04, flap = true, straps = null, strapColor = null, seed = 1, stencil = true } = {}) {
  const painted = cell === CELL.duck;
  b.bones(rigidAt(f));
  b.material(painted ? CELL.pack : cell);
  b.paint(color);
  softBag(b, f, { w, h, d, boxy: 0.62, sag: 0.22, seed, lod, skin: painted ? 'pack' : null });
  if (lod) return;
  const out = f.dir(0, 0, 1);
  // How far the bag stands out at a height (0 top .. 1 bottom), as softBag fills it.
  const depth = (t) => d * lerp(0.76, 1, Math.min(1, Math.max(0, (t - 0.07) / 0.62)));
  // (Over its rounded top first.)
  const over = (x, up) => [f.point(x, up, 0.22 * d), f.point(x, up - 0.003, 0.52 * d), f.point(x, up - 0.013, 0.7 * d + up)];
  if (flap) {
    // The flap over the top, down the outside to its edge two thirds of the way.
    b.part();
    const from = b.count;
    const n = 6;
    const path = over(0, 0.004);
    for (let i = 0; i <= n; i++) {
      const t = 0.075 + 0.545 * (i / n);
      path.push(f.point(0, -h * t, depth(t) + 0.004));
    }
    const top = f.dir(0, 1, 0.1).normalize(),
      edge = f.dir(0, 1, 1).normalize();
    b.strap(path, w * 0.93, 0.004, (p, k) => (k < 2 ? top : k === 2 ? edge : out));
    if (painted) layFlat(b, from, f, w * 0.93, -h * 0.02, -h * 0.62, stencil ? PACK_UV.flapUS : PACK_UV.flap);
    else b.recolor((x, y, z, nx, ny, nz, c) => c.multiplyScalar(0.94), from);
  }
  if (straps) {
    // Two straps over the flap, down to their buckles on the tabs below it,
    // the free ends hanging past the buckles.
    for (const x of straps) {
      b.bones(rigidAt(f));
      b.material(CELL.webbing);
      b.paint(strapColor ?? color);
      b.part();
      b.strap([...over(x, 0.0085), ...[0.09, 0.2, 0.36, 0.52].map((t) => f.point(x, -h * t, depth(t) + 0.0095)), f.point(x, -h * 0.66, d + 0.0095), f.point(x, -h * 0.76, d + 0.007), f.point(x, -h * 0.84, d + 0.0045)], 0.022, 0.003, (p, k) => (k < 2 ? f.dir(0, 1, 0.1) : k === 2 ? f.dir(0, 0.7, 0.7) : out));
      // (The end, turned back through the buckle and tipped with brass.)
      b.strap([f.point(x + 0.002, -h * 0.74, d + 0.0105), f.point(x + 0.004, -h * 0.8, d + 0.0115), f.point(x + 0.005, -h * 0.855, d + 0.009)], 0.02, 0.0025, () => out);
      b.material(CELL.metal);
      b.paint(0x6f6240);
      f.box(b, x + 0.005, -h * 0.855 - 0.004, d + 0.0105, 0.021, 0.011, 0.0032, { r: 0.001 });
      buckle(b, f.sub(x, -h * 0.72, d + 0.0105), { w: 0.03, h: 0.02, frame: true, color: 0x33312b });
    }
    b.bones(rigidAt(f));
  }
}

// Soviet veshmeshok: a drawstring sack carried on the back, its mouth
// gathered and tied with the same strap that goes over the shoulders.
// g: the garment (for the straps to lie on).
export function veshmeshok(b, f, st, lod, g = null) {
  b.bones(rigidAt(f));
  b.material(CELL.sack);
  b.paint(st.bag);
  softBag(b, f.sub(0, -0.035, 0), { w: 0.31, h: 0.36, d: 0.14, neck: 0.3, boxy: 0.25, sag: 0.4, seed: 3, lod, skin: 'sack' });
  if (!lod) sackMouth(b, f, st);
  if (!g) return;
  // The straps: from the tied mouth over each shoulder, under the arm and
  // back to the sack's lower corners. (From a distance only what shows in front.)
  b.material(CELL.webbing);
  b.paint(new THREE.Color(st.bag).multiplyScalar(0.85));
  const yN = f.p.y - 0.04;
  for (const sd of [-1, 1]) {
    const cps = [
      { x: sd * 0.012, y: yN + 0.02, side: 1 },
      ...overShoulder(sd, 0.103, 0.09).reverse(),
      { x: sd * 0.122, y: 1.34, side: -1 },
      { t: sd > 0 ? -0.35 : PI + 0.35, y: 1.22 },
      { x: sd * 0.12, y: f.p.y - 0.33, side: 1 },
    ];
    if (lod) cps.pop();
    torsoStrap(b, g, cps, 0.028, 0.003, { out: 0.003, lod, flat: lod > 0 });
  }
}
function sackMouth(b, f, st) {
  // The tuft of the mouth above the tie, and the tie.
  b.material(CELL.duck);
  b.part();
  const o = f.dir(1, 0, 0).toArray();
  const ring = (y, rx, rz) => ({ c: f.point(0, y, 0.026), rx, rz, side: o });
  // (Gathered in folds, open at the top.)
  b.tube([ring(-0.05, 0.036, 0.02), ring(-0.036, 0.03, 0.018), ring(-0.016, 0.044, 0.024), ring(0.004, 0.05, 0.027), ring(0.002, 0.044, 0.021), ring(-0.02, 0.026, 0.012), ring(-0.02, 0.0004, 0.0004)], {
    seg: 16,
    disp: (k, a) => (k > 0 && k < 5 ? 0.003 * Math.sin(a * 8) : 0),
    shade: (k, a) => (k > 4 ? 0.35 : k === 0 ? 0.6 : 0.88 + 0.16 * Math.sin(a * 8)),
  });
  b.paint(new THREE.Color(st.bag).multiplyScalar(0.62));
  b.part();
  b.tube([ring(-0.044, 0.034, 0.021), ring(-0.042, 0.0375, 0.0245), ring(-0.03, 0.0375, 0.0245), ring(-0.028, 0.034, 0.021)], { seg: 14 });
}

// Cloth rolled up, along the middles of its rings ({ c, rx, rz, side }): the
// free edge of the cloth runs along it, a dark line over a step, with a layer
// showing under it; it is uneven to the hand, and drawn in where it is tied
// (ties: at which rings). At its ends the layers show as a coil.
function clothRoll(b, rings, { seg, ties = [], lod = 0 }) {
  if (lod) return b.tube(rings, { seg, capStart: 0.4, capEnd: 0.4 });
  const n = rings.length;
  const end = (at, next) => {
    const out = at.c.clone().sub(next.c).normalize();
    const ring = (k, up) => ({ ...at, c: at.c.clone().addScaledVector(out, up), rx: at.rx * k, rz: at.rz * k });
    return [ring(0.86, 0.007), ring(0.56, 0.009), ring(0.5, 0.001), ring(0.004, 0.006)];
  };
  const all = [...end(rings[0], rings[1]).reverse(), ...rings, ...end(rings[n - 1], rings[n - 2])];
  const drawn = (k) => {
    let d = 0;
    for (const t of ties) d = Math.max(d, 1 - Math.abs(k - t) / 1.6);
    return d;
  };
  // How far round from the free edge a place is (-PI .. PI): it wanders a little.
  const past = (k, a) => {
    const d = a - 0.75 - 0.22 * Math.sin(k * 0.7);
    return d - 2 * PI * Math.round(d / (2 * PI));
  };
  b.tube(all, {
    seg,
    disp: (i, a) => {
      const k = i - 4;
      if (k < 0 || k >= n) return 0;
      const d = past(k, a);
      return (d < 0 ? 0.0035 * Math.max(0, 1 + d / 2.4) : 0) + 0.0022 * Math.sin(k * 1.9 + a * 2) + 0.0014 * Math.sin(k * 3.7 - a * 3) - 0.007 * drawn(k);
    },
    shade: (i, a) => {
      const k = i - 4;
      if (k < 0 || k >= n) return i === 1 || i === n + 6 ? 0.4 : 0.85;
      const d = past(k, a);
      return (1 - 0.5 * Math.exp(-(((d - 0.2) / 0.26) ** 2)) - 0.22 * Math.exp(-(((Math.abs(d) - 2.1) / 0.25) ** 2))) * (0.93 + 0.08 * Math.sin(k * 1.9 + a * 2)) * (1 - 0.25 * drawn(k));
    },
  });
}

// Soviet skatka: the greatcoat rolled up and worn over the left shoulder, its
// two ends side by side at the right hip, tied together there. g: garment (to
// lie on).
export function skatka(b, g, st, lod) {
  const R = 0.048;
  const cps = [
    { t: -0.27, y: 1.0 },
    { t: -0.29, y: 1.08 },
    { x: 0.1, y: 1.17, side: -1 },
    { x: 0.02, y: 1.29, side: -1 },
    { x: -0.07, y: 1.4, side: -1 },
    { t: PI, y: 1.478 },
    { x: -0.07, y: 1.4, side: 1 },
    { x: 0.02, y: 1.29, side: 1 },
    { x: 0.1, y: 1.17, side: 1 },
    { t: 0.31, y: 1.08 },
    { t: 0.29, y: 0.99 },
  ];
  const path = torsoPath(g, cps, R * 0.85 + 0.008, lod ? 0.12 : 0.044);
  b.bones(torsoWeights);
  b.material(CELL.wool);
  b.paint(st.roll);
  b.part();
  const rings = path.map((q) => {
    const n = torsoNormal(q.t, q.y, new THREE.Vector3());
    return { c: q.p, rx: R * 0.85, rz: R, side: [n.x, n.y, n.z] };
  });
  const ties = [0.3, 0.7].map((k) => Math.floor(k * (path.length - 1)));
  clothRoll(b, rings, { seg: [12, 6, 5][lod], ties, lod });
  if (lod) return;
  b.material(CELL.leather);
  b.paint(st.rollTie ?? 0x3e3426);
  for (const i of ties) {
    const q = path[i];
    const n = torsoNormal(q.t, q.y, new THREE.Vector3());
    const nx = path[i + 1].p.clone().sub(q.p).normalize();
    b.part();
    b.tube(
      [
        { c: q.p.clone().addScaledVector(nx, -0.007), rx: R * 0.85 - 0.002, rz: R - 0.002, side: [n.x, n.y, n.z] },
        { c: q.p.clone().addScaledVector(nx, 0.007), rx: R * 0.85 - 0.002, rz: R - 0.002, side: [n.x, n.y, n.z] },
      ],
      { seg: 12 },
    );
  }
  // One strap round both ends.
  const [p0, p1] = [1, path.length - 2].map((i) => path[i].p);
  const c = p0.clone().add(p1).multiplyScalar(0.5),
    n = torsoNormal(0.01, 1.04, new THREE.Vector3());
  b.part();
  b.tube([-0.009, 0.009].map((y) => ({ c: c.clone().add(new THREE.Vector3(0, y, 0)), rx: R * 0.85 + 0.004, rz: p0.distanceTo(p1) / 2 + R + 0.003, side: [n.x, n.y, n.z] })), { seg: 16, exp: 3 });
}

// Cloth bandolier over one shoulder (US six-pocket M1 rifle bandolier) or a
// Fallschirmjäger 12-pocket bandolier around the neck (both ends at the front).
export function bandolier(b, g, st, { lod = 0, kind = 'US', color }) {
  const cps =
    kind === 'FJ'
      ? [
          { x: -0.11, y: 1.0, side: -1 },
          { x: -0.09, y: 1.2, side: -1 },
          ...roundNeck(0.068),
          { x: 0.09, y: 1.2, side: -1 },
          { x: 0.11, y: 1.0, side: -1 },
        ]
      : [
          ...overShoulder(-1, 0.09, 0.08).reverse(),
          { x: 0.05, y: 1.22, side: -1 },
          { x: 0.15, y: 1.06, side: -1 },
          { t: 0.4, y: 1.02 },
          { x: 0.05, y: 1.22, side: 1 },
          { x: -0.078, y: 1.42, side: 1 },
        ];
  b.material(CELL.cotton);
  b.paint(color);
  const path = torsoStrap(b, g, cps, 0.05, 0.004, { out: 0.006, lod });
  if (lod) return;
  // Pockets along the front run.
  const front = path.filter((q) => Math.sin(q.t) < -0.2 && q.y < 1.42 && q.y > 1.0);
  const nPk = kind === 'FJ' ? 12 : 4;
  for (let i = 0; i < nPk; i++) {
    const k = Math.floor(((i + 0.5) / nPk) * front.length);
    const q = front[k];
    if (!q) continue;
    // (Square on the strap, whichever way it runs there.)
    const f = torsoFrame(g, q.t, q.y, q.h + 0.009, { plumb: false }).hold();
    const run = front[Math.min(front.length - 1, k + 1)].p.clone().sub(front[Math.max(0, k - 1)].p);
    const across = run.dot(f.dir(1, 0, 0)),
      down = -run.dot(f.dir(0, 1, 0));
    const turn = Math.atan2(across * Math.sign(down || 1), Math.abs(down));
    const h = kind === 'FJ' ? 0.058 : 0.074;
    pouch(b, f.sub(0, 0, 0, 0, 0, turn).sub(0, h / 2, 0), { w: kind === 'FJ' ? 0.062 : 0.056, h, d: 0.014, flap: 0.42, color, cell: CELL.cotton, fastener: 'snap', lod, r: 0.007, bulge: 0.006 });
  }
}

// A bag slung at the hip from a strap over the other shoulder (the Soviet and
// US gas mask bags, which men kept for everything but the mask). theta: where
// round the hips it hangs (on the back half); y: its top; over: the shoulder
// the strap crosses, 1 right, -1 left (the bag hangs on the other side).
export function slungBag(b, g, { theta, y, w, h, d, color, strap = color, cell = CELL.duck, over = 1, lod = 0, flap = 0.45, fastener = 'button', r = 0.02, out = 0.012 }) {
  // (Not from far off: it is lost against the hip.)
  if (lod === 2) return null;
  const f = torsoFrame(g, theta, y, out);
  // A soft cloth bag, fuller at the bottom, with a flap buttoned over its top.
  b.bones(rigidAt(f));
  const painted = cell === CELL.duck;
  b.material(painted ? CELL.pack : cell);
  b.paint(color);
  softBag(b, f, { w, h, d, neck: 0.92, boxy: 0.5, sag: 0.3, seed: 5, lod, skin: painted ? 'pack' : null });
  if (!lod && flap) {
    b.part();
    if (!painted) b.paint(new THREE.Color(color).multiplyScalar(0.93));
    const from = b.count;
    f.box(b, 0, -h * flap * 0.5, d * 0.5 + 0.004, w * 0.97, h * flap, d + 0.006, { r: Math.min(r, d * 0.45), seg: [8, 3] });
    if (painted) layFlat(b, from, f, w * 0.97, 0, -h * flap, PACK_UV.flap);
    b.material(CELL.metal);
    b.paint(0x4c4a40);
    if (fastener === 'snap') f.cyl(b, [0, -h * flap + 0.012, d + 0.007], [0, -h * flap + 0.012, d + 0.0095], 0.005, 0.0045, { seg: 6 });
    else f.ell(b, 0, -h * flap + 0.012, d + 0.008, 0.007, 0.007, 0.003, { nu: 8, nv: 3 });
  }
  // The strap: up across the back, over the shoulder, down across the chest
  // and round the hip to the bag again.
  const xh = Math.cos(theta) * 0.13;
  b.material(CELL.webbing);
  b.paint(strap);
  torsoStrap(
    b,
    g,
    [
      { t: theta, y: y - 0.005 },
      { x: xh * 0.35 + over * 0.02, y: lerp(y, 1.44, 0.5), side: 1 },
      ...overShoulder(over, 0.092, 0.085).reverse(),
      { x: xh * 0.4, y: lerp(y, 1.43, 0.45), side: -1 },
      { x: xh * 0.95, y: y + 0.07, side: -1 },
      { t: over > 0 ? PI : 0, y: y + 0.025 },
      { t: theta + (over > 0 ? 0.3 : -0.3), y: y - 0.005 },
    ],
    0.032,
    0.003,
    { out: 0.007, lod },
  );
  return f;
}

// A blanket, raincoat or shelter half rolled and strapped in a horseshoe over
// a pack: up one side, over the top and down the other. f: the pack's frame
// (its top center on the back, Z out), which the roll lies against; w, h: the
// pack's size; r: the roll's radius.
export function packRoll(b, f, { w, h, r = 0.045, color, cell = CELL.wool, tie = 0x3a3226, lod = 0, drop = 0.78 }) {
  const X = w / 2 + r * 0.55,
    top = r * 0.75,
    bot = -h * drop,
    c = Math.min(0.075, X * 0.6);
  const pts = [];
  const legs = lod ? 2 : 5,
    arc = lod ? 2 : 6;
  for (let i = 0; i < legs; i++) pts.push([-X, lerp(bot, top - c, i / legs)]);
  for (let i = 0; i <= arc; i++) {
    const a = PI - (i / arc) * (PI / 2);
    pts.push([-X + c + Math.cos(a) * c, top - c + Math.sin(a) * c]);
  }
  for (let i = 0; i <= arc; i++) {
    const a = PI / 2 - (i / arc) * (PI / 2);
    pts.push([X - c + Math.cos(a) * c, top - c + Math.sin(a) * c]);
  }
  for (let i = 1; i <= legs; i++) pts.push([X, lerp(top - c, bot, i / legs)]);
  const side = f.dir(0, 0, 1);
  b.bones(rigidAt(f));
  b.material(cell);
  b.paint(color);
  b.part();
  const rings = pts.map(([x, y]) => ({ c: f.point(x, y, r * 0.9), rx: r, rz: r * 0.92, side: [side.x, side.y, side.z] }));
  const ties = [0.14, 0.5, 0.86].map((k) => Math.round(k * (rings.length - 1)));
  clothRoll(b, rings, { seg: lod ? 6 : 10, ties, lod });
  if (lod) return;
  // Three straps round it.
  b.material(CELL.leather);
  b.paint(tie);
  for (const i of ties) {
    const q = rings[i].c;
    const along = rings[Math.min(rings.length - 1, i + 1)].c.clone().sub(rings[Math.max(0, i - 1)].c).normalize();
    b.part();
    b.tube(
      [
        { c: q.clone().addScaledVector(along, -0.007), rx: r - 0.002, rz: r * 0.92 - 0.002, side: [side.x, side.y, side.z] },
        { c: q.clone().addScaledVector(along, 0.007), rx: r - 0.002, rz: r * 0.92 - 0.002, side: [side.x, side.y, side.z] },
      ],
      { seg: 10 },
    );
  }
}

// A belt of machine gun cartridges hung round the neck, both ends down the
// chest (how a gunner's mate carried the next fifty rounds): over the shoulders
// outside the collar and across the back below it, the rounds side by side on
// their links, brass cases and dark bullets.
export function ammoBelt(b, g, { lod = 0, brass = 0x7c6634, bullet = 0x4a3a2c, link = 0x26261f } = {}) {
  const cps = [
    { x: -0.1, y: 1.13, side: -1 },
    { x: -0.09, y: 1.3, side: -1 },
    ...overShoulder(-1, 0.1, 0.088),
    { t: PI / 2, y: 1.398 },
    ...overShoulder(1, 0.1, 0.088).reverse(),
    { x: 0.09, y: 1.3, side: -1 },
    { x: 0.1, y: 1.17, side: -1 },
  ];
  // (Over the shoulder straps, which lie loose on the shoulders.)
  if (g) for (let y = 1.455; y < 1.5; y += OVER_D) for (let i = -16; i <= 16; i++) for (const t of [0, PI]) layOver(g, t + (i / OVER_N) * 2 * PI, y, 0.01);
  // The links: a dark band the rounds lie on (all there is of it from a distance).
  b.material(CELL.metal, lod ? 0.25 : 0);
  b.paint(lod ? brass : link);
  // The rounds on them, 14 mm apart (7.92 mm cartridges are 12 mm across the
  // rim): as far off him as the links, under all their width.
  const path = lod ? null : torsoPath(g, cps, 0.006 + 0.004 + 0.0045, 0.014, { over: 0.03 * 0.45 });
  torsoStrap(b, g, cps, lod ? 0.055 : 0.03, 0.004, { out: 0.006, lod, flat: !lod }); // (its edges are under the rounds)
  if (lod) return;
  const n = new THREE.Vector3(),
    t = new THREE.Vector3(),
    x = new THREE.Vector3();
  b.bones(torsoWeights);
  b.part();
  for (let i = 1; i < path.length - 1; i++) {
    torsoNormal(path[i].t, path[i].y, n);
    t.copy(path[i + 1].p).sub(path[i - 1].p).normalize();
    // (Across the belt, bullets pointing the same way all along it.)
    x.crossVectors(n, t).normalize();
    const p = path[i].p;
    b.material(CELL.metal, 0.3);
    b.paint(brass);
    if (p.z > -0.03) {
      // (On the shoulders and across his back, seldom seen close, in one piece.)
      b.cylinder(p.clone().addScaledVector(x, -0.03), p.clone().addScaledVector(x, 0.036), 0.0058, 0.0026, { seg: 4, caps: false });
      continue;
    }
    b.cylinder(p.clone().addScaledVector(x, -0.03), p.clone().addScaledVector(x, 0.02), 0.0056, 0.0052, { seg: 5 });
    b.paint(bullet);
    b.cylinder(p.clone().addScaledVector(x, 0.02), p.clone().addScaledVector(x, 0.04), 0.004, 0.0012, { seg: 5, caps: false }); // (closed by the case and its own point)
  }
}

// Leather holster on the belt (pistol butt up, flap closed). kind 'US': the
// M1916, long and tapered, its flap buttoned on a stud; 'GE': the hard-shell
// P38 holster and its like, short, with a big rounded flap and a strap, and
// the spare magazine's pocket down the front edge.
export function holster(b, f, { color, lod = 0, kind = 'US' } = {}) {
  b.bones(rigidAt(f));
  b.material(CELL.leather, 0.1);
  b.paint(color);
  b.part();
  const len = kind === 'US' ? 0.235 : 0.18;
  const g = f.sub(0, 0, 0, 0, 0, kind === 'US' ? 0.15 : 0.05);
  if (lod === 2) {
    g.box(b, 0, -len / 2, 0.022, 0.065, len, 0.035);
    return;
  }
  if (kind === 'US') {
    filled(b, g, { w: 0.088, h: len, d: 0.024, r: 0.018, rt: 0.012, rb: 0.014, bulge: 0.009, taper: 0.5, lod });
    if (lod) return;
    b.part();
    flapOver(b, g, { y: 0.002, w: 0.09, d: 0.026, fh: 0.095, r: 0.018, bulge: 0.008, shape: 'point', side: 0.45 });
    b.material(CELL.metal);
    b.paint(0x8a7440);
    button(b, g, 0, -0.082, 0.0345, 0.0052, { h: 0.0034, seg: 8, dome: true });
  } else {
    filled(b, g, { w: 0.115, h: len, d: 0.032, r: 0.022, rt: 0.018, rb: 0.016, bulge: 0.008, taper: 0.4, round: true, lod });
    if (lod) return;
    b.part();
    flapOver(b, g, { y: 0.002, w: 0.118, d: 0.034, fh: 0.108, r: 0.022, bulge: 0.008, shape: 'round', side: 0.72 });
    b.part();
    filled(b, g, { x: 0.058, y: -0.03, w: 0.026, h: 0.115, d: 0.026, r: 0.008, rb: 0.008, bulge: 0.003 });
    const out = g.dir(0, 0, 1);
    b.part();
    b.strap([g.point(0, -0.08, 0.0425), g.point(0, -0.115, 0.043), g.point(0, -0.142, 0.0405)], 0.015, 0.0028, () => out);
    b.material(CELL.metal);
    b.paint(0x5a5850);
    button(b, g, 0, -0.124, 0.0455, 0.0045, { h: 0.0028, seg: 7, dome: true });
  }
}

// Binocular case (German 6x30 in black bakelite / leather; US M17 canvas-leather):
// 13 cm high, tapering up a little, a domed lid with a strap. g: the garment,
// when the case hangs on the chest from its strap round the neck.
export function binocularCase(b, f, { color, lod = 0, g = null } = {}) {
  b.bones(rigidAt(f));
  b.material(CELL.leather, 0.1);
  b.paint(color);
  b.part();
  if (lod === 2) return f.box(b, 0, -0.07, 0.035, 0.12, 0.13, 0.065);
  filled(b, f, { y: -0.016, w: 0.118, h: 0.122, d: 0.05, r: 0.026, rt: 0.01, rb: 0.012, bulge: 0.007, taper: -0.12, round: true, lod, from: lod ? 0 : 0.012 });
  if (lod) return;
  b.part();
  filled(b, f, { w: 0.126, h: 0.036, d: 0.055, r: 0.028, rt: 0.018, rb: 0.002, bulge: 0.006, round: true });
  const out = f.dir(0, 0, 1);
  b.part();
  b.strap([f.point(0, -0.014, 0.0595), f.point(0, -0.05, 0.0605), f.point(0, -0.078, 0.0605)], 0.016, 0.0026, () => out);
  b.material(CELL.metal);
  b.paint(0x5a5850);
  button(b, f, 0, -0.064, 0.0632, 0.0045, { h: 0.0028, seg: 7, dome: true });
  if (!g) return;
  // The strap: from the case's sides up the chest and round behind the neck.
  b.material(CELL.leather, 0.1);
  b.paint(color);
  // (Seen from the front the frame's right is his left.)
  const l = f.point(0.058, -0.02, 0.012),
    r = f.point(-0.058, -0.02, 0.012);
  const at = (p) => ({ t: Math.atan2(p.z, p.x), y: p.y });
  torsoStrap(b, g, [at(l), ...roundNeck(0.07).reverse(), at(r)], 0.014, 0.0025, { out: 0.003 });
}

// US Mk II fragmentation grenade hung by its lever: the serrated egg, the
// fuze, the lever down its side and the ring. The frame is at the top of the
// lever's hook, on the strap or belt it hangs from; it lies against the body.
export function fragGrenade(b, f, { side = 1, lean = 0.1 } = {}) {
  b.bones(rigidAt(f));
  const g = f.sub(0, 0, 0.0245, 0, 0, side * lean);
  b.material(CELL.paint);
  b.paint(0x4a4c36);
  b.part();
  // 5.7 x 8.9 cm: rows and columns of blocks with grooves between them.
  const us = [],
    vs = [];
  for (let i = 0; i <= 16; i++) us.push(i);
  for (let j = 0; j <= 10; j++) vs.push(j);
  b.grid(
    us,
    vs,
    (i, j, o) => {
      const pol = 0.18 + ((PI - 0.36) * j) / 10,
        az = (i / 16) * 2 * PI;
      const cut = j > 1 && j < 9 && (i % 2 || j % 2 === 0) ? 0.0024 : 0;
      const r = 0.0275 * Math.pow(Math.sin(pol), 0.8) - cut;
      o.copy(g.point(Math.sin(az) * r, -0.05 + Math.cos(pol) * 0.036, -Math.cos(az) * r, o));
    },
    { center: g.point(0, -0.05, 0), wrapU: true, shade: (i, j) => (j > 1 && j < 9 && (i % 2 || j % 2 === 0) ? 0.5 : 1.08) },
  );
  b.material(CELL.metal);
  b.paint(0x55524a);
  b.part();
  g.cyl(b, [0, -0.017, 0], [0, 0.004, 0], 0.0105, 0.009, { seg: 8 });
  g.box(b, 0, 0.007, 0.001, 0.013, 0.01, 0.019, { r: 0.003 });
  // The lever, bent over the fuze and down outside.
  b.paint(0x5d5c46);
  const out = g.dir(0, 0, 1);
  b.strap([g.point(side * 0.004, 0.0125, -0.006), g.point(side * 0.006, 0.0125, 0.012), g.point(side * 0.012, -0.006, 0.02), g.point(side * 0.016, -0.03, 0.0295), g.point(side * 0.018, -0.07, 0.0285)], 0.0115, 0.0016, (p, k) => (k < 2 ? g.dir(0, 1, 0) : out), { under: true });
  // The ring of the pin.
  const ring = [];
  for (let i = 0; i <= 8; i++) ring.push({ c: g.point(-side * 0.02 + Math.cos((i / 8) * 2 * PI) * 0.0125, 0.0 + Math.sin((i / 8) * 2 * PI) * 0.0125, 0.005), rx: 0.0011, rz: 0.0011 });
  b.tube(ring, { seg: 4, side: g.dir(0, 0, 1).toArray() });
}

// A slim knife in a scabbard (US M3 trench knife in the M6 leather scabbard,
// Soviet NR-40), strapped to the leg or the belt.
export function knife(b, bone, a, c, { color = 0x4a3020, lod = 0 } = {}) {
  b.bones(typeof bone === 'number' ? rigid(bone) : bone);
  b.material(CELL.leather);
  b.paint(color);
  b.part();
  b.cylinder(a, c, 0.014, 0.008, { seg: lod ? 5 : 8 });
  if (lod) return;
  b.material(CELL.leather);
  b.paint(0x2e2018);
  const d = new THREE.Vector3(...a).sub(new THREE.Vector3(...c)).normalize();
  const top = new THREE.Vector3(...a);
  b.cylinder(top.toArray(), top.clone().addScaledVector(d, 0.11).toArray(), 0.012, 0.011, { seg: 8 });
}

// Magazine pouches: German MP40 three-cell canvas pouch (each cell takes one
// 32-round magazine), US Thompson three-cell 30-round pouch, Soviet PPSh drum pouch.
export function magPouch(b, f, { kind = 'MP40', color, lod = 0, metal = 0x56544c }) {
  if (kind === 'drum') {
    // A round canvas bag 22 cm across, its lid folded over the top to a button.
    b.bones(rigidAt(f));
    b.material(CELL.duck);
    b.paint(color);
    b.part();
    if (lod === 2) return f.cyl(b, [0, -0.1, 0.0], [0, -0.1, 0.05], 0.11, 0.11, { seg: 8 });
    const R = 0.108,
      D = 0.056,
      cy = -0.1;
    const n = lod ? 9 : 20;
    const ring = lod ? [[1, 0], [1, 0.6], [0.8, 1], [0, 1.05]] : [[0.97, 0], [1, 0.12], [1, 0.72], [0.96, 0.9], [0.86, 1], [0.45, 1.09], [0, 1.12]];
    const us = [];
    for (let i = 0; i <= n; i++) us.push((i / n) * 2 * PI);
    b.grid(
      us,
      ring.map((_, j) => j),
      (a, j, o) => o.copy(f.point(Math.sin(a) * R * ring[j][0], cy + Math.cos(a) * R * ring[j][0], D * ring[j][1], o)),
      { center: f.point(0, cy, 0), wrapU: true, shade: (i, j) => (j === 0 ? 0.6 : 1) },
    );
    if (lod) return;
    // The lid: a wide tongue over the top and down the face.
    b.part();
    const rows = [
      [cy + R * 0.985 + 0.003, 0.0, 0.062],
      [cy + R * 0.985 + 0.004, D * 0.7, 0.064],
      [cy + R * 0.93 + 0.003, D * 0.95 + 0.003, 0.066],
      [cy + R * 0.7, D * 1.045 + 0.003, 0.064],
      [cy + R * 0.42, D * 1.09 + 0.003, 0.05],
      [cy + R * 0.28, D * 1.1 + 0.003, 0.026],
      [cy + R * 0.28, D * 1.1 - 0.0005, 0.026],
    ];
    b.grid([-1, -0.96, -0.4, 0.4, 0.96, 1], [0, 1, 2, 3, 4, 5, 6], (u, j, o) => o.copy(f.point(u * rows[j][2], rows[j][0] - (j < 3 ? 0.028 * u * u : 0), rows[j][1] - (Math.abs(u) === 1 ? 0.0035 : 0), o)), { center: f.point(0, cy, 0), shade: (i, j) => (i === 0 || i === 5 || j === 6 ? 0.55 : 1) });
    b.part();
    b.material(CELL.paint, 0.2);
    b.paint(0x2e2b22);
    button(b, f, 0, cy + R * 0.38, D * 1.1 + 0.003, 0.008, { seg: 8 });
    // Belt loops.
    b.material(CELL.duck);
    b.paint(color);
    for (const x of [-0.05, 0.05]) {
      b.part();
      b.strap([f.point(x, 0.012, 0.006), f.point(x, -0.03, 0.007), f.point(x, -0.06, 0.004)], 0.026, 0.0028, () => f.dir(0, 0, 1));
    }
    return;
  }
  const cells = 3;
  const cw = kind === 'MP40' ? 0.042 : 0.045;
  const h = kind === 'MP40' ? 0.2 : 0.21;
  if (lod) return pouch(b, f, { w: cw * cells, h, d: 0.035, color, lod, cell: CELL.duck });
  for (let i = 0; i < cells; i++) {
    // (Round the hip a little, each cell set back from the middle one.)
    const g = f.sub((i - 1) * cw, 0, i === 1 ? 0 : -0.002, 0, (i - 1) * 0.1, 0);
    pouch(b, g, { w: cw - 0.0015, h, d: 0.03, flap: 0.24, color, cell: CELL.duck, fastener: kind === 'MP40' ? 'strap' : 'snap', lod, r: 0.009, bulge: 0.005, metal });
  }
}

// German K98 cartridge pouches (M1911): three joined leather pockets, each
// for two 5-round clips; 20 x 10 x 4 cm overall. Each lid comes over the top
// and is held by a strap from below, over a stud.
export function k98Pouches(b, f, st, lod) {
  if (lod) {
    pouch(b, f, { w: 0.2, h: 0.1, d: 0.042, color: st.leather, cell: CELL.leather, lod });
    return;
  }
  for (let i = 0; i < 3; i++) {
    const g = f.sub((i - 1) * 0.0665, 0, i === 1 ? 0 : -0.003, 0, (i - 1) * 0.12, 0);
    pouch(b, g, { w: 0.0625, h: 0.094, d: 0.034, flap: 0.6, color: st.leather, cell: CELL.leather, fastener: 'strap', r: 0.007, bulge: 0.004, metal: 0x66665e });
  }
  // D-ring for the Y-strap hook.
  b.bones(rigidAt(f));
  b.material(CELL.metal);
  b.paint(0x66665e);
  wireBuckle(b, f, 0, 0.012, 0.012, 0.022, 0.018, { t: 0.0028, tongue: false });
}

// Soviet two-cell Mosin cartridge pouch (leather or kirza): 15 x 10 x 4.5 cm.
export function mosinPouch(b, f, st, lod) {
  if (lod) {
    pouch(b, f, { w: 0.13, h: 0.095, d: 0.044, color: st.pouch, cell: CELL.leather, lod });
    return;
  }
  for (const s of [-1, 1]) {
    const g = f.sub(s * 0.0335, 0, 0, 0, s * 0.07, 0);
    pouch(b, g, { w: 0.0655, h: 0.098, d: 0.036, flap: 0.55, color: st.pouch, cell: CELL.leather, fastener: 'strap', r: 0.008, bulge: 0.005, metal: 0x6f6a58 });
  }
  // The loop at the back for the shoulder straps' ring.
  b.bones(rigidAt(f));
  b.material(CELL.metal);
  b.paint(0x6f6a58);
  wireBuckle(b, f, 0, 0.012, 0.01, 0.022, 0.018, { t: 0.0028, tongue: false });
}

// A German M24 stick grenade tucked behind the belt: the can with its crimped
// lid and base (6.6 x 7.5 cm), the turned beech handle, the screw cap.
export function stickGrenade(b, f, lod) {
  const g = f.sub(0, 0, 0, 0.09, 0, 0.07);
  b.bones(rigidAt(f));
  b.material(CELL.paint, 0.15);
  b.paint(0x4c4f44);
  b.part();
  const o = g.dir(1, 0, 0).toArray();
  const turned = (z, rows, seg) => b.tube(rows.map(([y, r]) => ({ c: g.point(0, y, z), rx: r, rz: r, side: o })), { seg });
  turned(0.03, lod ? [[0.088, 0.001], [0.088, 0.032], [0.163, 0.032], [0.163, 0.001]] : [[0.084, 0.012], [0.086, 0.028], [0.09, 0.0325], [0.0945, 0.0318], [0.157, 0.0318], [0.162, 0.0325], [0.164, 0.03], [0.1625, 0.027], [0.1625, 0.0004]], lod ? 6 : 12);
  if (lod) return;
  b.material(CELL.paint, 0.1);
  b.paint(0x80623e);
  b.part();
  turned(0.03, [[-0.125, 0.0125], [-0.09, 0.0118], [-0.02, 0.0112], [0.05, 0.012], [0.086, 0.0145]], 9);
  b.material(CELL.metal);
  b.paint(0x5a5a54);
  b.part();
  turned(0.03, [[-0.15, 0.0002], [-0.15, 0.0125], [-0.147, 0.0145], [-0.128, 0.0145], [-0.126, 0.012]], 9);
}
