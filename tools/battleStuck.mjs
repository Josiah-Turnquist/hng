// Finds men on foot who want to go somewhere and get nowhere: pushing at a
// wall, a fence or a parapet, or stepping back and forth in front of it.
//
//   node tools/battleStuck.mjs                          two long battles of 12 a side
//   node tools/battleStuck.mjs --minutes=10 --seeds=3,11,23 --men=12
//   node tools/battleStuck.mjs --out=<file>             also every case with its path (JSON)
//
//   const w = new StuckWatch(game); game.update(dt); w.step(dt); w.done()
//
// Two measures, in seconds added up over all the men:
//   still   he has pushed on for 1.5 s and is within 40 cm of where he was
//   milling he has pushed on for 10 s, with nobody to shoot at, and has stayed
//           within 2.5 m (so sidesteps and hops in front of a wall count too)
// A case is one man's stay in one place, from when he came there to when he left.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FLAG_SOLID, FLAG_FOLIAGE } from '../src/physics/collision.js';

const EVERY = 0.1; // s between looks
const STILL = { over: 1.5, within: 0.4 },
  MILLING = { over: 10, within: 2.5 };
const PUSH = 0.35; // how hard he must want to move (0 to 1) to count as wanting to

// What a bot is up to, in a word or two.
export function doingWhat(brain) {
  if (!brain) return 'no bot';
  const { s, game: g } = brain;
  if (brain.ride) return `ride: ${brain.ride.phase ?? brain.ride.state ?? 'on his way to it'}`;
  if (brain.cover && !brain._atCover()) return 'running to cover';
  if (brain.cover) return 'in cover';
  if (brain.target) return 'fighting in the open';
  if (brain.hunt?.go) return 'going after an enemy';
  if (brain.post) return brain._atPost() ? 'on his post' : 'going to his post';
  if (brain.watch) return 'going to his place on the point';
  return brain._inGoal() ? 'on the point' : 'going to the point';
}

// The solid thing he pushes at, going towards (wx, wz), or null.
export function pushingAt(game, b, wx, wz) {
  let best = null,
    most = 0.15;
  for (const box of game.world.collision.query(b.x - 0.45, b.y + 0.3, b.z - 0.45, b.x + 0.45, b.y + 1.6, b.z + 0.45, [], FLAG_SOLID)) {
    if (box.flags & FLAG_FOLIAGE) continue;
    const px = b.x - box.cx,
      py = b.y + 0.6 - box.cy,
      pz = b.z - box.cz;
    const at = [px, py, pz];
    const l = ['ax', 'ay', 'az'].map((k, i) => {
      const a = box[k],
        h = [box.hx, box.hy, box.hz][i];
      const v = px * a[0] + py * a[1] + pz * a[2];
      return Math.max(-h, Math.min(h, v)) - v;
    });
    for (let i = 0; i < 3; i++) at[i] = l[0] * box.ax[i] + l[1] * box.ay[i] + l[2] * box.az[i];
    const d = Math.hypot(at[0], at[2]);
    if (d > 0.4) continue;
    const into = d < 1e-6 ? 1 : (at[0] * wx + at[2] * wz) / d;
    if (into > most) (most = into), (best = box);
  }
  return best;
}

export function nameOf(box) {
  if (!box) return 'nothing solid';
  if (box.owner) return box.owner.isVehicle ? `a vehicle (${box.owner.def.id})` : 'an object';
  if (box.tree || box.trunk) return 'a tree';
  return `${box.village?.tag ? `${box.village.tag}, ` : ''}${box.material}`;
}

