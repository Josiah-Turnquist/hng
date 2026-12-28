// How a man sits in each seat of the cars and the lorry: where his hips are, his
// feet and knees, what his hands hold and where his gun rests. (Bicycles and
// motorcycles have their own: bike.js riderPose.) Only how he is drawn, and his
// hit zones, which follow the drawn body: the game's own point for the seat
// (Vehicle.seatPos), from which he gets out and by which the camera follows the
// vehicle, is another matter and stays where it is.
//
// The soldier's view (game/soldierView.js) keeps a Sitting for each man, tells it
// the vehicle and the seat, and gives it to his model as st.sit; the soldier's
// pose (actors/soldierAnim.js) then asks it for his body and his arms.
import * as THREE from 'three';
import { B, BIND, LEN, PALM_X, FINGER_BONES, Pose, solveTwoBone, setModelRotation, quatFromAxes, poseHand, gripCenter } from '../actors/soldierRig.js';
import { Xf, handFromGun } from '../actors/soldierArms.js';
import { WHEEL_LOCK } from './wheeled.js';
import { SEAT_GUNS, SLUNG_GUNS } from './seatGuns.js';

const ANKLE = BIND[B.footR].y;

// Each car: wheel, the radius of its steering wheel (m); at, where the hands are
// on it, if not at ten to two (rad from the top). Each seat (m and rad; places
// in the vehicle's space: x right, y up, -z ahead):
//   hip    the middle between his hip joints
//   turn   the way he faces (0 ahead, + to the left)
//   leans  a gun that stands leans back to him so far at the most (rad)
//   lean   the pelvis tipped back; bend: the back curled forward again, twice this
//   foot   [each foot out from the middle, the floor under them (y), how far ahead
//          of the hips the ankles are, the toes up]
//   knee   how far the knees fall outward (0 straight up .. 1)
//   elbow  how far out his elbows are (0.55 if not given; on a bench there is no room)
//   hands  [left, right]: 'wheel' | 'knee' | 'gun' | a handle [x, y, z, ax, ay, az, r]
//          (a: along it, toward the thumb)
//   guns   where each length of gun rests, in his own space (from his hips, facing -z):
//          { short, long, huge }.
//          short, on his lap: [the shooting hand's grip x, y, z, the barrel's turn
//            to the left, its rise, its roll]
//          else stood on its butt: [the end of the butt x, y, z, the barrel
//            leaning to the right, leaning back, the gun's turn about its length]
//          A gun that would reach into something so rests in a way of its own
//          (vehicles/seatGuns.js, worked out by tools/fit_seats.mjs).
export const CAR_SEATS = {
  willys_mb: {
    wheel: 0.204,
    at: 1.7,
    seats: [
      { hip: [-0.318, 0.764, 0.31], lean: 0.081, bend: 0.06, foot: [0.13, 0.468, 0.602, 0.364], knee: 0.5, hands: ['wheel', 'wheel'],
        guns: { short: [0.739, 0.225, -0.75, -1.526, 0, 0.026], long: [-0.302, 0.222, -0.83, 1.474, 0, 0.046], huge: [0.3, -0.25, 0.1, 0, 0.172, 0] } },
      { hip: [0.342, 0.77, 0.294], lean: 0.2, bend: 0.11, leans: 0.14, foot: [0.11, 0.488, 0.58, 0], knee: 0.3, hands: ['knee', 'gun'],
        guns: { short: [0.051, 0.241, -0.233, 0.511, 0.38, -0.12], long: [-0.019, -0.238, -0.522, 0.12, -0.2, 0.336], huge: [-0.029, -0.262, -0.454, 0, 0.072, 0] } },
      { hip: [-0.32, 0.845, 1.06], lean: 0.2, bend: 0.11, leans: 0.14, foot: [0.12, 0.488, 0.423, 0], knee: 0.14, elbow: 0.3, hands: ['gun', 'knee'],
        guns: { short: [0.059, 0.322, -0.318, 0.759, 0.663, -0.066], long: [-0.005, -0.184, -0.3, 0.112, -0.4, -0.101], huge: [0.018, -0.22, -0.282, -0.12, -0.4, 0.043] } },
      { hip: [0.31, 0.833, 1.092], lean: 0.2, bend: 0.11, leans: 0.14, foot: [0.12, 0.488, 0.4, 0], knee: 0.193, elbow: 0.3, hands: ['knee', 'gun'],
        guns: { short: [0.041, 0.271, -0.341, 0.83, 0.431, -0.379], long: [0.024, -0.023, -0.55, 0.163, -0.008, 0.132], huge: [0.012, -0.297, -0.425, -0.048, -0.2, -0.072] } },
    ],
  },
  kubelwagen: {
    wheel: 0.2,
    seats: [
      { hip: [-0.33, 0.76, 0.15], lean: 0.2, bend: 0.06, foot: [0.14, 0.47, 0.52, 0.54], knee: 0.52, hands: ['wheel', 'wheel'],
        guns: { short: [0.74, 0.228, -0.65, -1.5, 0.043, -0.12], long: [-0.218, 0.209, -0.652, 1.5, 0, 0], huge: [0.8, 0.268, -0.75, -1.5, 0, 0] } },
      { hip: [0.33, 0.76, 0.13], lean: 0.2, bend: 0.11, leans: 0.14, foot: [0.13, 0.47, 0.5, 0], knee: 0.3, hands: ['knee', 'gun'],
        guns: { short: [0.119, 0.25, -0.181, 0.348, 0.615, 0.075], long: [0.011, -0.28, -0.54, -0.043, -0.2, 0.24], huge: [0, -0.28, -0.4, 0, 0, -0.12] } },
      { hip: [-0.35, 0.895, 0.84], lean: 0.2, bend: 0.11, leans: 0.14, foot: [0.12, 0.47, 0.36, 0], knee: 0.2, elbow: 0.3, hands: ['gun', 'knee'],
        guns: { short: [0.072, 0.24, -0.18, 0.684, 0.658, 0.2], long: [-0.351, -0.34, -0.319, 0.043, 0.072, -0.072], huge: [-0.298, -0.298, -0.3, -0.12, 0, 0] } },
      { hip: [0.28, 0.895, 0.84], lean: 0.2, bend: 0.11, leans: 0.14, foot: [0.127, 0.47, 0.36, 0], knee: 0.2, elbow: 0.3, hands: ['knee', 'gun'],
        guns: { short: [0.101, 0.209, -0.162, 0.42, 0.572, 0.032], long: [0, -0.25, -0.364, 0.24, -0.077, 0.475], huge: [0, -0.298, -0.394, 0, 0.12, 0] } },
    ],
  },
  gaz67: {
    wheel: 0.2,
    seats: [
      { hip: [-0.31, 0.785, 0.215], lean: 0.18, bend: 0.046, foot: [0.12, 0.518, 0.42, 0.596], knee: 0.5, hands: ['wheel', 'wheel'],
        guns: { short: [-0.218, 0.333, -0.722, 1.52, 0, 0], long: [-0.267, 0.315, -0.71, 1.52, 0, 0], huge: [-0.14, 0.3, -0.74, 1.457, 0.115, 0] } },
      { hip: [0.34, 0.741, 0.21], lean: 0.2, bend: 0.06, foot: [0.105, 0.518, 0.41, 0], knee: 0.3, hands: ['knee', 'gun'],
        guns: { short: [0.048, 0.377, -0.288, 0.948, 0.5, 0.114], long: [0, -0.292, -0.45, 0, -0.2, 0.192], huge: [0, -0.358, -0.48, 0, -0.037, 0.12] } },
      { hip: [-0.33, 0.851, 0.96], lean: 0.28, bend: 0.08, foot: [0.12, 0.51, 0.28, 0], knee: 0.2, elbow: 0.6, hands: ['gun', 'knee'],
        guns: { short: [0.042, 0.227, -0.173, 0.588, 0.457, 0.094], long: [0.057, 0.03, -0.428, 0.05, -0.2, 0.312], huge: [0, -0.34, -0.43, 0, 0, 0] } },
      { hip: [0.33, 0.831, 1.02], lean: 0.28, bend: 0.08, foot: [0.12, 0.51, 0.394, 0], knee: 0.2, elbow: 0.35, hands: ['knee', 'gun'],
        guns: { short: [0.079, 0.262, -0.175, 0.468, 0.62, 0.195], long: [0.03, -0.01, -0.48, 0.12, -0.2, 0.36], huge: [0, -0.25, -0.45, 0, -0.037, 0.043] } },
    ],
  },
  opel_blitz: {
    wheel: 0.23,
    at: 1.45, // (the windshield is close behind the top of it)
    seats: [
      // (Low in it, the cab's roof being close above their helmets.)
      { hip: [-0.45, 1.366, -0.52], lean: 0.4, bend: -0.105, foot: [0.15, 0.95, 0.15, 0.6], knee: 0.1, hands: ['wheel', 'wheel'],
        guns: { short: [0.33, -0.25, -0.3, 0, 0.5, 1.5], long: [-0.3, -0.2, 0.04, -0.043, -0.5, 0.12], huge: [0.33, -0.22, -0.3, 0, 0.5, 1.5] } },
      { hip: [0.45, 1.367, -0.521], lean: 0.375, bend: -0.14, foot: [0.13, 0.95, 0.17, 0.175], knee: 0.237, onKnee: 0.68, hands: ['knee', 'gun'],
        guns: { short: [0.13, 0.2, -0.34, 1.372, 0.5, -0.12], long: [0.03, -0.239, -0.3, 0, -0.4, 0], huge: [0, -0.24, -0.3, 0, -0.4, 0] } },
      // The benches: six men down each side, 47 cm apart.
      ...Array.from({ length: 12 }, (_, i) => ({ hip: [i < 6 ? -0.81 : 0.81, 1.71, 0.437 + (i % 6) * 0.47], turn: i < 6 ? -Math.PI / 2 : Math.PI / 2, lean: 0.02, bend: 0.038, foot: [0.1, 1.17, 0.4, 0], knee: 0.1, elbow: 0.054, hands: ['knee', 'gun'],
        guns: { short: [0.071, 0.196, -0.336, 0.588, 0.543, -0.083], long: [0, -0.291, -0.322, 0, -0.072, -0.12], huge: [0, -0.28, -0.31, 0, 0, -0.043] } })),
    ],
  },
};

