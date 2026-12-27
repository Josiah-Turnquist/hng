// What posing soldiers costs, counted and not only timed: how often each function
// is called and each loop is gone round for the same 60 men. Counts are the same
// on a busy machine as on a quiet one; times are not.
//
//   node tools/pose_cost.mjs                     counts a frame, near and far men
//   node tools/pose_cost.mjs <other worktree>    the two side by side, and the processor
//                                                time each takes, turn about
//   node tools/pose_cost.mjs <other> --rounds=9 --top=30
import { Session } from 'node:inspector/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const HERE = resolve(fileURLToPath(import.meta.url), '../..');
const GUNS = ['m1_garand', 'kar98k', 'mp40', 'ppsh41', 'mg42', 'mosin_9130', 'thompson_m1a1', 'stg44', 'bar_m1918a2', 'm1911a1', 'mp34', 'panzerschreck'];
const STAND = ['stand', 'stand run', 'stand aim walk', 'crouch aim', 'crouch', 'lie aim', 'lie crawl', 'stand walk', 'crouch walk', 'stand aim'];
const REST = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, sprinting: false, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, lean: 0, recoil: 0, action: null, actionT: 0, alive: true, deathT: 0, seated: false };
// The ground of the two sets: level, and a hillside.
const GROUND = { level: () => 0, slope: (x, z) => 0.15 * x - 0.12 * z };

// 60 men in every stance with a dozen guns, on that ground, near or far off.
// wall: m to a wall in front of each of them (Infinity: they look for one, and
// there is none).
export async function squad(root, { far = false, ground = 'level', wall = 0 } = {}) {
  const at = (f) => import(pathToFileURL(resolve(root, f)));
  // (A tree from before they minded walls has no such file.)
  const { Room } = wall ? await at('src/actors/soldierRoom.js').catch(() => ({})) : {};
  const box = Room && wall < 9 ? new (await at('src/physics/collision.js')).Box(0, 1.5, -wall - 0.5, 4, 1.5, 0.5) : null;
  const P = await import(pathToFileURL(resolve(root, 'tools/pose_check.mjs')));
  const men = [];
  for (let i = 0; i < 60; i++) {
    const { m } = P.man(GUNS[i % GUNS.length], i % 2, { surface: false });
    m.setGround(GROUND[ground]);
    if (far) m.setLod(3);
    if (Room) m.setRoom(new Room((a, b, c, d, e, f, list) => void ((list.length = 0), box && list.push(box))));
    m.anim.time = i * 0.37;
    men.push([m, { ...REST, ...P.STATES[STAND[(i * 7 + Math.floor(i / 10)) % 10]] }]);
  }
  const frame = () => {
    for (const [m, s] of men) m.update(1 / 60, s);
  };
  for (let i = 0; i < 90; i++) frame();
  return { men, frame };
}

// How often a frame each function of src/actors is called, and every block of
// code in it gone through: { calls: { name: n }, passes, total }.
export async function counts(root, how, frames = 40) {
  const s = new Session();
  s.connect();
  await s.post('Profiler.enable');
  await s.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  const q = await squad(root, how);
  await s.post('Profiler.takePreciseCoverage'); // (what came before is not counted)
  for (let i = 0; i < frames; i++) q.frame();
  const { result } = await s.post('Profiler.takePreciseCoverage');
  await s.post('Profiler.stopPreciseCoverage');
  s.disconnect();
  const calls = {};
  let all = 0,
    passes = 0;
  for (const f of result) {
    const mine = /src\/actors\/[^/]+$/.test(f.url);
    if (!mine && !/three/.test(f.url)) continue;
    for (const { functionName, ranges } of f.functions) {
      const n = ranges[0].count / frames;
      all += n;
      if (!mine) continue;
      calls[functionName || '(no name)'] = (calls[functionName || '(no name)'] || 0) + n;
      for (const r of ranges.slice(1)) passes += r.count / frames;
    }
  }
  return { calls, passes, all };
}

