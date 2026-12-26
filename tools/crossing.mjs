// Getting in, getting out and changing seats, with every gun, frame by frame:
// his gun in himself on the way from his back or his lap to his hands and back,
// and his fingers in each other as they let go of one thing and take hold of
// another (what tools/battle_watch.mjs finds in battles, without a battle).
//
//   node tools/crossing.mjs [vehicles] [--gun=ppsh41,mp34] [--list]
//
// Used by tests/gettingOut.test.js.
import { pathToFileURL } from 'node:url';
import { Ride, RIDES, GUNS, CLASSES } from './seatScene.mjs';
import { deepest } from './pose_check.mjs';
import { bodySurface } from './bodySurface.mjs';
import { handAngles, handFaults } from './hand_check.mjs';
import { FINGER_BONES } from '../src/actors/soldierRig.js';

const DT = 1 / 60;
const surfaces = new Map();
const surfaceOf = (m) => surfaces.get(m.faction) || surfaces.set(m.faction, bodySurface(m)).get(m.faction);

// The worst of each: { id, seat, gun, how: out|in|over, cm (gun in him), where, at (s), mm (fingers), what, turn (deg, a finger in a frame), leap (cm, his gun) }.
export function crossing(id, { guns = null, step = 2 } = {}) {
  const out = [];
  const all = ['US', 'GE', 'SU'].flatMap((army) => GUNS[army].map((gun) => ({ army, gun }))).filter((g) => !guns || guns.includes(g.gun));
  const seats = new Ride(id, []).v.seats;
  // (Of a lorry's bench two will do.)
  const want = seats.map((_, i) => i).filter((i) => i < 4);
  for (const { army, gun } of all)
    for (const seat of want) {
      const r = new Ride(id, seats.map((_, i) => (i === seat ? { army, cls: CLASSES[seat % 4], gun } : null)));
      r.game.world.quality = { soldierLodDistance: [0, 1e9] }; // (at the plainest his hands have no fingers)
      const { v } = r,
        s = r.men[seat],
        m = s.model;
      // (Drawn, as the page does it, his gun knows where it is in the world.)
      const draw = r.draw.bind(r);
      r.draw = (dt) => (draw(dt), m.root.updateMatrixWorld(true), r);
      r.run(0.8, 0, 0, { draw: true });
      const go = (how, act) => {
        const w = { id, seat, gun, how, cm: 0, where: '', at: 0, mm: 0, what: '', turn: 0, leap: 0 };
        act();
        let was = null,
          g1 = null,
          g2 = null;
        for (let n = 0; n < 60; n++) {
          r.game.time += DT;
          r.draw(DT);
          for (const side of [1, -1]) {
            const q = (f, i) => m.pose.q[FINGER_BONES[side][f][i]];
            for (const [, text, over] of handFaults(handAngles(q, side))) if (text.endsWith('mm') && over > w.mm) Object.assign(w, { mm: over, what: `${text} at ${(n * DT).toFixed(2)}` });
          }
          const now = [1, -1].flatMap((side) => Object.values(FINGER_BONES[side]).flat().map((b) => m.pose.q[b].clone()));
          if (was) now.forEach((q, i) => (w.turn = Math.max(w.turn, (q.angleTo(was[i]) * 180) / Math.PI)));
          was = now;
          // (How suddenly his gun changes its way: its muzzle and its butt, over the ground.)
          const A = m.arms.info?.anchors;
          if (A && m.gun?.visible) {
            const g = [A.muzzle, A.shoulder || A.gripR].map((a) => m.arms.G.point(a, a.clone()).applyMatrix4(m.root.matrixWorld));
            if (g2) g.forEach((p, i) => (w.leap = Math.max(w.leap, 100 * p.clone().addScaledVector(g1[i], -2).add(g2[i]).length())));
            (g2 = g1), (g1 = g);
          }
          if (n > 30 || n % step || !m.gun?.visible) continue;
          const d = deepest({ m, S: surfaceOf(m) }, {}, () => -99);
          if (d.body * 100 > w.cm) Object.assign(w, { cm: d.body * 100, where: d.where, at: +(n * DT).toFixed(2) });
        }
        out.push(w);
      };
      go('out', () => (v.exit(s), (s.body.vx = s.body.vz = 0)));
      go('in', () => v.enter(s, seat));
      const other = want.find((i) => i > seat);
      if (other !== undefined) go('over', () => v.switchSeat(s, other));
    }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2),
    guns = args.find((a) => a.startsWith('--gun='))?.slice(6).split(',');
  const ids = args.filter((a) => RIDES.includes(a));
  const all = (ids.length ? ids : RIDES).flatMap((id) => crossing(id, { guns }));
  for (const how of ['out', 'in', 'over']) {
    const L = all.filter((w) => w.how === how);
    if (!L.length) continue;
    const mid = (k) => L.map((w) => w[k]).sort((a, b) => a - b)[L.length >> 1];
    console.log(`${how}: ${L.length} times; gun in him over 2 cm ${L.filter((w) => w.cm > 2).length} (half over ${mid('cm').toFixed(1)}, worst ${Math.max(...L.map((w) => w.cm)).toFixed(1)}); fingers in each other over 3 mm ${L.filter((w) => w.mm > 3).length} (worst ${Math.max(...L.map((w) => w.mm)).toFixed(0)}); a finger turns at most ${Math.max(...L.map((w) => w.turn)).toFixed(0)} deg in a frame, over 25 in ${L.filter((w) => w.turn > 25).length}; his gun leaps at most ${Math.max(...L.map((w) => w.leap)).toFixed(0)} cm (half over ${mid('leap').toFixed(1)})`);
  }
  if (args.includes('--list')) {
    for (const w of [...all].sort((a, b) => b.cm - a.cm).slice(0, 25)) console.log(`  ${w.cm.toFixed(1)} cm ${w.where} at ${w.at} s, ${w.how}, ${w.id} seat ${w.seat}, ${w.gun}`);
    for (const w of [...all].sort((a, b) => b.leap - a.leap).slice(0, 8)) console.log(`  ${w.leap.toFixed(0)} cm leap, ${w.how}, ${w.id} seat ${w.seat}, ${w.gun}`);
    for (const w of [...all].sort((a, b) => b.mm - a.mm).slice(0, 15)) console.log(`  ${w.mm.toFixed(1)} over: ${w.what} s, ${w.how}, ${w.id} seat ${w.seat}, ${w.gun}`);
    for (const w of [...all].sort((a, b) => b.turn - a.turn).slice(0, 10)) console.log(`  ${w.turn.toFixed(0)} deg, ${w.how}, ${w.id} seat ${w.seat}, ${w.gun}`);
  }
  process.exit(0);
}