// Over the side of an open car, in or out: how far out it is (m), how high that side is beside each seat
// (m), how far he bends in over it (rad), and, where the canvas leaves only one
// opening, how far back that is (z, the way he goes) and how long it takes (s).
const OVER = {
  willys_mb: { side: 0.785, tops: [0.76, 0.76, 0.94, 0.94], bends: [0.35, 0.35, 0.35, 0.35] },
  kubelwagen: { side: 0.8, tops: [0.98, 0.98, 0.98, 0.98], bends: [0.35, 0.35, 0.35, 0.35] },
  gaz67: { side: 0.72, tops: [0.76, 0.76, 0.76, 0.76], bends: [0.5, 0.5, 0.85, 0.85], door: 0.1, roof: true, long: 0.8 },
  // (The men on the lorry's benches: over the boards of its bed, whose top is 1.7 m up.)
  opel_blitz: { side: 1.3, tops: [0, 0, ...Array(12).fill(1.75)], bends: Array(14).fill(0.3), slow: true, long: 0.85 },
};
// Off a saddle and on: he comes up from it (rise, m) and his far leg swings back over
// it (swing: that thigh out, down and back, and the knee bent, rad). And over the edge of a sidecar's boat.
const SADDLE = { side: 0.25, half: 0.45, rise: 0.1, bends: [-0.15, -0.15, -0.15], swing: [0.7, 0.35, 0.5, 0.6], long: 0.64 };
const BESIDE_BOAT = { ...SADDLE, rise: 0.12, swing: [0.88, 0.2, 0.4, 0.9], long: 0.77 }; // (he stands further off: the outfit is wider)
const BOAT = { wla_sidecar: [1.1, 1.05], r75_sidecar: [1.12, 1.05], m72_sidecar: [1.06, 1.05] };
for (const id in BOAT) BOAT[id] = { side: BOAT[id][0], tops: [0, BOAT[id][1]], bends: [0, 0.1], slow: true, long: 0.8, floor: [0.37, 0.92, -0.15, BOAT[id][0] - 0.28] };
export function wayOver(v, seat) {
  const id = v?.def.id ?? v?.model?.id;
  if (v?.isBike) return v.seats[seat]?.style === 'sidecar' ? BOAT[id] || null : BOAT[id] ? BESIDE_BOAT : SADDLE;
  return OVER[id]?.tops[seat] ? OVER[id] : null;
}

