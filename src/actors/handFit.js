// How the hands lie on each weapon: the fits worked out beforehand by
// tools/fit_hands.mjs (handHolds.js), unpacked once per weapon and looked up
// for the way he holds it now.
//
// A fit is given for a few turns of the hand round what it holds; between them
// it is mixed. Each is a row of numbers: where the hand lies off its plain
// place (its own frame, m: out of the palm, up toward the wrist, away from the
// thumb), each finger's two bends (rad) and the thumb's three turns (rad:
// soldierRig.js thumbRotations).
import { HOLDS } from './handHolds.js';

export const HOLD = {
  rolls: [-0.6, -0.45, -0.3, -0.15, 0, 0.15, 0.3], // the shooting hand's turns round the grip (rad)
  th: 4, // the support hand: rolls round the part,
  al: 3, // turns along it,
  slides: 3, // and places along it, back from its anchor
};
// The numbers in a row: [0..2] the shift, [3..5] the thumb's turns, then the
// middle, ring and little finger's bends, then the index: two bends and its
// spread (the shooting hand: along the frame, then the same on the trigger).
export const ROW = { shift: 0, thumb: 3, middle: 6, ring: 8, pinky: 10, index: 12, on: 15 };
export const ROW_R = 18,
  ROW_L = 15;
const UNIT = 1e-4; // of a radian, or a tenth of a millimetre's hundredth part

// (The tool's side: rows of whole numbers, two bytes each, as text.)
export function encodeHold(fit) {
  const out = {};
  for (const k of Object.keys(fit)) {
    if (k !== k.toUpperCase()) {
      out[k] = fit[k]; // (a plain number or two)
      continue;
    }
    const n = [];
    for (const F of fit[k]) {
      const f = F.fingers;
      const row = [...F.shift.map((x) => x / 1000), ...F.thumb, ...f.middle, ...f.ring, ...f.pinky];
      if (k === 'R') row.push(...F.along, ...F.on);
      else row.push(...f.index, 0);
      n.push(...row.map((x) => Math.round(x / UNIT)));
    }
    const b = new Uint8Array(Int16Array.from(n).buffer);
    out[k] = btoa(String.fromCharCode(...b));
  }
  return out;
}
export function decode(s) {
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return Float32Array.from(new Int16Array(b.buffer), (x) => x * UNIT);
}

const unpacked = new Map();
// The fit of a weapon by its model's name ('kar98k', 'kar98k+zf4'), or null:
// { R, L, F, V }: the shooting hand, the support hand's usual hold, a machine
// gun's barrel jacket on his feet, an upright front grip; slide, slideF: how
// far back along it the support hand may go (m); turn: the least and greatest
// turn of the shooting hand round the grip (rad).
export function fitOf(name) {
  name = (name || '').split('+')[0];
  let F = unpacked.get(name);
  if (F === undefined) {
    let h = HOLDS[name];
    if (typeof h === 'string') h = HOLDS[h];
    F = h ? Object.fromEntries(Object.entries(h).map(([k, s]) => [k, typeof s === 'string' ? decode(s) : k === 'turn' ? s.map((i) => HOLD.rolls[i]) : s])) : null;
    unpacked.set(name, F);
  }
  return F;
}

const part = (x, n) => (x <= 0 ? 0 : x >= n - 1 ? n - 2 : Math.floor(x));
// The shooting hand's row for a turn round the grip (rad), into out.
export function rightRow(F, roll, out) {
  const n = HOLD.rolls.length,
    x = ((roll - HOLD.rolls[0]) / (HOLD.rolls[n - 1] - HOLD.rolls[0])) * (n - 1);
  const i = part(x, n),
    w = Math.min(1, Math.max(0, x - i)),
    a = i * ROW_R;
  for (let k = 0; k < ROW_R; k++) out[k] = F[a + k] + (F[a + k + ROW_R] - F[a + k]) * w;
  return out;
}
// The support hand's row for its roll and turn (each 0..1 of the hold's range)
// and how far back it has slid (0..1), into out: added on top, times k (a mix
// of two holds is two calls, the first with fresh true).
export function leftRow(F, t, a, s, out, k = 1, fresh = true) {
  if (fresh) out.fill(0);
  const T = HOLD.th,
    A = HOLD.al;
  const L = F.length / (ROW_L * T * A);
  if (L < 1) {
    for (let j = 0; j < ROW_L; j++) out[j] += k * F[j]; // (an upright grip: one way only)
    return out;
  }
  t = Math.min(1, Math.max(0, t)) * (T - 1);
  a = Math.min(1, Math.max(0, a)) * (A - 1);
  s = Math.min(1, Math.max(0, s)) * (L - 1);
  const t0 = part(t, T),
    a0 = part(a, A),
    s0 = L > 1 ? part(s, L) : 0;
  for (let l = 0; l < (L > 1 ? 2 : 1); l++)
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 2; j++) {
        const w = k * (L > 1 ? (l ? s - s0 : 1 - s + s0) : 1) * (i ? t - t0 : 1 - t + t0) * (j ? a - a0 : 1 - a + a0);
        if (w === 0) continue;
        const o = ((s0 + l) * T * A + (t0 + i) * A + a0 + j) * ROW_L;
        for (let q = 0; q < ROW_L; q++) out[q] += w * F[o + q];
      }
  return out;
}
