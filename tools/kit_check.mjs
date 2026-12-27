// What the men in the vehicles wear on their backs and belts, against the sides
// and the seat backs of the vehicle: how far does a canteen, a pouch or a pack
// come out on the other side of a board? (tools/seat_check.mjs measures the men
// by their hit zones, which leave all of that out.)
//
//   node tools/kit_check.mjs [root of the game] [vehicle ...]
//
// From the middle of him straight out to every place of his drawn trunk and kit:
// what lies beyond metal or wood is through it. For each seat, over the four
// kinds of soldier: how far the worst comes out (cm), and how much of his
// trunk's surface does (in a hundred).
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export async function measure(root = resolve(new URL('..', import.meta.url).pathname), ids = null, seatsOf = (n) => Array.from({ length: n }, (_, i) => i), classes = [0, 1, 2, 3]) {
  const at = (f) => import(pathToFileURL(`${root}/${f}`));
  const THREE = await import('three');
  const { Ride, CLASSES } = await at('tools/seatScene.mjs');
  const { Look } = await at('tools/seat_check.mjs');
  (await at('tools/seatShape.mjs')).FINE.h = 0.01; // (boards are thin)
  const { B } = await at('src/actors/soldierRig.js');
  const TRUNK = new Set([B.hips, B.spine, B.chest]);
  const OWN = { willys_mb: 'US', kubelwagen: 'GE', gaz67: 'SU', opel_blitz: 'GE' };
  const p = new THREE.Vector3(),
    q = new THREE.Vector3(),
    mid = new THREE.Vector3(),
    o = {},
    out = [];
  for (const id of ids || Object.keys(OWN)) {
    const n = new Ride(id, []).v.seats.length;
    for (const c of classes) {
      const seats = seatsOf(n);
      const ride = new Ride(id, Array.from({ length: n }, (_, i) => (seats.includes(i) ? { army: OWN[id], cls: CLASSES[(c + i) % 4], gun: null } : null)));
      ride.run(0.3).run(0.3, 0, 0, { draw: true });
      const L = new Look(ride);
      for (const i of seats) {
        const m = ride.men[i].model;
        const was = m.lod;
        m.setLod(1);
        m.root.updateMatrixWorld(true);
        const a = m.root.localToWorld(q.copy(m.mp.p[B.hips])).clone(),
          b = m.root.localToWorld(q.copy(m.mp.p[B.chest])).clone(),
          up = b.clone().sub(a),
          len = up.lengthSq();
        let worst = 0,
          through = 0,
          all = 0;
        for (const mesh of m.meshes[1]) {
          if (!mesh.isSkinnedMesh) continue;
          mesh.skeleton.update();
          const P = mesh.geometry.attributes.position,
            I = mesh.geometry.attributes.skinIndex;
          for (let k = 0; k < P.count; k++) {
            if (!TRUNK.has(I.getX(k))) continue;
            mesh.getVertexPosition(k, p).applyMatrix4(mesh.matrixWorld);
            all++;
            const t = Math.min(1, Math.max(0, q.copy(p).sub(a).dot(up) / len));
            mid.copy(a).addScaledVector(up, t);
            // (Out through a side or a seat back, not down into what he sits on.)
            if (Math.abs(p.y - mid.y) > 0.5 * mid.distanceTo(p)) continue;
            const d = mid.distanceTo(p),
              steps = Math.ceil(d / 0.008);
            for (let s = 1; s <= steps; s++) {
              if (L.off(q.lerpVectors(mid, p, s / steps), o).hard > 0.001) continue;
              const deep = (1 - s / steps) * d;
              if (deep > 0.01) through++;
              worst = Math.max(worst, deep);
              break;
            }
          }
        }
        m.setLod(was);
        out.push({ id, seat: i, cls: CLASSES[(c + i) % 4], cm: worst * 100, share: (100 * through) / all });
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
  for (const [k, l] of Map.groupBy(list, (x) => `${x.id} ${x.seat}`)) console.log(k.padEnd(16), l.map((x) => `${x.cls} ${x.cm.toFixed(1)} cm (${x.share.toFixed(0)}%)`).join('   '));
  console.log('men with something more than 2 cm through:', list.filter((x) => x.cm > 2).length, 'of', list.length, ' mean cm', (list.reduce((s, x) => s + x.cm, 0) / list.length).toFixed(1));
}
