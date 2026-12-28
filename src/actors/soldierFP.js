// First-person arms: the player's own sleeves and hands, cut from his outfit
// and person (so the cuffs, rolled sleeves, patches and skin match his soldier)
// and skinned to a flat copy of the soldier skeleton whose bones are placed in
// the view directly: shoulder to elbow to wrist by two-bone IK, the hand from
// the gun's grip anchors exactly as the third-person soldier holds it, the
// fingers lying on the gun as fitted to its shape (handFit.js).
//
//   const arms = new FirstPersonArms(textures, { faction, cls, seed, role });
//   scene.add(arms.root);
//   arms.setWeapon(gun, kind);   // a buildGun() result
//   arms.place(side, shoulder, gunXf | null, { point, mode, pole });
import * as THREE from 'three';
import { B, BIND, BONE_NAMES, BONE_COUNT, OFFSET, LEN, FINGER_BONES, Pose, frameRotation, poseHand, poseFitted } from './soldierRig.js';
import { SkinBuilder } from './soldierGeo.js';
import { soldierMaterial, setSoldierWear } from './soldierMaterials.js';
import { buildOutfit, buildPerson, personParams, variantCount, mulberry } from './soldierKit.js';
import './soldierKitUS.js';
import './soldierKitGE.js';
import './soldierKitSU.js';
import { SoldierArms, weaponInfo, handFromGun, Xf } from './soldierArms.js';
import { rightRow, leftRow, decode, ROW_L, ROW_R } from './handFit.js';
import { HOLDS_FP } from './handHoldsFP.js';

const ARM = {
  [-1]: new Set([B.upperArmL, B.forearmL, B.handL, ...Object.values(FINGER_BONES[-1]).flat()]),
  [1]: new Set([B.upperArmR, B.forearmR, B.handR, ...Object.values(FINGER_BONES[1]).flat()]),
};
const FINGER_LIST = { [-1]: Object.values(FINGER_BONES[-1]).flat(), [1]: Object.values(FINGER_BONES[1]).flat() };
const _v = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _v3 = new THREE.Vector3(),
  _a = new THREE.Vector3(),
  _b = new THREE.Vector3(),
  _c = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _q3 = new THREE.Quaternion();
const _hs = new THREE.Vector3(),
  _he = new THREE.Vector3(),
  _ik = new THREE.Vector3(),
  _ik2 = new THREE.Vector3(),
  _ikQ = new THREE.Quaternion();
// How the support hand cups a round part (soldierArms.js), and what it likes in
// first person: rolled a little onto the part's near side and turned across it,
// so the shooter sees the knuckles along it and the thumb on its left flank.
const holdXf = SoldierArms.prototype._holdXf;
const HOLD_TH = 0.67,
  HOLD_AL = 0.52;
const CUP = { cy: -0.06, cup: 0.004, tilt: 0, thumbAlong: true }; // (a gun with no fit)
// A hand goes from one hold or part to the next at this pace (m/s), in no less
// and no more than these times (s), swinging out clear of the gun on the way.
const PACE = 2.9,
  MOVE = [0.09, 0.26],
  SWING_OUT = 0.5;
const OVER = new Set(['cover', 'clip', 'slide', 'round', 'roundSide', 'pistolClip', 'pistolRound', 'shell']); // what is worked from above the gun
// The jobs that are done with the hand fitted for another.
export const FITTED = { aimedBolt: 'bolt', loadBolt: 'bolt', belt: 'mag', chargeL: 'charge', chargeBelt: 'charge', pistolClip: 'clip', pistolRound: 'round' };
const HAND_STEP = 0.07, // the most a hand on its way covers in a 60th of a second, as he sees it (m, and rad)
  HAND_TURN = 0.48;
const FINGER_PACE = 28 * (Math.PI / 180); // the most a finger's joint turns in a 60th of a second

// The hands fitted to the parts of a gun that are worked (tools/fit_hands_fp.mjs),
// unpacked once per model: { job: { side, part, q, p, row } }.
const worked = new Map();
function worksOf(name) {
  name = (name || '').split('+')[0];
  let W = worked.get(name);
  if (W === undefined) {
    let h = HOLDS_FP[name];
    if (typeof h === 'string') h = HOLDS_FP[h];
    W = h ? Object.fromEntries(Object.entries(h).map(([job, [side, part, at, row]]) => [job, { side, part, p: new THREE.Vector3(at[0], at[1], at[2]).multiplyScalar(1e-4), q: new THREE.Quaternion(at[3], at[4], at[5], at[6]).normalize(), row: decode(row) }])) : null;
    worked.set(name, W);
  }
  return W;
}

