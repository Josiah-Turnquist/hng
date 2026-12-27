// A man's own gun on its way from one place on him to another as he gets into a
// vehicle, out of it or over to another seat (vehicles/mount.js): from his back
// to his hands, from his hands to his lap. Straight over it went through his
// chest or his thighs. So the ways it could go (straight, up or out in front,
// round either side of him, the barrel up or not) are tried once, as he starts,
// and the one that keeps it out of him best is taken. Drawn only.
import * as THREE from 'three';
import { B, ModelPose, Pose } from '../actors/soldierRig.js';
import { Xf } from '../actors/soldierArms.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (t) => t * t * (3 - 2 * t);
// What of him it must not go through: from joint to joint, how thick (m).
const BODY = [
  [B.hips, B.chest, 0.15],
  [B.chest, B.neck, 0.16],
  [B.neck, B.head, 0.08],
  [B.upperArmL, B.upperArmR, 0.09],
  [B.upperArmL, B.forearmL, 0.045],
  [B.upperArmR, B.forearmR, 0.045],
  [B.forearmL, B.handL, 0.03],
  [B.forearmR, B.handR, 0.03],
  [B.thighL, B.thighR, 0.12],
  [B.thighL, B.shinL, 0.085],
  [B.thighR, B.shinR, 0.085],
  [B.shinL, B.footL, 0.06],
  [B.shinR, B.footR, 0.06],
];
const SHOULDERS = 3; // (of those, the line across them)
const OUT_OF_REACH = 0.1; // what a way costs for each m his hand cannot get to it (see _bad)
// The ways. out: how far aside at half way (to his right, up, back: seen from his
// chest); round: round his right side (1) or his left (-1), so much further out;
// up: how far the barrel comes up on the way.
const WAYS = [];
for (const up of [0, 0.5, 1]) {
  for (const out of [[0, 0, 0], [0, 0, -0.15], [0, 0, -0.3], [0, 0.2, -0.15], [0, 0.3, -0.3], [0, 0.45, -0.1], [0.25, 0.1, -0.1], [0.4, 0.1, 0], [-0.25, 0.1, -0.1], [-0.4, 0.1, 0], [0.3, 0.3, -0.2], [-0.3, 0.3, -0.2], [0, 0.65, -0.1], [0.3, 0.6, 0], [-0.3, 0.6, 0]]) WAYS.push({ out: V(...out), up, round: 0, far: 0 });
  for (const round of [1, -1]) for (const far of [0.08, 0.2, 0.32]) WAYS.push({ out: V(0, 0, 0), up, round, far });
}
// What a way costs by itself: the further round, the more. (The cheapest first: once
// a good one is found the dearer ones need not be tried.)
const costs = (w) => 0.015 * w.out.length() + 0.004 * w.up + (w.round ? 0.004 + 0.015 * w.far : 0);
WAYS.sort((a, b) => costs(a) - costs(b));
const ASIDE = [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)];
const LOOKS = [0.5, 0.37, 0.63, 0.25, 0.75, 0.12, 0.88]; // (where he is most in the way first)
const SETS_OFF = 0.1; // (of the way: it gathers speed)
const STEPS = [0.15, 0.1, 0.05]; // (m: how far to every side it is tried)
const AT_ONCE = 20, // (ways tried all through in one frame,
  TRIES = 2; // and for so many frames)
const UPRIGHT = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), Math.PI / 2);

const _a = V(0, 0, 0),
  _b = V(0, 0, 0),
  _c = V(0, 0, 0),
  _u = V(0, 0, 0),
  _w = V(0, 0, 0),
  _p = V(0, 0, 0),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion();
const pose = new Pose(),
  mp = new ModelPose();

// g (in his root's space) as it is seen from a chest at p, turned q.
export function seenFrom(g, p, q, out) {
  _q.copy(q).invert();
  out.p.copy(g.p).sub(p).applyQuaternion(_q);
  out.q.copy(g.q).premultiply(_q);
  return out;
}

// Like slerp, but the way round that it is given, not always the shorter: where
// he is going to hold it moves on as he gets up, and half way it turned round.
function turn(q, to, k) {
  const dot = Math.min(1, Math.max(-1, q.dot(to)));
  if (dot > 0.9995) return q.slerp(to, k);
  const a = Math.acos(Math.max(-0.98, dot)),
    s = Math.sin(a),
    x = Math.sin((1 - k) * a) / s,
    y = Math.sin(k * a) / s;
  return q.set(q.x * x + to.x * y, q.y * x + to.y * y, q.z * x + to.z * y, q.w * x + to.w * y).normalize();
}

