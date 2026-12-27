// A small verlet ragdoll for dead soldiers: point masses at the joints, rigid
// sticks for the bones, range constraints as joint limits, a knee/elbow hinge
// rule, a few body-part collisions and the terrain. Settles and goes to sleep.
// Works in the soldier's model space (the root stays where he died).
import * as THREE from 'three';
import { restParts } from './soldierReload.js';
import { B, BIND, HEAD_CENTER, PARENT, OFFSET, frameRotation, setModelRotation } from './soldierRig.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
// Particles: [name, bone, bind position, radius]
const P = [];
const add = (name, bone, pos, r) => P.push({ name, bone, bind: pos.clone(), r });
add('pelvis', B.hips, BIND[B.hips], 0.1);
add('spine', B.spine, BIND[B.spine], 0.1);
add('chest', B.chest, BIND[B.chest], 0.11);
add('neck', B.neck, BIND[B.neck], 0.05);
add('head', B.head, HEAD_CENTER, 0.115);
add('face', B.head, V(0, 1.655, -0.1), 0.04);
add('sternum', B.chest, V(0, 1.3, -0.12), 0.07);
for (const s of [-1, 1]) {
  const ua = s < 0 ? B.upperArmL : B.upperArmR;
  add(`shoulder${s}`, ua, BIND[ua], 0.06);
  add(`elbow${s}`, ua + 1, BIND[ua + 1], 0.06);
  add(`wrist${s}`, ua + 2, BIND[ua + 2], 0.05);
  add(`tip${s}`, ua + 2, BIND[ua + 2].clone().add(V(0, -0.1, -0.005)), 0.05);
}
for (const s of [-1, 1]) {
  const th = s < 0 ? B.thighL : B.thighR;
  add(`hip${s}`, th, BIND[th], 0.075);
  add(`knee${s}`, th + 1, BIND[th + 1], 0.055);
  add(`ankle${s}`, th + 2, BIND[th + 2], 0.05);
  add(`toe${s}`, th + 2, V(BIND[th + 2].x, 0.035, -0.17), 0.04);
}
add('pubis', B.hips, V(0, 0.88, -0.09), 0.07);
add('sacrum', B.hips, V(0, 0.99, 0.1), 0.08);
// What he has on his back and his belt: he lies on it.
add('pack', B.spine, V(0, 1.13, 0.14), 0.075);
for (const s of [-1, 1]) add(`back${s}`, B.spine, V(0.1 * s, 0.91, 0.15), 0.08), add(`front${s}`, B.spine, V(0.12 * s, 0.9, -0.07), 0.065);
const I = Object.fromEntries(P.map((p, i) => [p.name, i]));
const N = P.length;

// Constraints: [a, b, min, max] as fractions of the rest length.
const C = [];
const rest = (a, b) => P[I[a]].bind.distanceTo(P[I[b]].bind);
const stick = (a, b) => C.push([I[a], I[b], rest(a, b), rest(a, b)]);
const range = (a, b, lo, hi) => C.push([I[a], I[b], rest(a, b) * lo, rest(a, b) * hi]);
const group = (names) => {
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) stick(names[i], names[j]);
};
group(['pelvis', 'pubis', 'sacrum', 'hip-1', 'hip1', 'spine']);
group(['chest', 'sternum', 'neck', 'shoulder-1', 'shoulder1']);
stick('spine', 'chest');
group(['pack', 'back-1', 'back1', 'front-1', 'front1', 'spine', 'chest']);
for (const s of ['-1', '1']) {
  range('pack', `shoulder${s}`, 0.94, 1.06);
  range(`back${s}`, `hip${s}`, 0.85, 1.15);
  range(`front${s}`, `hip${s}`, 0.85, 1.15);
}
range('spine', 'sternum', 0.92, 1.08);
range('pubis', 'sternum', 0.86, 1.04);
range('sacrum', 'neck', 0.9, 1.03);
range('hip-1', 'shoulder-1', 0.86, 1.06);
range('hip1', 'shoulder1', 0.86, 1.06);
range('hip-1', 'shoulder1', 0.9, 1.06);
range('hip1', 'shoulder-1', 0.9, 1.06);
group(['neck', 'head', 'face']);
range('chest', 'head', 0.9, 1.04);
range('sternum', 'face', 0.75, 1.12);
range('shoulder-1', 'head', 0.85, 1.12);
range('shoulder1', 'head', 0.85, 1.12);
for (const s of ['-1', '1']) {
  stick(`shoulder${s}`, `elbow${s}`);
  stick(`elbow${s}`, `wrist${s}`);
  stick(`wrist${s}`, `tip${s}`);
  range(`shoulder${s}`, `wrist${s}`, 0.3, 1.0);
  range(`elbow${s}`, `tip${s}`, 0.62, 1.0);
  stick(`hip${s}`, `knee${s}`);
  stick(`knee${s}`, `ankle${s}`);
  stick(`ankle${s}`, `toe${s}`);
  range(`knee${s}`, `toe${s}`, 0.82, 1.12);
  range(`hip${s}`, `ankle${s}`, 0.55, 1.0);
  range(`pubis`, `knee${s}`, 0.68, 1.15);
  range(`sacrum`, `knee${s}`, 0.85, 1.3);
  range('sternum', `knee${s}`, 0.25, 1.2);
}
range('knee-1', 'knee1', 0.6, 4);
range('ankle-1', 'ankle1', 0.5, 6);
// How far each limit opens as the strength goes out of him and he stretches out
// (fractions of the rest length; left leg, right leg and back apart, so each
// man comes to rest his own way). [constraint, least, most, which]
const SLACK = [];
{
  const at = (a, b) => C.findIndex((c) => c[0] === I[a] && c[1] === I[b]);
  ['-1', '1'].forEach((s, k) => {
    SLACK.push([at(`hip${s}`, `ankle${s}`), 0.74, 0.985, k], [at('pubis', `knee${s}`), 0.8, 0.96, k], [at('sternum', `knee${s}`), 0.84, 0.97, k]);
  });
  SLACK.push([at('pubis', 'sternum'), 0.93, 0.98, 2]);
}
// And how far apart his knees and feet end at most: a man who went down on his
// knees sank forward between his legs and stayed there, folded over a split.
const CLOSE = [];
for (const [a, b, least, most, part] of [
  ['knee-1', 'knee1', 1.5, 2.5, 3],
  ['ankle-1', 'ankle1', 1.6, 4, 4],
])
  CLOSE.push([C.findIndex((c) => c[0] === I[a] && c[1] === I[b]), least, most, part]);
