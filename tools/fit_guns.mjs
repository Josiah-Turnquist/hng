// How low each tank's gun can be drawn before its barrel goes into the tank's
// own hull (over the engine deck, mostly), all the way round. Worked out from
// the drawn models and written to src/vehicles/gunRests.js.
//
//   node tools/fit_guns.mjs [--dry]
import * as THREE from 'three';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Ride, TANKS } from './seatScene.mjs';

const EVERY = 5; // degrees
const GAP = 0.01; // m left between them
const DEG = Math.PI / 180;

// The surface of the hull (its own space), a point every 2 cm or so.
export function hullPoints(v) {
  const root = v.model.root;
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const parts = new Set(Object.entries(v.model.parts).filter(([n]) => n !== 'body' && n !== 'far').map(([, p]) => p));
  const out = [];
  const a = new THREE.Vector3(),
    b = a.clone(),
    c = a.clone(),
    M = new THREE.Matrix4();
  const walk = (o) => {
    if (o !== root && parts.has(o)) return;
    if (o.isMesh && !o.isInstancedMesh && !o.userData.shadowProxy) {
      M.multiplyMatrices(inv, o.matrixWorld);
      const P = o.geometry.attributes.position,
        I = o.geometry.index;
      for (let i = 0, n = I ? I.count : P.count; i < n; i += 3) {
        const [x, y, z] = [0, 1, 2].map((k) => (I ? I.getX(i + k) : i + k));
        a.fromBufferAttribute(P, x).applyMatrix4(M);
        b.fromBufferAttribute(P, y).applyMatrix4(M).sub(a);
        c.fromBufferAttribute(P, z).applyMatrix4(M).sub(a);
        const m = Math.max(1, Math.ceil(Math.max(b.length(), c.length()) / 0.02));
        for (let s = 0; s <= m; s++) for (let t = 0; t <= m - s; t++) out.push([a.x + (b.x * s + c.x * t) / m, a.y + (b.y * s + c.y * t) / m, a.z + (b.z * s + c.z * t) / m]);
      }
    }
    for (const k of o.children) walk(k);
  };
  walk(root);
  return out;
}

// How thick the barrel is, each 5 cm from the gun's pivot, ahead of its shield.
export function barrel(v) {
  const r = [];
  for (const m of v.model.parts.gun.children) {
    if (!m.isMesh || m.userData.shadowProxy) continue;
    const P = m.geometry.attributes.position;
    const I = m.geometry.index;
    for (let i = 0; i < (I ? I.count : P.count); i += 3) {
      const t = [0, 1, 2].map((k) => (I ? I.getX(i + k) : i + k)).map((j) => [-P.getZ(j), Math.hypot(P.getX(j), P.getY(j))]);
      const from = Math.min(...t.map((x) => x[0])),
        to = Math.max(...t.map((x) => x[0]));
      for (let k = Math.max(0, Math.floor(from / 0.05)); k <= to / 0.05; k++) r[k] = Math.max(r[k] || 0, ...t.map((x) => x[1]));
    }
  }
  let k = r.length - 1;
  while (k > 0 && (r[k] || 0) < 0.19) k--;
  return r.map((x, i) => (i > k ? x : 0));
}

// How deep (m) the barrel is drawn in the hull, laid as low as it goes, the
// turret turned a degrees.
export function inHull(v, a) {
  const kept = (v._forGuns ||= { hull: hullPoints(v), R: barrel(v) });
  v.turretYaw = a * DEG;
  v.gunElev = v.def.turret.elevation[0] * DEG;
  v.syncModel(0);
  v.model.root.updateMatrixWorld(true);
  const m = v.model.parts.gun.children.find((o) => o.isMesh && !o.userData.shadowProxy);
  const e = new THREE.Matrix4().copy(m.matrixWorld).invert().multiply(v.model.root.matrixWorld).elements;
  let deep = 0;
  for (const [x, y, z] of kept.hull) {
    const r = kept.R[Math.floor(-(e[2] * x + e[6] * y + e[10] * z + e[14]) / 0.05)];
    if (r) deep = Math.max(deep, r - Math.hypot(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13]));
  }
  return deep;
}

export function rests(v, every = EVERY) {
  const hull = hullPoints(v),
    R = barrel(v);
  const T = v.partPivots.turret,
    G = v.partPivots.gun;
  const out = [];
  for (let a = 0; a < 360; a += every) {
    const c = Math.cos(a * DEG),
      s = Math.sin(a * DEG);
    let low = -90;
    for (const p of hull) {
      const x0 = p[0] - T.x,
        z0 = p[2] - T.z;
      const x = c * x0 - s * z0 - (G.x - T.x),
        d = -(s * x0 + c * z0 - (G.z - T.z)),
        y = p[1] - G.y;
      if (d <= 0) continue;
      const r = (R[Math.floor(Math.hypot(d, y) / 0.05)] || 0) + GAP;
      if (r <= GAP || Math.abs(x) >= r) continue;
      low = Math.max(low, (Math.atan2(y, d) + Math.asin(Math.min(1, Math.sqrt(r * r - x * x) / Math.hypot(d, y)))) / DEG);
    }
    out.push(low);
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const all = {};
  for (const id of TANKS) {
    const v = new Ride(id, []).v;
    // (Looked at twice as often, and the highest of the three round each.)
    const f = rests(v, EVERY / 2);
    const e = f.filter((_, i) => i % 2 === 0).map((x, i) => Math.max(x, f[2 * i + 1], f[(2 * i - 1 + f.length) % f.length]));
    all[id] = e.map((x) => Math.max(-20, Math.round(x * 10) / 10));
    console.log(id.padEnd(14), 'lowest by the game', v.def.turret.elevation[0], ' by the hull', all[id].join(' '));
  }
  if (!process.argv.includes('--dry'))
    fs.writeFileSync(
      new URL('../src/vehicles/gunRests.js', import.meta.url),
      `// Written by tools/fit_guns.mjs, not by hand: how low (degrees) each tank's gun
// can be drawn before its barrel goes into its own hull, for every ${EVERY} degrees
// the turret is turned to the left. For the picture only: see _restGun.
export const GUN_RESTS = {
${Object.entries(all).map(([id, l]) => `  // prettier-ignore\n  ${id}: [${l.join(', ')}],`).join('\n')}
};
`,
    );
}
