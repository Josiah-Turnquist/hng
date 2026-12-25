// Where a game server's battle keeps its memory.
//
//   node --expose-gc tools/battleMemory.mjs [--seconds 60] [--per-side 30] [--json]
//
// Builds one battle as the server does (src/server/battle.js makeBattle: the
// Town map, 30 a side with jeeps and bikes, seed 3), then steps it on. After
// each stage of the build it forces a collection and notes the program's
// memory: resident (rss), the JavaScript heap, and the typed arrays' memory
// (arrayBuffers, which sits outside the heap). At the end it walks everything
// the battle can reach and adds up the typed arrays and the big plain arrays
// by where they hang, so the largest holders can be named.
//
// The stages are seen without changing the battle's code: makeBattle pauses
// between the pieces of its build (breather, so other battles get their turns)
// and asks every room in `running` how far behind it is. A stand-in room is put
// there that answers "not behind" and notes the memory the first time it is
// asked after each piece.
import v8 from 'node:v8';
import { makeBattle, step, running } from '../src/server/battle.js';
import { VEHICLE_MODELS } from '../src/vehicles/models/index.js';

const args = process.argv.slice(2);
const opt = (name, d) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : d;
};
const SECONDS = opt('--seconds', 60);
const PER_SIDE = opt('--per-side', 30);
const JSON_OUT = args.includes('--json');

if (!global.gc) {
  console.error('Run with node --expose-gc for honest numbers.');
  process.exit(1);
}

const MB = (n) => n / 1048576;
const rows = [];
let t0 = performance.now();
function note(stage) {
  global.gc();
  global.gc();
  const m = process.memoryUsage();
  const h = v8.getHeapStatistics();
  const ms = performance.now() - t0;
  rows.push({ stage, rss: MB(m.rss), heap: MB(m.heapUsed), arrayBuffers: MB(m.arrayBuffers), external: MB(m.external), heapTotal: MB(h.total_heap_size), ms });
  t0 = performance.now();
}

// The names of the pieces, in the order makeBattle builds them (one pause
// after each; one after each kind of vehicle's skeleton, counted as one row).
const kinds = Object.keys(VEHICLE_MODELS).length;
const PIECES = [...Array(kinds - 1).fill(null), 'vehicle skeletons', 'terrain', 'village plan', 'village', 'vegetation', 'own boxes', 'route grid (men)', 'route grid (vehicles)'];
let piece = 0;
let lastAsk = -1;
let pauses = 0;
// A pause asks each room once at least; a new pause is told from the last by
// the time between asks (a pause lasts a millisecond or more, the asks within
// one are back to back).
const watcher = {
  lag() {
    const now = performance.now();
    if (now - lastAsk > 0.5 && piece < PIECES.length) {
      const name = PIECES[piece++];
      if (name) note(name);
    }
    lastAsk = performance.now();
    pauses++;
    return 0;
  },
};

note('before anything');
running.add(watcher);
const buildStart = performance.now();
const g = await makeBattle({ perSide: PER_SIDE, vehicles: true, seed: 3 });
const buildMs = performance.now() - buildStart;
running.delete(watcher);
// Whatever pieces the build did not pause after are counted with the last one.
note('soldiers and vehicles');
const stepStart = performance.now();
step(g, SECONDS);
const stepMs = (performance.now() - stepStart) / (SECONDS * 60);
note(`after ${SECONDS} s of stepping`);

// --- The largest holders --------------------------------------------------------------
// Walks everything reachable from the battle and adds up, by the path it was
// first reached by (cut to a few steps), the bytes of typed arrays and an
// estimate for plain arrays (8 bytes a slot) and objects (a slot each).
function holders(root, depth = 3) {
  const seen = new Set();
  const byOwner = new Map();
  const byKind = new Map();
  const add = (map, k, bytes) => map.set(k, (map.get(k) || 0) + bytes);
  // (Breadth first, so each thing is put down to the shortest way to it.)
  const stack = [[root, 'battle']];
  for (let qi = 0; qi < stack.length; qi++) {
    const [o, path] = stack[qi];
    stack[qi] = null;
    if (o === null || typeof o !== 'object' || seen.has(o)) continue;
    seen.add(o);
    const owner = path
      .split('.')
      .slice(0, depth + 1)
      .join('.');
    if (ArrayBuffer.isView(o)) {
      if (!seen.has(o.buffer)) {
        seen.add(o.buffer);
        add(byOwner, owner, o.buffer.byteLength);
        add(byKind, o.constructor.name, o.buffer.byteLength);
      }
      continue;
    }
    if (o instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && o instanceof SharedArrayBuffer)) {
      add(byOwner, owner, o.byteLength);
      add(byKind, o.constructor.name, o.byteLength);
      continue;
    }
    let keys;
    try {
      keys = Array.isArray(o) ? null : Object.keys(o);
    } catch {
      continue;
    }
    if (Array.isArray(o)) {
      add(byOwner, owner, 16 + o.length * 8);
      add(byKind, 'Array', 16 + o.length * 8);
      // (Long arrays of numbers are not walked item by item.)
      if (o.length && typeof o[0] !== 'object') continue;
      for (let i = 0; i < o.length; i++) stack.push([o[i], `${path}[]`]);
      continue;
    }
    if (o instanceof Map || o instanceof Set) {
      add(byOwner, owner, 16 + o.size * 24);
      add(byKind, o.constructor.name, 16 + o.size * 24);
      for (const v of o.values()) stack.push([v, `${path}{}`]);
      if (o instanceof Map) for (const v of o.keys()) if (typeof v === 'object') stack.push([v, `${path}{}`]);
      continue;
    }
    add(byOwner, owner, 24 + keys.length * 8);
    add(byKind, o.constructor?.name || 'Object', 24 + keys.length * 8);
    for (const k of keys) {
      let v;
      try {
        v = o[k];
      } catch {
        continue;
      }
      if (v && typeof v === 'object') stack.push([v, `${path}.${k}`]);
    }
  }
  const top = (map, n) =>
    [...map]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([k, b]) => ({ holder: k, mb: +MB(b).toFixed(1) }));
  return { owners: top(byOwner, 25), kinds: top(byKind, 12), total: MB([...byOwner.values()].reduce((a, b) => a + b, 0)) };
}

const held = holders(g);

if (JSON_OUT) {
  console.log(JSON.stringify({ rows, buildMs, stepMs, held }));
} else {
  const f = (n) => n.toFixed(1).padStart(8);
  console.log(`\nA ${PER_SIDE}-a-side battle with vehicles (seed 3), built as the server does.\n`);
  console.log('stage                         rss MB   heap MB heap held  arrays MB  took ms');
  for (const r of rows) console.log(`${r.stage.padEnd(28)}${f(r.rss)}  ${f(r.heap)}  ${f(r.heapTotal)}  ${f(r.arrayBuffers)}  ${r.ms.toFixed(0).padStart(7)}`);
  console.log(`\nbuild ${buildMs.toFixed(0)} ms (including its pauses); a step ${stepMs.toFixed(2)} ms on average`);
  console.log(`\nlargest holders reachable from the battle (about ${held.total.toFixed(0)} MB counted):`);
  for (const h of held.owners) console.log(`  ${String(h.mb).padStart(7)} MB  ${h.holder}`);
  console.log('\nby kind:');
  for (const h of held.kinds) console.log(`  ${String(h.mb).padStart(7)} MB  ${h.holder}`);
}
