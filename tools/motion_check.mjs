// How the vehicles and the men in them move, frame by frame: does anything
// slide, float, jump or go through anything? Each machine is driven by the
// game's own physics (or follows another as a player's machine does online) and
// drawn by the game's own code, sixty times a second, and the drawn parts are
// watched. Whatever looks wrong is listed, the worst first, and added up.
//
//   node tools/motion_check.mjs [--top n] [vehicle ids]
//
// Kinds:
//   turning     a wheel, sprocket, idler or roller whose rim does not keep up with
//               the ground or the track under it (cm lost for each metre)
//   track       links that slide over the ground (cm for each metre, beyond
//               what the tank really slips)
//   ground      a tire or track above the ground, or in it (cm)
//   bodywork    a tire inside a mudguard, a mount or the body (cm)
//   gun         a tank's barrel that does not run back, or takes its shield with
//               it, or a muzzle that is not where the shot leaves from (cm)
//   jump        a man's body moved in one frame (cm, getting in and out, killed)
//   head        a driver looking dead ahead in a turn (degrees he ought to turn)
//   dead        a dead man left inside the machine, or standing beside it (cm)
import * as THREE from 'three';
import { pathToFileURL } from 'node:url';
import { Ride, RIDES, TANKS, makeGame, makeVehicle, theGround, crewOne } from './seatScene.mjs';
import { vehicleShape } from './seatShape.mjs';

const DT = 1 / 60;
const M = new THREE.Matrix4(),
  V = () => new THREE.Vector3();
const _p = V(),
  _p2 = V(),
  _q = new THREE.Quaternion();
const WHEEL = /^(wheel|road|roller|sprocket|idler)/;

// Every point of a part (its own space), and the radius of its tread.
const kept = new Map();
function pointsOf(id, name, part) {
  const key = `${id} ${name}`;
  if (kept.has(key)) return kept.get(key);
  const seen = new Map();
  let R = 0;
  part.updateMatrixWorld(true);
  const inv = part.matrixWorld.clone().invert();
  const walk = (o) => {
    if (o !== part && Object.hasOwn(o.userData, 'vehiclePart')) return;
    if (o.isMesh && !o.userData.shadowProxy && !o.isInstancedMesh) {
      M.multiplyMatrices(inv, o.matrixWorld);
      const P = o.geometry.attributes.position;
      for (let i = 0; i < P.count; i++) {
        const v = V().fromBufferAttribute(P, i).applyMatrix4(M);
        R = Math.max(R, Math.hypot(v.y, v.z));
        seen.set(`${Math.round(v.x / 0.012)},${Math.round(v.y / 0.012)},${Math.round(v.z / 0.012)}`, v);
      }
    }
    for (const c of o.children) walk(c);
  };
  walk(part);
  const out = { pts: [...seen.values()], R };
  kept.set(key, out);
  return out;
}