const LOOSE_AT = 0.45, // when he begins to go slack (s after he falls), and
  LOOSE_FOR = 1.3; // how long it takes
const CALM = 0.35; // for how long at first nothing may fling a limb about (s)
const SLIDE = 2.5; // the fastest anything of him goes sideways or up once he is down (m/s)
const AT_ONCE = 0.008; // a knee or an elbow bent the wrong way comes round this much at a time (m, ten times a step)
const JUMP = 0.04, // an elbow, hand, knee or foot whose step changes by more than this at once (m) is drawn on its way there,
  CATCH = 0.85; // with this much of what it is behind left a sixtieth of a second later
const QUIET = 1.6; // how long it takes him to lie quite still, once he only stirs (s)
const EASE_IN = 0.7; // how long a joint held past its limit takes to come back within it (s)
// Limbs vs torso: [limb particle, body particle].
const BODY = ['chest', 'sternum', 'spine', 'pelvis', 'pubis'].map((n) => I[n]);
const LIMBS = ['wrist-1', 'wrist1', 'tip-1', 'tip1', 'elbow-1', 'elbow1', 'knee-1', 'knee1'].map((n) => I[n]);

// Where his heel is from the ankle: so far back from the toes, and so far down (m).
const HEELS = [];
for (const s of ['-1', '1']) HEELS[I[`ankle${s}`]] = [I[`toe${s}`], s === '1' ? 1 : 0];
const HEEL = [0.017, 0.035];
const FREE = ['elbow', 'wrist', 'tip', 'knee', 'ankle', 'toe'].flatMap((n) => [I[`${n}-1`], I[`${n}1`]]);

// His trunk as his arms meet it: this thick round the line from hips to neck,
// and wider by FLANK to either side (m). [first point, second point, how far
// along to it, its thickness]
const TRUNK = 0.115,
  FLANK = 0.065;
const ARMS = [];
for (const s of ['-1', '1']) for (const [a, b, k, r] of [['elbow', 'wrist', 0, 0.04], ['elbow', 'wrist', 0.5, 0.035], ['elbow', 'wrist', 1, 0.035], ['wrist', 'tip', 1, 0.03]]) ARMS.push([I[a + s], I[b + s], k, r]);
// What a dropped gun meets of him: points and the middles of his legs.
const MEETS = ['pelvis', 'spine', 'chest', 'sternum', 'neck', 'head', 'hip-1', 'hip1', 'knee-1', 'knee1', 'ankle-1', 'ankle1', 'pack'].map((n) => [I[n], I[n], P[I[n]].r + 0.01]);
for (const s of ['-1', '1']) MEETS.push([I[`hip${s}`], I[`knee${s}`], 0.08], [I[`knee${s}`], I[`ankle${s}`], 0.055]);

// What keeps out of walls, trees and other dead men (setSolids, men): his
// joints, and points along his limbs, where a trunk or the end of a wall would
// go in between two of them. [first point, second point, how far along, thickness]
const TOUCH = P.map((p, i) => [i, i, 0, p.r + (p.name === 'head' || p.name.startsWith('hip') ? 0 : 0.008)]);
for (const s of ['-1', '1']) {
  for (const [a, b, r, ks] of [['hip', 'knee', 0.082, [0.33, 0.67]], ['knee', 'ankle', 0.06, [0.33, 0.67]], ['shoulder', 'elbow', 0.055, [0.5]], ['elbow', 'wrist', 0.046, [0.5]]]) for (const k of ks) TOUCH.push([I[a + s], I[b + s], k, r]);
  TOUCH.push([I[`shoulder${s}`], I.pelvis, 0.4, 0.13], [I[`ankle${s}`], I[`toe${s}`], 0.5, 0.05]);
}
// (His belly to either side, as wide as it is.)
for (const s of ['-1', '1']) TOUCH.push([I.spine, I[`hip${s}`], 0.35, 0.115]);
const REACH = 1.7, // m: nothing of him is further than this from his hips
  GIVES = 0.012, // m: he is pushed out no more than this at a time (ten times a step),
  RUB = 0.06, // and rubs along it so much
  POST = 0.45, // m: what is no thicker than this either way he may go round
  AWAY = 1.1; // m: falling at something nearer than this he goes down along it

// Left sitting up against what he fell on he slumps over to one side: from when
// (s), as long as his head is higher over his hips than this share of his trunk,
// pushed so hard (m/s2), for so long at most (s).
const SLUMP = { from: 0.9, up: 0.3, by: 5, till: 6 },
  UPPER = ['head', 'face', 'neck', 'chest', 'sternum', 'shoulder-1', 'shoulder1'].map((n) => I[n]);

const G = -9.81;
const STEP = 1 / 60;
const _a = new THREE.Vector3(),
  _b = new THREE.Vector3(),
  _c = new THREE.Vector3(),
  _d = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _q3 = new THREE.Quaternion();

