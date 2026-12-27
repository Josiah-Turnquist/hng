// How the riders' own guns hang on their backs, in numbers: does each lie against
// him (or his pack), or does it hang in the air behind him, and does it lie level
// like a bar? (tools/seat_check.mjs measures what a gun is inside of, not this.)
//
//   node tools/slung_check.mjs [root of the game] [--all]   (--all: a line for each)
//
//   gap     how far it would have to come nearer his back before it touches (cm)
//   deep    how far it is pressed into him, his clothes or his kit (cm)
//   level   the barrel's angle off his back's own up and down (0: upright, 90: level)
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export const PLACES = [['bicycle', 0], ['wla', 0], ['r75', 0], ['m72', 0], ['r75', 1], ['m72', 1], ['wla_sidecar', 1], ['r75_sidecar', 1], ['m72_sidecar', 1], ['wla_sidecar', 0], ['r75_sidecar', 0], ['m72_sidecar', 0]];
const ARMIES = { US: ['US', /^(wla|bicycle)/], GE: ['GE', /^(r75|bicycle)/], SU: ['SU', /^(m72|bicycle)/] };

export async function measure(root = resolve(new URL('..', import.meta.url).pathname), places = PLACES, classes = [0, 1, 2, 3], guns = null) {
  const at = (f) => import(pathToFileURL(`${root}/${f}`));
  const THREE = await import('three');
  const { Ride, CLASSES, GUNS } = await at('tools/seatScene.mjs');
  const { bodySurface } = await at('tools/bodySurface.mjs');
  const { gunPoints } = await at('tools/seatShape.mjs');
  const { B } = await at('src/actors/soldierRig.js');
  const shapes = new Map(), // (each outfit's body, worked out once)
    out = [],
    p = new THREE.Vector3(),
    back = new THREE.Vector3(),
    inv = new THREE.Matrix4();
  for (const [id, seat] of places)
    for (const army of Object.keys(ARMIES)) {
      if (!ARMIES[army][1].test(id)) continue;
      for (const gun of GUNS[army])
        for (const c of classes) {
          if (guns && !guns(gun, id, seat, c)) continue;
          const n = Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { army, cls: CLASSES[c], gun } : null));
          const r = new Ride(id, n).run(0.3).run(0.4, 0, 0, { draw: true });
          const m = r.men[seat].model;
          if (!m.gun?.visible) continue;
          m.gun.updateWorldMatrix(true, true);
          m.root.updateMatrixWorld(true);
          inv.copy(m.root.matrixWorld).invert().multiply(m.gun.matrixWorld);
          const pts = gunPoints(m.gun).map((q) => q.clone().applyMatrix4(inv));
          const key = `${army} ${c} ${m._worn.join()}`;
          if (!shapes.has(key)) shapes.set(key, bodySurface(m));
          const S = shapes.get(key).pose(m);
          const q = m.mp.q[B.chest];
          back.set(0, 0, -1).applyQuaternion(q); // (his front, from behind him)
          const deep = (t) => {
            let d = 0;
            for (const g of pts) d = Math.max(d, S.inside(g.x + back.x * t, g.y + back.y * t, g.z + back.z * t));
            return d;
          };
          const d0 = deep(0);
          let gap = 0;
          if (d0 < 0.004) for (gap = 0.005; gap < 0.4 && deep(gap) < 0.004; ) gap += 0.005;
          p.set(0, 0, -1).applyQuaternion(m.arms.G.q).applyQuaternion(q.clone().invert());
          out.push({ id, seat, gun, cls: CLASSES[c], gap: gap * 100, deep: d0 * 100, level: (Math.acos(Math.min(1, Math.abs(p.y))) * 180) / Math.PI });
        }
    }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.warn = () => {};
  const args = process.argv.slice(2),
    root = args.find((a) => !a.startsWith('--'));
  const list = await measure(root && resolve(root));
  const line = (l, name) => {
    const mean = (k) => (l.reduce((s, x) => s + x[k], 0) / l.length).toFixed(1).padStart(6);
    console.log(`${name.padEnd(34)} gap ${mean('gap')} worst ${Math.max(...l.map((x) => x.gap)).toFixed(1).padStart(5)}   deep ${mean('deep')} worst ${Math.max(...l.map((x) => x.deep)).toFixed(1).padStart(5)}   level ${mean('level')}`);
  };
  const by = Map.groupBy(list, (x) => `${x.id} ${x.seat} ${x.gun}`);
  if (args.includes('--all')) for (const [k, l] of by) line(l, k);
  for (const [k, l] of Map.groupBy(list, (x) => `${x.id} ${x.seat}`)) line(l, k);
  line(list, 'all');
  console.log(`${list.length} men: ${list.filter((x) => x.gap > 4).length} with the gun more than 4 cm off, ${list.filter((x) => x.level > 60).length} with it nearly level`);
}
