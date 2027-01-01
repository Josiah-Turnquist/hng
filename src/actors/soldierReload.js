// How a soldier loads each kind of weapon and works its bolt, as others see him
// (soldierArms.js plays it): where he holds the gun while he does it, the way
// his free hand goes, and which part of the gun goes with that hand.
//
// A way of loading (one per kind of feed, made once per gun) has
//   keep    the hand that keeps hold of the gun: 1 the right, -1 the left
//   hold    how the gun is held meanwhile (HOLDS)
//   path    where the other hand is at which share of the time: [t, place, grip, by]
//           place: a hand in the gun's own space, or a function that gives one,
//           or 'grip' (its usual hold), 'pouch' (at the ammunition on him);
//           by: 1 where it goes by without a stop
//   carry   the parts that go with that hand: [name, from, to, the place at which
//           the part is in the gun]; before and after that it is in the gun
//           (and from when to when it comes into line with the barrel, which
//           it then slides along);
//   gone    when a part is out of sight, in his pouch: [name, from, to]
//   play    the loose things that go into it (a clip, a round: looseKit): when each
//           is seen and where (see showLoose)
//   bolt, open, out   how far the bolt, the feed cover and a revolver's cylinder
//           have moved: [t, ...]
// Between places the hand bends with the forearm, as a hand does with nothing
// to line up with; at a place in the gun's space it lies just so.
import * as THREE from 'three';
import { B, LEN, gripCenter, quatFromAxes } from './soldierRig.js';
import { clamp, lerp, smooth, AX, AY, AZ, qAxis } from './soldierAnim.js';
import { ROW, decode } from './handFit.js';
import { HOLDS_FP } from './handHoldsFP.js';
import { looseFor } from '../weapons/models/rounds.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const xf = () => ({ q: new THREE.Quaternion(), p: V(0, 0, 0) });
const _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _v = V(0, 0, 0),
  _v2 = V(0, 0, 0),
  _x = V(0, 0, 0),
  _y = V(0, 0, 0),
  _z = V(0, 0, 0);

const SHIELD = -1.8; // (a launcher with a shield, turned about itself to be loaded: rad)
// The gun while he loads it, on his feet, crouched and lying: the barrel turned
// to his left and raised, rolled (its top to his left when over 0; rad), and
// where the grip is ahead of the middle of his chest (m: x to his right, y up).
export const HOLDS = {
  // (Held up in front of him by the fore-end, the action turned up to the right hand.)
  top: [
    { turn: 0.946, rise: 0.42, roll: 0.727, x: 0.111, y: -0.118, z: -0.324 },
    { turn: 0.659, rise: 0.708, roll: 0.592, x: 0.34, y: -0.136, z: -0.218 },
    { turn: 0.495, rise: 0.048, roll: 0.391, x: 0.158, y: -0.058, z: -0.442 },
  ],
  // (The butt under his arm, the magazine toward the left hand.)
  box: [
    { turn: 0.297, rise: 0.109, roll: -0.03, x: 0.17, y: -0.105, z: -0.233 },
    { turn: 0.337, rise: 0.403, roll: -0.362, x: 0.162, y: 0.01, z: -0.297 },
    { turn: 0.174, rise: 0.152, roll: -1.149, x: 0.127, y: -0.09, z: -0.436 },
  ],
  drum: [
    { turn: 0.153, rise: -0.056, roll: -0.422, x: 0.26, y: 0.027, z: -0.433 },
    { turn: 0.566, rise: 0.504, roll: 0.087, x: 0.094, y: 0.056, z: -0.264 },
    { turn: 0.121, rise: 0.217, roll: -1.404, x: 0.105, y: -0.017, z: -0.528 },
  ],
  side: [
    { turn: 0.447, rise: -0.042, roll: -0.274, x: 0.151, y: -0.004, z: -0.237 },
    { turn: 0.45, rise: -0.073, roll: 0.1, x: 0.148, y: -0.026, z: -0.222 },
    { turn: 0.3, rise: 0, roll: 0.1, x: 0.12, y: -0.1, z: -0.42 },
  ],
  // (A machine gun hip high, its feed up where he sees it.)
  belt: [
    { turn: 0.587, rise: -0.224, roll: 0.062, x: 0.161, y: -0.141, z: -0.139 },
    { turn: 0.482, rise: -0.05, roll: 0.276, x: 0.143, y: -0.054, z: -0.202 },
    { turn: 0.3, rise: 0, roll: 0, x: 0.12, y: -0.08, z: -0.44 },
  ],
  pan: [
    { turn: 0.394, rise: -0.456, roll: 0.099, x: 0.096, y: -0.205, z: -0.188 },
    { turn: 0.5, rise: 0, roll: 0.2, x: 0.18, y: -0.12, z: -0.16 },
    { turn: 0.3, rise: 0, roll: 0.1, x: 0.12, y: -0.08, z: -0.44 },
  ],
  // (And while the bolt is drawn after it, his left forearm under the pan.)
  panBolt: [
    { turn: 0.45, rise: 0.1, roll: 0.3, x: 0.16, y: -0.1, z: -0.2 },
    { turn: 0.5, rise: 0, roll: 0.2, x: 0.18, y: -0.050, z: -0.16 },
    { turn: 0.3, rise: 0, roll: 0.1, x: 0.12, y: -0.08, z: -0.44 },
  ],
  pistol: [
    { turn: 0.589, rise: 0.162, roll: -0.729, x: 0.1, y: 0.06, z: -0.333 },
    { turn: 0.108, rise: 0.288, roll: -0.267, x: 0.086, y: 0.173, z: -0.362 },
    { turn: 0.386, rise: 0.522, roll: -0.156, x: 0.031, y: 0.034, z: -0.461 },
  ],
  // (A revolver, its open cylinder up toward the left hand.)
  moon: [
    { turn: 0.989, rise: -0.288, roll: -1.104, x: 0.1, y: 0.02, z: -0.253 },
    { turn: -0.142, rise: 0.338, roll: -0.192, x: 0.126, y: 0.213, z: -0.362 },
    { turn: 0.536, rise: 0.122, roll: 0.219, x: -0.009, y: 0.024, z: -0.421 },
  ],
  pistolTop: [
    { turn: 0.4, rise: 0, roll: 0.2, x: 0.08, y: 0.0, z: -0.34 },
    { turn: 0.4, rise: 0, roll: 0.2, x: 0.08, y: 0.02, z: -0.36 },
    { turn: 0.4, rise: 0, roll: 0.2, x: 0.1, y: -0.02, z: -0.42 },
  ],
  // (In the left hand, its right side up to him.)
  gate: [
    { turn: 0.8, rise: 0.2, roll: 0.7, x: -0.1, y: 0, z: -0.38 },
    { turn: 0.7, rise: 0, roll: 0.7, x: -0.04, y: 0, z: -0.38 },
    { turn: 0.2, rise: 0.5, roll: 1, x: -0.04, y: 0.02, z: -0.47 },
  ],
  // (A launcher across him by the left hand, the mouth down ahead of him, the open end up by the right hand.)
  tube: [
    { turn: 1.15, rise: -0.55, roll: 0, x: -0.18, y: -0.24, z: -0.42 },
    { turn: 1.15, rise: -0.2, roll: 0, x: -0.18, y: 0.03, z: -0.5 },
    { turn: 1.3, rise: 0, roll: 0, x: -0.2, y: 0, z: -0.5 },
  ],
  // (One with a shield, turned on its side: its handle toward the soldier, whose
  // arm passes the edge of the shield there. The other way up it went through it.)
  shielded: [
    { turn: 1.15, rise: -0.55, roll: SHIELD, x: -0.16, y: -0.16, z: -0.34 },
    { turn: 1.15, rise: -0.2, roll: SHIELD, x: -0.18, y: 0.11, z: -0.4 },
    { turn: 1.3, rise: 0, roll: -0.3, x: -0.2, y: 0.03, z: -0.45 },
  ],
  // (A spent Panzerfaust: down beside him, and a new one up again.)
  spent: [
    { turn: -0.153, rise: -0.403, roll: -0.605, x: 0.408, y: -0.359, z: -0.092 },
    { turn: 0.471, rise: -0.499, roll: -0.279, x: 0.474, y: -0.058, z: -0.105 },
    { turn: 0.2, rise: 0, roll: 0, x: 0.36, y: -0.1, z: -0.3 },
  ],
};
// Where the hands find what they load: on his feet and crouched, off the hips;
// lying, off his chest the way he faces (m, the right side's).
export const POUCH = {
  belt: [V(0.14, 0.075, -0.186), V(0.175, 0.16, -0.176), V(0.42, -0.073, -0.293)],
  // (One that lies across the hand, long: higher, clear of a knee that is up.)
  side: [V(0.14, 0.075, -0.186), V(0.22, 0.2, -0.176), V(0.42, -0.073, -0.293)],
  // (A drum, a pan or a box of belt out of the bag at his side.)
  bag: [V(0.434, 0.024, -0.234), V(0.5, 0.2, -0.1), V(0.47, 0.008, -0.142)],
  // (A rocket out of it: lying, held higher, for its length.)
  rocket: [V(0.434, 0.024, -0.234), V(0.434, 0.028, -0.017), V(0.47, 0.045, -0.142)],
};