// Two meters of gun do not go into the lorry's cab, whichever way it is turned: it
// lies in the back, on the floor between the benches.
const STOWED = { ptrd41: [1, -0.45, 0.01, 3, 0, -1.5, 0] };
export const stowed = (id, seat, gun) => (id === 'opel_blitz' && seat === 1 && STOWED[gun]) || null;

// A gun's own way of resting in a seat (null: as its length has it): whether it
// stands on its butt (1) or lies on his lap (0), and the six numbers as in `guns`.
export const gunIn = (id, seat, gun) => stowed(id, seat, gun) || SEAT_GUNS[id === 'opel_blitz' && seat > 1 ? 'opel_blitz bench' : `${id} ${seat}`]?.[gun] || null;
// And on the back of a rider (how: his entry of bikeDefs.js RIDERS): the six of
// its `sling`.
export const gunOnBack = (how, gun) => SLUNG_GUNS[how]?.[gun] || null;

const RIM = 0.0125, // half as thick as a steering wheel's rim is (m)
  AT = 1.05; // the hands on it at ten to two (rad from the top)

const _v = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _x = new THREE.Vector3(),
  _y = new THREE.Vector3(),
  _z = new THREE.Vector3(),
  _c = new THREE.Vector3(),
  _a = new THREE.Vector3(),
  _u = new THREE.Vector3(),
  _p = new THREE.Vector3(),
  _e = new THREE.Vector3(),
  _g = new THREE.Vector3();
