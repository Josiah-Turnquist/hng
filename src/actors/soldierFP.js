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
import { rightRow, leftRow, ROW_L, ROW_R } from './handFit.js';

const ARM = {
  [-1]: new Set([B.upperArmL, B.forearmL, B.handL, ...Object.values(FINGER_BONES[-1]).flat()]),
  [1]: new Set([B.upperArmR, B.forearmR, B.handR, ...Object.values(FINGER_BONES[1]).flat()]),
};
const _v = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _v3 = new THREE.Vector3(),
  _a = new THREE.Vector3(),
  _b = new THREE.Vector3(),
  _c = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion();
const _hs = new THREE.Vector3(),
  _he = new THREE.Vector3(),
  _ik = new THREE.Vector3(),
  _ik2 = new THREE.Vector3();
// How the support hand cups a round part (soldierArms.js), and what it likes in
// first person: rolled a little onto the part's near side and turned across it,
// so the shooter sees the knuckles along it and the thumb on its left flank.
const holdXf = SoldierArms.prototype._holdXf;
const HOLD_TH = 0.67,
  HOLD_AL = 0.52;
const CUP = { cy: -0.06, cup: 0.004, tilt: 0, thumbAlong: true }; // (a gun with no fit)
const MOVE = 0.11; // a hand goes from one hold or part to the next in this time (s)

// Two-bone arm IK for the first-person arms: the elbow for wrist W, bending
// toward pole. When W is out of the arm's reach (or too close), the shoulder,
// which is never in view, is moved along the line to it, so the forearm always
// ends exactly at the wrist. Writes the shoulder used to outS, the elbow to outE.
function armIK(S, W, pole, outS, outE) {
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
    const { b, info } = buildOutfit(faction, cls, (variant ?? v0) % nv, 0, role, { bakes: false, camo });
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

  setWeapon(gun, kind) {
    this.info = gun ? weaponInfo(gun, kind) : null;
    // The support hand on a fore-end, tube or magazine: the ways it may lie
    // round it, worked out once (gun space), and the way it lies now.
    // (A drum is cupped from below, as standing men hold it.)
    const drum = this.info?.drum;
    const h = (this.fore = (drum ? this.info.front : this.info?.hold) || null);
    this.foreFit = (drum ? this.info.fit?.F : this.info?.fit?.L) || null;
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
  // what the hand is at (it goes over to a new thing in a moment, not at once) }.
  // dt: the time since the last frame (s).
  place(side, shoulder, G, target, dt = 1) {
    const info = this.info;
    if (side > 0 || !this._occSet) this._occ(info ? G : null);
    this._occSet = true;
    const hb = side > 0 ? B.handR : B.handL;
    const ua = side > 0 ? B.upperArmR : B.upperArmL;
    const H = (this._h ||= { [1]: new Xf(), [-1]: new Xf() })[side];
    // The support hand on a fore-end, a tube or a magazine ahead of the trigger.
    const fore = side < 0 && info && G && this.fore && target.mode === 'grip';
    if (side < 0) this.foreHeld = !!fore;
    if (fore) this._foreHold(G, shoulder, target.pole, H, dt);
    else if (info && G && target.mode !== 'point' && (side > 0 || info.qLG)) {
      handFromGun(G, side > 0 ? info.qHG : info.qLG, side > 0 ? info.tHG : info.tLG, H);
    } else if (info && G) {
      // Work with the fingertips at a point (bolt, magazine, clip), the hand
      // turned as on its grip.
      // (At a bolt or its handle the handle lies in the crook of the bent
      // fingers, the hand outside the gun; the left hand there lies as the right
      // one would on that side.)
      const bolt = target.at === 'bolt';
      if (bolt && side < 0) {
        H.q.copy(G.q).multiply(_q.set(-info.qHG.x, info.qHG.y, info.qHG.z, info.qHG.w));
      } else if (side > 0 || info.qLG) handFromGun(G, side > 0 ? info.qHG : info.qLG, side > 0 ? info.tHG : info.tLG, H);
      else H.q.copy(G.q);
      const tip = (bolt ? _v.set(side * -0.03, -0.095, -0.015) : _v.set(side * -0.02, -0.11, -0.025)).applyQuaternion(H.q);
      H.p.copy(target.point).sub(tip);
    }
    // From one thing to the next in a moment: from where it was on the gun.
    if (info && G && this.now) {
      const at = target.at || target.mode;
      const N = (this.now[side] ||= { at, t: 1, from: new Xf(), is: new Xf(), fit: target.mode === 'grip' ? 1 : 0 });
      if (N.at !== at) {
        N.at = at;
        N.t = 0;
        N.from.copy(N.is);
      }
      N.t = Math.min(1, N.t + dt / MOVE);
      const Gi = _q.copy(G.q).invert();
      if (N.t < 1) {
        const w = 1 - N.t * N.t * (3 - 2 * N.t);
        H.p.lerp(_v.copy(N.from.p).applyQuaternion(G.q).add(G.p), w);
        H.q.slerp(_q2.copy(G.q).multiply(N.from.q), w);
      }
      N.is.p.copy(H.p).sub(G.p).applyQuaternion(Gi);
      N.is.q.copy(Gi).multiply(H.q);
    }
    // Two-bone IK, the elbow on the side of the pole; the unseen shoulder gives
    // way along the arm when the hand is out of reach, so the hand always meets
    // the end of the forearm.
    const W = H.p;
    const S = (this._s ||= new THREE.Vector3());
    const E = (this._e ||= new THREE.Vector3());
    armIK(shoulder, W, target.pole, S, E);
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
    set(ua, S, qU);
    // Forearm: twisted with the hand (its thumb side).
    const qF = new THREE.Quaternion();
    d0.copy(BIND[ua + 2]).sub(BIND[ua + 1]);
    frameRotation(d0, fwd, new THREE.Vector3().copy(W).sub(E), new THREE.Vector3(0, 0, -1).applyQuaternion(H.q), qF);
    set(ua + 1, E, qF);
    set(hb, W, H.q);
    // Fingers: as fitted to the gun; working at a part, or on a thing with no
    // fit, bent by the curl asked for.
    const c = target.curl || [1, 0.55, 0.8];
    const row = !info?.fit || info.kind === 'grenade' ? null : side > 0 ? this.rowR : fore ? this.rowL : info.fit.V;
    let w = 0;
    if (row) {
      const N = this.now[side];
      const want = target.mode === 'grip' ? 1 : 0;
      N.fit += (want - N.fit) * (1 - Math.exp(-22 * dt));
      if (Math.abs(want - N.fit) < 0.01) N.fit = want;
      w = N.fit;
      if (side > 0) this.onTrigger += ((target.trigger || 0) - this.onTrigger) * (1 - Math.exp(-18 * dt));
    }
    if (w < 1) {
      const wrap = target.mode === 'grip' && info ? (side > 0 ? info.gripRadius : fore ? this.fore.r : info.leftGrip === 'vertical' ? info.vertRadius : info.foreRadius) : 0;
      if (fore) CUP.tilt = this.fore.flat ? 0 : Math.tan(this.holdAl);
      poseHand(this.pose, side, c[0], c[1], c[2], 0, wrap, fore ? CUP : undefined);
    }
    if (w > 0) poseFitted(this.pose, side, row, this.onTrigger, w);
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