// What is worked out once for each kind of gun (its copies share what is drawn of
// it), in its own space: balls along it ([x, y, z, r]), and places all over its
// drawn surface, one for every so many cm, in heaps that lie together (so that
// most of them need not be looked at).
const EVERY = 0.025,
  HEAP = 0.08; // (m)
const SHAPES = new WeakMap(), // by what is drawn of it,
  OF = new WeakMap(); // and by each man's own (its info)
function firstMesh(o) {
  if (o.isMesh) return o;
  for (const c of o.children) {
    const m = firstMesh(c);
    if (m) return m;
  }
  return null;
}
function shapeOf(info, gun) {
  let s = OF.get(info);
  if (s) return s;
  const key = (gun && firstMesh(gun)?.geometry) || info;
  s = SHAPES.get(key);
  if (!s) SHAPES.set(key, (s = { balls: null, lots: null, at: null, heaps: null, work: null }));
  OF.set(info, s);
  return s;
}

function ballsOf(info, gun) {
  const s = shapeOf(info, gun);
  if (s.balls) return s.balls;
  const at = [...(info.outline?.at || [])];
  const { muzzle, gripR, shoulder } = info.anchors,
    back = shoulder || gripR;
  if (info.kind === 'launcher' && gun) {
    // (A tube, its shield, a warhead: from its drawn shape, one for every 7 cm.)
    const cells = new Map();
    gun.updateWorldMatrix(true, true);
    const inv = gun.matrixWorld.clone().invert(),
      M = new THREE.Matrix4();
    gun.traverseVisible((o) => {
      const P = o.isMesh && o.geometry.attributes.position;
      if (!P) return;
      M.multiplyMatrices(inv, o.matrixWorld);
      for (let i = 0; i < P.count; i++) {
        _a.fromBufferAttribute(P, i).applyMatrix4(M);
        const key = [_a.x, _a.y, _a.z].map((c) => Math.round(c / 0.07)).join();
        if (!cells.has(key)) cells.set(key, [_a.x, _a.y, _a.z, 0.012]);
      }
    });
    for (const c of cells.values()) at.push(...c);
  }
  const n = Math.max(6, Math.ceil(back.distanceTo(muzzle) / 0.13));
  for (let i = 0; i <= n; i++) {
    _a.lerpVectors(back, muzzle, i / n);
    at.push(_a.x, i ? muzzle.y : back.y, _a.z, info.kind === 'launcher' ? 0.05 : 0.025);
  }
  // (In heaps too.)
  const list = [];
  for (let i = 0; i < at.length; i += 4) list.push(at.slice(i, i + 4));
  [s.balls, s.lots] = heaped(list, 0.2);
  return s.balls;
}

// Places ([x, y, z] and what else there is to each) sorted into heaps of those that
// lie together: [all of them one after the other, for each heap its middle, how big
// it is and from where to where in the first].
function heaped(list, size) {
  const n = list[0].length,
    heaps = new Map();
  for (const c of list) {
    const key = [0, 1, 2].map((i) => Math.floor(c[i] / size)).join();
    heaps.has(key) ? heaps.get(key).push(c) : heaps.set(key, [c]);
  }
  const at = new Float64Array(list.length * n),
    H = new Float64Array(heaps.size * 6);
  let i = 0,
    h = 0;
  for (const l of heaps.values()) {
    const mid = [0, 1, 2].map((c) => (Math.min(...l.map((p) => p[c])) + Math.max(...l.map((p) => p[c]))) / 2);
    H.set([...mid, Math.max(...l.map((p) => Math.hypot(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]) + (p[3] || 0))), i, i + l.length * n], h);
    h += 6;
    for (const p of l) at.set(p, i), (i += n);
  }
  return [at, H];
}

