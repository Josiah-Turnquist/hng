// Weapon handling for the soldier: where the gun is (shouldered, low ready,
// port arms when sprinting, pistols, grenades), the right hand holding the grip,
// the left hand reaching the support grip by two-bone IK, recoil, and the
// reload / bolt / throw / bandage / use gestures.
import * as THREE from 'three';
import { FINGER_BONES, B, BIND, LEN, PALM_X, solveTwoBone, setModelRotation, quatFromAxes, poseHand, poseFitted, gripCenter } from './soldierRig.js';
import { fitOf, rightRow, leftRow, ROW, ROW_R, ROW_L } from './handFit.js';
import { loadOf, boltOf, loadHold, loadHand, loadParts, restParts, showLoose, hideLoose } from './soldierReload.js';
import { GunRoom, ARM } from './soldierRoom.js';
import { clamp, lerp, smooth, ease, track, liftJoint, facing, AX, AY, AZ, qAxis, TAU, len2 } from './soldierAnim.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _q3 = new THREE.Quaternion(),
  _v = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _ep2 = new THREE.Vector3(),
  _v3 = new THREE.Vector3(),
  _m = new THREE.Matrix4();
const ROLL_MORE = 0.75; // how much further round the butt his left hand goes on a steep rise (rad)
// (Scratch for turning the shooting hand round the grip.)
const _bp = new THREE.Vector3(),
  _hAxis = new THREE.Vector3(),
  _hN0 = new THREE.Vector3(),
  _bu = new THREE.Vector3(),
  _rc = new THREE.Vector3(),
  _ra = new THREE.Vector3(),
  _rq = new THREE.Quaternion(),
  _re = new THREE.Vector3(),
  _rf = new THREE.Vector3(),
  _rd = new THREE.Vector3(),
  _rh = new THREE.Vector3(),
  _sa = new THREE.Vector3(),
  _sb = new THREE.Vector3(),
  _gu = new THREE.Vector3(),
  _gp = new THREE.Vector3(),
  _gq = new THREE.Vector3(),
  _gm = new THREE.Vector3(),
  _ge = new THREE.Vector3(),
  _gf = new THREE.Vector3();

// A transform (rotation + position), model space.
export class Xf {
  constructor() {
    this.q = new THREE.Quaternion();
    this.p = new THREE.Vector3();
  }
  copy(o) {
    this.q.copy(o.q);
    this.p.copy(o.p);
    return this;
  }
  lerp(o, t) {
    if (t <= 0) return this;
    if (t >= 1) return this.copy(o);
    this.q.slerp(o.q, t);
    this.p.lerp(o.p, t);
    return this;
  }
  // Place so that local point `anchor` lands on model point `at`.
  placeAnchor(anchor, at) {
    this.p.copy(anchor).applyQuaternion(this.q).negate().add(at);
    return this;
  }
  point(local, out) {
    return out.copy(local).applyQuaternion(this.q).add(this.p);
  }
}

// The shooting hand's thumb on some weapons, for some turns of that hand round
// the grip (which of HOLD.rolls: off the palm, across it, bent; rad). The fit
// (handHolds.js) has it on the weapon but up to 5 mm too far into the index
// finger or the palm; here it is as near to that as lies on the weapon's shape
// just as well and only touches the hand (tools/hand_check.mjs tells).
const THUMBS = {
  bar_m1918a2: { 2: [-0.21, -0.01, 0.35], 3: [-0.21, -0.01, 0.52] },
  bazooka_m1a1: { 4: [0.1, 0.56, 0.83, 0.002, 0, 0.003] }, // (its grip is thick: the hand is moved too, m)
  m1_carbine: { 0: [-0.21, 0.07, -0.04], 1: [-0.22, 0.04, 0.18], 2: [-0.22, -0.02, 0.16], 3: [-0.22, -0.25, 0.15], 4: [-0.19, -0.05, 0.7] },
  m1_garand: { 0: [0.13, 0.56, 0.87], 1: [-0.16, -0.11, -0.14], 2: [-0.22, 0.02, 0.37], 3: [-0.22, -0.01, 0.4], 4: [-0.17, -0.03, 0.6] },
  m3_greasegun: { 5: [-0.16, 0.18, 0.29], 6: [-0.05, 0.31, -0.03] },
  gewehr43: { 0: [-0.21, 0.05, 0.35], 1: [-0.2, 0.05, 0.42], 2: [-0.2, 0.04, 0.35], 3: [-0.2, -0.02, 0.35], 4: [-0.2, -0.42, 0.44], 5: [-0.14, -0.08, 0.79] },
  mg42: { 4: [-0.06, 0.32, -0.07], F: { 29: [0.51, 0, 0.21] } }, // (F: the other hand's, on the barrel jacket or drum: which row of the fit)
  mp34: { 1: [-0.17, -0.37, 0.13], 2: [-0.19, 0.07, 0.28], 3: [-0.19, 0.05, 0.28], 4: [-0.19, -0.16, 0.6] },
  dp28: { 2: [-0.2, 0.09, 0.43], 3: [-0.2, 0.01, 0.48], 4: [-0.18, -0.08, 0.76] },
  ppd40: { 0: [-0.2, -0.14, -0.07], 1: [-0.21, -0.14, 0.04], 2: [-0.23, -0.18, 0.15], 3: [-0.22, -0.2, 0.22] },
  ppsh41: { 0: [-0.2, -0.3, -0.17], 1: [-0.2, -0.16, -0.15], 2: [-0.21, -0.03, -0.08], 3: [-0.21, -0.03, -0.03] },
  svt40: { 1: [-0.1, -0.39, 0.05], 2: [-0.21, 0.05, 0.31], 3: [-0.2, -0.01, 0.35], 4: [-0.2, -0.44, 0.45] },
  m1c_m81: 'm1_garand',
  m1c_m82: 'm1_garand',
  m2_carbine: 'm1_carbine',
  gewehr43_zf4: 'gewehr43',
  svt40_pu: 'svt40',
};
const THUMBED = new WeakSet();
function thumbsOf(name, fit) {
  let T = THUMBS[(name || '').split('+')[0]];
  if (typeof T === 'string') T = THUMBS[T];
  if (!T || !fit || THUMBED.has(fit)) return fit;
  THUMBED.add(fit);
  for (const i of Object.keys(T)) {
    if (i === 'F') continue;
    const at = i * ROW_R,
      [a, b, c, x = 0, y = 0, z = 0] = T[i];
    fit.R.set([a, b, c], at + ROW.thumb);
    fit.R[at] += x;
    fit.R[at + 1] += y;
    fit.R[at + 2] += z;
  }
  if (T.F && fit.F) for (const i of Object.keys(T.F)) fit.F.set(T.F[i], i * ROW_L + ROW.thumb);
  return fit;
}

// Precompute how the hands hold a gun model. kind: rifle|smg|lmg|pistol|launcher|grenade|melee|binoculars.
// (A close-combat weapon's handle runs along its length, through the fist:
// its model gives gripRake, about 90 degrees.)
export function weaponInfo(gun, kind, { fitted = true } = {}) {
  const a = gun.userData?.anchors || gun.anchors || {};
  const meta = gun.userData?.meta || gun.meta || {};
  const parts = gun.userData?.parts || gun.parts || {};
  const get = (n, d) => (a[n] ? a[n].clone() : d ? V(...d) : null);
  // (Kits and the wrench are held like a grenade: in the fist, nothing at the shoulder.)
  const pistolLike = kind === 'pistol' || kind === 'grenade' || kind === 'melee' || kind === 'binoculars' || kind === 'kit' || kind === 'wrench';
  const anchors = {
    gripR: get('gripR', pistolLike ? [0, -0.05, 0.02] : [0, -0.045, 0.07]),
    gripL: get('gripL', null),
    shoulder: get('shoulder', null),
    work: get('work', null), // (a kit's open top)
    muzzle: get('muzzle', [0, 0, kind === 'pistol' ? -0.12 : -0.8]),
    rearSight: get('rearSight', null),
    frontSight: get('frontSight', null),
    boltHandle: get('boltHandle', null) || get('chargingHandle', null),
    clipGuide: get('clipGuide', null),
    magWell: get('magWell', null),
    trigger: get('trigger', [0, -0.05, 0]),
    eyepiece: get('scopeEye', null), // (binoculars: held to the eyes there)
  };
  if (!anchors.shoulder && !pistolLike) anchors.shoulder = V(0, -0.08, 0.3);
  // Right hand: the grip runs down and back through the fist. (A rifle's wrist
  // slopes more than that: the hand slants across it, as a man's does, which
  // keeps his own wrist straighter; the fingers are fitted to it so.)
  const rake = meta.gripRake ?? (kind === 'rifle' ? 0.42 : kind === 'grenade' ? 0 : kind === 'melee' ? Math.PI / 2 : 0.42);
  const g = V(0, -Math.cos(rake), Math.sin(rake)).normalize();
  const Xh = V(1, 0, 0),
    Zh = g.clone(),
    Yh = new THREE.Vector3().crossVectors(Zh, Xh);
  const qHG = quatFromAxes(Xh, Yh, Zh, new THREE.Quaternion()).invert();
  // The grip lies against the palm: its center sits its radius in front of it
  // (rifle wrist ~3.8 cm thick, pistol and SMG grips ~3 x 5 cm; est.).
  const gripRadius = meta.gripRadius ?? (kind === 'pistol' ? 0.015 : kind === 'smg' ? 0.017 : kind === 'grenade' ? 0.016 : kind === 'melee' ? 0.014 : 0.019);
  const tHG = gripCenter(1, gripRadius).sub(anchors.gripR.clone().applyQuaternion(qHG));
  // Left hand: under the fore-end (cupped), around a vertical front grip, or
  // (a launcher without one: bazooka M1A1, Panzerfaust) cupping the tube itself,
  // its anchor lying under the tube near the bore line (meta.foregrip: 'vertical'
  // | 'tube' | 'fore' overrides the guess).
  let qLG = null,
    tLG = null,
    leftGrip = null;
  let foreRadius = meta.foreRadius ?? (kind === 'smg' ? 0.018 : 0.021);
  // An upright front grip leans forward by vertRake (rad from vertical) and is
  // vertRadius thick; binoculars give theirs (each half held round its length).
  const vertRake = meta.foregripRake ?? 0.3,
    vertRadius = meta.foregripRadius ?? 0.017;
  if (anchors.gripL) {
    const gl0 = anchors.gripL;
    const off = len2(gl0.x, gl0.y);
    const tube = meta.foregrip === 'tube' || (kind === 'launcher' && !meta.foregrip && off < 0.085);
    const vertical = !tube && (meta.foregrip === 'vertical' || kind === 'pistol' || kind === 'launcher');
    leftGrip = tube ? 'tube' : vertical ? 'vertical' : 'fore';
    // Tube radius: from the gun when given, else the anchor's depth under the
    // bore less a hand's half thickness (est. 3.5 cm), 2.5 to 5 cm.
    if (tube) foreRadius = meta.foreRadius ?? Math.min(0.05, Math.max(0.025, off - 0.035));
    let H;
    let palm;
    if (vertical) {
      const gl = V(0, -Math.cos(vertRake), Math.sin(vertRake));
      H = quatFromAxes(V(1, 0, 0), new THREE.Vector3().crossVectors(gl, V(1, 0, 0)), gl, new THREE.Quaternion());
      palm = gripCenter(-1, vertRadius);
    } else {
      // Fore-end lying across the palm, the fingers curling up its right side
      // and the thumb along its left: the palm faces up and a little right.
      const fingers = V(0.86, -0.1, -0.5).normalize(); // wrist -> knuckles
      const Y = fingers.clone().negate();
      const X = V(0.3, 0.95, 0.05);
      X.addScaledVector(Y, -X.dot(Y)).normalize();
      const Z = new THREE.Vector3().crossVectors(X, Y);
      H = quatFromAxes(X, Y, Z, new THREE.Quaternion());
      palm = gripCenter(-1, foreRadius);
    }
    qLG = H.invert();
    // The held cylinder's center: the anchor, or for a tube the bore line there.
    const center = tube ? V(0, 0, gl0.z) : gl0;
    tLG = palm.sub(center.clone().applyQuaternion(qLG));
  }
  // How his hands lie on this very weapon, fitted to its shape beforehand
  // (handFit.js). The plain places above are moved to where the fit has them.
  const name = (gun.root || gun).name;
  const fit = fitted ? thumbsOf(name, fitOf(name)) : null;
  if (fit) {
    const row = rightRow(fit.R, 0, new Float32Array(ROW_R));
    tHG.sub(_v.set(row[0], row[1], row[2]));
    if (fit.V) tLG.sub(_v.set(-fit.V[0], fit.V[1], fit.V[2]));
  }
  const outline = anchors.shoulder && !pistolLike ? gunOutline(gun.root || gun, anchors, parts, meta, kind) : boxOutline(gun.root || gun);
  const holds = supportHolds(anchors, leftGrip, foreRadius, parts, kind, meta);
  // How far ahead of the butt the support hand holds it at the nearest (m).
  const ahead = anchors.gripL && anchors.shoulder ? anchors.shoulder.z - anchors.gripL.z - (holds.hold ? (fit?.slide ?? holds.hold.slide) : 0) : 0;
  const far = kind === 'launcher' && anchors.muzzle.z <= -0.4 && anchors.gripL ? clamp((-anchors.gripL.z - 0.3) * 10, 0, 1) : 0;
  return {
    gun,
    kind,
    // Which of the ways to have it lying down (LYING).
    lying: LYING[kind] ? (kind === 'grenade' && meta.handheld ? 'kit' : kind) : pistolLike ? 'kit' : far ? 'far' : kind === 'launcher' ? 'tube' : holds.hold?.axis.y > 0.5 ? 'mag' : outline.foot ? 'legs' : 'long',
    fit,
    // Lying behind a gun held far out (a long magazine in the way) he lies more
    // across its line, that shoulder forward, so that arm still bends (rad).
    lieTurn: clamp((ahead - 0.54) * 4, 0, 0.35),
    // A launcher with its front grip far out (0..1, the Panzerschreck's).
    far,
    drum: !!holds.front?.flat,
    outline,
    tail: outline.at.reduce((m, z, i) => (i % 4 === 2 ? Math.max(m, z) : m), 0) - (anchors.gripL || anchors.gripR).z, // (what is behind the left hand)
    reach: anchors.shoulder ? clamp(0.75 - (anchors.shoulder.z - (holds.front?.c.z ?? anchors.gripL?.z ?? 0) - (fit?.slideF ?? fit?.slide ?? holds.hold?.slide ?? 0)), 0, 0.08) : 0,
    reachKneeling: clamp(0.663 - ahead, 0, 0.08), // (with that elbow on his knee)
    lieRest: holds.hold?.axis.y > 0.5 ? 0 : 0.02, // (and lying down, where that arm is nearly straight already: before the gun is let down on the ground)
    reachLying: holds.hold?.axis.y > 0.5 ? 0.0155 : 0.058, // (and in all)
    shift0: fit ? V(...rightRow(fit.R, 0, new Float32Array(ROW_R)).subarray(0, 3)) : null, // (where the hand lies unturned)
    ...holds,
    gripRadius,
    gripAxis: g, // the grip's slope through gripR (gun space: down and back)
    foreRadius,
    vertRake,
    vertRadius,
    leftGrip,
    straightPull: !a.boltHandle,
    anchors,
    meta,
    parts,
    qHG,
    tHG,
    qLG,
    tLG,
    shouldered: !!anchors.shoulder && !pistolLike,
    boltPart: parts.bolt || null,
    magPart: parts.magazine || parts.mag || null,
    boltRest: parts.bolt ? { p: parts.bolt.position.clone(), q: parts.bolt.quaternion.clone() } : null,
    // What goes with his hand as he loads it (soldierReload.js), where it lies in the gun.
    rest: Object.fromEntries(LOADED.filter((n) => parts[n]).map((n) => [n, { p: parts[n].position.clone(), q: parts[n].quaternion.clone() }])),
    boxOf: (n) => partBox(parts[n]),
  };
}
const LOADED = ['mag', 'cover', 'clip', 'rocket', 'warhead', 'cylinder'];