const _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _qt = new THREE.Quaternion();
const AX = new THREE.Vector3(1, 0, 0),
  AY = new THREE.Vector3(0, 1, 0),
  AZ = new THREE.Vector3(0, 0, 1);
const G = new Xf(),
  H = [new Xf(), new Xf()];
const NO_GUN = {};
const smooth = (t) => t * t * (3 - 2 * t);

// The way a seat faces against the vehicle's front (rad, + to the left).
export const seatTurn = (v, seat) => CAR_SEATS[v.def.id ?? v.model?.id]?.seats[seat]?.turn || 0;

// In a car each man watches his own side of the road, those behind the more
// (rad, + to the left): four men all looking dead ahead were four dolls.
export function watchSide(v, seat) {
  const S = CAR_SEATS[v.def.id ?? v.model?.id]?.seats[seat];
  return !S || S.turn ? 0 : -Math.sign(S.hip[0]) * (seat > 1 ? 0.45 : 0.15);
}

// The fingers of a hand closed so far, worked out once: [index, thumb ...] turns.
const closed = new Map();
const bonesOf = [-1, 1].map((s) => Object.values(FINGER_BONES[s]).flat());
let _hand = null;
export function fingers(side, curl, index, thumb, wrap) {
  const key = `${side},${curl},${index},${thumb},${wrap.toFixed(3)}`;
  let F = closed.get(key);
  if (!F) {
    _hand ??= new Pose();
    poseHand(_hand, side, curl, index, thumb, 0, wrap);
    closed.set(key, (F = bonesOf[side > 0 ? 1 : 0].map((b) => _hand.q[b].clone())));
  }
  return F;
}