export class StuckWatch {
  constructor(game) {
    this.g = game;
    this.t = 0;
    this.next = 0;
    this.men = new Map();
    this.sum = { still: 0, milling: 0, wanting: 0, onFoot: 0 };
    this.cases = [];
  }
  step(dt) {
    this.t += dt;
    if (this.t < this.next) return;
    this.next += EVERY;
    for (const s of this.g.soldiers) {
      let m = this.men.get(s);
      if (!m) this.men.set(s, (m = { still: null, milling: null, one: null, trace: [] }));
      const it = s.intent,
        b = s.body;
      const up = s.alive && !s.vehicle && !s.isPlayer && !!s.brain;
      const wants = up && Math.hypot(it.mx, it.mz) > PUSH;
      if (up) this.sum.onFoot += EVERY;
      if (wants) this.sum.wanting += EVERY;
      const still = this._stay(m, 'still', wants, b, STILL),
        milling = this._stay(m, 'milling', wants && !s.brain?.target, b, MILLING);
      if (up) {
        m.trace.push([+b.x.toFixed(2), +b.z.toFixed(2)]);
        if (m.trace.length > 300) m.trace.shift();
      }
      // One case for as long as he is stuck near one place (with up to 3 s off between).
      if (still || milling) {
        const c = m.one;
        if (c && this.t - c.last < 3 && Math.hypot(b.x - c.x, b.z - c.z) < 3) (c.last = this.t), (c.for = +(this.t - c.at).toFixed(1));
        else {
          const sin = Math.sin(b.yaw),
            cos = Math.cos(b.yaw);
          const br = s.brain,
            p = br.path?.[br.pathI];
          const box = pushingAt(this.g, b, it.mx * cos + it.mz * sin, -it.mx * sin + it.mz * cos);
          m.one = { man: s.id, cls: s.cls, at: +(this.t - (still ? STILL : MILLING).over).toFixed(1), last: this.t, for: (still ? STILL : MILLING).over, x: +b.x.toFixed(2), y: +b.y.toFixed(2), z: +b.z.toFixed(2), doing: doingWhat(br), what: nameOf(box), box, aim: p && { x: p.x, z: p.z, door: !!p.door, left: br.path.length - br.pathI }, stance: b.stance, trace: m.trace };
          this.cases.push(m.one);
          m.trace = m.trace.slice();
        }
      }
    }
  }
  // How long he has pushed on without getting further than that; true once it is too long.
  _stay(m, key, wants, b, { over, within }) {
    const w = m[key];
    if (!wants) return (m[key] = null), false;
    if (!w || Math.hypot(b.x - w.x, b.z - w.z) > within) return (m[key] = { x: b.x, z: b.z, t: this.t }), false;
    const long = this.t - w.t;
    if (long < over) return false;
    // (The time it took to be sure counts too.)
    this.sum[key] += w.told ? EVERY : over;
    w.told = true;
    return true;
  }
  done() {
    return { seconds: this.t, ...this.sum, cases: this.cases.slice().sort((a, b) => b.for - a.for) };
  }
}

export const tally = (cases, key) => {
  const by = new Map();
  for (const c of cases) {
    const k = key(c),
      o = by.get(k) ?? { n: 0, s: 0 };
    o.n++;
    o.s += c.for;
    by.set(k, o);
  }
  return [...by].sort((a, b) => b[1].s - a[1].s).map(([k, o]) => `${k}: ${o.n} cases, ${o.s.toFixed(0)} s`);
};

async function main() {
  const { makeBattle } = await import('../src/server/battle.js');
  const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
  const minutes = +(arg.minutes || 10);
  const all = [];
  const SIDES = [['US', 'GE'], ['SU', 'GE'], ['GE', 'US'], ['GE', 'SU']];
  for (const [i, seed] of String(arg.seeds || '3,11').split(',').map(Number).entries()) {
    const [attackers, defenders] = SIDES[i % 4];
    const g = await makeBattle({ seed, perSide: +(arg.men || 12), attackers, defenders, vehicles: true, minutes: 60 });
    const w = new StuckWatch(g);
    const steps = [];
    for (let k = 0; k < minutes * 3600; k++) {
      const t = performance.now();
      g.update(1 / 60);
      steps.push(performance.now() - t);
      w.step(1 / 60);
    }
    const r = w.done();
    steps.sort((a, b) => a - b);
    const min = r.seconds / 60;
    console.log(`seed ${seed}, ${attackers} attack ${defenders}, ${min.toFixed(0)} min: still ${r.still.toFixed(0)} man-seconds (${(r.still / min).toFixed(1)}/min), milling ${r.milling.toFixed(0)} (${(r.milling / min).toFixed(1)}/min), of ${r.wanting.toFixed(0)} wanting to move; ${r.cases.length} cases, ${r.cases.filter((c) => c.for > 5).length} over 5 s, longest ${r.cases[0]?.for ?? 0} s; a step ${(steps.reduce((a, b) => a + b, 0) / steps.length).toFixed(3)} ms, 99 in 100 under ${steps[Math.floor(steps.length * 0.99)].toFixed(2)}, worst ${steps.at(-1).toFixed(1)}`);
    for (const c of r.cases) all.push({ seed, ...c });
  }
  for (const [name, key] of [['pushing at', (c) => c.what], ['while', (c) => c.doing]]) console.log(`\n${name}\n  ${tally(all, key).slice(0, 14).join('\n  ')}`);
  console.log('\nthe longest');
  for (const c of all.sort((a, b) => b.for - a.for).slice(0, +(arg.top || 20))) console.log(`  seed ${c.seed}, ${c.at} s, man ${c.man} (${c.cls}), ${c.for} s at (${c.x}, ${c.z}): ${c.doing}, ${c.what}${c.aim ? `, for (${c.aim.x.toFixed(1)}, ${c.aim.z.toFixed(1)})${c.aim.door ? ' a door' : ''}, ${c.aim.left} left` : ', no path'}`);
  if (arg.out) writeFileSync(arg.out, JSON.stringify(all.map(({ box, ...c }) => ({ ...c, box: box && { cx: box.cx, cy: box.cy, cz: box.cz, hx: box.hx, hy: box.hy, hz: box.hz, yaw: box.yaw, pitch: box.pitch, nav: box.village?.nav } }))));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