// A hand (side 1 the right) with something r thick against its palm at p, the
// fingers pointing along f, the palm facing along n (gun space).
function hand(side, p, f, n, r = 0.015) {
  const H = xf();
  _y.copy(f).normalize().negate();
  _x.copy(n).multiplyScalar(side > 0 ? -1 : 1);
  _x.addScaledVector(_y, -_x.dot(_y)).normalize();
  quatFromAxes(_x, _y, _z.crossVectors(_x, _y), H.q);
  H.p.copy(p).sub(gripCenter(side, r, _v).applyQuaternion(H.q));
  return H;
}
const moved = (H, d) => ({ q: H.q, p: H.p.clone().add(d) });
// The same hand turned by a about a line through c along the barrel or across it.
function turned(H, c, axis, a, out) {
  qAxis(_q, axis, a);
  out.p.copy(H.p).sub(c).applyQuaternion(_q).add(c);
  out.q.copy(H.q).premultiply(_q);
  return out;
}

// The hand on a clip or a round as it goes into this gun, as the player's own is
// fitted to it (handHoldsFP.js): the hand in the gun's space and, in row, its
// fingers. Null where there is none.
const fitted = new Map();
// (Seen from outside: a thumb a little further off the first finger, and a first
// finger less bent, which from the trigger would close in a jerk.)
const OUTSIDE = {
  'm1903a1_unertl|roundSide': (r) => (r[ROW.thumb] += 0.045),
  'nagant_m1895|gate': (r) => ((r[ROW.index + 1] *= 0.7), (r[ROW.index + 2] *= 0.7)),
};
// (And held another way than in the player's own view, which looks down on it
// from close by: from the side the arm comes in on. As the tool writes them.)
const SEEN = {
  'nagant_m1895|gate': [1, null, [543, -1300, 138, 0.9183, 0.0558, 0.3876, 0.0587], 'AAAAAAAAQAVnDkX/lBHKCFwQTB2UEUAf/AoHBAAA'],
};
function fittedHand(info, job) {
  const name = ((info.gun.root || info.gun).name || '').split('+')[0],
    key = `${name}|${job}`;
  if (!fitted.has(key)) {
    let h = HOLDS_FP[name];
    if (typeof h === 'string') h = HOLDS_FP[h];
    h = SEEN[key] || h?.[job];
    fitted.set(key, h ? { q: new THREE.Quaternion(...h[2].slice(3)).normalize(), p: V(...h[2]).multiplyScalar(1e-4), row: decode(h[3]) } : null);
    const own = OUTSIDE[key];
    if (own && h) own(fitted.get(key).row);
  }
  return fitted.get(key);
}

// The hand round a magazine, a drum or a box of belt that he takes out and puts
// in: at H, moved and turned a little and its fingers laid on it as fitted to it
// (row), or, where there is no fit, just closed (grip). (plain: H as given, that
// the fit starts from.)
function onMag(info, H, grip) {
  const F = fittedHand(info, 'magSeen');
  return F ? { q: F.q, p: F.p, row: F.row, plain: H } : { ...H, row: grip, plain: H };
}

// The same fingers, all but the first, which would meet the thumb, closed a little
// further on it. (A row of a fit: see ROW.)
function closed(row) {
  if (!row || row.length <= 4) return row;
  const r = row.slice();
  for (const f in CLOSED) {
    r[ROW[f]] = Math.max(r[ROW[f]], CLOSED[f][0]);
    r[ROW[f] + 1] = Math.max(r[ROW[f] + 1], CLOSED[f][1]);
  }
  return r;
}
const CLOSED = { middle: [0.55, 1.05], ring: [0.7, 1.15], pinky: [0.85, 1.15] }; // (more at the knuckles, and they go into the magazine)

const DEEPER = 0.014; // (rounds pushed in go this much deeper than the thumb)
// The empty strip of a clip, thrown up and out to the right from t0 on.
const thrown = (t0) => (o, t) => {
  const s = 3 * Math.max(0, t - t0);
  o.position.add(_v.set(0.9 * s, 1.3 * s - 4.9 * s * s, 0.5 * s));
  o.rotation.set(-7 * s, 0, -11 * s);
};

const OPEN = [0.4, 0.33, 0.3],
  HALF = [0.45, 0.4, 0.4],
  ROUND = [0.55, 0.5, 0.6],
  PINCH = [0.7, 0.55, 0.62],
  HOOK = [0.75, 0.62, 0.55],
  GRAB = [0.62, 0.58, 0.55],
  FLAT = [0.2, 0.15, 0.3];

// Which way this gun is loaded.
export function feedOf(info) {
  const { anchors: a, meta, parts, kind } = info;
  if (parts.warhead) return 'spent';
  if (parts.rocket) return 'tube';
  if (parts.cylinder) return meta.cylinderSeal ? 'gate' : 'moon';
  if (meta.belt) return 'belt';
  if (a.magWell && info.magPart) {
    const m = meta.magAxis || [0, -1, 0];
    if (kind === 'pistol') return 'pistol';
    if (m[1] > 0.5) return 'pan';
    if (m[0] < -0.5) return 'side';
    const s = info.magBox.getSize(_v);
    return s.z > 0.13 && s.y > 0.13 ? 'drum' : 'box';
  }
  if (kind === 'pistol') return 'pistolTop';
  return a.boltHandle ? 'top' : null;
}

