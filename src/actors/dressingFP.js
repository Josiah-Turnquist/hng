// Seeing to his own wound, as he sees it (viewmodel.js plays it): the gun is
// down out of the picture, his left forearm lies across in front of him, and
// the right hand winds a bandage round it, turn after turn, off a roll. What is
// drawn: the roll, the strip from it to the arm, and the band that grows there.
import * as THREE from 'three';
import { B, BIND, LEN, gripCenter, quatFromAxes } from './soldierRig.js';
import { armIK } from './soldierFP.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (a, b, t) => ((t = Math.min(1, Math.max(0, (t - a) / (b - a)))), t * t * (3 - 2 * t));
// How long the gun takes down and the hands up, and back again (s, for the
// game's 3.2 s of a bandage; a shorter one goes quicker).
export const DRESS = { down: 0.3, up: 0.3, away: 0.26, back: 0.4 };
const WRIST = V(0.075, -0.072, -0.47), // the left wrist, in camera space (m)
  ALONG = 0.105, // how far up the arm from it the bandage goes
  WIDE = 0.055, // the bandage's width
  ROLL = 0.017, // the roll's radius, full
  ORBIT = 0.05, // how far off the band the roll is carried round
  TURN = 0.62; // s for a turn
const LOW = 0.42; // m the hands come up from below the picture
// Each arm in camera space: its shoulder, and which way the elbow bends.
export const DRESS_ARM = {
  [1]: { shoulder: V(0.24, -0.4, -0.02), pole: V(0.5, -1, 0.1) },
  [-1]: { shoulder: V(-0.26, -0.36, 0.02), pole: V(-1, -0.5, 0.1) },
};
const CURL = { [1]: [0.62, 0.5, 0.55], [-1]: [0.72, 0.62, 0.5] };

const _x = V(0, 0, 0),
  _y = V(0, 0, 0),
  _z = V(0, 0, 0),
  _u = V(0, 0, 0),
  _w = V(0, 0, 0),
  _c = V(0, 0, 0),
  _S = V(0, 0, 0),
  _E = V(0, 0, 0),
  _q = new THREE.Quaternion();

// A hand whose fingers point along f and whose palm faces n.
function turnHand(side, f, n, q) {
  _y.copy(f).normalize().negate();
  _x.copy(n).multiplyScalar(-side);
  _x.addScaledVector(_y, -_x.dot(_y)).normalize();
  return quatFromAxes(_x, _y, _z.crossVectors(_x, _y), q);
}

