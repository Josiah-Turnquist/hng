// Getting in and out, on and off, frame by frame: is some of him in the machine on
// the way, does his gun go through its canvas, and does a foot leap?
//
//   node tools/getting_check.mjs [root of the game] [vehicle ...]
//
// Each seat of each machine, out and in again, and killed in it, sixty times a second. For each:
//   legs    how deep a thigh, a shin or a foot is in it, the worst (cm)
//   trunk   the same of his hips, chest and head
//   gun     how many places of his gun (one for each 2.5 cm) are in its metal or
//           canvas, the worst frame (not the first or last, as he holds it seated)
//   roof    how far his gun or his helmet comes out through the canvas of the GAZ-67
//           from under it, the worst (cm)
//   him     how deep his gun is in himself, his clothes and kit (cm)
//   leap    how much a foot's way changes from one frame to the next (cm)
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const OWN = { willys_mb: 'US', kubelwagen: 'GE', gaz67: 'SU', opel_blitz: 'GE', bicycle: 'US', wla: 'US', wla_sidecar: 'US', r75: 'GE', r75_sidecar: 'GE', m72: 'SU', m72_sidecar: 'SU' };
const PARTS = { legs: /^(thigh|shin|foot)/, trunk: /^(pelvis|abdomen|chest|head|neck)/ };

// The lorry's cab counts as closed walls (seatShape.mjs): whoever is in the doorway,
// the door open, is in no metal.
function doorway(v, p, r) {
  const i = v.def.id === 'opel_blitz' && v.ajar ? (v.model.root.worldToLocal(p).x < 0 ? 0 : 1) : -1;
  return i >= 0 && v.ajar[i] > 0.9 && Math.abs(Math.abs(p.x) - 0.96) < 0.3 && p.z - r > -0.92 && p.z + r < -0.22 && p.y - r > 0.98 && p.y + r < 2.07;
}