// Its surface, a part at a time (yields after each).
const PART = 500; // (places looked at)
function* skinning(s, gun) {
  // (A bipod's legs by themselves, the last: thrown off with it they are folded.
  // And its sling, before them: what lies on his back is the gun.)
  const cells = new Map(),
    straps = new Map(),
    folds = new Map(),
    { bipod: legs, sling } = gun.userData.parts || {},
    meshes = [],
    t = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
  gun.updateWorldMatrix(true, true);
  const inv = gun.matrixWorld.clone().invert();
  gun.traverseVisible((o) => {
    const P = o.isMesh && o.geometry.attributes.position;
    if (!P) return;
    let of = o;
    while (of && of !== legs && of !== sling) of = of.parent;
    meshes.push([P, o.geometry.index, new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld), !of ? cells : of === legs ? folds : straps]);
  });
  let done = 0;
  for (const [P, I, M, into] of meshes) {
    const n = I ? I.count : P.count;
    for (let i = 0; i + 2 < n; i += 3) {
      for (let j = 0; j < 3; j++) t[j].fromBufferAttribute(P, I ? I.getX(i + j) : i + j).applyMatrix4(M);
      const [A, B, C] = t,
        long = Math.max(A.distanceTo(B), B.distanceTo(C), C.distanceTo(A)),
        parts = Math.min(60, Math.ceil(long / EVERY));
      for (let a = 0; a <= parts; a++) {
        for (let b = 0; a + b <= parts; b++) {
          const kb = a / parts || 0,
            kc = b / parts || 0,
            ka = 1 - kb - kc,
            x = A.x * ka + B.x * kb + C.x * kc,
            y = A.y * ka + B.y * kb + C.y * kc,
            z = A.z * ka + B.z * kb + C.z * kc;
          const key = Math.round(x / EVERY) * 1e6 + Math.round(y / EVERY) * 1e3 + Math.round(z / EVERY);
          if (!into.has(key)) into.set(key, [x, y, z]);
        }
        if ((done += parts - a + 1) >= PART) (done = 0), yield;
      }
    }
  }
  yield;
  const all = [cells, straps, folds].map((c) => (c.size ? heaped([...c.values()], HEAP) : [[], []]));
  let n = 0;
  for (const [at, heaps] of all) {
    for (let h = 4; h < heaps.length; h += 6) (heaps[h] += n), (heaps[h + 1] += n);
    n += at.length;
  }
  s.bare = all[0][0].length; // (so much of it without its sling and its legs)
  s.solid = all[0][1].length + all[1][1].length;
  s.heaps = Float64Array.of(...all[0][1], ...all[1][1], ...all[2][1]);
  s.at = new Float64Array(n);
  n = 0;
  for (const [at] of all) s.at.set(at, n), (n += at.length);
}
// Places all over it, without its sling and its bipod's legs: [x, y, z, x ...] and
// how much of that list they are.
export function skinPlaces(info, gun) {
  const { at, bare } = skinOf(info, gun);
  return [at, bare];
}
function skinOf(info, gun) {
  const s = shapeOf(info, gun);
  if (!s.at) {
    s.work ??= skinning(s, gun);
    while (!s.work.next().done);
    s.work = null;
  }
  return s;
}

// It takes a while (a Panzerschreck 5 ms or more), so it is done ahead, a little
// at a time, for the guns of the men who are seen: before one of them gets in or
// out. True: there is nothing left to do for this one.
const REST = 8; // (ms from one part to the next, whoever's gun it is)
let lately = 0;
export function getReady(info, gun) {
  const s = shapeOf(info, gun);
  if (s.at && s.balls) return true;
  const now = performance.now();
  if (now - lately < REST) return false;
  lately = now;
  if (!s.balls) ballsOf(info, gun);
  else if ((s.work ??= skinning(s, gun)).next().done) s.work = null;
  return false;
}

// How far a place (in its own space) is from its drawn surface. (within: further
// than this it does not matter how far, and it may be given as that.)
export function nearSkin(info, gun, at, within = Infinity) {
  const { at: P, heaps: H } = skinOf(info, gun),
    { x, y, z } = at;
  let d = within,
    d2 = d * d;
  for (let h = 0; h < H.length; h += 6) {
    const X = H[h] - x,
      Y = H[h + 1] - y,
      Z = H[h + 2] - z,
      far = d + H[h + 3];
    if (X * X + Y * Y + Z * Z >= far * far) continue;
    const to = H[h + 5];
    let least = d2;
    for (let i = H[h + 4]; i < to; i += 3) {
      const a = P[i] - x,
        b = P[i + 1] - y,
        c = P[i + 2] - z,
        e = a * a + b * b + c * c;
      if (e < least) least = e;
    }
    if (least < d2) (d2 = least), (d = Math.sqrt(least));
  }
  return d;
}