// How far the upper arm (turned as U, along a) turns about itself so that little of
// the turn of the forearm (F, along b) is left in the elbow (rad). What is left is
// most where they are a quarter turn apart, and none half a turn apart, so that there
// is no moment at which it goes over from one side to the other.
const _t0 = new THREE.Quaternion(),
  _t1 = new THREE.Quaternion(),
  _t2 = new THREE.Vector3();
const ELBOW_LEFT = 0.5;
export function elbowTurn(U, F, a, b) {
  _t0.copy(U).invert().multiply(F);
  _t1.setFromUnitVectors(b, _t2.copy(b).applyQuaternion(_t0)).invert().multiply(_t0);
  const t = 2 * Math.atan2(_t1.x * b.x + _t1.y * b.y + _t1.z * b.z, _t1.w);
  return t - ELBOW_LEFT * Math.sin(t);
}

// Two-bone arm IK for the first-person arms: the elbow for wrist W, bending
// toward pole. When W is out of the arm's reach (or too close), the shoulder,
// which is never in view, is moved along the line to it, so the forearm always
// ends exactly at the wrist. Writes the shoulder used to outS, the elbow to outE.
export function armIK(S, W, pole, outS, outE) {
  const L1 = LEN.upperArm,
    L2 = LEN.forearm;
  const d = _ik.copy(W).sub(S);
  const dist = d.length() || 1e-6;
  d.divideScalar(dist);
  const want = Math.min(L1 + L2 - 0.004, Math.max(Math.abs(L1 - L2) + 0.02, dist));
  outS.copy(W).addScaledVector(d, -want);
  const a = (L1 * L1 - L2 * L2 + want * want) / (2 * want);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const p = _ik2.copy(pole).addScaledVector(d, -pole.dot(d));
  if (p.lengthSq() < 1e-10) p.set(0, -1, 0).addScaledVector(d, d.y);
  p.normalize();
  return outE.copy(outS).addScaledVector(d, a).addScaledVector(p, h);
}

// How far a wrist bends (rad): to the palm or the back of the hand, to the side
// of the little finger (a fist round a grip lies that way by itself), and to the
// thumb's side.
const WRIST = [60, 52, 28].map((a) => a * (Math.PI / 180));

// No wrist bends further than a man's: when the forearm comes in on a hand
// (wrist W, turned q) at more than that, it is swung round the wrist until it does
// not, and the elbow outE and the unseen shoulder outS go with it.
// (much: 0..1, how much of the way.)
export function easeWrist(W, q, S, outS, outE, much = 1) {
  const d = _ik.copy(W).sub(outE).normalize().applyQuaternion(_ikQ.copy(q).invert());
  const a = Math.acos(Math.max(-1, Math.min(1, -d.y)));
  const h = Math.hypot(d.x, d.z);
  if (h < 1e-6) return;
  const cx = d.x / h,
    cz = d.z / h;
  const most = 1 / Math.hypot(cx / WRIST[0], cz / WRIST[cz < 0 ? 1 : 2]);
  if (a <= most) return;
  const to = a + (most - a) * much;
  d.set(cx * Math.sin(to), -Math.cos(to), cz * Math.sin(to)).applyQuaternion(q);
  outE.copy(W).addScaledVector(d, -LEN.forearm);
  // (The upper arm from where the shoulder is, as near as it reaches.)
  _ik2.copy(S).sub(outE);
  if (_ik2.lengthSq() < 1e-8) _ik2.set(0, 1, 0);
  outS.copy(outE).addScaledVector(_ik2.normalize(), LEN.upperArm);
}