// The way of loading it, made the first time it is asked for.
export function loadOf(info) {
  if (info.load === undefined) {
    const { mag, cover, cylinder, rocket } = info.rest;
    if (mag) info.magBox = info.boxOf('mag');
    if (cover) info.coverBox = info.boxOf('cover');
    if (cylinder) info.cylinderBox = info.boxOf('cylinder');
    if (rocket) info.rocketBox = info.boxOf('rocket');
    const f = feedOf(info);
    info.load = f ? LOADS[f](info) : null;
    const knob = info.anchors.boltHandle;
    if (FED.has(f) && info.straightPull && info.boltRest && knob?.x > 0.01) drawAfter(info, info.load, knob.y < -0.02);
    if (info.load) info.load.feed = f;
  }
  return info.load;
}
// (Not one with a pan on top: his left forearm would be in it.)
const FED = new Set(['box', 'drum', 'side', 'belt', 'pan']);
// A gun whose bolt is drawn by a handle on its right: once the left hand is
// back on its grip it has the gun, and the shooting hand leaves its own, draws
// the handle and goes back. The left hand's work is done that much sooner.
const CRANK = 0.8; // how far a crank goes round (rad)
const NOT_DRAWN = [0, 0];
const DRAW = 0.8; // (from here on, of the whole)
// (crank: the Grease Gun's, low down beside its trigger, turned back and let go.)
function drawAfter(info, L, crank = false) {
  const k = DRAW / 0.98;
  // (All but its way to the pouch, which was his fastest already: that time is
  // taken from the moment his hand waits there.)
  const [a, b] = L.path.filter((K) => K[1] === 'pouch').map((K) => K[0]),
    a2 = b > a ? Math.min(b * k - 0.025, 0.92 * a) : 0;
  const f = (t) => Math.min(DRAW, !(b > a) || t >= b ? t * k : t <= a ? (t * a2) / a : a2 + ((t - a) * (b * k - a2)) / (b - a));
  const back = (t) => (!(b > a) || t >= b * k ? t / k : t <= a2 ? (t * a) / a2 : a + ((t - a2) * (b - a)) / (b * k - a2));
  for (const K of L.path) K[0] = f(K[0]);
  L.path[L.path.length - 1][0] = 1;
  for (const c of L.carry) for (const i of [1, 2, 4, 5]) if (c[i] !== undefined) c[i] = c[i] >= 1 ? c[i] * k : f(c[i]);
  for (const g of L.gone) (g[1] = f(g[1])), (g[2] = f(g[2]));
  const open = L.openAt;
  if (open) L.openAt = (t) => open(back(t));
  const D = withBolt({ keep: -1, hold: L.hold === 'pan' ? 'panBolt' : L.hold, from: DRAW, openAt: L.openAt }, [[0, 0, 0], [0.883, 0, 0], [0.923, 0, 1], [0.947, 0, 0], [1, 0, 0]]);
  // (As he takes any knob: the hand fitted to it for the own view comes from the
  // player's shoulder, and brought another man's forearm into the gun.)
  const row = HOOK;
  let knob = knobPlace(info, D, 1);
  if (crank) {
    const H = moved(knobHand(info, 1), V(0.012, 0, 0)),
      c = info.anchors.boltHandle.clone().add(V(0, 0.011, -0.04)),
      out = xf(),
      round = D.boltAt;
    D.boltAt = () => NOT_DRAWN;
    knob = (t) => turned(H, c, AX, CRANK * round(t)[1], out);
  }
  // (There and back round the side of the gun, his forearm clear of the stock;
  // let go of as it flies forward, his hand stays back.)
  const off = (t, x, y) => {
    const H = knob(t),
      out = xf();
    out.q.copy(H.q);
    out.p.copy(H.p).add(V(x, y, 0));
    return out;
  };
  const near = off(DRAW, 0.065, crank ? 0.02 : -0.02),
    left = off(0.925, 0.065, crank ? 0.03 : -0.02);
  D.path = [[0, 'grip', null], [DRAW, 'grip', null], [0.86, near, OPEN, 1], [0.883, knob, row], [0.923, knob, row], [0.94, left, HALF, 1], [0.985, 'grip', null], [1, 'grip', null]];
  L.then = D;
}
export function boltOf(info) {
  if (info.work === undefined) info.work = info.anchors.boltHandle && !info.straightPull ? boltWork(info) : null;
  return info.work;
}

const axisOf = (info) => V(...(info.meta.magAxis || [0, -1, 0])).normalize();
// How far a box reaches along a, from its middle.
const reachOf = (box, a) => {
  const s = box.getSize(_v);
  return (Math.abs(a.x) * s.x + Math.abs(a.y) * s.y + Math.abs(a.z) * s.z) / 2;
};

// The hand on the knob of a bolt or a charging handle: beside it, the fingers
// hooked round it. lift, back: how far it is up (rad) and drawn back (m).
function knobHand(info, side) {
  const k = info.anchors.boltHandle;
  if (!info.straightPull) return hand(side, V(k.x + 0.004, k.y, k.z), V(-0.25, 0.25, -0.9), V(-0.75, 0.6, 0.15), 0.008);
  // (A handle that only slides: hooked behind the bent fingers.)
  return hand(side, V(k.x + side * 0.008, k.y, k.z - 0.004), V(-side * 0.55, 0.25, -0.8), V(-side * 0.8, 0.1, 0.6), 0.008);
}
function knobPlace(info, L, side) {
  const H = knobHand(info, side),
    out = xf(),
    c = info.boltRest.p,
    lift = info.straightPull ? 0 : info.meta.boltLift ?? Math.PI / 2,
    far = info.meta.boltThrow ?? 0.09;
  const at = V(0, 0, 0);
  return (t) => {
    const [l, b] = L.boltAt(t);
    if (!lift) out.p.copy(H.p), out.q.copy(H.q);
    else {
      // (His palm goes round with the knob, but only part of the way.)
      const k = info.anchors.boltHandle;
      at.set(k.x - c.x, k.y - c.y, 0).applyAxisAngle(AZ, l * lift);
      qAxis(_q, AZ, 0.62 * l * lift);
      out.q.copy(H.q).premultiply(_q);
      out.p.copy(H.p).sub(k).applyQuaternion(_q);
      out.p.x += at.x + c.x;
      out.p.y += at.y + c.y;
      out.p.z += k.z;
    }
    out.p.z += b * far;
    return out;
  };
}
// Numbers over time: [[t, a, b], ...], eased from one to the next.
function along(ks, t, out) {
  let i = 0;
  while (i < ks.length - 2 && t > ks[i + 1][0]) i++;
  const A = ks[i],
    Z = ks[i + 1],
    f = smooth(A[0], Z[0], t);
  for (let n = 1; n < A.length; n++) out[n - 1] = lerp(A[n], Z[n], f);
  return out;
}
const withBolt = (L, ks) => {
  const o = [0, 0];
  L.boltAt = (t) => along(ks, t, o);
  return L;
};

function boltWork(info) {
  const L = withBolt({ keep: -1, hold: null }, [[0, 0, 0], [0.18, 0, 0], [0.28, 1, 0], [0.46, 1, 1], [0.62, 1, 0], [0.72, 0, 0], [1, 0, 0]]);
  const knob = knobPlace(info, L, 1);
  L.path = [[0, 'grip', null], [0.16, knob, HOOK], [0.74, knob, HOOK], [0.95, 'grip', null], [1, 'grip', null]];
  return L;
}

