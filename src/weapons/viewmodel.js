// The first-person weapon: the gun model, the soldier's arms, and how they move.
//
// Aiming down the sights puts the eye exactly on the line through the gun's real
// rear and front sights (see sighting.js), so what you see through the sights is
// where the bullet goes. Recoil kicks the gun back and up from the shoulder; sway
// comes from breathing, heart rate, fatigue and stance; the gun lags behind fast
// turns depending on its weight. Reloads and bolt cycling are animated from the
// weapon's own moving parts (bolt, magazine, clip, feed cover) with the hands
// following them. A close-combat weapon (knife, bayonet, spade, bat) is held
// in the right hand alone and thrust or swung on the fire button (MELEE below).
import * as THREE from 'three';
import { buildGun, MODELS } from './models/index.js';
import { makeGunMaterials } from './models/kit.js';
import { buildDownloadedGarand, downloadedGarandState, loadDownloadedGarand } from './models/downloaded.js';
import { fitScopeToDownloadedGarand, M1C_SCOPES } from './models/optics.js';
import { looseFor, looseJob, craneOut, CRANE } from './models/rounds.js';
import { Sighting } from './sighting.js';
import { damp, clamp, approach } from '../core/math.js';
import { FirstPersonArms } from '../actors/soldierFP.js';
import { coverTurn, COVER } from '../actors/soldierReload.js';
import { Dressing, DRESS, DRESS_ARM, DRESS_CURL } from '../actors/dressingFP.js';
import { WINDUP, SWING, FOLLOW } from '../game/throwing.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const Z_NEG = new THREE.Vector3(0, 0, -1);