export class Dressing {
  constructor() {
    const cloth = (this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide }));
    cloth.name = 'dressing';
    this.root = new THREE.Group();
    this.root.visible = false;
    const mesh = (g) => {
      const m = new THREE.Mesh(g, cloth);
      m.frustumCulled = false;
      this.root.add(m);
      return m;
    };
    this.band = mesh(tube(1, 1, 28, 10, 0.03));
    this.roll = mesh(roll());
    this.strip = mesh(tint(new THREE.PlaneGeometry(1, 1), () => 1));
    this.hand = { [1]: { p: V(0, 0, 0), q: new THREE.Quaternion() }, [-1]: { p: V(0, 0, 0), q: new THREE.Quaternion() } };
    this.radius = 0.045;
    this.of = null;
  }

  // As thick as his forearm is there, sleeve and all.
  fit(mesh) {
    if (this.of === mesh.geometry) return;
    this.of = mesh.geometry;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const a = BIND[B.forearmL],
      d = _u.copy(BIND[B.handL]).sub(a).normalize();
    let r = 0;
    for (let i = 0; i < position.count; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === B.forearmL) w += skinWeight.getComponent(i, k);
      if (w < 0.5) continue;
      _w.fromBufferAttribute(position, i).sub(a);
      const l = LEN.forearm - _w.dot(d);
      if (Math.abs(l - ALONG) > WIDE * 0.6) continue;
      r = Math.max(r, _w.addScaledVector(d, -_w.dot(d)).length());
    }
    this.radius = Math.min(0.065, Math.max(0.03, r)) + 0.001;
  }

  // Where both hands are at t of dur, in camera space (this.hand), and how the
  // bandage goes.
  pose(t, dur) {
    const k = Math.min(1, dur / 3.2);
    const from = DRESS.down * k,
      on = from + DRESS.up * k,
      end = dur - DRESS.back * k,
      off = end - DRESS.away * k;
    const up = smooth(from, on, t) * (1 - smooth(off, end, t));
    // Whole turns, however long there is.
    const turns = Math.max(1, Math.round((off - on) / (TURN * k)));
    const u = Math.min(1, Math.max(0, (t - on) / (off - on - 0.12 * k)));
    this.done = u * turns;
    this.of1 = u;
    const a = 1.9 + this.done * Math.PI * 2;
    const L = this.hand[-1],
      R = this.hand[1];
    // (The arm gives a little as he pulls the bandage tight, once a turn.)
    L.p.copy(WRIST);
    L.p.y -= LOW * (1 - up) - 0.004 * Math.sin(a);
    L.p.z += 0.12 * (1 - up);
    armIK(DRESS_ARM[-1].shoulder, L.p, DRESS_ARM[-1].pole, _S, _E);
    const f = (this.f ||= V(0, 0, 0)).copy(L.p).sub(_E).normalize();
    turnHand(-1, f, _w.set(0, -0.45, 0.9), L.q);
    // Round the arm: from over it toward him, under it and up behind.
    const top = _u.set(0, 1, 0).addScaledVector(f, -f.y).normalize(),
      near = _c.crossVectors(f, top);
    if (near.z < 0) near.negate();
    const r = this.radius + ORBIT;
    const O = (this.out ||= V(0, 0, 0)).set(0, 0, 0).addScaledVector(top, Math.sin(a)).addScaledVector(near, Math.cos(a));
    const mid = (this.mid ||= V(0, 0, 0)).copy(L.p).addScaledVector(f, -ALONG);
    this.at = (this.at || V(0, 0, 0)).copy(mid).addScaledVector(O, r);
    // (His fingers point to it across the arm, the palm turned some of the way
    // to it as the hand goes round.)
    const n = _w.set(-0.25, -0.76, 0.02).addScaledVector(O, -0.35);
    turnHand(1, _y.set(-0.72, 0.44, -0.42).addScaledVector(O, -0.2), n, R.q);
    // (The roll between the thumb and the first fingers' ends.)
    R.p.copy(this.at).addScaledVector(gripCenter(1, 0.016, _z).setY(-0.118).applyQuaternion(R.q), -1);
    // (It comes in from his right, and goes away there.)
    const far = 1 - smooth(on - 0.14 * k, on, t) + smooth(off - 0.12 * k, off, t);
    R.p.x += 0.1 * far;
    R.p.y -= 0.05 * far;
    this.at.x += 0.1 * far;
    this.at.y -= 0.05 * far;
    this.seen = t > from && t < end;
    return this;
  }

  // The cloth, drawn at the arm as it is: cam the camera, bones the arms'.
  draw(cam, bones) {
    const g = this.root;
    g.visible = this.seen;
    if (!this.seen) return;
    const w = bones[B.handL].position,
      e = bones[B.forearmL].position;
    const f = _u.copy(w).sub(e).normalize();
    const mid = _c.copy(w).addScaledVector(f, -ALONG);
    const at = _E.copy(this.at).applyQuaternion(cam.quaternion).add(cam.position);
    const out = _w.copy(at).sub(mid);
    out.addScaledVector(f, -out.dot(f)).normalize();
    // The band: x round it, from where the first turn began to where the strip
    // comes off it, then all the way round and thicker.
    const n = this.done,
      R = this.radius + 0.0012 * n;
    quatFromAxes(out, f, _x.crossVectors(out, f), this.band.quaternion);
    this.band.position.copy(mid);
    this.band.scale.set(R, WIDE * (1 + 0.09 * Math.min(3, n)), R);
    this.band.visible = n > 0.02;
    const ring = this.band.geometry.userData;
    this.band.geometry.setDrawRange(0, Math.max(1, Math.ceil(Math.min(1, n) * ring.seg)) * ring.per);
    // The roll, smaller as it is used up, turning as it is unwound.
    const size = 1 - 0.4 * this.of1;
    quatFromAxes(out, f, _x.crossVectors(out, f), this.roll.quaternion);
    this.roll.quaternion.multiply(_q.setFromAxisAngle(_y.set(0, 1, 0), -n * 9));
    this.roll.position.copy(at);
    this.roll.scale.set(ROLL * size, WIDE, ROLL * size);
    // The strip between: from the band's edge to the roll's.
    const side = _x.crossVectors(f, out).normalize();
    const p0 = _S.copy(mid).addScaledVector(out, R * 0.6).addScaledVector(side, R * 0.8),
      p1 = _z.copy(at).addScaledVector(side, ROLL * size);
    const d = p1.sub(p0),
      l = d.length();
    this.strip.visible = n > 0.02 && this.of1 < 1;
    this.strip.position.copy(p0).addScaledVector(d, 0.5);
    this.strip.scale.set(WIDE * 0.96, l, 1);
    d.divideScalar(l);
    quatFromAxes(f, d, _y.crossVectors(f, d), this.strip.quaternion);
  }

  dispose() {
    for (const m of this.root.children) m.geometry.dispose();
    this.mat.dispose();
    this.root.removeFromParent();
  }
}
export { CURL as DRESS_CURL };