// How far a place (in its own space) is from the gun.
export function nearGun(info, gun, at) {
  const balls = ballsOf(info, gun);
  let d = Infinity;
  for (let i = 0; i < balls.length; i += 4) d = Math.min(d, Math.hypot(balls[i] - at.x, balls[i + 1] - at.y, balls[i + 2] - at.z) - balls[i + 3]);
  return d;
}

// How far a gun at g (in his root's space) has to go to be out of his trunk and his
// legs, as his body is in mp (its bipod folded): added to out (m).
const TRUNK = BODY.filter(([, , r]) => r > 0.055 && r !== 0.09);
export function outOfHim(info, gun, g, mp, out, thick = 0) {
  const { at: P, heaps: H, solid } = skinOf(info, gun);
  for (let n = 0; n < 3; n++) {
    let deep = 0;
    for (const [a, b, r] of TRUNK) {
      const A = mp.p[a];
      _u.subVectors(mp.p[b], A);
      const l = _u.lengthSq() || 1,
        R = r + thick;
      // (Seen from the gun: its points stay as they are.)
      _q.copy(g.q).invert();
      _a.copy(A).sub(g.p).sub(out).applyQuaternion(_q);
      _u.applyQuaternion(_q);
      const { x: ax, y: ay, z: az } = _a,
        { x: ux, y: uy, z: uz } = _u;
      for (let h = 0; h < solid; h += 6) {
        // (One place, or the middle of a heap: how far from the line.)
        let x = H[h] - ax,
          y = H[h + 1] - ay,
          z = H[h + 2] - az,
          t = Math.min(1, Math.max(0, (x * ux + y * uy + z * uz) / l));
        const far = R - deep + H[h + 3];
        if ((x - ux * t) ** 2 + (y - uy * t) ** 2 + (z - uz * t) ** 2 >= far * far) continue;
        for (let i = H[h + 4]; i < H[h + 5]; i += 3) {
          x = P[i] - ax;
          y = P[i + 1] - ay;
          z = P[i + 2] - az;
          t = Math.min(1, Math.max(0, (x * ux + y * uy + z * uz) / l));
          const X = x - ux * t,
            Y = y - uy * t,
            Z = z - uz * t,
            d = Math.sqrt(X * X + Y * Y + Z * Z);
          if (R - d > deep) (deep = R - d), _b.set(X, Y, Z).divideScalar(d || 1);
        }
      }
    }
    if (deep < 0.003) break;
    out.addScaledVector(_b.applyQuaternion(g.q), deep);
  }
  return out;
}

// How firmly a hand has it at k of the way: one that had it (on) and has it at
// the end too (takes) all along, one that only had it for the first of it, and
// one that only takes it soon after he starts.
const ramp = (t) => smooth(Math.min(1, Math.max(0, t / 0.35)));
export const holds = (on, takes, k) => on * takes + on * (1 - takes) * ramp(1 - k) + (1 - on) * takes * ramp(k);

export class GunWay {
  constructor() {
    this.from = new Xf(); // how it was, seen from his chest then
    this.to = new Xf(); // and how it will be
    this.way = null; // the way taken (null: not chosen yet)
    this.left = null; // (being chosen: those not tried yet)
    this.start = 0; // when that was: it sets off from there (of the way)
    this.want = V(0, 0, 0); // how far aside it should go by now (the way follows gently)
    this.n = 0;
    this.mid = V(0, 0, 0); // the middle of it, in its own space
    this.g = new Xf();
  }

  // How it is at k (0 to 1) of a way, seen from his chest: into this.g.
  _at(w, mid, k) {
    const { from, to, g } = this;
    from.point(mid, _a);
    to.point(mid, _b);
    const s = Math.sin(Math.PI * k);
    _c.lerpVectors(_a, _b, k);
    if (w.round) {
      // (The angle round him from straight behind, on that side of him.)
      const on = (v) => {
        const a = Math.atan2(v.x * w.round, v.z);
        return a < -Math.PI / 2 ? a + 2 * Math.PI : a;
      };
      const a = on(_a) + (on(_b) - on(_a)) * k,
        r0 = Math.hypot(_a.x, _a.z),
        r = r0 + (Math.hypot(_b.x, _b.z) - r0) * k + w.far * s;
      _c.x = Math.sin(a) * r * w.round;
      _c.z = Math.cos(a) * r;
    }
    _c.addScaledVector(w.out, s);
    g.q.copy(from.q);
    if (w.up) {
      _q2.copy(to.q).slerp(UPRIGHT, (1 - k) * w.up);
      turn(g.q.slerp(UPRIGHT, k * w.up), _q2, k);
    } else turn(g.q, to.q, k);
    return g.placeAnchor(mid, _c);
  }