// Simple damped spring on a number.
class Spring {
  constructor(k = 120, d = 14) {
    this.x = 0;
    this.v = 0;
    this.k = k;
    this.d = d;
  }
  step(dt, target = 0) {
    // Sub-step so the spring stays stable even when the frame rate drops.
    const n = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = -this.k * (this.x - target) - this.d * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

// Carry when not aiming, in camera space (m, rad): hip = where the trigger sits,
// dir = [yaw left, pitch up, roll] of the gun. Low and to the right, pointing
// forward and a little up, so the barrel crosses the screen at about 30 degrees
// with the front sight just right of center near the horizon (as in Heroes &
// Generals). Guns held by a fore-end well ahead of the trigger are placed by
// the support hand instead (support), the shortest reach of the two arms.
const POSES = {
  rifle: { hip: [0.17, -0.12, -0.14], support: [0.172, -0.115, -0.501], dir: [0, 0.1, 0.06], sprint: [0.06, -0.24, -0.2] },
  smg: { hip: [0.14, -0.095, -0.225], dir: [0, 0.075, 0.06], sprint: [0.06, -0.22, -0.22] },
  lmg: { hip: [0.19, -0.16, -0.17], support: [0.172, -0.115, -0.501], dir: [0, 0.06, 0.06], sprint: [0.08, -0.3, -0.1] },
  pistol: { hip: [0.16, -0.1, -0.42], dir: [0, 0.05, 0.06], sprint: [0.12, -0.26, -0.22] },
  launcher: { hip: [0.17, -0.13, 0.04], dir: [0, 0.05, 0.06], sprint: [0.12, -0.2, 0.0] },
  grenade: { hip: [0.16, -0.2, -0.3], dir: [0.006, 0.008, 0.06], sprint: [0.12, -0.26, -0.22] },
  // Close combat (the hand round the handle, the blade or head up and
  // forward): per style, a knife held low with its point up toward the middle
  // of the view, a spade or bat raised over the right shoulder.
  stab: { hip: [0.14, -0.14, -0.36], dir: [0.3, 0.7, -0.35], sprint: [0.12, -0.3, -0.22] },
  swing: { hip: [0.19, -0.16, -0.38], dir: [0.15, 1.0, -0.3], sprint: [0.14, -0.32, -0.2] },
  // Binoculars (hip = their eyecups): in both hands low in front, tipped down
  // so their top and eyecups face the eye; aimed, up at the eyes.
  binoculars: { hip: [0.005, -0.098, -0.3], dir: [0, -0.3, 0.02], sprint: [0.06, -0.3, -0.2] },
  // A kit in the right hand by its edge, its face toward you; the wrench
  // upright like a hammer, the jaws leaning away (models/kits.js).
  kit: { hip: [0.15, -0.14, -0.36], dir: [-0.45, -0.4, 0.05], sprint: [0.14, -0.3, -0.24] },
  wrench: { hip: [0.16, -0.21, -0.4], dir: [0.1, -0.45, 0.3], sprint: [0.14, -0.3, -0.24] },
};
// What is seen where it differs from where the gun points (drawn only: shots
// leave along the poses above). Sprinting, the gun is carried low across the
// body, its barrel to the left; close against a wall it is stood up beside the
// face. grip: where the shooting hand is; turn: pitch, yaw, roll.
const CARRIED = {
  sprint: { grip: [0.17, -0.2, -0.36], turn: [0.12, 0.85, 0.35] },
  sprintSmall: { grip: [0.13, -0.17, -0.36], turn: [0.5, 0.45, 0.2] },
  sprintTube: { grip: [0.22, -0.38, -0.5], turn: [0.5, 0.5, 0.2], dip: 0.14 },
  // (One with a blast shield stays on the shoulder, the shield beside his head.)
  sprintShield: { grip: [0.2, -0.25, 0.1], turn: [0.3, 0, 0.12] },
  wall: { grip: [0.15, -0.2, -0.28], turn: [1.42, 0.15, 0.1] },
  // (A blade, a club or a tool is short: held upright in front of him.)
  wallMelee: { grip: [0.15, -0.24, -0.34], turn: [1.45, 0, 0.1] },
  wallSmall: { grip: [0.13, -0.17, -0.32], turn: [1.0, 0.1, 0.1] },
};
// Things held so low that little of them or the hands would be seen are drawn a
// little higher (m): a grenade, a kit, a gun with a drum under it.
const LIFTED = { grenade: 0.045, kit: 0.03, drum: 0.035 };
// Loading and working the bolt, the gun is brought in front of him and turned
// so that he (and the player) sees what his hands do: at: where the part being
// worked is brought to in camera space (m), turn: pitch, yaw, roll.
export const AT_WORK = {
  bolt: { at: [0.105, -0.12, -0.44], turn: [0.16, 0.3, 0.12] },
  aimedBolt: { at: [0.1, -0.15, -0.5], turn: [0.06, 0.1, 0.05] },
  clip: { at: [0.09, -0.12, -0.44], turn: [0.16, 0.3, 0.12] },
  charge: { at: [0.105, -0.12, -0.44], turn: [0.16, 0.3, 0.12] },
  // (A belt-fed gun is wide: turned further, its right side to him.)
  chargeBelt: { at: [0.06, -0.11, -0.46], turn: [0.25, -0.2, 0.75] },
  // Drawing a scope that slides in its mounts back after a shot.
  scope: { at: [0.1, -0.09, -0.46], turn: [0.06, 0.1, 0.05] },
  chargeL: { at: [0.06, -0.1, -0.44], turn: [0.2, 0.05, -0.35] },
  mag: { at: [0.07, -0.05, -0.5], turn: [0.4, 0.25, -0.55] },
  pistolMag: { at: [0.06, -0.08, -0.42], turn: [0.35, 0.3, -0.35] },
  slide: { at: [0.06, -0.12, -0.42], turn: [0.2, 0.3, -0.15] },
  cover: { at: [0.09, -0.14, -0.44], turn: [0.12, 0.3, 0.05] },
  belt: { at: [0.06, -0.14, -0.46], turn: [0.16, 0.22, -0.15] },
  // Rounds put in by hand: into a rifle or an automatic from above, a revolver
  // from behind (its right side turned to him for the gate, its left where the
  // cylinder swings out), a tube across the picture with its open end to the
  // right (time: such a long thing is not swung about in a moment).
  round: { at: [0.09, -0.12, -0.44], turn: [0.16, 0.3, 0.12] },
  roundSide: { at: [0.09, -0.12, -0.44], turn: [0.16, 0.3, 0.12] },
  // (elbow: out to the left, or that forearm would stand straight up through the picture.)
  pistolClip: { at: [0.06, -0.165, -0.44], turn: [0.2, 0.3, -0.15], elbow: [-1, -0.45] },
  pistolRound: { at: [0.06, -0.165, -0.44], turn: [0.2, 0.3, -0.15], elbow: [-1, -0.45] },
  gate: { at: [0.07, -0.09, -0.36], turn: [0.3, 0.7, 0.15] },
  crane: { at: [0.05, -0.09, -0.36], turn: [0.4, -0.1, -0.35] },
  moon: { at: [0.05, -0.09, -0.36], turn: [0.4, -0.1, -0.35] },
  rocket: { at: [0.02, -0.13, -0.52], turn: [-0.05, 1.15, 0], time: 0.42 },
  rocketPush: { at: [0.02, -0.13, -0.52], turn: [-0.05, 1.15, 0], time: 0.42 },
  shell: { at: [0.1, -0.14, -0.48], turn: [0.16, 0.3, 0.12] },
  loadBolt: { at: [0.105, -0.12, -0.44], turn: [0.16, 0.3, 0.12] },
};
const LOWER = 0.06; // to let the shooting hand down out of the picture as he aims (s)
const WORK_TIME = 0.17; // to bring it there, and back (s)
// Where he takes what he puts in from, in camera space: his pouch, and just
// below the picture (the next of a handful of rounds); a rocket, further off.
const POUCH = { pouch: [0.2, -0.42, -0.32], near: [0.19, -0.33, -0.42], rocket: [0.38, -0.5, -0.4] };
const HOLD_ON = 0.04; // (s: a step is done a moment before the next one starts; he does not let go between them)
const GUN_PACE = 0.63; // (s for each metre: at most 4 cm in a 60th of a second)
const REACH = { belt: 0.22, cover: 0.17, slide: 0.14 }; // a hand is at a part before it moves (s; else 0.12)
// At work, in camera space as THROW: a kit held low in front of the chest to
// treat yourself, or out ahead for the man in front of you; the wrench out at
// the vehicle.
const WORK = {
  self: [0.06, -0.12, -0.4, -0.7, 0.1, 0.05],
  other: [0.05, -0.15, -0.44, -0.45, 0.12, 0.05],
  wrench: [0.09, -0.15, -0.42, -0.5, 0.15, 0.4],
};
// Throwing a grenade, in camera space: [x, y, z (m), pitch, yaw, roll (rad)].
const THROW = {
  back: [0.17, -0.03, -0.25, 0.9, -0.25, 0.45], // drawn back beside the head
  out: [0.1, 0.06, -0.42, -0.6, 0.05, 0.1], // letting go, ahead and a little up
  down: [0.02, -0.45, -0.38, -1.2, 0.1, -0.2], // follow-through, out of view
};
const smooth = (x) => x * x * (3 - 2 * x);
const _zero = new THREE.Vector3();
const PUT_AWAY = 0.36; // the share of a weapon change in which the old one goes down

// A blow with a close-combat weapon (game/melee.js), in camera space like
// THROW, the handle's grip point placed and the weapon turned: a thrust drawn
// back (cock) and driven out to the middle of the view (out); a swing drawn
// back over the shoulder (raise), brought down across the view (strike, the
// moment it lands) and followed through low to the left (follow), out of view.
const MELEE = {
  stab: {
    cock: [0.18, -0.19, -0.24, 0.85, 0.2, -0.25],
    out: [0.12, -0.16, -0.5, 0.8, 0.12, -0.1],
  },
  swing: {
    raise: [0.21, 0.02, -0.28, 1.75, -0.3, -0.5],
    strike: [0.12, -0.17, -0.5, 0.6, 0.6, 0.35],
    follow: [-0.08, -0.45, -0.38, -0.6, 0.8, 0.4],
  },
};

// Set p, q to the pose a..b at u, either of them a key ([x, y, z, pitch, yaw,
// roll]) or a pose { p, q }.
const _mp = new THREE.Vector3(),
  _mq = new THREE.Quaternion();
function blend(a, b, u, p, q) {
  const ap = a.p || _v3.fromArray(a),
    aq = a.q || _q3.setFromEuler(_e.set(a[3], a[4], a[5]));
  const bp = b.p || _mp.fromArray(b),
    bq = b.q || _mq.setFromEuler(_e.set(b[3], b[4], b[5]));
  p.copy(ap).lerp(bp, u);
  q.copy(aq).slerp(bq, u);
}

// The weapon's pose (p, q) at time t into blow m, from the carry pose `carry`.
function meleePose(m, carry, p, q) {
  const { hit, period } = m.def.attack;
  const t = m.t;
  if (m.def.style === 'stab') {
    const K = MELEE.stab;
    const tc = hit * 0.45,
      tb = hit + (period - hit) * 0.3;
    if (t < tc) blend(carry, K.cock, smooth(t / tc), p, q);
    else if (t < hit) blend(K.cock, K.out, ((t - tc) / (hit - tc)) ** 2, p, q);
    else if (t < tb) blend(K.out, K.out, 0, p, q);
    else blend(K.out, carry, smooth(Math.min(1, (t - tb) / (period - tb))), p, q);
    return;
  }
  const K = MELEE.swing;
  const tr = hit * 0.55,
    tf = hit + (period - hit) * 0.3;
  if (t < tr) blend(carry, K.raise, smooth(t / tr), p, q);
  else if (t < hit) blend(K.raise, K.strike, ((t - tr) / (hit - tr)) ** 2, p, q);
  else if (t < tf) blend(K.strike, K.follow, 1 - (1 - (t - hit) / (tf - hit)) ** 2, p, q);
  else blend(K.follow, carry, smooth(Math.min(1, (t - tf) / (period - tf))), p, q);
}

// Close-combat weapons have no sights: a stand-in with the interface Sighting
// has (they are never raised to the eye).
function noSights() {
  return { kind: 'none', sightKind: 'none', eye: new THREE.Vector3(), losDir: new THREE.Vector3(0, 0, -1), eyeRelief: 1, setRangeIndex() { return this; } };
}

// Set p, q to the throwing pose a..b at u (a may be the carry pose { p, q }).
function throwPose(a, b, u, p, q) {
  const ap = a.p || _v3.fromArray(a),
    aq = a.q || _q3.setFromEuler(_e.set(a[3], a[4], a[5]));
  p.copy(ap).lerp(_v2.fromArray(b), u);
  q.copy(aq).slerp(_q2.setFromEuler(_e.set(b[3], b[4], b[5])), u);
}

// The arms, from the eye (camera space: right, up, forward; m): where each
// shoulder is, and which way its elbow bends (right, up, forward). Shoulders sit
// low and slightly behind the eye, so the upper arms stay mostly out of view
// and the forearms reach up to the gun; the left one is turned forward (est. 12
// cm ahead of the right: a bladed stance). On a long gun's fore-end (fore) the
// support shoulder is further forward (20 cm) and lower, its elbow bent back
// and out to the side and kept just below the view, so the forearm comes in
// from the lower left along the line of the hand: the wrist bends back about
// 25 degrees as it cups the wood. (With the elbow under it, the forearm came
// straight up from below the view and the wrist bent back 70, its limit.)
export const ARMS = {
  [1]: { shoulder: [0.16, -0.34, -0.02], pole: [0.3, -0.5] },
  [-1]: { shoulder: [-0.15, -0.33, 0.1], pole: [-0.3, -0.5] },
  fore: { shoulder: [-0.15, -0.44, 0.18], pole: [-0.6, -0.2, -0.6] },
};

// From the hip, shots leave the muzzle toward the center of view this far ahead
// (the shooter points the gun at what he looks at); aimed shots follow the bore.
export const HIP_CONVERGE = 25;

// What a step of a reload or of the bolt has the hands do (AT_WORK, and the
// hands fitted for it: actors/handHoldsFP.js), or null.
// (u: how far through the step, where it is two things one after the other.)
export function jobOf(step, gun, def, aiming = false, u = 0) {
  const A = gun.anchors,
    P = gun.parts;
  if (gun.loose?.steps[step]) return looseJob(gun.loose, step, u);
  const small = def.type === 'pistol';
  if (/^bolt(Up|Back|Forward|Down|Open|Close)$/.test(step)) return A.boltHandle && P.bolt ? (aiming ? 'aimedBolt' : 'bolt') : small && P.bolt ? 'slide' : null;
  if (step === 'scopeBack') return A.scopeEye ? 'scope' : null;
  if (step === 'charge' && gun.meta?.belt && A.chargingHandle?.x > 0) return 'chargeBelt';
  if (step === 'charge') return A.chargingHandle ? (A.chargingHandle.x < -0.01 ? 'chargeL' : 'charge') : small && P.bolt ? 'slide' : null;
  if (step === 'boltRelease') return A.chargingHandle && A.chargingHandle.x > 0 ? 'charge' : null;
  if (step === 'magOut' || step === 'magIn') return P.mag ? (gun.meta?.belt ? 'belt' : 'mag') : null;
  if (step === 'coverOpen' || step === 'coverClose') return P.cover ? 'cover' : null;
  if (step === 'clip' || step === 'round' || step === 'clipIn') return A.clipGuide && P.clip ? 'clip' : null;
  return null;
}
// The point of the gun that is worked at (gun space).
export function workPoint(job, gun, def, out) {
  const A = gun.anchors,
    L = gun.loose;
  if (job === 'loadBolt') return out.copy(A.boltHandle);
  if (job === 'crane') return out.copy(L.at.moon);
  if (L?.at[job] && !job.startsWith('pistol')) return out.copy(L.mouth || (/^(clip|round)/.test(job) ? A.clipGuide : L.at[job]));
  if (job === 'bolt' || job === 'aimedBolt') return out.copy(A.boltHandle);
  if (job === 'slide' || def.type === 'pistol') return out.copy(A.gripR).setY(A.gripR.y + 0.02);
  if (job === 'scope') return out.copy(A.scopeEye);
  if (job.startsWith('charge')) return out.copy(A.chargingHandle);
  if (job === 'clip') return out.copy(A.clipGuide);
  if (job === 'cover') return out.copy(A.coverHinge || gun.parts.cover.position).setZ(-0.02);
  out.copy(A.magWell || gun.parts.mag.position);
  const a = gun.meta?.magAxis;
  return a ? out.addScaledVector(_wk.fromArray(a), 0.05) : out;
}
export const HANGS = [-0.25, -1]; // which way his left elbow is while he works at a gun (right, up)
const _wk = new THREE.Vector3(),
  _wp = new THREE.Vector3();
// How the gun stands while it is worked at (camera space): p, q.
export function workPose(job, gun, def, p, q) {
  const W = AT_WORK[def.type === 'pistol' && job === 'mag' ? 'pistolMag' : job];
  if (!W) return null;
  q.setFromEuler(_e.set(...W.turn));
  p.fromArray(W.at).sub(workPoint(job, gun, def, _wp).applyQuaternion(q));
  return W;
}
// How far from where it goes what he puts in is, at his pouch and just below
// the picture (gun space), for the hand on this side.
const _pp = new THREE.Vector3(),
  _pq = new THREE.Quaternion();
export function pouchOf(job, gun, def, side) {
  const out = {};
  workPose(job, gun, def, _pp, _pq);
  _pq.invert();
  for (const k of ['pouch', 'near']) {
    const [x, y, z] = POUCH[k === 'pouch' && job === 'rocket' ? 'rocket' : k];
    out[k] = new THREE.Vector3(side > 0 ? x : x - 0.28, y, z).sub(_pp).applyQuaternion(_pq).sub(gun.loose.at[job]);
  }
  return out;
}

// Where a magazine is, u of the way out (0 in .. 1 out of the picture), from
// its place (gun space): along its own way until it is clear, then down.
function magPath(meta, u, out) {
  const [x, y, z] = meta.magAxis || [0, -1, 0];
  if (y < -0.7) return out.set(x, y, z).multiplyScalar(0.4 * u);
  // (Out to the side, or a pan lifted off the top: over to the left and down.)
  const k = 2 * u * (1 - u);
  const ex = y > 0.7 ? -0.4 : -0.2;
  return out.set((x * 0.2 + (y > 0.7 ? -0.08 : 0)) * k + ex * u * u, y * 0.22 * k - 0.42 * u * u, z * 0.2 * k + 0.08 * u * u);
}

function poseKind(def) {
  switch (def.type) {
    case 'pistol':
    case 'revolver':
      return 'pistol';
    case 'smg':
      return 'smg';
    case 'lmg':
    case 'atRifle':
      return 'lmg';
    case 'launcher':
      return 'launcher';
    case 'grenade':
      return 'grenade';
    case 'melee':
      return def.style === 'swing' ? 'swing' : 'stab';
    case 'binoculars':
      return 'binoculars';
    case 'firstaid':
    case 'medkit':
      return 'kit';
    case 'wrench':
      return 'wrench';
    default:
      return 'rifle';
  }
}

export class ViewModel {
  // look: the soldier whose sleeves and hands these are (setOutfit), if known.
  constructor(textures, faction = 'US', envMap = null, look = null) {
    this.textures = textures;
    this.mats = makeGunMaterials(textures, { firstPerson: true });
    this.scene = new THREE.Scene();
    this.scene.environment = envMap;
    this.scene.environmentIntensity = 0.4;
    this.camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.01, 30);
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    this.fill = new THREE.HemisphereLight(0xb0c4de, 0x3a3428, 0.06);
    this.scene.add(this.fill);
    this.root = new THREE.Group(); // gun + arms, placed at the camera each frame
    this.scene.add(this.root);
    this.cache = new Map();
    this.gun = null;
    this.def = null;
    this.sighting = null;
    this.garandModel = 'code'; // the M1 Garand drawn: 'code' (ours) or 'download' (models/downloaded.js)
    this.variant = 'code'; // the one drawn now
    this.faction = faction;
    this._makeArms(look || { faction });
    this._makeFlash();

    // Motion state.
    this.aim = 0; // 0 hip .. 1 aimed (eased)
    this.aimT = 0; // how far the sights have come up, in time (0 .. 1)
    this.sprint = 0;
    this.swap = 1; // 0 = lowered out of view (weapon switching), 1 = up
    this.kickBack = new Spring(260, 22);
    this.kickPitch = new Spring(160, 16);
    this.kickYaw = new Spring(160, 16);
    this.kickRoll = new Spring(140, 14);
    this.dip = new Spring(170, 17); // the gun sinks a little as he lands (m, drawn only)
    this.air = 0; // how long he has been off the ground (s)
    this.workElbow = HANGS;
    this.workK = 0; // how far the gun is brought in front of him to work on it
    this.workP = null; // where to, and how turned
    this.workQ = new THREE.Quaternion();
    this.partBack = 0; // how far back the bolt is drawn (0 .. 1)
    this.leaving = null; // the gun that is being put away
    this.riseFrom = 0; // how far through the change the new one starts to come up
    this.lagYaw = new Spring(90, 13);
    this.lagPitch = new Spring(90, 13);
    this.bobT = 0;
    this.bob = 0;
    this.reloadTilt = 0;
    this.action = null; // { name, t, dur }
    this.blocked = 0;
    this.flashT = 0;
    this.localPose = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
    this.muzzleWorld = new THREE.Vector3();
    this.boreWorld = new THREE.Vector3(0, 0, -1);
    this.sightMuzzleWorld = new THREE.Vector3(); // the muzzle and bore with the gun held still on the sight line
    this.sightBoreWorld = new THREE.Vector3(0, 0, -1);
    this.hipAim = new THREE.Quaternion(); // hip shots: bore -> point of convergence
    this.ejectWorld = new THREE.Vector3();
    this.eyeOffset = new THREE.Vector3(); // ADS eye point relative to camera (zero when aimed)
    this.visible = true;
  }

  // The arms: the player's own sleeves and hands (soldierFP.js), skinned and
  // posed from the gun's grips. setOutfit matches them to his soldier.
  _makeArms(look) {
    this.armsKey = JSON.stringify(look);
    this.fpArms = new FirstPersonArms(this.textures, look);
    this.root.add(this.fpArms.root);
    this.fpArmsGun = null;
  }

  setOutfit(look = {}) {
    const { faction = this.faction, cls = 'infantry', seed = 1, role = 'rifle', variant, camo = null } = look;
    if (JSON.stringify(look) === this.armsKey) return; // (made for him already)
    this.armsKey = JSON.stringify(look);
    this.fpArms.setOutfit({ faction, cls, seed, role, variant, camo });
  }

  _makeFlash() {
    // Muzzle flash: crossed glowing quads (very bright so the bloom picks them up).
    const tex = makeFlashTexture();
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(14, 9, 4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const g = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const q = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      q.rotation.z = (i * Math.PI) / 3;
      q.rotation.y = Math.PI / 2;
      g.add(q);
    }
    const front = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    g.add(front);
    g.visible = false;
    this.flash = g;
    this.root.add(g);
  }

  // Which model a weapon is drawn with: the downloaded M1 Garand (also as the
  // M1C, with the scope mounted on it) when it is chosen and has loaded (it
  // starts loading when first wanted), else ours.
  _variant(def) {
    if (!def || this.garandModel !== 'download') return 'code';
    if ((MODELS[def.model] ? def.model : fallbackModel(def)) !== 'm1_garand' && def.base !== 'm1_garand') return 'code';
    if (downloadedGarandState() === 'idle') loadDownloadedGarand();
    return downloadedGarandState() === 'ready' ? 'download' : 'code';
  }

  // Build (or reuse) the gun model for a weapon.
  // (Whatever his hands were at with the last one is over, also when it is the
  // same gun again: killed half way through a reload and back in, the clip or
  // round for it was still in his hand.)
  setWeapon(def, atm) {
    this.stopAction();
    const variant = this._variant(def);
    if (this.def === def && this.variant === variant) return;
    // The one he has goes down out of sight before the new one comes up.
    if (this.leaving) this.root.remove(this.leaving.gun.root);
    this.leaving = null;
    if (this.gun) {
      if (def && this.def !== def && this.swap > 0.6 && this.drawnP && this.gun.root.visible) this.leaving = { gun: this.gun, kind: this.kind, rest: this.rest, p: this.drawnP.clone(), q: this.drawnQ.clone() };
      else this.root.remove(this.gun.root);
    }
    this.workK = 0;
    this.def = def;
    this.atm = atm;
    this.variant = variant;
    if (!def) {
      this.gun = null;
      return;
    }
    // (Upgrades change the model and the sight, not the id.)
    const key = `${def.id}|${def.model}|${def.scope?.name ?? ''}|${def.irons?.ranges.length ?? ''}|${variant}`;
    let entry = this.cache.get(key);
    if (!entry) {
      const modelId = MODELS[def.model] ? def.model : fallbackModel(def);
      let gun = variant === 'download' ? buildDownloadedGarand() : buildGun(modelId, this.mats);
      // (A scope upgrade's model, `m1_garand+m84`, names the scope it carries.)
      if (variant === 'download' && def.scope) gun = fitScopeToDownloadedGarand(gun, this.mats, 0, M1C_SCOPES[modelId.split('+')[1]] ?? M1C_SCOPES.alaskan);
      gun.root.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = false;
          o.receiveShadow = false;
          o.frustumCulled = false;
        }
      });
      const sighting = def.type === 'melee' ? noSights() : new Sighting(gun, def, atm);
      // A scoped rifle whose iron sights stay usable: their own line of sight.
      const irons = def.irons ? new Sighting(gun, { ...def, sight: def.irons, scope: null }, atm) : null;
      // Remember the rest transform of every animated part.
      const rest = {};
      for (const [n, p] of Object.entries(gun.parts)) rest[n] = { p: p.position.clone(), q: p.quaternion.clone() };
      // (What he loads it with, where that is no part of the gun: hidden till then.)
      gun.loose = looseFor(def, gun, this.mats);
      if (gun.loose) gun.root.add(gun.loose.root);
      entry = { gun, sighting, irons, rest };
      this.cache.set(key, entry);
    }
    this.entry = entry;
    this.gun = entry.gun;
    this.sighting = entry.sighting;
    this.rest = entry.rest;
    this.root.add(this.gun.root);
    this.kind = poseKind(def);
    this.partBack = 0;
    // (The same model again, in other hands so to say: nothing to put away.)
    if (this.leaving?.gun === this.gun) this.leaving = null;
    this.riseFrom = this.leaving ? PUT_AWAY : 0;
    this.swap = 0;
  }

  // Aim with the iron sights (on) or the scope, where a rifle has both.
  setIrons(on) {
    this.ironsOn = !!on;
    const e = this.entry;
    if (!e) return;
    const next = on && e.irons ? e.irons : e.sighting;
    // Changing over while aiming: the head comes off one sight onto the other.
    if (next !== this.sighting) this.aimT = Math.min(this.aimT, 0.4);
    this.sighting = next;
  }

  setZero(index) {
    this.zeroIndex = index;
    if (this.sighting) this.sighting.setRangeIndex(index);
  }

  // Start a named animation step (from Weapon events): reload steps, bolt cycling.
  playStep(name, duration) {
    this.had = this.action?.name; // (what he did before it)
    this.rounds = name === 'round' && this.had === 'round' ? (this.rounds || 0) + 1 : 0;
    this.action = { name, t: 0, dur: Math.max(0.01, duration) };
  }

  stopAction() {
    this.action = null;
  }

  // Knocked by a hit (k: about 0.25 for a graze to 1.3 for a heavy hit): one
  // jerk of the gun that springs back, up to about half a rifle's recoil.
  jolt(k) {
    this.kickPitch.v += (0.4 + Math.random() * 0.3) * k;
    this.kickYaw.v += (Math.random() - 0.5) * 0.6 * k;
    this.kickRoll.v += (Math.random() - 0.5) * 0.8 * k;
  }

  // Called for every shot: physical recoil impulse (N s) drives the kick.
  shot(impulse, def, supported) {
    const k = supported ? 0.35 : 1;
    const r = def.recoil || { rise: 1, side: 0.3 };
    // Spring velocities (impulse in N s): a Kar 98k (about 13 N s) kicks the gun
    // ~5 cm back and ~3-4 degrees up, then the shooter brings it back down.
    this.kickBack.v += impulse * 0.12 * k;
    this.kickPitch.v += impulse * 0.1 * r.rise * k;
    this.kickYaw.v += (Math.random() - 0.5) * impulse * 0.06 * r.side * k;
    this.kickRoll.v += (Math.random() - 0.3) * impulse * 0.05 * k;
    this.flashT = 0.05;
    this.flash.rotation.z = Math.random() * Math.PI;
    const s = 0.12 + Math.min(0.35, impulse * 0.018);
    this.flash.scale.set(s, s, s * 1.8);
  }

  // Main per-frame update. cam = world camera (already positioned).
  // ctx: { aiming, sprinting, speed, onGround, stance, lookDelta: [dyaw, dpitch], sway: {yaw, pitch}, blockedDist, light }
  update(dt, cam, ctx) {
    // The other Garand chosen (or just loaded): swap it in, as for a weapon change.
    if (this.def && this._variant(this.def) !== this.variant) {
      const { action } = this; // (he goes on with what he is doing)
      this.setWeapon(this.def, this.atm);
      this.action = action;
      this.setIrons(this.ironsOn);
      this.setZero(this.zeroIndex ?? 0);
    }
    if (!this.gun) return;
    const def = this.def;
    const poses = POSES[this.kind];
    const mass = def.mass;
    // Raising the sights takes a set time, longer for heavier guns (a Garand 0.35
    // s), eased in and out, and ends exactly on the sight line. (An endless ease
    // toward it left the gun a hair short for most of a second, and a peep sight
    // 8 cm from the eye shows a millimeter as a ring well off center.)
    const adsTime = 1.3 * (0.16 + mass * 0.025);
    this.aimT = approach(this.aimT, ctx.aiming ? 1 : 0, dt / adsTime);
    this.aim = this.aimT * this.aimT * (3 - 2 * this.aimT);
    this.sprint = damp(this.sprint, ctx.sprinting ? 1 : 0, 7, dt);
    this.swap = Math.min(1, this.swap + dt * (this.swapRate || 3.2));
    this.blocked = damp(this.blocked, ctx.blocked ? 1 : 0, 10, dt);

    // Inertia: the gun lags behind quick turns.
    const lagK = 0.6 + mass * 0.05;
    this.lagYaw.v -= (ctx.lookDelta[0] || 0) * lagK * 2.2;
    this.lagPitch.v -= (ctx.lookDelta[1] || 0) * lagK * 2.2;
    this.lagYaw.step(dt);
    this.lagPitch.step(dt);
    this.lagYaw.x = clamp(this.lagYaw.x, -0.08, 0.08);
    this.lagPitch.x = clamp(this.lagPitch.x, -0.06, 0.06);

    // The kick settles faster or slower with the gun's upgrades (recoilSettle).
    const kt = dt * (def.recoilSettle ?? 1);
    this.kickBack.step(kt);
    this.kickPitch.step(kt);
    this.kickYaw.step(kt);
    this.kickRoll.step(kt);

    // Walking bob (smaller when aiming).
    const moving = ctx.onGround ? Math.min(1, ctx.speed / 3.5) : 0;
    this.bobT += dt * (ctx.sprinting ? 9.5 : 6.2 + ctx.speed * 0.9) * (moving > 0.05 ? 1 : 0);
    this.bob = damp(this.bob, moving * (ctx.sprinting ? 1.6 : 1), 6, dt);

    // --- hip pose -----------------------------------------------------------------
    const hip = this.localPose;
    const hd = poses.dir;
    let hipQ = _q.setFromEuler(_e.set(hd[1], hd[0], hd[2]));
    let hipPos = _v.fromArray(poses.hip);
    // A kit wider than a first-aid pouch (7.5 cm) is held lower, further out
    // and more to the side. (models/kits.js puts muzzle.x at its middle, 12 mm
    // in from its right edge: the width is 0.024 - 2 muzzle.x.)
    const big = (this._big ||= new THREE.Vector3()).set(0, 0, 0);
    if (this.kind === 'kit' && this.gun.anchors.muzzle) {
      const extra = Math.max(0, 0.024 - 2 * this.gun.anchors.muzzle.x - 0.075);
      big.set(extra * 0.75, -extra * 0.8, -extra * 0.9);
      hipPos.add(big);
    }
    const gl = this.gun.anchors.gripL;
    if (poses.support && gl && gl.z < -0.25) hipPos.fromArray(poses.support).sub(_v2.copy(gl).applyQuaternion(hipQ));
    // Turn that carries hip shots from the bore to the point of convergence.
    _v2.copy(this.gun.anchors.muzzle || Z_NEG).applyQuaternion(hipQ).add(hipPos);
    this.hipAim.setFromUnitVectors(_v3.copy(Z_NEG).applyQuaternion(hipQ), _v2.set(-_v2.x, -_v2.y, -HIP_CONVERGE - _v2.z).normalize());

    // --- aimed pose (sights on the eye line) -----------------------------------------
    const s = this.sighting;
    const adsQ = new THREE.Quaternion().setFromUnitVectors(s.losDir, Z_NEG);
    const adsPos = s.eye.clone().applyQuaternion(adsQ).negate();

    // Blend hip -> aimed (not with the muzzle up against something: the gun is
    // pushed off the eye rather than into it). (A close-combat weapon is not aimed.)
    const melee = this.kind === 'stab' || this.kind === 'swing';
    const a = melee ? 0 : this.aim * (1 - this.sprint) * (1 - this.blocked);
    const th = this.kind === 'grenade' ? ctx.throwing : null;
    this.throwState = th;
    if (th) this._threw = th.phase === 'follow';
    else if (this._threw) {
      // Thrown: the next one comes up from below.
      this._threw = false;
      this.swap = this.riseFrom = 0;
    }
    if (this.kind === 'grenade' && ctx.empty) this.swap = 0;
    const ml = melee && ctx.melee?.def === def ? ctx.melee : null;
    this.meleeState = ml;
    const kitUse = this.kind === 'kit' ? ctx.kitUse : null;
    const working = !!kitUse || (this.kind === 'wrench' && !!ctx.repairing);
    if (kitUse) this.workSelf = kitUse.self;
    this.workW = approach(this.workW || 0, working ? 1 : 0, dt / 0.35);
    this.workT = working || (this.kind === 'kit' && this.workW > 0) ? (this.workT || 0) + dt : 0;

    // Where the gun is (into X): as the shots have it, or (drawn) as it is seen.
    const lift = LIFTED[this.kind] || (this.fpArms.info?.drum ? LIFTED.drum : 0);
    const gripAt = this.gun.anchors.gripR || _zero;
    const poseGun = (X, drawn) => {
      X.p.copy(hipPos).lerp(adsPos, a);
      X.q.copy(hipQ).slerp(adsQ, a);
      if (drawn && lift) X.p.y += lift * (1 - a);
      if (drawn) {
        const small = !this.gun.anchors.shoulder;
        for (const [k, C] of [
          [this.sprint, small ? CARRIED.sprintSmall : this.kind === 'launcher' ? (this.gun.meta.blastShield ? CARRIED.sprintShield : CARRIED.sprintTube) : CARRIED.sprint],
          [this.blocked, melee ? CARRIED.wallMelee : small ? CARRIED.wallSmall : CARRIED.wall],
        ]) {
          if (k < 0.002) continue;
          _q2.setFromEuler(_e.set(...C.turn));
          _v.fromArray(C.grip).sub(_v3.copy(gripAt).applyQuaternion(_q2));
          X.p.lerp(_v, k);
          if (C.dip) X.p.y -= C.dip * Math.sin(Math.PI * k); // (a wide tube past his face, underneath)
          X.q.slerp(_q2, k);
        }
      } else if (this.sprint > 0.01) {
        // Sprint: gun lowered and turned across the body.
        const sp = poses.sprint;
        _v.set(sp[0], sp[1], sp[2]);
        X.p.lerp(_v, this.sprint);
        _e.set(-0.55, 0.65, 0.35);
        _q2.setFromEuler(_e);
        X.q.slerp(_q2.premultiply(hipQ), this.sprint * 0.9);
      }

      // Throwing a grenade (throwing.js): drawn back as the pin comes out (and
      // held there while it cooks), swung over and let go, then the arm follows
      // through and the next grenade comes up from below. None left: hand down.
      if (th) {
        const carry = { p: X.p.clone(), q: X.q.clone() };
        if (th.phase === 'windup') {
          throwPose(carry, THROW.back, smooth(Math.min(1, th.t / WINDUP)), X.p, X.q);
          // Holding it cooked: a little unsteady.
          if (th.t > WINDUP) X.p.y += Math.sin((th.t - WINDUP) * 9) * 0.003;
        } else if (th.phase === 'swing') throwPose(THROW.back, THROW.out, Math.min(1, th.t / SWING) ** 2, X.p, X.q);
        else throwPose(THROW.out, THROW.down, 1 - (1 - Math.min(1, th.t / FOLLOW)) ** 2, X.p, X.q);
      }
      // A blow with a close-combat weapon (game/melee.js).
      if (ml) meleePose(ml, { p: X.p.clone(), q: X.q.clone() }, X.p, X.q);

      // A kit at work (treating yourself or the man ahead), or the wrench at a
      // vehicle: brought out to its working pose (and back when it's done).
      if (this.workW > 0) {
        const carry = { p: X.p.clone(), q: X.q.clone() };
        throwPose(carry, this.kind === 'wrench' ? WORK.wrench : this.workSelf ? WORK.self : WORK.other, smooth(this.workW), X.p, X.q);
        X.p.addScaledVector(big, smooth(this.workW));
      }
      return X;
    };
    // (hipQ and hipPos are used again: kept clear of the scratch ones.)
    hipQ = hipQ.clone();
    hipPos = hipPos.clone();
    poseGun(hip, false);
    this.gun.root.visible = !(th?.phase === 'follow' || (this.kind === 'grenade' && ctx.empty) || this.away >= 1);

    // Reload / bolt motions tilt the gun to show the action.
    const act = this.action;
    let tiltTarget = 0;
    if (act) {
      act.t += dt;
      if (act.t > act.dur + 0.15) this.action = null;
      tiltTarget = this._actionTilt(act);
    }
    this.reloadTilt = damp(this.reloadTilt, tiltTarget, 9, dt);

    // Compose extra rotations around the shoulder/grip area.
    const pivot = this.gun.anchors.gripR || new THREE.Vector3();
    // Bob offsets.
    const bx = Math.sin(this.bobT) * 0.012 * this.bob * (1 - a * 0.8);
    const by = -Math.abs(Math.cos(this.bobT)) * 0.012 * this.bob * (1 - a * 0.8);
    // Final gun transform in camera space: pose, then rotate around the grip pivot.
    // (blocked: with the muzzle pushed into a wall; lower: while switching weapons.)
    const place = (X, blocked, lower, p, q) => {
      _e.set(
        this.kickPitch.x + this.lagPitch.x * (1 - a * 0.7) + ctx.sway.pitch * (1 - a) + this.reloadTilt * 0.35 + blocked * 0.9,
        this.kickYaw.x + this.lagYaw.x * (1 - a * 0.7) + ctx.sway.yaw * (1 - a),
        this.kickRoll.x * 0.5 - this.reloadTilt * 0.6,
      );
      const rot = new THREE.Quaternion().setFromEuler(_e);
      const pivotCam = pivot.clone().applyQuaternion(X.q).add(X.p);
      q.copy(rot).multiply(X.q);
      p.copy(X.p).sub(pivotCam).applyQuaternion(rot).add(pivotCam);
      p.z += this.kickBack.x + blocked * 0.12;
      p.x += bx;
      p.y += by - lower - this.reloadTilt * 0.04;
      // The wrench turning: it swings to and fro in its own plane about the nut
      // in its jaws (a pull, then back for a fresh bite).
      if (this.kind === 'wrench' && this.workW > 0 && this.gun.anchors.jaw) {
        const ph = (this.workT * 0.9) % 1;
        const swing = (ph < 0.6 ? smooth(ph / 0.6) : 1 - smooth((ph - 0.6) / 0.4)) * 0.55 - 0.2;
        const jaw = this.gun.anchors.jaw.clone().applyQuaternion(q).add(p);
        const turn = _q2.setFromAxisAngle(_v2.set(1, 0, 0).applyQuaternion(q), swing * this.workW);
        q.premultiply(turn);
        p.sub(jaw).applyQuaternion(turn).add(jaw);
      }
    };
    const finalP = new THREE.Vector3(),
      finalQ = new THREE.Quaternion();
    place(hip, this.blocked, (1 - this.swap) * 0.35, finalP, finalQ);

    // As it is drawn: the same, but for how it is carried on the run and at a
    // wall, how it is held to work on it, the dip as he lands, and the old
    // weapon going down before this one comes up.
    const drawnP = (this.drawnP ||= new THREE.Vector3()),
      drawnQ = (this.drawnQ ||= new THREE.Quaternion());
    if (this.swap >= 1) this.riseFrom = 0;
    const rise = clamp((this.swap - this.riseFrom) / (1 - this.riseFrom), 0, 1);
    if (lift || this.sprint > 0.002 || this.blocked > 0.002 || this.riseFrom) {
      const seen = (this._seen ||= { p: new THREE.Vector3(), q: new THREE.Quaternion() });
      place(poseGun(seen, true), 0, (1 - rise) * 0.35, drawnP, drawnQ);
    } else {
      drawnP.copy(finalP);
      drawnQ.copy(finalQ);
    }
    this._atWork(dt, act, a, drawnP, drawnQ);
    // Seeing to his own wound: the gun goes down out of the picture, and is back
    // up as he is done. (If he aims, fires, loads or takes another weapon before
    // that, it is up again, and stays up.)
    const D = ctx.dressing;
    if (!D) this.dressOff = false;
    else if (ctx.aiming || act || this.flashT > 0 || this.swap < 1 || ctx.sprinting || th || ml || ctx.kitUse) this.dressOff = true;
    const dressed = D && !this.dressOff ? D : null;
    const dk = dressed ? Math.min(1, D.dur / 3.2) : 1;
    const gunDown = !!dressed && D.t < D.dur - DRESS.back * dk;
    this.dressT = dressed ? D.t : null;
    this.dressDur = dressed ? D.dur : 0;
    this.away = approach(this.away || 0, gunDown ? 1 : 0, dt / ((gunDown ? DRESS.down : DRESS.back) * dk));
    if (this.away > 0) {
      const k = this.away * this.away * (3 - 2 * this.away);
      drawnP.y -= 0.42 * k;
      drawnQ.premultiply(_q2.setFromEuler(_e.set(-0.35 * k, 0, 0)));
    }
    if (ctx.onGround) {
      if (this.air > 0.2) this.dip.v -= Math.min(0.9, 0.35 + this.air * 0.7);
      this.air = 0;
    } else this.air += dt;
    drawnP.y += this.dip.step(dt) * (1 - a * 0.85);

    // Place in the world, attached to the camera.
    this.camera.position.copy(cam.position);
    this.camera.quaternion.copy(cam.quaternion);
    this.camera.updateMatrixWorld();
    const gunRoot = this.gun.root;
    // (Where the shots have it: the muzzle.)
    _m.compose(_v.copy(finalP).applyQuaternion(cam.quaternion).add(cam.position), _q2.copy(cam.quaternion).multiply(finalQ), gunRoot.scale);
    this.muzzleWorld.copy(this.gun.anchors.muzzle || _v.set(0, 0, -0.6)).applyMatrix4(_m);
    gunRoot.position.copy(drawnP).applyQuaternion(cam.quaternion).add(cam.position);
    gunRoot.quaternion.copy(cam.quaternion).multiply(drawnQ);
    gunRoot.updateMatrixWorld(true);

    this.emptyTube = !!ctx.emptyTube;
    this.boltLocked = !!ctx.boltLocked;
    this._animateParts(dt);
    gunRoot.updateMatrixWorld(true);

    // Bore direction in the world. From the hip the shot is turned from the bore
    // toward the point of convergence (fading out as the gun comes up to the eye).
    const toAim = _q3.identity().slerp(this.hipAim, 1 - a);
    this.boreWorld.set(0, 0, -1).applyQuaternion(finalQ).applyQuaternion(toAim).applyQuaternion(cam.quaternion);
    // Looking through a scope the gun isn't drawn and the reticle stays in the
    // middle of the view, so the gun's own motions (lagging behind a turn, the
    // kick, a knock from a hit) can't be seen: there the round leaves along the
    // bore of the gun held still on the sight line, where the reticle is.
    this.sightBoreWorld.set(0, 0, -1).applyQuaternion(adsQ).applyQuaternion(cam.quaternion);
    _m.compose(this.sightMuzzleWorld.copy(adsPos).applyQuaternion(cam.quaternion).add(cam.position), _q.copy(cam.quaternion).multiply(adsQ), gunRoot.scale);
    this.sightMuzzleWorld.copy(this.gun.anchors.muzzle || _v.set(0, 0, -0.6)).applyMatrix4(_m);
    if (this.gun.anchors.ejectionPort) this.ejectWorld.copy(this.gun.anchors.ejectionPort).applyMatrix4(gunRoot.matrixWorld);

    // Flash.
    this.flashT -= dt;
    this.flash.visible = this.flashT > 0;
    if (this.flash.visible) {
      this.flash.position.copy(this.gun.anchors.muzzle || _v.set(0, 0, -0.6)).applyMatrix4(gunRoot.matrixWorld).addScaledVector(this.boreWorld, 0.04);
      this.flash.quaternion.copy(gunRoot.quaternion);
    }

    const old = this._putAway(cam, dt);
    if (!this._dress(cam, dt) && !old) this._updateArms(cam, gunRoot, dt);

    // Lighting: match the world sun; dim it in shade or indoors.
    if (ctx.sunDir) {
      this.sun.position.copy(cam.position).addScaledVector(ctx.sunDir, 10);
      this.sun.target.position.copy(cam.position);
      this.sun.color.copy(ctx.sunColor);
      this.sun.intensity = ctx.sunIntensity * ctx.light;
      this.scene.environmentIntensity = 0.4 * (0.45 + 0.55 * ctx.ambient);
    }
    this.root.visible = this.visible;
  }

  // The gun brought in front of him while he loads it or works the bolt, so
  // what the hands do is seen (drawn only). p, q: where it is drawn, moved.
  _atWork(dt, act, aimed, p, q) {
    let job = act && act.t < act.dur + HOLD_ON ? jobOf(act.name, this.gun, this.def, aimed > 0.5, Math.min(1, act.t / act.dur)) : null;
    if (job === 'aimedBolt') this.workAimed = true;
    else if (job) this.workAimed = false;
    // (On its way back as the bolt goes down, to be up again for the next shot.)
    if (act?.name === 'boltDown' && act.t > act.dur - (this.workTime || WORK_TIME)) job = null;
    const P = _v,
      Q = _q2;
    const W = job && workPose(job, this.gun, this.def, P, Q);
    if (W) {
      this.workElbow = W.elbow || HANGS;
      // From one part of the work to the next smoothly.
      const k = this.workP && this.workK > 0 ? 1 - Math.exp(-9 * dt) : 1;
      (this.workP ||= new THREE.Vector3()).lerp(P, k);
      this.workQ.slerp(Q, k);
      // (A blast shield is brought past his face underneath, out of the picture.)
      this.workDip = job.startsWith('rocket') && this.gun.meta.blastShield ? 0.5 : 0;
      if (this.workDip && this.workK <= 0) this.workTime = 0.6;
      // (No faster than a man brings it: from far off it takes longer.)
      if (this.workK <= 0) this.workTime = Math.max(W.time || WORK_TIME, p.distanceTo(P) * GUN_PACE, q.angleTo(Q) * 0.17);
    }
    this.workK = approach(this.workK, W ? 1 : 0, dt / (this.workTime || WORK_TIME));
    if (this.workK <= 0) return;
    const k = smooth(this.workK);
    p.lerp(this.workP, k);
    q.slerp(this.workQ, k);
    if (this.workDip) p.y -= this.workDip * Math.sin(Math.PI * Math.sqrt(k));
  }

  // The weapon he had, going down out of the picture in his hands, before the
  // new one comes up. True while it does.
  _putAway(cam, dt) {
    const old = this.leaving;
    if (!old) return false;
    if (this.swap >= PUT_AWAY) {
      this.root.remove(old.gun.root);
      this.leaving = null;
      // (The new one starts from below: nothing seen of the change.)
      return false;
    }
    const u = this.swap / PUT_AWAY;
    const r = old.gun.root;
    r.position.copy(old.p);
    r.position.y -= 0.35 * u * (0.5 + 0.5 * u);
    r.position.applyQuaternion(cam.quaternion).add(cam.position);
    r.quaternion.copy(cam.quaternion).multiply(old.q);
    r.updateMatrixWorld(true);
    r.visible = true;
    this.gun.root.visible = false;
    this._updateArms(cam, r, dt, old);
    return true;
  }

  // Both hands at the bandage while the gun is down (actors/dressingFP.js). True
  // while they are.
  _dress(cam, dt) {
    const on = this.away >= 1 && this.dressT !== null;
    if (on !== !!this.dressing_) {
      this.dressing_ = on;
      // (Out of the picture the hands go from the one to the other at once.)
      this.fpArmsGun = null;
      if (!on) this.dressing.root.visible = false;
      else if (!this.dressing) this.root.add((this.dressing = new Dressing()).root);
    }
    if (!on) return false;
    const W = this.dressing,
      arms = this.fpArms;
    if (this.fpArmsGun !== W) {
      arms.setWeapon(null);
      this.fpArmsGun = W;
      W.fit(arms.mesh);
    }
    arms.eye = cam;
    W.pose(this.dressT, this.dressDur);
    const G = (this._gunXf ||= { q: new THREE.Quaternion(), p: new THREE.Vector3() });
    G.q.copy(cam.quaternion);
    G.p.copy(cam.position);
    for (const side of [-1, 1]) {
      const H = W.hand[side],
        T = (this._freeXf ||= { q: new THREE.Quaternion(), p: new THREE.Vector3() });
      T.q.copy(cam.quaternion).multiply(H.q);
      T.p.copy(H.p).applyQuaternion(cam.quaternion).add(cam.position);
      const { shoulder, pole } = DRESS_ARM[side];
      arms.place(side, shoulder.clone().applyQuaternion(cam.quaternion).add(cam.position), G, { mode: 'free', hand: T, pole: pole.clone().applyQuaternion(cam.quaternion), curl: DRESS_CURL[side] }, dt);
    }
    W.draw(cam, arms.bones);
    return true;
  }

  _actionTilt(act) {
    const n = act.name;
    const u = clamp(act.t / act.dur, 0, 1);
    const bell = Math.sin(Math.PI * Math.min(1, u * 1.1));
    if (n === 'magOut' || n === 'magIn' || n === 'clip' || n === 'round' || n === 'clipIn' || n === 'coverOpen' || n === 'coverClose' || n === 'load' || n === 'gateOpen' || n === 'cylinderOut' || n === 'moonIn' || n === 'ejectClip') return 0.75;
    if (n === 'boltOpen' || n === 'boltClose' || n === 'charge' || n === 'boltRelease') return 0.45;
    if (n === 'boltUp' || n === 'boltBack' || n === 'boltForward' || n === 'boltDown') return 0.18 + 0.1 * bell;
    if (n === 'settle') return 0.4 * (1 - u);
    return 0;
  }

  // Move bolts, magazines, clips and covers according to the current action.
  _animateParts(dt) {
    const parts = this.gun.parts;
    const rest = this.rest;
    const meta = this.gun.meta || {};
    for (const [n, p] of Object.entries(parts)) {
      if (n === 'body' || n === 'rearSight') continue;
      p.position.copy(rest[n].p);
      p.quaternion.copy(rest[n].q);
    }
    const act = this.action;
    const u = act ? clamp(act.t / act.dur, 0, 1) : 0;
    const ease = (x) => x * x * (3 - 2 * x);
    // (A part starts to move once the hand is at it: reach.)
    const reach = act ? Math.min(0.45, (REACH[jobOf(act.name, this.gun, this.def, false, u)] || 0.12) / act.dur) : 0;
    const then = (x0, x1) => ease(clamp((u - x0) / (x1 - x0), 0, 1));
    const n = act?.name;
    // Bolt.
    if (parts.bolt) {
      const throwD = meta.boltThrow ?? 0.06;
      const lift = meta.boltLift ?? 0;
      let r = 0,
        back = 0;
      if (n === 'boltUp') r = then(reach * 0.8, 1);
      else if (n === 'boltBack') {
        r = 1;
        back = ease(u);
      } else if (n === 'boltForward') {
        r = 1;
        back = 1 - ease(u);
      } else if (n === 'boltDown') r = 1 - then(0, 0.75);
      else if (n === 'boltOpen') {
        r = then(reach, reach + (1 - reach) * 0.4);
        back = then(reach + (1 - reach) * 0.35, 1);
      } else if (n === 'clip' || n === 'round' || n === 'ejectClip' || n === 'clipIn') {
        r = 1;
        back = 1;
      } else if (n === 'boltClose') {
        back = 1 - then(reach, reach + (1 - reach) * 0.55);
        r = 1 - then(reach + (1 - reach) * 0.5, 0.95);
      } else if (n === 'charge') back = u < reach + (1 - reach) * 0.5 ? then(reach, reach + (1 - reach) * 0.5) : 1 - then(reach + (1 - reach) * 0.58, 1);
      else if (n === 'load' && lift) {
        // (An anti-tank rifle's has opened itself; closed on the round.)
        back = u < 0.03 ? 0 : 1 - then(0.68, 0.76);
        r = u < 0.03 ? 0 : 1 - then(0.76, 0.85);
      } else if (n === 'boltRelease') back = 1 - then(Math.max(0.35, reach), Math.max(0.35, reach) + 0.4);
      // (Held open on the empty magazine.)
      else if (this.boltLocked && !lift) back = 1;
      // (It goes back and forth at the pace of a hand, never at once.)
      this.partBack = approach(this.partBack, back, dt / 0.07);
      this.partLift = approach(this.partLift || 0, r, dt / 0.07);
      back = this.partBack;
      r = this.partLift;
      // Firing: semi/auto actions slam back briefly.
      if (this.flashT > -0.03 && !lift) back = Math.max(back, clamp(1 - (0.05 - this.flashT) / 0.06, 0, 1) * 0.85);
      if (lift) parts.bolt.rotateZ(lift * r); // handle swings up (counterclockwise seen from behind)
      parts.bolt.position.z += throwD * back;
      // An operating rod drawn as a part of its own goes with it, as far as it travels.
      if (parts.opRod) parts.opRod.position.z += (meta.opRodThrow ?? throwD) * back;
    }
    // Magazine out and in.
    if (parts.mag) {
      let out = 0;
      if (n === 'magOut') out = then(reach, 1);
      else if (n === 'magIn') out = 1 - then(0, 0.86);
      if (out > 0) parts.mag.position.add(magPath(meta, out, _v));
      parts.mag.visible = !(n === 'magOut' && u > 0.97);
    }
    // Garand clip: pushed down into the receiver.
    if (parts.clip) {
      let up = 0;
      if (n === 'clipIn') up = (1 - then(0.25, 0.85)) * 0.12;
      parts.clip.position.y += up;
      parts.clip.visible = n === 'clipIn' ? u > 0.1 : (this.clipVisible !== false && !this.boltLocked && n !== 'ejectClip') || n === 'boltRelease' || n === 'settle';
    }
    // A grenade's pin: drawn out with the ring as the left hand pulls it, then gone.
    if (parts.pin) {
      const th = this.throwState;
      const u = th ? (th.phase === 'windup' ? Math.min(1, th.t / WINDUP) : 1) : 0;
      const k = smooth(clamp((u - 0.42) / 0.18, 0, 1));
      parts.pin.position.add(_v.set(-0.05 * k, 0.03 * k, -0.02 * k));
      parts.pin.quaternion.copy(this.rest.pin.q);
      parts.pin.visible = u < 1; // (down out of the picture with that hand: see below)
    }
    // A launcher's rocket (or the Panzerfaust's warhead) is gone once fired.
    for (const r of [parts.rocket, parts.warhead]) if (r) r.visible = !this.emptyTube;
    // What he puts into it.
    const L = this.gun.loose;
    if (L) {
      const on = act && act.t < act.dur + HOLD_ON;
      if (parts.cylinder) {
        parts.cylinder.position.addScaledVector(CRANE, on ? craneOut(n, u) : 0);
        if (L.spin) parts.cylinder.rotateZ(L.spin * (n === 'round' ? this.rounds + then(0.02, 0.3) : 0));
      }
      const job = on && looseJob(L, n, u);
      if (job && L.at[job] && L.pouchJob !== job) (L.pouchJob = job), (L.pouch = pouchOf(job, this.gun, this.def, this.fpArms.sideOf(job)));
      if (on) L.show(n, u, act.dur, L.pouch, this.had);
      else L.root.visible = false;
    }
    // Feed cover.
    if (parts.cover) {
      let open = 0;
      if (n === 'coverOpen') open = then(reach, 0.95);
      else if (n === 'magOut' || n === 'magIn') open = 1;
      else if (n === 'coverClose') open = 1 - then(reach, 0.95);
      this.partCover = approach(this.partCover || 0, open, dt / 0.12);
      parts.cover.rotateX(coverTurn(parts.cover) * COVER * this.partCover);
    }
  }

  // (old: the weapon being put away, held as it was at rest.)
  _updateArms(cam, gunRoot, dt, old = null) {
    const gun = old?.gun || this.gun;
    const kind = old?.kind || this.kind;
    const anchors = gun.anchors;
    const toWorld = (p) => p.clone().applyMatrix4(gunRoot.matrixWorld);
    const camRight = _v2.set(1, 0, 0).applyQuaternion(cam.quaternion).clone();
    const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const arms = this.fpArms;
    arms.eye = cam;
    if (this.fpArmsGun !== gun) {
      arms.setWeapon(gun, kind === 'stab' || kind === 'swing' ? 'melee' : kind, old ? old.rest : this.rest);
      this.fpArmsGun = gun;
    }
    const set = (side) => (side < 0 && arms.info?.leftGrip === 'fore' ? ARMS.fore : ARMS[side]);
    const shoulder = (side) => {
      const [x, y, z] = set(side).shoulder;
      return cam.position.clone().addScaledVector(camRight, x).addScaledVector(camUp, y).addScaledVector(camFwd, z);
    };
    // By default both hands hold their grips (as the third-person soldier
    // does); during reloads they go to the magazine, clip guide or bolt.
    let left = null;
    const act = old ? null : this.action;
    const work = { [1]: null, [-1]: null };
    if (act && act.t < act.dur + HOLD_ON) {
      const u = clamp(act.t / act.dur, 0, 1);
      const job = jobOf(act.name, gun, this.def, false, u);
      // (Let go of at the end of the last step, when nothing else follows.)
      // (A tube is swung round and back with both hands still on it.)
      const swung = (job === 'rocket' && u < 0.12) || (job === 'rocketPush' && u > 0.865);
      const W = job && !swung && !(job === 'mag' && arms.info?.drum) && arms.workHold(job, act.name, u, this.partLift || 0, gun.loose);
      if (W) work[W.side] = W;
    }
    // A close-combat weapon, a kit or the wrench is held in the right hand
    // alone: the left is down out of view, except that at work on a kit the
    // left hand comes up to take a dressing out and works it round.
    const melee = kind === 'stab' || kind === 'swing';
    const oneHand = kind === 'kit' || kind === 'wrench';
    let leftAt = null;
    if (kind === 'kit' && anchors.work && this.workW > 0.3) {
      const a = this.workT * Math.PI * 2 * 1.4;
      leftAt = _v3.set(0.016 * Math.cos(a), 0.01 * Math.sin(a), 0.004 + 0.002 * Math.sin(a * 0.5)).clone();
      // (The fingertips on its face, as fitted, going round.)
      const W = arms.workHold('touch', act?.name, 0);
      if (W) {
        W.p.add(leftAt);
        work[-1] = W;
      }
      leftAt.add(anchors.work);
    }
    // Without a support grip the left hand cups the right (a point below it).
    if (!anchors.gripL && !melee && !oneHand && kind !== 'grenade') left = (anchors.gripR || new THREE.Vector3(0, -0.05, 0.05)).clone().add(new THREE.Vector3(-0.03, -0.04, 0));
    // Throwing: the left hand pulls the pin, then drops away out of sight.
    const th = old ? null : this.throwState;
    let leftWorld = null;
    let hanging = false; // (that hand holds nothing: its fingers are at rest)
    // One hand on the kit or wrench: the other one down, out of sight, or at
    // work on the kit, the fingers to its face.
    let leftG = null;
    if (oneHand) {
      const low = cam.position.clone().addScaledVector(camRight, -0.12).addScaledVector(camUp, -0.45).addScaledVector(camFwd, 0.3);
      hanging = !leftAt;
      leftWorld = leftAt ? low.lerp(toWorld(leftAt), smooth(clamp((this.workW - 0.3) / 0.7, 0, 1))) : low;
      if (work[-1]) leftWorld = null;
      else leftG = { q: gunRoot.quaternion.clone().multiply(_q3.setFromAxisAngle(_v3.set(1, 0, 0), Math.PI / 2)), p: gunRoot.position };
    }
    if (th) {
      const grip = anchors.gripR || new THREE.Vector3();
      const pin = toWorld(anchors.pin || grip.clone().add(new THREE.Vector3(-0.025, 0.06, 0)));
      const low = cam.position.clone().addScaledVector(camRight, -0.12).addScaledVector(camUp, -0.45).addScaledVector(camFwd, 0.3);
      const u = th.phase === 'windup' ? Math.min(1, th.t / WINDUP) : 1;
      const off = gun.parts.pin ? 0.6 : 0.45; // (when it goes: a ring takes a moment to pull)
      leftWorld = u < off ? low.lerp(pin, smooth(Math.min(1, u / 0.3))) : pin.lerp(low, smooth(Math.min(1, (u - off) / 0.4)));
      // (Clear of the grenade: from its side as it comes, and off to the side as it goes.)
      if (gun.parts.pin) leftWorld.addScaledVector(camRight, -0.06 * (1 - smooth(clamp((u - 0.2) / 0.2, 0, 1))));
      if (gun.parts.pin && u > off) leftWorld.addScaledVector(camRight, -0.03 * Math.sin(Math.PI * Math.min(1, (u - off) / 0.4)));
      hanging = u >= (gun.parts.pin ? 1 : 0.6);
      // (The ring between his thumb and finger, as fitted, and out with it.)
      const W = !hanging && arms.workHold('pin', null, u);
      if (W) {
        W.p.add(_v3.copy(leftWorld).sub(toWorld(anchors.pin)).applyQuaternion(_q3.copy(gunRoot.quaternion).invert()));
        if (gun.parts.pin) W.p.add(gun.parts.pin.position).sub(this.rest.pin.p);
        work[-1] = W;
        leftWorld = null;
      }
    } else if (melee || kind === 'grenade') {
      // (A grenade is carried in one hand, as a knife is.)
      leftWorld = cam.position.clone().addScaledVector(camRight, -0.12).addScaledVector(camUp, melee ? -0.5 : -0.45).addScaledVector(camFwd, melee ? 0.2 : 0.3);
      hanging = true;
    }
    const G = (this._gunXf ||= { q: new THREE.Quaternion(), p: new THREE.Vector3() });
    G.q.copy(gunRoot.quaternion);
    G.p.copy(gunRoot.position);
    const pinch = [0.62, 0.45, 0.65];
    const rest = [0.32, 0.26, 0.2]; // (nothing in it: the fingers a little bent)
    // The shooting finger lies along the frame until he aims or fires.
    this.fired = this.flashT > 0 ? 0.6 : Math.max(0, (this.fired || 0) - dt);
    const trigger = Math.max(this.aim, this.fired > 0 ? 1 : 0);
    // (With a stock at his cheek the shooting hand is right under his eye: it and
    // that arm are down out of what he looks at, not a wall of sleeve across it.)
    // (Up again at once after a shot where the bolt has to be worked.)
    const next = this.fired > 0 && anchors.boltHandle && !anchors.chargingHandle;
    const want = old || next || act || !anchors.shoulder || kind === 'launcher' ? 0 : smooth(clamp((this.aim * (1 - this.sprint) * (1 - this.blocked) - 0.5) / 0.5, 0, 1)) * (1 - this.workK);
    // (Up at once; down in its own time, from the bolt say.)
    const low = (this.lowK = Math.min(want, (this.lowK || 0) + dt / LOWER));
    for (const sgn of [1, -1]) {
      const S = shoulder(sgn);
      let [pr, pu, pf = 0] = set(sgn).pole;
      // (With the gun out in front of him that elbow hangs, below the picture.)
      if (sgn < 0 && !old) (pr += (this.workElbow[0] - pr) * this.workK), (pu += (this.workElbow[1] - pu) * this.workK), (pf -= pf * this.workK);
      const pole = new THREE.Vector3().addScaledVector(camRight, pr).addScaledVector(camUp, pu).addScaledVector(camFwd, pf);
      if (sgn < 0 && leftWorld) arms.place(sgn, S, leftG || G, { mode: 'point', on: G, at: hanging ? 'rest' : 'part', point: leftWorld, pole, curl: hanging ? rest : pinch }, dt);
      else if (work[sgn]) arms.place(sgn, S, G, { mode: 'work', at: work[sgn].at, hold: work[sgn], pole }, dt);
      else if (sgn < 0 && left) arms.place(sgn, S, G, { mode: 'point', at: 'cup', point: toWorld(left), pole, curl: pinch }, dt);
      else if (sgn > 0 && th?.phase === 'follow') arms.place(sgn, S, G, { mode: 'grip', open: true, pole, curl: [0.2, 0.15, 0.25] }, dt); // let go: hand open
      // (The right index round a handle too, where there is no trigger: a
      // close-combat weapon, a kit or the wrench in the fist.)
      else arms.place(sgn, S, G, { mode: 'grip', pole, curl: sgn > 0 ? (melee ? [1, 1, 0.85] : oneHand ? [1, 0.95, 0.7] : [1, 0.55, 0.82]) : [0.95, 0.9, 0.45], trigger, withMag: true, low: sgn > 0 ? low : 0 }, dt);
    }
    // The ring stays in the fingers that pulled it, wherever they have got to.
    const pull = th?.phase === 'windup' && th.t > 0.45 * WINDUP && gun.parts.pin && arms.workOf('pin');
    if (pull && arms.now?.[-1]) {
      const { is } = arms.now[-1],
        P = gun.parts.pin,
        at = this.rest.pin;
      _q.copy(is.q).multiply(_q2.copy(pull.q).invert());
      P.position.copy(at.p).sub(pull.p).applyQuaternion(_q).add(is.p);
      P.quaternion.copy(at.q).premultiply(_q);
    }
  }
}

function fallbackModel(def) {
  // Until every gun has its own model, borrow the closest one that exists.
  const prefer = {
    US: ['m1_garand', 'm1903', 'kar98k'],
    GE: ['kar98k'],
    SU: ['mosin_9130', 'kar98k'],
  };
  for (const id of prefer[def.faction] || []) if (MODELS[id]) return id;
  return 'kar98k';
}

function makeFlashTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,240,1)');
  grad.addColorStop(0.2, 'rgba(255,220,140,0.9)');
  grad.addColorStop(0.5, 'rgba(255,140,40,0.35)');
  grad.addColorStop(1, 'rgba(255,100,0,0)');
  g.fillStyle = grad;
  // Star-shaped flash: several thin spikes plus a core.
  g.translate(64, 64);
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3);
    g.beginPath();
    g.moveTo(-4, 0);
    g.lineTo(0, -62);
    g.lineTo(4, 0);
    g.closePath();
    g.fill();
  }
  g.beginPath();
  g.arc(0, 0, 26, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