// The machine watched, and the wheels of it that turn.
class Watch {
  constructor(v) {
    this.v = v;
    this.parts = Object.entries(v.model.parts)
      .filter(([n]) => WHEEL.test(n))
      .map(([name, part]) => ({ name, part, ...pointsOf(v.def.id, name, part), q: part.quaternion.clone(), at: part.getWorldPosition(V()), lost: 0, run: 0, on: true }));
    this.dist = v.trackDist?.slice();
    const T = v.trackRenderer;
    if (T) this.links = T.meshes.map((m) => ({ m, was: m.instanceMatrix.array.slice(), root: v.model.root.matrixWorld.clone(), lost: 0, run: 0 }));
  }
  // The angle a part turned about its axle since the last frame, times its radius.
  frame() {
    const v = this.v;
    const td = v.trackDist;
    for (const w of this.parts) {
      _q.copy(w.q).invert().multiply(w.part.quaternion);
      const turned = -2 * Math.atan2(_q.x, _q.w);
      let ang = turned;
      if (ang > Math.PI) ang -= 2 * Math.PI;
      if (ang < -Math.PI) ang += 2 * Math.PI;
      const now = w.part.getWorldPosition(V());
      let gone, R;
      if (td) {
        const t = v.model.meta.track;
        const i = /R\d*$/.test(w.name) ? 1 : 0;
        gone = td[i] - this.dist[i];
        R = w.name.startsWith('sprocket') ? t.sprocketRadius : w.R;
      } else {
        // The way the wheel points, on the ground.
        const f = V().set(1, 0, 0).applyQuaternion(w.part.getWorldQuaternion(_q)).cross(V().set(0, 1, 0)).negate().normalize();
        gone = now.clone().sub(w.at).dot(f);
        R = w.R;
      }
      w.lost += Math.abs(ang * R - gone);
      w.run += Math.abs(gone);
      w.q.copy(w.part.quaternion);
      w.at.copy(now);
    }
    if (this.links) {
      const root = v.model.root.matrixWorld;
      this.links.forEach((L, i) => {
        const A = L.m.instanceMatrix.array;
        const slid = [];
        const real = V();
        const fwd = V().set(0, 0, -1).transformDirection(root);
        for (let k = 0; k < L.m.count; k++) {
          const o = k * 16;
          if (A[o + 13] > 0.08 || L.was[o + 13] > 0.08 || Math.abs(A[o + 14] - L.was[o + 14]) > 1) continue;
          _p.set(A[o + 12], A[o + 13], A[o + 14]).applyMatrix4(root);
          _p2.set(L.was[o + 12], L.was[o + 13], L.was[o + 14]).applyMatrix4(L.root);
          slid.push(_p.sub(_p2).dot(fwd));
        }
        slid.sort((a, b) => a - b);
        // (How far the hull went on that side.)
        const x = (i ? 1 : -1) * v.trackRenderer.offsetX;
        const hull = V().set(x, 0, 0).applyMatrix4(root).sub(_p.set(x, 0, 0).applyMatrix4(L.root)).dot(fwd);
        const track = td[i] - this.dist[i];
        if (slid.length) L.lost += Math.abs(slid[slid.length >> 1] - (hull - track));
        L.run += Math.abs(track);
        L.was.set(A);
        L.root.copy(root);
      });
      this.dist = td.slice();
    }
  }
  turning(state, out) {
    for (const w of this.parts) if (w.run > 0.5) out.push({ kind: 'turning', what: w.name, state, n: (100 * w.lost) / w.run });
    for (const [i, L] of (this.links || []).entries()) if (L.run > 0.5) out.push({ kind: 'track', what: i ? 'right links' : 'left links', state, n: (100 * L.lost) / L.run });
  }
}

const hf = theGround();
// How far the lowest of each tire (or link) is off the ground.
function grounded(v, state, out) {
  v.model.root.updateMatrixWorld(true);
  for (const [name, part] of Object.entries(v.model.parts)) {
    if (!name.startsWith('wheel')) continue;
    let low = Infinity;
    for (const p of pointsOf(v.def.id, name, part).pts) {
      _p.copy(p).applyMatrix4(part.matrixWorld);
      low = Math.min(low, _p.y - hf.getHeight(_p.x, _p.z));
    }
    out.push({ kind: 'ground', what: `${name} ${low > 0 ? 'above' : 'in'} it`, state, n: Math.abs(low) * 100 });
  }
  for (const m of v.trackRenderer?.meshes || []) {
    const A = m.instanceMatrix.array;
    let low = Infinity;
    for (let k = 0; k < m.count; k++) {
      _p.set(A[k * 16 + 12], A[k * 16 + 13] - v.trackRenderer.thick / 2, A[k * 16 + 14]).applyMatrix4(v.model.root.matrixWorld);
      low = Math.min(low, _p.y - hf.getHeight(_p.x, _p.z));
    }
    out.push({ kind: 'ground', what: `track ${low > 0 ? 'above' : 'in'} it`, state, n: Math.abs(low) * 100 });
  }
}