// Copy the triangles of a builder that belong to the arms (by their dominant
// bone); anything else they lean on (shoulder cap: clavicle, chest) is moved
// onto the upper arm of that side.
function cutArms(src, dst) {
  const map = new Map();
  const dom = (i) => {
    let best = 0;
    for (let k = 1; k < 4; k++) if (src.sw[i * 4 + k] > src.sw[i * 4 + best]) best = k;
    return src.si[i * 4 + best];
  };
  const sideOf = (bone) => (ARM[1].has(bone) ? 1 : ARM[-1].has(bone) ? -1 : 0);
  const add = (i, side) => {
    let j = map.get(i);
    if (j !== undefined) return j;
    j = dst.count;
    dst.pos.push(src.pos[i * 3], src.pos[i * 3 + 1], src.pos[i * 3 + 2]);
    dst.nor.push(src.nor[i * 3], src.nor[i * 3 + 1], src.nor[i * 3 + 2]);
    dst.uv.push(src.uv[i * 2], src.uv[i * 2 + 1]);
    dst.col.push(src.col[i * 3], src.col[i * 3 + 1], src.col[i * 3 + 2]);
    dst.mat.push(src.mat[i * 2], src.mat[i * 2 + 1]);
    dst.prim.push(0);
    for (let k = 0; k < 4; k++) {
      const b = src.si[i * 4 + k];
      dst.si.push(ARM[side].has(b) ? b : side > 0 ? B.upperArmR : B.upperArmL);
      dst.sw.push(src.sw[i * 4 + k]);
    }
    map.set(i, j);
    return j;
  };
  for (let t = 0; t < src.idx.length; t += 3) {
    const a = src.idx[t],
      b = src.idx[t + 1],
      c = src.idx[t + 2];
    const sa = sideOf(dom(a)),
      sb = sideOf(dom(b)),
      sc = sideOf(dom(c));
    if (!sa || sa !== sb || sa !== sc) continue;
    dst.idx.push(add(a, sa), add(b, sa), add(c, sa));
  }
  return dst;
}