export const SETS = [
  ['near, level', {}],
  ['near, slope', { ground: 'slope' }],
  ['far, level', { far: true }],
  ['far, slope', { far: true, ground: 'slope' }],
  ['near, looking for walls, none there', { wall: Infinity }],
  ['near, by a wall', { wall: 0.6 }],
  ['far, by a wall', { far: true, wall: 0.6 }],
];

// One of those, or the timing, in a process of its own (only the first count in a process is right).
export const run = (r, what, i) => {
  const c = spawnSync(process.execPath, [fileURLToPath(import.meta.url), r, `--child=${what},${i}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (c.status) throw new Error(c.stderr);
  return JSON.parse(c.stdout.trim().split('\n').pop());
};

async function main() {
  const arg = (n, d) => +(process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d);
  const child = process.argv.find((a) => a.startsWith('--child='))?.slice(8);
  const root = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (child) {
    const [what, i] = child.split(',');
    const how = SETS[i][1];
    if (what === 'count') return console.log(JSON.stringify(await counts(root, how)));
    // (Both trees in one process, a short turn each, over and over: what else
    // the machine is doing then slows the two alike.)
    const Q = [];
    for (const r of what === 'time' ? [root, HERE] : [HERE, root]) Q.push((await squad(r, how)).frame);
    const T = [[], []];
    for (let r = 0; r < 260; r++)
      for (const i of r & 1 ? [0, 1] : [1, 0]) {
        const t = process.cpuUsage().user;
        for (let k = 0; k < 8; k++) Q[i]();
        if (r >= 60) T[i].push((process.cpuUsage().user - t) / 8000);
      }
    if (what !== 'time') T.reverse();
    return console.log(JSON.stringify(T.map((t) => t.sort((a, b) => a - b)).map((t) => [t[0], t[t.length >> 1]])));
  }
  const roots = root ? [resolve(root), HERE] : [HERE];
  for (let i = 0; i < SETS.length; i++) {
    const C = roots.map((r) => run(r, 'count', i));
    const b = C.at(-1),
      a = C[0];
    console.log(`\n${SETS[i][0]}: calls in all ${C.map((c) => c.all.toFixed(0)).join(' -> ')}, passes ${C.map((c) => c.passes.toFixed(0)).join(' -> ')}`);
    const names = [...new Set([...Object.keys(a.calls), ...Object.keys(b.calls)])];
    const by = (n) => (root ? Math.abs((b.calls[n] || 0) - (a.calls[n] || 0)) : b.calls[n]);
    for (const n of names.sort((x, y) => by(y) - by(x)).slice(0, arg('top', 14))) console.log(`  ${n.padEnd(18)} ${C.map((c) => (c.calls[n] || 0).toFixed(1).padStart(9)).join(' -> ')}`);
  }
  const rounds = arg('rounds', root ? 5 : 0);
  if (!rounds) return;
  console.log(`\nprocessor time for 60 men a frame (ms), ${rounds} rounds of 200 turns each: the lowest, the middle, and how much more this tree takes (the middle of either order taken together; every round):`);
  for (let i = 0; i < SETS.length; i++) {
    const T = [];
    for (let r = 0; r < rounds; r++) T.push(run(roots[0], r & 1 ? 'time2' : 'time', i));
    const mid = (a) => a.sort((x, y) => x - y)[a.length >> 1];
    const two = (f) => [0, 1].map((k) => f(T.map((t) => t[k])).toFixed(3)).join(' -> ');
    const more = T.map((t) => 100 * (t[1][1] / t[0][1] - 1));
    // (Whichever tree is loaded second runs slower: half the rounds have it the other way round.)
    const half = (k) => mid(more.filter((_, r) => r % 2 === k));
    const all = rounds > 1 ? (half(0) + half(1)) / 2 : more[0];
    console.log(`  ${SETS[i][0].padEnd(12)} ${two((a) => Math.min(...a.map((x) => x[0])))}   ${two((a) => mid(a.map((x) => x[1])))}   ${all.toFixed(1)}% (${more.map((x) => x.toFixed(1)).join(' ')})`);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main().then(() => process.exit(0));
