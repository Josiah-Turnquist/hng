// A rider's own gun lies against his back, whatever he has on it: a man with a
// bare back and one with a full pack and a blanket roll carry it a hand's breadth
// apart. (At one place for all it hung in the air behind most of them.)
//
// His back once for each outfit: how far it comes out behind the middle of his
// chest, in small squares, as he stands. Then for each gun, once as he gets on:
// how far out it must be, held as it is, to touch that and go into nothing.
import * as THREE from 'three';
import { B, BIND } from '../actors/soldierRig.js';
import { skinPlaces } from './gunWay.js';

const CELL = 0.03, // (m)
  W = 22, // squares across him
  H = 40, // and up and down
  LOW = -0.75, // from here, seen from his chest (m)
  BARE = -9, // (nothing of him there)
  PRESSED = 0.006; // so far it presses into cloth (m)
const ON = new Set([B.hips, B.spine, B.chest, B.neck, B.shoulderL, B.shoulderR]);
const now = new Float32Array(W * H); // (his back as he sits, seen from his chest)
const backs = new Map(); // (by the outfit: a few dozen in a battle)

function backOf(model) {
  // (The middle level of detail if he has it: it is all there, in fewer pieces.)
  const l = model.meshes[1]?.length ? 1 : model.meshes.findIndex((m) => m.length);
  if (l < 0) return null;
  const key = model._worn[l];
  let back = backs.get(key);
  if (back) return back;
  if (backs.size > 200) backs.clear();
  backs.set(key, (back = { at: new Float32Array(W * H).fill(BARE), on: new Uint8Array(W * H) }));
  const { attributes, index } = model.meshes[l][0].geometry,
    P = attributes.position,
    I = attributes.skinIndex,
    c = BIND[B.chest];
  const x = [0, 0, 0],
    y = [0, 0, 0],
    z = [0, 0, 0];
  for (let i = 0; i + 2 < index.count; i += 3) {
    let on = true,
      bone = 0;
    for (let k = 0; k < 3 && on; k++) {
      const v = index.getX(i + k);
      on = ON.has(I.getX(v));
      bone = I.getX(v);
      x[k] = (P.getX(v) - c.x) / CELL + W / 2;
      y[k] = (P.getY(v) - c.y - LOW) / CELL;
      z[k] = P.getZ(v) - c.z;
    }
    if (!on || (z[0] < 0 && z[1] < 0 && z[2] < 0)) continue;
    // (Every square whose middle it covers, and those at its corners.)
    for (let k = 0; k < 3; k++) put(back, x[k], y[k], z[k], bone);
    const d = (y[1] - y[2]) * (x[0] - x[2]) + (x[2] - x[1]) * (y[0] - y[2]);
    if (Math.abs(d) < 1e-6) continue;
    for (let Y = Math.floor(Math.min(...y)); Y <= Math.max(...y); Y++)
      for (let X = Math.floor(Math.min(...x)); X <= Math.max(...x); X++) {
        const a = ((y[1] - y[2]) * (X + 0.5 - x[2]) + (x[2] - x[1]) * (Y + 0.5 - y[2])) / d,
          b = ((y[2] - y[0]) * (X + 0.5 - x[2]) + (x[0] - x[2]) * (Y + 0.5 - y[2])) / d;
        if (a >= 0 && b >= 0 && a + b <= 1) put(back, X, Y, a * z[0] + b * z[1] + (1 - a - b) * z[2], bone);
      }
  }
  return back;
}
function put(back, x, y, z, bone) {
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = x + y * W;
  if (z > back.at[i]) (back.at[i] = z), (back.on[i] = bone);
}
// As he sits now: his back bent, what hangs on his belt gone with his hips.
function bent({ at, on }, mp) {
  now.fill(BARE);
  const c = BIND[B.chest];
  _q.copy(mp.q[B.chest]).invert();
  for (const b of ON) {
    // (From how it is seen from his chest as he stands to how it is seen from it now.)
    _m.makeRotationFromQuaternion(_q2.copy(_q).multiply(mp.q[b]));
    _m.setPosition(_p.copy(mp.p[b]).sub(mp.p[B.chest]).applyQuaternion(_q));
    const e = _m.elements,
      o = BIND[b];
    for (let i = 0; i < at.length; i++) {
      if (on[i] !== b || at[i] === BARE) continue;
      const x = ((i % W) + 0.5 - W / 2) * CELL + c.x - o.x,
        y = (Math.floor(i / W) + 0.5) * CELL + LOW + c.y - o.y,
        z = at[i] + c.z - o.z;
      const X = Math.floor((e[0] * x + e[4] * y + e[8] * z + e[12]) / CELL + W / 2),
        Y = (e[1] * x + e[5] * y + e[9] * z + e[13] - LOW) / CELL,
        Z = e[2] * x + e[6] * y + e[10] * z + e[14];
      if (X < 0 || X >= W) continue;
      for (const h of [-0.3, 0.3]) {
        const n = X + Math.floor(Y + h) * W;
        if (n >= 0 && n < now.length && Z > now[n]) now[n] = Z;
      }
    }
  }
}

const _p = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _m = new THREE.Matrix4();
// How much further out from his chest his gun has to be (m, less than 0: nearer)
// than at G, for it to lie on his back.
export function toBack(model) {
  const { arms, mp, gun } = model,
    back = gun && arms.info && backOf(model);
  if (!back) return 0;
  bent(back, mp);
  const [P, n] = skinPlaces(arms.info, gun);
  _q.copy(mp.q[B.chest]).invert();
  const at = _p.copy(arms.G.p).sub(mp.p[B.chest]).applyQuaternion(_q);
  const e = _m.makeRotationFromQuaternion(_q.multiply(arms.G.q)).elements;
  let most = -1;
  for (let i = 0; i < n; i += 3) {
    const a = P[i],
      b = P[i + 1],
      c = P[i + 2];
    const x = Math.floor((e[0] * a + e[4] * b + e[8] * c + at.x) / CELL + W / 2),
      y = Math.floor((e[1] * a + e[5] * b + e[9] * c + at.y - LOW) / CELL);
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    const d = now[x + y * W] - (e[2] * a + e[6] * b + e[10] * c + at.z);
    if (d > most) most = d;
  }
  return most > -1 ? most - PRESSED : 0;
}