// Tires against everything that is not a wheel, straight and at full lock, at
// rest and as far up as the springs let them.
function bodywork(v, out) {
  const parts = Object.fromEntries(Object.entries(v.model.parts).filter(([n]) => !WHEEL.test(n) && !['far', 'stand', 'mg', 'crank', 'pedalL', 'pedalR'].includes(n)));
  const o = {};
  for (const [name, part] of Object.entries(v.model.parts)) {
    if (!name.startsWith('wheel')) continue;
    const { pts, R } = pointsOf(v.def.id, name, part);
    const tire = pts.filter((p) => Math.hypot(p.y, p.z) > R * 0.8);
    const c = (v.partPivots ? v.partPivots[name] : v.wheels.find((x) => x.part === part).model).clone();
    const box = new THREE.Box3().setFromCenterAndSize(c, V().setScalar(2 * R + 0.36));
    const S = vehicleShape(`${v.def.id} ${name}`, { mats: v.model.mats, parts }, { chests: [], box, h: 0.012 });
    const w = v.wheels.find((x) => x.part === part);
    for (const steer of /F|S/.test(name) ? [0, -1, 1] : [0])
      for (const up of [0, 1]) {
        if (v.isBike) {
          v.steerG = steer * v.def.steering.lock * Math.cos(v.rake) * 0.6;
          w.comp = up * w.bump * 0.8;
        } else {
          w.steerAngle = -steer * Math.atan(Math.tan(v.def.steerMax) / 0.68);
          w.compression = w.droop + up * w.bump * 0.8;
        }
        v.asleep = v._synced = false;
        v.syncModel(0);
        v.model.root.updateMatrixWorld(true);
        let deep = 0,
          who = '';
        for (const s of S.parts) {
          M.copy(v.model.parts[s.name].matrixWorld).invert().multiply(part.matrixWorld);
          for (const p of tire) {
            _p.copy(p).applyMatrix4(M);
            for (const g of [s.hard, s.soft]) if (g && (o.d = -g.at(_p.x, _p.y, _p.z)) > deep) (deep = o.d), (who = s.name), (o.at = _p.clone().add(v.partPivots?.[s.name] || V().set(0, 0, 0)).toArray().map((x) => x.toFixed(2)).join(' '));
          }
        }
        out.push({ kind: 'bodywork', what: `${name} in ${who}`, state: `${['left lock', 'straight', 'right lock'][steer + 1]}${up ? ', springs pressed' : ''}, at ${o.at}`, n: deep * 100 });
      }
    if (v.isBike) (v.steerG = 0), (w.comp = 0);
    else (w.steerAngle = 0), (w.compression = w.droop);
  }
}

// The gun fired: the barrel's tip and the shield round its root, frame by frame.
function recoil(v, fire, state, out) {
  const g = v.model.parts.gun;
  const list = [];
  const inv = () => M.copy(v.model.parts.turret.matrixWorld).invert();
  v.model.root.updateMatrixWorld(true);
  const zs = [];
  g.traverse((o) => o.isMesh && !o.userData.shadowProxy && zs.push(o));
  let tip = null,
    wide = null;
  // (While the gun is drawn in two pieces, by the one that has the point.)
  const has = (o, i) => o.visible && (!o.geometry.index || o.geometry.index.array.includes(i));
  const drawn = (x) => (has(x.o, x.i) ? x.o : g.children.find((o) => o.isMesh && !o.userData.shadowProxy && o.geometry.attributes.position === x.o.geometry.attributes.position && has(o, x.i)) || x.o);
  const at = (x) => _p.fromBufferAttribute(x.o.geometry.attributes.position, x.i).applyMatrix4((x.q ? drawn(x) : x.o).matrixWorld).applyMatrix4(inv()).clone();
  for (const o of zs) {
    const P = o.geometry.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const p = at({ o, i });
      if (!tip || p.z < tip.z) tip = { o, i, z: p.z };
      const c = Math.abs(p.x - v.partPivots.gun.x + v.partPivots.turret.x);
      if (!wide || c > wide.c) wide = { o, i, c };
    }
  }
  tip.q = wide.q = true;
  const t0 = at(tip),
    w0 = at(wide);
  const muzzle = v.muzzleWorld(V());
  const shot = fire(v);
  if (shot) out.push({ kind: 'gun', what: 'the shot not from the muzzle', state, n: muzzle.distanceTo(shot) * 100 });
  let back = 0,
    shield = 0,
    jump = 0,
    was = 0,
    home = 0;
  for (let k = 1; k <= 120; k++) {
    if (v._puppet) v.followPose(DT);
    else {
      v.step(DT / 2);
      v.step(DT / 2);
    }
    v.syncModel(DT);
    const b = at(tip).distanceTo(t0);
    list.push(b);
    if (b > back) back = b;
    shield = Math.max(shield, at(wide).distanceTo(w0));
    if (b < was - 1e-4) jump = Math.max(jump, was - b);
    if (b > 0.01) home = k * DT;
    was = b;
  }
  const want = ['m5a1_stuart'].includes(v.def.id) ? 0.18 : 0.3;
  if (Math.abs(back - want) > 0.02) out.push({ kind: 'gun', what: `barrel ran back ${(back * 100).toFixed(0)} cm`, state, n: Math.abs(back - want) * 100 });
  out.push({ kind: 'gun', what: 'the shield went back with it', state, n: shield * 100 });
  if (home > 0) out.push({ kind: 'gun', what: `back out in ${home.toFixed(2)} s: a jump`, state, n: jump > 0.03 ? jump * 100 : 0 });
}