export class Ragdoll {
  constructor() {
    this.x = P.map(() => new THREE.Vector3());
    this.o = P.map(() => new THREE.Vector3());
    // Where he is drawn: as he is, but for a limb that was somewhere else a moment ago.
    this.drawn = P.map(() => new THREE.Vector3());
    this.late = FREE.map(() => ({ at: new THREE.Vector3(), step: new THREE.Vector3(), off: new THREE.Vector3() }));
    this.drawnAt = -1;
    this.active = false;
    this.asleep = false;
    this.still = 0;
    this.acc = 0;
    this.time = 0;
    // Each joint limit as it is now, as it starts and as it ends (m).
    this.lo = C.map((c) => c[2]);
    this.hi = C.map((c) => c[3]);
    this.lo0 = [...this.lo];
    this.hi0 = [...this.hi];
    this.lo1 = [...this.lo];
    this.hi1 = [...this.hi];
    // Dropped weapon: butt, muzzle, top.
    this.gx = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.go = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.gl = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]; // gun-space points
    this.gunRest = [0, 0, 0];
    this.hasGun = false;
    this.soles = [0, 0]; // how far up the top of each foot faces, as drawn last (-1..1)
    this.solid = []; // the rest of it: [share of muzzle, share of top, how far to its side, thickness]
    this.walls = []; // what stands round him (setSolids),
    this.men = []; // dead men who lay there before him: [{ zones }], their hit zones in his space,
    this.by = []; // and which of the walls are within his reach just now
  }

  // What stands round where he fell and is not under him: boxes
  // (physics/collision.js). at: his root in the world, middle: where he was, in
  // his own space.
  setSolids(boxes, at, middle) {
    this.walls.length = 0;
    const e = at.elements;
    // (A direction in the world, in his space: his root is only turned about the upright.)
    const turn = (v) => new THREE.Vector3(e[0] * v[0] + e[1] * v[1] + e[2] * v[2], e[4] * v[0] + e[5] * v[1] + e[6] * v[2], e[8] * v[0] + e[9] * v[1] + e[10] * v[2]);
    for (const box of boxes) {
      const c = turn([box.cx - e[12], box.cy - e[13], box.cz - e[14]]),
        ax = [turn(box.ax), turn(box.ay), turn(box.az)],
        h = [box.hx, box.hy, box.hz];
      // The sides he may be pushed out by: those he was on, so that he never
      // comes out behind a wall. (Round a post he may go any way.)
      const post = h[0] < POST && h[2] < POST;
      const sides = [];
      ax.forEach((a, i) => {
        const d = _a.copy(middle).sub(c).dot(a);
        for (const s of [1, -1]) if (d * s > h[i] || (post && i !== 1)) sides.push(i, s);
      });
      if (sides.length) this.walls.push({ box, c, ax, h, sides, far: Math.hypot(...h) });
    }
  }

  // The way out for a ball at p of thickness r that is in something: into out
  // (m), or false.
  _outOf(p, r, out) {
    let most = 0;
    for (const w of this.by) {
      const x = p.x - w.c.x,
        y = p.y - w.c.y,
        z = p.z - w.c.z;
      const [ax, ay, az] = w.ax,
        u = x * ax.x + y * ax.y + z * ax.z,
        v = x * ay.x + y * ay.y + z * ay.z,
        t = x * az.x + y * az.y + z * az.z;
      const du = Math.abs(u) - w.h[0],
        dv = Math.abs(v) - w.h[1],
        dt = Math.abs(t) - w.h[2];
      if (du >= r || dv >= r || dt >= r) continue;
      if (du > 0 || dv > 0 || dt > 0) {
        // Beside it: straight away from its nearest side, edge or corner.
        const a = Math.max(0, du) * Math.sign(u),
          b = Math.max(0, dv) * Math.sign(v),
          c = Math.max(0, dt) * Math.sign(t),
          far = Math.hypot(a, b, c),
          deep = r - far;
        if (deep <= most) continue;
        // (Behind a wall he was not behind: back through it, below.)
        let back = false;
        if (w.h[0] >= POST || w.h[2] >= POST)
          for (const [d, i, q] of [[a, 0, u], [c, 2, t]]) if (d && w.h[i] < POST && !w.sides.some((_, k) => k % 2 === 0 && w.sides[k] === i && w.sides[k + 1] === Math.sign(q)) && w.sides.includes(i)) back = true;
        if (!back) {
          most = deep;
          out.set(0, 0, 0).addScaledVector(ax, a).addScaledVector(ay, b).addScaledVector(az, c).multiplyScalar(deep / far);
          continue;
        }
      }
      // In it: by the nearest of the sides he was on.
      let least = Infinity,
        by = 0;
      for (let k = 0; k < w.sides.length; k += 2) {
        const i = w.sides[k],
          d = w.h[i] + r - (i === 0 ? u : i === 1 ? v : t) * w.sides[k + 1];
        if (d < least) (least = d), (by = k);
      }
      if (least <= most) continue;
      most = least;
      out.copy(w.ax[w.sides[by]]).multiplyScalar(w.sides[by + 1] * least);
    }
    for (const m of this.men)
      for (const z of m.zones) {
        const lx = z.bx - z.ax,
          ly = z.by - z.ay,
          lz = z.bz - z.az;
        const k = Math.min(1, Math.max(0, ((p.x - z.ax) * lx + (p.y - z.ay) * ly + (p.z - z.az) * lz) / (lx * lx + ly * ly + lz * lz || 1)));
        const x = p.x - z.ax - k * lx,
          y = p.y - z.ay - k * ly,
          t = p.z - z.az - k * lz,
          d = Math.hypot(x, y, t),
          deep = r + z.r - d;
        if (deep <= most) continue;
        most = deep;
        // (Over him, not under him.)
        const up = Math.max(y, 0.3 * d) + 1e-4,
          l = Math.hypot(x, up, t);
        out.set((x / l) * deep, (up / l) * deep, (t / l) * deep);
      }
    return most > 0;
  }

  // Out of what is round him.
  _keepOut() {
    const { x, o } = this,
      out = _d;
    for (const [i, j, k, r] of TOUCH) {
      const p = i === j ? x[i] : _c.copy(x[i]).lerp(x[j], k);
      if (!this._outOf(p, r, out)) continue;
      const deep = out.length();
      if (deep > GIVES) out.multiplyScalar(GIVES / deep);
      const s = 1 / ((1 - k) ** 2 + k * k);
      for (const [n, w] of i === j ? [[i, 1]] : [[i, (1 - k) * s], [j, k * s]]) {
        x[n].addScaledVector(out, w);
        o[n].lerp(x[n], RUB * w);
      }
    }
  }

  // Shot toward a wall or a tree close by, he goes down along it: which way he
  // is pushed (push, changed).
  _along(push, own) {
    let near = AWAY,
      by = null;
    const from = this.x[I.chest];
    for (const w of this.walls) {
      for (let f = 0.2; f < near; f += 0.1) {
        const p = _a.copy(from).addScaledVector(push, f).sub(w.c);
        if (w.ax.every((a, i) => Math.abs(p.dot(a)) < w.h[i] + 0.12)) {
          near = f;
          by = w;
        }
      }
    }
    if (!by) return push;
    // The way that side faces; a post's, from its middle to him.
    const n = _b;
    if (by.h[0] < POST && by.h[2] < POST) n.copy(from).sub(by.c);
    else {
      let far = -Infinity;
      for (let k = 0; k < by.sides.length; k += 2) {
        const i = by.sides[k];
        if (i === 1) continue;
        const d = _a.copy(from).sub(by.c).dot(by.ax[i]) * by.sides[k + 1] - by.h[i];
        if (d > far) (far = d), n.copy(by.ax[i]).multiplyScalar(by.sides[k + 1]);
      }
      if (far === -Infinity) return push;
    }
    n.y = 0;
    if (n.lengthSq() < 1e-6) return push;
    n.normalize();
    const into = -push.dot(n);
    if (into <= 0) return push;
    const long = push.length();
    // (Straight at it: to one side or the other, each man his own.)
    const side = _c.set(-n.z, 0, n.x);
    let to = push.dot(side);
    if (Math.abs(to) < 0.15 * long) to = (Math.sin(own * 91.7) < 0 ? -1 : 1) * 0.15 * long;
    return push.copy(side).multiplyScalar(Math.sign(to) * Math.max(Math.abs(to), 0.85 * long)).addScaledVector(n, 0.25 * into);
  }

  // Start from the current model pose. vel: model-space velocity of the body,
  // push: model-space impulse direction (hit) or null. gunXf: {q,p} model space.
  // own: a number for this man and this death (how he comes to rest).
  start(mp, vel, push, gunXf, gunPoints, own = 0) {
    for (let i = 0; i < N; i++) {
      mp.point(P[i].bone, P[i].bind, this.x[i]);
      this.o[i].copy(this.x[i]).addScaledVector(vel, -STEP);
    }
    // (Kneeling or bent double his joints may be past what a loose body takes:
    // they start from where they are and ease back, so nothing springs apart.)
    for (let k = 0; k < C.length; k++) {
      const [a, b, lo, hi] = C[k];
      const d = this.x[a].distanceTo(this.x[b]);
      this.lo0[k] = Math.min(lo, d);
      this.hi0[k] = Math.max(hi, d);
      this.lo1[k] = lo;
      this.hi1[k] = hi;
    }
    for (const [k, least, most, part] of SLACK) {
      const r = Math.sin((own + 0.31) * (12.9 + 7.7 * part)) * 437.5;
      const [a, b, lo] = C[k];
      this.lo1[k] = Math.max(lo, P[a].bind.distanceTo(P[b].bind) * (least + (most - least) * (r - Math.floor(r))));
    }
    for (const [k, least, most, part] of CLOSE) {
      const r = Math.sin((own + 0.31) * (12.9 + 7.7 * part)) * 437.5;
      this.hi1[k] = P[C[k][0]].bind.distanceTo(P[C[k][1]].bind) * (least + (most - least) * (r - Math.floor(r)));
    }
    if (push && this.walls.length) push = this._along(push, own);
    this.speed = vel.length() + (push ? 2.6 : 1);
    // Knees give way, the upper body goes with the hit.
    const kick = (name, v) => this.o[I[name]].addScaledVector(v, -STEP);
    if (push) {
      for (const n of ['head', 'face']) kick(n, _a.copy(push).multiplyScalar(2.4));
      for (const n of ['neck', 'chest', 'sternum', 'shoulder-1', 'shoulder1']) kick(n, _a.copy(push).multiplyScalar(1.9));
      for (const n of ['pelvis', 'pubis', 'sacrum', 'spine']) kick(n, _a.copy(push).multiplyScalar(0.7));
    }
    // The legs give way a little.
    const fwd = _b.set(0, 0, -1).applyQuaternion(mp.q[B.hips]);
    fwd.y = 0;
    if (fwd.lengthSq() > 1e-4) {
      fwd.normalize();
      kick('knee-1', _a.copy(fwd).multiplyScalar(0.4));
      kick('knee1', _a.copy(fwd).multiplyScalar(0.25));
      kick('pelvis', _a.set(0, -0.25, 0));
    }
    this.hasGun = !!gunXf;
    if (gunXf) {
      const [butt, muzzle, top] = gunPoints;
      this.gl[0].copy(butt);
      this.gl[1].copy(muzzle);
      this.gl[2].copy(top);
      for (let k = 0; k < 3; k++) {
        this.gx[k].copy(this.gl[k]).applyQuaternion(gunXf.q).add(gunXf.p);
        this.go[k].copy(this.gx[k]).addScaledVector(vel, -STEP);
      }
      restParts(gunXf.info); // (a magazine that was in his hand)
      this._solidOf(gunXf.info?.outline);
      this.gunRest = [butt.distanceTo(muzzle), butt.distanceTo(top), muzzle.distanceTo(top)];
      this.gripOffset = this.gx[0].clone().sub(this.x[I.wrist1]);
    }
    this.drawnAt = -1;
    this.active = true;
    this.soles.fill(0);
    this.asleep = false;
    this.still = this.quiet = this.slumps = 0;
    this.time = 0;
    this.acc = 0;
  }

  // Every point of the gun's outline by its three points (it is flat but for
  // what sticks out to a side).
  _solidOf(outline) {
    this.solid.length = 0;
    if (!outline) return;
    const [b, m, t] = this.gl;
    const my = m.y - b.y,
      mz = m.z - b.z,
      ty = t.y - b.y,
      tz = t.z - b.z,
      det = my * tz - mz * ty;
    if (Math.abs(det) < 1e-5) return;
    const put = (x, y, z, r) => {
      y -= b.y;
      z -= b.z;
      this.solid.push([(y * tz - z * ty) / det, (my * z - mz * y) / det, x, r]);
    };
    const at = outline.at;
    for (let i = 0; i < at.length; i += 4) put(at[i], at[i + 1], at[i + 2], at[i + 3]);
    const plate = outline.butt?.plate;
    if (plate) for (const y of [plate.lo, plate.hi]) for (const x of [plate.x, plate.x / 2]) put(x + 0.01, y, plate.z, 0.01);
    const f = outline.foot;
    this.legs = null;
    if (!f) return;
    this.legs = { f, from: f.part.quaternion.clone(), at: 0, least: -_q.copy(f.rest).angleTo(f.part.quaternion) };
    // (A bipod's feet, however its legs are swung.)
    _q.copy(f.part.quaternion).multiply(_q2.copy(f.rest).invert());
    for (const x of [-f.half, f.half]) {
      _a.set(x, 0.01 - f.long, 0).applyQuaternion(_q);
      put(_a.x, f.y + _a.y, f.z + _a.z, 0.012);
    }
  }

  // A bipod's legs fold as they come to the ground (they swing fore and aft on
  // the barrel): to where both feet are out of it, by as little as it takes.
  _foldLegs() {
    const L = this.legs,
      ground = this.ground;
    if (!L || !ground || this.asleep) return;
    const { f } = L,
      X = this._legsX || (this._legsX = { q: new THREE.Quaternion(), p: new THREE.Vector3() });
    this.gunXf(X, false);
    const deep = (a) => {
      _q.copy(L.from).multiply(_q2.set(Math.sin(a / 2), 0, 0, Math.cos(a / 2))).multiply(_q3.copy(f.rest).invert());
      let most = -1;
      for (const x of [-f.half, f.half])
        for (const k of [0.6, 1]) {
          _a.set(x * k, -f.long * k, 0).applyQuaternion(_q);
          _a.y += f.y;
          _a.z += f.z;
          _a.applyQuaternion(X.q).add(X.p);
          most = Math.max(most, ground(_a.x, _a.z) - _a.y);
        }
      return most;
    };
    let to = L.at,
      best = Math.max(0.004, deep(L.at));
    if (best > 0.004)
      for (let a = L.least; a < L.least + 1.6; a += 0.1) {
        const d = Math.max(0.004, deep(a)),
          c = d + 0.004 * Math.abs(a - L.at);
        if (c < best) {
          best = c;
          to = a;
        }
      }
    L.at += Math.max(-0.2, Math.min(0.2, to - L.at));
    f.part.quaternion.copy(L.from).multiply(_q2.set(Math.sin(L.at / 2), 0, 0, Math.cos(L.at / 2)));
  }

  // ground(x, z) -> y in model space.
  update(dt, ground, maxSteps = 6) {
    if (!this.active || this.asleep) return;
    this.ground = ground;
    this.acc += Math.min(dt, 0.25);
    let n = 0;
    while (this.acc >= STEP && n < maxSteps) {
      this.acc -= STEP;
      this._step(ground);
      n++;
    }
    if (n === maxSteps) this.acc = 0;
  }

  _step(ground) {
    this.time += STEP;
    const x = this.x,
      o = this.o;
    // (Once he is down the last small movements die away, and he lies still.)
    const damp = 0.992 - 0.09 * Math.min(1, Math.max(0, (this.time - 2) / 1.5));
    if (this.time < LOOSE_AT + LOOSE_FOR + 0.1) {
      const e = 1 - Math.min(1, this.time / EASE_IN);
      const u = Math.min(1, Math.max(0, (this.time - LOOSE_AT) / LOOSE_FOR)),
        open = u * u * (3 - 2 * u);
      for (let k = 0; k < C.length; k++) {
        const lo = C[k][2],
          hi = C[k][3];
        this.lo[k] = Math.max(lo + (this.lo0[k] - lo) * e, this.lo0[k] + (this.lo1[k] - this.lo0[k]) * open);
        this.hi[k] = Math.min(hi + (this.hi0[k] - hi) * e, this.hi0[k] + (this.hi1[k] - this.hi0[k]) * open);
      }
    }
    // The way the ground lies under him: what is r thick has to be that far from
    // the slope, not that far above it.
    const mid = x[I.pelvis];
    const steep = Math.min(1.6, Math.hypot(1, (ground(mid.x + 0.3, mid.z) - ground(mid.x - 0.3, mid.z)) / 0.6, (ground(mid.x, mid.z + 0.3) - ground(mid.x, mid.z - 0.3)) / 0.6));
    this.by.length = 0;
    for (const w of this.walls) if (w.box.enabled !== false && mid.distanceToSquared(w.c) < (w.far + REACH) ** 2) this.by.push(w);
    const solid = this.by.length > 0 || this.men.length > 0;
    if (this.time > SLUMP.from && this.time < SLUMP.till) this._slump();
    let moved = 0;
    for (let i = 0; i < N; i++) {
      const p = x[i],
        q = o[i];
      const vx = (p.x - q.x) * damp,
        vy = (p.y - q.y) * damp,
        vz = (p.z - q.z) * damp;
      q.copy(p);
      p.x += vx;
      p.y += vy + G * STEP * STEP;
      p.z += vz;
    }
    for (let it = 0; it < 10; it++) {
      for (let k = 0; k < C.length; k++) {
        const a = C[k][0],
          b = C[k][1],
          lo = this.lo[k],
          hi = this.hi[k];
        const pa = x[a],
          pb = x[b];
        _a.subVectors(pb, pa);
        const d = _a.length();
        if (d < 1e-9) continue;
        let target = d;
        if (d < lo) target = lo;
        else if (d > hi) target = hi;
        else continue;
        _a.multiplyScalar((0.5 * (d - target)) / d);
        pa.add(_a);
        pb.sub(_a);
      }
      this._hinges();
      // Limbs out of the torso.
      for (const li of LIMBS) {
        for (const bi of BODY) {
          const r = P[li].r + P[bi].r * 0.85;
          _a.subVectors(x[li], x[bi]);
          const d = _a.length();
          if (d < r && d > 1e-6) {
            _a.multiplyScalar((r - d) / d);
            x[li].addScaledVector(_a, 0.7);
            x[bi].addScaledVector(_a, -0.3);
          }
        }
      }
      this._armsOut();
      if (solid) this._keepOut();
      // Ground with friction.
      for (let i = 0; i < N; i++) {
        const p = x[i];
        let gy = ground(p.x, p.z) + P[i].r * steep;
        // (Under the ankle his heel, which is not a point of its own.)
        const H = HEELS[i];
        if (H) gy += Math.max(0, HEEL[0] * _a.subVectors(x[H[0]], p).normalize().y + HEEL[1] * this.soles[H[1]]);
        if (p.y < gy) {
          p.y = gy;
          const q = o[i];
          q.x += (p.x - q.x) * 0.2;
          q.z += (p.z - q.z) * 0.2;
        }
      }
    }
    if (this.time < CALM) {
      // (A joint put right in the first moment moves there, it is not thrown.)
      const top = (this.speed + 12 * this.time) * STEP;
      for (let i = 0; i < N; i++) {
        _a.subVectors(x[i], o[i]);
        const v = _a.length();
        if (v > top) o[i].copy(x[i]).addScaledVector(_a, -top / v);
      }
    } else if (this.time > LOOSE_AT + 0.4) {
      // (Nor is a limb drawn in as he goes slack: it slides to its place.)
      const top = SLIDE * STEP;
      for (let i = 0; i < N; i++) {
        _a.subVectors(x[i], o[i]);
        const v = _a.length();
        if (v > top && _a.y > -0.5 * v) o[i].copy(x[i]).addScaledVector(_a, -top / v);
      }
    }
    for (let i = 0; i < N; i++) moved = Math.max(moved, x[i].distanceToSquared(o[i]));
    // (Lying as he will lie, whatever of him still pushes against the rest comes
    // to a stop little by little.)
    this.quiet = moved < 1e-4 && this.time > 1.8 ? this.quiet + STEP : Math.max(0, this.quiet - STEP);
    const live = Math.max(0, 1 - this.quiet / QUIET);
    if (live < 1) for (let i = 0; i < N; i++) x[i].lerpVectors(o[i], x[i], live);
    if (this.hasGun) this._gunStep(ground, steep);
    if ((moved < 1e-7 || !live) && this.time > 1.2) {
      if (++this.still > 45) this.asleep = true;
    } else this.still = 0;
  }

  // He does not stay sitting against a wall, a step or another man: over to the
  // side that is free, or that he leans to already.
  _slump() {
    const { x, o } = this;
    const up = _a.subVectors(x[I.neck], x[I.pelvis]);
    if (up.y < SLUMP.up * up.length()) return void (this.slumps = 0);
    const side = _b.subVectors(x[I.shoulder1], x[I['shoulder-1']]).setY(0);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    if (!this.slumps) {
      const lean = up.dot(side);
      let to = lean < 0 ? -1 : 1;
      const free = (s) => !this._outOf(_c.copy(x[I.neck]).addScaledVector(side, 0.35 * s).setY(x[I.neck].y - 0.1), 0.12, _d);
      if ((this.by.length || this.men.length) && !free(to) && free(-to)) to = -to;
      this.slumps = to;
    }
    this.quiet = 0;
    // (Every other second the way his trunk leans, if he sits on over an arm.)
    if (this.time % 2 > 1.4) {
      side.subVectors(x[I.neck], x[I.pelvis]).setY(0).multiplyScalar(this.slumps);
      if (side.lengthSq() > 1e-4) side.normalize();
    }
    for (const i of UPPER) o[i].addScaledVector(side, -this.slumps * SLUMP.by * STEP * STEP);
  }

  // His arms outside his trunk.
  _armsOut() {
    const x = this.x;
    const a = x[I.pelvis],
      ab = _b.subVectors(x[I.neck], a),
      l = ab.lengthSq() || 1;
    const side = _c.subVectors(x[I.shoulder1], x[I['shoulder-1']]).setLength(FLANK);
    for (const [i, j, k, r] of ARMS) {
      const d = _a.copy(x[i]).lerp(x[j], k).sub(a);
      d.addScaledVector(ab, -Math.min(1, Math.max(0, d.dot(ab) / l)));
      d.addScaledVector(side, -Math.min(1, Math.max(-1, d.dot(side) / (FLANK * FLANK))));
      const far = d.length(),
        most = TRUNK + r;
      if (far >= most || far < 1e-5) continue;
      d.multiplyScalar(0.6 * (most / far - 1));
      if (k < 1) x[i].add(d);
      if (k > 0) x[j].add(d);
    }
  }

  // Knees bend forward only, elbows backward only.
  _hinges() {
    const x = this.x;
    // Pelvis forward = (hipR - hipL) x up.
    _b.subVectors(x[I.hip1], x[I.hip0 ?? I['hip-1']]);
    _c.subVectors(x[I.spine], x[I.pelvis]);
    const fwd = _d.crossVectors(_c, _b).normalize(); // up x right = back? (sign fixed below)
    // In the bind pose up=(0,1,0), right=(1,0,0): up x right = (0,0,-1) = forward.
    for (const s of ['-1', '1']) {
      this._hinge(I[`hip${s}`], I[`knee${s}`], I[`ankle${s}`], fwd, 1);
    }
    _b.subVectors(x[I.shoulder1], x[I['shoulder-1']]);
    _c.subVectors(x[I.neck], x[I.chest]);
    const cf = _d.crossVectors(_c, _b).normalize();
    for (const s of ['-1', '1']) this._hinge(I[`shoulder${s}`], I[`elbow${s}`], I[`wrist${s}`], cf, -1);
  }

  _hinge(ia, ib, ic, dir, sign) {
    const x = this.x;
    const a = x[ia],
      b = x[ib],
      c = x[ic];
    _a.subVectors(c, a);
    const len2 = _a.lengthSq();
    if (len2 < 1e-8) return;
    const t = _b.subVectors(b, a).dot(_a) / len2;
    const off = _b.subVectors(b, a).addScaledVector(_a, -t); // joint offset from the line
    const side = off.dot(dir) * sign;
    if (side < 0) {
      const corr = _c.copy(dir).multiplyScalar(-side * sign * (this.time < CALM ? 0.02 + 0.5 * (this.time / CALM) ** 2 : 1.05));
      b.add(corr.clampLength(0, AT_ONCE));
    }
  }

  _gunStep(ground, steep = 1) {
    const gx = this.gx,
      go = this.go;
    if (this.time < 0.12) {
      // Still in the hand for a moment.
      const d = _a.copy(this.x[I.wrist1]).add(this.gripOffset).sub(gx[0]);
      for (let k = 0; k < 3; k++) gx[k].add(d);
    }
    for (let k = 0; k < 3; k++) {
      const p = gx[k],
        q = go[k];
      const vx = (p.x - q.x) * 0.99,
        vy = (p.y - q.y) * 0.99,
        vz = (p.z - q.z) * 0.99;
      q.copy(p);
      p.x += vx;
      p.y += vy + G * STEP * STEP;
      p.z += vz;
    }
    const pairs = [
      [0, 1, this.gunRest[0]],
      [0, 2, this.gunRest[1]],
      [1, 2, this.gunRest[2]],
    ];
    for (let it = 0; it < 6; it++) {
      for (const [a, b, r] of pairs) {
        _a.subVectors(gx[b], gx[a]);
        const d = _a.length();
        if (d < 1e-9) continue;
        _a.multiplyScalar((0.5 * (d - r)) / d);
        gx[a].add(_a);
        gx[b].sub(_a);
      }
      for (let k = 0; k < 3; k++) {
        const p = gx[k];
        const gy = ground(p.x, p.z) + 0.025 * steep;
        if (p.y < gy) {
          p.y = gy;
          go[k].x += (p.x - go[k].x) * 0.5;
          go[k].z += (p.z - go[k].z) * 0.5;
        }
      }
      if (it % 2 === 1) this._gunSolid(ground, steep);
    }
  }

  // The rest of the gun off the ground and off him.
  _gunSolid(ground, steep) {
    const [b, m, t] = this.gx,
      x = this.x;
    const out = _d;
    // (No faster than this: it may have been against him as he fell.)
    const most = this.time < 0.5 ? 0.012 : 0.03;
    for (const [u, v, w, r] of this.solid) {
      // (The way its left and right are.)
      const side = _c.subVectors(m, b).cross(_a.subVectors(t, b)).normalize();
      const p = _b.copy(b).multiplyScalar(1 - u - v).addScaledVector(m, u).addScaledVector(t, v).addScaledVector(side, w);
      const give = (d) => {
        const s = 1 / ((1 - u - v) ** 2 + u * u + v * v);
        b.addScaledVector(d, (1 - u - v) * s);
        m.addScaledVector(d, u * s);
        t.addScaledVector(d, v * s);
        p.add(d);
      };
      if (this.time > 0.12)
        for (const [i, j, thick] of MEETS) {
          out.copy(p).sub(x[i]);
          if (i !== j) out.addScaledVector(x[i], 0.5).addScaledVector(x[j], -0.5);
          const far = out.length();
          if (far < thick + r && far > 1e-5) give(out.multiplyScalar(Math.min(most, thick + r - far) / far));
        }
      const deep = r * steep - (p.y - ground(p.x, p.z));
      if (deep > 0) {
        give(out.set(0, deep, 0));
        for (let k = 0; k < 3; k++) {
          this.go[k].x += (this.gx[k].x - this.go[k].x) * 0.15;
          this.go[k].z += (this.gx[k].z - this.go[k].z) * 0.15;
        }
      }
    }
  }

  // Where his joints are drawn. A limb caught under him that comes free, or an
  // elbow that goes over to its other side, does so from one step to the next:
  // it is drawn on its way there. (What the ground stops, stops at once.)
  _draw() {
    const { x, drawn, late, ground } = this;
    const steps = Math.round((this.time - this.drawnAt) / STEP),
      first = this.drawnAt < 0;
    if (!first && !steps) return drawn;
    this.drawnAt = this.time;
    for (let i = 0; i < N; i++) drawn[i].copy(x[i]);
    FREE.forEach((i, k) => {
      const l = late[k],
        p = x[i];
      if (first) {
        l.step.set(0, 0, 0);
        l.off.set(0, 0, 0);
      } else {
        l.off.multiplyScalar(CATCH ** steps);
        const step = _a.subVectors(p, l.at).divideScalar(steps),
          jump = _b.subVectors(step, l.step),
          d = jump.length();
        if (d > JUMP && step.lengthSq() > l.step.lengthSq()) l.off.addScaledVector(jump, (JUMP / d - 1) * steps);
        l.step.copy(step);
      }
      l.at.copy(p);
      if (l.off.lengthSq() < 1e-6) return;
      const to = drawn[i].add(l.off);
      if (ground) to.y = Math.max(to.y, ground(to.x, to.z) + P[i].r);
    });
    return drawn;
  }

  // Write bone rotations (and the hips position) for the current particles.
  toPose(pose, mp) {
    const x = this._draw();
    const bindV = (a, b) => _a.copy(P[I[b]].bind).sub(P[I[a]].bind);
    const curV = (a, b) => _b.copy(x[I[b]]).sub(x[I[a]]);
    const sideBind = _c.copy(BIND[B.thighR]).sub(BIND[B.thighL]);
    const sideCur = _d.copy(x[I.hip1]).sub(x[I['hip-1']]);
    pose.hips.copy(x[I.pelvis]);
    frameRotation(bindV('pelvis', 'spine'), sideBind, curV('pelvis', 'spine'), sideCur, _q);
    pose.q[B.hips].copy(_q);
    mp.fk(pose);
    // Spine and chest: direction to the next joint, side from shoulders/hips.
    const shB = new THREE.Vector3().copy(BIND[B.upperArmR]).sub(BIND[B.upperArmL]);
    const shC = new THREE.Vector3().copy(x[I.shoulder1]).sub(x[I['shoulder-1']]);
    const mid = shC.clone().add(sideCur).multiplyScalar(0.5);
    frameRotation(bindV('spine', 'chest'), sideBind, curV('spine', 'chest'), mid, _q);
    setModelRotation(pose, mp, B.spine, _q);
    mp.fk(pose);
    frameRotation(_a.copy(BIND[B.neck]).sub(BIND[B.chest]), shB, _b.copy(x[I.neck]).sub(x[I.chest]), shC, _q);
    setModelRotation(pose, mp, B.chest, _q);
    mp.fk(pose);
    frameRotation(_a.copy(HEAD_CENTER).sub(BIND[B.neck]), shB, _b.copy(x[I.head]).sub(x[I.neck]), shC, _q);
    setModelRotation(pose, mp, B.neck, _q);
    mp.fk(pose);
    frameRotation(bindV('head', 'face'), _c.copy(HEAD_CENTER).sub(BIND[B.neck]), curV('head', 'face'), _d.copy(x[I.head]).sub(x[I.neck]), _q);
    setModelRotation(pose, mp, B.head, _q);
    mp.fk(pose);
    // Limbs: minimal twist from the parent.
    const limb = (bone, toPoint) => {
      const par = PARENT[bone];
      _a.copy(OFFSET[bone + 1] || _a.set(0, -0.1, 0));
      _a.applyQuaternion(mp.q[par]).normalize(); // bind direction carried by the parent
      _b.copy(toPoint).sub(mp.p[bone]).normalize();
      _q2.setFromUnitVectors(_a, _b);
      _q.multiplyQuaternions(_q2, mp.q[par]);
      setModelRotation(pose, mp, bone, _q);
      mp.fk(pose);
    };
    for (const s of ['-1', '1']) {
      const sh = s === '1' ? B.shoulderR : B.shoulderL;
      limb(sh, x[I[`shoulder${s}`]]);
      limb(sh + 1, x[I[`elbow${s}`]]);
      limb(sh + 2, x[I[`wrist${s}`]]);
      // Hand: direction to the finger tips.
      const par = sh + 2;
      _a.copy(P[I[`tip${s}`]].bind).sub(P[I[`wrist${s}`]].bind).applyQuaternion(mp.q[par]).normalize();
      _b.copy(x[I[`tip${s}`]]).sub(x[I[`wrist${s}`]]).normalize();
      _q.multiplyQuaternions(_q2.setFromUnitVectors(_a, _b), mp.q[par]);
      setModelRotation(pose, mp, sh + 3, _q);
      mp.fk(pose);
      const th = s === '1' ? B.thighR : B.thighL;
      limb(th, x[I[`knee${s}`]]);
      limb(th + 1, x[I[`ankle${s}`]]);
      _a.copy(P[I[`toe${s}`]].bind).sub(P[I[`ankle${s}`]].bind).applyQuaternion(mp.q[th + 1]).normalize();
      _b.copy(x[I[`toe${s}`]]).sub(x[I[`ankle${s}`]]).normalize();
      _q.multiplyQuaternions(_q2.setFromUnitVectors(_a, _b), mp.q[th + 1]);
      setModelRotation(pose, mp, th + 2, _q);
      this.soles[s === '1' ? 1 : 0] = 1 - 2 * (_q.x * _q.x + _q.z * _q.z);
      mp.fk(pose);
    }
  }

  // Gun transform from its three points (model space).
  gunXf(out, fold = true) {
    if (!this.hasGun) return null;
    if (fold) this._foldLegs();
    const [b, m, t] = this.gx;
    frameRotation(_a.copy(this.gl[1]).sub(this.gl[0]), _c.copy(this.gl[2]).sub(this.gl[0]), _b.copy(m).sub(b), _d.copy(t).sub(b), out.q);
    out.p.copy(this.gl[0]).applyQuaternion(out.q).negate().add(b);
    return out;
  }

  center(out) {
    return out.copy(this.x[I.pelvis]);
  }
}