const LOADS = {
  // A rifle loaded from above, its bolt held back: a clip (or, under a scope,
  // rounds one by one) pushed down into it with the thumb.
  top(info) {
    const a = info.anchors,
      open = a.clipGuide || a.ejectionPort || V(0, 0.018, a.boltHandle.z - 0.1); // (a rifle with a bare opening ahead of the bolt)
    const L = withBolt({ keep: -1, hold: 'top' }, [[0, 0, 0], [0.11, 0, 0], [0.17, 1, 0], [0.26, 1, 1], [0.74, 1, 1], [0.8, 1, 0], [0.85, 0, 0], [1, 0, 0]]);
    const knob = knobPlace(info, L, 1);
    // A clip, or under a scope rounds one by one, or the PTRD's one big round.
    const big = fittedHand(info, 'shell'),
      side = !big && !fittedHand(info, 'round') && fittedHand(info, 'roundSide');
    const F = info.parts.clip ? null : big || side || fittedHand(info, 'clip');
    L.path = [[0, 'grip', null], [0.11, knob, HOOK], [0.27, knob, HOOK], [0.41, 'pouch', GRAB], [0.47, 'pouch', F?.row || PINCH]];
    if (F && F !== big && F !== side) {
      // (Stood in its guide, then the rounds pushed down out of it with the thumb.
      // The bolt throws the empty strip out as it goes forward.)
      const push = info.gun.loose?.push ?? 0.057,
        down = moved(F, V(0, -push, 0)),
        high = moved(F, V(0.03, 0.06, 0.01));
      L.path.push([0.535, high, F.row, 1], [0.58, F, F.row], [0.59, F, F.row], [0.66, down, F.row], [0.7, moved(F, V(0.035, 0.03, 0.02)), OPEN, 1]);
      const inIt = (o, t) => {
        const k = smooth(0.59, 0.66, t);
        o.scale.y = 1 - 0.5 * k; // (they lie side by side in there)
        o.position.y -= DEEPER * k;
      };
      L.play = [
        { n: 'clip', from: 0.44, to: 0.66, at: F, line: [0.53, 0.575], put: inIt },
        { n: 'clip', from: 0.66, to: 0.8, put: (o, t) => inIt(o, t, (o.position.y -= push)) },
        { n: 'strip', from: 0.44, to: 0.59, at: F, line: [0.53, 0.575] },
        { n: 'strip', from: 0.59, to: 0.86, put: thrown(0.76) },
      ];
    } else if (F) {
      const off = V(0.06, 0.012, 0.02),
        on = big ? V(0.012, 0.014, 0) : V(0, -0.012, 0);
      const out = moved(F, big ? V(0.07, 0.045, 0.02) : off),
        in_ = moved(F, on),
        near = moved(F, big ? on : V(0, 0, 0));
      const sunk = (o) => o.position.add(on);
      if (big) {
        L.path.push([0.57, out, F.row, 1], [0.64, near, F.row], [0.66, in_, F.row], [0.7, out, OPEN, 1]);
        L.play = [
          { n: 'round', from: 0.44, to: 0.655, at: F, line: [0.55, 0.63] },
          { n: 'round', from: 0.655, to: 0.8, put: (o, t) => (o.position.addScaledVector(on, 1 - smooth(0.655, 0.68, t)), (o.position.z -= 0.09 * smooth(0.74, 0.8, t))) },
        ];
      } else {
        L.path.push([0.545, out, F.row, 1], [0.575, near, F.row], [0.59, in_, F.row], [0.625, out, F.row], [0.655, near, F.row], [0.67, in_, F.row], [0.7, out, OPEN, 1]);
        L.play = [
          { n: 'round', from: 0.44, to: 0.59, at: F, line: [0.53, 0.57] },
          { n: 'round', from: 0.59, to: 0.61, put: sunk },
          { n: 'round', from: 0.61, to: 0.67, at: F, line: [0.61, 0.63] }, // (the next one, that he had in his palm)
          { n: 'round', from: 0.67, to: 0.8, put: sunk },
        ];
      }
    } else {
      // (Palm down over the action, the thumb on top of the rounds.)
      const own = info.parts.clip && fittedHand(info, 'clip'); // (the Garand's, as it is fitted to it)
      const down = own || hand(1, V(0.004, open.y + 0.022, open.z + 0.01), V(-0.45, -0.1, -0.9), V(-0.15, -1, 0.1), 0.012),
        over = moved(down, V(0.01, 0.06, 0)),
        row = own?.row || PINCH;
      if (own) L.path[4][2] = row;
      L.path.push([0.57, over, row], [0.66, down, row], [0.695, over, OPEN, 1]);
      if (info.parts.clip) {
        // (The Garand's: the clip goes in with the rounds and stays there.)
        L.carry = [['clip', 0.47, 0.66, down]];
        L.gone = [['clip', 0.08, 0.47]];
      }
    }
    L.path.push([0.745, knob, HOOK], [0.86, knob, HOOK], [0.96, 'grip', null], [1, 'grip', null]);
    return L;
  },

  // A box magazine from below: out, to the pouch with it, a full one back in.
  box(info) {
    const a = info.anchors,
      ax = axisOf(info),
      box = info.magBox,
      well = a.magWell;
    const m = box.getCenter(V(0, 0, 0)),
      far = reachOf(box, ax);
    const end = m.dot(ax) + far; // (how far down its floor is)
    const shown = end - well.dot(ax);
    // His hand round the lower half, the floor plate about level with its edge.
    const at = Math.max(shown - 0.055, shown * 0.55);
    const p = well.clone().addScaledVector(ax, at);
    p.z = m.z + (p.z - m.z) * 0.6;
    const H = onMag(info, hand(-1, p, V(0.1, 0.35, -0.94), V(1, 0, 0.12), Math.max(0.012, (box.max.x - box.min.x) / 2)), ROUND);
    const pull = well.dot(ax) - (m.dot(ax) - far) + 0.035;
    const out = moved(H, V(0, 0, 0.01).addScaledVector(ax, pull)),
      clear = moved(H, V(-0.02, 0, 0.02).addScaledVector(ax, pull + 0.05));
    const slap = moved(H, V(0, 0, 0).addScaledVector(ax, 0.02));
    const L = { keep: 1, hold: 'box', pouch: 'belt' };
    L.path = [[0, 'grip', null], [0.12, H, H.row], [0.17, H, H.row], [0.26, out, H.row, 1], [0.41, 'pouch', H.row], [0.49, 'pouch', H.row], [0.62, clear, H.row, 1], [0.68, out, H.row, 1], [0.76, H, H.row], [0.79, H, H.row]];
    // (Home in the gun by the last of it, however far his arm got.)
    L.carry = [['mag', 0.17, 0.77, H, 0.71, 0.77]];
    L.gone = [['mag', 0.37, 0.46]];
    const c = a.boltHandle;
    if (c && c.x < -0.01 && info.straightPull && info.boltRest) {
      // (A handle on the left: the same hand draws it back on its way home.)
      withBolt(L, [[0, 0, 0], [0.86, 0, 0], [0.91, 0, 1], [0.93, 0, 0], [1, 0, 0]]);
      const knob = knobPlace(info, L, -1);
      L.path.push([0.86, knob, HOOK], [0.91, knob, HOOK]);
    } else L.path.push([0.82, slap, FLAT, 1], [0.85, H, FLAT]);
    L.path.push([0.98, 'grip', null], [1, 'grip', null]);
    return L;
  },

  // A drum, from below, its weight in the palm.
  drum(info) {
    const box = info.magBox;
    const m = box.getCenter(V(0, 0, 0));
    const H = onMag(info, hand(-1, V(m.x - 0.005, box.min.y + 0.02, m.z + 0.01), V(0.35, 0.15, -0.93), V(0.12, 1, 0.1), 0.02), OPEN);
    const out = moved(H, V(0, -0.1, 0)),
      clear = moved(H, V(-0.05, -0.14, 0.02));
    const L = { keep: 1, hold: 'drum', pouch: 'bag' };
    L.path = [[0, 'grip', null], [0.13, H, H.row], [0.17, H, H.row], [0.27, out, H.row, 1], [0.41, 'pouch', H.row], [0.49, 'pouch', H.row], [0.63, clear, H.row, 1], [0.69, out, H.row, 1], [0.78, H, H.row], [0.83, H, H.row], [0.98, 'grip', null], [1, 'grip', null]];
    L.carry = [['mag', 0.17, 0.8, H]];
    L.gone = [['mag', 0.39, 0.47]];
    return L;
  },

  // A magazine out of the left side: the hand under it, drawn off to the left.
  side(info) {
    const a = info.anchors,
      box = info.magBox;
    const m = box.getCenter(V(0, 0, 0));
    const x = lerp(a.magWell.x, box.min.x, 0.62);
    const H = onMag(info, hand(-1, V(x, m.y, m.z), V(0.3, -0.1, -0.95), V(0, 1, 0), Math.max(0.012, (box.max.y - box.min.y) / 2)), ROUND);
    const pull = box.max.x - a.magWell.x + 0.04;
    const out = moved(H, V(-pull - 0.02, 0, 0)),
      clear = moved(H, V(-pull - 0.08, -0.03, 0.03));
    const L = { keep: 1, hold: 'side', pouch: 'side', wide: 0.32 };
    L.path = [[0, 'grip', null], [0.12, H, H.row], [0.17, H, H.row], [0.25, out, H.row, 1], [0.41, 'pouch', H.row], [0.49, 'pouch', H.row], [0.63, clear, H.row, 1], [0.69, out, H.row, 1], [0.77, H, H.row], [0.83, H, H.row], [0.98, 'grip', null], [1, 'grip', null]];
    L.carry = [['mag', 0.17, 0.79, H]];
    L.gone = [['mag', 0.36, 0.47]];
    return L;
  },

  // A pan on top: lifted off by its near edge, a full one laid on.
  pan(info) {
    const box = info.magBox;
    const m = box.getCenter(V(0, 0, 0));
    const H = onMag(info, hand(-1, V(box.min.x + 0.03, m.y, m.z + 0.03), V(0.85, 0.05, -0.5), V(0.1, 1, 0.1), (box.max.y - box.min.y) / 2), ROUND);
    const out = moved(H, V(-0.02, 0.09, 0)),
      clear = moved(H, V(-0.14, 0.08, 0.02));
    const L = { keep: 1, hold: 'pan', pouch: 'bag' };
    L.path = [[0, 'grip', null], [0.13, H, H.row], [0.17, H, H.row], [0.24, out, H.row, 1], [0.29, clear, H.row, 1], [0.42, 'pouch', H.row], [0.5, 'pouch', H.row], [0.63, clear, H.row, 1], [0.69, out, H.row, 1], [0.78, H, H.row], [0.83, H, H.row], [0.98, 'grip', null], [1, 'grip', null]];
    L.carry = [['mag', 0.17, 0.8, H]];
    L.gone = [['mag', 0.39, 0.5]];
    return L;
  },

  // A belt: the cover thrown up, the empty box or drum off the left side, a
  // full one on, the cover shut on the belt.
  belt(info) {
    const box = info.magBox,
      cover = info.parts.cover,
      cb = info.coverBox;
    const L = { keep: 1, hold: 'belt', pouch: 'bag' };
    const o = [0];
    const openKs = [[0, 0], [0.1, 0], [0.2, 1], [0.72, 1], [0.82, 0], [1, 0]];
    L.openAt = (t) => along(openKs, t, o)[0];
    // (By its free edge, from the left.)
    const c = cover.position.clone(),
      up = coverTurn(cover),
      edge = V(cb.min.x + 0.004, cb.max.y - 0.004, up < 0 ? cb.max.z - 0.03 : cb.min.z + 0.03);
    const K = hand(-1, edge, V(0.75, 0.25, -0.6), V(0.5, -0.8, 0.1), 0.01),
      lid = xf();
    const at = (t) => turned(K, c, AX, up * COVER * L.openAt(t), lid);
    const m = box.getCenter(V(0, 0, 0));
    const H = onMag(info, hand(-1, V(box.min.x + 0.03, Math.max(box.min.y + 0.03, m.y - 0.04), m.z), V(0.25, 0.1, -0.96), V(0.9, 0.35, 0), 0.03), ROUND);
    const out = moved(H, V(-0.07, -0.02, 0)),
      clear = moved(H, V(-0.12, -0.03, 0.03));
    L.path = [[0, 'grip', null], [0.09, at, ROUND], [0.21, at, ROUND], [0.28, H, H.row], [0.3, H, H.row], [0.35, out, H.row, 1], [0.45, 'pouch', H.row], [0.5, 'pouch', H.row], [0.59, clear, H.row, 1], [0.66, H, H.row], [0.675, H, H.row], [0.725, at, FLAT], [0.83, at, FLAT], [0.97, 'grip', null], [1, 'grip', null]];
    L.carry = [['mag', 0.295, 0.668, H]];
    L.gone = [['mag', 0.42, 0.48]];
    return L;
  },

  // A pistol's magazine, out of the bottom of the grip.
  pistol(info) {
    const ax = axisOf(info),
      box = info.magBox;
    // (Its floor: where the grip's line comes out at the bottom.)
    const w = info.anchors.magWell;
    const p = w.clone().addScaledVector(ax, (box.min.y - w.y) / ax.y);
    const n = ax.clone().negate();
    const H = onMag(info, hand(-1, p.clone().addScaledVector(ax, -0.008), V(0.75, 0.1, -0.65), n, 0.008), PINCH);
    // (Clear of the pistol the fingers close round its foot, which else stood as if
    // balanced on an open hand; they open again to push it home.)
    const held = closed(H.row);
    const L = { keep: 1, hold: 'pistol', pouch: 'belt' };
    const out = moved(H, ax.clone().multiplyScalar(0.13)),
      clear = moved(H, ax.clone().multiplyScalar(0.16).add(V(-0.03, 0, 0.02)));
    L.path = [[0, 'grip', null], [0.12, H, OPEN], [0.16, H, H.row], [0.26, out, held, 1], [0.4, 'pouch', held], [0.49, 'pouch', held], [0.62, clear, held, 1], [0.68, out, held, 1], [0.77, H, H.row], [0.83, H, OPEN], [0.98, 'grip', null], [1, 'grip', null]];
    L.carry = [['mag', 0.16, 0.79, H, 0.73, 0.79]];
    L.gone = [['mag', 0.36, 0.46]];
    return L;
  },

  // A pistol filled from above: the bolt drawn back, a clip pushed down.
  pistolTop(info) {
    const g = info.anchors.clipGuide || info.anchors.ejectionPort,
      r = info.boltRest;
    const L = withBolt({ keep: 1, hold: 'pistolTop', pouch: 'belt' }, [[0, 0, 0], [0.12, 0, 0], [0.2, 0, 1], [0.8, 0, 1], [0.86, 0, 0], [1, 0, 0]]);
    const K = hand(-1, V(-0.004, r ? 0.012 : g.y, 0.045), V(0.8, -0.15, -0.5), V(0.1, -1, 0), 0.01),
      pull = xf();
    const knob = (t) => {
      pull.q.copy(K.q);
      pull.p.copy(K.p);
      pull.p.z += L.boltAt(t)[1] * (info.meta.boltThrow ?? 0.03);
      return pull;
    };
    const F = fittedHand(info, 'clip') || hand(-1, V(-0.002, g.y + 0.094, g.z), V(0.8, -0.1, -0.55), V(0.2, -1, 0), 0.01),
      push = info.gun.loose?.push ?? 0.096,
      row = F.row || PINCH;
    const down = moved(F, V(0, -push, 0)),
      high = moved(F, V(-0.03, 0.05, 0.005));
    L.path = [[0, 'grip', null], [0.12, knob, PINCH], [0.21, knob, PINCH], [0.27, moved(down, V(-0.02, 0.07, 0)), OPEN, 1], [0.4, 'pouch', GRAB], [0.47, 'pouch', row], [0.55, high, row, 1], [0.6, F, row], [0.61, F, row], [0.69, down, row], [0.74, moved(down, V(-0.03, 0.06, 0.03)), OPEN, 1], [0.8, knob, PINCH], [0.87, knob, PINCH], [0.98, 'grip', null], [1, 'grip', null]];
    const inIt = (o, t) => {
      const k = smooth(0.61, 0.69, t);
      o.scale.y = 1 - 0.5 * k;
      o.position.y -= DEEPER * k;
    };
    L.play = [
      { n: 'clip', from: 0.44, to: 0.69, at: F, line: [0.55, 0.595], put: inIt },
      { n: 'clip', from: 0.69, to: 0.85, put: (o, t) => inIt(o, t, (o.position.y -= push)) },
      { n: 'strip', from: 0.44, to: 0.61, at: F, line: [0.55, 0.595] },
      { n: 'strip', from: 0.61, to: 0.92, put: thrown(0.82) },
    ];
    return L;
  },

  // A revolver whose cylinder swings out to the left: the empties shaken out,
  // two half moons of three pushed in, the cylinder shut with the palm.
  moon(info) {
    const box = info.cylinderBox,
      c = box.getCenter(V(0, 0, 0));
    const L = { keep: 1, hold: 'moon', pouch: 'belt' };
    const o = [0];
    const outKs = [[0, 0], [0.12, 0], [0.2, 1], [0.8, 1], [0.87, 0], [1, 0]];
    L.outAt = (t) => along(outKs, t, o)[0];
    const K = hand(-1, V(box.min.x + 0.008, c.y - 0.006, c.z), V(0.35, 0.2, -0.9), V(1, 0.15, 0), 0.012),
      side = xf();
    const at = (t) => {
      const k = L.outAt(t);
      side.q.copy(K.q);
      side.p.copy(K.p).addScaledVector(CRANE, k);
      return side;
    };
    const F = fittedHand(info, 'moon') || hand(-1, c.clone().add(CRANE).add(V(0, 0.002, 0.045)), V(0.2, 0.75, -0.6), V(0.35, -0.1, -1), 0.01),
      row = F.row || PINCH;
    // (Turned round the cylinder by two rounds, hand and clip, which keeps his arm easier.)
    const at0 = c.clone().add(CRANE),
      by = (-2 * Math.PI) / 3;
    const T = turned(F, at0, AZ, by, xf());
    const in_ = moved(T, V(0, 0, 0.002)),
      back = moved(T, V(-0.012, 0.004, 0.06));
    L.path = [[0, 'grip', null], [0.11, at, HALF], [0.21, at, HALF], [0.38, 'pouch', GRAB], [0.45, 'pouch', row], [0.55, back, row], [0.62, in_, row], [0.65, back, row], [0.71, in_, row], [0.74, back, OPEN, 1], [0.8, at, HALF], [0.88, at, HALF], [0.98, 'grip', null], [1, 'grip', null]];
    // (They go in with the cylinder as it is shut.)
    const shut = (o, t) => o.position.addScaledVector(CRANE, L.outAt(t) - 1);
    L.play = [
      { n: 'moon', from: 0.42, to: 0.62, at: T, line: [0.52, 0.55], turn: by },
      { n: 'moon', from: 0.62, to: 0.87, put: shut, turn: by },
      { n: 'moon2', from: 0.64, to: 0.71, at: T, line: [0.64, 0.66], turn: by },
      { n: 'moon2', from: 0.71, to: 0.87, put: shut, turn: by },
    ];
    return L;
  },

  // A revolver filled one round at a time through a gate on its right side.
  gate(info) {
    const box = info.cylinderBox,
      c = box.getCenter(V(0, 0, 0));
    const L = { keep: -1, hold: 'gate' };
    const F = fittedHand(info, 'gate') || hand(1, V(box.max.x + 0.004, c.y + 0.002, box.max.z + 0.012), V(-0.45, 0.35, -0.8), V(-0.6, 0.1, -0.8), 0.006),
      row = F.row || PINCH;
    const in_ = moved(F, V(0, 0, 0.004)),
      back = moved(F, V(0.022, 0.004, 0.055));
    L.play = [];
    L.path = [[0, 'grip', null], [0.12, in_, row], [0.16, in_, row], [0.27, 'pouch', GRAB], [0.32, 'pouch', row]];
    for (const [i, t] of [0.42, 0.52, 0.62, 0.72].entries()) {
      L.path.push([t, back, row, i ? 1 : 0], [t + 0.05, in_, row]);
      // (Each the next of the few he has in his palm.)
      L.play.push({ n: 'round', from: i ? t - 0.03 : 0.3, to: t + 0.055, at: F, line: i ? [t - 0.03, t - 0.02] : [t - 0.04, t] });
    }
    L.path.push([0.82, back, OPEN, 1], [0.96, 'grip', null], [1, 'grip', null]);
    // (The cylinder goes round by a round each time.)
    const n = [0];
    const step = (Math.PI * 2) / (info.meta.cylinderRounds || 7);
    const turnKs = [[0, 0], [0.44, 0], [0.47, 1], [0.54, 1], [0.57, 2], [0.64, 2], [0.67, 3], [0.74, 3], [0.77, 4], [1, 4]];
    L.spinAt = (t) => step * along(turnKs, t, n)[0];
    return L;
  },

  // A rocket put in from behind: held by its middle till it is half way in, then
  // pushed home by the tail.
  tube(info) {
    const r = info.rocketBox,
      end = info.boxOf('body').max.z;
    const half = Math.max(0.16, end + 0.09 - lerp(r.min.z, r.max.z, 0.62)); // (how far back it lies while he changes his hold)
    // (The tube turned about itself, the hand comes to it as before.)
    const back = info.meta.blastShield ? -SHIELD : 0,
      U = (x, y, z) => V(x, y, z).applyAxisAngle(AZ, back);
    const M = hand(1, V(0, 0, lerp(r.min.z, r.max.z, 0.62)), U(-0.35, 0.2, -0.9), U(-0.9, -0.3, -0.1), 0.02),
      H = hand(1, V(0, 0, Math.max(r.max.z, end) + 0.01), U(-0.6, 0.7, -0.3), V(0, 0, -1), 0.004);
    const mid = moved(M, V(0, 0, half)),
      out = moved(M, V(0, 0, end - r.min.z + 0.02)),
      tail = moved(H, V(0, 0, half));
    const L = { keep: -1, hold: back ? 'shielded' : 'tube', pouch: 'rocket', slide: half };
    L.path = [[0, 'grip', null], [0.2, 'pouch', ROUND], [0.27, 'pouch', ROUND], [0.48, out, ROUND], [0.58, mid, ROUND], [0.6, mid, OPEN], [0.67, tail, FLAT], [0.78, H, FLAT], [0.81, H, FLAT], [0.97, 'grip', null], [1, 'grip', null]];
    L.carry = [['rocket', 0.24, 0.59, M, 0.5, 0.56], ['rocket', 0.59, 0.67, null], ['rocket', 0.67, 0.79, H, 0, 0.1]];
    L.gone = [['rocket', 0, 0.24]];
    return L;
  },

  // The Panzerfaust is thrown away and another taken up.
  spent() {
    return { keep: 1, hold: 'spent', path: null, gone: [['warhead', 0, 0.46], ['gun', 0.42, 0.52]] };
  },
};
export const COVER = 1.2; // how far a feed cover opens (rad)
// Which way it turns to open: up, whichever end its hinge is at (the MG 42's in
// front, the M1919's behind).
export function coverTurn(cover) {
  return (cover.userData.turn ??= (() => {
    cover.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(cover.matrixWorld).invert(),
      box = new THREE.Box3();
    cover.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.computeBoundingBox();
      box.union(new THREE.Box3().copy(o.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)));
    });
    return box.min.z + box.max.z < 0 ? 1 : -1;
  })());
}
const CRANE = V(-0.036, -0.012, 0); // where a cylinder swung out to the side ends up (m)