export async function measure(root = resolve(new URL('..', import.meta.url).pathname), ids = null, rounds = [0, 3], seats = null) {
  const at = (f) => import(pathToFileURL(`${root}/${f}`));
  const THREE = await import('three');
  const { Ride, CLASSES, GUNS } = await at('tools/seatScene.mjs');
  const { Look } = await at('tools/seat_check.mjs');
  const { deepest } = await at('tools/pose_check.mjs');
  const { bodySurface } = await at('tools/bodySurface.mjs');
  const { B } = await at('src/actors/soldierRig.js');
  const surfaces = new Map();
  const out = [],
    p = new THREE.Vector3(),
    o = {};
  for (const id of ids || Object.keys(OWN)) {
    const n = Math.min(id === 'opel_blitz' ? 4 : 9, new Ride(id, []).v.seats.length);
    for (const round of rounds)
      for (let seat = 0; seat < n; seat++) {
        if (seats && !seats.includes(seat)) continue;
        const army = OWN[id];
        const r = new Ride(id, Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { army, cls: CLASSES[(seat + round) % 4], gun: GUNS[army][(seat + round) % GUNS[army].length] } : null)));
        r.run(0.5).run(0.5, 0, 0, { draw: true });
        const s = r.men[seat],
          m = s.model;
        const outfit = `${army} ${(seat + round) % 4}`;
        if (!surfaces.has(outfit)) surfaces.set(outfit, bodySurface(m));
        const S = surfaces.get(outfit);
        for (const way of ['out', 'in', ...(r.v.isBike ? ['thrown'] : []), 'killed']) {
          if (way === 'thrown') r.run(1.6, 1).run(0.1, 1, 0, { draw: true }), r.v._fall(1, 'slide');
          else if (way === 'killed') s.vehicle || (r.v.fallen = 0, r.v.enter(s, seat)), r.run(0.8, 0, 0, { draw: true }), (s.alive = false), (s.deathTime = 0); // (over the side of it, dead)
          else way === 'out' ? r.v.exit(s) : r.v.enter(s, seat);
          const F = { id, seat, way, gunName: s.weapon?.def.id, legs: 0, trunk: 0, gun: 0, roof: 0, him: 0, leap: 0, at: {} };
          const was = {};
          for (let k = 0; k < (way === 'thrown' ? 60 : way === 'killed' ? 75 : 40); k++) {
            r.game.time += 1 / 60;
            if (way === 'killed') s.deathTime += 1 / 60;
            r.draw(1 / 60);
            const M = m.anim.mount;
            const moving = way === 'killed' ? !!M.dying : M.t < M.T;
            m.root.updateMatrixWorld(true);
            for (const f of ['footL', 'footR']) {
              const x = m.mp.p[B[f]].clone().applyMatrix4(m.root.matrixWorld),
                w = was[f];
              const v = w && x.clone().sub(w.x);
              if (w?.v && k > 1 && (moving || way !== 'killed')) {
                const l = v.distanceTo(w.v) * 100;
                if (l > F.leap) (F.leap = l), (F.at.leap = k);
              }
              was[f] = { x, v };
            }
            if (!moving) continue;
            if (m.gun?.visible) {
              const d = deepest({ m, S });
              if (d.body * 100 > F.him) (F.him = d.body * 100), (F.at.him = `${d.where.split(' in ')[1]} ${k}`);
            }
            if (way === 'thrown') continue;
            const L = new Look(r);
            const man = L.men[seat];
            for (const z of Object.values(man.zones))
              for (const kind in PARTS) {
                if (!PARTS[kind].test(z.part)) continue;
                for (let i = 0; i <= 5; i++) {
                  if (doorway(r.v, p.set(z.ax + ((z.bx - z.ax) * i) / 5, z.ay + ((z.by - z.ay) * i) / 5, z.az + ((z.bz - z.az) * i) / 5), z.r)) continue;
                  const d = z.r - L.off(p.set(z.ax + ((z.bx - z.ax) * i) / 5, z.ay + ((z.by - z.ay) * i) / 5, z.az + ((z.bz - z.az) * i) / 5), o).hard;
                  if (d * 100 > F[kind]) (F[kind] = d * 100), (F.at[kind] = `${z.part} ${o.part} ${k}`);
                }
              }
            const u = way === 'killed' ? 0.5 : M.t / M.T,
              inv = r.v.model.root.matrixWorld.clone().invert();
            if (id === 'gaz67') {
              const h = man.zones.head;
              // (The top of his helmet, and every place of his gun.)
              for (const g of [new THREE.Vector3(Math.max(h.ax, h.bx) * 0.5 + Math.min(h.ax, h.bx) * 0.5, Math.max(h.ay, h.by) + h.r, (h.az + h.bz) / 2), ...(man.gun || [])]) {
                p.copy(g).applyMatrix4(inv);
                if (Math.abs(p.x) < 0.6 && p.z > -0.35 && p.z < 1.4 && (p.y - 1.76) * 100 > F.roof) (F.roof = (p.y - 1.76) * 100), (F.at.roof = k);
              }
            }
            if (man.gun && u > 0.1 && u < 0.9) {
              let c = 0;
              for (const g of man.gun) if (!doorway(r.v, p.copy(g), 0) && L.off(g, o).hard <= 0.001 && !(id === 'gaz67' && o.part === 'body' && p.copy(g).applyMatrix4(inv).y > 1.44)) c++;
              if (c > F.gun) (F.gun = c), (F.at.gun = k);
            }
          }
          out.push(F);
        }
      }
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.warn = () => {};
  const args = process.argv.slice(2),
    root = args.find((a) => a.includes('/') || a === '.'),
    ids = args.filter((a) => a !== root);
  const list = await measure(root && resolve(root), ids.length ? ids : null);
  for (const f of list) console.log(`${f.id} ${f.seat} ${f.way}`.padEnd(20), (f.gunName || '').padEnd(15), ['legs', 'trunk', 'gun', 'roof', 'him', 'leap'].map((k) => `${k} ${f[k].toFixed(1).padStart(5)} ${String(f.at[k] ?? '').padEnd(18)}`).join(' '));
  for (const k of ['legs', 'trunk', 'gun', 'roof', 'him', 'leap']) for (const way of ['out', 'in', 'thrown', 'killed']) {
    const l = list.filter((x) => x.way === way);
    if (l.length) console.log(k.padEnd(6), way.padEnd(7), 'mean', (l.reduce((s, x) => s + x[k], 0) / l.length).toFixed(1), 'worst', Math.max(...l.map((x) => x[k])).toFixed(1));
  }
}