// The men: how far any of their joints moves in one frame, seen from the machine.
const JOINTS = [0, 2, 4, 8, 12, 15, 18]; // (hips, chest, head, hands, feet)
class Men {
  constructor(r) {
    this.r = r;
    this.was = new Map();
  }
  frame(relative = true) {
    let most = 0,
      who = '';
    const inv = this.r.v.model.root.matrixWorld.clone().invert();
    this.r.men.forEach((s, i) => {
      if (!s) return;
      const now = JOINTS.map((b) => {
        const p = s.model.mp.p[b].clone().applyMatrix4(s.model.root.matrixWorld);
        return relative ? p.applyMatrix4(inv) : p;
      });
      const w = this.was.get(s);
      if (w)
        now.forEach((p, k) => {
          const d = p.distanceTo(w[k]);
          if (d > most) (most = d), (who = `seat ${i}`);
        });
      this.was.set(s, now);
    });
    return [most * 100, who];
  }
}
const EASY = 14; // (cm in a frame: 8 m/s, as quick as a man's hand is)

export function men(id, out, { seats = null, army = 'US' } = {}) {
  const n = new Ride(id, []).v.seats.length;
  const N = seats ?? (n > 6 ? [0, 1, 4, 9] : [...Array(n).keys()]);
  for (const speed of [0, 6]) {
    const r = new Ride(id, Array.from({ length: n }, (_, i) => (N.includes(i) ? crewOne(army, i) : null)));
    const { v, game } = r;
    const m = new Men(r);
    let left = null;
    const run = (secs, state, look = () => {}) => {
      let most = 0,
        who = '';
      // (Killed, he is watched against the ground: he goes on as fast as the machine did.)
      const gone = left ? (Math.abs(v.speed) / 60) * 100 : 0;
      for (let k = 0; k < secs * 60; k++) {
        v.driverInput(speed && v.occupants[0] && Math.abs(v.speed) < speed ? 1 : 0, 0, !speed);
        v.step(DT / 2);
        v.step(DT / 2);
        game.time += DT;
        for (const s of r.men) if (s && !s.alive) s.deathTime += DT;
        r.draw(DT);
        const [d, w] = m.frame(!left || !speed);
        if (d > most) (most = d), (who = w);
        look(k);
      }
      if (state) out.push({ kind: 'jump', what: `${state}, ${who}`, state: speed ? 'moving' : 'still', n: most > EASY + gone ? most - gone : 0 });
    };
    if (!speed) {
      // They stand where they would after getting out, and get in.
      const seat = new Map(r.men.map((s) => [s, s?.seat]));
      for (const s of r.men) if (s) v.exit(s), (s.body.vx = s.body.vz = 0);
      run(1.5, null);
      m.was.clear();
      run(0.1, null);
      for (const s of r.men) if (s) v.enter(s, seat.get(s));
      run(1.2, 'getting in');
      for (const s of r.men) if (s) v.exit(s), (s.body.vx = s.body.vz = 0);
      run(1.2, 'getting out');
      for (const s of r.men) if (s) v.enter(s, seat.get(s));
      run(1, null);
    }
    run(speed ? 3.5 : 1.5, 'sitting');
    // All of them shot.
    for (const s of r.men) {
      if (!s) continue;
      const i = v.occupants.indexOf(s);
      if (i >= 0) v.occupants[i] = null;
      s.alive = false;
      s.deathTime = 0;
      s.vehicle = null;
      s.seat = -1;
      s.lastHitDir = { x: 0.6, z: 0.8 };
    }
    v.driverInput(0, 0, true);
    left = true;
    m.was.clear();
    let first = null;
    run(3, 'killed in the seat', (k) => {
      if (k === 2) first = r.men.map((s) => s && m.was.get(s).map((p) => p.clone()));
    });
    const [W, H, L] = v.def.dims;
    r.men.forEach((s, i) => {
      if (!s) return;
      const c = s.model.mp.p[0].clone().applyMatrix4(s.model.root.matrixWorld);
      const h = c.y - hf.getHeight(c.x, c.z);
      if (h > 0.5) out.push({ kind: 'dead', what: `seat ${i} not down on the ground`, state: speed ? 'moving' : 'still', n: h * 100 });
      v.worldToModel(c, c);
      // (Inside the outline of the machine: he shows through its floor.)
      const inX = W / 2 - Math.abs(c.x),
        inZ = L / 2 - Math.abs(c.z);
      if (inX > 0 && inZ > 0 && !v.fallen) out.push({ kind: 'dead', what: `seat ${i} under or in it`, state: speed ? 'moving' : 'still', n: Math.min(inX, inZ) * 100 });
    });
  }
}