  // How far along its way it is when he is at k of his: it stays as he had it until
  // its way is found, and gathers speed from there.
  _along(k) {
    const from = this.start;
    if (!from || k >= 1) return k;
    const on = Math.max(0, (k - from) / (1 - from));
    return (on < SETS_OFF ? (on * on) / (2 * SETS_OFF) : on - SETS_OFF / 2) / (1 - SETS_OFF / 2);
  }

  // How things will be at a few moments of the way from k on: his body, seen from
  // his chest, as the gun is. F: how he was ({ q, hips }), now: how he will be.
  _ahead(F, now, k) {
    const out = [];
    for (const t of LOOKS) {
      const at = smooth(t);
      if (at < k) continue;
      for (let i = 0; i <= B.footR; i++) pose.q[i].slerpQuaternions(F.q[i], now.q[i], at);
      pose.hips.lerpVectors(F.hips, now.hips, at);
      mp.fk(pose);
      _q.copy(mp.q[B.chest]).invert();
      const seen = (b, v) => v.copy(mp.p[b]).sub(mp.p[B.chest]).applyQuaternion(_q);
      // (Each part of him: from where, how far to its other end, 1 over that squared, how thick.)
      const body = new Float64Array(BODY.length * 8);
      BODY.forEach(([a, b, r], i) => {
        seen(a, _a);
        seen(b, _b).sub(_a);
        body.set([_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, 1 / (_b.lengthSq() || 1), r], i * 8);
      });
      out.push({ k: at, body });
    }
    return out;
  }

  // How far a way takes it into him (m, over those moments); more than most: given up.
  // (first, last: only over those of the moments, on from bad.)
  _bad(w, looks, { balls, lots }, most, first = 0, last = looks.length, bad = costs(w)) {
    if (bad >= most) return bad;
    for (let l = first; l < last; l++) {
      const { k, body } = looks[l];
      const g = this._at(w, this.mid, k);
      let deep = 0;
      // (Seen from the gun: its balls stay as they are.)
      _q.copy(g.q).invert();
      for (let j = 0; j < body.length; j += 8) {
        const { x: ax, y: ay, z: az } = _u.fromArray(body, j).sub(g.p).applyQuaternion(_q),
          { x: ux, y: uy, z: uz } = _w.fromArray(body, j + 3).applyQuaternion(_q),
          l = body[j + 6],
          r = body[j + 7];
        for (let h = 0; h < lots.length; h += 6) {
          let X = lots[h] - ax,
            Y = lots[h + 1] - ay,
            Z = lots[h + 2] - az,
            t = Math.min(1, Math.max(0, (X * ux + Y * uy + Z * uz) * l));
          const far = r + lots[h + 3] - deep;
          if (far <= 0 || (X - ux * t) ** 2 + (Y - uy * t) ** 2 + (Z - uz * t) ** 2 >= far * far) continue;
          for (let i = lots[h + 4]; i < lots[h + 5]; i += 4) {
            X = balls[i] - ax;
            Y = balls[i + 1] - ay;
            Z = balls[i + 2] - az;
            t = Math.min(1, Math.max(0, (X * ux + Y * uy + Z * uz) * l));
            const d2 = (X - ux * t) ** 2 + (Y - uy * t) ** 2 + (Z - uz * t) ** 2,
              R = r + balls[i + 3],
              left = R - deep;
            if (left > 0 && d2 < left * left) deep = R - Math.sqrt(d2);
          }
        }
      }
      bad += deep + 15 * deep * deep;
      // (And within reach of the hand that has it, or will.)
      if (this.held) {
        let off = 0;
        for (let i = 0; i < 2; i++) {
          const H = this.held[i],
            on = holds(H.on, H.takes, k);
          if (on < 0.05) continue;
          g.point(_p.lerpVectors(H.was.p, H.to.p, (H.takes * k) / (H.on * (1 - k) + H.takes * k || 1)), _p);
          off += on * (i ? 1 : 0.5) * Math.max(0, _p.distanceTo(_w.fromArray(body, SHOULDERS * 8).addScaledVector(_u.fromArray(body, SHOULDERS * 8 + 3), i)) - this.reach);
        }
        bad += OUT_OF_REACH * off;
      }
      if (bad >= most) break;
    }
    return bad;
  }