// What is known of a gun, worked out once: how long it is, and where a hand
// holds it when it stands between his knees.
const known = new WeakMap();
function gunRest(info) {
  let r = known.get(info);
  if (r) return r;
  const a = info.anchors;
  const butt = a.shoulder || a.gripR;
  const len = butt.z - a.muzzle.z;
  const kind = len < 1 ? 'short' : len < 1.3 ? 'long' : 'huge';
  // (A machine gun is held by its barrel jacket, not by the butt as in shooting.)
  const at = a.gripL && a.gripL.z < -0.1 && info.leftGrip !== 'vertical' ? a.gripL.clone() : new THREE.Vector3(0, 0, -0.3);
  known.set(info, (r = { kind, butt, at, r: Math.min(0.03, info.leftGrip === 'fore' && a.gripL?.z < -0.1 ? info.foreRadius : 0.024) }));
  return r;
}

export class Sitting {
  constructor() {
    this.at = new THREE.Vector3(); // his hips, and the way he is turned, in the world
    this.q = new THREE.Quaternion();
    this.S = null;
    this.k = 1; // his hands where the seat has them (0: busy with something)
    this.busy = false;
    this.arms = null;
    this.wheel = { hub: new THREE.Vector3(), up: new THREE.Vector3(), r: 0, at: AT, turn: 0 };
    this._left = false;
    // What does not change while he sits there, worked out once: his hips and
    // legs, and where each hand is that holds his gun or lies on his knee.
    this._legs = null;
    this._legsOf = null;
    this._hands = [new Xf(), new Xf()];
    this._handsOf = [null, null];
    this.gun = null; // which gun he has with him (its model)
    this._gunOf = this._own = null;
    this._fingers = [null, null];
  }

  // His gun is not with him but on the floor behind, on its own legs.
  get laid() {
    return !!this._own && this._own === STOWED[this.gun];
  }

  // Sat in a seat of a vehicle, for this frame. False: nothing known of it.
  take(v, seat) {
    const C = CAR_SEATS[v.def.id ?? v.model.id];
    const S = C?.seats[seat];
    if (!S) return false;
    if (S !== this.S || this.gun !== this._gunOf) {
      this._gunOf = this.gun;
      this._own = this.gun && gunIn(v.def.id ?? v.model.id, seat, this.gun);
      this._handsOf[0] = this._handsOf[1] = null;
    }
    if (S !== this.S) this._legsOf = this._handsOf[0] = this._handsOf[1] = null;
    this.S = S;
    const root = v.model.root;
    this.q.copy(root.quaternion);
    this.at.set(S.hip[0], S.hip[1], S.hip[2]).applyQuaternion(this.q).add(root.position);
    if (S.turn) this.q.multiply(_q.setFromAxisAngle(AY, S.turn));
    if (S.hands[0] === 'wheel') {
      const W = this.wheel,
        h = v.model.anchors.steeringHub,
        c = v.model.meta.steeringAxis;
      W.hub.set(h.x - S.hip[0], h.y - S.hip[1], h.z - S.hip[2]);
      W.up.set(0, c[2], -c[1]);
      W.r = C.wheel;
      W.at = C.at ?? AT;
      W.turn = (v.steer || 0) * WHEEL_LOCK;
    }
    return true;
  }