// How far down a hand right under his eye goes (m).
const UNDER = 0.16;
const ramp = (x, a, b) => {
  const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
export class FirstPersonArms {
  constructor(textures, { faction = 'US', cls = 'infantry', seed = 1, role = 'rifle', variant, camo = null } = {}) {
    this.root = new THREE.Group();
    this.root.name = 'fp-arms';
    this.bones = BONE_NAMES.map((n) => {
      const b = new THREE.Bone();
      b.name = n;
      this.root.add(b);
      return b;
    });
    this.skeleton = new THREE.Skeleton(
      this.bones,
      BIND.map((p) => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)),
    );
    this.material = soldierMaterial(textures, { viewmodel: true });
    this.pose = new Pose();
    this.info = null;
    this.mesh = null;
    this.setOutfit({ faction, cls, seed, role, variant, camo });
  }

  // Rebuild the arms for a soldier (the same seed rules as SoldierModel).
  // (camo: a camouflage print the uniform is made in, as SoldierModel's.)
  setOutfit({ faction = 'US', cls = 'infantry', seed = 1, role = 'rifle', variant, camo = null } = {}) {
    const rng = mulberry(seed * 9973 + 17);
    const v0 = Math.floor(rng() * 1000);
    const person = personParams(faction, rng);
    const nv = variantCount(faction, cls);
    // (Without the baked shading of the body round them: these arms are held up.)
    const { b, info } = buildOutfit(faction, cls, (variant ?? v0) % nv, 0, role, { bakes: false, camo, ownView: true });
    const arms = cutArms(b, new SkinBuilder(1));
    cutArms(buildPerson(person, 0, info), arms);
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.root.remove(this.mesh);
    }
    setSoldierWear(this.skeleton, seed, person); // the same wear as his body in the world
    const geo = arms.toGeometry();
    const m = new THREE.SkinnedMesh(geo, this.material);
    m.bind(this.skeleton, new THREE.Matrix4());
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = false;
    this.mesh = m;
    this.root.add(m);
    this.key = `${faction}|${cls}|${seed}|${role}|${variant}|${camo || ''}`;
  }

  // rest: where its parts stand at rest ({ name: { p, q } }).
  setWeapon(gun, kind, rest = null) {
    this.info = gun ? weaponInfo(gun, kind) : null;
    this.works = gun ? worksOf((gun.root || gun).name) : null;
    // (A drum or a pan: a hand goes round it. One on top of the gun: over it.)
    const mag = this.info?.parts?.mag || this.info?.parts?.magazine;
    const size = mag ? new THREE.Box3().setFromObject(mag, true).getSize(_v).toArray().sort((a, b) => b - a) : [0, 0];
    this.broadMag = size[1] > 0.11;
    this.magOnTop = !!mag && (rest?.mag?.p.y ?? mag.position.y) > 0.03;
    this.partRest = rest || Object.fromEntries(Object.entries(this.info?.parts || {}).map(([n, p]) => [n, { p: p.position.clone(), q: p.quaternion.clone() }]));
    // The support hand on a fore-end, tube or magazine: the ways it may lie
    // round it, worked out once (gun space), and the way it lies now.
    // (A drum is cupped from below, and a machine gun held by its barrel jacket,
    // as standing men hold them: by the stock, as lying ones do, the hand would
    // be out of sight behind the gun.)
    const front = this.info?.front;
    const h = (this.fore = front || this.info?.hold || null);
    this.foreFit = (front ? this.info.fit?.F : this.info?.fit?.L) || null;
    this.ways = [];
    this.holdTh = null;
    if (h) {
      const F = this.foreFit,
        X = new Xf();
      for (let i = 0; i <= 6; i++)
        for (let j = 0; j <= 5; j++) {
          const th = h.th[0] + ((h.th[1] - h.th[0]) * i) / 6,
            al = h.al[0] + ((h.al[1] - h.al[0]) * j) / 5;
          this._holdAt(h, F, th, al, X);
          const like = h.axis.y > 0.5 ? h.th[2] : HOLD_TH;
          this.ways.push({ th, al, w: X.p.clone(), f: new THREE.Vector3(0, -1, 0).applyQuaternion(X.q), cost: Math.abs(th - like) + 0.15 * Math.abs(al - (h.axis.y > 0.5 ? h.al[2] : HOLD_AL)) });
        }
    }
    this.rowR ||= new Float32Array(ROW_R);
    this.rowL ||= new Float32Array(ROW_L);
    if (this.info?.fit) rightRow(this.info.fit.R, 0, this.rowR);
    this._fingers = null; // (a new gun comes up already held)
    this.now = { [1]: null, [-1]: null }; // where each hand was, on the gun, and what it was at
    this.onTrigger = 0;
    this._occ(null);
  }

  // The support hand on the held part, rolled by th and turned by al, as it
  // fits this gun. (Gun space.)
  _holdAt(h, F, th, al, X) {
    holdXf(h, th, al, 0, X);
    if (F) {
      const row = leftRow(F, (th - h.th[0]) / (h.th[1] - h.th[0]), (al - h.al[0]) / (h.al[1] - h.al[0]), 0, (this.rowL ||= new Float32Array(ROW_L)));
      X.p.add(_v.set(-row[0], row[1], row[2]).applyQuaternion(X.q));
    }
    return X;
  }

  // What a job is fitted as, and which hand does it (1 right, -1 left).
  workOf(job) {
    return this.works?.[FITTED[job] || job];
  }
  sideOf(job) {
    return this.workOf(job)?.side || 1;
  }

  // The hand that works a part (viewmodel.js jobOf), as fitted to it, where that
  // part is now: { side, at, p, q (gun space), row }; null: nothing to hold.
  // lift: how far a turning bolt's handle is up (0 .. 1).
  // loose: what is held that is no part of the gun, and how far it is from
  // where it goes (weapons/models/rounds.js).
  workHold(job, step, u, lift = 0, loose = null) {
    if (job === 'aimedBolt' || job === 'loadBolt') job = 'bolt';
    const W = this.workOf(job);
    if (!W) return null;
    const out = ((this._work ||= {})[W.side] ||= { p: new THREE.Vector3(), q: new THREE.Quaternion() });
    out.side = W.side;
    out.at = job;
    out.row = W.row;
    out.p.copy(W.p);
    out.q.copy(W.q);
    const part = W.part && this.info.parts[W.part],
      R = W.part && this.partRest[W.part];
    const up = this.works.boltUp;
    if (job === 'bolt' && up) {
      // Round with the handle's end, the hand turning as it was fitted to it
      // with the handle down and up.
      const K = _a.copy(this.info.anchors.boltHandle).sub(R.p);
      const K1 = _b.copy(K).applyAxisAngle(_c.set(0, 0, 1), Math.PI / 2);
      const off = _hs.copy(out.p).sub(R.p).sub(K).lerp(_v.copy(up.p).sub(R.p).sub(K1), lift);
      const back = part.position.z - R.p.z;
      out.p.copy(K).applyAxisAngle(_c, (lift * Math.PI) / 2).add(off).add(R.p);
      out.p.z += back;
      out.q.slerp(up.q, lift);
      out.row = this._boltRow ||= new Float32Array(ROW_L);
      for (let i = 0; i < ROW_L; i++) out.row[i] = W.row[i] + (up.row[i] - W.row[i]) * lift;
    } else if (part) {
      // As it lay on the part at rest, wherever the part has gone.
      _q.copy(part.quaternion).multiply(_q2.copy(R.q).invert());
      out.p.sub(R.p).applyQuaternion(_q).add(part.position);
      out.q.premultiply(_q);
    } else if (loose?.at[job]) out.p.add(loose.off);
    return out;
  }

  // The gun's occluding capsules for the arms' shading (soldierMaterial, first
  // person): the fore-end (or launcher tube, or front grip) round the left
  // hand's hold, the grip in the right hand, and the stock between them.
  // Sizes from the hold radii (est. stock 4 cm deep).
  _occ(G) {
    const u = this.material.userData.gunOcc?.value;
    if (!u) return;
    const info = this.info;
    if (!info || !G) {
      for (const v of u) v.set(0, 0, 0, 0);
      return;
    }
    const an = info.anchors;
    // (G: the gun's world transform { q, p }.)
    const set = (i, a, b, r) => {
      _v.copy(a).applyQuaternion(G.q).add(G.p);
      _v2.copy(b).applyQuaternion(G.q).add(G.p);
      u[i * 2].set(_v.x, _v.y, _v.z, r);
      u[i * 2 + 1].set(_v2.x, _v2.y, _v2.z, 0);
    };
    const g = info.gripAxis;
    set(1, _a.copy(an.gripR).addScaledVector(g, -0.05), _b.copy(an.gripR).addScaledVector(g, 0.05), info.gripRadius);
    if (an.gripL) {
      const L = an.gripL;
      if (info.leftGrip === 'vertical') {
        const gl = _v3.set(0, -Math.cos(info.vertRake), Math.sin(info.vertRake));
        set(0, _a.copy(L).addScaledVector(gl, -0.045), _b.copy(L).addScaledVector(gl, 0.045), info.vertRadius);
      } else {
        const c = info.leftGrip === 'tube' ? _c.set(0, 0, L.z) : _c.copy(L);
        set(0, _a.copy(c).setZ(c.z + 0.11), _b.copy(c).setZ(c.z - 0.11), info.foreRadius);
      }
      if (info.leftGrip !== 'tube' && info.kind !== 'pistol' && info.kind !== 'binoculars') set(2, _a.copy(an.gripR).lerp(L, 0.15), _b.copy(an.gripR).lerp(L, 0.85), 0.02);
      else u[4].w = 0;
    } else {
      u[0].w = 0;
      u[4].w = 0;
    }
  }

  // The support hand on what it holds, as the shooter sees it: of the ways it
  // may lie round it, the one that keeps the wrist straightest for the line the
  // forearm comes in on from its shoulder, gone over to smoothly. Writes the
  // hand's world transform to H.
  _foreHold(G, S, pole, H, dt) {
    const h = this.fore;
    let best = Infinity,
      way = null;
    for (const T of this.ways) {
      if (T.cost >= best) continue;
      const W = _c.copy(T.w).applyQuaternion(G.q).add(G.p);
      armIK(S, W, pole, _hs, _he);
      const fa = W.sub(_he).normalize();
      const cost = T.cost + Math.acos(Math.max(-1, Math.min(1, fa.dot(_v2.copy(T.f).applyQuaternion(G.q)))));
      if (cost < best) {
        best = cost;
        way = T;
      }
    }
    const k = this.holdTh === null ? 1 : 1 - Math.exp(-9 * dt);
    this.holdTh = (this.holdTh ?? 0) + (way.th - (this.holdTh ?? 0)) * k;
    this.holdAl = (this.holdAl ?? 0) + (way.al - (this.holdAl ?? 0)) * k;
    this._holdAt(h, this.foreFit, this.holdTh, this.holdAl, H);
    H.p.applyQuaternion(G.q).add(G.p);
    H.q.premultiply(G.q);
  }

  // Place one arm. side 1 right, -1 left; shoulder: world position of the
  // shoulder joint; G: the gun's world transform (Xf); target: { mode: 'grip' |
  // 'point' | 'hidden', point (world, for 'point'), pole (world direction the
  // elbow bends toward), curl: [fingers, index, thumb], trigger: how far the
  // shooting finger is from the frame to the trigger (0..1), at: a name for
  // what the hand is at (it goes over to a new thing in a moment, not at once),
  // low: how far it is let down below its hold, out of the picture (0 .. 1) }.
  // dt: the time since the last frame (s).
  place(side, shoulder, G, target, dt = 1) {
    const info = this.info;
    if (side > 0 || !this._occSet) this._occ(info && !target.open ? G : null); // (what he has let go of shades his palm no more)
    this._occSet = true;
    const hb = side > 0 ? B.handR : B.handL;
    const ua = side > 0 ? B.upperArmR : B.upperArmL;
    const H = (this._h ||= { [1]: new Xf(), [-1]: new Xf() })[side];
    // The support hand on a fore-end, a tube or a magazine ahead of the trigger.
    // (own: a hold fitted for his own view, where the plain one is not good enough.)
    const own = target.mode === 'grip' && G ? (side > 0 ? this.works?.hold : this.works?.holdL) : null;
    const fore = side < 0 && info && G && this.fore && target.mode === 'grip' && !own;
    if (side < 0) this.foreHeld = !!fore;
    if (fore) {
      this._foreHold(G, shoulder, target.pole, H, dt);
      // (A drum it holds the gun by comes away in it.)
      const mag = info.drum && target.withMag && info.magPart;
      if (mag) H.p.add(_v.copy(mag.position).sub(this.partRest[mag.name]?.p || mag.position).applyQuaternion(G.q));
    }
    else if (own) {
      H.q.copy(G.q).multiply(own.q);
      H.p.copy(own.p);
      const mag = side < 0 && info.drum && target.withMag && info.magPart;
      if (mag) H.p.add(mag.position).sub(this.partRest[mag.name]?.p || mag.position);
      H.p.applyQuaternion(G.q).add(G.p);
    } else if (target.mode === 'free') {
      // (With no gun in it: where he is told, as it is.)
      H.q.copy(target.hand.q);
      H.p.copy(target.hand.p);
    } else if (target.mode === 'work') {
      H.q.copy(G.q).multiply(target.hold.q);
      H.p.copy(target.hold.p).applyQuaternion(G.q).add(G.p);
    }
    else if (info && G && target.mode !== 'point' && (side > 0 || info.qLG)) {
      handFromGun(G, side > 0 ? info.qHG : info.qLG, side > 0 ? info.tHG : info.tLG, H);
    } else if (info && G) {
      // The fingertips at a point, the hand turned as on its grip.
      if (side > 0 || info.qLG) handFromGun(G, side > 0 ? info.qHG : info.qLG, side > 0 ? info.tHG : info.tLG, H);
      else H.q.copy(G.q);
      H.p.copy(target.point).sub(_v.set(side * -0.02, -0.11, -0.025).applyQuaternion(H.q));
    }
    // (Down out of the picture with it: opened and off to its side first, clear of the stock.)
    const low = this.eye && target.low ? target.low : 0;
    if (low) H.p.add(_v.set(side * 0.08 * ramp(low, 0.05, 0.5), -UNDER * ramp(low, 0.35, 1), 0).applyQuaternion(this.eye.quaternion));
    // From one thing to the next in a moment: from where it was on the gun.
    if (info && G && this.now) {
      const on = target.on || G; // (the gun itself, where G is turned for the hand's sake)
      const at = target.at || target.mode;
      const N = (this.now[side] ||= { at, was: at, t: 1, T: MOVE[0], out: 0, from: new Xf(), is: new Xf() });
      const Gi = _q.copy(on.q).invert();
      if (N.at !== at) {
        N.at = at;
        N.t = 0;
        N.from.copy(N.is);
        const far = _v.copy(H.p).sub(on.p).applyQuaternion(Gi).distanceTo(N.is.p);
        N.T = far / PACE;
        // (Round a box or drum of belt, further.)
        const round = (a) => a === 'belt' || (a === 'mag' && this.broadMag);
        const wide = round(at) || round(N.was);
        // (The shooting finger comes off the trigger at once as the hand goes.)
        N.trig = side > 0 && N.was === 'grip';
        N.late = wide ? (round(at) ? 1 : -1) : 0;
        // (Round the tail of a rocket too, to get behind it.)
        N.out = wide || at === 'rocketPush' || N.was === 'rocketPush' ? 0.125 : Math.min(0.08, far * SWING_OUT);
        // (Over the top of the gun, or under it.)
        const over = OVER.has(at) || OVER.has(N.was) || (wide && this.magOnTop);
        if (over) N.out *= 1.6;
        // (As long as the whole way takes, out and in with it.)
        N.T = Math.min(MOVE[1], Math.max(MOVE[0], N.T, (far + N.out) / PACE));
        // (Up from where it was let down, as straight and as fast as it can.)
        if (N.low > 0.5) (N.T = MOVE[0] / 2), (N.out = 0);
        N.was = at;
      }
      N.low = low;
      N.t = Math.min(1, N.t + dt / N.T);
      if (N.t < 1) {
        // (Out from what it held first, or in to what it goes to last.)
        const a = N.late < 0 ? N.t ** 1.6 : N.late > 0 ? 1 - (1 - N.t) ** 1.6 : N.t;
        const b = N.late < 0 ? N.t ** 0.7 : N.late > 0 ? 1 - (1 - N.t) ** 0.7 : N.t;
        const w = 1 - a * a * (3 - 2 * a);
        // (It leaves what it held, and comes to what it takes hold of, the back of
        // the hand first and the palm first: that way the fingers clear it.)
        const off = _v2.set(side * (1 - N.t), 0, 0).applyQuaternion(_q2.copy(on.q).multiply(N.from.q)).add(_v3.set(side * N.t, 0, 0).applyQuaternion(H.q));
        if (N.late && !this.magOnTop) off.add(_v3.set(side, 0, 0).applyQuaternion(on.q));
        if (off.lengthSq() < 0.09) off.add(_v3.set(side * 0.85, -0.5, 0).applyQuaternion(on.q));
        off.normalize();
        H.p.lerp(_v.copy(N.from.p).applyQuaternion(on.q).add(on.p), w);
        H.p.addScaledVector(off, N.out * Math.sin(Math.PI * b) ** 0.55);
        H.q.slerp(_q2.copy(on.q).multiply(N.from.q), w);
      }
      // However the gun itself is moving, no faster than a quick hand.
      if (this.eye) {
        const E = this.eye;
        const p = _v.copy(H.p).sub(E.position).applyQuaternion(_q2.copy(E.quaternion).invert());
        const q = _q2.multiply(H.q);
        if (N.seen && dt < 0.5 && (N.t < 1 || N.lag)) {
          const k = Math.max(1, dt * 60);
          const d = p.distanceTo(N.seen.p) / (HAND_STEP * k),
            a = q.angleTo(N.seen.q) / (HAND_TURN * k);
          if (d > 1) p.lerpVectors(N.seen.p, p, 1 / d);
          if (a > 1) q.copy(_q3.copy(N.seen.q).slerp(q, 1 / a));
          N.lag = d > 1 || a > 1;
          if (d > 1) H.p.copy(p).applyQuaternion(E.quaternion).add(E.position);
          if (a > 1) H.q.copy(E.quaternion).multiply(q);
        }
        N.seen ||= new Xf();
        N.seen.p.copy(p);
        N.seen.q.copy(q);
      }
      N.is.p.copy(H.p).sub(on.p).applyQuaternion(Gi);
      N.is.q.copy(Gi).multiply(H.q);
    }
    // Two-bone IK, the elbow on the side of the pole; the unseen shoulder gives
    // way along the arm when the hand is out of reach, so the hand always meets
    // the end of the forearm.
    const W = H.p;
    const S = (this._s ||= new THREE.Vector3());
    const E = (this._e ||= new THREE.Vector3());
    armIK(shoulder, W, target.pole, S, E);
    // (A hand right under the eye, on the grip of a gun at the shoulder, is not
    // seen: that arm stays down out of the picture.)
    const ahead = this.eye ? -_v.copy(W).sub(this.eye.position).applyQuaternion(_q2.copy(this.eye.quaternion).invert()).z : 1;
    const seen = Math.max(0, Math.min(1, (ahead - 0.1) / 0.12));
    if (seen > 0) easeWrist(W, H.q, shoulder, S, E, seen);
    // How far the shoulder had to give (m; tests and tuning).
    (this.shoulderShift ||= { [1]: 0, [-1]: 0 })[side] = S.distanceTo(shoulder);
    const set = (bone, pos, q) => {
      this.bones[bone].position.copy(pos);
      this.bones[bone].quaternion.copy(q);
    };
    // Upper arm: the bind segment onto shoulder -> elbow, the forearm's side as the bend.
    const qU = new THREE.Quaternion();
    const d0 = new THREE.Vector3().copy(BIND[ua + 1]).sub(BIND[ua]),
      fwd = new THREE.Vector3(0, 0, -1);
    frameRotation(d0, fwd, new THREE.Vector3().copy(E).sub(S), new THREE.Vector3().copy(W).sub(E), qU);
    // Forearm: twisted with the hand (its thumb side).
    const qF = new THREE.Quaternion();
    const d1 = new THREE.Vector3().copy(BIND[ua + 2]).sub(BIND[ua + 1]);
    frameRotation(d1, fwd, new THREE.Vector3().copy(W).sub(E), new THREE.Vector3(0, 0, -1).applyQuaternion(H.q), qF);
    // (An elbow does not twist: the upper arm turns in its shoulder, which is out of
    // the picture, or the sleeve was wrung to a string there like a sweet's paper.)
    qU.multiply(_q.setFromAxisAngle(d0.normalize(), elbowTurn(qU, qF, d0, d1.normalize())));
    set(ua, S, qU);
    set(ua + 1, E, qF);
    set(hb, W, H.q);
    // Fingers: as fitted to the gun; working at a part, or on a thing with no
    // fit, bent by the curl asked for.
    const N = this.now?.[side];
    const moving = N && N.t < 1 ? Math.sin(Math.PI * N.t) ** (N.trig ? 0.5 : 0.6) : 0;
    const c = target.curl || [1, 0.55, 0.8];
    const row = target.open || target.mode === 'free' ? null : own ? own.row : target.mode === 'work' ? target.hold.row : !info?.fit || info.kind === 'grenade' ? null : side > 0 ? this.rowR : fore ? this.rowL : info.fit.V;
    if (side > 0) this.onTrigger += ((target.trigger || 0) - this.onTrigger) * (1 - Math.exp(-18 * dt));
    // (On its way from one thing to the next a hand opens a little.)
    const w = row && target.mode !== 'point' ? (1 - 0.6 * moving) * (1 - 0.9 * ramp(low, 0, 0.3)) : 0;
    if (w > 0) {
      if (w < 1) poseHand(this.pose, side, 0.3, 0.25, 0.2);
      poseFitted(this.pose, side, row, target.mode === 'grip' && !own ? this.onTrigger : 0, w);
    } else {
      const wrap = target.mode === 'grip' && info ? (side > 0 ? info.gripRadius : fore ? this.fore.r : info.leftGrip === 'vertical' ? info.vertRadius : info.foreRadius) : 0;
      if (fore) CUP.tilt = this.fore.flat ? 0 : Math.tan(this.holdAl);
      poseHand(this.pose, side, c[0], c[1], c[2], 0, wrap, fore ? CUP : undefined);
    }
    // No joint turns faster than a finger can.
    const F = ((this._fingers ||= {})[side] ||= FINGER_LIST[side].map(() => null));
    const most = FINGER_PACE * Math.max(1, dt * 60);
    FINGER_LIST[side].forEach((b, i) => {
      const q = this.pose.q[b];
      if (!F[i]) F[i] = q.clone();
      else if (dt < 0.5) {
        const a = F[i].angleTo(q);
        if (a > most) q.copy(_q.copy(F[i]).slerp(q, most / a));
      }
      F[i].copy(q);
    });
    for (const name of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
      const [b1, b2] = FINGER_BONES[side][name];
      const q1 = _q.copy(H.q).multiply(this.pose.q[b1]);
      const p1 = _v.copy(OFFSET[b1]).applyQuaternion(H.q).add(W);
      set(b1, p1, q1);
      const q2 = new THREE.Quaternion().copy(q1).multiply(this.pose.q[b2]);
      set(b2, _v2.copy(OFFSET[b2]).applyQuaternion(q1).add(p1), q2);
    }
    this.mesh.visible = true;
  }

  // How far the hand bone is from the end of the forearm (m): zero when the arm
  // holds together (tests).
  wristGap(side) {
    const fa = this.bones[side > 0 ? B.forearmR : B.forearmL];
    const end = _v.copy(BIND[side > 0 ? B.handR : B.handL]).sub(BIND[side > 0 ? B.forearmR : B.forearmL]).applyQuaternion(fa.quaternion).add(fa.position);
    return end.distanceTo(this.bones[side > 0 ? B.handR : B.handL].position);
  }

  dispose() {
    this.mesh?.geometry.dispose();
    this.root.removeFromParent();
  }
}
export { BONE_COUNT };