// ---------------------------------------------------------------------------
const _A = xf(),
  _Z = xf(),
  _G = xf(),
  _pa = V(0, 0, 0),
  _pz = V(0, 0, 0),
  _p0 = V(0, 0, 0),
  _p1 = V(0, 0, 0),
  _m = V(0, 0, 0);
const PALM = { 1: gripCenter(1, 0.015), [-1]: gripCenter(-1, 0.015) };

// The gun while he loads it: where it is held for that, in the model's space.
export function loadHold(arms, L, out) {
  const { info, crouch } = { info: arms.info, crouch: arms.anim.info.crouch };
  const prone = arms.anim.info.prone,
    K = HOLDS[L.hold];
  const F = arms._workFrame();
  const h = (k) => lerp(lerp(K[0][k], K[1][k], crouch), K[2][k], prone);
  out.q.setFromAxisAngle(AY, arms.chestYaw() + h('turn')).multiply(qAxis(_q, AX, h('rise'))).multiply(qAxis(_q, AZ, h('roll')));
  if (prone > 0 && arms.anim.slope.on) out.q.premultiply(arms.anim.slope.q); // (along the ground he lies on)
  _v.set(h('x'), h('y'), h('z')).applyQuaternion(F.q).add(F.p);
  return out.placeAnchor(info.anchors.gripR, _v);
}