// Heads in a turn.
export function heads(id, out) {
  const n = new Ride(id, []).v.seats.length;
  for (const steer of [-1, 1]) {
    const r = new Ride(id, Array.from({ length: Math.min(n, 3) }, (_, i) => crewOne('GE', i)));
    r.run(2.5, 1);
    r.run(1.5, (v) => (Math.abs(v.speed) < 6 ? 1 : 0), steer, { draw: true });
    const v = r.v;
    r.men.forEach((s, i) => {
      if (i && v.def.kind !== 'bike') return; // (in a car only he who drives looks where it goes)
      const st = v.seats[i].style;
      if (st === 'sidecar') return;
      const f = V().set(0, 0, -1).applyQuaternion(s.model.mp.q[4]).transformDirection(s.model.root.matrixWorld);
      const h = V().set(0, 0, -1).applyQuaternion(v.body.quaternion);
      const turn = Math.atan2(f.x * h.z - f.z * h.x, f.x * h.x + f.z * h.z) * (steer < 0 ? 1 : -1); // (+ into the turn)
      const want = Math.min(0.5, Math.abs(v.isBike ? v.yawRate : v.body.angular.y) * 0.35) * (i ? 0.5 : 0.8);
      out.push({ kind: 'head', what: `seat ${i}`, state: steer < 0 ? 'left' : 'right', n: Math.max(0, ((want - turn) * 180) / Math.PI) });
    });
  }
}