  _to(arms, p, q) {
    const { to } = this,
      { x, y, z, w } = to.q;
    seenFrom(arms.G, p, q, to);
    // (The same way round as in the frame before; at first, the shorter.)
    const b = to.q;
    if ((this.way ? x * b.x + y * b.y + z * b.z + w * b.w : this.from.q.dot(b)) < 0) b.set(-b.x, -b.y, -b.z, -b.w);
  }

  // Each frame of the move, before he is posed on his way: arms.G is as he will
  // have it at the end, now is his pose then and mp how his body is in it.
  // held: his hands on it ([left, right]: { on, takes, was, to }), reach: his arm's.
  aim(arms, gun, F, now, mp, k, held = null, reach = 0) {
    this.held = held;
    this.reach = reach;
    this._to(arms, mp.p[B.chest], mp.q[B.chest]);
    ballsOf(arms.info, gun);
    const balls = shapeOf(arms.info, gun);
    if (!this.way || this.left) {
      this._choose(arms, F, now, balls);
      if (!this.left) this.start = k;
      return;
    }
    // (And a little to every side of that, again every few frames, less each time:
    // he is not where he was to be when he started.)
    const n = this.n++ % 10;
    if (n < STEPS.length && k < 0.8) {
      if (!n || !this.looks) this.looks = this._ahead(F, now, k);
      const far = STEPS[n],
        w = { ...this.way, out: this.want.clone() },
        at = this.want.clone();
      let best = this._bad(w, this.looks, balls, Infinity);
      for (const d of ASIDE) {
        w.out.copy(at).addScaledVector(d, far);
        const bad = this._bad(w, this.looks, balls, best);
        if (bad < best) (best = bad), this.want.copy(w.out);
      }
    }
    this.way.out.lerp(this.want, this.n < 4 ? 1 : 0.2);
  }

  // Which way it goes: found over the first few frames (all at once it took as long
  // as all else that is drawn of him in a hundred), in which it stays as he had it.
  _choose(arms, F, now, balls) {
    if (!this.left) {
      const A = arms.info.anchors;
      this.mid.copy(A.shoulder || A.gripR).add(A.muzzle).multiplyScalar(0.5);
      this.looks = this._ahead(F, now, 0);
      this.way = WAYS[0];
      this.n = 0;
      // (Each of them at the worst moment first, and then the most promising all
      // through, until what is left is worse than that already.)
      this.left = WAYS.map((w) => [this._bad(w, this.looks, balls, Infinity, 0, 1), w]).sort((a, b) => b[0] - a[0]);
      this.best = Infinity;
      return;
    }
    const last = ++this.n >= TRIES;
    for (let i = 0; i < AT_ONCE && this.left.length; i++) {
      const [so, w] = this.left.pop();
      const bad = this._bad(w, this.looks, balls, this.best, 1, this.looks.length, so);
      if (bad < this.best) (this.best = bad), (this.way = w);
      if (this.left.length && this.left[this.left.length - 1][0] >= this.best) this.left.length = 0;
    }
    if (this.left.length && !last) return;
    this.left = null;
    this.looks = null;
    this.way = { ...this.way, out: this.way.out.clone() };
    this.want.copy(this.way.out);
    this.n = 0;
  }

  // (Or it only stays as he has it, at the one end or the other.)
  still(arms, mp) {
    this._to(arms, mp.p[B.chest], mp.q[B.chest]);
    this.way ??= WAYS[0];
    this.start = 0;
  }

  // Then, his body posed: arms.G is put where it is at k of the way.
  take(arms, mp, k) {
    const g = this._at(this.way, this.mid, this.left ? 0 : this._along(k));
    arms.G.p.copy(g.p).applyQuaternion(mp.q[B.chest]).add(mp.p[B.chest]);
    arms.G.q.copy(mp.q[B.chest]).multiply(g.q);
  }
}
