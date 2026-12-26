// A bot does not push at a wall for minutes. Each of these men starts where
// bots were found stuck in whole battles (tools/battleStuck.mjs), with
// somewhere to go beyond the wall, the bridge or the machine in his way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle } from './helpers/battle.js';
import { StuckWatch } from '../tools/battleStuck.mjs';

const g = await makeBattle({ perSide: 4, vehicles: false, seed: 3 });
const men = g.soldiers.filter((s) => s.brain);
const HF = g.world.hf;

// Has him walk there; how long it took, and the longest he got nowhere on the way.
function walk(s, from, to, { near = 4, seconds = 60 } = {}) {
  // (The others out of the way, with nobody to fight.)
  for (const o of g.soldiers) if (o !== s) Object.assign(o.body, { x: 600, z: -600 + o.id * 3, y: HF.getHeight(600, -600) }), (o.brain = null);
  Object.assign(s.body, { x: from.x, y: from.y ?? HF.getHeight(from.x, from.z), z: from.z, vx: 0, vy: 0, vz: 0 });
  s.brain = brains.get(s);
  s.brain.newLife();
  Object.assign(s.brain, { path: null, target: null, goal: { id: 'there', x: to.x, z: to.z, radius: near }, goalT: Infinity, goalOwner: undefined, noRideUntil: Infinity });
  const w = new StuckWatch(g);
  let t = 0;
  for (; t < seconds && Math.hypot(s.body.x - to.x, s.body.z - to.z) > near; t += 1 / 60) {
    g.update(1 / 60);
    w.step(1 / 60);
  }
  return { t, longest: w.done().cases[0]?.for ?? 0, still: w.sum.still, at: [s.body.x.toFixed(1), s.body.z.toFixed(1)].join(', ') };
}
const brains = new Map(men.map((s) => [s, s.brain]));

const SPOTS = [
  ['under the end of the south bridge', { x: 92.5, y: -1.4, z: 298.2 }, { x: 80, z: 250 }, 60],
  ['at the foot of the north end of it', { x: 90.5, y: -1.2, z: 290.3 }, { x: 92, z: 330 }, 60],
  ['beside the west wall of the church', { x: -15.16, z: -55.03 }, { x: -30, z: -58 }, 60],
  ['behind the house by the police station', { x: 59.4, z: 103.6 }, { x: 66, z: 92 }, 60],
  ['under the main bridge', { x: -252.5, y: 4.3, z: 181.3 }, { x: -230, z: 168 }, 90],
];
const infantry = men.find((s) => s.cls === 'infantry');

for (const [where, from, to, seconds] of SPOTS)
  test(`a bot ${where} finds his way`, () => {
    const r = walk(infantry, from, to, { seconds });
    assert.ok(r.t < seconds, `still at ${r.at} after ${seconds} s`);
    assert.ok(r.longest < 4, `got nowhere for ${r.longest} s`);
  });

test('a bot goes round a parked car and a sidecar outfit', () => {
  for (const [id, x, z] of [['kubelwagen', 100, 480], ['m72_sidecar', 100, 480]]) {
    const v = g.spawnVehicle(id, x, z, 0.4);
    const r = walk(infantry, { x, z: z + 12 }, { x, z: z - 14 }, { near: 3, seconds: 20 });
    g.vehicles.splice(g.vehicles.indexOf(v), 1);
    v.removeFromWorld();
    assert.ok(r.t < 20, `${id}: still at ${r.at}`);
    assert.ok(r.longest < 3, `${id}: got nowhere for ${r.longest} s`);
  }
});

// Between a machine and a bank, each pushing him into the other, a man can
// neither walk nor jump out: the rules put him back every step.
test('a bot held fast where nothing he does gets him out is set free', () => {
  const s = infantry;
  s.brain = brains.get(s);
  s.brain.newLife();
  Object.assign(s.body, { x: 100, z: 480, y: HF.getHeight(100, 480), vx: 0, vz: 0 });
  Object.assign(s.brain, { path: null, target: null, goal: { id: 'there', x: 100, z: 440, radius: 4 }, goalT: Infinity, goalOwner: undefined, noRideUntil: Infinity });
  let t = 0,
    free = false;
  const near = () => Math.hypot(s.body.x - 100, s.body.z - 480) < 0.3;
  for (; t < 20 && !free; t += 1 / 60) {
    g.update(1 / 60);
    if (near()) Object.assign(s.body, { x: 100, z: 480 });
    else free = true;
  }
  assert.ok(free && t > 9 && t < 16, `after ${t.toFixed(1)} s`);
});

test('no step of the men\'s grid on the way to a point goes through a wall', () => {
  // From each point to the next, every leg of the route walked by the walls themselves.
  const pts = g.mode.points;
  let legs = 0;
  for (let i = 1; i < pts.length; i++) {
    const p = g.nav.findPath(pts[i - 1].x, pts[i - 1].z, pts[i].x, pts[i].z, 400000);
    assert.ok(p, `${pts[i - 1].id} to ${pts[i].id}`);
    for (let k = 1; k < p.length; k++) {
      if (p[k].door && p[k - 1].door) continue;
      legs++;
      assert.ok(g.nav._clear(p[k - 1].x, p[k - 1].z, p[k].x, p[k].z, 0.05), `${pts[i - 1].id} to ${pts[i].id}: (${p[k - 1].x}, ${p[k - 1].z}) to (${p[k].x}, ${p[k].z})`);
    }
  }
  assert.ok(legs > 60);
});
