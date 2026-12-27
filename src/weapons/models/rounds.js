// What the player's hand puts into a gun that has no magazine of its own to
// change: a clip of rounds for a rifle loaded from above, single rounds, a
// revolver's rounds and half-moon clips, and the way a rocket goes into its
// tube. Built once with the gun the player holds (viewmodel.js) and hung on it
// as gun.loose, hidden but for the step that uses it. It is never one of
// gun.parts, so the gun's shape stays the same for everything else.
//
//   gun.loose = looseFor(def, gun, mats)      // null: nothing to put in
//   gun.loose.show(step, u, dur, pouch)       // put everything where it is then
//   gun.loose.off                             // how far the held one is from its place (gun space)
//
// Other soldiers show the same pieces, plainer (lod 1), one set for all the guns
// of a kind; where each is follows their own hands: looseKit and showLoose in
// actors/soldierReload.js.
//
// Every piece is modelled where it lies once it is in the gun's mouth (a clip
// standing in its guide), and only ever slid from there.
import * as THREE from 'three';
import { GunBuilder } from './kit.js';
import { lathe } from './parts.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (x) => x * x * (3 - 2 * x);
const span = (u, a, b) => smooth(Math.min(1, Math.max(0, (u - a) / (b - a))));

// Rounds: length of the case and of the whole, how thick at the head, the neck
// and the bullet (m; published drawings).
const ROUNDS = {
  mauser: { len: 0.057, all: 0.0805, r: 0.006, neck: 0.0046, bullet: 0.0041 }, // 7.92 x 57
  mosin: { len: 0.0537, all: 0.077, r: 0.0068, neck: 0.0043, bullet: 0.0039 }, // 7.62 x 54 R
  springfield: { len: 0.0633, all: 0.0848, r: 0.006, neck: 0.0043, bullet: 0.0039 }, // .30-06
  c96: { len: 0.025, all: 0.035, r: 0.005, neck: 0.0042, bullet: 0.0039 }, // 7.63 x 25
  ptrd: { len: 0.114, all: 0.156, r: 0.0135, neck: 0.0082, bullet: 0.0074 }, // 14.5 x 114
  nagant: { len: 0.0389, all: 0.0389, r: 0.0046, neck: 0.0041, bullet: 0.0036 }, // 7.62 x 38 R, the bullet inside the case
  acp: { len: 0.0228, all: 0.0324, r: 0.006, neck: 0.006, bullet: 0.0057 }, // .45 ACP
};
function round(b, R, x, y, z, seg = 8) {
  const n = z - R.len,
    s = R.neck < R.r * 0.85 ? z - R.len * 0.8 : n + 0.002;
  lathe(b, { x, y, seg, mat: 'brass', profile: [[0, z], [R.r, z], [R.r * 0.97, s], [R.neck, s - 0.004], [R.neck, n], [R.bullet, n]] });
  if (R.all > R.len) lathe(b, { x, y, seg, mat: 'brass', profile: [[R.bullet, n], [R.bullet, n - (R.all - R.len) * 0.4], [R.bullet * 0.6, n - (R.all - R.len) * 0.8], [0, n - (R.all - R.len)]] });
}

// Where the held thing is, along a step: [share of the step, place], a place
// being how far it is from where it goes (m, gun space), or 'pouch' or 'near'
// (his pouch, and just below the picture).
function along(keys, u, pouch, out) {
  let i = 0;
  while (i < keys.length - 2 && u > keys[i + 1][0]) i++;
  const [t0, a] = keys[i],
    [t1, b] = keys[i + 1];
  const at = (p) => (typeof p === 'string' ? pouch[p] : p);
  return out.copy(at(a)).lerp(at(b), span(u, t0, t1));
}

const O = V(0, 0, 0);
const DEEPER = 0.014; // (the rounds go this much deeper than the thumb)
// The steps of the loading in which something is put in, and what it is.
// (viewmodel.js jobOf asks: null when no loose thing is held then.)
export function looseJob(L, step, u) {
  const J = L?.steps[step];
  if (!J) return null;
  if (typeof J === 'string') return J;
  for (const [till, job] of J) if (u < till) return job;
  return null;
}

