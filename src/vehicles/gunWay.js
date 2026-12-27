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
const ASIDE = [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)];
const LOOKS = [0.12, 0.25, 0.37, 0.5, 0.63, 0.75, 0.88];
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

// Balls along the gun: [x, y, z, r], in its own space.
const BALLS = new WeakMap();
function ballsOf(info, gun) {
  let at = BALLS.get(info);
  if (at) return at;
  at = [...(info.outline?.at || [])];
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
  const n = Math.max(6, Math.ceil(back.distanceTo(muzzle) / (0.13)));
  for (let i = 0; i <= n; i++) {
    _a.lerpVectors(back, muzzle, i / n);
    at.push(_a.x, i ? muzzle.y : back.y, _a.z, info.kind === 'launcher' ? 0.05 : 0.025);
  }
  BALLS.set(info, at);
  return at;
}

// Its drawn surface, a place for every so many cm of it: [x, y, z], in its own space.
const EVERY = 0.025;
const SKIN = new WeakMap();
function skinOf(info, gun) {
  let at = SKIN.get(info);
  if (at) return at;
  const cells = new Map();
  gun.updateWorldMatrix(true, true);
  const inv = gun.matrixWorld.clone().invert(),
    M = new THREE.Matrix4(),
    t = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
  gun.traverseVisible((o) => {
    const P = o.isMesh && o.geometry.attributes.position;
    if (!P) return;
    M.multiplyMatrices(inv, o.matrixWorld);
    const I = o.geometry.index,
      n = I ? I.count : P.count;
    for (let i = 0; i + 2 < n; i += 3) {
      for (let j = 0; j < 3; j++) t[j].fromBufferAttribute(P, I ? I.getX(i + j) : i + j).applyMatrix4(M);
      const long = Math.max(t[0].distanceTo(t[1]), t[1].distanceTo(t[2]), t[2].distanceTo(t[0])),
        parts = Math.min(60, Math.ceil(long / EVERY));
      for (let a = 0; a <= parts; a++)
        for (let b = 0; a + b <= parts; b++) {
          _p.copy(t[0]).multiplyScalar(1 - (a + b) / parts).addScaledVector(t[1], a / parts).addScaledVector(t[2], b / parts);
          const key = Math.round(_p.x / EVERY) * 1e6 + Math.round(_p.y / EVERY) * 1e3 + Math.round(_p.z / EVERY);
          if (!cells.has(key)) cells.set(key, [_p.x, _p.y, _p.z]);
        }
    }
  });
  at = [];
  for (const c of cells.values()) at.push(...c);
  SKIN.set(info, at);
  return at;
}

// How far a place (in its own space) is from its drawn surface.
export function nearSkin(info, gun, at) {
  const P = skinOf(info, gun),
    { x, y, z } = at;
  let d = Infinity;
  for (let i = 0; i < P.length; i += 3) d = Math.min(d, (P[i] - x) ** 2 + (P[i + 1] - y) ** 2 + (P[i + 2] - z) ** 2);
  return Math.sqrt(d);
}

// How far a place (in its own space) is from the gun.
export function nearGun(info, gun, at) {
  const balls = ballsOf(info, gun);
  let d = Infinity;
  for (let i = 0; i < balls.length; i += 4) d = Math.min(d, Math.hypot(balls[i] - at.x, balls[i + 1] - at.y, balls[i + 2] - at.z) - balls[i + 3]);
  return d;
}

// How far a gun at g (in his root's space) has to go to be out of his trunk and his
// legs, as his body is in mp: added to out (m).
const TRUNK = BODY.filter(([, , r]) => r > 0.055 && r !== 0.09);
export function outOfHim(info, gun, g, mp, out, thick = 0) {
  const P = skinOf(info, gun);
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
      for (let i = 0; i < P.length; i += 3) {
        const x = P[i] - _a.x,
          y = P[i + 1] - _a.y,
          z = P[i + 2] - _a.z,
          t = Math.min(1, Math.max(0, (x * _u.x + y * _u.y + z * _u.z) / l)),
          X = x - _u.x * t,
          Y = y - _u.y * t,
          Z = z - _u.z * t,
          d = Math.sqrt(X * X + Y * Y + Z * Z);
        if (R - d > deep) (deep = R - d), _b.set(X, Y, Z).divideScalar(d || 1);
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
      const seen = (b) => mp.p[b].clone().sub(mp.p[B.chest]).applyQuaternion(_q);
      out.push({ k: at, body: BODY.map(([a, b, r]) => [seen(a), seen(b), r]) });
    }
    return out;
  }

  // How far a way takes it into him (m, over those moments); more than most: given up.
  _bad(w, looks, balls, most) {
    let bad = 0.015 * w.out.length() + 0.004 * w.up + (w.round ? 0.004 + 0.015 * w.far : 0);
    for (const { k, body } of looks) {
      const g = this._at(w, this.mid, k);
      let deep = 0;
      for (let i = 0; i < balls.length; i += 4) {
        g.point(_p.set(balls[i], balls[i + 1], balls[i + 2]), _p);
        for (const [a, b, r] of body) {
          _u.subVectors(b, a);
          const t = Math.min(1, Math.max(0, _w.subVectors(_p, a).dot(_u) / (_u.lengthSq() || 1)));
          deep = Math.max(deep, r + balls[i + 3] - _w.sub(_u.multiplyScalar(t)).length());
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
          off += on * (i ? 1 : 0.5) * Math.max(0, _p.distanceTo(body[SHOULDERS][i]) - this.reach);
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
    const balls = ballsOf(arms.info, gun);
    if (!this.way) {
      const A = arms.info.anchors;
      this.mid.copy(A.shoulder || A.gripR).add(A.muzzle).multiplyScalar(0.5);
      const looks = this._ahead(F, now, 0);
      let best = Infinity;
      for (const w of WAYS) {
        const bad = this._bad(w, looks, balls, best);
        if (bad < best) (best = bad), (this.way = w);
      }
      this.way = { ...this.way, out: this.way.out.clone() };
      this.want.copy(this.way.out);
      this.n = 0;
    }
    // (And a little to every side of that, again every few frames: he is not
    // where he was to be when he started.)
    if (this.n++ % 4 === 0 && k < 0.8) {
      const looks = this._ahead(F, now, k);
      const w = { ...this.way, out: this.want.clone() };
      for (const far of [0.15, 0.1, 0.05]) {
        let best = this._bad(w, looks, balls, Infinity),
          to = null;
        const at = w.out.clone();
        for (const d of ASIDE) {
          w.out.copy(at).addScaledVector(d, far);
          const bad = this._bad(w, looks, balls, best);
          if (bad < best) (best = bad), (to = d);
        }
        w.out.copy(at);
        if (to) w.out.addScaledVector(to, far);
      }
      this.want.copy(w.out);
    }
    this.way.out.lerp(this.want, k < 0.05 ? 1 : 0.2);
  }

  // (Or it only stays as he has it, at the one end or the other.)
  still(arms, mp) {
    this._to(arms, mp.p[B.chest], mp.q[B.chest]);
    this.way ??= WAYS[0];
  }

  // Then, his body posed: arms.G is put where it is at k of the way.
  take(arms, mp, k) {
    const g = this._at(this.way, this.mid, k);
    arms.G.p.copy(g.p).applyQuaternion(mp.q[B.chest]).add(mp.p[B.chest]);
    arms.G.q.copy(mp.q[B.chest]).multiply(g.q);
  }
}