const LEAST = { turning: 3, track: 3, ground: 1.2, bodywork: 1.3, gun: 1, jump: 1, head: 2, dead: 1 };
export function motion(id) {
  const out = [];
  const tank = TANKS.includes(id);
  const crew = tank ? [] : [crewOne('US', 0)];
  const game = makeGame();
  game.projectiles = { fire: (o) => ({ at: V().set(o.x, o.y, o.z) }) };
  const drives = [
    ['straight', 0, 1, 0],
    ['turning', 0, 0.7, -0.6],
    ['bumps', -70, 1, 0],
  ];
  for (const [state, z, gas, steer] of drives) {
    const r = new Ride(id, crew, z);
    const v = r.v;
    const occupant = r.men[0] || { alive: true, faction: 'US', seat: 0, body: {}, damage() {} };
    if (tank) (v.occupants[0] = occupant), (v.engineOn = true), v.trackDist.fill(state === 'bumps' ? 3000 : 0);
    // The same machine as another player sees it: it is told only its place.
    const pg = makeGame();
    const pup = makeVehicle(pg, id, z);
    pup._puppet = true;
    pup.occupants[0] = occupant;
    if (tank) pup.trackDist.fill(state === 'bumps' ? 3000 : 0);
    r.run(2.5, gas, 0);
    let a = null,
      b = null;
    for (let k = 0; k < 150; k++) {
      v.driverInput(state === 'straight' || Math.abs(v.speed) < 7 ? gas : 0, steer);
      v.step(DT / 2);
      v.step(DT / 2);
      r.game.time += DT;
      pup.body.position.copy(v.body.position);
      pup.body.quaternion.copy(v.body.quaternion);
      pup.followPose(DT);
      // (Watched from nearby: from afar the wheels are drawn at rest.)
      for (const g of [r.game, pg]) g.camera.position.copy(v.body.position).y += 6;
      v.syncModel(DT);
      pup.syncModel(DT);
      if (k === 40) (a = new Watch(v)), (b = new Watch(pup));
      else if (k > 40) a.frame(), b.frame();
    }
    a.turning(state, out);
    b.turning(`${state}, online`, out);
    if (state !== 'bumps') grounded(v, state, out);
  }
  {
    const r = new Ride(id, tank ? [] : crew);
    r.run(1.5);
    grounded(r.v, 'still', out);
    if (tank) {
      const v = r.v;
      v.game.projectiles = game.projectiles;
      const at = () => v.fireMain({})?.at;
      recoil(v, at, 'fired', out);
    } else bodywork(r.v, out);
  }
  if (!tank) {
    men(id, out);
    heads(id, out);
  }
  // The worst of each kind and thing (the wheels of a side stand for each other).
  const worst = new Map();
  for (const f of out) {
    if (!(f.n > LEAST[f.kind])) continue;
    const k = `${f.kind}|${f.what.replace(/\d+ cm|[\d.]+ s/, '')}`;
    if (!(worst.get(k)?.n >= f.n)) worst.set(k, { id, ...f });
  }
  return [...worst.values()];
}

export const sums = (list, of) => {
  const m = {};
  for (const f of list) ((m[of(f)] ??= [0, 0, 0])[0] += f.n), m[of(f)][1]++, (m[of(f)][2] = Math.max(m[of(f)][2], f.n));
  return Object.entries(m).sort((a, b) => b[1][0] - a[1][0]);
};
export const total = (list) => list.reduce((n, f) => n + f.n, 0);

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  console.warn = () => {};
  const args = process.argv.slice(2);
  const i = args.indexOf('--top');
  const top = i >= 0 ? +args.splice(i, 2)[1] : 40;
  const ids = args.length ? args : [...TANKS, ...RIDES];
  const all = [];
  for (const id of ids) all.push(...motion(id));
  all.sort((a, b) => b.n - a.n);
  for (const f of all.slice(0, top)) console.log(`${f.n.toFixed(1).padStart(7)}  ${f.kind.padEnd(9)} ${f.id} ${f.what} (${f.state})`);
  const table = (name, of) => {
    console.log(`\nby ${name}:`);
    for (const [k, [n, c, w]] of sums(all, of)) console.log(`  ${k.padEnd(14)} ${n.toFixed(0).padStart(6)}  ${String(c).padStart(4)} faults, worst ${w.toFixed(1)}`);
  };
  table('kind', (f) => f.kind);
  table('vehicle', (f) => f.id);
  console.log(`\ntotal ${total(all).toFixed(0)} in ${all.length} faults`);
}