export function looseFor(def, gun, mats, { lod = 0 } = {}) {
  const A = gun.anchors,
    P = gun.parts,
    name = def.model || def.id;
  const b = new GunBuilder(mats, { lod });
  // keys: the way of the held thing in each job; from: the share of the step at
  // which it is in the hand; moves: how it goes at the gun (the hand is fitted
  // to be clear of the gun there: tools/fit_hands_fp.mjs).
  const L = { steps: {}, keys: {}, from: {}, moves: {}, items: {}, at: {}, off: V(0, 0, 0), count: 0 };
  const scoped = !!def.clipsBlocked; // (a scope over the opening)
  if (def.feed === 'stripper' && A.clipGuide && !P.clip) {
    const c96 = name.startsWith('c96');
    const R = ROUNDS[c96 ? 'c96' : name.startsWith('mosin') ? 'mosin' : name.startsWith('m1903') ? 'springfield' : 'mauser'];
    const g = A.clipGuide;
    const n = c96 ? 10 : 5,
      gap = R.r * 2.02,
      low = g.y + (c96 ? 0.004 : -0.002),
      z = g.z,
      top = low + gap * (n - 0.5);
    const push = c96 ? 0.096 : gap * n - 0.004; // (the thumb goes down to the mouth of the magazine)
    if (!scoped) {
      b.part('clip', [0, top + R.r * 0.5, z]);
      for (let i = 0; i < n; i++) round(b, R, 0, low + gap * (i + 0.5), z);
      // (The strip of sheet steel that holds them by their rims.)
      b.part('strip', [0, low, z]);
      b.box({ y: (low + top) / 2 + 0.001, z: z + 0.0012, w: R.r * 1.9, h: gap * n + 0.004, d: 0.0011, mat: 'steelBright', r: 0 });
      for (const s of [-1, 1]) b.box({ x: s * R.r * 0.98, y: (low + top) / 2 + 0.001, z: z - 0.0012, w: 0.0011, h: gap * n + 0.004, d: 0.0045, mat: 'steelBright', r: 0 });
      L.steps.clip = c96 ? 'pistolClip' : 'clip';
      const over = V(c96 ? -0.02 : 0.015, 0.05, 0.005),
        down = V(0, -push, 0),
        away = V(c96 ? -0.03 : 0.04, -push + 0.06, 0.03);
      L.keys[L.steps.clip] = [[0, 'pouch'], [0.17, 'pouch'], [0.46, over], [0.56, O], [0.6, O], [0.8, down], [0.85, down], [1, away]];
      L.from[L.steps.clip] = 0.16;
      L.moves[L.steps.clip] = [V(0, 0.03, 0), O, down.clone().multiplyScalar(0.5), down];
      L.at[L.steps.clip] = V(0, top, z - (c96 ? 0.008 : 0.016));
      L.push = push;
      L.pushed = [0.6, 0.8];
    }
    // Rounds one by one, laid in the opening and pressed down (under a scope, from the right).
    const y = g.y + 0.004,
      rz = z - 0.004;
    b.part('round', [0, y, rz]);
    round(b, R, 0, y, rz);
    L.steps.round = c96 ? 'pistolRound' : scoped ? 'roundSide' : 'round';
    const off = scoped ? V(0.06, 0.012, 0.02) : V(0.03, 0.05, 0.01),
      in_ = V(0, -0.012, 0);
    L.keys[L.steps.round] = [[0, off], [0.33, 'near'], [0.37, 'near'], [0.68, off], [0.83, O], [0.9, in_], [1, off]];
    L.from[L.steps.round] = 0.35;
    L.left = 0.9;
    L.moves[L.steps.round] = [off, off.clone().multiplyScalar(0.5), O, in_];
    L.at[L.steps.round] = V(0, y, rz - R.len * 0.4);
  } else if (def.feed === 'gate' && P.cylinder) {
    // Behind the gate on the right side, into the chamber that stands there.
    const R = ROUNDS.nagant,
      c = P.cylinder.position,
      a = Math.PI / 2 - (4 * Math.PI) / 7,
      z = -0.0075;
    const x = Math.cos(a) * 0.0118,
      y = c.y + Math.sin(a) * 0.0118;
    b.part('round', [x, y, z]);
    round(b, R, x, y, z);
    L.steps.gateOpen = [[1, 'gate']];
    L.steps.round = 'gate';
    const off = V(0.022, 0.004, 0.055);
    // (Held up beside the hammer, where he sees it, before it goes in.)
    const seen = V(0.036, 0.03, 0.062);
    L.keys.gate = [[0, off], [0.29, 'near'], [0.32, 'near'], [0.54, seen], [0.6, seen], [0.74, V(0.008, 0, 0.044)], [0.9, V(0, 0, 0.004)], [0.92, V(0, 0, 0.004)], [1, off]];
    L.from.gate = 0.31;
    L.left = 0.9;
    L.moves.gate = [off, V(0.008, 0, 0.044), V(0.003, 0, 0.02), V(0, 0, 0.004)];
    L.at.gate = V(x, y, z - 0.002);
    L.spin = (2 * Math.PI) / (gun.meta.cylinderRounds || 7);
  } else if (def.feed === 'moon' && P.cylinder) {
    // Three rounds in a half-moon clip, twice, into the cylinder swung out.
    const R = ROUNDS.acp,
      c = P.cylinder.position,
      z = -0.0042;
    const at = c.clone().add(CRANE);
    for (const [k, n] of ['moon', 'moon2'].entries()) {
      b.part(n, [at.x, at.y, z]);
      for (let i = 0; i < 3; i++) {
        const a = Math.PI / 2 + ((i + 3 * k) * Math.PI) / 3;
        round(b, R, at.x + Math.cos(a) * 0.0135, at.y + Math.sin(a) * 0.0135, z);
      }
      const mid = Math.PI / 2 + ((1 + 3 * k) * Math.PI) / 3;
      for (const d of [-0.52, 0.52]) b.box({ x: at.x + Math.cos(mid + d) * 0.0112, y: at.y + Math.sin(mid + d) * 0.0112, z: z - 0.0022, w: 0.005, h: 0.0165, d: 0.0011, rz: mid + d, mat: lod ? 'brass' : 'steelBright', r: 0 });
    }
    L.steps.cylinderOut = L.steps.cylinderIn = 'crane';
    L.steps.moonIn = 'moon';
    const back = V(-0.012, 0.004, 0.06),
      in_ = V(0, 0, 0.002);
    L.keys.moon = [[0, 'pouch'], [0.12, 'pouch'], [0.3, back], [0.42, in_], [0.45, in_], [0.5, V(-0.01, 0, 0.04)], [0.63, 'near'], [0.66, 'near'], [0.8, back], [0.91, in_], [0.94, in_], [1, V(-0.01, 0, 0.03)]];
    L.from.moon = 0.12;
    L.moves.moon = [back, V(-0.004, 0, 0.03), in_];
    L.at.moon = V(at.x, at.y, z + 0.001);
  } else if (def.feed === 'single' && P.rocket) {
    // The rocket (a part of the gun already), its tail held, half way in; then
    // pushed home with the flat of the hand.
    const body = new THREE.Box3().setFromObject(P.body),
      box = new THREE.Box3().setFromObject(P.rocket);
    gun.root.updateMatrixWorld(true);
    const inv = gun.root.position; // (built at the origin)
    const end = body.max.z - inv.z,
      tail = box.max.z - inv.z,
      nose = box.min.z - inv.z;
    const hold = tail - 0.155; // on the boom ahead of the fins
    const half = end + 0.055 - hold,
      home = Math.max(0, end - tail) + 0.003;
    L.steps.load = [[0.62, 'rocket'], [0.87, 'rocketPush']];
    L.half = half;
    L.home = home;
    L.keys.rocket = [[0, 'pouch'], [0.24, 'pouch'], [0.42, V(0.012, 0, end - nose + 0.03)], [0.47, V(0, 0, end - nose + 0.012)], [0.6, V(0, 0, half)], [1, V(0, 0, half)]];
    L.keys.rocketPush = [[0, V(0, 0, half)], [0.7, V(0, 0, half)], [0.82, V(0, 0, home)], [0.87, V(0.03, -0.02, home + 0.12)], [1, V(0.03, -0.02, home + 0.12)]];
    L.from.rocket = 0.22;
    L.moves.rocket = [V(0, 0, end - nose), V(0, 0, half)];
    L.moves.rocketPush = [V(0, 0, half), V(0, 0, home)];
    L.at.rocket = V(0, 0, hold);
    L.at.rocketPush = V(0, 0, tail);
    L.mouth = V(0, 0, end);
  } else if (def.type === 'atRifle' && A.ejectionPort) {
    // One big round laid in the open breech; the bolt takes it in.
    const R = ROUNDS.ptrd,
      z = A.ejectionPort.z + 0.06;
    b.part('round', [0, 0.004, z]);
    round(b, R, 0, 0.004, z, 12);
    L.steps.load = [[0.56, 'shell'], [0.88, 'loadBolt']];
    const off = V(0.07, 0.045, 0.02),
      on = V(0.012, 0.014, 0);
    L.keys.shell = [[0, 'pouch'], [0.15, 'pouch'], [0.31, off.clone().add(V(0.01, 0.02, 0))], [0.37, off], [0.48, on], [0.5, on], [1, off]];
    L.from.shell = 0.14;
    L.left = 0.5;
    L.moves.shell = [off, on];
    L.at.shell = V(0, 0.004, z - 0.02);
  } else return null;

  const made = b.build('loose');
  L.root = made.root;
  L.root.visible = false;
  for (const [n, p] of Object.entries(made.parts)) if (n !== 'body') (L.items[n] = p), (p.userData.home = p.position.clone());
  L.root.traverse((o) => {
    if (o.isMesh) (o.castShadow = o.receiveShadow = false), (o.frustumCulled = false);
  });
  if (P.rocket) L.home0 = P.rocket.position.clone();
  // What is held in a job (a part of the gun or a loose thing), for the tools.
  L.held = (job) => (job.startsWith('rocket') ? P.rocket : job === 'crane' ? P.cylinder : job === 'loadBolt' ? P.bolt : L.items[/clip/i.test(job) ? 'clip' : job === 'moon' ? (L.second ? 'moon2' : 'moon') : 'round']);

  // Everything where it is u of the way through a step (null: none). pouch:
  // where he takes it from ({ pouch, near }: offsets, gun space); was: the last
  // step. Sets L.off for the hand.
  L.show = (step, u, dur, pouch, had) => {
    const I = L.items;
    for (const p of Object.values(I)) (p.visible = false), p.position.copy(p.userData.home), p.quaternion.identity(), p.scale.set(1, 1, 1);
    L.root.visible = true;
    const job = step && looseJob(L, step, u);
    L.off.set(0, 0, 0);
    if (job && L.keys[job]) along(L.keys[job], u, pouch, L.off);
    if (step === 'clip' && I.clip) {
      const k = span(u, ...L.pushed);
      I.clip.visible = I.strip.visible = u > L.from[job];
      I.clip.position.add(u < L.pushed[1] ? L.off : _v.set(0, -L.push, 0));
      if (u < L.pushed[0]) I.strip.position.add(L.off);
      // (They lie side by side in the magazine: drawn closer together, out of sight.)
      I.clip.scale.y = 1 - 0.5 * k;
      I.clip.position.y -= DEEPER * k;
    } else if (I.clip && had === 'clip' && /^bolt(Close|Forward)$/.test(step)) {
      // The bolt goes forward over them and throws the empty strip out.
      I.clip.visible = u < 0.75;
      I.clip.position.y -= L.push + DEEPER;
      I.clip.scale.y = 0.5;
      const t = Math.max(0, (u - 0.35) * dur);
      I.strip.visible = u < 0.95;
      I.strip.position.add(_v.set(0.9 * t, 1.3 * t - 4.9 * t * t, 0.5 * t));
      I.strip.rotation.set(-7 * t, 0, -11 * t);
    } else if (step === 'round' && L.steps.round && I.round) {
      const mine = u > L.from[job];
      I.round.visible = mine || had === 'round';
      const at = L.keys[job];
      if (mine && u < L.left) I.round.position.add(L.off);
      else I.round.position.add(L.spin ? O : at[at.length - 2][1]);
    } else if (had === 'round' && /^bolt(Close|Forward)$/.test(step) && I.round) {
      I.round.visible = u < 0.75;
      I.round.position.y -= 0.012;
    } else if (step === 'load' && L.keys.shell) {
      I.round.visible = u > L.from.shell && u < 0.82;
      if (u < L.left) I.round.position.add(L.off);
      else {
        // (Dropped into the breech, then taken forward by the bolt.)
        const on = L.keys.shell[5][1];
        I.round.position.addScaledVector(on, 1 - span(u, L.left, L.left + 0.03));
        I.round.position.z -= 0.09 * span(u, 0.68, 0.76);
      }
    } else if (step === 'moonIn' && I.moon) {
      L.second = u >= 0.63;
      I.moon.visible = u > L.from.moon;
      I.moon2.visible = u > 0.65;
      if (u < 0.45) I.moon.position.add(L.off);
      if (u < 0.94) I.moon2.position.add(L.off);
    } else if (I.moon && step === 'cylinderIn' && had === 'moonIn') {
      I.moon.visible = I.moon2.visible = true;
      const k = 1 - craneOut(step, u);
      for (const m of [I.moon, I.moon2]) m.position.addScaledVector(CRANE, -k);
    }
    if (P.rocket && step === 'load') {
      P.rocket.visible = u > L.from.rocket;
      // (Pushed home it stays there; his hand comes away from it.)
      if (job && u < 0.82) P.rocket.position.add(L.off);
      else P.rocket.position.z += L.home * (1 - span(u, 0.87, 0.95));
    }
  };
  return L;
}
const _v = V(0, 0, 0);
export const CRANE = V(-0.036, -0.012, 0); // where a cylinder swung out to the side ends up (m; soldierReload.js)
// How far a cylinder is swung out (0 .. 1).
export const craneOut = (step, u) => (step === 'cylinderOut' ? span(u, 0.45, 1) : step === 'moonIn' ? 1 : step === 'cylinderIn' ? 1 - span(u, 0.4, 0.8) : 0);
