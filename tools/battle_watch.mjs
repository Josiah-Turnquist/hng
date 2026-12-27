// Runs real battles without a browser, draws every man in every frame as the
// page would, and measures what the other tools only measure in single poses:
// what a player really gets to see, how often, and why.
//
//   node tools/battle_watch.mjs                        all six battles, two at a time
//   node tools/battle_watch.mjs --minutes=1            shorter ones
//   node tools/battle_watch.mjs --battle=2             only that one (0 to 5)
//   node tools/battle_watch.mjs --top=60               a longer list
//   node tools/battle_watch.mjs --out=<folder>         also keep the faults and the moments before the
//                                                      worst of each group (faults.json, worst-*.json)
//   node tools/battle_watch.mjs --also                 the three checks of tools/battle_checks.mjs too
//
// Three of the battles are played on this machine, three online (the men a
// player sees are then only what the server sent him). A battle with the same
// number is the same battle every time. Nothing is written without --out, and
// nothing goes over a network. What is measured: tools/battleLook.mjs.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offlineBattle, onlineBattle } from './battleScene.mjs';
import { Watch, groups, groupOf } from './battleLook.mjs';

// (There is one battle map, the town. The battles differ in who attacks, and so
// in the ground fought over, the weapons and the vehicles.)
export const BATTLES = [
  { name: 'offline, US attack Germans', seed: 3, attackers: 'US', defenders: 'GE' },
  { name: 'offline, Soviets attack Germans', seed: 11, attackers: 'SU', defenders: 'GE' },
  { name: 'offline, Germans attack US', seed: 23, attackers: 'GE', defenders: 'US' },
  { name: 'online, US attack Germans', seed: 3, attackers: 'US', defenders: 'GE', online: true },
  { name: 'online, Soviets attack Germans', seed: 11, attackers: 'SU', defenders: 'GE', online: true },
  { name: 'online, Germans attack Soviets, only what a player is sent', seed: 23, attackers: 'GE', defenders: 'SU', online: true, sending: 'real' },
];

export async function watch(battle, { seconds = 180, perSide = 12, every = 12, alike = false, skip = 0 } = {}) {
  const b = await (battle.online ? onlineBattle : offlineBattle)({ perSide, ...battle });
  try {
    // (What is skipped is not drawn. The last 2 s of it are, unmeasured: a man first
    // drawn at the end of his bandaging hurried through all of it in a moment.)
    const warm = Math.min(skip, 2);
    if (skip > warm) b.skip(skip - warm);
    for (let i = 0; i < warm * 60; i++) b.frame();
    const w = new Watch(b, { every, alike });
    for (let i = 0; i < seconds * 60; i++) {
      b.frame();
      w.frame();
    }
    return { ...w.done(), worst: w.worst };
  } finally {
    b.close();
  }
}

const num = (x) => (x < 10 ? x.toFixed(1) : x.toFixed(0));
const some = (list) => list.slice(0, 3).map(([k, n]) => `${k} ${n}`).join(', ');
export const line = (g) => {
  const w = g.worst;
  return `${num(g.perMinute).padStart(5)}/min  ${num(g.x)} ${g.unit} (half over ${num(g.middle)}), lasts ${g.lasts.toFixed(2)} s, at most ${g.longest.toFixed(1)}: ${g.id} (${some(g.parts)}); ${g.men} men; ${some(g.guns)} | worst: ${w.what}, ${w.doing}, battle ${w.battle ?? 0}, ${w.at} s, man ${w.man}, slope ${w.slope}, pitch ${w.pitch}${w.action ? `, ${w.action} at ${w.into}` : ''}${w.changed.length ? `, ${w.changed.join(', ')}` : ''}`;
};