// A place on the way, as it is now, in the gun's space: the hand in out, its
// share of lying just so (1) or bending with the forearm (0) returned.
function placeAt(arms, L, side, place, t, G, out) {
  if (typeof place === 'function') {
    const H = place(t);
    out.q.copy(H.q);
    out.p.copy(H.p);
    return 1;
  }
  if (typeof place !== 'string') {
    out.q.copy(place.q);
    out.p.copy(place.p);
    return 1;
  }
  let fix = 1;
  if (place === 'grip') {
    const H = side > 0 ? arms._gripHand(G) : arms._reachGrip(G, arms._loadGrip || (arms._loadGrip = arms.newXf()));
    out.q.copy(H.q);
    out.p.copy(H.p);
  } else {
    // At his pouch: the palm there, the fingers whichever way the forearm has them.
    const { crouch, prone } = arms.anim.info,
      mp = arms.anim.mp,
      P = POUCH[L.pouch || 'belt'];
    const F = arms._workFrame();
    _v2.lerpVectors(P[0], P[1], crouch);
    _v2.x *= side;
    _v2.applyQuaternion(mp.q[B.hips]).add(mp.p[B.hips]);
    // (Clear of a knee that is up, what he holds and all.)
    if (crouch > 0 && L.wide) {
      const a = mp.p[side > 0 ? B.thighR : B.thighL],
        d = _p0.copy(mp.p[side > 0 ? B.shinR : B.shinL]).sub(a);
      const k = clamp(_p1.copy(_v2).sub(a).dot(d) / d.lengthSq(), 0, 1);
      _p1.copy(_v2).sub(a).addScaledVector(d, -k);
      // (Up and out, never down past it.)
      _p1.y = Math.max(_p1.y, 0.02);
      const far = _p1.length();
      if (far < L.wide) _v2.addScaledVector(_p1, ((L.wide / far - 1) * crouch));
    }
    if (prone > 0) _v2.lerp(_v.copy(P[2]).setX(side * P[2].x).applyQuaternion(F.q).add(F.p), prone);
    out.q.copy(mp.q[side > 0 ? B.handR : B.handL]);
    out.p.copy(_v2).sub(_v.copy(PALM[side]).applyQuaternion(out.q));
    fix = 0;
  }
  // (Into the gun's space.)
  _q2.copy(G.q).invert();
  out.p.sub(G.p).applyQuaternion(_q2);
  out.q.premultiply(_q2);
  return fix;
}
const palmOf = (side, H, out) => out.copy(PALM[side]).applyQuaternion(H.q).add(H.p);