  // His hips, back and legs.
  body(anim, pose) {
    const S = this.S,
      mp = anim.mp,
      own = anim.own();
    pose.reset();
    const hq = pose.q[B.hips].setFromAxisAngle(AX, S.lean);
    pose.hips.set(0, BIND[0].y - BIND[B.thighR].y, 0).applyQuaternion(hq);
    pose.q[B.spine].setFromAxisAngle(AX, -S.bend - 0.02 * own[4]);
    pose.q[B.chest].setFromAxisAngle(AX, -S.bend + Math.sin(anim.time * 1.6) * 0.008);
    if (this._legsOf === S) {
      for (let b = B.thighL; b <= B.footR; b++) pose.q[b].copy(this._legs[b - B.thighL]);
      mp.fk(pose);
      return;
    }
    mp.fk(pose);
    const [out, floor, ahead, toe] = S.foot;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      // (Toes up: the heel stays on the floor.)
      const t = anim.ankleT[i].set(side * out, floor - S.hip[1] + ANKLE * Math.cos(toe) + 0.05 * Math.sin(toe), -ahead);
      anim.kneePole[i].set(side * (S.knee + 0.05 * own[i]), 1, -0.6);
      anim.footQ[i].setFromAxisAngle(AY, -side * (0.12 + 0.05 * own[i])).multiply(_q.setFromAxisAngle(AX, toe));
      const th = i ? B.thighR : B.thighL;
      solveTwoBone(pose, mp, th, th + 1, t, anim.kneePole[i]);
      setModelRotation(pose, mp, th + 2, anim.footQ[i]);
    }
    mp.fk(pose, B.thighL, B.footR);
    this._legs = pose.q.slice(B.thighL, B.footR + 1).map((q) => q.clone());
    this._legsOf = S;
  }

  // His arms and his gun, after the soldier's own arms have done their part
  // (which holds for his hands if they are busy, as with a bandage: his gun
  // stays where it stands or lies).
  armsTo(anim, pose, seated) {
    const arms = this.arms,
      S = this.S;
    this.k += Math.max(-1, Math.min(1, (this.busy ? 0 : 1) - this.k)) * (1 - Math.exp(-9 * (anim.dtNow || 0)));
    if (this.k > 0.995) this.k = 1;
    const k = smooth(Math.min(1, this.k * seated));
    const info = arms.info;
    const rest = info && gunRest(info);
    const own = this._own;
    const onLap = (own ? !own[0] : rest?.kind === 'short') && S.hands[0] !== 'wheel';
    const lap = onLap && arms.qHGcur && info.qLG;
    if (rest) {
      const P = own || S.guns[rest.kind],
        o = own ? 1 : 0;
      if (onLap) G.q.setFromAxisAngle(AY, P[o + 3]).multiply(_q.setFromAxisAngle(AX, P[o + 4]));
      else G.q.setFromAxisAngle(AZ, -P[o + 3]).multiply(_q.setFromAxisAngle(AX, Math.PI / 2 + P[o + 4]));
      G.q.multiply(_q.setFromAxisAngle(AZ, P[o + 5]));
      // (One that stands leans back to him as far as it takes to hold it with a bent
      // arm, but no more than a little: it stood at arm's length.)
      const holds = onLap ? -1 : S.hands.indexOf('gun');
      if (holds >= 0 && S.leans) {
        const a = holds ? B.upperArmR : B.upperArmL;
        G.placeAnchor(rest.butt, _v.set(P[o], P[o + 1], P[o + 2]));
        const far = anim.mp.p[a].z - G.point(rest.at, _c).z - NEAR_ARM,
          high = _c.y - _v.y;
        if (far > 0 && high > 0.2) G.q.premultiply(_q.setFromAxisAngle(AX, Math.min(S.leans, far / high)));
      }
      G.placeAnchor(onLap ? info.anchors.gripR : rest.butt, _v.set(P[o], P[o + 1], P[o + 2]));
    }
    if (k < 0.01) {
      if (!this._left) arms.fingersAt[0][4] = arms.fingersAt[1][4] = 9; // (the fingers his own again)
      this._left = true;
      this._tuck(anim, pose, seated);
      this._setGun(rest, seated);
      return;
    }
    this._left = false;
    const mp = anim.mp;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1,
        X = H[i];
      let F = null;
      const what = lap ? 'gun' : S.hands[i] === 'gun' && (!rest || own === STOWED.ptrd41) ? 'knee' : S.hands[i];
      const pole = elbowWay(side, S.elbow);
      if (lap) {
        if (i) handFromGun(G, arms.qHGcur, arms.tHGcur, X);
        else handFromGun(G, arms.qLGcur, arms.tLGcur, X);
      } else if (what !== 'wheel' && this._handsOf[i] === (rest || NO_GUN)) {
        X.copy(this._hands[i]);
        F = this._fingers[i];
      } else if (what === 'knee') {
        this._onKnee(mp, side, X);
        F = fingers(side, 0.3, 0.26, 0.2, 0);
        if (k >= 1) this._hands[i].copy(X), (this._handsOf[i] = rest || NO_GUN), (this._fingers[i] = F);
      } else {
        let r;
        if (what === 'wheel') {
          const W = this.wheel,
            f = side * W.at + W.turn;
          const s = Math.sin(f),
            c = Math.cos(f);
          _c.set(s, 0, 0).addScaledVector(W.up, c).multiplyScalar(W.r).add(W.hub);
          _a.set(-side * c, 0, 0).addScaledVector(W.up, side * s); // (up the rim)
          r = RIM;
        } else if (what === 'gun') {
          G.point(rest.at, _c);
          _a.set(0, 0, -1).applyQuaternion(G.q);
          // (Not at arm's length if he can hold it a little lower.)
          const s = _v.copy(_c).sub(mp.p[i ? B.upperArmR : B.upperArmL]),
            up = s.dot(_a),
            off = s.lengthSq() - up * up,
            most = Math.sqrt(Math.max(0, NEAR_ARM * NEAR_ARM - off));
          if (S.leans && up > most) _c.addScaledVector(_a, -Math.min(up - most, LOWER));
          r = rest.r;
        } else {
          _c.set(what[0], what[1], what[2]).sub(_v.set(S.hip[0], S.hip[1], S.hip[2]));
          _a.set(what[3], what[4], what[5]);
          if (S.turn) {
            _qt.setFromAxisAngle(AY, -S.turn);
            _c.applyQuaternion(_qt);
            _a.applyQuaternion(_qt);
          }
          r = what[6];
        }
        hold(mp.p[i ? B.upperArmR : B.upperArmL], side, _c, _a, r, pole, X);
        F = fingers(side, 1, 1, 0.75, r);
        if (what !== 'wheel' && k >= 1) {
          this._hands[i].copy(X);
          this._handsOf[i] = rest || NO_GUN;
          this._fingers[i] = F;
        }
      }
      if (k < 1) X.lerp(armNow(mp, i), 1 - k);
      if (F) {
        const bs = bonesOf[i];
        for (let n = 0; n < bs.length; n++) k < 1 ? pose.q[bs[n]].slerp(F[n], k) : pose.q[bs[n]].copy(F[n]);
      }
      arms.fingersAt[i][4] = F ? 9 : arms.fingersAt[i][4];
    }
    arms._clavicles(pose, H[1].p, H[0].p);
    for (let i = 0; i < 2; i++) {
      const ua = i ? B.upperArmR : B.upperArmL;
      solveTwoBone(pose, mp, ua, ua + 1, H[i].p, elbowWay(i ? 1 : -1, k < 1 ? tuck(S) + ((S.elbow ?? 0.55) - tuck(S)) * k : S.elbow));
      setModelRotation(pose, mp, ua + 2, H[i].q);
      mp.fk(pose, ua, ua + 2);
    }
    this._setGun(rest, seated);
  }

  // At work with both hands (a bandage), he keeps his elbows in: out to the side
  // they went into the man beside him, or through the side of the car.
  _tuck(anim, pose, seated) {
    const mp = anim.mp;
    for (let i = 0; i < 2; i++) {
      const ua = i ? B.upperArmR : B.upperArmL;
      const X = armNow(mp, i);
      // (Where his elbow points now, and where it hangs.)
      const to = _x.copy(X.p).sub(mp.p[ua]).normalize();
      const now = _c.copy(mp.p[ua + 1]).sub(mp.p[ua]);
      now.addScaledVector(to, -now.dot(to)).normalize();
      const way = _a.copy(elbowWay(i ? 1 : -1, tuck(this.S)));
      way.addScaledVector(to, -way.dot(to)).normalize();
      now.lerp(way, smooth(Math.min(1, seated)));
      solveTwoBone(pose, mp, ua, ua + 1, X.p, now);
      setModelRotation(pose, mp, ua + 2, X.q);
      mp.fk(pose, ua, ua + 2);
    }
  }

  _setGun(rest, seated) {
    if (!rest) return;
    const k = smooth(Math.min(1, seated));
    if (k < 1) G.lerp(this.arms.G, 1 - k);
    this.arms.G.copy(G);
    this.arms.holderOut = 'seat';
  }

  // The open hand laid on the thigh, just short of the knee.
  _onKnee(mp, side, X) {
    const t = side > 0 ? B.thighR : B.thighL;
    const h = mp.p[t],
      k = mp.p[t + 1];
    const along = _a.copy(k).sub(h).normalize();
    // Up off the thigh and a little to its outer side.
    const n = _x.set(side * 0.35, 1, 0);
    n.addScaledVector(along, -n.dot(along)).normalize();
    _c.copy(h).lerp(k, this.S.onKnee ?? 0.8).addScaledVector(n, 0.078 + PALM_X);
    _y.copy(along).negate().addScaledVector(AX, side * 0.25).addScaledVector(n, 0.12);
    X.p.copy(_c).addScaledVector(_y.normalize(), 0.083);
    if (side < 0) n.negate();
    n.addScaledVector(_y, -n.dot(_y)).normalize();
    quatFromAxes(n, _y, _z.crossVectors(n, _y), X.q);
  }
}