const CLOTH = [0.64, 0.57, 0.43]; // unbleached cotton (linear)
function tint(g, shade) {
  const { position } = g.attributes;
  const c = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const k = shade(position.getX(i), position.getY(i), position.getZ(i), i);
    for (let j = 0; j < 3; j++) c[i * 3 + j] = CLOTH[j] * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
// The wound band: a sleeve along Y, a little uneven where the turns overlap,
// its triangles in order round it, so that it can be drawn as far as it is wound.
function tube(r, h, seg, rows, uneven) {
  const pos = [],
    nor = [],
    idx = [],
    shade = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    for (let j = 0; j <= rows; j++) {
      const v = j / rows - 0.5;
      const lap = ((j + 2 * (i / seg)) % 3) / 3; // (each turn's edge over the last)
      const rr = r * (1 + uneven * lap - (j === 0 || j === rows ? uneven * 1.6 : 0));
      pos.push(Math.cos(a) * rr, h * v, -Math.sin(a) * rr);
      nor.push(Math.cos(a), 0, -Math.sin(a));
      shade.push(lap < 0.2 ? 0.72 : 0.92 + 0.08 * lap);
    }
  }
  for (let i = 0; i < seg; i++)
    for (let j = 0; j < rows; j++) {
      const a = i * (rows + 1) + j,
        b = a + rows + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  tint(g, (x, y, z, i) => shade[i]);
  g.userData = { seg, per: rows * 6 };
  return g;
}
// The roll: its ends show the turns it is wound in.
function roll() {
  const pos = [],
    nor = [],
    idx = [],
    shade = [];
  const seg = 20,
    rings = [
      [0.12, 0.5, 0.5, 1],
      [0.5, 0.5, 0.95, 1],
      [0.75, 0.5, 0.6, 1],
      [1, 0.5, 0.95, 1],
      [1, 0.5, 1, 0],
      [1, -0.5, 1, 0],
      [1, -0.5, 0.95, -1],
      [0.75, -0.5, 0.6, -1],
      [0.5, -0.5, 0.95, -1],
      [0.12, -0.5, 0.5, -1],
    ];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    for (const [r, y, s, up] of rings) {
      pos.push(Math.cos(a) * r, y, -Math.sin(a) * r);
      nor.push(up ? 0 : Math.cos(a), up, up ? 0 : -Math.sin(a));
      shade.push(s);
    }
  }
  const n = rings.length;
  for (let i = 0; i < seg; i++)
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j,
        b = a + n;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return tint(g, (x, y, z, i) => shade[i]);
}