// Where the working hand is to be at t (model space): the hand in out.q and
// out.p, its palm in out.palm, out.fix as placeAt gives it, out.grip its fingers.
export function loadHand(arms, L, t, G, out) {
  const ks = L.path,
    side = -L.keep;
  let i = 0;
  while (i < ks.length - 2 && t > ks[i + 1][0]) i++;
  const K0 = ks[i],
    K1 = ks[i + 1];
  const h = K1[0] - K0[0],
    u = clamp((t - K0[0]) / h, 0, 1),
    f = u * u * (3 - 2 * u);
  let fix = placeAt(arms, L, side, K0[1], t, G, _A);
  if (K0[1] === K1[1]) {
    out.q.copy(_A.q);
    palmOf(side, _A, out.palm);
  } else {
    const fz = placeAt(arms, L, side, K1[1], t, G, _Z);
    palmOf(side, _A, _pa);
    palmOf(side, _Z, _pz);
    // (It goes by a place on the way at the pace it has there, and stops at the others.)
    const u2 = u * u,
      u3 = u2 * u;
    out.palm.copy(_pa).multiplyScalar(2 * u3 - 3 * u2 + 1).addScaledVector(_pz, 3 * u2 - 2 * u3);
    if (K0[3] && i > 0) {
      placeAt(arms, L, side, ks[i - 1][1], t, G, _G);
      _m.copy(_pz).sub(palmOf(side, _G, _p0)).multiplyScalar(h / (K1[0] - ks[i - 1][0]));
      out.palm.addScaledVector(_m, u3 - 2 * u2 + u);
    }
    if (K1[3] && i < ks.length - 2) {
      placeAt(arms, L, side, ks[i + 2][1], t, G, _G);
      _m.copy(palmOf(side, _G, _p1)).sub(_pa).multiplyScalar(h / (ks[i + 2][0] - K0[0]));
      out.palm.addScaledVector(_m, u3 - u2);
    }
    out.q.copy(_A.q).slerp(_Z.q, f);
    // (On its way anywhere it is easier, and lines up over the last of it.)
    fix = lerp(fix, fz, f);
    if (K0[1] === 'grip' || K1[1] === 'grip') fix *= 1 - 0.6 * Math.sin(Math.PI * u) * Math.min(1, _pa.distanceTo(_pz) / 0.15);
  }
  out.fix = fix;
  const g0 = K0[2] || OPEN,
    g1 = K1[2] || OPEN;
  out.grip = u < 0.45 ? g0 : g1;
  if (g0 !== g1 && g0.length > 4 && g1.length > 4) {
    // (From one fitted hold to another by degrees.)
    out.grip = out.between ||= new Float32Array(g0.length);
    for (let k = 0; k < g0.length; k++) out.grip[k] = lerp(g0[k], g1[k], f);
  }
  out.near = K0[1] === 'grip' ? 1 - f : K1[1] === 'grip' ? f : 0; // (how near its usual hold it is)
  out.q.premultiply(G.q);
  out.palm.applyQuaternion(G.q).add(G.p);
  out.p.copy(out.palm).sub(_v.copy(PALM[side]).applyQuaternion(out.q));
  return out;
}