async function main() {
  const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
  const seconds = 60 * (arg.minutes || 3);
  if (arg.child !== undefined) {
    const n = +arg.child,
      t = performance.now();
    const r = await watch(BATTLES[n], { seconds, perSide: +(arg.men || 12) });
    for (const f of r.faults) f.battle = n;
    writeFileSync(join(arg.into, `battle${n}.json`), JSON.stringify({ n, took: (performance.now() - t) / 1000, ...r, worst: [...r.worst].map(([id, w]) => ({ id, x: w.x, at: w.f.at, man: w.man, film: w.film, scene: w.scene })) }));
    process.exit(0);
  }
  const which = arg.battle !== undefined ? String(arg.battle).split(',').map(Number) : BATTLES.map((_, i) => i);
  const into = mkdtempSync(join(tmpdir(), 'battle-watch-'));
  const began = performance.now();
  try {
    const left = [...which];
    const one = async () => {
      for (let n = left.shift(); n !== undefined; n = left.shift())
        await new Promise((done, fail) => {
          const c = spawn(process.execPath, ['--max-old-space-size=3500', fileURLToPath(import.meta.url), `--child=${n}`, `--minutes=${seconds / 60}`, `--men=${arg.men || 12}`, `--into=${into}`], { stdio: ['ignore', 'ignore', 'inherit'] });
          c.on('exit', (code) => (code ? fail(new Error(`battle ${n} (${BATTLES[n].name}) stopped with ${code}`)) : done()));
        });
    };
    await Promise.all([one(), one()]);
    const R = which.map((n) => JSON.parse(readFileSync(join(into, `battle${n}.json`), 'utf8')));
    const all = R.flatMap((r) => r.faults),
      time = R.reduce((a, r) => a + r.seconds, 0);
    const G = groups(all, time);
    console.log(`${G.length} groups of faults in ${(time / 60).toFixed(1)} minutes of battle; what is seen the most first`);
    G.slice(0, +(arg.top || 40)).forEach((g, i) => console.log(`${String(i + 1).padStart(3)}. ${line(g)}`));
    const measures = [...new Set(all.map((f) => f.measure))].sort();
    console.log('\nFaults a minute in each battle:');
    for (const m of measures) console.log(m.padEnd(24), R.map((r) => ((r.faults.filter((f) => f.measure === m).length * 60) / r.seconds).toFixed(1).padStart(8)).join(''));
    for (const r of R) console.log(`${r.n}: ${BATTLES[r.n].name}: ${(r.seconds / 60).toFixed(1)} min, ${r.deaths} men killed, ${r.manFrames} men drawn, all watched for leaps, ${r.looks} looked at closely (${((100 * r.looks) / r.manFrames).toFixed(0)} in 100); took ${r.took.toFixed(0)} s`);
    console.log(`\nMan-seconds of wanting to move and getting nowhere (tools/battleStuck.mjs), still / milling about: ${R.map((r) => `${r.stuck.still.toFixed(0)} / ${r.stuck.milling.toFixed(0)}`).join(', ')}; a minute ${((R.reduce((a, r) => a + r.stuck.still, 0) * 60) / time).toFixed(1)} / ${((R.reduce((a, r) => a + r.stuck.milling, 0) * 60) / time).toFixed(1)}`);
    if (arg.out) {
      mkdirSync(arg.out, { recursive: true });
      writeFileSync(join(arg.out, 'faults.json'), JSON.stringify({ seconds: time, faults: all }));
      const worst = R.flatMap((r) => r.worst.map((w) => ({ ...w, battle: r.n })));
      G.slice(0, 60).forEach((g, i) => writeFileSync(join(arg.out, `worst-${String(i + 1).padStart(2, '0')}.json`), JSON.stringify({ group: { ...g, line: line(g) }, ...worst.filter((w) => w.id === groupOf(g.worst)).sort((a, b) => b.x - a.x)[0] })));
    }
    if (arg.also) for (const text of await (await import('./battle_checks.mjs')).all()) console.log(text);
    console.log(`\ntook ${((performance.now() - began) / 1000).toFixed(0)} s`);
  } finally {
    rmSync(into, { recursive: true, force: true });
  }
  process.exit(0);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
