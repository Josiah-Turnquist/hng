// How much each player is sent of a battle, and what it costs the server to
// work it out (src/server/sending.js): before (everyone the same snapshot,
// every soldier in it), with only the soldiers who changed, and with only the
// enemies each could know about too. All three are made from the same battle
// at the same moments, so they compare fairly.
//
//   node tools/sendingData.mjs [players ...]     e.g. node tools/sendingData.mjs 10 30
//
// A 30-a-side battle with its vehicles (seed 4). The players are put in with
// addPlayer (server/battle.js) as the game server does, and then each is
// handed a bot's brain, so they go about the battle as soldiers do rather
// than standing where they came in (no browsers here to drive them). They
// are still the ones each snapshot is made for. The battle runs WARM seconds
// first, so it has spread out, then MEASURE seconds are measured.
//
// Bytes: the text of each message, and the same deflated on its own (the
// server's compression, perMessageDeflate, keeps what it has seen between
// messages and does a little better, so this is a fair stand-in on the high
// side). Time: the battle's own step, then what each way of sending adds to
// it, in thousandths of a second per step (60 steps a second, so a step may
// take up to 16.7 in all). Rays: the lines of sight cast a second.
import zlib from 'node:zlib';
import { makeBattle, addPlayer, ATT, DEF } from '../src/server/battle.js';
import { snapshot, watchEvents } from '../src/net/protocol.js';
import { Sending } from '../src/server/sending.js';
import { BotBrain } from '../src/ai/bot.js';

const PER_SIDE = 30;
const SEED = 4;
const WARM = 40; // s run before measuring
const MEASURE = 30; // s measured
const TICK = 1 / 60;
const counts = process.argv
  .slice(2)
  .map(Number)
  .filter((n) => n > 0);

for (const players of counts.length ? counts : [10, 30]) await measure(players);

async function measure(players) {
  const g = await makeBattle({ perSide: PER_SIDE, seed: SEED, vehicles: true, difficulty: 'easy' });
  const events = watchEvents(g);
  // The players, half on each side, each then run by a bot's brain.
  const pcs = [];
  for (let i = 0; i < players; i++) {
    const team = i % 2 ? DEF : ATT;
    const pc = addPlayer(g, { name: `Player ${i}`, faction: team === ATT ? 'US' : 'GE', team, cls: 'infantry' });
    pcs.push(pc);
  }
  for (const pc of pcs) {
    const s = pc.soldier;
    g.remotePlayers = g.remotePlayers.filter((x) => x !== pc);
    s.remote = false;
    s.brain = new BotBrain(g, s);
  }
  const viewers = pcs.map((pc) => pc.soldier);

  // The three ways, each with what it remembers of what each player was sent.
  const ways = {
    before: { sent: new Map(), bytes: 0, deflated: 0, ms: 0 },
    changed: { sending: new Sending(g, { sendAll: true }), sent: new Map(), memory: viewers.map(() => ({ rows: null })), bytes: 0, deflated: 0, ms: 0 },
    known: { sending: new Sending(g), sent: new Map(), memory: viewers.map(() => ({ rows: null })), bytes: 0, deflated: 0, ms: 0 },
  };
  const count = (w, text) => {
    w.bytes += text.length;
    w.deflated += zlib.deflateRawSync(text).length;
  };

  const doing = { bytes: 0, deflated: 0 };
  let tick = 0;
  let stepMs = 0;
  let measuring = false;
  let raysAtStart = 0;
  const total = (WARM + MEASURE) * 60;
  for (let n = 0; n < total; n++) {
    if (n === WARM * 60) {
      measuring = true;
      raysAtStart = ways.known.sending.rays;
      for (const k of Object.keys(ways)) Object.assign(ways[k], { bytes: 0, deflated: 0, ms: 0 });
      stepMs = 0;
    }
    tick++;
    let t = performance.now();
    g.update(TICK);
    stepMs += performance.now() - t;
    // Only what he could know about: the lines of sight, each step.
    t = performance.now();
    ways.known.sending.step(viewers);
    ways.known.ms += performance.now() - t;
    if (tick % 2) continue;
    const ev = events.take();
    const full = (tick / 2) % 60 === 0 || n === 1;

    // Before: one snapshot, every soldier, the same text for everyone but the input number.
    t = performance.now();
    const snap = snapshot(g, tick, { events: ev, sent: ways.before.sent, full });
    const texts = viewers.map((s, i) => {
      snap.a = i;
      return JSON.stringify(snap);
    });
    ways.before.ms += performance.now() - t;
    if (measuring) for (const x of texts) count(ways.before, x);

    // Only those who changed, then only those he could know about too.
    // (Each takes note of the men hit since its last: net/doing.js.)
    const hits = g.soldiers.map((x) => x.struck);
    for (const k of ['changed', 'known']) {
      const w = ways[k];
      g.soldiers.forEach((x, i) => (x.struck = hits[i]));
      t = performance.now();
      w.sending.begin(tick, { events: ev, sent: w.sent, full });
      const out = viewers.map((s, i) => w.sending.textFor(w.memory[i], s, i));
      w.ms += performance.now() - t;
      if (measuring) for (const x of out) count(w, x);
      // (Of it, what others do with their hands: net/doing.js. Deflated: with and without it.)
      if (measuring && k === 'known')
        for (const x of out) {
          const part = /,"d":\[.*?\](?=,"v")/.exec(x)?.[0];
          if (!part) continue;
          doing.bytes += part.length;
          for (const [, kind] of part.matchAll(/\[\d+,(9|10),\d+\]/g)) doing[kind] = (doing[kind] || 0) + 1;
          doing.deflated += zlib.deflateRawSync(x).length - zlib.deflateRawSync(x.replace(part, '')).length;
        }
    }
  }

  const steps = MEASURE * 60;
  const each = (w) => [(w.bytes / players / MEASURE / 1024).toFixed(1), (w.deflated / players / MEASURE / 1024).toFixed(1)];
  console.log(`\n${PER_SIDE} a side with vehicles, ${players} players, ${MEASURE} s measured after ${WARM} s:`);
  console.log('  sent to each player, KB a second (text / deflated):');
  console.log(`    before:                           ${each(ways.before).join(' / ')}`);
  console.log(`    only who changed (part B):        ${each(ways.changed).join(' / ')}`);
  console.log(`    and only whom he knows (part C):  ${each(ways.known).join(' / ')}`);
  console.log(`      of it what others do with their hands, bytes a second: ${(doing.bytes / players / MEASURE).toFixed(1)} / ${(doing.deflated / players / MEASURE).toFixed(1)} (men seen hit ${((doing[9] || 0) / players / MEASURE).toFixed(2)} a second, used up ${((doing[10] || 0) / players / MEASURE).toFixed(2)})`);
  const base = stepMs / steps;
  console.log('  a step, thousandths of a second (the battle itself, then with the sending):');
  console.log(`    the battle alone:  ${base.toFixed(2)}`);
  console.log(`    before:            ${(base + ways.before.ms / steps).toFixed(2)}`);
  console.log(`    part B:            ${(base + ways.changed.ms / steps).toFixed(2)}`);
  console.log(`    part C:            ${(base + ways.known.ms / steps).toFixed(2)}  (of it the lines of sight and sending: ${(ways.known.ms / steps).toFixed(2)})`);
  console.log(`  rays a second: ${Math.round((ways.known.sending.rays - raysAtStart) / MEASURE)}`);
}