const NEAR_ARM = 0.42, // (m: shoulder to the place he holds)
  LOWER = 0.08; // (and so much lower down it than he would);
// How far out his elbows are then: on a lorry's bench there is hardly room for them.
const tuck = (S) => (S.turn ? -0.15 : 0.1);
// His elbows hang down beside him, a little back.
const elbowWay = (side, out = 0.55) => _p.set(side * out, -1, 0.35);

const _now = new Xf();
function armNow(mp, i) {
  const h = i ? B.handR : B.handL;
  _now.p.copy(mp.p[h]);
  _now.q.copy(mp.q[h]);
  return _now;
}

// A hand closed round a bar (c: its middle, a: along it toward the thumb, r:
// how thick), the wrist as straight as it goes on from the forearm.
function hold(shoulder, side, c, a, r, pole, X) {
  a.normalize();
  _z.copy(a).negate();
  X.p.copy(c);
  for (let n = 0; n < 2; n++) {
    // Where the elbow is, with the wrist there.
    _u.copy(X.p).sub(shoulder);
    const d = Math.min(LEN.upperArm + LEN.forearm - 0.002, Math.max(0.06, _u.length()));
    _u.normalize();
    const al = (LEN.upperArm ** 2 - LEN.forearm ** 2 + d * d) / (2 * d);
    _e.copy(pole).addScaledVector(_u, -pole.dot(_u)).normalize().multiplyScalar(Math.sqrt(Math.max(0, LEN.upperArm ** 2 - al * al))).addScaledVector(_u, al).add(shoulder);
    _y.copy(_e).sub(c);
    _y.addScaledVector(a, -_y.dot(a)).normalize();
    _x.crossVectors(_y, _z);
    quatFromAxes(_x, _y, _z, X.q);
    X.p.copy(c).sub(gripCenter(side, r, _g).applyQuaternion(X.q));
  }
}
