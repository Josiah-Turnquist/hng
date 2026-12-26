// A tank gun's recoil as it is drawn: only the barrel runs back into its shield
// and out again. The rules know nothing of it: where the shots leave from and the
// plates that stop bullets are the vehicle's own affair (tracked.js).
import * as THREE from 'three';

const BACK = 0.06, // how long the barrel takes to run back (s),
  OUT = 0.5; // and out again
const STROKE = 0.3,
  LIGHT = 0.18; // how far, and on a light tank (m)

// How far back the barrel is so long after the shot (0..1).
export function ranBack(t) {
  if (t < 0 || t >= BACK + OUT) return 0;
  if (t < BACK) return Math.sin((Math.PI / 2) * (t / BACK));
  const u = (t - BACK) / OUT;
  return 1 - u * u * (3 - 2 * u);
}

// The triangles of a mesh by whether they are the barrel's: the pieces that reach
// well out along the gun (not the shield, its sleeve or the machine gun beside it).
// Worked out once for each kind of gun: { moves, stays } (null where there are none).
// Small pieces that share a mesh with the barrel (the hole of the machine gun, the
// sight's glass) go back with it, into the shield: nobody sees it, and it costs no
// mesh of its own.
const cuts = new WeakMap();
function cut(geo, tip) {
  let c = cuts.get(geo);
  if (c) return c;
  const P = geo.attributes.position,
    ix = geo.index;
  const n = ix ? ix.count : P.count;
  const corner = new Map(),
    up = [],
    low = [],
    left = [],
    right = [];
  const find = (a) => {
    while (up[a] !== a) a = up[a] = up[up[a]];
    return a;
  };
  const at = (k) => {
    const key = `${Math.round(P.getX(k) * 2000)},${Math.round(P.getY(k) * 2000)},${Math.round(P.getZ(k) * 2000)}`;
    let a = corner.get(key);
    if (a === undefined) {
      corner.set(key, (a = up.length));
      up.push(a);
      low.push(P.getZ(k));
      left.push(P.getX(k));
      right.push(P.getX(k));
    }
    return a;
  };
  const of = [];
  for (let i = 0; i < n; i++) {
    of.push(at(ix ? ix.getX(i) : i));
    if (i % 3) {
      const a = find(of[i - (i % 3)]),
        b = find(of[i]);
      up[b] = a;
      low[a] = Math.min(low[a], low[b]);
      left[a] = Math.min(left[a], left[b]);
      right[a] = Math.max(right[a], right[b]);
    }
  }
  const moves = [],
    stays = [];
  let wide = 0;
  for (let i = 0; i < n; i++) {
    const a = find(of[i]);
    const barrel = low[a] < tip * 0.6;
    if (!barrel) wide = Math.max(wide, right[a] - left[a]);
    (barrel ? moves : stays).push(ix ? ix.getX(i) : i);
  }
  const make = (list) => {
    const g = new THREE.BufferGeometry();
    for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    g.setIndex(list);
    g.boundingSphere = geo.boundingSphere?.clone() ?? null;
    return g;
  };
  // (A mesh that is all one or the other needs no cutting.)
  if (!moves.length) c = { moves: null, stays: geo };
  else if (wide < 0.4) c = { moves: geo, stays: null };
  else c = { moves: make(moves), stays: make(stays) };
  cuts.set(geo, c);
  return c;
}

export class GunRecoil {
  constructor(gun, muzzleZ, light) {
    this.gun = gun;
    this.tip = muzzleZ; // (in the gun's own space, forward is -z)
    this.stroke = light ? LIGHT : STROKE;
    this.t = Infinity; // since the shot (s)
    this.list = null;
  }

  fired() {
    this.t = 0;
    if (this.list) return;
    // Each mesh of the gun: moved whole, left, or drawn in two pieces while the
    // barrel is on its way (at rest it is the one mesh again).
    this.list = [];
    for (const m of this.gun.children) {
      if (!m.isMesh || m.userData.shadowProxy || m.userData.damageMarks || m.isInstancedMesh) continue;
      const c = cut(m.geometry, this.tip);
      if (!c.moves) continue;
      this.list.push({ m, whole: !c.stays, geo: m.geometry, ...c, twin: null });
    }
  }

  // Drawn, dt after the last time.
  update(dt) {
    if (this.t === Infinity) return;
    const back = ranBack(this.t) * this.stroke;
    this.t += dt;
    const over = this.t >= BACK + OUT + dt;
    for (const e of this.list) {
      if (!e.whole) {
        if (!e.twin) {
          e.twin = e.m.clone(false);
          e.twin.geometry = e.moves;
          this.gun.add(e.twin);
        }
        e.m.geometry = over ? e.geo : e.stays;
        e.twin.material = e.m.material;
        e.twin.visible = !over;
        e.twin.position.z = back;
      } else e.m.position.z = over ? 0 : back;
    }
    if (over) this.t = Infinity;
  }
}