// How the support hand cups what it holds (a fore-end, a launcher's tube, a
// magazine or its housing, the rim of a drum): a round part of radius r whose
// middle is at c and which runs along axis (gun space); n0: the way the palm
// faces at rest; th and al: the least, the greatest and the best roll of the
// hand round the part and turn along it (rad); slide: how far back along it
// the hand may move to be in easy reach (m). hold: the usual one. front: for
// the machine guns whose anchor is on the butt, as they are held lying behind
// the bipod: the barrel jacket, where the hand goes when he is on his feet (and
// for a drum, cupped from below)
// (meta.frontHold: its middle x, y, z and its radius, where that is not the
// usual place).
// (The gun models put the anchor on the underside of the wood, about 1.5 cm
// below its middle, and a fore-end is about 3.4 cm thick there: measured on
// all of them.)
function supportHolds(an, leftGrip, foreRadius, parts, kind, meta) {
  const L = an.gripL;
  if (!L || leftGrip === 'vertical' || kind === 'grenade') return { hold: null, front: null };
  const D = Math.PI / 180;
  const under = (x, y, z, r, slide = 0) => ({ c: V(x, y, z), r, axis: V(0, 0, -1), n0: V(0, 1, 0), th: [5 * D, 45 * D, 22 * D], al: [0, 36 * D, 24 * D], slide });
  if (leftGrip === 'tube') return { hold: under(0, 0, L.z, foreRadius, 0.08), front: null };
  if (L.z > 0.1) return { hold: under(L.x, L.y - 0.013, L.z, 0.018), front: meta.frontHold ? under(...meta.frontHold, 0.04) : under(0, -0.004, -0.31, 0.026, 0.06) };
  const well = an.magWell;
  if (well && L.y <= -0.055 && Math.abs(well.z - L.z) < 0.03) {
    const mag = parts.magazine || parts.mag;
    const box = mag ? partBox(mag) : null;
    const size = box ? box.getSize(new THREE.Vector3()) : null;
    if (size && size.z > 0.11 && size.y > 0.11 && kind === 'smg') {
      // A drum: cupped from below and in front, the fingers up its right face.
      const R = size.z / 2,
        r = 0.026,
        a = 50 * D;
      const m = box.getCenter(new THREE.Vector3());
      // Lying down, where there is no room under it: the palm against its left
      // side, the fingers round its front edge.
      const side = 0.034;
      return { hold: { ...upright(V(m.x, m.y + 0.01, m.z - R + side), side) }, front: { c: V(m.x, m.y - Math.cos(a) * (R - r), m.z - Math.sin(a) * (R - r)), r, axis: V(0, Math.sin(a), -Math.cos(a)), n0: V(0, Math.cos(a), Math.sin(a)), th: [0, 40 * D, 20 * D], al: [0, 36 * D, 20 * D], slide: 0, flat: true } };
    }
    // A box magazine or its housing: the palm against its left side, the
    // fingers round its front, the thumb up along it.
    return { hold: upright(L), front: null };
  }
  const back = well ? well.z - 0.085 : an.gripR.z - 0.16;
  return { hold: under(L.x, L.y + 0.013, L.z, 0.0195, clamp(back - L.z, 0, meta.holdSlide ?? 0.2)), front: null };
}
// How far up and down the end of a butt goes (gun space: y at the bottom and the
// top, and how far back it is), from the gun's own shape. The same for every
// gun of a kind.
const BUTTS = new Map();
function buttOf(gun, S) {
  let b = BUTTS.get(gun.name);
  if (b) return b;
  // (And the shield of a Panzerschreck, out to its left: plate.)
  b = { lo: S.y - 0.03, hi: S.y + 0.03, z: S.z, plate: null };
  const v = new THREE.Vector3(),
    M = new THREE.Matrix4();
  gun.traverse((o) => {
    const at = o.geometry?.attributes.position;
    if (!at) return;
    M.identity();
    for (let q = o; q && q !== gun; q = q.parent) {
      q.updateMatrix();
      M.premultiply(q.matrix);
    }
    for (let i = 0; i < at.count; i++) {
      v.fromBufferAttribute(at, i).applyMatrix4(M);
      if (v.x < -0.2 && v.z < 0 && gun.userData.parts?.rocket) {
        const p = b.plate || (b.plate = { x: v.x, lo: v.y, hi: v.y, z: v.z });
        p.x = Math.min(p.x, v.x);
        p.lo = Math.min(p.lo, v.y);
        p.hi = Math.max(p.hi, v.y);
      }
      if (v.z < S.z - 0.03 || v.z > S.z + 0.03 || Math.abs(v.x) > 0.04) continue;
      if (v.y < b.lo) b.lo = v.y;
      if (v.y > b.hi) b.hi = v.y;
    }
  });
  if (gun.name) BUTTS.set(gun.name, b);
  return b;
}
// The same (see gunOutline) for what he holds in his fist: the corners of it
// and its middle.
const BOXES = new Map();
function boxOutline(gun) {
  let at = BOXES.get(gun.name);
  if (!at) {
    const b = partBox(gun, true);
    const m = b.getCenter(new THREE.Vector3());
    const r = Math.min(0.02, (b.max.x - b.min.x) / 2, (b.max.y - b.min.y) / 2);
    b.expandByScalar(-r);
    const out = [m.x, m.y, m.z, r];
    out.belly = b.isEmpty() ? null : Float32Array.of(b.min.y - r, b.min.z - r, b.min.y - r, b.max.z + r);
    if (!b.isEmpty()) for (const x of r < 0.02 ? [m.x] : [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.push(x, y, z, r);
    at = Float32Array.from(out);
    at.belly = out.belly;
    if (gun.name) BOXES.set(gun.name, at);
  }
  return { at, left: 0, under: 0, wide: 0, z: 0, foot: null, side: null, belly: at.belly };
}
// The lowest of either leg of a bipod in its own space, as it hangs and swung
// forward by steps: where its feet meet the ground (x, y, z of each).
function legEnds(legs) {
  legs.updateWorldMatrix(true, true);
  const inv = legs.matrixWorld.clone().invert(),
    m = new THREE.Matrix4(),
    v = new THREE.Vector3();
  const pts = [];
  legs.traverse((o) => {
    const P = o.isMesh && o.geometry?.attributes.position;
    if (!P) return;
    m.multiplyMatrices(inv, o.matrixWorld);
    for (let i = 0; i < P.count; i++) pts.push(v.fromBufferAttribute(P, i).applyMatrix4(m).clone());
  });
  const out = [];
  for (const side of [-1, 1])
    for (const a of [0, 0.5, 1, 1.4]) {
      let best = null,
        low = Infinity;
      for (const p of pts) {
        const y = p.y * Math.cos(a) - p.z * Math.sin(a);
        if (p.x * side >= 0 && y < low) (low = y), (best = p);
      }
      if (best && !out.includes(best)) out.push(best);
    }
  return out;
}
// What of a long gun would run into the man who carries it: a few points along
// it and round its magazine, each with the thickness there (at: x, y, z, r for
// each, gun space). under: how far its magazine reaches below the bore, wide:
// half as thick as it is there, z: how far ahead. foot: its bipod's hinge and
// the end of its legs, seen from the side.
function slingLow(gun, sling) {
  const low = new Map(),
    v = new THREE.Vector3(),
    M = new THREE.Matrix4();
  sling?.traverse((o) => {
    const P = o.geometry?.attributes.position;
    if (!P) return;
    M.identity();
    for (let q = o; q && q !== gun; q = q.parent) {
      q.updateMatrix();
      M.premultiply(q.matrix);
    }
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(M);
      const k = Math.round(v.z / 0.4);
      if (v.y < -0.07 && !(low.get(k)?.[1] <= v.y)) low.set(k, v.toArray());
    }
  });
  return [...low.values()].slice(0, 8);
}
const SHIELD = [[-0.26, 0.26, 0.015], [-0.26, 0.05, 0.015], [-0.26, -0.1, 0.015], [-0.1, 0.28, 0.015], [0.06, 0.26, 0.015]];
function gunOutline(gun, an, parts, meta, kind) {
  const { shoulder: S, gripR: R, muzzle: M } = an;
  const at = [];
  const add = (x, y, z, r) => at.push(x, y, z, r);
  add(0, S.y - 0.035, S.z, 0.025);
  add(0, S.y + 0.02, S.z - 0.03, 0.02);
  add(0, (S.y + R.y) / 2, (S.z + R.z) / 2, 0.03);
  add(0, -0.01, 0, 0.032);
  add(0, -0.015, -0.14, 0.03);
  add(0, -0.015, Math.max(-0.32, M.z), 0.03);
  // (The sling under it, where it hangs lowest.)
  const hangs = slingLow(gun, parts.sling);
  for (const [x, y, z] of hangs) add(x, y + 0.012, z, 0.012);
  if (!hangs.length) add(-0.015, -0.085, -0.17, 0.012);
  if (kind === 'launcher') {
    // A launcher is a pipe from end to end, thicker than a gun,
    const b = partBox(gun, true);
    for (let z = 0.15; z < b.max.z; z += 0.26) add(0, 0, Math.min(z, b.max.z - 0.03), 0.055);
    // and a Panzerschreck has a shield out to its left.
    if (b.min.x < -0.2) for (const [x, y, r] of SHIELD) add(x, y, -0.02, r);
  }
  let under = 0,
    wide = 0,
    left = 0,
    z = 0;
  const mag = parts.magazine || parts.mag;
  if (mag) {
    const b = partBox(mag),
      m = b.getCenter(new THREE.Vector3());
    under = -b.min.y;
    wide = (b.max.x - b.min.x) / 2;
    z = m.z;
    left = -b.min.x;
    if (left > 0.06) {
      // Out to the left: its far end, over and under, front and back.
      for (const zz of [b.min.z, b.max.z]) for (const yy of [b.min.y, b.max.y]) add(b.min.x + 0.012, yy + (yy < m.y ? 0.012 : -0.012), zz + (zz < m.z ? 0.012 : -0.012), 0.014);
      add((b.min.x + b.max.x) / 2, m.y, m.z, 0.02);
    } else if (under > 0.09) {
      add(0, b.min.y + 0.012, b.min.z + 0.015, 0.016);
      add(0, b.min.y + 0.012, b.max.z - 0.015, 0.016);
      add(0, (b.min.y - 0.02) / 2, m.z, 0.02);
    }
  }
  let foot = null;
  const legs = parts.bipod;
  if (legs) {
    const b = partBox(legs);
    const h = legs.position;
    // (Its feet are the lowest of it, straight under the hinge or nearly.)
    foot = { y: h.y, z: h.z, long: h.y - b.min.y, half: (b.max.x - b.min.x) / 2 - 0.01, rest: legs.quaternion.clone(), part: legs, ends: legEnds(legs) };
  }
  // What comes to the ground first when it is pointed down: its underside ahead
  // of the hands (y, z for each: the corners of it).
  const belly = bellyOf(gun, R.z - 0.1);
  // What his left forearm keeps out of: the magazine, and the sling under it.
  const side = [];
  if (mag) {
    const b = partBox(mag);
    // (One out to the left is broader than those points: his arm goes by under all of it.)
    const r = b.min.x < -0.06 && b.max.x < 0.06 ? 0.05 : 0.02;
    for (const x of b.min.x < -0.06 ? [b.min.x + 0.02, (b.min.x + Math.min(0, b.max.x)) / 2] : [(b.min.x + b.max.x) / 2]) for (const y of [b.min.y + 0.015, (b.min.y + b.max.y) / 2]) side.push(x, y, b.max.z - 0.015, r, x, y, b.min.z + 0.015, r);
  }
  side.push(-0.02, -0.085, -0.17, 0.008);
  return { at: Float32Array.from(at), side: Float32Array.from(side), left, under, wide, z, foot, belly, butt: buttOf(gun, S) };
}
// The corners of a gun's underside from z0 forward, seen from the side, without
// what swings or hangs under it. The same for every gun of a kind.
const BELLIES = new Map();
function bellyOf(gun, z0) {
  const known = BELLIES.get(gun.name);
  if (known) return known;
  const { bipod, mag, magazine, sling } = gun.userData.parts || {};
  const low = new Map(),
    v = new THREE.Vector3(),
    M = new THREE.Matrix4();
  const walk = (o) => {
    if (o === bipod || o === mag || o === magazine || o === sling) return;
    const at = o.geometry?.attributes.position;
    if (at) {
      M.identity();
      for (let q = o; q && q !== gun; q = q.parent) {
        q.updateMatrix();
        M.premultiply(q.matrix);
      }
      for (let i = 0; i < at.count; i++) {
        v.fromBufferAttribute(at, i).applyMatrix4(M);
        if (v.z > z0) continue;
        const k = Math.round(v.z / 0.02);
        if (!(low.get(k)?.y <= v.y)) low.set(k, { y: v.y, z: v.z });
      }
    }
    o.children.forEach(walk);
  };
  walk(gun);
  // (Only the corners a straight edge under it would touch.)
  const hull = [];
  for (const p of [...low.values()].sort((a, b) => a.z - b.z)) {
    while (hull.length > 1) {
      const [a, b] = hull.slice(-2);
      if ((b.z - a.z) * (p.y - a.y) - (b.y - a.y) * (p.z - a.z) > 0) break;
      hull.pop();
    }
    hull.push(p);
  }
  const out = Float32Array.from(hull.flatMap((p) => [p.y, p.z]));
  if (gun.name) BELLIES.set(gun.name, out);
  return out;
}
// A part's bounds in the gun's own space, wherever the gun is (whole: the gun's).
function partBox(part, whole = false) {
  const box = new THREE.Box3(),
    b = new THREE.Box3();
  part.traverse((o) => {
    if (!o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    b.copy(o.geometry.boundingBox);
    for (let q = o; q && (q.parent || q !== part); q = q.parent) {
      if (whole && q === part) break;
      q.updateMatrix();
      b.applyMatrix4(q.matrix);
      if (q === part) break;
    }
    box.union(b);
  });
  return box;
}
const upright = (c, r = 0.02) => ({ c: c.clone(), r, axis: V(0, 1, 0), n0: V(1, 0, 0), th: [-0.35, 0.45, 0.1], al: [-0.17, 0.27, 0.1], slide: 0 });
// A part lies in the cup of the palm, 6 cm from the wrist, sunk 4 mm into the
// flesh (as in first person: soldierFP.js).
const FORE_Y = -0.06,
  FORE_CUP = 0.004;

// Hand transform that holds the gun (gun transform G) -> wrist position + rotation.
export function handFromGun(G, qHandGun, tHandGun, out) {
  out.q.copy(G.q).multiply(_q.copy(qHandGun).invert());
  out.p.copy(tHandGun).applyQuaternion(out.q).negate().add(G.p);
  return out;
}
export function gunFromHand(H, qHandGun, tHandGun, out) {
  out.q.copy(H.q).multiply(qHandGun);
  out.p.copy(tHandGun).applyQuaternion(H.q).add(H.p);
  return out;
}

const env = (t, a = 0.12, b = 0.86) => smooth(0, a, t) * (1 - smooth(b, 1, t));
// A number through five keys with smoothstep between them.
function keys1(t, t0, t1, t2, t3, t4, a, b, c, d, e) {
  if (t <= t1) return lerp(a, b, smooth(t0, t1, t));
  if (t <= t2) return lerp(b, c, smooth(t1, t2, t));
  if (t <= t3) return lerp(c, d, smooth(t2, t3, t));
  return lerp(d, e, smooth(t3, t4, t));
}

// A close-combat weapon in the right hand, chest frame (m; rad: pitch raising
// the point, yaw turning it left, roll): carried low with the point up and
// forward; a thrust drawn back (cock) and driven out (out); a swing raised over
// the shoulder (raise), brought down in front (strike) and followed through low
// to the left (follow). The blow lands at the action's `hit` fraction.
const MELEE_KEYS = {
  carry: { stab: [0.21, -0.1, -0.27, 0.8, 0, -0.1], swing: [0.33, -0.04, -0.2, 1.3, -0.35, -0.25] },
  cock: [0.29, -0.13, -0.03, 0.65, 0.1, -0.3],
  out: [0.24, 0.2, -0.52, 0.9, -0.56, -0.85],
  raise: [0.33, 0.33, 0.06, 2.35, -0.15, -0.25],
  strike: [0.22, 0.12, -0.5, 0.25, 0.0, 0.35],
  follow: [0.13, -0.17, -0.53, -0.75, 0.35, 0.7],
};
// The turn of the chest in a blow (rad, + to the left): drawn back, landing, after.
const MELEE_TWIST = { stab: [-0.4, 0.42, 0.42], swing: [-0.5, 0.25, 0.55] };
const KNEE_UP = 0.2;
const _mk = [new Xf(), new Xf()];

// How a long gun is carried when it is not aimed (see _gunPose): turn and rise
// of the barrel and roll about it (rad), and the grip's place in front of the
// chest (m from the middle of the chest; x to his right, y up, z behind).
const CARRY = {
  rifle: {
    ready: { turn: 0.5, rise: -0.26, roll: 0.22, x: 0.16, y: -0.168, z: -0.22 },
    crouch: { turn: 0.44, rise: 0.18, roll: 0.5, x: 0.16, y: -0.11, z: -0.19 },
    easy: { turn: 1.15, rise: 0.42, roll: 0.1, x: 0.13, y: -0.27, z: -0.19 },
    easy2: { turn: 0.62, rise: -0.1, roll: 0.2, x: 0.16, y: -0.18, z: -0.21 },
    port: { turn: 0.85, rise: 0.55, roll: 0.2, x: 0.14, y: -0.17, z: -0.2 },
    hip: { turn: 0.05, rise: 0, roll: 0, x: 0.17, y: -0.12, z: -0.16 },
  },
  smg: {
    ready: { turn: 0.5, rise: 0.17, roll: 0.12, x: 0.12, y: -0.18, z: -0.256 },
    crouch: { turn: 0.45, rise: -0.08, roll: 0, x: 0.14, y: -0.07, z: -0.22 },
    easy: { turn: 0.42, rise: 0.145, roll: 0.12, x: 0.105, y: -0.27, z: -0.25 },
    easy2: { turn: 0.5, rise: 0.29, roll: 0.14, x: 0.081, y: -0.24, z: -0.27 },
    port: { turn: 0.75, rise: 0.2, roll: 0, x: 0.12, y: -0.18, z: -0.25 },
    hip: { turn: 0.05, rise: 0, roll: 0, x: 0.16, y: -0.1, z: -0.18 },
  },
  // (A magazine out to the left, or a box of belt there: squarer, so that it is
  // ahead of him and not in his ribs.)
  side: {
    ready: { turn: 0.6, rise: -0.12, roll: 0.08, x: 0.17, y: -0.155, z: -0.18 },
    crouch: { turn: 0.5, rise: -0.1, roll: 0, x: 0.17, y: -0.13, z: -0.18 },
    easy: { turn: 0.72, rise: -0.02, roll: 0.1, x: 0.16, y: -0.18, z: -0.18 },
    easy2: { turn: 0.62, rise: -0.16, roll: 0.05, x: 0.17, y: -0.16, z: -0.18 },
    port: { turn: 0.72, rise: 0.08, roll: 0.25, x: 0.15, y: -0.16, z: -0.22 },
    hip: { turn: 0.05, rise: 0, roll: 0, x: 0.18, y: -0.14, z: -0.14 },
  },
  // (The MP 34, short and with a long magazine: straighter ahead still, or his
  // left arm has no room between the magazine and his ribs.)
  sideSmg: {
    ready: { turn: 0.4, rise: -0.12, roll: -0.01, x: 0.17, y: -0.155, z: -0.18 },
    crouch: { turn: 0.3, rise: -0.1, roll: -0.09, x: 0.17, y: -0.13, z: -0.23 },
    easy: { turn: 0.52, rise: -0.02, roll: 0.01, x: 0.16, y: -0.18, z: -0.18 },
    easy2: { turn: 0.42, rise: -0.16, roll: -0.04, x: 0.17, y: -0.16, z: -0.18 },
    port: { turn: 0.92, rise: 0.08, roll: -0.04, x: 0.15, y: -0.12, z: -0.195 },
    hip: { turn: 0.05, rise: 0, roll: 0, x: 0.18, y: -0.14, z: -0.14 },
  },
  // (A drum hangs low under the gun: higher and squarer, so that his left hand
  // reaches it.)
  drum: {
    ready: { turn: 0.4, rise: 0.02, roll: 0.17, x: 0.14, y: -0.016, z: -0.177 },
    crouch: { turn: 0.55, rise: -0.08, roll: 0, x: 0.125, y: -0.02, z: -0.19 },
    easy: { turn: 0.55, rise: 0.08, roll: 0.17, x: 0.14, y: -0.05, z: -0.175 },
    easy2: { turn: 0.45, rise: 0, roll: 0.17, x: 0.14, y: -0.03, z: -0.177 },
    port: { turn: 0.85, rise: 0.66, roll: 0, x: 0.13, y: -0.065, z: -0.19 },
    hip: { turn: 0.15, rise: 0.12, roll: 0, x: 0.16, y: -0.025, z: -0.15 },
  },
  tube: {
    ready: { turn: 0.86, rise: -0.45, roll: -0.5, x: 0.13, y: -0.135, z: -0.24 },
    crouch: { turn: 0.8, rise: -0.3, roll: -0.9, x: 0.13, y: -0.087, z: -0.24 },
    easy: { turn: 1.1, rise: -0.3, roll: -0.7, x: 0.13, y: -0.17, z: -0.23 },
    easy2: { turn: 0.95, rise: -0.42, roll: -0.6, x: 0.13, y: -0.15, z: -0.23 },
    port: { turn: 1.21, rise: 0.25, roll: -0.94, x: 0.14, y: -0.13, z: -0.29 },
    hip: { turn: 0.1, rise: 0, roll: 0, x: 0.17, y: -0.1, z: -0.2 },
  },
  // (A bazooka: slung low across him by its two grips, the back end out behind
  // his right hip, the mouth down ahead of his left knee.)
  launcher: {
    ready: { turn: 0.27, rise: -0.28, roll: 0.32, x: 0.17, y: -0.17, z: -0.21 },
    crouch: { turn: 0.36, rise: -0.05, roll: 1.1, x: 0.148, y: -0.19, z: -0.175 },
    easy: { turn: 0.35, rise: -0.3, roll: 0.3, x: 0.16, y: -0.18, z: -0.2 },
    easy2: { turn: 0.28, rise: -0.24, roll: 0.3, x: 0.17, y: -0.17, z: -0.2 },
    port: { turn: 0.4, rise: 0.65, roll: 0.25, x: 0.19, y: -0.29, z: -0.18 },
    hip: { turn: 0.05, rise: 0, roll: 0, x: 0.19, y: -0.16, z: -0.14 },
  },
  lmg: {
    ready: { turn: 0.7, rise: -0.28, roll: 0, x: 0.18, y: -0.185, z: -0.12 },
    crouch: { turn: 0.35, rise: -0.18, roll: 0, x: 0.17, y: -0.15, z: -0.16 },
    easy: { turn: 1.05, rise: 0.12, roll: 0, x: 0.15, y: -0.25, z: -0.17 },
    easy2: { turn: 0.9, rise: -0.16, roll: 0, x: 0.16, y: -0.21, z: -0.16 },
    port: { turn: 0.8, rise: 0.47, roll: 0.2, x: 0.145, y: -0.18, z: -0.2 },
    hip: { turn: 0.05, rise: 0, roll: 0, x: 0.18, y: -0.16, z: -0.12 },
  },
};
// The same lying down and not aiming, then crawling (x, y, z from the ground
// under his hips, the way he faces).
const LYING = {
  long: [{ turn: 0.6, rise: 0.08, roll: -0.07, x: 0.1, y: 0.105, z: -0.57 }, { turn: 0.32, rise: 0.22, roll: 0.4, x: -0.005, y: 0.18, z: -0.66 }],
  // (On its bipod.)
  legs: [{ turn: 0.5, rise: -0.04, roll: 0, x: 0.1, y: 0.13, z: -0.61 }, { turn: 0.62, rise: 0.22, roll: -0.05, x: 0.05, y: 0.12, z: -0.6 }],
  // (Held by the magazine or its housing.)
  mag: [{ turn: 0.3, rise: -0.04, roll: 0, x: 0.1, y: 0.13, z: -0.57 }, { turn: 0.4, rise: -0.12, roll: -0.06, x: 0.27, y: 0.14, z: -0.6 }],
  far: [{ turn: 0.5, rise: -0.04, roll: 0, x: 0.1, y: 0.13, z: -0.57 }, null],
  tube: [{ turn: 0.45, rise: -0.03, roll: 0.1, x: 0.1, y: 0.2, z: -0.58 }, { turn: 0.4, rise: 0.2, roll: 0, x: 0.1, y: 0.16, z: -0.59 }],
  pistol: [{ turn: 0, rise: 0.33, roll: 0, x: 0.15, y: 0.14, z: -0.68 }, null],
  melee: [{ turn: 0.48, rise: 0.45, roll: 0, x: 0.1, y: 0.13, z: -0.57 }, null],
  kit: [{ turn: 0.41, rise: -0.04, roll: 0, x: 0.1, y: 0.13, z: -0.57 }, null],
  grenade: [{ turn: 0.05, rise: -0.04, roll: 0, x: 0.1, y: 0.13, z: -0.57 }, null],
  binoculars: [{ turn: 0.13, rise: 0.185, roll: 0, x: 0.03, y: 0.22, z: -0.6 }, null],
};
// The hands in a throw. Per key: the action's share, then the wrist, the way
// the fingers point, the way the palm faces and the side the elbow is on, all
// in front of the chest (x right, y up, z behind). The arm comes back with the
// elbow out at the shoulder's height, the elbow leads it forward, the hand
// lets go ahead of the eye (0.5) and swings on down across the body.
const THROW_R = [
  [0, 0.14, -0.05, -0.27, -0.35, 0.35, -0.85, -0.9, -0.1, 0.35, 0.6, -0.8, 0.3],
  [0.18, 0.352, 0.041, -0.188, 0.144, 0.928, -0.314, -0.495, 0.415, -0.533, 0.858, -0.651, 0.297],
  [0.36, 0.385, 0.415, 0.003, 0.121, 0.645, 0.458, -0.054, 0.494, -0.852, 0.718, -0.646, 0.357],
  [0.43, 0.266, 0.387, -0.101, -0.297, 0.903, 0.214, -0.263, 0.021, -0.865, 0.928, -0.051, -0.127],
  [0.5, 0.294, 0.329, -0.177, 0.225, 0.419, -0.691, -0.43, -0.803, -0.583, 0.718, -0.634, -0.158],
  [0.62, 0.011, 0.022, -0.493, -0.455, -0.747, -0.615, -0.415, -0.551, 0.708, 0.772, -0.395, 0.032],
  [0.78, -0.082, 0.077, -0.319, -0.57, -0.557, -0.483, -0.519, 0.3, 0.944, 0.565, -0.36, 0.268],
  [1, 0.14, -0.05, -0.27, -0.35, 0.35, -0.85, -0.9, -0.1, 0.35, 0.6, -0.8, 0.3],
];
// The left arm of a man with nothing in it: out at the target, then drawn in
// and back as the shoulders come round.
const THROW_L = [
  [0, -0.02, -0.08, -0.3, 0.45, 0.2, -0.85, 0.8, 0.1, 0.45, -0.6, -0.8, 0.3],
  [0.2, -0.058, 0.15, -0.389, 0.182, 0.226, -0.823, 0.724, -0.696, -0.246, -0.768, -0.725, 0.398],
  [0.36, -0.291, 0.299, -0.512, 0.097, 0.264, -1, 0.274, -0.691, -0.073, -0.581, -0.643, 0.021],
  [0.5, -0.197, 0.073, -0.403, 0.208, 0.108, -1.017, 0.882, -0.433, -0.235, -0.742, -0.626, 0.539],
  [0.66, -0.413, -0.117, -0.228, 0.166, -0.375, -0.964, 0.749, 0.218, 0.326, -0.983, -0.749, 1.043],
  [1, -0.02, -0.08, -0.3, 0.45, 0.2, -0.85, 0.8, 0.1, 0.45, -0.6, -0.8, 0.3],
];
// The gun meanwhile, in the left hand at its balance: held out as he draws back,
// drawn in to his side as he throws, lying down, and how far it goes out ahead
// on its way there (turn and rise in rad, the hand from the chest in m).
export const THROW_HOLD = [
  { turn: -0.709, rise: 0.789, x: -0.257, y: -0.039, z: -0.322 },
  { turn: 0.087, rise: 0.192, x: -0.311, y: -0.07, z: -0.232 },
  { turn: 0.333, rise: -0.411, x: -0.352, y: 0.021, z: -0.434 },
];
// On its way there (first) and back (second) it goes round the front of him:
// that much further out and turned that much more halfway, and per metre of
// what is behind his left hand past half a metre. The last: lying down.
const OUT = 0.28, // (there by this much of the throw, and on its way back from then on)
  BACK = 0.74;
export const THROW_WAY = [
  { turn: 0.5, rise: 0, x: 0.03, y: 0.203, z: -0.391 },
  { turn: 0, rise: 0.2, x: 0, y: 0.203, z: -0.471 },
  { turn: 0.1, rise: -0.2, x: 0.06, y: 0, z: 0 },
  { turn: 0.6, rise: 0.4, x: -0.105, y: 0.098, z: -0.311 },
];
// Binding a wound: the left hand from the chest, how much further ahead lying
// down, how far the other palm turns with the bandage, and that elbow's side.
const BANDAGE = { x: 0.03, y: 0.03, z: -0.325, lie: -0.28, fx: 0.551, turn: 0.095, out: 0.735, down: -0.518, back: 0.307, over: 0.1, under: 0.05, up: 0.16, side: 0.105, ahead: -0.03, hx: -0.75, hy: -0.65, hz: -0.15 };
const _tk = new Array(12).fill(0);
// The rim of a small lorry's or jeep's steering wheel from the driver's seat
// (the hip point, m; measured on the game's own: they differ by a few cm): its
// middle, its radius, the way its face looks, and how far round from the top
// the hands are.
const WHEEL = { y: 0.31, z: -0.37, r: 0.205, ny: 0.565, nz: 0.825, at: 1.05 };

function carryMix(out, k, w) {
  if (w <= 0) return out;
  if (w > 1) w = 1;
  out.turn += (k.turn - out.turn) * w;
  out.rise += (k.rise - out.rise) * w;
  out.roll += (k.roll - out.roll) * w;
  out.x += (k.x - out.x) * w;
  out.y += (k.y - out.y) * w;
  out.z += (k.z - out.z) * w;
  return out;
}

const FOLDED = 1.5; // rad: a bipod's legs back along the barrel
// How far to tip something that reaches d straight down from a line h above the
// ground, for it to stay clear of it (rad). (Starts a little early, so that a
// breath up or down hardly turns it.)
function tipClear(h, d) {
  const x = h / d;
  return x > 0.9 ? Math.max(0, 2.294 * (1.0966 - x)) : Math.acos(Math.max(0, x));
}
// His trunk and legs as the gun meets them: from one joint to another and how
// thick (m). (The trunk is as deep as this and wider by FLANK on either side.)
const FLANK = 0.065;
const BODY = [
  [B.hips, B.neck, 0.157],
  [B.head, B.head, 0.125],
  [B.thighL, B.shinL, 0.095],
  [B.thighR, B.shinR, 0.095],
  [B.shinL, B.footL, 0.07],
  [B.shinR, B.footR, 0.07],
];
const SEGS = BODY.length * 8,
  SEG = new Float64Array(SEGS),
  PTS = new Float64Array(4 * 24);

// Places to work out the best hold of a grip: the hand's nine turns round it,
// the elbow's nine swings, and what each costs (see _bestGrip).
const TRY = Array.from({ length: 9 }, () => ({ wrist: new THREE.Vector3(), knuckles: new THREE.Vector3(), elbow: new THREE.Vector3(), roll: 0, swing: 0, cr: 0, cs: 0, in: 0 }));

const ARM_REACH = 0.985 * (LEN.upperArm + LEN.forearm); // the elbow never quite straight
const BESIDE = 0.08; // from the middle of the forearm to the middle of the stock beside it (m)
// How near two short lines come to each other, e to w (its elbow's three
// quarters) and a to b.
function apart(e, w, a, b) {
  let best = Infinity;
  const bx = b.x - a.x,
    by = b.y - a.y,
    bz = b.z - a.z,
    l = bx * bx + by * by + bz * bz;
  for (let i = 1; i < 4; i++) {
    const t = i * 0.28,
      x = e.x + (w.x - e.x) * t - a.x,
      y = e.y + (w.y - e.y) * t - a.y,
      z = e.z + (w.z - e.z) * t - a.z;
    let u = (x * bx + y * by + z * bz) / l;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const d = (x - bx * u) ** 2 + (y - by * u) ** 2 + (z - bz * u) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
const LEG_AT = [0, 0]; // the ground under the left and the right leg of a bipod (_standLegs)
const STILL = [0, 0];
const TURN = [-0.5, 0.5]; // how far round a grip the shooting hand may go where no fit says (rad)
const ARM_R = [B.upperArmR, B.forearmR, B.handR],
  ARM_L = [B.upperArmL, B.forearmL, B.handL];
const FORE_R = BIND[B.handR].clone().sub(BIND[B.forearmR]).normalize(); // the way the right forearm runs at rest
const TIP = 1; // the way it goes: its top to his left, the magazine out to his right
const CRAWL_REACH = 0.64; // from the left shoulder (before it goes forward with that arm) to the hand under the gun, crawling, at the most (m)
const LIE_REACH = 0.43; // the same, lying down, so that elbow bends down to the ground (m)
const KNEEL_REACH = 0.4; // from the left shoulder to the hand under the rifle, kneeling to shoot (m)
const EYE = [1.64, 1.08]; // his eye in the game, standing and crouched (actors/body.js): what he can shoot over (m)
const ELBOW_ON_KNEE = 0.08; // from that elbow's middle to the knee's, when one rests on the other (m)
const HEEL_UP = 0.035; // the furthest his heel comes up for it (m)
const SLIDE_PACE = 2.4; // how fast a hand slides along a gun (m/s)
const ELBOW_PACE = 11, // how fast an elbow swings round the line from shoulder to hand (rad/s)
  ELBOW_GAIN = 150; // and how fast it gathers that speed (rad/s each second)
const ELBOW_UP = 0.062; // the elbow's middle above the ground when it rests on it (m)

// Where a hand's own things are kept in a pair of them: the left 0, the right 1.
const handOf = (side) => (side > 0 ? 1 : 0);
// Whether a hand's place X seen from the shoulder sh, the way of the elbow or k
// has changed enough since at was filled in to be worth searching again (a few
// millimetres, or half a degree); then fills it in anew.
function hasMoved(at, X, sh, pole, k) {
  const { p, q } = X;
  const d =
    Math.abs(p.x - sh.x - at[0]) + Math.abs(p.y - sh.y - at[1]) + Math.abs(p.z - sh.z - at[2]) +
    Math.abs(q.x - at[3]) + Math.abs(q.y - at[4]) + Math.abs(q.z - at[5]) + Math.abs(q.w - at[6]) +
    0.3 * (Math.abs(pole.x - at[7]) + Math.abs(pole.y - at[8]) + Math.abs(pole.z - at[9])) + Math.abs(k - at[10]);
  if (d < 0.01) return false;
  at[0] = p.x - sh.x;
  at[1] = p.y - sh.y;
  at[2] = p.z - sh.z;
  at[3] = q.x;
  at[4] = q.y;
  at[5] = q.z;
  at[6] = q.w;
  at[7] = pole.x;
  at[8] = pole.y;
  at[9] = pole.z;
  at[10] = k;
  return true;
}

// The map of what he has on his back (soldierModel.js backOf): how far apart its
// places are (m), how many each way, and how high the lowest is.
export const BACK_CELL = 0.02,
  BACK_N = 48,
  BACK_LOW = 0.75;
const SOFT = 0.06, // m: a sling is pressed flat against them by so much,
  SOFT_SEATED = 0.03, // or so much on a seat,
  GIVE = 0.008; // and so much of anything goes into his coat
// How a gun lies on a soldier's back: how much further off it hangs than it is
// slung (less when under 0; m) and how far it leans against them there (rad, its
// muzzle toward them), so that it is on their pack or their coat, not in it, and
// does not stand off it. G: the gun as it is slung, about the middle of the
// chest; at: what it is slung and leans about.
const LEANS = [-0.09, 0, 0.09, 0.18, 0.27, 0.36],
  UPRIGHT = 1;
function onBack(gun, G, at, back) {
  const v = new THREE.Vector3(),
    M = new THREE.Matrix4(),
    slung = new THREE.Matrix4().compose(G.p, G.q, new THREE.Vector3(1, 1, 1));
  const { sling } = gun.userData?.parts || {},
    chest = BIND[B.chest];
  const most = LEANS.map(() => -1),
    gap = LEANS.map(() => 0),
    seen = LEANS.map(() => 0);
  let seat = 0;
  const walk = (o, soft) => {
    if (o.visible === false) return;
    soft ||= o === sling || /sling/i.test(o.name);
    const P = o.geometry?.attributes.position;
    if (P) {
      M.identity();
      for (let q = o; q && q !== gun; q = q.parent) {
        q.updateMatrix();
        M.premultiply(q.matrix);
      }
      M.premultiply(slung);
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(M);
        const x = Math.round((v.x + chest.x) / BACK_CELL + BACK_N / 2);
        if (x < 0 || x >= BACK_N) continue;
        for (let k = 0; k < LEANS.length; k++) {
          const c = Math.cos(LEANS[k]),
            n = Math.sin(LEANS[k]),
            up = v.y - at.y,
            off = v.z - at.z;
          const y = Math.round((at.y + up * c + off * n + chest.y - BACK_LOW) / BACK_CELL);
          if (y < 0 || y >= BACK_N) continue;
          const b = back[y * BACK_N + x],
            z = at.z + off * c - up * n + chest.z;
          most[k] = Math.max(most[k], b - z - (soft ? SOFT : GIVE));
          if (k === UPRIGHT) seat = Math.max(seat, b - z - (soft ? SOFT_SEATED : GIVE));
          if (soft || b < -1) continue;
          gap[k] += z - b;
          seen[k]++;
        }
      }
    }
    for (const c of o.children) walk(c, soft);
  };
  walk(gun, false);
  // (The way it hangs nearest to them, all along it.)
  let best = UPRIGHT;
  const far = (k) => most[k] + gap[k] / (seen[k] || 1);
  for (let k = 0; k < LEANS.length; k++) if (far(k) < far(best) - 0.002) best = k;
  return { off: clamp(most[best], -0.08, 0.12), lean: LEANS[best], seat: Math.min(seat, 0.12) };
}

export class SoldierArms {
  constructor(anim) {
    this.anim = anim;
    this.info = null;
    this.G = new Xf(); // gun, model space (final)
    this.Gt = new Xf(); // desired gun
    this.handR = new Xf();
    this.handL = new Xf();
    this._paceQ = new THREE.Quaternion();
    this.gripRoll = null; // the shooting hand's turn round the grip (rad), eased
    this.gripSwing = 0; // and the elbow's swing round the shoulder-wrist line
    this._gripN = this._holdN = Math.floor(3 * anim.habit); // (the men take turns at the search for the best hold, a third of them each frame)
    this._gripBest = { roll: 0, swing: 0 };
    this._qHG = new THREE.Quaternion();
    this._tHG = new THREE.Vector3();
    // The gun's place in the support hand as it holds it now, and the hand's
    // roll round the part it holds and turn along it (rad), eased.
    this.qLGcur = new THREE.Quaternion();
    this.tLGcur = new THREE.Vector3();
    this.slideAt = -1;
    this.holdTh = null;
    this.holdAl = 0;
    this._holdBest = { th: 0, al: 0 };
    this.frontK = 1; // 1: a machine gun held by its barrel jacket, 0: by the butt
    this.rollMore = 0; // how much further round the butt (rad)
    this.tight = false; // no room for his hand under the butt
    this.offN = -1; // how the gun is moved clear of his body: when it is next worked out,
    this.offBody = new THREE.Vector3(); // where it is now
    this.offTo = new THREE.Vector3(); // and where it is going (m)
    this.besideN = null; // (when the left elbow's way round a magazine is next worked out)
    this.beside = this.besideTo = 0; // and that (rad)
    this.hot = 0; // just fired: the gun kept up at the hip
    this.held = 0; // how far his arms aim, 0..1 (sm.aim, but for a gun raised at a wall)
    this._levelG = new Xf(); // (at a wall: as it would be level. Made here, for every soldier alike.)
    this.levelT = 0; // and level at a wall, for how long yet (s)
    this.trail = 0; // sprinting with the rifle in one hand
    this.frame = 0;
    this.wrapK = [0, 0]; // see applyFingers
    this.was = null; // what he was doing last frame, and how far into it
    this.wasT = 0;
    this.coatMore = 0; // (see _buttOnCoat)
    this.offAt = 0; // the last frame the gun was kept off his body on its way
    this.kick = 0; // how far the last shot has the gun pushed back now (0..1)
    this.slinging = { act: null, t: 0, ending: false }; // (_slinging)
    this.doing = { act: null, t: 0 };
    this.swap = 0; // time left to go over to another weapon (s)
    this.loose = false; // his gun is on its way over by itself, drawn where G has it, not fixed to a hand (_swap)
    this.easeK = [0, 1].map(() => ({ q: new THREE.Quaternion(), n: -1 })); // the turn each hand on the gun makes to spare its wrist (_easeWrist)
    this.handAt = [0, 1].map(() => ({ q: new THREE.Quaternion(), n: -9 })); // how each hand was turned last frame (_gestureArm)
    this.short = [0, 0]; // how much of its full length each arm at work keeps back (m)
    this.palmOff = [0, 1].map(() => ({ p: new THREE.Vector3(), v: 0, n: -9 })); // how far each free hand was pushed off his body last frame, and how fast
    this.satFor = 0; // how long he has sat with nothing to do (s)
    this.took = 1; // how far the left hand has taken the gun over for an action
    this.letGo = 0; // the left hand off a Panzerschreck, that arm free
    this.room = this.root = this.atWall = null; // the solid things near him, where he is in the world, and what he does about a wall (_offWall)
    this.trailOff = 0; // time left with both hands on a rifle he would trail (s)
    this.freeing = { n: -9, joints: ARM_L.map(() => ({ way: false, left: 0, was: new THREE.Quaternion(), off: new THREE.Quaternion() })) }; // how each joint of that arm goes there (_freeLeft)
    this.easy = 0; // standing easy, the rifle across the body
    this.tmp = new Xf();
    this.tmp2 = new Xf();
    this.holder = 'right';
    this.sight = { p: new THREE.Vector3(), d: new THREE.Vector3() };
    this.weld = 0;
    this.weldK = 1; // how much of the cheek's place on the stock he keeps while he works the action
    this.port = 0;
    this.deep = 0; // how much higher he carries it in deep water (m)
    this.v = {}; // how fast the eased values are moving
    this.dt = 0;
    // Which way each elbow is out from its arm: last frame, this one.
    // What each hand's row of numbers, and each search for its best turn, was last worked out for.
    this._rowRAt = NaN;
    this._rowLAt = new Float64Array(4).fill(NaN);
    this._gripAt = new Float64Array(11).fill(NaN);
    this._holdAt = new Float64Array(11).fill(NaN);
    this._besideAt = new Float64Array(11).fill(NaN);
    this.elbowTurn = [0, 1].map(() => ({ was: new THREE.Vector3(), now: new THREE.Vector3(), dt: 0 }));
    this.twisted = [0, 1].map(() => ({ t: 0, n: -9 })); // how far round each hand was turned last frame (_shareTwist)
    this.swingTurn = [0, 1].map(() => ({ was: new THREE.Vector3(), now: new THREE.Vector3(), dt: 0 })); // (the same for a free arm lying down)
    this.elbowAt = [0, 1].map(() => ({ to: new THREE.Vector3(), rate: 0, on: false })); // which way each elbow pointed last frame: see _elbowPace
    this.gunVisible = true;
    this.released = false; // grenade left the hand during a throw
    // Finger curls per hand (current and target): fingers, index, thumb.
    this.fingers = [[0.35, 0.3, 0.25, 0], [0.35, 0.3, 0.25, 0]];
    this.posed = 0; // (one more each time any finger was: soldierModel.js applyPose)
    this.fingersAt = [[9, 9, 9, 9, 9, 9, 9, 9], [9, 9, 9, 9, 9, 9, 9, 9]]; // as they were last posed
    // The hands as fitted to the weapon (handFit.js): each one's numbers now,
    // how far it has closed on it (0..1) and how far the shooting finger has
    // gone from the frame to the trigger.
    this.rowR = new Float32Array(ROW_R);
    this.rowL = this._rowL = new Float32Array(ROW_L);
    this.fitT = [0, 0];
    this.fitK = [0, 0];
    this.onTrigger = 0;
    this.triggerT = 0;
    this.slideK = 0; // how far back the support hand has slid (0..1 of what it may)
    this.far = false; // drawn at the lowest detail (set by the model)
    this.near = true; // near enough for the clip or the round in his hand to be seen (set by game/soldierView.js)
    this.workRow = [null, null]; // each hand's fingers on what it loads, as fitted to it (soldierReload.js)
    this.workT = [0, 0]; // whether they are to be, and how far they are (0..1)
    this.workK = [0, 0];
    this.fingerT = [[0.35, 0.3, 0.25, 0], [0.35, 0.3, 0.25, 0]];
  }

  // Set a hand's grip target: c fingers, i index, t thumb (0 open .. 1 closed),
  // wrap: radius of a grip the fingers close round (0 = none).
  grip(side, c, i = c, t = c, wrap = 0) {
    const g = this.fingerT[handOf(side)];
    g[0] = c;
    g[1] = i;
    g[2] = t;
    g[3] = wrap;
    this.fitT[handOf(side)] = this.workT[handOf(side)] = 0;
  }
  // The working hand's fingers in a reload: plain curls, or a row fitted to the clip or round.
  _loadGrip3(side, g) {
    if (g.length <= 4) return this.grip(side, ...g);
    // (Round a magazine it opens on the way there, and closes on it from outside.)
    if (side < 0) this.grip(side, 0.36, 0.3, 0.2);
    else this.grip(side, 0.6, 0.5, 0.5);
    this.workRow[handOf(side)] = g;
    this.workT[handOf(side)] = 1;
  }
  // The fingers at a bandage, at some work, or round a steering wheel.
  _workGrip(act) {
    if (this.steering) for (const k of [1, -1]) this.grip(k, 1, 1, 0.7, 0.0125);
    else if (act === 'bandage') {
      this.grip(1, 0.62, 0.55, 0.7);
      this.grip(-1, 0.45, 0.4, 0.4);
    } else {
      this.grip(1, 0.72, 0.62, 0.7);
      this.grip(-1, 0.42, 0.36, 0.4);
    }
  }
  // Ease the fingers toward their targets and write them to the pose.
  applyFingers(pose, dt) {
    const k = dt > 0 ? 1 - Math.exp(-18 * Math.min(dt, 0.1)) : 1;
    this.onTrigger += (this.triggerT - this.onTrigger) * k;
    for (let i = 1; i >= 0; i--) {
      const side = i ? 1 : -1;
      const f = this.fingers[i],
        g = this.fingerT[i],
        to = this.fitT[i];
      for (let n = 0; n < 3; n++) f[n] += (g[n] - f[n]) * k;
      // (Closing round something thick or letting go of it goes over as gently:
      // f[3] how thick, wrapK how far his fingers are laid round it.)
      const round = g[3] > 0 ? 1 : 0;
      if (round) f[3] = this.wrapK[i] > 0.01 ? f[3] + (g[3] - f[3]) * k : g[3];
      let wrapK = this.wrapK[i] + (round - this.wrapK[i]) * k;
      if (Math.abs(wrapK - round) < 0.02) wrapK = round;
      this.wrapK[i] = wrapK;
      if (!wrapK) f[3] = 0;
      let w = this.fitK[i] + (to - this.fitK[i]) * k;
      if (Math.abs(w - to) < 0.01) w = to;
      this.fitK[i] = w;
      let r = this.workK[i] + (this.workT[i] - this.workK[i]) * k;
      if (Math.abs(r - this.workT[i]) < 0.01) r = this.workT[i];
      this.workK[i] = r;
      if (this.far) continue; // (at the lowest detail his hands have no fingers)
      if (r > 0) {
        this.posed++;
        poseHand(pose, side, f[0], f[1], f[2], 0, f[3]);
        if (w > 0) poseFitted(pose, side, side > 0 ? this.rowR : this.rowL, this.onTrigger, w);
        poseFitted(pose, side, this.workRow[i], 0, r);
        this.fingersAt[i][4] = 9;
        continue;
      }
      // Posed again only when they have moved enough to see (a tenth of a degree or so).
      const was = this.fingersAt[i];
      if (w >= 1) {
        // Closed on the weapon: they follow from how the hand is turned on it.
        const a = side > 0 ? this.gripRoll : this.holdTh,
          b = side > 0 ? this.onTrigger : this.holdAl,
          c = side > 0 ? 0 : this.slideK + 3 * this.frontK;
        if (was[4] === 1 && Math.abs(a - was[5]) + Math.abs(b - was[6]) + Math.abs(c - was[7]) < 0.006) continue;
        was[4] = 1;
        was[5] = a;
        was[6] = b;
        was[7] = c;
        this.posed++;
        poseFitted(pose, side, side > 0 ? this.rowR : this.rowL, this.onTrigger);
        continue;
      }
      const cup = side < 0 && f[3] > 0 && this.cupped ? this._cup : undefined,
        tilt = cup ? cup.tilt : 9;
      if (w === was[4] && w === 0 && Math.abs(f[0] - was[0]) + Math.abs(f[1] - was[1]) + Math.abs(f[2] - was[2]) < 0.002 && Math.abs(f[3] - was[3]) < 1e-5 && wrapK === was[8] && Math.abs(tilt - was[5]) < 0.004) continue;
      was[0] = f[0];
      was[1] = f[1];
      was[2] = f[2];
      was[3] = f[3];
      was[4] = w;
      was[5] = tilt;
      was[8] = wrapK;
      this.posed++;
      if (wrapK > 0 && wrapK < 1) {
        poseHand(pose, side, f[0], f[1], f[2], 0, 0);
        const bones = FINGERS[i];
        for (let n = 0; n < bones.length; n++) _open[n].copy(pose.q[bones[n]]);
        poseHand(pose, side, f[0], f[1], f[2], 0, f[3], cup);
        for (let n = 0; n < bones.length; n++) pose.q[bones[n]].slerp(_open[n], 1 - wrapK);
      } else poseHand(pose, side, f[0], f[1], f[2], 0, f[3], cup);
      if (w > 0) poseFitted(pose, side, side > 0 ? this.rowR : this.rowL, this.onTrigger, w);
    }
  }

  setWeapon(info) {
    // (His arms go over from how they are to how he holds the new one: _swap.)
    if (this.info && info && this.anim.info.prone < 0.5) this._swapStart();
    this.slideAt = -1;
    this.holdTh = null;
    this.besideN = null;
    this.offN = -1;
    this.beside = this.besideTo = 0;
    this._rowRAt = this._rowLAt[0] = this._gripAt[0] = this._holdAt[0] = NaN;
    this.rowL = info?.fit?.V || this._rowL;
    this.fitT[1] = this.fitT[0] = this.fitK[1] = this.fitK[0] = 0;
    this.fingersAt[1][4] = this.fingersAt[0][4] = 9;
    this.gripRoll = null;
    this.gripSwing = 0;
    restParts(this.info);
    if (this.info?.boltPart && this.info.boltRest) {
      this.info.boltPart.position.copy(this.info.boltRest.p);
      this.info.boltPart.quaternion.copy(this.info.boltRest.q);
    }
    this.info = info;
    this.G.info = info; // (for when he drops it: soldierRagdoll.js)
  }

  // The frame the hands work in: the chest's, or lying down (when the chest
  // faces the ground) one that faces the way he does.
  _workFrame() {
    const F = this._frame || (this._frame = new Xf());
    const mp = this.anim.mp,
      prone = this.anim.info.prone;
    F.p.copy(mp.p[B.chest]);
    F.q.copy(mp.q[B.chest]);
    if (prone > 0) {
      F.q.slerp(qAxis(_q, AY, this.chestYaw()), prone);
      F.p.y += 0.06 * prone;
      if (this.anim.slope.on) F.q.premultiply(this.anim.slope.q);
    }
    return F;
  }
  // How far an elbow keeps up from level ground so that it rests on the ground
  // there really is under it, as he lies: S and T the shoulder and the hand,
  // pole the side the elbow is on.
  _elbowUp(S, T, pole) {
    const { slope } = this.anim;
    return slope.on ? ELBOW_UP + clamp(this.anim.groundOffset(0.5 * (S.x + T.x) + 0.18 * pole.x, 0.5 * (S.z + T.z) + 0.18 * pole.z), -0.4, 0.4) : ELBOW_UP;
  }
  // A hand in that frame: the wrist at x, y, z, the fingers pointing along f
  // and the palm facing along n (never below the ground).
  _place(side, x, y, z, f, n, out) {
    const F = this._workFrame();
    out.p.set(x, y, z).applyQuaternion(F.q).add(F.p);
    const low = 0.05 + this.anim.lieAt(out.p.x, out.p.z);
    if (out.p.y < low) out.p.y = low;
    const Y = _ra.copy(f).normalize().negate();
    const X = _rd.copy(n).multiplyScalar(side > 0 ? -1 : 1);
    X.addScaledVector(Y, -X.dot(Y)).normalize();
    quatFromAxes(X, Y, _rh.crossVectors(X, Y), out.q);
    out.q.premultiply(F.q);
    return out;
  }
  // One arm at a moment of a throw; the elbow's side goes into pole.
  _throwHand(side, t, keysOf, out, pole) {
    const K = track(t, keysOf, _tk);
    this._place(side, K[0], K[1], K[2], _rc.set(K[3], K[4], K[5]), _rf.set(K[6], K[7], K[8]), out);
    pole.set(K[9], K[10], K[11]).applyQuaternion(this._workFrame().q);
    return out;
  }
  // The turn of the shoulders in a throw or a blow, before the hands are placed.
  _twist(pose, s, t) {
    const anim = this.anim;
    let x = 0,
      bend = 0;
    if (s.action === 'throw') {
      x = keys1(t, 0, 0.36, 0.52, 0.66, 1, 0, -0.75, 0.42, 0.6, 0);
      bend = keys1(t, 0, 0.36, 0.52, 0.66, 1, 0, 0.2, -0.16, -0.26, 0);
    } else {
      const h = clamp(s.meleeHit ?? 0.4, 0.1, 0.9);
      const [a, b, c] = MELEE_TWIST[s.meleeStyle === 'swing' ? 'swing' : 'stab'];
      x = keys1(t, 0, h * 0.5, h, h + (1 - h) * 0.3, 1, 0, a, b, c, 0);
      bend = s.meleeStyle === 'swing' ? keys1(t, 0, h * 0.5, h, h + (1 - h) * 0.3, 1, 0, 0.12, -0.12, -0.25, 0) : 0;
    }
    // (Lying down there is little of it to have.)
    const k = 1 - 0.6 * anim.info.prone;
    anim._rotateModel(pose, B.spine, qAxis(_q3, AY, x * 0.4 * k));
    anim._rotateModel(pose, B.chest, qAxis(_q3, AY, x * 0.6 * k));
    _v.set(Math.cos(anim.sm.yaw), 0, -Math.sin(anim.sm.yaw));
    anim._rotateModel(pose, B.chest, _q3.setFromAxisAngle(_v, bend * k));
  }
  // Binding a wound on his own left forearm: the arm held across him, the right
  // hand passing the bandage over it and under it, turn after turn, and pulling
  // it tight at the end.
  _bandageHands(t, R, L, poleR, poleL) {
    const e = smooth(0.12, 0.24, t) * (1 - smooth(0.74, 0.84, t));
    const a = TAU * 4.2 * clamp((t - 0.14) / 0.64, 0, 1);
    const tug = 0.07 * smooth(0.76, 0.8, t) * (1 - smooth(0.84, 0.9, t));
    const give = 0.012 * Math.sin(a + 1);
    const K = BANDAGE;
    // (Lying down, on his elbows, his hands are further ahead of him.)
    const { prone, crouch } = this.anim.info;
    const far = K.z + K.lie * prone,
      high = K.y + K.up * crouch; // (kneeling, clear of his knee)
    // The forearm runs ahead and to his right, so that the other one comes in
    // behind that hand; the bandage goes round it a hand's breadth from the wrist.
    const fx = K.fx,
      fz = -Math.sqrt(1 - fx * fx);
    this._place(-1, K.x, high + give, far, _rc.set(fx, 0.12, fz), _rf.set(-fz, 0.35, fx), L);
    const c = Math.cos(a) * e,
      d = Math.sin(a) * e;
    const y = (c > 0 ? K.over : K.under) * c + 0.03 * (1 - e),
      o = K.side * d + 0.03 * (1 - e);
    this._place(1, K.x - 0.1 * fx - o * fz + 0.05 + tug, high - 0.005 + y + tug, far - 0.1 * fz + o * fx - K.ahead, _rc.set(K.hx, K.hy * c, K.hy * d + K.hz), _rf.set(0.1, -K.turn * c - 0.3, -0.7 * d), R);
    const q = this._workFrame().q;
    poleR.set(K.out, K.down + 0.25 * c, K.back).applyQuaternion(q);
    poleL.set(-0.75, -0.6, 0.25).applyQuaternion(q);
  }
  // At a kit: the right hand holds it out in front of him by its edge, its face
  // up toward him, and the fingers of the left one are at its open top, as in
  // his own view. (Wound round his arm like a bandage, the kit went through it.)
  _kitHands(t, R, L, poleR, poleL) {
    const { info } = this,
      { prone, crouch } = this.anim.info,
      F = this._workFrame(),
      K = this._kit || (this._kit = new Xf()),
      w = info.anchors.work;
    const a = t * TAU * 5;
    qAxis(K.q, AX, -0.75 + 0.35 * prone).premultiply(F.q);
    // (Its top in the middle, before his chest.)
    K.p.set(0, -0.1 + 0.12 * crouch + 0.05 * prone, -0.33 - 0.12 * prone).applyQuaternion(F.q).add(F.p).sub(_v.copy(w).applyQuaternion(K.q));
    handFromGun(K, info.qHG, info.tHG, R);
    // The other hand from the left and above, its fingertips over the edge.
    const Y = _ra.set(0.75, -0.55, 0.05).normalize().negate(),
      X = _rd.set(0.15, -0.3, -1); // (the back of it toward him)
    X.addScaledVector(Y, -X.dot(Y)).normalize();
    quatFromAxes(X, Y, _rh.crossVectors(X, Y), L.q).premultiply(K.q);
    L.p.set(w.x + 0.012 * Math.cos(a), w.y - 0.01 + 0.01 * Math.sin(a), w.z + 0.01).addScaledVector(Y, 0.165).applyQuaternion(K.q).add(K.p);
    poleR.set(0.7, -0.75, 0.3).applyQuaternion(F.q);
    poleL.set(-0.75, -0.6, 0.25).applyQuaternion(F.q);
  }
  // Working at something in front of him: the left hand holds it, the right
  // hand turns and pushes, short strokes from the shoulder.
  _useHands(t, R, L, poleR, poleL) {
    const w = Math.sin(t * TAU * 4),
      w2 = Math.sin(t * TAU * 4 - 0.9);
    const far = -0.4 - 0.05 * this.anim.info.prone;
    this._place(-1, -0.12, -0.13 + 0.006 * w2, far, _rc.set(0.45, 0.1, -0.9), _rf.set(0.75, -0.55, 0.3), L);
    this._place(1, 0.13 - 0.03 * w, -0.1 + 0.055 * w, far + 0.01 - 0.03 * w2, _rc.set(-0.35, -0.15 + 0.4 * w2, -0.9), _rf.set(-0.75, -0.6, 0.2), R);
    const q = this._workFrame().q;
    poleR.set(0.7, -0.75, 0.3).applyQuaternion(q);
    poleL.set(-0.6, -0.85, 0.25).applyQuaternion(q);
  }
  // Both hands on the steering wheel, at ten to two.
  _wheelHands(R, L, poleR, poleL) {
    const W = WHEEL;
    const sway = 0.05 * Math.sin(this.anim.time * 0.7) + 0.03 * Math.sin(this.anim.time * 1.9);
    for (const side of [1, -1]) {
      const H = side > 0 ? R : L;
      const c = Math.cos(W.at + side * sway),
        sn2 = Math.sin(W.at + side * sway);
      // The rim there, the way it runs (thumb end up) and the way out from the middle.
      const out = _ra.set(side * sn2, c * W.nz, -c * W.ny);
      const along = _rf.set(side * c, -sn2 * W.nz, sn2 * W.ny).negate(); // toward the top
      const X = _rd.copy(out).multiplyScalar(0.75).add(_rh.set(0, W.ny * 0.66, W.nz * 0.66)).normalize(); // the back of the hand
      if (side < 0) X.negate();
      const Z = _gu.copy(along).negate(); // (the thumb is at -Z)
      const Y = _gp.crossVectors(Z, X).normalize();
      quatFromAxes(X, Y, Z.crossVectors(X, Y), H.q);
      gripCenter(side, 0.0125, _v).applyQuaternion(H.q);
      H.p.set(out.x * W.r, W.y + out.y * W.r, W.z + out.z * W.r).sub(_v);
    }
    poleR.set(0.75, -0.7, 0.25);
    poleL.set(-0.75, -0.7, 0.25);
  }

  // chest-frame point -> model
  cp(x, y, z, out) {
    const mp = this.anim.mp;
    return out.set(x, y, z).applyQuaternion(mp.q[B.chest]).add(mp.p[B.chest]);
  }
  chestYaw() {
    const { mp, info, slope } = this.anim;
    return facing(mp.q[B.chest], info.prone, slope.on ? slope.chest : null);
  }

  // How he carries the gun when he is not aiming, eased between: standing easy
  // (a while after he last moved or fired), running (port arms), just fired
  // from the hip (kept up for a second and a half).
  _carryState(dt, s) {
    const anim = this.anim,
      sm = anim.sm;
    dt = Math.min(dt, 0.1);
    const g = anim.g;
    const up = 1 - anim.info.prone;
    // (Wading in over his hips he carries it high too, out of the water.)
    const wade = s.water > 0.6 ? smooth(0.6, 0.85, s.water) : 0;
    if (wade || this.deep) ease(this, this.v, 'deep', up * clamp(s.water - 0.9, 0, 0.32), 4, dt);
    ease(this, this.v, 'port', up * Math.max(wade, (1 - anim.info.crouch) * Math.max(g ? g.run : 0, sm.sprint) * sm.moving), 5.5, dt);
    this.hotT = s.recoil > 0.3 ? 1.5 : Math.max(0, (this.hotT || 0) - dt);
    this.levelT = this.hotT > 1.45 ? 1.5 : Math.max(0, (this.levelT || 0) - (s.action === 'bolt' || s.action === 'reload' ? 0 : dt));
    this.hot += ((this.hotT > 0 ? 1 : 0) - this.hot) * (1 - Math.exp(-(this.hotT > 0 ? 20 : 4) * dt));
    this.easy = (sm.relax || 0) * up * (1 - wade);
    // (He looks down at a reload or a bandage, and up again before it is done.)
    const a = s.action;
    anim.lookDown = a === 'reload' || a === 'bandage' || (a === 'use' && !anim.info.seated) ? env(clamp(s.actionT || 0, 0, 1), 0.16, 0.7) : 0;
    // Running flat out, some men trail the rifle in the right hand at its
    // balance, the other arm pumping (from the bare man's swing: _swingArm).
    ease(this, this.v, 'weldK', a === 'bolt' ? 0.4 : a ? 0 : 1, 7, dt);
    const trail = this.info.kind === 'rifle' && this.info.anchors.gripL && anim.habit < 0.45 && !a && this.hotT <= 0 && !s.aiming && !(this.trailOff > 0) ? sm.sprint * up * (1 - anim.info.crouch) : 0;
    ease(this, this.v, 'trail', smooth(0.35, 0.95, trail), a || this.trailOff > 0 ? 16 : 7, dt);
    if (this.trailOff > 0) this.trailOff -= dt;
    if (this.trail < 0.002) this.trail = 0;
    // A Panzerschreck on his shoulder: he holds it there by the back grip, the
    // left arm free, until he aims it or lies down behind it.
    const free = this.info.far && !a ? this.info.far * (1 - sm.aim) * (1 - smooth(0.02, 0.35, anim.info.prone) * (1 - sm.crawl)) : 0;
    // (From a tube at once: slower, that hand came off it on the wrong side of him, and his elbow leapt.)
    ease(this, this.v, 'letGo', free, a ? (this.info.kind === 'launcher' ? 16 : 10) : 7, dt);
    if (this.letGo < 0.002) this.letGo = 0;
    // (Where the left hand is to keep the gun, it has to be on it first.)
    const both = this.letGo + this.trail < 0.05;
    this.took = !a ? (both ? 1 : 0) : both ? Math.min(1, this.took + 5 * dt) : this.took;
    // (Crawling he has it by the jacket, but not with it at his shoulder: that is
    // out of his arm's reach.)
    // (Nor by the butt where the slope he lies on leaves no room for a hand under it.)
    // (With a drum out to the left it stays there: that arm would go through the drum.)
    if (this.info.front && anim.info.prone > 0.5 && this.info.outline.left < 0.15) {
      const c = this.G.point(this.info.hold.c, _v);
      this.tight = c.y - anim.lieAt(c.x, c.z) < (this.tight ? 0.095 : 0.08);
    } else this.tight = false;
    this.frontK += ((anim.info.prone > 0.5 && !this.tight && (!(sm.crawl > 0.5) || s.aiming) ? 0 : 1) - this.frontK) * (1 - Math.exp(-6 * dt));
    if (Math.abs(this.frontK - Math.round(this.frontK)) < 0.002) this.frontK = Math.round(this.frontK);
  }

  // Desired gun transform without actions.
  _gunPose(s, out) {
    const info = this.info,
      an = info.anchors,
      anim = this.anim,
      sm = anim.sm,
      mp = anim.mp;
    // (A knife, a spade, a kit or a wrench is not aimed: it stays where he has it.)
    const aim = info.kind === 'melee' || info.meta.handheld ? 0 : sm.aim,
      prone = anim.info.prone,
      seated = anim.info.seated;
    const aimed = aim > 0.9998 && info.shouldered; // (all the way: how he would carry it does not come into it)
    const cy = this.chestYaw();
    const A = this.tmp,
      L = this.tmp2;
    A.q.setFromAxisAngle(AY, sm.yaw).multiply(qAxis(_q, AX, sm.pitch));
    // Small breathing sway on the aimed weapon.
    const t = anim.time;
    A.q.multiply(qAxis(_q, AX, Math.sin(t * 1.3) * 0.004)).multiply(qAxis(_q, AY, Math.sin(t * 0.9 + 1) * 0.004));
    if (info.kind === 'pistol') {
      const eye = anim.eyeAt(_v3);
      _v.set(0, 0, -1).applyQuaternion(A.q);
      _v2.copy(eye).addScaledVector(_v, 0.54).add(_v3.set(0.0, -0.07, 0));
      A.placeAnchor(an.gripR, _v2);
      // (At rest low in front of him in both hands, the arms reaching down to it.)
      L.q.setFromAxisAngle(AY, cy + 0.12).multiply(qAxis(_q, AX, -0.7));
      const up = Math.max(anim.info.crouch, anim.info.kneel || 0); // (kneeling, clear of his thigh)
      L.placeAnchor(an.gripR, this.cp(0.05, -0.17 + 0.1 * up, -0.35 - 0.03 * up, _v));
    } else if (info.kind === 'melee') {
      this._meleePose(s, an, L);
      this._tipUp(L);
    } else if (info.kind === 'binoculars') {
      // In use (aiming): up at the eyes, looking where he looks. Otherwise in
      // both hands in front of the chest, tipped down a little.
      const eye = anim.eyeAt(_v3, 0);
      _v.set(0, 0, -1).applyQuaternion(A.q);
      A.placeAnchor(an.eyepiece || an.gripR, _v2.copy(eye).addScaledVector(_v, 0.015));
      L.q.setFromAxisAngle(AY, cy).multiply(qAxis(_q, AX, -0.35));
      L.placeAnchor(an.eyepiece || an.gripR, this.cp(0, 0.1, -0.3, _v));
    } else if (info.kind === 'grenade') {
      A.q.copy(mp.q[B.chest]).multiply(qAxis(_q, AX, 0.4));
      A.placeAnchor(an.gripR, this.cp(0.24, 0.3, 0.06, _v));
      L.q.copy(mp.q[B.chest]);
      // (A kit crouching: up clear of his thigh.)
      const up = info.meta.handheld ? anim.info.crouch * (1 + sm.aim) : 0;
      L.placeAnchor(an.gripR, this.cp(0.15 + 0.03 * up, -0.04 + 0.06 * up, -0.24 - 0.02 * up, _v));
    } else {
      const launcher = info.kind === 'launcher',
        low = launcher && an.muzzle.z > -0.4, // (a Panzerfaust: short enough to carry in front of him)
        lmg = info.kind === 'lmg';
      // (Aimed: the butt in the pocket of the shoulder, inside the joint; a little
      // lower kneeling with that elbow on his knee, where he sits up straighter.)
      const far = info.far;
      const pocket = launcher ? this.cp(0.15, 0.29, 0.09 * far * prone, _v) : this.cp(0.105, 0.168 - 0.03 * (anim.info.kneel || 0) * (anim.elbowRest || 0) * aim, -0.1, _v);
      A.placeAnchor(an.shoulder, pocket);
      // (The butt against his coat, not in it: that much further ahead along the
      // barrel, which leaves his eye and the way it points as they are.)
      this.coatMore = 0;
      if (!launcher && aim > 0) this._buttOnCoat(A);
      if (!aimed) {
        // How he carries it when he is not aiming: the barrel turned left
        // across him by turn and raised by rise (rad), the grip at x, y, z in
        // front of the chest. On the move at the ready, the butt under the
        // right elbow; standing easy, the rifle across the belly; running, at
        // port arms, the barrel up past the left shoulder; just fired, at the
        // hip, pointing where he looks.
        const C = this._carry || (this._carry = { turn: 0, rise: 0, roll: 0, x: 0, y: 0, z: 0 });
        const K = low ? CARRY.tube : launcher ? CARRY.launcher : info.drum || info.outline.under > 0.24 && info.outline.wide > 0.03 ? CARRY.drum : info.outline.left > 0.06 ? (info.kind === 'smg' ? CARRY.sideSmg : CARRY.side) : lmg ? CARRY.lmg : info.kind === 'smg' || info.hold?.axis.y > 0.5 ? CARRY.smg : CARRY.rifle;
        carryMix(C, K.ready, 1);
        carryMix(C, K.crouch, anim.info.crouch);
        carryMix(C, anim.habit < 0.5 ? K.easy : K.easy2, this.easy);
        carryMix(C, K.port, this.port || 0);
        carryMix(C, K.hip, this.hot);
        // (In to his chest and over, up with it before him, as far as his arms go.)
        const deep = this.deep;
        if (deep > 0) C.y += deep;
        // The stride in it: it rides up and down and swings a little with each
        // step, a moment after the body.
        const g = anim.g || { run: 0, sprint: 0 };
        const mv = sm.moving * (1 - prone) * (0.35 * smooth(0.2, 1.4, sm.speed) + 0.65 * g.run);
        const ph = anim.phase * TAU - 0.5;
        const swing = Math.cos(ph) * mv,
          bob = Math.cos(2 * ph + 0.8) * mv;
        const breathe = Math.sin(t * 1.6 - 0.5);
        L.q.setFromAxisAngle(AY, cy + C.turn + 0.07 * swing);
        L.q.multiply(qAxis(_q, AX, C.rise + 0.05 * bob + 0.006 * breathe + this.hot * sm.pitch)).multiply(qAxis(_q, AZ, C.roll + 0.05 * swing));
        L.placeAnchor(an.gripR, this.cp(C.x + 0.018 * swing, C.y + 0.016 * bob + 0.003 * breathe, C.z, _v));
        if (far) {
          // (A Panzerschreck stays up on his shoulder: its shield has no room
          // in front of his chest. The mouth up a little, nodding with each step.)
          const F = this.tmp3 || (this.tmp3 = new Xf());
          F.q.setFromAxisAngle(AY, lerp(sm.yaw, cy, 0.25) + 0.03 * swing).multiply(qAxis(_q, AX, 0.14 + 0.02 * bob + 0.004 * breathe));
          F.placeAnchor(an.shoulder, this.cp(0.15, 0.29, 0.09 * prone, _v));
          L.lerp(F, far);
        }
      }
    }
    // Prone and not aiming: rifle lies forward in the hands.
    if (prone > 0.01 && !aimed) {
      const P = this.tmp4 || (this.tmp4 = new Xf());
      const fy = cy;
      // (Out in front of him on both elbows, the barrel off to his left, far
      // enough ahead that his right arm is not folded up under him; crawling,
      // across in front of him, each end going forward in turn as that elbow
      // does: see LYING.)
      const K = LYING[info.lying],
        C = this._lying || (this._lying = { turn: 0, rise: 0, roll: 0, x: 0, y: 0, z: 0 });
      carryMix(C, K[0], 1);
      const k = K[1] ? sm.crawl : 0,
        way = k * Math.sin(anim.crawlPhase * TAU);
      if (k) carryMix(C, K[1], k);
      P.q.setFromAxisAngle(AY, fy + C.turn - 0.3 * way).multiply(qAxis(_q, AX, C.rise)).multiply(qAxis(_q, AZ, C.roll));
      // (High enough for the magazine under it.)
      const up = Math.max(C.y, info.outline.under ? info.outline.under + 0.015 + an.gripR.y : 0);
      P.placeAnchor(an.gripR, _v2.set(C.x, up, C.z - 0.07 * way).applyAxisAngle(AY, fy));
      if (anim.slope.on) {
        // (Along the ground as it lies there.)
        P.p.applyQuaternion(anim.slope.q);
        P.p.y += anim.slope.h;
        P.q.premultiply(anim.slope.q);
      }
      // (A Panzerschreck stays up on his shoulder, he looks past or through the
      // shield: lowered, it would be where his face is.)
      // Not aiming, his chest is square to the ground: a little further back, in
      // reach of the front hand.
      if (info.far) {
        P.lerp(A, info.far);
        P.p.add(_v2.set(-0.02, 0, 0.06).applyQuaternion(A.q).multiplyScalar(info.far));
      }
      L.lerp(P, prone);
    }
    // Seated, not aiming: across the lap.
    if (seated > 0.01) {
      const P = this.tmp4 || (this.tmp4 = new Xf());
      // (A short gun as in most seats: short in carSeats.js, which has its own way
      // for each of the game's; a long one flat across the thighs.)
      const K = info.outline.butt && an.shoulder.z - an.muzzle.z < 1 ? LAP[0] : LAP[1];
      P.q.setFromAxisAngle(AY, K.turn).multiply(qAxis(_q, AX, K.rise)).multiply(qAxis(_q, AZ, K.roll));
      P.placeAnchor(an.gripR, _v2.set(K.x, K.y, K.z));
      L.lerp(P, seated);
    }
    if (prone > 0 && aim > 0) this._tipForGround(A, prone);
    if (aimed) out.copy(A);
    else out.copy(L).lerp(A, aim);
    // (Worked out every other frame, the men in turn, and eased.)
    const off = this.offBody;
    if (aimed || seated >= 1 || s.action === 'melee') this.offN = -1;
    else {
      if (this.offN < 0 || (this.offN = (this.offN ^ 1)) === 0) {
        _gp.copy(out.p);
        this._clearOfBody(out);
        this.offTo.copy(out.p).sub(_gp);
        out.p.copy(_gp);
        if (this.offN < 0) {
          off.copy(this.offTo);
          this.offN = this._gripN & 1;
        }
      }
      // (At an arm's pace: it may be pushed out on the other side all at once.)
      _gp.copy(this.offTo).sub(off).multiplyScalar(1 - Math.exp(-45 * this.dt));
      off.add(_gp.clampLength(0, 1.6 * this.dt));
      out.p.addScaledVector(off, (1 - aim ** 8) * (1 - seated));
    }
    // (Crawling, no further ahead of him than his left hand reaches on it.)
    const k = prone * sm.crawl * (1 - aim);
    if (k > 0 && info.qLG && this.holdTh !== null) {
      const to = _v.copy(anim.mp.p[B.upperArmL]).sub(handFromGun(out, this.qLGcur, this.tLGcur, this.tmp).p),
        far = to.length() - CRAWL_REACH;
      if (far > 0) out.p.addScaledVector(to, (k * far) / (far + CRAWL_REACH));
    }
    this._restOn(out, prone, aim);
    if (this.coatMore > 0) out.p.addScaledVector(_v.set(0, 0, -1).applyQuaternion(out.q), this.coatMore * aim);
    // Recoil: kick back and up around the shoulder.
    // (Over two or three frames: in one, his hands jumped with it.)
    this.kick += ((s.recoil || 0) - this.kick) * (1 - Math.exp(-50 * this.dt));
    const r = this.kick;
    if (r > 0.002) {
      const pivot = info.shouldered ? out.point(an.shoulder, _v3) : out.point(an.gripR, _v3);
      _q2.copy(out.q).multiply(qAxis(_q, AX, 0.1 * r));
      out.q.copy(_q2);
      out.placeAnchor(info.shouldered ? an.shoulder : an.gripR, pivot);
      // (Mostly his shoulder that gives, with the gun against it: _aimTorso. Kneeling or lying the butt sits deeper in it already.)
      out.p.add(_v.set(0, 0.006, info.shouldered ? lerp(0.018, 0, Math.max(prone, anim.info.kneel || 0)) : 0.045).applyQuaternion(out.q).multiplyScalar(r));
    }
    anim.lieTurn = info.lieTurn;
    // (Behind a gun held far out he stands more across its line: that shoulder is nearer, and the arm not out straight.)
    anim.bladeAngle = info.shouldered ? (info.kind === 'launcher' ? 0.45 : 0.72 + 0.35 * (info.lieTurn || 0) * (1 - Math.max(prone, anim.info.crouch))) : 0;
    anim.hipsUnder = info.kind === 'launcher' ? 0.6 : 1; // (under a tube on his shoulder less, or its sight left his eye)
    // (Kneeling to shoot he rests his left elbow on his knee; not under a tube on
    // the shoulder, too high for that; with his hand on a magazine or a drum it
    // is down there nearly by itself.)
    anim.elbowRest = info.shouldered && info.kind !== 'launcher' ? (info.hold?.axis.y > 0.5 ? 0.25 : (info.meta.elbowRest ?? 1)) : 0;
    return out;
  }

  // The butt against his coat, not in it: the gun goes that much further ahead
  // along the barrel, which leaves his eye and the way it points as they are.
  _buttOnCoat(A) {
    const { p, q } = this.anim.mp;
    const { prone, kneel } = this.anim.info;
    const { lo, hi, z } = this.info.outline.butt;
    const inv = _q3.copy(q[B.chest]).invert();
    const d = _v3.set(0, 0, -1).applyQuaternion(A.q).applyQuaternion(inv);
    const c = p[B.chest];
    let far = 0;
    for (let i = 0; i < 2; i++) {
      const T = _v2.set(0, i ? hi : lo, z).applyQuaternion(A.q).add(A.p).sub(c).applyQuaternion(inv);
      // (His chest: upright up to the collar bone, then sloping back; and falling
      // away toward the arm.)
      const coat = -0.139 + 0.7 * Math.max(0, T.y - 0.14) + 1.3 * Math.max(0, T.x - 0.115);
      far = Math.max(far, (T.z - coat) / Math.max(0.5, 0.7 * Math.max(0, d.y) - d.z));
    }
    // (No further than his left hand can still reach its hold on it, with that
    // elbow on his knee when he kneels.)
    if (far <= 0) return;
    const { reach, reachKneeling, reachLying, lieRest } = this.info;
    const up = lerp(reach, reachKneeling, (kneel || 0) * (this.anim.elbowRest || 0));
    const most = Math.min(far, lerp(up, lieRest, prone));
    A.p.addScaledVector(d.applyQuaternion(q[B.chest]), most);
    // (Lying down the last of it only once it has come to rest on the ground
    // ahead, or it would find other ground there and point elsewhere.)
    this.coatMore = Math.min(far, lerp(up, reachLying, prone)) - most;
  }

  // Lying and aiming, a long magazine under the gun would be in the ground: he
  // tips the gun over to the side about its line of sight, which leaves his eye
  // and the way it points as they are. (A little of it for a drum, which hardly
  // reaches the ground and which his left arm has to go round.)
  _tipForGround(A, k) {
    const { outline, anchors } = this.info;
    if (outline.under < 0.12) return;
    const at = _v.set(0, 0, outline.z).applyQuaternion(A.q).add(A.p);
    const a = tipClear(at.y - this._groundUnder(at.x, at.z) - 0.004 - outline.wide * 0.6, outline.under);
    if (a <= 0) return;
    const c = A.point(_v2.copy(anchors.rearSight || _v3.set(0, 0.04, 0)), _v2);
    A.q.multiply(qAxis(_q, AZ, (this.info.drum ? lerp(0.2, 1, smooth(0.7, 1.05, a)) : 1) * TIP * a * k));
    A.p.copy(anchors.rearSight || _v3.set(0, 0.04, 0)).applyQuaternion(A.q).negate().add(c);
  }

  // The height of the ground under a place (model space). (On a floor or a bridge
  // the ground below it does not count: he lies on something level.)
  _groundUnder(x, z) {
    const f = this.anim.groundOffset;
    if (!f) return 0;
    if (this._floorAt !== this.frame) {
      this._floorAt = this.frame;
      this._floor = f(0, 0) < -0.2;
    }
    return this._floor ? 0 : f(x, z);
  }
  // Lying down, a gun pointed at the ground close ahead goes down only as far as
  // the ground lets it: the muzzle, or the legs folded forward under it, come to
  // rest on it, and it stays there while he looks further down. It turns about
  // the place where his eye is, so neither his eye nor his hold of it moves; how
  // far it was turned is kept (rest), for his head to look along the aim as before.
  // Where the ground falls away ahead of him it points all the way down.
  _restOn(G, k, aim) {
    const R = this.rest || (this.rest = { q: new THREE.Quaternion(), c: new THREE.Vector3(), a: 0 });
    R.a = 0;
    const { anchors, shouldered, kind, outline } = this.info;
    if (!(shouldered || (kind === 'pistol' && aim > 0)) || !outline.belly || k < 0.05) return;
    const c = G.point(anchors.gripR, R.c);
    if (aim > 0) {
      const rs = G.point(_v2.copy(anchors.rearSight || _v3.set(0, 0.03, 0)), _v2);
      const d = _v3.set(0, 0, -1).applyQuaternion(G.q);
      const eye = this.anim.eyeAt(_ra);
      if (!shouldered) rs.copy(eye);
      rs.addScaledVector(d, _ra.sub(rs).dot(d));
      c.lerp(rs, aim);
    }
    this._turnUp(G, c, smooth(0.05, 0.6, k), R);
  }
  // Turn a gun up about a place c by as much as any of its underside is in the
  // ground (k: how much of that). What it was turned by goes into R.
  _turnUp(G, c, k, R = null) {
    const { belly, foot } = this.info.outline;
    const d = _v2.set(0, 0, -1).applyQuaternion(G.q),
      flat = len2(d.x, d.z);
    if (flat < 1e-3) return;
    const fx = d.x / flat,
      fz = d.z / flat;
    let up = 0;
    const n = belly.length / 2 + (foot ? 1 : 0);
    // (Twice over: turned up, it is over other ground.)
    for (let round = 0; round < 3; round++) {
      let more = 0;
      for (let i = 0; i < n; i++) {
        // (The hinge of its legs no lower than they can be folded.)
        const legs = i * 2 >= belly.length;
        const p = _v3.set(0, legs ? foot.y : belly[i * 2], legs ? foot.z : belly[i * 2 + 1]).applyQuaternion(G.q).add(G.p).sub(c);
        const ahead = p.x * fx + p.z * fz,
          aside = p.z * fx - p.x * fz;
        const l = len2(ahead, p.y);
        if (p.dot(d) < 0.12) continue; // (beside the hand that holds it, or behind)
        const e = Math.atan2(p.y, ahead) + up,
          far = Math.cos(e) * l;
        const y = this._groundUnder(c.x + fx * far - fz * aside, c.z + fz * far + fx * aside) + (legs ? 0.3 * foot.long : 0.012);
        const need = Math.asin(clamp((y - c.y) / l, -1, 0.35)) - e;
        if (need > more) more = need;
      }
      if (more < 1e-4) break;
      up += more;
    }
    up = Math.min(up * k, 1.5);
    if (up <= 0) return;
    const q = _q.setFromAxisAngle(_v3.set(-fz, 0, fx), up);
    G.p.sub(c).applyQuaternion(q).add(c);
    G.q.premultiply(q);
    if (R) {
      R.a = up;
      R.q.copy(q);
    }
  }

  // Lying down with his hands at something else: the gun he holds or has put
  // beside him clear of the ground, turned about c and lifted.
  _offGround(G, c) {
    const lie = smooth(0.05, 0.6, this.anim.info.prone);
    const { belly, butt } = this.info.outline;
    if (!lie || !butt) return;
    this._turnUp(G, c, lie);
    let low = 0;
    for (let i = 0; i <= belly.length; i += 2) {
      const last = i === belly.length;
      const p = _v3.set(0, last ? butt.lo : belly[i], last ? butt.z : belly[i + 1]).applyQuaternion(G.q).add(G.p);
      low = Math.max(low, this._groundUnder(p.x, p.z) + 0.012 - p.y);
    }
    G.p.y += low * lie;
  }

  // Not aimed, the gun stays clear of his trunk, his head and his legs: it is
  // moved off them by as much as any part of it would be in them.
  _clearOfBody(G) {
    const { p, q } = this.anim.mp;
    const at = this.info.outline.at,
      n = at.length;
    // The gun's points as they are turned now, and the lines through his body.
    const { x: qx, y: qy, z: qz, w: qw } = G.q;
    const xx = 1 - 2 * (qy * qy + qz * qz), xy = 2 * (qx * qy - qw * qz), xz = 2 * (qx * qz + qw * qy),
      yx = 2 * (qx * qy + qw * qz), yy = 1 - 2 * (qx * qx + qz * qz), yz = 2 * (qy * qz - qw * qx),
      zx = 2 * (qx * qz - qw * qy), zy = 2 * (qy * qz + qw * qx), zz = 1 - 2 * (qx * qx + qy * qy);
    for (let i = 0; i < n; i += 4) {
      const x = at[i], y = at[i + 1], z = at[i + 2];
      PTS[i] = xx * x + xy * y + xz * z;
      PTS[i + 1] = yx * x + yy * y + yz * z;
      PTS[i + 2] = zx * x + zy * y + zz * z;
    }
    // (And how far all of them reach, thick as they are: no other part of the gun can be in him.)
    let lx = 9, ly = 9, lz = 9, hx = -9, hy = -9, hz = -9;
    for (let i = 0; i < BODY.length; i++) {
      const [ba, bb, r] = BODY[i];
      const a = p[ba], b = p[bb], j = i * 8, w = i ? r : r + FLANK;
      if (a.x < b.x) (lx = Math.min(lx, a.x - w)), (hx = Math.max(hx, b.x + w));
      else (lx = Math.min(lx, b.x - w)), (hx = Math.max(hx, a.x + w));
      if (a.y < b.y) (ly = Math.min(ly, a.y - w)), (hy = Math.max(hy, b.y + w));
      else (ly = Math.min(ly, b.y - w)), (hy = Math.max(hy, a.y + w));
      if (a.z < b.z) (lz = Math.min(lz, a.z - w)), (hz = Math.max(hz, b.z + w));
      else (lz = Math.min(lz, b.z - w)), (hz = Math.max(hz, a.z + w));
      const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z;
      SEG[j] = a.x;
      SEG[j + 1] = a.y;
      SEG[j + 2] = a.z;
      SEG[j + 3] = x;
      SEG[j + 4] = y;
      SEG[j + 5] = z;
      SEG[j + 6] = 1 / (x * x + y * y + z * z || 1);
      SEG[j + 7] = r;
    }
    const side = _sb.set(FLANK, 0, 0).applyQuaternion(q[B.chest]);
    const sx = side.x, sy = side.y, sz = side.z;
    let gx = G.p.x, gy = G.p.y, gz = G.p.z;
    for (let round = 0; round < 2; round++) {
      let moved = false;
      for (let i = 0; i < n; i += 4) {
        const w = at[i + 3], X = PTS[i] + gx, Y = PTS[i + 1] + gy, Z = PTS[i + 2] + gz;
        if (X < lx - w || X > hx + w || Y < ly - w || Y > hy + w || Z < lz - w || Z > hz + w) continue;
        for (let j = 0; j < SEGS; j += 8) {
          let x = PTS[i] + gx - SEG[j], y = PTS[i + 1] + gy - SEG[j + 1], z = PTS[i + 2] + gz - SEG[j + 2];
          let t = (x * SEG[j + 3] + y * SEG[j + 4] + z * SEG[j + 5]) * SEG[j + 6];
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          x -= SEG[j + 3] * t;
          y -= SEG[j + 4] * t;
          z -= SEG[j + 5] * t;
          if (j === 0) {
            let w = (x * sx + y * sy + z * sz) / (FLANK * FLANK);
            w = w < -1 ? -1 : w > 1 ? 1 : w;
            x -= sx * w;
            y -= sy * w;
            z -= sz * w;
          }
          const r = SEG[j + 7] + at[i + 3],
            d2 = x * x + y * y + z * z;
          if (d2 >= r * r || d2 < 1e-8) continue;
          const m = r / Math.sqrt(d2) - 1;
          gx += x * m;
          gy += y * m;
          gz += z * m;
          moved = true;
        }
      }
      if (!moved) break;
    }
    // (Nor in the ground.)
    let low = 0;
    const lying = this.anim.info.prone > 0.5;
    for (let i = 0; i < n; i += 4) {
      const y = PTS[i + 1] + gy - at[i + 3] - 0.004;
      if (y < 0.35) low = Math.max(low, (lying ? this._groundUnder(PTS[i] + gx, PTS[i + 2] + gz) : 0) - y);
    }
    // (Lying, the toe of its butt too, which reaches lower on some.)
    const butt = lying && this.info.outline.butt;
    if (butt) {
      const y = yy * butt.lo + yz * butt.z + gy - 0.004;
      low = Math.max(low, this._groundUnder(xy * butt.lo + xz * butt.z + gx, zy * butt.lo + zz * butt.z + gz) - y);
    }
    gy += low;
    G.p.set(gx, gy, gz);
  }

  // A wall, a bank or a tree close ahead of him: his gun drawn back from it and,
  // when he neither aims nor fires, the muzzle up or down (soldierRoom.js).
  // (Not slung, thrown past or in a blow, nor lying down, where it rests on the ground.)
  _offWall(G, act) {
    const W = this.atWall || (this.atWall = new GunRoom()),
      { info, anim } = this,
      { prone, seated, crouch } = anim.info,
      aim = anim.sm.aim;
    const o = this._wallAt || (this._wallAt = {});
    o.room = act === 'throw' || act === 'bandage' || act === 'use' || act === 'melee' ? null : this.room;
    o.at = this.root;
    o.anchors = info.anchors;
    o.kind = info.kind;
    o.chest = anim.mp.p[B.chest];
    o.aim = aim;
    // (Once he fires his gun stays level until he has stopped for good: from his
    // last shot, not counting the time he works the bolt or loads.)
    o.level = this.levelT > 0;
    o.free = act === 'bolt' || o.level ? 0 : 1 - aim;
    o.eye = lerp(EYE[0], EYE[1], crouch);
    o.sm = anim.sm;
    o.flat = aim > 0 && ARM[info.kind] ? this._levelG : null;
    o.k = prone > 0 ? (1 - smooth(0, 0.5, prone)) * (1 - seated) : 1 - seated;
    o.speed = anim.sm.speed;
    o.dt = this.dt;
    o.crouch = crouch;
    o.far = info.far;
    o.left = info.outline.left; // (a magazine out to the left would come into his ribs)
    o.pushed = W.off; // (how far his body keeps it out: _keepOff)
    if (!W.take(G, o)) return void (this.atWall = null);
    // (Running with the rifle in one hand: both on it past a wall in the way.)
    if (this.trail > 0.3 && o.room && this._trailMeets(o.room)) this.trailOff = 0.7;
    if (W.back === 0 && W.tilt === 0) return;
    const was = (this._wallWas || (this._wallWas = new THREE.Vector3())).copy(G.p);
    // (Off his own body: worked out every other frame, as in _gunPose, now and
    // then once his gun is where he wants it and he stands, and eased.)
    const e = Math.min(1, Math.max(W.back / 0.1, Math.abs(W.tilt) / 0.3)) * o.k;
    const busy = o.speed > 0.2 || Math.abs(W.backV) > 0.02 || Math.abs(W.tiltV) > 0.05 || Math.abs(aim - W.aim) > 0.01;
    if (--W.turn < 0 || (busy && W.turn > 1)) {
      W.turn = busy ? 1 : 7;
      W.aim = aim;
      this._clearOfBody(G);
      W.offTo.copy(G.p).sub(was);
    }
    W.off.add(_v.copy(W.offTo).multiplyScalar(smooth(0, 0.15, e)).sub(W.off).multiplyScalar(1 - Math.exp(-25 * this.dt)).clampLength(0, this.dt));
    G.p.copy(was).addScaledVector(W.off, smooth(0, 0.12, e));
    W.by.add(G.p).sub(was);
  }

  // Is there anything ahead of a rifle trailed in one hand?
  _trailMeets(room) {
    const D = this._trailDir || (this._trailDir = new THREE.Vector3()),
      at = this._trailAt || (this._trailAt = new THREE.Vector3()),
      an = this.info.anchors;
    D.set(0, 0, -1).applyQuaternion(this.G.q).transformDirection(this.root);
    this.G.point(an.gripR, at).applyMatrix4(this.root);
    return room.along(at, D, an.gripR.z - an.muzzle.z + 0.03 + Math.min(0.6, 0.14 * this.anim.sm.speed));
  }

  // The same in a throw and slung on his back, but at an arm's pace, for as much
  // of the gun as is on its way there (e, 0..1; first: it only begins).
  _keepOff(G, e, first = this.offAt !== this.frame - 1, pace = 2.4, off = this.gunOff || (this.gunOff = new THREE.Vector3())) {
    if (off === this.gunOff) this.offAt = this.frame;
    const was = this._gunWas || (this._gunWas = new THREE.Vector3());
    if (first) off.set(0, 0, 0);
    was.copy(G.p);
    this._clearOfBody(G);
    off.add(G.p.sub(was).multiplyScalar(smooth(0, 0.15, e)).sub(off).multiplyScalar(1 - Math.exp(-25 * this.dt)).clampLength(0, pace * this.dt));
    G.p.copy(was).addScaledVector(off, smooth(0, 0.12, e));
  }

  // How far back a bipod's legs must go for their feet to be out of the wall.
  _foldLegs(foot, at, q, a, side) {
    const e = this.root.elements;
    // (That side in the model's space.)
    const x = e[0] * side.x + e[1] * side.y + e[2] * side.z,
      y = side.y,
      z = e[8] * side.x + e[9] * side.y + e[10] * side.z,
      w = side.w - (e[12] * side.x + e[13] * side.y + e[14] * side.z);
    const chest = this.anim.mp.p[B.chest],
      clear = this.atWall?.up ? 0.03 : 0.01;
    let most = 0;
    for (; most < FOLDED; most += 0.1) {
      _bq.copy(q).multiply(foot.rest).multiply(qAxis(_q, AX, a - most));
      let in_ = false;
      for (const end of foot.ends) {
        const v = _v3.copy(end).applyQuaternion(_bq).add(at);
        // (Those of a PTRD are close to him: no further than his chest.)
        if (v.distanceToSquared(chest) < 0.08) return Math.max(0, most - 0.1);
        if (v.x * x + v.y * y + v.z * z < w + clear) in_ = true;
      }
      if (!in_) break;
    }
    return most;
  }

  // The legs of a bipod under a gun near the ground: swung forward until their
  // feet stand on it instead of in it.
  _standLegs() {
    const foot = this.info?.outline?.foot;
    if (!foot) return;
    const { p, q } = this.G;
    const at = _v.set(0, foot.y, foot.z).applyQuaternion(q).add(p);
    // (Pointing down, the legs start out swung back by as much.)
    const d = _v2.set(0, 0, -1).applyQuaternion(q),
      slope = Math.asin(clamp(d.y, -1, 1));
    let h = at.y,
      hill = 0; // (the ground under them, as it rises ahead)
    if (this.anim.info.prone > 0) {
      const g = this._groundUnder(at.x, at.z);
      hill = Math.atan2(this._groundUnder(at.x + foot.long * d.x, at.z + foot.long * d.z) - g, foot.long * len2(d.x, d.z) + 0.01);
      h = (h - g) * Math.cos(hill);
    }
    let a = h > foot.long + 0.05 ? 0 : Math.max(0, tipClear(h - 0.01, foot.long) + hill - slope);
    // (Tipped over for what hangs under it, its legs turn on the barrel and stand
    // level.)
    const lie = this.anim.info.prone;
    const turn = _q2.identity();
    if (lie > 0) {
      const x = _ra.set(1, 0, 0).applyQuaternion(q),
        y = _v3.set(0, 1, 0).applyQuaternion(q);
      qAxis(turn, AZ, -lie * clamp(Math.atan2(x.y, y.y), -1.7, 1.7));
    }
    const set = () => foot.part.quaternion.copy(turn).multiply(foot.rest).multiply(qAxis(_q, AX, a));
    set();
    // (At a wall he folds them back along the barrel, as far as it takes.)
    const W = this.atWall;
    if (W || foot.fold > 0) {
      const at_ = W && W.back > 0.02 && !(lie > 0) && W.side.lengthSq() > 0;
      if (!at_) foot.to = 0;
      else if (!(this.frame & 3) || foot.to === undefined) foot.to = this._foldLegs(foot, at, q, a, W.side);
      const to = foot.to;
      foot.fold = (foot.fold || 0) + (to - (foot.fold || 0)) * (1 - Math.exp(-14 * this.dt));
      if (foot.fold < 0.01) foot.fold = 0;
      a -= foot.fold;
      set();
    }
    if (!(lie > 0) || h > foot.long + 0.05) return;
    // (On from there until the lower of its feet, as they are, is just on the
    // ground under it.)
    for (let k = 0; k < 3; k++) {
      let deep = -1,
        ahead = 0;
      _bq.copy(q).multiply(foot.part.quaternion);
      for (let i = 0; i < foot.ends.length; i++) {
        const e = _v3.copy(foot.ends[i]).applyQuaternion(_bq);
        if (!k && (i === 0 || foot.ends[i].x * foot.ends[i - 1].x < 0)) LEG_AT[foot.ends[i].x < 0 ? 0 : 1] = this._groundUnder(at.x + e.x, at.z + e.z);
        const under = LEG_AT[foot.ends[i].x < 0 ? 0 : 1] + 0.001 - at.y - e.y;
        if (under > deep) (deep = under), (ahead = e.x * d.x + e.z * d.z);
      }
      if (Math.abs(deep) < 0.003 || (deep < 0 && a <= 0)) break;
      a = clamp(a + deep / Math.max(ahead, 0.4 * foot.long), 0, 1.6);
      set();
    }
  }

  // A close-combat weapon: carried, or in a blow (action 'melee', actionT 0..1,
  // meleeStyle 'stab' | 'swing', meleeHit the fraction where it lands).
  _meleePose(s, an, out) {
    const style = s.meleeStyle === 'swing' ? 'swing' : 'stab';
    const K = MELEE_KEYS;
    const key = (k, x) => {
      const cq = this.anim.mp.q[B.chest];
      x.q.copy(cq).multiply(qAxis(_q, AY, k[4])).multiply(qAxis(_q2, AX, k[3])).multiply(qAxis(_q, AZ, k[5]));
      // (Kneeling, a swing ends over the raised knee.)
      const over = k === K.follow ? KNEE_UP * this.anim.info.crouch : 0;
      return x.placeAnchor(an.gripR, this.cp(k[0], k[1] + over, k[2] - over / 3, _v));
    };
    const carry = K.carry[style];
    if (s.action !== 'melee') return key(carry, out);
    const t = clamp(s.actionT || 0, 0, 1),
      h = clamp(s.meleeHit ?? 0.4, 0.1, 0.9);
    const [a, b] = _mk;
    const seg = (k0, k1, t0, t1, ease) => {
      key(k0, a);
      key(k1, b);
      const u = clamp((t - t0) / Math.max(1e-6, t1 - t0), 0, 1);
      return out.copy(a).lerp(b, ease(u));
    };
    const sm = (u) => u * u * (3 - 2 * u),
      inQ = (u) => u * u * (2.2 - 1.2 * u),
      outQ = (u) => 1 - (1 - u) * (1 - u);
    if (style === 'stab') {
      const tc = h * 0.45,
        tb = h + (1 - h) * 0.3;
      if (t < tc) return seg(carry, K.cock, 0, tc, sm);
      if (t < h) return seg(K.cock, K.out, tc, h, inQ);
      if (t < tb) return key(K.out, out);
      return seg(K.out, carry, tb, 1, sm);
    }
    const tr = h * 0.55,
      tf = h + (1 - h) * 0.3;
    if (t < tr) return seg(carry, K.raise, 0, tr, sm);
    if (t < h) return seg(K.raise, K.strike, tr, h, inQ);
    if (t < tf) return seg(K.strike, K.follow, h, tf, outQ);
    return seg(K.follow, carry, tf, 1, sm);
  }

  _swapStart(held = null) {
    if (!this.lastArms || this.fell) return;
    this.swapHeld = held; // (the same gun as before, in that hand)
    for (let i = 0; i < SWAPS.length; i++) this.swapFrom[i].copy(this.lastArms[i]);
    // (And where his weapon was, as his chest has it.)
    const C = this.anim.mp.q[B.chest];
    const g = this.gunFrom || (this.gunFrom = new Xf());
    g.p.copy(this.G.p).sub(this.anim.mp.p[B.chest]).applyQuaternion(_q.copy(C).invert());
    g.q.copy(_q).multiply(this.G.q);
    this.swap = SWAP;
  }
  // He fell. When he is next up it is a new man, who has his weapon in his hands
  // at once: nothing goes over from how the last one lay.
  fall() {
    this.fell = true;
    this.swap = 0;
    this.was = null;
    this.wasT = 0;
    this.slinging.act = null;
    this.slinging.ending = false;
    this.slinging.t = 0;
  }

  // Bandaging or at work he slings his weapon first and takes it off again at
  // the end. Come into half way, or broken off half way, that is still done,
  // only quickly: the weapon went from his hands to his back and back again in
  // one frame.
  _slinging(s, dt) {
    const N = this.slinging;
    const act = s.action || null,
      t = clamp(s.actionT || 0, 0, 1);
    const slings = (act === 'bandage' || act === 'use') && !this.info.meta.handheld && !(this.anim.info.seated > 0.5);
    if (slings) {
      if (N.act !== act || N.ending) (N.t = N.ending ? 1 - N.t : 0), (N.act = act), (N.ending = false);
      // (On his own time from the start, nothing of this is felt.)
      N.t = t < N.t ? t : Math.min(t, N.t + dt * (N.t < 0.16 ? SLING_PACE : 4 * SLING_PACE));
      if (t - N.t < 0.02) N.t = t;
      return N;
    }
    if (N.act && !act && !(this.anim.info.seated > 0.5) && !this.info.meta.handheld) {
      if (!N.ending) {
        if (N.t < 0.94) this._swapStart();
        N.t = N.t < 0.15 ? 1 - N.t : Math.max(N.t, 0.85);
        N.ending = true;
      }
      N.t += dt * SLING_PACE;
      if (N.t < 1) return N;
    }
    N.act = null;
    N.ending = false;
    N.t = 0;
    const O = this.doing;
    O.act = act;
    O.t = t;
    return O;
  }
  // Just after he took another weapon his arms are still on the way to it.
  _swap(pose, holder) {
    const mp = this.anim.mp;
    this.swap -= this.dt;
    const w = smooth(0, SWAP, this.swap);
    if (this.swap <= 0) return;
    SWAPS.forEach((b, i) => pose.q[b].slerp(this.swapFrom[i], w));
    mp.fk(pose, B.shoulderL, B.handR);
    if (holder === 'right') gunFromHand(this._handXf(1, this.tmp), this.qHGcur, this.tHGcur, this.G);
    else if (holder === 'left') gunFromHand(this._handXf(-1, this.tmp), this.qLGcur, this.tLGcur, this.G);
    if (!this.swapHeld || (holder !== 'right' && holder !== 'left')) return;
    // (His hand was turned otherwise on it, or it was in the other one: the gun
    // goes over from where it was, and does not follow the new hand at once.)
    const C = mp.q[B.chest];
    _q.copy(C).multiply(this.gunFrom.q);
    this.G.p.lerp(_v.copy(this.gunFrom.p).applyQuaternion(C).add(mp.p[B.chest]), w);
    this.G.q.slerp(_q, w);
    this.loose = true;
  }

  // The far end of a long bat or spade, swung low, goes no lower than the ground.
  _tipUp(G) {
    const { gripR, muzzle } = this.info.anchors;
    const a = G.point(gripR, _v3),
      d = G.point(muzzle, _v2).sub(a),
      l = d.length();
    const least = TIP_LOW - a.y;
    if (d.y >= least || l < 0.01) return;
    const flat = len2(d.x, d.z);
    if (flat < 1e-3) return;
    const turn = Math.asin(clamp(least / l, -1, 1)) - Math.atan2(d.y, flat);
    _q.setFromAxisAngle(_v.set(-d.z / flat, 0, d.x / flat), turn);
    G.q.premultiply(_q);
    G.placeAnchor(gripR, a);
  }

  // Elbow poles (model space): out and down when shouldering, down at low
  // ready, down onto the ground when prone.
  _poles(aim, outR, outL) {
    const mp = this.anim.mp;
    const prone = this.anim.info.prone;
    outR.set(lerp(0.5, 0.95, aim), lerp(-0.8, -0.4, aim), lerp(0.45, 0.35, aim)).applyQuaternion(mp.q[B.chest]);
    outL.set(lerp(-0.45, -0.12, aim), -1, lerp(0.2, 0.0, aim)).applyQuaternion(mp.q[B.chest]);
    if (prone > 0.01) {
      const cy = this.chestYaw();
      outR.lerp(_v.set(0.7, -1, 0.3).applyAxisAngle(AY, cy), prone);
      outL.lerp(_v.set(-0.7, -1, 0.3).applyAxisAngle(AY, cy), prone);
    }
  }

  // Shrug / reach the clavicles toward the hand targets.
  _clavicles(pose, tR, tL) {
    const mp = this.anim.mp;
    for (let side = 1; side >= -1; side -= 2) {
      const t = side > 0 ? tR : tL;
      const sh = side > 0 ? B.shoulderR : B.shoulderL;
      if (!t) {
        pose.q[sh].identity();
        continue;
      }
      _v.copy(t).sub(mp.p[sh + 1]).applyQuaternion(_q.copy(mp.q[B.chest]).invert());
      // (Kneeling to shoot, the left shoulder hangs, that elbow on the knee.)
      const { sm, info } = this.anim;
      const kn = side < 0 ? this.held * (info.kneel || 0) * (this.anim.elbowRest || 0) : 0;
      const e = clamp(_v.y * 0.9 + 0.08, 0, 0.32 + (side < 0 ? 0.3 * info.prone : 0)) - 0.32 * kn;
      const p = clamp(-_v.z * 0.35, -0.05, 0.22) + 0.2 * kn - (side > 0 ? 0.12 * this.held : 0);
      pose.q[sh].setFromAxisAngle(AZ, side * e).multiply(qAxis(_q, AY, side * p));
    }
    mp.fk(pose, B.shoulderL, B.handR);
    // A support hand that would still end short of its hold: the shoulder goes
    // further forward after it, as anyone's does reaching out along a long gun.
    if (tL) {
      const short = _v.copy(tL).sub(mp.p[B.upperArmL]).length() - ARM_REACH;
      if (short > 0) {
        pose.q[B.shoulderL].multiply(qAxis(_q, AY, -Math.min(0.7, short / 0.12)));
        mp.fk(pose, B.shoulderL, B.handL);
      }
    }
  }

  // Turn a hand holding the grip (H, from gun G) round the grip's axis by a (rad).
  _rollAboutGrip(H, G, a) {
    const info = this.info;
    const c = G.point(info.anchors.gripR, _rc);
    const axis = _ra.copy(info.gripAxis).applyQuaternion(G.q).normalize();
    const r = _rq.setFromAxisAngle(axis, a);
    H.p.sub(c).applyQuaternion(r).add(c);
    H.q.premultiply(r);
    return H;
  }
  // The same, the palm then moved to where it lies on this weapon so turned.
  _turnGrip(H, G, a) {
    this._rollAboutGrip(H, G, a);
    const { fit, shift0 } = this.info;
    if (fit) {
      const row = this.rowR;
      if (!(Math.abs(a - this._rowRAt) < 1e-3)) rightRow(fit.R, (this._rowRAt = a), row);
      H.p.add(_rd.set(row[0] - shift0.x, row[1] - shift0.y, row[2] - shift0.z).applyQuaternion(H.q));
    }
    return H;
  }

  // What an arm costs that goes through his own trunk: the lower half of the upper
  // arm, the elbow and the forearm behind it (shoulder S, elbow E, wrist W).
  _armIn(S, E, W) {
    // (In plain numbers: it is worked out for every place an elbow is tried in.)
    const { p, q } = this.anim.mp,
      h = p[B.hips],
      n = p[B.neck],
      C = q[B.chest];
    const ux = n.x - h.x,
      uy = n.y - h.y,
      uz = n.z - h.z,
      tall = ux * ux + uy * uy + uz * uz;
    // (His flanks: the chest's own x, FLANK long.)
    const fx = FLANK * (1 - 2 * (C.y * C.y + C.z * C.z)),
      fy = FLANK * 2 * (C.x * C.y + C.w * C.z),
      fz = FLANK * 2 * (C.x * C.z - C.w * C.y);
    let c = 0;
    for (let k = -2; k < 3; k++) {
      const T = k < 0 ? S : W,
        a = k < 0 ? -0.2 * k : 0.25 * k;
      let x = E.x + (T.x - E.x) * a - h.x,
        y = E.y + (T.y - E.y) * a - h.y,
        z = E.z + (T.z - E.z) * a - h.z;
      const a1 = (x * ux + y * uy + z * uz) / tall,
        t = a1 < 0 ? 0 : a1 > 1 ? 1 : a1;
      x -= ux * t;
      y -= uy * t;
      z -= uz * t;
      const a2 = (x * fx + y * fy + z * fz) / (FLANK * FLANK),
        f = a2 < -1 ? -1 : a2 > 1 ? 1 : a2;
      x -= fx * f;
      y -= fy * f;
      z -= fz * f;
      const d = x * x + y * y + z * z;
      if (d < 0.125 * 0.125) c += ARM_IN * (0.125 - Math.sqrt(d));
    }
    return c;
  }

  // The turn of the shooting hand round the grip (roll, rad) and the swing of
  // the elbow round the shoulder-wrist line (swing, rad) at which the hand
  // lines up best with the forearm: least wrist bend, preferring small turns.
  // out: { roll, swing }.
  _bestGrip(G, H0, pole, out) {
    const mp = this.anim.mp;
    const sh = mp.p[B.upperArmR];
    const aim = this.held;
    if (!hasMoved(this._gripAt, H0, sh, pole, aim)) return out;
    const l1 = LEN.upperArm,
      l2 = LEN.forearm;
    const fore = FORE_R;
    // Where the elbow is for each swing (the wrist taken where the unturned hand puts it).
    const u = _gu.copy(H0.p).sub(sh);
    let dist = u.length();
    u.divideScalar(dist || 1);
    dist = Math.min((l1 + l2) * 0.999, Math.max(Math.abs(l1 - l2) + 0.01, dist));
    const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    // (Lying down the elbow rests on the ground: that place is the one to suit
    // the hand to, and swinging away from it costs much.)
    const prone = this.anim.info.prone;
    let P = pole;
    if (prone > 0.5) {
      const up = liftJoint(sh, H0.p, l1, l2, pole, this._elbowUp(sh, H0.p, pole), 1, _bu);
      if (up) P = _bp.copy(pole).applyAxisAngle(_bu, up);
    }
    // (With a tube on his shoulder it goes out and a little above it: any lower
    // and the wrist is bent double.)
    const tube = this.info.kind === 'launcher' ? Math.max(aim, clamp(this.info.far || 0, 0, 1)) : 0;
    const stiff = lerp(0.35, 3, prone * (1 - tube) * smooth(0.34, 0.28, H0.p.y - this.anim.lieAt(H0.p.x, H0.p.z))); // (a tube on the shoulder is too high for that)
    const perp0 = _gp.copy(P).addScaledVector(u, -u.dot(P)).normalize(),
      perp1 = _gq.crossVectors(u, perp0),
      mid = _gm.copy(sh).addScaledVector(u, along);
    const H = this._rollH || (this._rollH = new Xf());
    // (An elbow held up costs: at rest it hangs well below the shoulder;
    // aiming, it comes up to about the shoulder's height, no higher.)
    const top = sh.y - lerp(0.24, 0.055, aim) + tube * lerp(0.26, 0.125, aim);
    // Turns round r0 and swings round s0, n steps of dr and ds either way: each
    // turn of the hand and each place of the elbow worked out once, then every
    // pair of them compared.
    let br = 0,
      bs = 0,
      bc = Infinity;
    // (Both hands round a pistol's grip: the left one is fitted round the firing
    // hand as it lies unturned, so it stays so.)
    const [lo, hi] = this.info.kind === 'pistol' && this.info.fit?.V ? STILL : this.info.fit ? this.info.fit.turn : TURN;
    // (And the butt behind the grip lies beside his forearm, not in it: the line
    // of the stock from a hand's breadth behind the grip, and the room it wants.)
    const an = this.info.anchors,
      stock = this.info.shouldered;
    const a0 = _sa,
      a1 = _sb;
    if (stock) {
      G.point(_sa.copy(an.gripR).lerp(an.shoulder, 0.15), a0);
      G.point(an.shoulder, a1);
    }
    // (Further off on the move, where it swings; standing still the thumb would be drawn into the grip.)
    const beside = BESIDE + 0.02 * smooth(0.5, 2, this.anim.sm.speed);
    const search = (r0, s0, n, dr, ds) => {
      for (let i = 0; i <= 2 * n; i++) {
        const T = TRY[i];
        T.roll = clamp(r0 + (i - n) * dr, lo, hi);
        T.swing = clamp(s0 + (i - n) * ds, -1, 1);
        T.elbow.copy(mid).addScaledVector(perp0, h * Math.cos(T.swing)).addScaledVector(perp1, h * Math.sin(T.swing));
        T.cs = stiff * Math.abs(T.swing) + 6 * Math.max(0, T.elbow.y - top);
        T.in = aim < 1 && !this.far ? -1 : 0; // (his own trunk: worked out only for a place that is still in the running)
        T.cr = 0.1 * Math.abs(T.roll);
        if (i && T.roll === TRY[i - 1].roll) continue; // (as far as it turns: tried already)
        H.p.copy(H0.p);
        H.q.copy(H0.q);
        this._rollAboutGrip(H, G, T.roll);
        T.wrist.copy(H.p);
        T.knuckles.copy(fore).applyQuaternion(H.q);
      }
      for (let i = 0; i <= 2 * n; i++) {
        const R = TRY[i],
          w = R.wrist,
          f = R.knuckles;
        if (i && R.roll === TRY[i - 1].roll) continue;
        for (let j = 0; j <= 2 * n; j++) {
          const S = TRY[j],
            e = S.elbow;
          const c0 = R.cr + S.cs + (S.in > 0 ? S.in : 0);
          if (c0 >= bc) continue;
          const x = w.x - e.x,
            y = w.y - e.y,
            z = w.z - e.z;
          const line = (x * f.x + y * f.y + z * f.z) / (Math.sqrt(x * x + y * y + z * z) || 1);
          let c = c0 + Math.acos(line < -1 ? -1 : line > 1 ? 1 : line);
          if (S.in < 0 && c < bc) c += S.in = (1 - aim) * this._armIn(sh, e, H0.p);
          if (stock && c < bc) c += 60 * Math.max(0, beside - apart(e, w, a0, a1));
          if (c < bc) {
            bc = c;
            br = R.roll;
            bs = S.swing;
          }
        }
      }
    };
    // (The hand shifts only a little round a rifle's wrist, about 30 degrees
    // either way; beyond that the fingers come off the trigger and over the top.)
    search(0, 0, 4, 0.125, 0.25);
    // A finer look round the best.
    search(br, bs, 2, 0.0625, 0.0625);
    out.roll = br;
    out.swing = bs;
    return out;
  }

  // The shooting hand on the grip as it holds it now, turned to suit the wrist:
  // where a gesture starts from and comes back to.
  _gripHand(G) {
    return this._turnGrip(handFromGun(G, this.info.qHG, this.info.tHG, this._gripXf || (this._gripXf = new Xf())), G, this.gripRoll ?? 0);
  }

  // The left hand lets go of the gun and that arm swings (w: how far it is there).
  _freeLeft(pose, w) {
    const keep = this._keepL || (this._keepL = ARM_L.map(() => new THREE.Quaternion()));
    ARM_L.forEach((b, i) => keep[i].copy(pose.q[b]));
    this._swingArm(pose, -1);
    // (The two may be half a turn apart, and the short way from one to the other
    // is then the other way round all at once: it goes over from where it was.)
    const F = this.freeing,
      on = F.n === this.frame - 1 && w < 1,
      once = F.n !== this.frame;
    F.n = this.frame;
    ARM_L.forEach((b, i) => {
      const q = pose.q[b],
        J = F.joints[i];
      const way = q.dot(keep[i]) < 0;
      q.slerp(keep[i], 1 - w);
      if (!once) return;
      if (!on) J.left = 0;
      else if (way !== J.way) {
        J.off.copy(q).invert().multiply(J.was);
        J.left = 1;
      }
      J.way = way;
      if (J.left > 0) {
        J.left = Math.max(0, J.left - this.dt / 0.3);
        q.multiply(_q2.identity().slerp(J.off, smooth(0, 1, J.left)));
      }
      J.was.copy(q);
    });
    this.anim.mp.fk(pose, B.shoulderL, B.handL);
  }

  _solveArm(pose, side, target, pole) {
    const mp = this.anim.mp;
    const ua = side > 0 ? B.upperArmR : B.upperArmL;
    // An elbow rests on the ground, not in it: it swings out from the body
    // round the line from shoulder to hand until it is clear. Down there the
    // hand works close under the shoulder, where a small move of it would flick
    // the elbow right over, so it goes round to its new place at an arm's pace.
    const S = mp.p[ua];
    const p = (this._ep || (this._ep = new THREE.Vector3())).copy(pole);
    const u = this._eu || (this._eu = new THREE.Vector3());
    const E = this.elbowTurn[handOf(side)];
    const high = S.y > 0.8 || this.riding; // (on a machine there is no ground under his elbows)
    const eased = !high && E.dt > 0 && E.was.lengthSq() > 0.5;
    const least = high ? 0 : this._elbowUp(S, target.p, eased ? E.was : _ep2.copy(p).normalize());
    const turn = high ? 0 : liftJoint(S, target.p, LEN.upperArm, LEN.forearm, p, least, side, u, eased ? E.was : null);
    u.copy(target.p).sub(S).normalize();
    if (Math.abs(turn) > 1e-3) p.applyAxisAngle(u, turn);
    p.addScaledVector(u, -p.dot(u));
    if (p.lengthSq() < 1e-8) p.copy(pole);
    p.normalize();
    if (eased) {
      const q = _ep2.copy(E.was).addScaledVector(u, -E.was.dot(u));
      if (q.lengthSq() > 1e-4) {
        q.normalize();
        const left = Math.atan2(_v3.crossVectors(q, p).dot(u), q.dot(p));
        const step = left * (1 - Math.exp(-13 * E.dt));
        p.copy(q).applyAxisAngle(u, clamp(step, -11 * E.dt, 11 * E.dt));
        // (On its way there it stays out of the ground too.)
        const up = liftJoint(S, target.p, LEN.upperArm, LEN.forearm, p, least - 0.01, side, u, q);
        if (up) p.applyAxisAngle(u, clamp(up, -25 * E.dt, 25 * E.dt));
      }
    }
    E.now.copy(p);
    solveTwoBone(pose, mp, ua, ua + 1, target.p, p);
    setModelRotation(pose, mp, ua + 2, target.q);
    mp.fk(pose, ua, ua + 2);
  }

  // A hand turned far round is not all turned at the wrist: the forearm rolls
  // with it, as one bone lays itself over the other. Neither the hand nor the
  // elbow moves for it.
  _shareTwist(pose) {
    const mp = this.anim.mp;
    for (let i = 0; i < 2; i++) {
      const f = i ? B.forearmR : B.forearmL,
        a = i ? FORE_R : FORE_L,
        T = this.twisted[i];
      const h = pose.q[f + 1];
      let t = 2 * Math.atan2(h.x * a.x + h.y * a.y + h.z * a.z, h.w);
      t -= TAU * Math.round(t / TAU);
      // (Half way round it could be either way: it stays the way it was.)
      if (T.n === this.frame - 1) {
        if (t - T.t > Math.PI) t -= TAU;
        else if (T.t - t > Math.PI) t += TAU;
        if (t > 3.9) t -= TAU;
        else if (t < -3.9) t += TAU;
      }
      T.n = this.frame;
      T.t = t;
      const over = Math.abs(t) - TWIST_WRIST;
      if (over <= 0) continue;
      _bt.setFromAxisAngle(a, Math.sign(t) * TWIST_SHARE * over);
      pose.q[f].multiply(_bt);
      mp.q[f].multiply(_bt);
      h.premultiply(_bt.conjugate());
    }
  }

  newXf() {
    return new Xf();
  }
  // The arm that loads the gun or works its bolt. Where the hand has nothing to
  // line up with it is in line with the forearm (its palm stays where it is to be).
  _workArm(pose, side, L, t, pole, took = 1) {
    const W = loadHand(this, L, t, this.G, this._work);
    // (Lying down that elbow is out to the side, off the ground if need be.)
    const prone = this.anim.info.prone * (1 - W.near);
    if (prone > 0) pole.lerp(_ep2.copy(LOAD_POLE).setX(side * LOAD_POLE.x).applyAxisAngle(AY, this.chestYaw()), prone);
    // (Near its grip the elbow is out to where it is when that hand holds the gun.)
    if (side > 0 && this.gripSwing && W.near > 0) pole.applyAxisAngle(_ra.copy(W.p).sub(this.anim.mp.p[B.upperArmR]).normalize(), this.gripSwing * W.near);
    if (took < 1) {
      W.lerp(this._gripHand(this.G), 1 - took);
      W.palm.copy(gripCenter(side, 0.015, _v)).applyQuaternion(W.q).add(W.p);
    }
    this._gestureArm(pose, side, W, W.palm, pole, W.fix);
  }

  // An arm with a hand that is free of the gun: the palm where H has it, but not
  // in his body nor so near the shoulder that the arm folds up; the hand as H
  // turns it as far as his wrist goes, or (fix under 1) more in line with the
  // forearm; the elbow outside his trunk.
  _gestureArm(pose, side, H, palm, pole, fix = 1) {
    const mp = this.anim.mp,
      T = this._workT || (this._workT = new Xf()),
      f = side > 0 ? B.forearmR : B.forearmL,
      S = mp.p[f - 1],
      at = this._palmAt || (this._palmAt = new THREE.Vector3());
    const grip = gripCenter(side, 0.015, _gc);
    if (palm) at.copy(palm);
    else at.copy(grip).applyQuaternion(H.q).add(H.p);
    T.q.copy(H.q);
    T.p.copy(H.p);
    const want = (this._palmWant || (this._palmWant = new THREE.Vector3())).copy(at);
    for (let i = 0; i < 2; i++) {
      this._offBody(T.p, at, 0.045);
      const near = _ep2.copy(at).sub(S),
        d = near.length();
      if (d < NEAREST) at.addScaledVector(near, NEAREST / d - 1);
      T.p.copy(grip).applyQuaternion(T.q).negate().add(at);
    }
    // (Pushed out on the other side of his knee all at once, as he gets down
    // with that hand at work, it goes there at an arm's pace.)
    const O = this.palmOff[handOf(side)];
    const push = _ep2.copy(at).sub(want);
    // (Nor all at once as that hand leaves the gun.)
    if (O.n !== this.frame - 1) O.p.set(0, 0, 0), (O.v = 0);
    {
      const far = push.distanceTo(O.p),
        most = Math.min(PUSH_PACE, O.v + PUSH_GAIN * this.dt) * this.dt;
      if (far > most) {
        push.sub(O.p).multiplyScalar(most / far).add(O.p);
        at.copy(want).add(push);
        T.p.copy(grip).applyQuaternion(T.q).negate().add(at);
        O.v = this.dt > 0 ? most / this.dt : 0;
      } else O.v = this.dt > 0 ? far / this.dt : 0;
    }
    O.n = this.frame;
    O.p.copy(push);
    // (Back at the gun after a throw or a reload it ends exactly on it, however near his body that is.)
    if (this.homing > 0) {
      at.lerp(want, this.homing);
      T.p.copy(grip).applyQuaternion(T.q).negate().add(at);
    }
    const out = this._elbowOut(side, T.p, pole);
    this._solveArm(pose, side, T, out);
    // (Nor does a hand turn over in one frame: from how it was last time.)
    const was = this.handAt[handOf(side)],
      most = HAND_PACE * this.dt;
    const go = was.n === this.frame - 1,
      h = handOf(side);
    was.n = this.frame;
    // (Kept a little bent while the hand is turned to suit the wrist, or is on its way.)
    const easy = fix > 0.999 && bendOf(mp.q[f], H.q, side) <= WRIST_MOST;
    this.short[h] = !go ? (easy ? 0 : 0.027) : easy ? Math.max(0, this.short[h] - LET_OUT * this.dt) : Math.min(0.027, this.short[h] + LET_OUT * this.dt);
    for (let i = 0; i < 3; i++) {
      T.q.copy(mp.q[f]).slerp(H.q, fix);
      // (Bent no further than a wrist goes.)
      const a = T.q.angleTo(mp.q[f]);
      const bend = bendOf(mp.q[f], T.q, side);
      if (bend > WRIST_MOST) T.q.slerp(mp.q[f], Math.min(1, (bend - WRIST_MOST) / a + 0.02));
      const far = go ? was.q.angleTo(T.q) : 0;
      if (far > most) T.q.slerp(was.q, 1 - most / far);
      else if (bend <= WRIST_MOST && fix > 0.999 && !(this.short[h] > 0 && T.p.distanceTo(S) > FARTHEST)) break;
      T.p.copy(grip).applyQuaternion(T.q).negate().add(at);
      // (Further off than he can reach, the arm stays a little bent: out quite
      // straight, its elbow flicked to and fro with every small turn of the hand.)
      const r = T.p.distanceTo(S);
      // (At the gun again it is where that hand holds it; and it is let out to
      // its full length over a moment, not in one frame.)
      const longest = FARTHEST + Math.max(0.03 * this.homing, 0.027 - this.short[h]);
      if (r > longest) T.p.sub(S).multiplyScalar(longest / r).add(S);
      this._solveArm(pose, side, T, out);
    }
    // (Lying down with a Panzerschreck nor bent too far, whatever pace that takes.)
    if (this.info?.far && this.anim.info.prone > 0.5) {
      this._wristIn(pose, side);
      T.q.copy(mp.q[f + 1]);
    }
    was.q.copy(T.q);
  }
  // The arm to a hand on a gun (H). A hand that would be bent further than a wrist goes turns on it,
  // about its palm, as far as it must; the gun stays as it is.
  _easeWrist(pose, side, H, pole) {
    if (this.far) return this._solveArm(pose, side, H, pole); // (too far off to see a wrist)
    const mp = this.anim.mp,
      f = side > 0 ? B.forearmR : B.forearmL;
    // (Aiming, or with a Panzerschreck on his shoulder, the shooting hand stays as
    // it is fitted, that finger on the trigger.)
    const aim = side > 0 ? Math.max(this.held, clamp(this.info.far || 0, 0, 1)) : 0;
    const e = this.easeK[handOf(side)];
    const kept = e.n === this.frame - 1 || e.n < 0;
    if (!kept) e.q.identity();
    const turned = kept && e.n >= 0 && aim < 0.001 && e.q.w < 0.99999;
    if (!turned) {
      this._solveArm(pose, side, H, pole);
      if ((aim > 0.999 || !(bendOf(mp.q[f], H.q, side) > WRIST_MOST)) && e.q.w > 0.99999) {
        e.n = this.frame;
        return;
      }
    }
    const grip = gripCenter(side, 0.015, _gc),
      at = (this._easeAt || (this._easeAt = new THREE.Vector3())).copy(grip).applyQuaternion(H.q).add(H.p),
      from = (this._easeFrom || (this._easeFrom = new THREE.Quaternion())).copy(H.q);
    // (Turned last frame already: from there it goes a little on or back, so
    // that the arm is solved once and now and then twice, not four times.)
    if (turned) {
      H.q.multiply(e.q);
      H.p.copy(grip).applyQuaternion(H.q).negate().add(at);
      this._solveArm(pose, side, H, pole);
      e.n = this.frame;
      const more = bendOf(mp.q[f], H.q, side) - WRIST_MOST;
      if (Math.abs(more) < 0.03) return;
      const to = more > 0 ? mp.q[f] : from;
      const a = H.q.angleTo(to);
      H.q.slerp(to, Math.min(1, Math.min(Math.abs(more), EASE_PACE * this.dt) / (a || 1)));
      e.q.copy(from).invert().multiply(H.q);
      H.p.copy(grip).applyQuaternion(H.q).negate().add(at);
      this._solveArm(pose, side, H, pole);
      return;
    }
    for (let i = 0; i < 3; i++) {
      const bend = bendOf(mp.q[f], H.q, side);
      if (bend <= WRIST_MOST) break;
      H.q.slerp(mp.q[f], Math.min(1, (bend - WRIST_MOST) / H.q.angleTo(mp.q[f]) + 0.01));
      H.p.copy(grip).applyQuaternion(H.q).negate().add(at);
      this._solveArm(pose, side, H, pole);
    }
    // (The turn made goes from what it was last frame to this at a hand's pace:
    // near his shoulder there are two ways to spare a wrist, and it would jump
    // from one to the other.)
    const turn = _q.copy(from).invert().multiply(H.q);
    if (aim > 0) turn.slerp(_q2.identity(), aim);
    if (e.n < 0) e.q.copy(turn);
    else {
      const a = e.q.angleTo(turn),
        most = EASE_PACE * this.dt;
      if (a > most) turn.copy(e.q.slerp(turn, most / a));
      else e.q.copy(turn);
      if (a > most || aim > 0) {
        H.q.copy(from).multiply(e.q);
        H.p.copy(grip).applyQuaternion(H.q).negate().add(at);
        this._solveArm(pose, side, H, pole);
      }
    }
    e.n = this.frame;
  }

  // A hand bent further than a wrist goes comes back to where it does.
  _wristIn(pose, side) {
    const mp = this.anim.mp,
      h = side > 0 ? B.handR : B.handL;
    const bend = bendOf(mp.q[h - 1], mp.q[h], side);
    if (bend <= WRIST_MOST) return;
    _q.copy(mp.q[h]).slerp(mp.q[h - 1], Math.min(1, (bend - WRIST_MOST) / mp.q[h].angleTo(mp.q[h - 1]) + 0.02));
    setModelRotation(pose, mp, h, _q);
    mp.fk(pose, h, h);
  }
  // A hand (its wrist and its palm, r thick) moved off his trunk, head and legs.
  _offBody(wrist, palm, r) {
    const { p, q } = this.anim.mp;
    const side = _sb.set(FLANK, 0, 0).applyQuaternion(q[B.chest]);
    for (let i = 0; i < BODY.length; i++) {
      const [ba, bb, thick] = BODY[i];
      const a = p[ba],
        ab = _ra.copy(p[bb]).sub(a),
        l = ab.lengthSq() || 1;
      for (const x of [palm, wrist]) {
        const d = _rd.copy(x).sub(a);
        d.addScaledVector(ab, -clamp(d.dot(ab) / l, 0, 1));
        if (i === 0) d.addScaledVector(side, -clamp(d.dot(side) / (FLANK * FLANK), -1, 1));
        const far = d.length(),
          most = thick + r;
        if (far >= most || far < 1e-5) continue;
        d.multiplyScalar(most / far - 1);
        palm.add(d);
        wrist.add(d);
      }
    }
  }
  // Which way the elbow is to point so that it is not in his trunk: as pole has
  // it, or swung out from there (away from him) by as much as it takes.
  _elbowOut(side, hand, pole) {
    const { p, q } = this.anim.mp,
      S = p[side > 0 ? B.upperArmR : B.upperArmL];
    const u = _ra.copy(hand).sub(S);
    let d = u.length();
    if (d < 1e-4) return pole;
    u.divideScalar(d);
    const l1 = LEN.upperArm,
      l2 = LEN.forearm;
    d = clamp(d, Math.abs(l1 - l2) + 0.01, l1 + l2 - 1e-4);
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d),
      h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const n = _rd.copy(pole).addScaledVector(u, -pole.dot(u));
    if (n.lengthSq() < 1e-8) return pole;
    n.normalize();
    const flank = _sb.set(FLANK, 0, 0).applyQuaternion(q[B.chest]);
    const a = p[B.hips],
      ab = _rf.copy(p[B.neck]).sub(a),
      l = ab.lengthSq() || 1;
    const way = _rh.crossVectors(u, n).dot(flank) * side > 0 ? 1 : -1;
    const free = (turn) => {
      const e = _v3.copy(n).applyAxisAngle(u, turn);
      let least = 9;
      // (The elbow, and the forearm a third of the way on.)
      for (const k of [0, 0.35]) {
        const x = _gq.copy(S).addScaledVector(u, along + (d - along) * k).addScaledVector(e, h * (1 - k)).sub(a);
        x.addScaledVector(ab, -clamp(x.dot(ab) / l, 0, 1));
        x.addScaledVector(flank, -clamp(x.dot(flank) / (FLANK * FLANK), -1, 1));
        least = Math.min(least, x.length() - 0.143 - 0.045);
      }
      return least;
    };
    let was = free(0);
    if (was >= 0) return pole;
    const out = this._poleOut || (this._poleOut = new THREE.Vector3());
    let turn = 0;
    for (let i = 1; i <= 10; i++) {
      const now = free(way * i * 0.16);
      if (now >= 0) {
        turn = way * 0.16 * (i - 1 + was / (was - now));
        break;
      }
      if (now < was - 0.002) break;
      turn = way * i * 0.16;
      was = now;
    }
    return out.copy(n).applyAxisAngle(u, turn);
  }

  // The left arm with nothing in it: swinging, or up as a guard (out: _guardArm).
  _idleLeft(pose, out) {
    const { sm, g, info } = this.anim;
    this._swingArm(pose, -1);
    const w = (sm.fight || 0) * (1 - (g ? g.run : 0)) * (1 - info.prone);
    if (this.info.kind === 'melee' && w > 0.01) this._guardArm(pose, w, out);
  }

  // Close combat: the free arm bent up in front of him to ward off a blow; it
  // comes back to his side as he strikes (out: how far he is into the blow).
  _guardArm(pose, w, out) {
    const keep = this._keepL || (this._keepL = ARM_L.map(() => new THREE.Quaternion()));
    ARM_L.forEach((b, i) => keep[i].copy(pose.q[b]));
    const o = clamp(out, 0, 1),
      L = this.handLwork || (this.handLwork = new Xf());
    this._place(-1, lerp(-0.13, -0.27, o), lerp(0.02, -0.1, o), lerp(-0.36, -0.12, o), _rc.set(0.3, 0.8, -0.55), _rf.set(0.8, -0.1, -0.45), L);
    this._solveArm(pose, -1, L, _v.set(-0.7, -0.75, 0.2).applyQuaternion(this._workFrame().q));
    ARM_L.forEach((b, i) => pose.q[b].slerp(keep[i], 1 - w));
    this.anim.mp.fk(pose, B.shoulderL, B.handR);
  }

  // Free arm swinging with the gait (no weapon / free hand).
  // (k: how much of the swing, less with a rifle in the hand.)
  // An elbow swings round the line from shoulder to hand no faster than an arm
  // does, and gathers that speed: where the hand passes close by the shoulder,
  // or the best place for the elbow changes over, it flicked across in one frame.
  // (pace: how many times that.)
  _elbowPace(pose, h, pace) {
    const E = this.elbowAt[h],
      mp = this.anim.mp,
      ua = h ? B.upperArmR : B.upperArmL;
    const S = mp.p[ua];
    const u = _ra.copy(mp.p[ua + 2]).sub(S).normalize();
    const e = _rd.copy(mp.p[ua + 1]).sub(S);
    e.addScaledVector(u, -e.dot(u));
    const far = e.length();
    if (far < 0.02) return; // (the arm out straight)
    e.divideScalar(far);
    const was = _re.copy(E.to).addScaledVector(u, -E.to.dot(u));
    if (E.on && this.dt > 0 && was.lengthSq() > 0.05) {
      was.normalize();
      const turn = Math.atan2(_v3.crossVectors(was, e).dot(u), was.dot(e));
      const most = Math.min(ELBOW_PACE, E.rate + ELBOW_GAIN * this.dt) * this.dt * pace;
      if (Math.abs(turn) > most) {
        const back = Math.sign(turn) * most - turn;
        const hand = this._paceQ.copy(mp.q[ua + 2]);
        setModelRotation(pose, mp, ua, _q.setFromAxisAngle(u, back).multiply(mp.q[ua]));
        mp.fk(pose, ua, ua + 2);
        setModelRotation(pose, mp, ua + 2, hand);
        mp.fk(pose, ua + 2, ua + 2);
        e.applyAxisAngle(u, back);
        E.rate = most / this.dt / pace;
      } else E.rate = Math.max(Math.abs(turn) / this.dt / pace, ELBOW_PACE / 4);
    }
    E.to.copy(e);
    E.on = true;
  }
  _swingArm(pose, side, k = 1) {
    const anim = this.anim,
      sm = anim.sm,
      g = anim.g || { run: 0, sprint: 0 };
    const prone = anim.info.prone;
    const walk = smooth(0.1, 1.2, sm.speed) * sm.moving;
    const amp = k * (0.22 * walk + 0.4 * g.run + 0.25 * g.sprint);
    const ph = anim.phase * TAU;
    const sw = side < 0 ? -Math.cos(ph) : Math.cos(ph);
    const ua = side > 0 ? B.upperArmR : B.upperArmL;
    // Hanging easy: the arm close by the side (it was held 10 degrees out,
    // like a shop dummy's), the elbow a little bent, the forearm turned in so
    // the back of the hand leads and the palm faces the thigh, the hand in
    // line with it. The right arm a touch more bent than the left: nobody
    // stands quite evenly. Running, the arms come out from the body again.
    const out = 0.015 + 0.07 * g.run + 0.05 * g.sprint + (k < 1 ? 0.08 : 0); // (further with a rifle in that hand)
    pose.q[ua].setFromAxisAngle(AX, 0.05 + amp * sw).multiply(qAxis(_q, AZ, side * out));
    pose.q[ua + 1].setFromAxisAngle(AX, 0.24 + (side > 0 ? 0.05 : 0) + 0.3 * walk + (k < 1 ? 0.05 : 1.1) * g.run + (k < 1 ? 0 : 0.3) * g.sprint + Math.max(0, sw) * 0.3 * walk).multiply(qAxis(_q, AY, side * 0.32));
    pose.q[ua + 2].setFromAxisAngle(AX, 0.06).multiply(qAxis(_q, AZ, side * -0.06));
    if (prone > 0.01) {
      // Hands on the ground in front.
      anim.mp.fk(pose, ua, ua + 2);
      const t = this.tmp,
        cy = this.chestYaw();
      // (The forearm flat ahead of him, the palm on the ground.)
      _rc.set(side * -0.35, 0, -1).normalize();
      quatFromAxes(_rd.set(0, side, 0), _ra.copy(_rc).negate(), _rh.crossVectors(_rd, _ra), t.q);
      t.q.premultiply(qAxis(_q, AY, cy));
      t.p.set(side * 0.16, 0.045, -0.62).applyAxisAngle(AY, cy);
      if (anim.slope.on) {
        t.q.premultiply(anim.slope.q);
        t.p.applyQuaternion(anim.slope.q).y += anim.slope.h;
      }
      const q0 = pose.q[ua].clone(),
        q1 = pose.q[ua + 1].clone();
      _v2.set(side * 0.8, -1, 0.1).applyAxisAngle(AY, cy);
      const h = handOf(side),
        E = this.elbowTurn[h];
      this.elbowTurn[h] = this.swingTurn[h];
      this._solveArm(pose, side, t, _v2);
      this.elbowTurn[h] = E;
      pose.q[ua].slerp(q0, 1 - prone);
      pose.q[ua + 1].slerp(q1, 1 - prone);
    }
    anim.mp.fk(pose, ua, ua + 2);
  }

  update(dt, s, pose) {
    const anim = this.anim,
      mp = anim.mp;
    const info = this.info;
    this.fell = false;
    this.weld = 0;
    this.frame++;
    this.released = false;
    this.dt = Math.min(Math.max(dt, 0), 0.1);
    for (const E of this.elbowTurn) {
      E.was.copy(E.now);
      E.dt = this.dt;
    }
    for (const E of this.swingTurn) {
      E.was.copy(E.now);
      E.now.set(0, 0, 0);
      E.dt = this.dt;
    }
    anim.fighting = info?.kind === 'melee';
    if (s.ride && (s.ride.handL || s.ride.handR)) {
      this._ride(dt, s, pose, s.ride);
      return;
    }
    if (!info) {
      this.cupped = false;
      this.gunVisible = false;
      this.holderOut = 'none';
      anim.bladeAngle = 0;
      anim.lieTurn = 0;
      // Relaxed hands, a fist for a throw, half open when working.
      const a = s.action;
      const tt = clamp(s.actionT || 0, 0, 1);
      if (a === 'throw') {
        this.grip(1, tt < 0.5 ? 0.85 : 0.2, tt < 0.5 ? 0.8 : 0.15, tt < 0.5 ? 0.8 : 0.2);
        this.grip(-1, 0.15, 0.05, 0.2);
      } else if (a === 'bandage' || a === 'use') {
        this.steering = a === 'use' && anim.info.seated > 0.5;
        this._workGrip(a);
      } else {
        this.grip(1, 0.38, 0.3, 0.25);
        this.grip(-1, 0.38, 0.3, 0.25);
      }
      if (!this._freeHands(pose, s.action, tt)) {
        this._clavicles(pose, null, null);
        this._swingArm(pose, 1);
        this._swingArm(pose, -1);
      }
      this.applyFingers(pose, dt);
      return;
    }
    this.gunVisible = true;
    this.steering = false;
    const now = this._slinging(s, dt);
    const act = now.act;
    const t = now.t;
    // (Broken off half way, or come into half way, an action does not begin or end in one frame.)
    if (act !== this.was) {
      if ((this.was && this.wasT < 0.985) || (act && t > 0.1)) this._swapStart(this.holderOut);
      this.was = act;
    }
    this.wasT = t;
    // The body turns for a throw or a blow before the hands are placed.
    if (act === 'throw' || act === 'melee') this._twist(pose, s, t);
    this._carryState(dt, s);
    // (Settled in a seat of a car the seat has his arms and his gun: carSeats.js.)
    const sat = !act && anim.sit?.k === 1 && !anim.sit.busy && anim.info.seated >= 1 && this.holderOut === 'seat' && this.swap <= 0;
    this.satFor = sat ? this.satFor + dt : 0;
    if (this.satFor > 0.7) return this.applyFingers(pose, dt); // (as they were, on the gun on his lap)
    const G = this._gunPose(s, this.Gt);
    const wall = this.room || this.atWall; // (there is one near him, or was a moment ago)
    if (wall && act !== 'reload' && act !== 'bolt') this._offWall(G, act);
    // (How far his arms aim: not with the gun raised at a wall.)
    this.held = anim.sm.aim * (this.atWall?.tilt > 0 && ARM[info.kind] ? 1 - smooth(0.05, 0.7, this.atWall.tilt) : 1);
    let holder = 'right';
    // (How near a hand at work is to the gun it leaves or comes back to: there it is on it, however near his body.)
    this.homing = act === 'throw' ? smooth(0.86, 1, t) : act === 'reload' ? Math.max(smooth(0.88, 1, t), 1 - smooth(0, 0.08, t)) : 0;
    let handRT = null,
      handLT = null; // overrides (Xf) for the free hand
    let wR = 0,
      wL = 0;
    const an = info.anchors;
    const poleR = this.poleR || (this.poleR = new THREE.Vector3()),
      poleL = this.poleL || (this.poleL = new THREE.Vector3());
    this._poles(this.held, poleR, poleL);
    const restR = (this._restR || (this._restR = new THREE.Vector3())).copy(poleR),
      restL = (this._restL || (this._restL = new THREE.Vector3())).copy(poleL);
    this.gunVisible = true;

    if (this.drawing && !(act === 'reload' && t >= 0.5)) this.drawing = false;
    let work = null; // (loading it or working its bolt: soldierReload.js)
    if ((act === 'reload' || act === 'bolt') && (work = act === 'bolt' ? boltOf(info) : loadOf(info))) {
      const e = env(t, 0.12, 0.86);
      const R = this.tmp3 || (this.tmp3 = new Xf());
      if (work.hold) {
        loadHold(this, work, R);
        // (Under a pan the gun comes up as his left hand goes back to it, or that forearm would go through the pan.)
        const T = work.then;
        if (T && T.hold !== work.hold && t > T.from - 0.13) R.lerp(loadHold(this, T, this._thenHold || (this._thenHold = new Xf())), smooth(T.from - 0.13, T.from - 0.03, t));
        G.lerp(R, e);
        // (A spent Panzerfaust goes round the front of him.)
        if (work.hold === 'spent') {
          const F = this._workFrame();
          G.p.add(_v.set(0, 0.1, -0.1).applyQuaternion(F.q).multiplyScalar(4 * e * (1 - e) * (1 - anim.info.prone)));
        }
        // (At an arm's pace: a launcher going past his head was put on the other side of it all at once.)
        if (e > 0 && !anim.info.seated) this._keepOff(G, e);
      } else {
        // (Working the bolt the rifle stays up, tipped a little toward that hand.)
        R.copy(G);
        R.q.multiply(qAxis(_q, AX, -0.05)).multiply(qAxis(_q, AZ, 0.12));
        R.p.y -= 0.02;
        G.lerp(R, e);
      }
      if (wall) this._offWall(G, act);
      // (The magazine in, the other hand draws the bolt.)
      const D = work.then;
      if (D) {
        if (t >= D.from) {
          work = D;
          // (From where the other hand had it, over a moment.)
          const C = mp.q[B.chest],
            K = this._handOver || (this._handOver = new Xf());
          if (!this.drawing) {
            K.p.copy(this.G.p).sub(mp.p[B.chest]).applyQuaternion(_q.copy(C).invert());
            K.q.copy(_q).multiply(this.G.q);
          }
          this.drawing = true;
          const w = 1 - smooth(D.from, D.from + 0.06, t);
          if (w > 0) {
            R.q.copy(C).multiply(K.q);
            R.p.copy(K.p).applyQuaternion(C).add(mp.p[B.chest]);
            G.lerp(R, w);
          }
          this.homing = Math.max(smooth(0.92, 0.985, t), 1 - smooth(D.from, D.from + 0.04, t));
        } else this.homing = Math.max(smooth(D.from - 0.12, D.from, t), this.homing);
      }
      if (work.keep < 0 && t > 0.02 && t < 0.98 && this.took > 0) holder = 'left';
      if (work.path) {
        const W = loadHand(this, work, t, G, this._work || (this._work = Object.assign(new Xf(), { palm: new THREE.Vector3(), fix: 1, near: 1, grip: null })));
        if (work.keep < 0) (handRT = holder === 'left' ? W : null), (wR = (1 - W.near) * this.took);
        else (handLT = W), (wL = 1 - W.near);
      } else {
        const gone = work.gone.find((g) => g[0] === 'gun');
        this.gunVisible = !(t > gone[1] && t < gone[2]);
      }
    } else if (act === 'throw') {
      const grenadeInHand = info.kind === 'grenade';
      handRT = this._throwHand(1, t, THROW_R, this.handR, poleR);
      wR = smooth(0, 0.14, t) * (1 - smooth(0.74, 1, t));
      this.released = t >= 0.5;
      if (grenadeInHand) {
        holder = 'right';
        this.gunVisible = t < 0.5;
        // Grenade follows the hand.
        G.copy(gunFromHand(handFromGun(G, info.qHG, info.tHG, new Xf()).lerp(handRT, wR), info.qHG, info.tHG, new Xf()));
        handRT = null;
        wR = 0;
        // The left arm lets go, reaches out at the target and comes in again.
        handLT = this._throwHand(-1, t, THROW_L, this.handLwork || (this.handLwork = new Xf()), poleL);
        wL = smooth(0.02, 0.2, t) * (1 - smooth(0.78, 1, t));
        // (Lying down it goes out ahead of him first, not across under his chest.)
        if (anim.info.prone > 0) {
          const F = this._workFrame();
          handLT.p.add(_v.set(0, 0, -1.2 * (1 - wL) * anim.info.prone).applyQuaternion(F.q));
        }
      } else {
        holder = t < 0.97 && info.qLG && this.took > 0 ? 'left' : 'right';
        const R = this.tmp3 || (this.tmp3 = new Xf());
        // The rifle in the left hand at its balance, muzzle ahead and up: held
        // out as he draws back, drawn in to his side as he throws.
        const back = smooth(0.38, 0.6, t),
          H = THROW_HOLD,
          lie = anim.info.prone,
          long = info.far * (1 - lie); // (a Panzerschreck, from his shoulder over his head and held more level)
        const h = (k) => lerp(lerp(H[0][k], H[1][k], back), H[2][k], lie);
        const F = this._workFrame();
        R.q.setFromAxisAngle(AY, lerp(anim.sm.yaw, this.chestYaw(), lie) + h('turn') - 0.3 * long * back).multiply(qAxis(_q, AX, h('rise') - (0.6 - 0.2 * back) * long));
        const at = _v.set(h('x'), h('y'), h('z')).applyQuaternion(F.q).add(F.p);
        R.placeAnchor(info.qLG ? an.gripL : an.gripR, at);
        poleL.set(-0.8, -0.6, 0.35).applyQuaternion(F.q);
        const e = smooth(0, OUT, t) * (1 - smooth(BACK, 1, t)) * (info.qLG ? smooth(0, 1, this.took) : 1);
        const W = THROW_WAY,
          tail = clamp(info.tail - 0.5, -0.4, 0.6),
          mid = 4 * e * (1 - e);
        const w = (k) => mid * lerp(lerp(W[0][k], W[1][k], back) + tail * W[2][k], W[3][k], lie);
        G.lerp(R, e);
        // (Round the front of him on its way there and back.)
        const c = this._throwAt || (this._throwAt = new THREE.Vector3());
        G.point(info.qLG ? an.gripL : an.gripR, c);
        G.q.premultiply(_q.setFromAxisAngle(AY, w('turn'))).multiply(qAxis(_q, AX, w('rise')));
        G.placeAnchor(info.qLG ? an.gripL : an.gripR, c.add(_v.set(w('x') - 0.15 * long * mid, w('y') + 0.5 * long * mid, w('z')).applyQuaternion(F.q)));
        this._keepOff(G, e, t < 0.02);
        this._offGround(G, G.point(info.qLG ? an.gripL : an.gripR, _gp));
        const gripH = this._gripHand(G);
        if (info.qLG) wR *= smooth(0, 1, this.took);
        const far = 4 * wR * (1 - wR);
        handRT = gripH.lerp(handRT, wR);
        // (That hand too goes back to it round the front of him.)
        if (t > 0.6) handRT.p.add(_v.set(0, 0, -0.12).applyQuaternion(F.q).multiplyScalar(far * (1 - lie)));
        if (!info.qLG) {
          // A knife or a spade: the left hand takes it by the handle, as the
          // right one had it, just below that hand, and gives it back.
          handLT = this.handLwork || (this.handLwork = new Xf());
          _q.set(info.qHG.x, -info.qHG.y, -info.qHG.z, info.qHG.w);
          _v.set(-info.tHG.x, info.tHG.y, info.tHG.z);
          handFromGun(G, _q, _v, handLT);
          wL = smooth(0, 0.12, t) * (1 - smooth(0.88, 1, t));
        }
        holder = holder === 'left' ? 'left' : 'right-free';
      }
    } else if (act === 'bandage' || act === 'use') {
      // Sling the weapon over the back; both hands work in front. A kit or
      // tool (meta.handheld) is what they work with: it stays in the hand.
      const handheld = !!info.meta.handheld;
      const S = this._sling(this.tmp3 || (this.tmp3 = new Xf()), anim.info.seated > 0.5);
      const drive = act === 'use' && anim.info.seated > 0.5;
      const e = drive ? 1 : env(t, 0.15, 0.85);
      if (!handheld) {
        G.lerp(S, e);
        // (Begun half way through a reload, it leaves from where he had it for that.)
        if (this.swap > 0 && this.gunFrom && e < 1) {
          const C = anim.mp.q[B.chest];
          S.q.copy(C).multiply(this.gunFrom.q);
          S.p.copy(this.gunFrom.p).applyQuaternion(C).add(anim.mp.p[B.chest]);
          G.lerp(S, smooth(0, SWAP, this.swap) * (1 - e));
        }
        // (Over the shoulder on his right, not through his face.)
        const way = Math.sin(Math.PI * e);
        // (Its butt out ahead of his shoulder first, and then behind his pack, not through it,
        // before it comes to rest on it.)
        const over = 0.2 * smooth(0.5, 0.92, e) * (1 - smooth(0.92, 1, e)) * (1 - info.far);
        G.p.add(_v.set((0.3 + 0.15 * info.far) * way * (1 - anim.info.prone), 0, 0.08 * info.far * way + over * (1 - anim.info.prone) - e * (1 - smooth(0, 0.5, e)) * (1 - anim.info.prone)).applyQuaternion(anim.mp.q[B.chest]));
        // (Lying, a Panzerschreck goes round the front of him.)
        if (info.far) G.p.add(_v.set(0.3, 0.3, -0.2).applyAxisAngle(AY, this.chestYaw()).multiplyScalar(info.far * anim.info.prone * way));
if (!drive) this._keepOff(G, e * (1 - anim.info.prone * (1 - info.far)), t < 0.02);
        this._offGround(G, G.point(an.gripR, _gp));
      }
      holder = e > 0.5 && !handheld ? 'sling' : 'right';
      handRT = this.handR;
      handLT = this.handL;
      if (info.meta.kind === 'kit' && !drive) this._kitHands(t, handRT, handLT, poleR, poleL);
      else if (act === 'bandage') this._bandageHands(t, handRT, handLT, poleR, poleL);
      else if (drive) this._wheelHands(handRT, handLT, poleR, poleL);
      else this._useHands(t, handRT, handLT, poleR, poleL);
      this.steering = drive;
      wR = e;
      wL = env(t, 0.05 + 0.05 * (1 - info.far), 0.95 - 0.05 * (1 - info.far)); // (that hand lets go of it first, and takes it last)
      const gripH = this._gripHand(G);
      handRT = gripH.lerp(handRT, wR);
      if (info.qLG) handLT = this._reachGrip(G, new Xf()).lerp(handLT, wL);
      if (handheld) {
        // (Out of the turn his grip was in, or the bag jumps round when he is done.)
        const ease = Math.exp(-10 * this.dt);
        this.gripRoll = (this.gripRoll ?? 0) * ease;
        this.gripSwing = (this.gripSwing ?? 0) * ease;
        // (The bag or the tool off his body and the ground, his hand with it.)
        G.copy(gunFromHand(handRT, info.qHG, info.tHG, new Xf()));
        // (At an arm's pace: it may be pushed out on the other side all at once.)
        const off = this.kitOff || (this.kitOff = new THREE.Vector3());
        if (t < 0.02 || this.swap === SWAP) off.set(0, 0, 0);
        const at = (this._kitAt || (this._kitAt = new THREE.Vector3())).copy(G.p);
        this._clearOfBody(G);
        off.add(_gp.copy(G.p).sub(at).sub(off).multiplyScalar(1 - Math.exp(-30 * this.dt)).clampLength(0, 1.2 * this.dt));
        G.p.copy(at).add(off);
        handFromGun(G, info.qHG, info.tHG, handRT);
      }
      holder = holder === 'sling' ? 'sling' : 'right-free';
    }
    if (!work) {
      restParts(info);
      this._bolt(0, 0);
    }

    // The elbows go over to where a gesture has them as the hands do.
    if (act && act !== 'melee' && !work) {
      if (handRT && handRT !== this.handR && this.gripSwing) restR.applyAxisAngle(_ra.copy(handRT.p).sub(mp.p[B.upperArmR]).normalize(), this.gripSwing);
      const kR = act === 'throw' ? smooth(0, 0.14, t) * (1 - smooth(0.74, 1, t)) : wR;
      poleR.lerpVectors(restR, poleR, kR);
      poleL.lerpVectors(restL, poleL, act === 'throw' ? kR : wL);
    }

    // Place the hands.
    const tR = holder === 'right' || (work && work.keep > 0) ? handFromGun(G, info.qHG, info.tHG, this.handR) : handRT || handFromGun(G, info.qHG, info.tHG, this.handR);
    let tL = null;
    this.handOut = !!(work && handLT);
    if (holder === 'left') tL = this._reachGrip(G, this.handL, dt);
    else if (work && handLT) tL = handLT;
    else if (handLT && wL > 0) tL = info.qLG && act === 'throw' ? this._reachGrip(G, new Xf()).lerp(handLT, wL) : handLT;
    else if (info.qLG) tL = null; // solved after the right hand holds the gun
    this._clavicles(pose, tR.p, tL ? tL.p : info.qLG ? (this.holdTh === null ? this._reachGrip(G, this.tmp) : handFromGun(G, this.qLGcur, this.tLGcur, this.tmp)).p : null); // (where it has its hold now will do for the shoulder)
    if (holder === 'left') {
      if (this.drawing) {
        // (Only while he draws the bolt: that hand turns on it as its wrist must.)
        // (Nor does it turn onto it in one frame.)
        const was = this.handAt[handOf(-1)],
          far = was.n === this.frame - 1 ? was.q.angleTo(tL.q) : 0,
          most = HAND_PACE * this.dt;
        if (far > most) {
          const at = _gp.copy(gripCenter(-1, 0.015, _gc)).applyQuaternion(tL.q).add(tL.p);
          tL.q.slerp(was.q, 1 - most / far);
          tL.p.copy(gripCenter(-1, 0.015, _gc)).applyQuaternion(tL.q).negate().add(at);
          was.q.copy(tL.q);
          was.n = this.frame;
          this._solveArm(pose, -1, tL, poleL);
        } else this._easeWrist(pose, -1, tL, this._elbowBeside(G, tL, poleL, this.dt));
        this.G.copy(G);
      } else {
        this._solveArm(pose, -1, tL, poleL);
        // The gun follows the left hand.
        this._handXf(-1, this.tmp);
        gunFromHand(this.tmp, this.qLGcur, this.tLGcur, this.G);
      }
      if (work) this._workArm(pose, 1, work, t, poleR, smooth(0, 1, this.took));
      else this._gestureArm(pose, 1, tR, null, poleR);
    } else {
      // (Solved below, once, where the hand is turned to suit the wrist.)
      if (tR !== this.handR) this._gestureArm(pose, 1, tR, null, poleR);
      else if (!info.fit) this._solveArm(pose, 1, tR, poleR);
      // The shooting hand turns round the grip to where its wrist is least
      // bent for where the elbow is (a hand on a rifle's wrist does: fixed at
      // one turn, the wrist broke backward or sideways with the elbow out).
      let qHG = info.qHG,
        tHG = info.tHG;
      if (tR === this.handR) {
        // (And the elbow swings in or out round the shoulder-wrist line, as a
        // person's does to keep the wrist easy. Searched every fifth frame,
        // eased between.)
        if (this.gripRoll == null || (this._gripN = this._gripN + 1) % 5 === 0) this._bestGrip(G, tR, poleR, this._gripBest);
        const k = this.gripRoll == null ? 1 : Math.min(1, dt * 10);
        this.gripRoll = (this.gripRoll ?? 0) + (this._gripBest.roll - (this.gripRoll ?? 0)) * k;
        this.gripSwing = (this.gripSwing ?? 0) + (this._gripBest.swing - (this.gripSwing ?? 0)) * k;
        if (info.fit || Math.abs(this.gripRoll) > 1e-4 || Math.abs(this.gripSwing) > 1e-4) {
          this._turnGrip(tR, G, this.gripRoll);
          const sh = mp.p[B.upperArmR];
          const u = _ra.copy(tR.p).sub(sh).normalize();
          const pole = _rd.copy(poleR).applyAxisAngle(u, this.gripSwing);
          if (info.kind === 'melee') {
            this._solveArm(pose, 1, tR, pole);
            this._wristIn(pose, 1);
          } else this._easeWrist(pose, 1, tR, pole);
          // (The gun's place in the rolled hand, so it follows the hand as before.)
          qHG = this._qHG.copy(tR.q).invert().multiply(G.q);
          tHG = this._tHG.copy(G.p).sub(tR.p).applyQuaternion(_q.copy(tR.q).invert());
        }
      }
      // (The gun drawn in the hand sits by the same, turned, grip: soldierModel.)
      this.qHGcur = qHG;
      this.tHGcur = tHG;
      if (this.trail > 0 && holder === 'right') {
        // Toward the trailing arm, and the gun's place in the hand with it:
        // lying along the closed fist at its balance, the muzzle ahead.
        const w = this.trail;
        const keep = this._keepR || (this._keepR = ARM_R.map(() => new THREE.Quaternion()));
        ARM_R.forEach((b, i) => keep[i].copy(pose.q[b]));
        this._swingArm(pose, 1, 0.55);
        // (The wrist keeps the rifle near level as the arm swings.)
        const rise = Math.asin(clamp(_v.set(0, 0, -1).applyQuaternion(mp.q[B.handR]).y, -1, 1));
        pose.q[B.handR].multiply(qAxis(_q, AX, clamp((0.08 - rise) * 0.8, -0.6, 0.4)));
        ARM_R.forEach((b, i) => pose.q[b].slerp(keep[i], 1 - w));
        // (That arm a little out from his side, or the rifle runs into his leg as he swings it.)
        mp.fk(pose, B.upperArmR, B.handR);
        anim._rotateModel(pose, B.upperArmR, qAxis(_q, AZ, 0.25 * smooth(0.4, 0.8, w)), B.handR);
        const z = lerp(an.gripR.z, an.gripL.z, 0.55);
        qHG = this._qHG.copy(qHG).slerp(_q2.setFromAxisAngle(AY, -0.2).multiply(qAxis(_q, AX, 0.05)), w); // (the muzzle a little out, past his leg)
        tHG = this._tHG.copy(tHG).lerp(gripCenter(1, 0.02, _v).sub(_v2.set(0, an.gripL.y + 0.012, z)), w);
        this.qHGcur = qHG;
        this.tHGcur = tHG;
      }
      if (holder === 'right') {
        this._handXf(1, this.tmp);
        gunFromHand(this.tmp, qHG, tHG, this.G);
      } else if (info.meta.handheld && (act === 'bandage' || act === 'use')) {
        // (What he works with goes where the hand got to.)
        this._handXf(1, this.tmp);
        gunFromHand(this.tmp, info.qHG, info.tHG, this.G);
      } else this.G.copy(G);
      if (tL && work) this._workArm(pose, -1, work, t, poleL);
      else if (tL) {
        this._gestureArm(pose, -1, tL, null, poleL);
        if (!info.qLG && wL < 1) {
          // (From hanging at his side, and back there.)
          const keep = this._keepL2 || (this._keepL2 = ARM_L.map(() => new THREE.Quaternion()));
          ARM_L.forEach((b, i) => keep[i].copy(pose.q[b]));
          this._idleLeft(pose, 0);
          ARM_L.forEach((b, i) => pose.q[b].slerp(keep[i], wL));
          mp.fk(pose, B.shoulderL, B.handR);
        }
      } else if (info.qLG) {
        const H = this._reachGrip(this.G, this.handL, dt);
        const beside = this._elbowBeside(this.G, H, poleL, this.dt);
        this._easeWrist(pose, -1, H, beside);
        // (Getting up with field glasses, that hand turns on them before its wrist breaks.)
        if (info.kind === 'binoculars' && bendOf(mp.q[B.forearmL], mp.q[B.handL], -1) > WRIST_MOST) this._gestureArm(pose, -1, H, null, poleL);
      }
      else this._idleLeft(pose, act === 'melee' ? anim.act[0] / 0.2 : 0);
      if (this.letGo > 0 && holder === 'right' && !tL) this._freeLeft(pose, this.letGo);
      if (this.trail > 0 && holder === 'right' && !tL) {
        this._freeLeft(pose, smooth(0, 0.5, this.trail));
      }
      if (work && !work.path) this._freeLeft(pose, env(t, 0.15, 0.85));
    }
    const pace = act === 'throw' || act === 'melee' ? 2 : 1;
    this._elbowPace(pose, 0, pace);
    this._elbowPace(pose, 1, pace);
    // (An elbow still on its way round bends that wrist further than was reckoned.)
    if (work && !this.far && info.shouldered) this._wristIn(pose, -work.keep);
    this.loose = false;
    if (this.swap > 0) this._swap(pose, holder);
    if (!this.lastArms) {
      this.lastArms = SWAPS.map(() => new THREE.Quaternion());
      this.swapFrom = SWAPS.map(() => new THREE.Quaternion());
    }
    for (let i = 0; i < SWAPS.length; i++) this.lastArms[i].copy(pose.q[SWAPS[i]]);
    if (work) {
      // What of the gun goes with that hand, now that the hand is where it is.
      const at = work.boltAt ? work.boltAt(t) : NONE;
      this._bolt(at[0], at[1]);
      if (act === 'reload') {
        const H = this._handXf(-work.keep, this.tmp);
        loadParts(info, work, t, this.G, H, this._work);
        if (this.near) showLoose(info, work, t, this.G, H, this._work);
        else hideLoose(info);
      }
    }
    if (!this.far) this._shareTwist(pose);
    this._kneeUnderElbow();
    this._standLegs();
    this.holderOut = holder;
    // Fingers: the shooting hand round the grip with the index on the trigger,
    // the support hand cupping the fore-end (or round a front grip), a pinch on
    // the bolt, open hands for bandaging and for a thrown grenade's follow-through.
    const vertical = info.leftGrip === 'vertical';
    const onGun = !(handRT && wR > 0.5);
    this.cupped = !!info.hold && !(handLT && wL > 0.5) && this.trail < 0.3 && this.letGo < 0.3;
    if (info.kind === 'grenade') this.grip(1, this.released ? 0.2 : 0.85, this.released ? 0.15 : 0.8, this.released ? 0.2 : 0.8);
    else if (!onGun && act === 'throw' && t > 0.15 && !(this.released && t > 0.7)) this.grip(1, this.released ? 0.2 : 0.85, this.released ? 0.15 : 0.8, this.released ? 0.2 : 0.8);
    else if (!onGun) this.grip(1, act === 'bandage' || act === 'use' ? 0.55 : 0.7, act === 'bandage' ? 0.45 : 0.62, 0.62);
    else {
      // (The finger lies along the stock, off the trigger, until he aims or fires.)
      const ready = Math.max(anim.sm.aim, this.hot);
      this.grip(1, 1, info.kind === 'melee' || info.kind === 'binoculars' ? 1 : act === 'bolt' || act === 'reload' ? 0.75 : this.trail > 0.5 ? 1 : lerp(0.42, 0.55, ready), 0.82, info.gripRadius);
    }
    if (work?.path && handRT && wR > 0.5) this._loadGrip3(1, handRT.grip);
    if (work?.path && handLT && wL > 0.5) this._loadGrip3(-1, handLT.grip);
    else if (info.kind === 'melee' && act === 'throw' && wL > 0.5) this.grip(-1, 1, 1, 0.82, info.gripRadius);
    else if (handLT && wL > 0.5) this.grip(-1, act === 'throw' ? 0.2 : 0.5, act === 'throw' ? 0.12 : 0.55, act === 'throw' ? 0.2 : 0.5);
    else if (this.trail >= 0.3 || this.letGo >= 0.3) this.grip(-1, 0.6, 0.5, 0.45);
    else if (this.cupped) this.grip(-1, 0.97, 0.95, 1, this.cupR);
    else if (info.qLG) this.grip(-1, vertical ? 1 : 0.95, vertical ? 1 : 0.9, vertical ? 0.75 : 0.45, vertical ? info.vertRadius : info.foreRadius);
    else this.grip(-1, 0.38, 0.3, 0.25);
    if ((act === 'bandage' || act === 'use') && wR > 0.5) {
      const held = info.meta.handheld;
      const g = held ? [...this.fingerT[1]] : null;
      this._workGrip(act);
      if (held) this.fingerT[1] = g;
    }
    // (The left hand up in front as a guard, half open.)
    if (info.kind === 'melee') this.grip(-1, 0.5, 0.35, 0.4);
    if (info.fit) {
      // On the weapon they lie as fitted to it (the shooting finger along the
      // frame, on the trigger when he aims or fires).
      if (onGun && this.trail < 0.5 && !(info.kind === 'grenade' && this.released)) this.fitT[1] = 1;
      this.triggerT = Math.max(anim.sm.aim, this.hot);
      if (info.qLG && this.trail < 0.3 && this.letGo < 0.3 && !(handLT && wL > 0.5) && info.kind !== 'grenade') this.fitT[0] = 1;
    }
    this.applyFingers(pose, dt);
    // Sight line for the head (cheek weld).
    if (info.shouldered && (holder === 'right' || holder === 'left')) {
      const rs = an.rearSight,
        fs = an.frontSight;
      // (Raised at a wall, he looks where he would along it level.)
      const S = this.atWall?.tilt > 0 && anim.sm.aim > 0 && ARM[info.kind] ? this._levelG : this.G;
      if (rs && fs) {
        S.point(rs, this.sight.p);
        S.point(fs, _v).sub(this.sight.p).normalize();
        this.sight.d.copy(_v);
      } else {
        S.point(V(0, 0.03, 0), this.sight.p);
        this.sight.d.set(0, 0, -1).applyQuaternion(S.q);
      }
      // (Drawn back from a wall it is no longer at his eye, which stays where it was.)
      if (this.atWall && S === this.G) this.sight.p.sub(this.atWall.by);
      // (Resting on the ground it points higher than he looks: his eye is where it would be.)
      const R = this.rest;
      if (R?.a > 0) {
        _q.copy(R.q).invert();
        this.sight.d.applyQuaternion(_q);
        this.sight.p.sub(R.c).applyQuaternion(_q).add(R.c);
      }
      this.weld = anim.sm.aim * this.weldK;
    }
  }

  // Kneeling to shoot he rests his left elbow on that knee: the heel comes up a
  // little for as long as the knee is short of the elbow.
  _kneeUnderElbow() {
    const anim = this.anim;
    if (!(anim.info.kneel > 0.5 && anim.sm.aim > 0.5 && anim.elbowRest > 0.5)) return;
    const { p } = anim.mp;
    // (That arm at work, reloading, the heel stays as it is: it ticked up and
    // down every frame as the elbow went by the knee.)
    if (len2(p[B.forearmL].x - p[B.shinL].x, p[B.forearmL].z - p[B.shinL].z) > 0.1) return;
    const over = p[B.forearmL].y > p[B.shinL].y ? 1 : -1; // (kneeling uphill that knee may be up past it already)
    const short = over * p[B.forearmL].distanceTo(p[B.shinL]) - ELBOW_ON_KNEE;
    anim.kneeLift = clamp(anim.kneeLift + clamp(short * 8, -0.15, 0.15) * this.dt, 0, HEEL_UP);
  }

  // The weapon slung on the back: muzzle up over the right shoulder, sights
  // facing back.
  // (seated: on a seat, where it is upright, with room for the sling.)
  _sling(S, seated = false) {
    const an = this.info.anchors;
    const m = _v.set(0.38, 0.92, 0.1).normalize();
    const yg = _v3.set(0, 0, 1);
    yg.addScaledVector(m, -yg.dot(m)).normalize();
    const zg = _v2.copy(m).negate();
    _m.makeBasis(new THREE.Vector3().crossVectors(yg, zg), yg, zg);
    S.q.setFromRotationMatrix(_m);
    // (Over what he has on his back, not in it: worked out once for this gun on this pack.)
    const back = this.backOf?.();
    if (back && (this.slungOn !== back || this.slungOf !== this.info)) {
      this.slungOn = back;
      this.slungOf = this.info;
      S.placeAnchor(an.trigger, _v.set(0.03, -0.02, 0.2));
      this.onPack = onBack(this.info.gun.root || this.info.gun, S, _v.set(0.03, -0.02, 0.2), back);
    }
    const P = this.onPack;
    if (P?.lean && !seated) S.q.premultiply(qAxis(_q, AX, -P.lean));
    S.q.premultiply(this.anim.mp.q[B.chest]);
    S.placeAnchor(an.trigger, this.cp(0.03, -0.02, 0.2 + (P ? (seated ? P.seat : P.off) : 0), _v));
    const prone = this.anim.info.prone;
    if (prone > 0.01) {
      // Lying down he lays it on the ground beside him instead, on its side.
      // (One with legs stands on them, its butt on the ground.)
      const D = this._down || (this._down = new Xf());
      const y = this.chestYaw(),
        { foot, butt } = this.info.outline;
      // (A Panzerschreck, long behind the grip, further off and turned away from his leg.)
      const { far } = this.info;
      D.q.setFromAxisAngle(AY, y - 0.12 + 0.2 * far).multiply(qAxis(_q, AZ, -1.45));
      const c = this.anim.mp.p[B.chest];
      _v.set(0.5 + 0.1 * far, 0, -0.12).applyAxisAngle(AY, y).add(_v2.set(c.x, 0.07, c.z));
      if (foot) {
        const dy = foot.y - butt.lo,
          dz = butt.z - foot.z;
        const a = Math.asin(clamp((foot.long - 0.01) / len2(dy, dz), -1, 1)) - Math.atan2(dy, dz);
        D.q.setFromAxisAngle(AY, y - 0.12).multiply(qAxis(_q, AX, a));
        D.placeAnchor(an.trigger, _v);
        D.p.y = 0.015 - (butt.lo * Math.cos(a) - butt.z * Math.sin(a));
      } else D.placeAnchor(an.trigger, _v);
      const { slope } = this.anim;
      if (slope.on) {
        D.p.applyQuaternion(slope.q).y += slope.h;
        D.q.premultiply(slope.q);
      }
      S.lerp(D, prone);
      // (Round his hip on the way, not through it.)
      S.p.addScaledVector(_v.set(0.15, 0.2, 0.1).applyAxisAngle(AY, y), 4 * prone * (1 - prone));
    }
    return S;
  }

  // Riding with the hands on the grips: handlebars (bicycle, motorcycle) held
  // from above, palms down, or the spade grips of a sidecar machine gun; the
  // rider's own weapon slung on his back.
  _ride(dt, s, pose, r) {
    const anim = this.anim;
    const info = this.info;
    const T = anim._rideT;
    const qB = _q3.setFromAxisAngle(AZ, -(r.lean || 0)).multiply(qAxis(_q2, AX, r.pitch || 0));
    const mg = r.style === 'sidecar';
    const rBar = mg ? 0.016 : 0.012;
    if (info) {
      this.gunVisible = true;
      this._sling(this.G, true);
      this.holderOut = 'sling';
      restParts(info);
      this._bolt(0, 0);
    } else {
      this.gunVisible = false;
      this.holderOut = 'none';
    }
    const hands = [];
    for (const side of [1, -1]) {
      const tgt = side > 0 ? r.handR && T.hR : r.handL && T.hL;
      if (!tgt) {
        hands.push(null);
        continue;
      }
      const X = new THREE.Vector3(),
        Y = new THREE.Vector3(),
        Z = new THREE.Vector3();
      if (mg) {
        // Pistol-style spade grip, raked back: the palm against it from the side.
        X.set(1, 0, 0);
        // (The right hand raked the other way: like the left it bent his wrist
        // up to 93 degrees.)
        const rake = side > 0 ? -0.3 : 0.3;
        Z.set(0, -Math.cos(rake), Math.sin(rake));
      } else if (side > 0) {
        X.set(0, 0.86, -0.5);
        Z.set(1, 0, 0);
      } else {
        X.set(0, -0.86, 0.5);
        Z.set(-1, 0, 0);
      }
      X.applyQuaternion(qB);
      Z.applyQuaternion(qB);
      Y.crossVectors(Z, X).normalize();
      Z.crossVectors(X, Y).normalize();
      const H = side > 0 ? this.handR : this.handL;
      quatFromAxes(X, Y, Z, H.q);
      gripCenter(side, rBar, _v).applyQuaternion(H.q);
      H.p.copy(tgt).sub(_v);
      hands.push(H);
      this.cupped = false;
      this.grip(side, 1, 1, 0.75, rBar);
    }
    this.riding = true;
    const [hR, hL] = hands;
    this._clavicles(pose, hR ? hR.p : null, hL ? hL.p : null);
    const poleR = (this.poleR ||= new THREE.Vector3()).set(0.8, -0.6, 0.35).applyQuaternion(qB);
    const poleL = (this.poleL ||= new THREE.Vector3()).set(-0.8, -0.6, 0.35).applyQuaternion(qB);
    if (hR) this._solveArm(pose, 1, hR, poleR);
    else {
      this._swingArm(pose, 1);
      this.grip(1, 0.38, 0.3, 0.25);
    }
    if (hL) this._solveArm(pose, -1, hL, poleL);
    else {
      this._swingArm(pose, -1);
      this.grip(-1, 0.38, 0.3, 0.25);
    }
    this.riding = false;
    if (!this.far) this._shareTwist(pose);
    this.applyFingers(pose, dt);
  }

  // Throw / bandage / use with empty hands. Returns false when there is no
  // gesture to play.
  _freeHands(pose, act, t) {
    if (act !== 'throw' && act !== 'bandage' && act !== 'use') return false;
    const anim = this.anim;
    const R = this.handR,
      L = this.handL;
    const poleR = this.poleR || (this.poleR = new THREE.Vector3()),
      poleL = this.poleL || (this.poleL = new THREE.Vector3());
    let w;
    this.steering = false;
    if (act === 'throw') {
      this._twist(pose, { action: act }, t);
      this._throwHand(1, t, THROW_R, R, poleR);
      this._throwHand(-1, t, THROW_L, L, poleL);
      w = smooth(0, 0.14, t) * (1 - smooth(0.74, 1, t));
      this.released = t >= 0.5;
    } else if (act === 'bandage') {
      this._bandageHands(t, R, L, poleR, poleL);
      w = env(t, 0.15, 0.85);
    } else if (anim.info.seated > 0.5) {
      this._wheelHands(R, L, poleR, poleL);
      this.steering = true;
      w = 1;
    } else {
      this._useHands(t, R, L, poleR, poleL);
      w = env(t, 0.15, 0.85);
    }
    // Blend from the hanging arms into the gesture.
    this._clavicles(pose, null, null);
    this._swingArm(pose, 1);
    this._swingArm(pose, -1);
    const hang = [pose.q[B.upperArmR].clone(), pose.q[B.forearmR].clone(), pose.q[B.handR].clone(), pose.q[B.upperArmL].clone(), pose.q[B.forearmL].clone(), pose.q[B.handL].clone()];
    this._clavicles(pose, R.p, L.p);
    this._gestureArm(pose, 1, R, null, poleR);
    this._gestureArm(pose, -1, L, null, poleL);
    const bones = [B.upperArmR, B.forearmR, B.handR, B.upperArmL, B.forearmL, B.handL];
    bones.forEach((b, i) => pose.q[b].slerp(hang[i], 1 - w));
    for (const sh of [B.shoulderR, B.shoulderL]) pose.q[sh].slerp(_q.identity(), 1 - w);
    anim.mp.fk(pose, B.shoulderL, B.handR);
    return true;
  }

  // The support hand's hold for a roll th round the part it holds and a turn al
  // along it, slid back along it: the hand in gun space, out.q and out.p.
  _holdXf(h, th, al, slide, out) {
    const A = h.axis;
    const t0 = _ra.crossVectors(A, h.n0);
    const n = _rf.copy(h.n0).multiplyScalar(Math.cos(th)).addScaledVector(t0, Math.sin(th)); // the way the palm faces
    const t = _rd.copy(t0).multiplyScalar(Math.cos(th)).addScaledVector(h.n0, -Math.sin(th)); // across the part
    const y = _rh.copy(t).multiplyScalar(-Math.cos(al)).addScaledVector(A, -Math.sin(al)); // knuckles -> wrist
    quatFromAxes(n, y, _gu.crossVectors(n, y), out.q);
    out.p.set(-(PALM_X + h.r - FORE_CUP), -FORE_Y, 0).applyQuaternion(out.q).add(h.c).addScaledVector(A, -slide);
    return out;
  }

  // The hold the support hand has now: the usual one, or a machine gun's
  // barrel jacket when he is on his feet (moving between the two as he lies down).
  _holdNow() {
    const { hold, front } = this.info;
    if (!front || this.frontK <= 0) return hold;
    if (this.frontK >= 1) return front;
    const h = this._holdMix || (this._holdMix = { ...hold, c: new THREE.Vector3() });
    h.c.lerpVectors(hold.c, front.c, this.frontK);
    h.r = lerp(hold.r, front.r, this.frontK);
    h.axis = _hAxis.lerpVectors(hold.axis, front.axis, this.frontK).normalize();
    h.n0 = _hN0.lerpVectors(hold.n0, front.n0, this.frontK);
    h.n0.addScaledVector(h.axis, -h.n0.dot(h.axis)).normalize();
    h.slide = 0;
    return h;
  }

  // The roll and turn at which the hand lines up best with the forearm for
  // where the shoulder is. out: { th, al }.
  _bestHold(G, h, pole, out) {
    const sh = this.anim.mp.p[B.upperArmL];
    if (!hasMoved(this._holdAt, G, sh, pole, this.frontK)) return out;
    const l1 = LEN.upperArm,
      l2 = LEN.forearm;
    // (The wrist and the knuckles' way at each turn, in the gun's own space: the
    // same for good for a part that is held one way. A mix of two is not kept.)
    let tries = h === this._holdMix ? null : h.tries;
    if (!tries) {
      tries = this._holdTries || (this._holdTries = Array.from({ length: 25 }, () => ({ th: 0, al: 0, w: new THREE.Vector3(), f: new THREE.Vector3(), h: new THREE.Vector3() })));
      if (h !== this._holdMix) {
        h.tries = tries;
        this._holdTries = null;
      }
      const X = this._hx || (this._hx = new Xf());
      for (let i = 0; i < 25; i++) {
        const T = tries[i];
        T.th = lerp(h.th[0], h.th[1], Math.floor(i / 5) / 4);
        T.al = lerp(h.al[0], h.al[1], (i % 5) / 4);
        this._holdXf(h, T.th, T.al, 0, X);
        T.w.copy(X.p);
        const F = h === this.info.hold ? this.info.fit?.L : h === this.info.front ? this.info.fit?.F : null;
        if (F) {
          this._rowLAt[0] = NaN;
          const row = leftRow(F, Math.floor(i / 5) / 4, (i % 5) / 4, 0, this.rowL);
          T.w.add(_v.set(-row[0], row[1], row[2]).applyQuaternion(X.q));
        }
        T.f.set(0, -1, 0).applyQuaternion(X.q);
        T.h.copy(HINGE_L).applyQuaternion(X.q);
      }
    }
    const lies = this.anim.info.prone > 0.5;
    let bc = Infinity;
    const swing = this.info.outline.side ? (this.beside || 0) * (1 - this.anim.info.prone) : 0; // (the elbow swung clear of a magazine)
    const cosS = Math.cos(swing),
      sinS = Math.sin(swing);
    const wrings = !this.far && this.info.outline.side && !this.anim.info.seated;
    // (From the middle one out, and no further with one that is already worse.)
    for (let k = 0; k < 25; k++) {
      const i = 12 + (k & 1 ? -(k + 1) / 2 : k / 2);
      const { th, al, w: w0, f: f0 } = tries[i];
      let c = 0.4 * Math.abs(th - h.th[2]) + 0.2 * Math.abs(al - h.al[2]);
      if (c >= bc) continue;
      // The knuckles' way, then the wrist, in model space.
      const f = _gf.copy(f0).applyQuaternion(G.q);
      const w = _ge.copy(w0).applyQuaternion(G.q).add(G.p);
      const u = _gp.copy(w).sub(sh);
      const len = u.length() || 1e-6;
      u.divideScalar(len);
      const d = Math.min((l1 + l2) * 0.93, len);
      const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
      const e = _gq.copy(pole).addScaledVector(u, -u.dot(pole)).normalize();
      if (swing) {
        const e1 = _gm.crossVectors(u, e);
        e.multiplyScalar(cosS).addScaledVector(e1, sinS);
      }
      if (wrings) _tn.crossVectors(u, e);
      // (The forearm's way, from the elbow to the wrist.)
      const fa = e.multiplyScalar(-Math.sqrt(Math.max(0, l1 * l1 - along * along))).addScaledVector(u, d - along).normalize();
      c += Math.acos(clamp(fa.dot(f), -1, 1));
      // (Lying on a slope, nor in the ground under the butt.)
      if (lies && c < bc) c += 25 * Math.max(0, this.anim.lieAt(w.x, w.z) + 0.03 - w.y);
      // (Not wrung round further than it goes.)
      if (wrings && c < bc) {
        _th.copy(tries[i].h).applyQuaternion(G.q);
        _th.addScaledVector(fa, -_th.dot(fa)).normalize();
        c += 2 * Math.max(0, Math.acos(clamp(_th.dot(_tn), -1, 1)) - TWIST_EASY);
      }
      if (c < bc) {
        bc = c;
        out.th = th;
        out.al = al;
      }
    }
    return out;
  }

  // Support hand on the gun G (model space): cupping the fore-end where the
  // arm is in easy reach of it (the hand slides back along it as far as it
  // must), turned to suit the wrist. Writes the hand to out, and the gun's
  // place in the hand to qLGcur, tLGcur.
  _reachGrip(G, out, dt = 0) {
    const info = this.info;
    const h = info.hold ? this._holdNow() : null;
    if (!h) {
      this.qLGcur.copy(info.qLG);
      this.tLGcur.copy(info.tLG);
      return handFromGun(G, info.qLG, info.tLG, out);
    }
    const first = this.holdTh === null;
    if (first || (dt > 0 && (this._holdN = this._holdN + 1) % 5 === 0)) this._bestHold(G, h, this.poleL, this._holdBest);
    const k = first ? 1 : Math.min(1, dt * 7);
    this.holdTh = (this.holdTh ?? 0) + (this._holdBest.th - (this.holdTh ?? 0)) * k;
    this.holdAl += (this._holdBest.al - this.holdAl) * k;
    const X = this._hy || (this._hy = new Xf());
    this._holdXf(h, this.holdTh + this.rollMore, this.holdAl, 0, X);
    // (A drum gun on a steep rise: no turn of the hand it has clears the ground
    // under the butt, so it goes round to the side of it, as far as it must.)
    if (this.info.front && this.info.outline.left >= 0.15 && (this.anim.info.prone > 0.5 || this.rollMore > 0) && dt > 0) {
      const w = _v.copy(X.p).applyQuaternion(G.q).add(G.p);
      const low = this.anim.info.prone > 0.5 ? this.anim.lieAt(w.x, w.z) + 0.02 - w.y : -1;
      if (low > 0 || low < -0.01) this.rollMore = clamp(this.rollMore + clamp(12 * low, -1.5, 1.5) * dt, 0, ROLL_MORE);
    }
    const { fit, hold, front } = info;
    if (fit) {
      const t = (this.holdTh - h.th[0]) / (h.th[1] - h.th[0]),
        a = (this.holdAl - h.al[0]) / (h.al[1] - h.al[0]),
        f = front ? this.frontK : 0;
      const row = this.rowL,
        was = this._rowLAt;
      // (Mixed again only when the hand has moved enough on it to tell.)
      if (!(Math.abs(t - was[0]) + Math.abs(a - was[1]) + Math.abs(this.slideK - was[2]) + Math.abs(f - was[3]) < 2e-3)) {
        if (f < 1) leftRow(fit.L, t, a, this.slideK, row, 1 - f);
        if (f > 0) leftRow(fit.F, t, a, this.slideK, row, f, f >= 1);
        was[0] = t;
        was[1] = a;
        was[2] = this.slideK;
        was[3] = f;
      }
      X.p.add(_v.set(-row[0], row[1], row[2]).applyQuaternion(X.q));
    }
    // How far back: where the wrist, moving back along the part, comes within
    // easy reach of the shoulder (worked out, not tried in steps: stepped, the
    // hand jumped whenever a breath took the reach over the edge).
    if (h.slide > 0) {
      const p0 = _v.copy(X.p).applyQuaternion(G.q).add(G.p).sub(this.anim.mp.p[B.upperArmL]);
      const d = _v2.copy(h.axis).negate().applyQuaternion(G.q);
      // (Kneeling to shoot, his hand comes back to just ahead of the action, so
      // the forearm stands upright under the rifle, the elbow down on the knee.)
      const am = this.anim.sm.aim * (1 - this.anim.info.prone);
      const kn = am * (this.anim.info.kneel || 0) * (this.anim.elbowRest || 0);
      const reach = lerp(lerp(lerp(0.52, 0.47, am), KNEEL_REACH, kn), LIE_REACH, this.anim.info.prone);
      const b = p0.dot(d),
        disc = b * b - p0.lengthSq() + reach * reach;
      const room = fit ? (h === front ? fit.slideF : fit.slide) : 1;
      const far = fit ? room : h.slide + 0.03 * kn;
      let back = clamp(disc > 0 ? -b - Math.sqrt(disc) : -b, 0, far);
      // (It slides along at a hand's pace, unless the arm would come up short.)
      if (dt > 0 && !first && this.slideAt >= 0) {
        const step = SLIDE_PACE * dt;
        if (Math.abs(back - this.slideAt) > step) {
          const least = b * b - p0.lengthSq() + ARM_REACH * ARM_REACH;
          const need = clamp(least > 0 ? -b - Math.sqrt(least) : -b, 0, far);
          back = Math.max(this.slideAt + Math.sign(back - this.slideAt) * step, need);
        }
      }
      if (dt > 0 || this.handOut) this.slideAt = back; // (off it to load, it comes back to where it is easy by then)
      this.slideK = room > 0 ? back / room : 0;
      X.p.addScaledVector(h.axis, -back);
    }
    this.qLGcur.copy(X.q).invert();
    this.tLGcur.copy(X.p).applyQuaternion(this.qLGcur).negate();
    // (The slope of the part across the hand, for the fingers.)
    const C = this._cup || (this._cup = { cy: FORE_Y, cup: FORE_CUP, tilt: 0, thumbAlong: true });
    C.tilt = h.flat ? 0 : Math.tan(this.holdAl); // (on a drum's flat face the fingers lie side by side)
    this.cupR = h.r;
    return handFromGun(G, this.qLGcur, this.tLGcur, out);
  }

  // Which way the left elbow goes so that forearm passes beside a magazine out to
  // the side or a box of belt under the gun, not through it: how far it swings
  // round the line from shoulder to hand (rad), eased. (H: where the hand is.)
  _elbowBeside(G, H, pole, dt) {
    const side = this.info.outline.side,
      prone = this.anim.info.prone;
    if (!side) return pole;
    const S = this.anim.mp.p[B.upperArmL];
    const u = _ra.copy(H.p).sub(S);
    const len = u.length();
    u.divideScalar(len || 1);
    if (this.besideN == null || ((this.besideN = this.besideN + 1) % 4 === 0 && hasMoved(this._besideAt, H, S, pole, 0))) {
      const first = this.besideN == null;
      if (first) this.besideN = this._holdN;
      const l1 = LEN.upperArm,
        l2 = LEN.forearm,
        d = Math.min((l1 + l2) * 0.999, Math.max(0.05, len));
      const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d),
        h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
      const e0 = _rd.copy(pole).addScaledVector(u, -u.dot(pole)).normalize();
      const e1 = _gm.crossVectors(u, e0);
      const down = this._elbowUp(S, H.p, e0);
      let best = Infinity;
      // (From the middle out, and no further with one that is already worse.)
      for (let i = 0; i <= 10; i++) {
        const a = (i & 1 ? -(i + 1) / 2 : i / 2) * 0.22;
        const E = _gp.copy(S).addScaledVector(u, along).addScaledVector(e0, h * Math.cos(a)).addScaledVector(e1, h * Math.sin(a));
        let c = (0.05 + 0.3 * prone) * Math.abs(a) + 2 * Math.max(0, E.y - S.y + 0.02) + 10 * prone * Math.max(0, E.y - down); // (lying, down on the ground)
        if (c >= best) continue;
        const f = _gq.copy(H.p).sub(E),
          ff = f.lengthSq();
        // (That wrist not bent too far either.)
        c += 2 * Math.max(0, Math.acos(clamp(_ge.set(0, -1, 0).applyQuaternion(H.q).dot(f) / Math.sqrt(ff), -1, 1)) - 0.8);
        for (let k = 0; k < side.length && c < best; k += 4) {
          const P = _ge.set(side[k], side[k + 1], side[k + 2]).applyQuaternion(G.q).add(G.p).sub(E);
          const t = clamp(P.dot(f) / ff, 0, 1);
          c += 16 * Math.max(0, side[k + 3] + lerp(0.06, 0.04, t) - P.addScaledVector(f, -t).length());
        }
        // (Nor that forearm wrung round further than it goes.)
        if (c < best && !this.far) c += TWIST_COST * Math.max(0, twistOf(H.q, u, _gp2.copy(E).sub(S), f) - TWIST_EASY);
        // (Nor in his own trunk: this before all else.)
        if (c < best && !this.far) c += this._armIn(S, E, H.p);
        if (c < best) {
          best = c;
          this.besideTo = a;
        }
      }
      if (first) this.beside = this.besideTo;
    }
    this.beside += (this.besideTo - this.beside) * Math.min(1, dt * 8);
    // (Kneeling to shoot, that elbow is on his knee.)
    const { sm, info } = this.anim;
    return _rf.copy(pole).applyAxisAngle(u, this.beside * (1 - sm.aim * (info.kneel || 0) * (this.anim.elbowRest || 0)));
  }

  _handXf(side, out) {
    const mp = this.anim.mp;
    const h = side > 0 ? B.handR : B.handL;
    out.q.copy(mp.q[h]);
    out.p.copy(mp.p[h]);
    return out;
  }

  // The bolt part turned up by l and drawn back by b (each 0..1).
  _bolt(l, b) {
    const { boltPart: part, boltRest: r, meta } = this.info;
    if (!part || !r || (!l && !b && !this.info.bolted)) return;
    this.info.bolted = !!(l || b);
    part.quaternion.copy(r.q);
    if (l) part.quaternion.multiply(qAxis(_q, AZ, l * (meta.boltLift ?? Math.PI / 2)));
    part.position.copy(r.p);
    part.position.z += b * (meta.boltThrow ?? 0.09);
  }
}
// The elbow of the hand that loads, lying down.
const LOAD_POLE = V(0.885, 0.866, 0.395);
// Sitting, not aiming (turn, rise and roll in rad; the grip from the seat in m).
const LAP = [
  { turn: 0.42, rise: 0.45, roll: 0.05, x: 0.12, y: 0.32, z: -0.2 },
  { turn: 1.15, rise: 0.05, roll: 0, x: 0.15, y: 0.24, z: -0.22 },
];
const NONE = [0, 0];
const FINGERS = [-1, 1].map((side) => Object.values(FINGER_BONES[side]).flat());
const _open = FINGERS[0].map(() => new THREE.Quaternion());
const TIP_LOW = 0.06; // how near the ground the end of a bat comes (m)
const SWAPS = [B.shoulderR, B.upperArmR, B.forearmR, B.handR, B.shoulderL, B.upperArmL, B.forearmL, B.handL];
const SLING_PACE = 0.45; // how fast he slings his weapon when he must hurry (shares of a bandage a second)
const SWAP = 0.28; // how long his arms take over to another weapon (s)
const NEAREST = 0.206; // (m)
const FARTHEST = 0.955 * (LEN.upperArm + LEN.forearm); // (m)
const PUSH_PACE = 2.4, // how fast a hand is pushed off his body (m/s)
  PUSH_GAIN = 40; // and how fast it gathers that speed (m/s each second)
const EASE_PACE = 8; // how fast a hand on the gun turns to spare its wrist (rad/s)
const HAND_PACE = 16; // how fast a hand turns over (rad/s)
const LET_OUT = 0.15; // how fast an arm that was kept a little bent is let out straight (m/s)
const WRIST_MOST = 1.2; // the furthest a hand is bent off the line of its forearm (rad)
const _gc = V(0, 0, 0),
  _bq = new THREE.Quaternion(),
  _bt = new THREE.Quaternion();
const FORE_L = BIND[B.handL].clone().sub(BIND[B.forearmL]).normalize();
// How far the left hand, turned by h, is wrung round its forearm (along f), the
// arm bent at an elbow e off its shoulder, on the way u from there to the hand (rad).
const HINGE_L = BIND[B.handL].clone().sub(BIND[B.upperArmL]).cross(V(0, 0, 1)).normalize(); // (as solveTwoBone has it at rest)
const _tn = V(0, 0, 0),
  _th = V(0, 0, 0),
  _tf = V(0, 0, 0),
  _gp2 = V(0, 0, 0);
export function twistOf(h, u, e, f) {
  _tf.copy(f).normalize();
  _tn.crossVectors(u, e).normalize();
  _th.copy(HINGE_L).applyQuaternion(h);
  _th.addScaledVector(_tf, -_th.dot(_tf)).normalize();
  return Math.acos(clamp(_th.dot(_tn), -1, 1));
}
const TWIST_WRIST = 1.2, // how far a hand turns round at the wrist alone (rad)
  TWIST_SHARE = 0.45; // and how much of the rest the forearm takes
const TWIST_EASY = 2.3, // (rad)
  TWIST_COST = 5,
  ARM_IN = 60; // (each m of it in his trunk)
// How far a hand turned by h is bent off the line of a forearm turned by f (rad).
function bendOf(f, h, side) {
  _bq.copy(f).invert().multiply(h);
  const a = side > 0 ? FORE_R : FORE_L,
    k = _bq.x * a.x + _bq.y * a.y + _bq.z * a.z;
  _bt.set(a.x * k, a.y * k, a.z * k, _bq.w);
  if (_bt.lengthSq() < 1e-9) return Math.PI;
  _bq.multiply(_bt.normalize().invert());
  return 2 * Math.acos(Math.min(1, Math.abs(_bq.w)));
}
