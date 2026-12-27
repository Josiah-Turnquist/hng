// Dead men lying inside things: every man killed in the battles of
// tools/battle_watch.mjs is followed from his fall until he lies still, and how
// deep any part of him is in a tree, a wall or another dead man is measured
// with his hit zones, which are the size of him in his clothes.
//
//   node tools/dead_check.mjs                  all six battles, two at a time
//   node tools/dead_check.mjs --battle=1       only that one (0 to 5)
//   node tools/dead_check.mjs --top=20         a longer list
//   node tools/dead_check.mjs --out=<file>     also keep every death, with all there is to draw of it
//
// Counted: over 3.5 cm in something built or a tree (what he lies on is none),
// over 5 cm in another dead man (clothes give). In a vehicle: battle_watch.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { apart } from './seat_check.mjs';
import { sphereBox } from '../src/vehicles/vehicle.js';
import { FLAG_SOLID, FLAG_FOLIAGE } from '../src/physics/collision.js';

export const WALL = 3.5, MAN = 5; // cm
const LIES = 5; // s after he was killed: he lies as he will lie
const _p = new THREE.Vector3(),
  _n = new THREE.Vector3(),
  _list = [];

// How deep he is (his hit zones in the world) in what is built or grows there:
// { cm, what, part }.
export function inSolid(zones, collision) {
  const worst = { cm: 0, what: '', part: '' };
  for (const z of zones)
    for (let i = 0; i <= 4; i++) {
      const k = i / 4;
      _p.set(z.ax + (z.bx - z.ax) * k, z.ay + (z.by - z.ay) * k, z.az + (z.bz - z.az) * k);
      for (const b of collision.query(_p.x - z.r, _p.y - z.r, _p.z - z.r, _p.x + z.r, _p.y + z.r, _p.z + z.r, _list, FLAG_SOLID)) {
        if (b.owner?.body || b.enabled === false || b.flags & FLAG_FOLIAGE) continue;
        const cm = 100 * sphereBox(_p, z.r, b, _n);
        // (What he lies on is no wall.)
        if (cm > worst.cm && _n.y < 0.7) Object.assign(worst, { cm, what: b.tree || b.trunk ? 'tree' : 'wall', part: z.part });
      }
    }
  return worst;
}
export function inMen(zones, others) {
  const worst = { cm: 0, what: 'man', part: '' };
  for (const o of others)
    for (const a of zones)
      for (const b of o) {
        const cm = 100 * (a.r + b.r - apart(a, b));
        if (cm > worst.cm) Object.assign(worst, { cm, part: `${a.part} in his ${b.part}` });
      }
  return worst;
}

const zonesOf = (s) => s.model.getHitboxes([]);
async function battle(n, seconds, keep) {
  const { BATTLES } = await import('./battle_watch.mjs');
  const { offlineBattle, onlineBattle } = await import('./battleScene.mjs');
  const { Watch } = await import('./battleLook.mjs');
  const B = BATTLES[n];
  const b = await (B.online ? onlineBattle : offlineBattle)({ perSide: 12, ...B });
  const scene = (s) => Watch.prototype._scene.call({ g: b.game, _who: Watch.prototype._who }, { s, model: s.model });
  const deaths = [],
    open = new Map();
  for (let i = 0; i < seconds * 60; i++) {
    b.frame();
    for (const s of b.game.soldiers) {
      if (s.alive || !s.model?.root.visible || s.hidden || s.model.anim.mount?.dying) {
        if (s.alive) open.delete(s);
        continue;
      }
      let d = open.get(s);
      if (!d) open.set(s, (d = { battle: n, at: +(i / 60).toFixed(1), man: s.id, t: 0, wall: null, body: null })), deaths.push(d);
      d.t += 1 / 60;
      if (d.t < LIES || d.wall) continue;
      const Z = zonesOf(s);
      d.wall = inSolid(Z, b.game.world.collision);
      // (Of two dead men in each other the one killed last has it.)
      d.body = inMen(Z, [...open].filter(([o, e]) => o !== s && e.at <= d.at && o.model && Math.hypot(o.model.root.position.x - s.model.root.position.x, o.model.root.position.z - s.model.root.position.z) < 4).map(([o]) => zonesOf(o)));
      if (keep) d.scene = scene(s);
    }
  }
  b.close();
  return deaths.filter((d) => d.wall);
}

async function main() {
  const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
  if (arg.child !== undefined) {
    writeFileSync(arg.into, JSON.stringify(await battle(+arg.child, 60 * (arg.minutes || 3), arg.keep)));
    process.exit(0);
  }
  const left = arg.battle !== undefined ? String(arg.battle).split(',').map(Number) : [0, 1, 2, 3, 4, 5];
  const into = mkdtempSync(join(tmpdir(), 'dead-check-')),
    all = [];
  const one = async () => {
    for (let n = left.shift(); n !== undefined; n = left.shift())
      await new Promise((done, fail) => {
        const file = join(into, `${n}.json`);
        spawn(process.execPath, [fileURLToPath(import.meta.url), `--child=${n}`, `--into=${file}`, `--minutes=${arg.minutes || 3}`, ...(arg.out ? ['--keep'] : [])], { stdio: 'inherit' }).on('exit', (code) => (code ? fail(new Error(`battle ${n} broke off`)) : (all.push(...JSON.parse(readFileSync(file, 'utf8'))), done())));
      });
  };
  await Promise.all([one(), one()]);
  rmSync(into, { recursive: true });
  const line = (kind, list, limit) => {
    const cm = list.map((d) => d.cm).sort((a, b) => b - a),
      over = cm.filter((x) => x > limit);
    console.log(`${kind.padEnd(8)} ${String(over.length).padStart(3)} of ${all.length} dead men over ${limit} cm, ${over.filter((x) => x > 10).length} over 10, ${over.filter((x) => x > 20).length} over 20; worst ${(cm[0] || 0).toFixed(1)} cm, all together ${over.reduce((a, b) => a + b, 0).toFixed(0)} cm`);
  };
  line('tree', all.map((d) => d.wall).filter((d) => d.what === 'tree'), WALL);
  line('wall', all.map((d) => d.wall).filter((d) => d.what === 'wall'), WALL);
  line('man', all.map((d) => d.body), MAN);
  const list = all.flatMap((d) => [d.wall, d.body].filter((x) => x.cm > (x === d.body ? MAN : WALL)).map((x) => ({ ...x, d })));
  list.sort((a, b) => b.cm - a.cm);
  console.log('');
  for (const f of list.slice(0, +(arg.top || 12))) console.log(`${f.cm.toFixed(1).padStart(6)} cm  his ${f.part}${f.what === 'man' ? ' (another dead man)' : ` in a ${f.what}`}: battle ${f.d.battle}, ${f.d.at} s, man ${f.d.man}`);
  if (arg.out) writeFileSync(arg.out, JSON.stringify(all));
}
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) await main();