// The parts of the gun at t: H the working hand as it is, G the gun (model space).
// (W: where that hand was meant to be.)
export function loadParts(info, L, t, G, H, W) {
  const { rest, parts } = info;
  info.apart = true;
  for (const n of Object.keys(rest)) {
    const o = parts[n];
    o.position.copy(rest[n].p);
    o.quaternion.copy(rest[n].q);
    if (n !== 'rocket' && n !== 'warhead') o.visible = true;
  }
  for (const [n, from, to, at, line0, line1] of L.carry || []) {
    if (t < from || t > to || !parts[n]) continue;
    // (As it lay in the gun with the hand at its place there, so it lies in the hand now.)
    const o = parts[n],
      r = rest[n];
    if (!at) {
      o.position.z += L.slide;
      continue;
    }
    _q.copy(at.q).invert();
    o.position.copy(r.p).sub(at.p).applyQuaternion(_q).applyQuaternion(H.q).add(H.p);
    o.quaternion.copy(H.q).multiply(_q).multiply(r.q);
    _q.copy(G.q).invert();
    o.position.sub(G.p).applyQuaternion(_q);
    o.quaternion.premultiply(_q);
    if (line1) {
      const k = smooth(line0, line1, t),
        z = _v.copy(W.palm).sub(G.p).applyQuaternion(_q).z - palmOf(-L.keep, at, _v2).z;
      o.position.lerp(_v.copy(r.p).setZ(r.p.z + z), k);
      o.quaternion.slerp(r.q, k);
    }
  }
  for (const [n, from, to] of L.gone || []) if (parts[n]) parts[n].visible = !(t >= from && t < to);
  if (L.openAt && parts.cover) parts.cover.quaternion.multiply(qAxis(_q, AX, coverTurn(parts.cover) * COVER * L.openAt(t)));
  if (parts.cylinder) {
    if (L.outAt) parts.cylinder.position.addScaledVector(CRANE, L.outAt(t));
    if (L.spinAt) parts.cylinder.quaternion.multiply(qAxis(_q, AZ, L.spinAt(t)));
  }
}

// The clip, the rounds or the half moons that go into this gun, for a man near
// enough for them to be seen: made once for all the guns of a kind (mats: the
// guns' materials) and given to the gun, which others of its kind share it with.
// Returns what there is to draw, or null.
const kits = new WeakMap();
export function looseKit(gun, mats) {
  const g = gun.root || gun,
    { parts, anchors: a, meta } = g.userData;
  let known = kits.get(mats);
  if (!known) kits.set(mats, (known = new Map()));
  let L = known.get(g.name);
  if (L === undefined) {
    const H = HOLDS_FP[g.name] || {};
    const feed = parts.rocket || parts.clip ? null : parts.cylinder ? (meta.cylinderSeal ? 'gate' : 'moon') : H.shell || H.clip ? 'stripper' : null;
    L = feed && looseFor({ model: g.name, feed: H.shell ? 'single' : feed, type: H.shell ? 'atRifle' : '', clipsBlocked: !!H.roundSide && !H.round }, { root: g, parts, anchors: a, meta }, mats, { lod: 1 });
    known.set(g.name, L);
  }
  g.loose = L;
  return L?.root || null;
}
// They are where his hand has them, or lie in the gun, at t (after loadParts).
// Of L.play: { n: which, from, to: when, at: the hand's place in the gun at which
// the thing is in its own (none: it is there now), line: from when to when it
// comes into line with that and only slides there, put: moves it from there, turn: it is
// turned by that much about the line of the barrel }.
export function showLoose(info, L, t, G, H, W) {
  const kit = info.gun.loose;
  if (!kit || !L.play) return;
  if (!info.loose) {
    const root = kit.root.clone();
    info.loose = { root, items: Object.fromEntries(root.children.map((o) => [o.name, o])) };
    info.gun.add(root);
  }
  const { root, items } = info.loose;
  root.visible = false;
  for (const n in items) items[n].visible = false;
  for (const { n, from, to, at, line, put, turn = 0 } of L.play) {
    const o = items[n];
    if (t < from || t >= to || !o) continue;
    const home = kit.items[n].userData.home;
    root.visible = o.visible = true;
    o.position.copy(home);
    qAxis(o.quaternion, AZ, turn);
    o.scale.set(1, 1, 1);
    if (at) {
      // (In his hand as it lies there with the hand at its place.)
      _q.copy(at.q).invert();
      o.position.sub(at.p).applyQuaternion(_q).applyQuaternion(H.q).add(H.p);
      o.quaternion.premultiply(_q).premultiply(H.q);
      _q.copy(G.q).invert();
      o.position.sub(G.p).applyQuaternion(_q);
      o.quaternion.premultiply(_q);
      const k = smooth(line[0], line[1], t);
      _v.copy(W.palm).sub(G.p).applyQuaternion(_q).sub(palmOf(-L.keep, at, _v2)).add(home);
      o.position.lerp(_v, k);
      o.quaternion.slerp(qAxis(_q, AZ, turn), k);
    }
    put?.(o, t);
  }
}
export function hideLoose(info) {
  if (info?.loose) info.loose.root.visible = false;
}
// Everything back where it belongs, once he is done or has stopped.
export function restParts(info) {
  hideLoose(info);
  if (!info?.apart) return;
  info.apart = false;
  for (const n of Object.keys(info.rest)) {
    const o = info.parts[n];
    o.position.copy(info.rest[n].p);
    o.quaternion.copy(info.rest[n].q);
    if (n !== 'rocket' && n !== 'warhead') o.visible = true;
  }
}
