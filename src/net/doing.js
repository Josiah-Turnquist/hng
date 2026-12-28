// What a soldier is doing with his hands: reloading, working the bolt,
// throwing, striking, bandaging, using a kit, repairing. Where he stands and
// what he holds are in his row of the snapshot (net/protocol.js); this is the
// rest, so that others in an online battle are seen doing it.
//
// The server reads it off its own battle (doingOf), never from what a browser
// says, and tells each player when a man near enough to be seen starts
// something, or stops before it is done (Doings). One message covers the whole
// action, as every one runs at an even pace: which it is, how far into it he
// was, and how long it takes. The browser plays it from the moment it began
// (Seen), so one first seen halfway is drawn from halfway. The model is posed
// from the same record in both kinds of battle (poseOf: game/soldierView.js).
//
//   doingOf(soldier, out)      // { kind, t, dur } (s into it, s it takes), or null
//   poseOf(doing, st)          // sets st.action and st.actionT for the model
//
//   in the snapshot  d: [[id, kind, hundredths into it, hundredths it takes]]   he starts (or is first seen at it)
//                       [id]                                                     he stopped early
//                       (no fourth number: a throw or a repair, which need none)
//                       [id, HIT, how]        he was hit (struck: where on him, and the way the shot went)
//                       [id, SPENT, what]     what he has used up: 1 the launcher in his hands is empty,
//                                             2 no grenades left (0: neither, again)
//
//   const doings = new Doings()                 // the server's (server/sending.js)
//   doings.look(soldiers, time)                 // once a snapshot
//   doings.textFor(memory, me, sent) -> text    // the rows for one player; memory: a Map of his, sent: the
//                                               // soldiers he is sent (anything with has(id))
//   doings.hitsFor(me, sent, sees) -> text      // the men hit since the last one; sees(me, x): he has x in sight
//   doings.spentFor(told, me, sent) -> text     // told: another Map of his
//   const seen = new Seen()                     // the browser's (net/online.js)
//   seen.arrived(snapshot)                      // as each comes
//   seen.at(id, clock, now, out) -> doing or null
//   seen.struck(id) -> how he was hit, once, or null
//   setSpent(soldier, seen.spent.get(id))       // his weapons here as empty as his own
//
//   watchHits(game)     // from now on a man hit has it noted on him: s.struck, a number
//   struck(how)         // -> { zone, side, x, z } for his flinch (actors/soldierFlinch.js)
import { badgeValue } from '../game/badges.js';
import { throwActionT, hasGrenade, WINDUP, SWING, FOLLOW } from '../game/throwing.js';
import { meleeActionT } from '../game/melee.js';

// The kinds, by the number they travel as: new ones go at the end.
export const BANDAGE = 1, // on himself: a bandage, first aid, a kit
  TREAT = 2, // a kit on another man
  REPAIR = 3, // the wrench, until he stops
  DRAW_BACK = 4, // a grenade: the pin out, the arm drawn back and held there
  THROW = 5, // and thrown
  STRIKE = 6, // a blow with a knife, bayonet, spade or bat
  RELOAD = 7,
  BOLT = 8;
const LAST = BOLT;
// (And two that are no doing of his, which leave what he is at as it is.)
export const HIT = 9,
  SPENT = 10;

export const SEEN_WITHIN = 120; // m: what a man's hands do is told this far off, for the naked eye
const KEEP = 1.15; // and this much further once told, so it isn't told over and over at the edge
// A sight of one power looks this much nearer than the naked eye's wide view
// (player.js NATURAL_FOV, vehicleControl.js, at the usual field of view).
const SIGHT = 2.5;
const SLACK = 0.05; // s: an action this far off what was told is told again
const REPAIR_STROKE = 2.5; // s: the wrench there and back

export const isThrow = (kind) => kind === DRAW_BACK || kind === THROW;

// The seconds a kind goes on for (Infinity: until he stops).
const lasts = (kind, dur) => (kind === THROW ? SWING + FOLLOW : kind === REPAIR || kind === DRAW_BACK ? Infinity : dur);

export function doingOf(s, out = {}) {
  out.dur = 0;
  if (s.action === 'bandage' || s.action === 'firstaid') {
    out.kind = BANDAGE;
    out.t = s.actionT;
    out.dur = (s.action === 'bandage' ? 3.2 : 4.5) * badgeValue(s, 'firstAid', 1);
    return out;
  }
  if (s.action === 'kit' && s.kitUse) {
    // A kit: on himself as a bandage, on another man both hands out in front.
    out.kind = s.kitUse.target === s ? BANDAGE : TREAT;
    out.t = s.actionT;
    out.dur = s.kitUse.dur;
    return out;
  }
  if (s.action === 'repair') {
    out.kind = REPAIR;
    out.t = s.actionT;
    return out;
  }
  const th = s.throwing;
  if (th) {
    out.kind = th.phase === 'windup' ? DRAW_BACK : THROW;
    out.t = th.phase === 'follow' ? SWING + th.t : th.t;
    return out;
  }
  if (s.melee) {
    out.kind = STRIKE;
    out.t = s.melee.t;
    out.dur = s.melee.def.attack.period;
    return out;
  }
  // (Getting into a vehicle stops a reload, as putting the gun away does:
  // game/player.js. What can't be stopped halfway, a round being pushed in or the
  // bolt, waits until he is out again, and his hands are not at it meanwhile.)
  const w = s.weapon;
  if (!w?.sequence || s.vehicle) return null;
  out.kind = w.sequence.kind === 'cycle' ? BOLT : RELOAD;
  out.t = w.stepT;
  const steps = w.sequence.steps;
  for (let i = 0; i < steps.length; i++) {
    out.dur += steps[i].t;
    if (i < w.stepIndex) out.t += steps[i].t;
  }
  return out;
}

const _throw = { phase: '', t: 0 };
const _blow = { t: 0, def: { attack: { period: 1 } } };

export function poseOf(d, st) {
  const k = d.kind;
  if (k === REPAIR) {
    // Working the wrench: the hands go back and forth in front of him.
    const u = (d.t / REPAIR_STROKE) % 1;
    st.action = 'use';
    st.actionT = 0.3 + 0.4 * (u < 0.5 ? u * 2 : 2 - u * 2);
  } else if (isThrow(k)) {
    const swung = k === THROW && d.t >= SWING;
    _throw.phase = k === DRAW_BACK ? 'windup' : swung ? 'follow' : 'swing';
    _throw.t = swung ? d.t - SWING : d.t;
    st.action = 'throw';
    st.actionT = throwActionT(_throw);
  } else if (k === STRIKE) {
    _blow.t = d.t;
    _blow.def.attack.period = d.dur;
    st.action = 'melee';
    st.actionT = meleeActionT(_blow);
  } else {
    st.action = k === BANDAGE ? 'bandage' : k === TREAT ? 'use' : k === BOLT ? 'bolt' : 'reload';
    st.actionT = d.dur > 0 ? Math.min(1, d.t / d.dur) : 0;
  }
}

// --- Hit ---------------------------------------------------------------------------

// Where on him, by number, and the side of it: the chest, an arm, a leg, the head.
const ZONES = [['chest', -1], ['chest', 1], ['arm', -1], ['arm', 1], ['leg', -1], ['leg', 1], ['head', 1]];
const WAYS = 16; // the way the shot went, of so many round him
export const GRAZE = 2; // less harm than this (health) and he does not feel it

// The way it went (world, any length) and the part of him it struck, as one number.
export function hitCode(x, z, part = '', odd = false) {
  const right = /R$/.test(part) || (!/L$/.test(part) && odd);
  const zone = part === 'head' || part === 'neck' ? 6 : (/arm|hand/i.test(part) ? 2 : /thigh|shin|foot|legs/.test(part) ? 4 : 0) + (right ? 1 : 0);
  return zone * WAYS + ((Math.round((Math.atan2(x, z) / (2 * Math.PI)) * WAYS) + WAYS) % WAYS);
}

export function struck(how) {
  const [zone, side] = ZONES[Math.floor(how / WAYS)] ?? ZONES[0];
  const a = ((how % WAYS) / WAYS) * 2 * Math.PI;
  return { zone, side, x: Math.sin(a), z: Math.cos(a) };
}

// Every blow that harms a man goes by game.onDamage: from now on each one that
// a living man feels is noted on him (the last, if several come at once). Who
// takes it from there: the server (Doings.look), or his model (game/soldierView.js).
// Falls, crashes and fire push him no way in particular, and are left out.
const watched = new WeakSet();
export function watchHits(game) {
  if (watched.has(game)) return;
  watched.add(game);
  const hurt = game.onDamage?.bind(game);
  game.onDamage = (s, amount, cause) => {
    const kind = cause?.kind;
    if (s.health > 0 && amount >= GRAZE && kind !== 'fall' && kind !== 'crash' && kind !== 'fire') {
      const from = cause?.attacker?.body;
      let x = null,
        z;
      if (!cause?.vehicle && (kind === 'bullet' || kind === 'melee') && s.lastHitDir) (x = -s.lastHitDir.x), (z = -s.lastHitDir.z);
      else if (cause?.ox != null) (x = s.body.x - cause.ox), (z = s.body.z - cause.oz);
      else if (from) (x = s.body.x - from.x), (z = s.body.z - from.z);
      // (Which shoulder a hit in the middle of the chest turns: now one, now the other.)
      if (x != null) s.struck = hitCode(x, z, cause.part, Math.floor(game.time * 10) % 2 === 1);
    }
    return hurt?.(s, amount, cause);
  };
}

// --- Used up ------------------------------------------------------------------------

const EMPTY = 1, // the launcher in his hands
  BARE = 2; // no grenades left

// was: what was last known of him (a launcher put away is not looked at).
function spentOf(s, was) {
  let left = was & EMPTY,
    bare = 0;
  if (s.weapon?.def.type === 'launcher') left = s.weapon.loaded === 0 ? EMPTY : 0;
  for (const w of s.weapons || NONE) if (w?.def.type === 'grenade') bare = hasGrenade(w) ? 0 : BARE;
  return left | bare;
}
const NONE = [];

// In the browser: another man's weapons, full as they are made, to match.
export function setSpent(s, what = 0) {
  if (!what && !s._spent) return;
  s._spent = what;
  for (const w of s.weapons) {
    const bit = w?.def.type === 'launcher' ? EMPTY : w?.def.type === 'grenade' ? BARE : 0;
    if (!bit) continue;
    const empty = !!(what & bit);
    if (empty === (w.loaded === 0)) continue;
    w.fill();
    if (!empty) continue;
    w.mag = 0;
    w.chambered = false;
    w.spareMags = [];
  }
}

// --- On the server -----------------------------------------------------------------

// How much nearer things look to a player than to the naked eye: through a
// scope or binoculars at his eyes, or the sight of the tank's gun he mans.
export function magnification(s) {
  const v = s.vehicle;
  const role = v?.seats?.[s.seat]?.role;
  const mag = v ? (role === 'gunner' ? v.def.gun?.sight?.mag : role === 'bowMg' ? v.def.bowMg?.sight?.mag : 0) : s.aiming ? s.weapon?.scope?.mag : 0;
  return Math.max(1, SIGHT * (mag || 0));
}

const near = (a, b, d) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2 <= d * d;
const _d = {};

export class Doings {
  constructor() {
    this.of = new WeakMap(); // soldier -> what he does now, as first told
    this.busy = []; // those doing something, this snapshot
    this.hits = []; // those hit since the last one
    this.empty = new Map(); // soldier id -> { x, what }: those with something used up
    this.time = -1;
  }

  // Each action has one record for as long as it runs evenly from its start.
  // Another one, or the same one jumping ahead (a reload cut short, closing the
  // bolt), gets a new record, and that is what a player is told.
  look(soldiers, time) {
    this.busy.length = this.hits.length = 0;
    const moved = time > this.time;
    this.time = time;
    for (const x of soldiers) {
      if (x.struck != null) {
        if (x.alive && x.vehicle?.def.kind !== 'tracked') this.hits.push({ x, how: x.struck });
        x.struck = null;
      }
      const e = this.empty.get(x.id);
      const what = spentOf(x, e ? e.what : 0);
      if (e) e.what = what;
      else if (what) this.empty.set(x.id, { x, what });
      const d = x.alive ? doingOf(x, _d) : null;
      let r = this.of.get(x);
      if (!d) {
        if (r) this.of.delete(x);
        continue;
      }
      const same = r && r.kind === d.kind && Math.abs(r.dur - d.dur) < 0.005;
      // (Standing still in the middle of it: his hands are not at it until it goes on.)
      if (same && moved && d.t === r.t) {
        r.halted = true;
        continue;
      }
      const start = time - d.t;
      if (!same || r.halted || Math.abs(start - r.start) > SLACK) this.of.set(x, (r = { x, id: x.id, kind: d.kind, dur: d.dur, start, t: 0, ends: start + lasts(d.kind, d.dur), halted: false, seenAt: 0 }));
      r.t = d.t;
      r.seenAt = time;
      this.busy.push(r);
    }
  }

  textFor(memory, me, sent) {
    if (!this.busy.length && !memory.size) return '';
    const reach = SEEN_WITHIN * magnification(me);
    let out = '';
    for (const r of this.busy) {
      if (r.x === me || memory.get(r.id) === r || !sent.has(r.id) || !near(r.x.body, me.body, reach)) continue;
      memory.set(r.id, r);
      // (A repair goes round and round: where in the round he is will do.)
      const row = [r.id, r.kind, Math.round((r.kind === REPAIR ? r.t % REPAIR_STROKE : r.t) * 100)];
      if (r.dur) row.push(Math.round(r.dur * 100));
      out += (out ? ',' : '') + JSON.stringify(row);
    }
    for (const [id, r] of memory) {
      const on = r.seenAt === this.time;
      if (on && sent.has(id) && near(r.x.body, me.body, reach * KEEP)) continue;
      memory.delete(id);
      // Stopped early: he is told. Not when it ran its length (his browser
      // knows how long it takes), nor of a man he is no longer sent.
      if (!sent.has(id) || r.ends <= this.time + SLACK || (on && r.ends < Infinity)) continue;
      out += `${out ? ',' : ''}[${id}]`;
    }
    return out;
  }

  // The men hit. That he is hurt is more than an enemy's row says (net/protocol.js
  // soldierRow), so it is told only to one who has him in sight.
  hitsFor(me, sent, sees) {
    let out = '';
    for (const { x, how } of this.hits) if (x !== me && sent.has(x.id) && near(x.body, me.body, SEEN_WITHIN * magnification(me)) && sees(me, x)) out += `${out ? ',' : ''}[${x.id},${HIT},${how}]`;
    return out;
  }

  // What a man has used up: told once, and again when that changes.
  spentFor(told, me, sent) {
    if (!this.empty.size && !told.size) return '';
    let out = '',
      reach = 0;
    for (const [id, { x, what }] of this.empty) {
      if (x === me || (told.get(id) || 0) === what || !sent.has(id) || !near(x.body, me.body, (reach ||= SEEN_WITHIN * magnification(me)))) continue;
      told.set(id, what);
      out += `${out ? ',' : ''}[${id},${SPENT},${what}]`;
    }
    return out;
  }
}

// --- In the browser ----------------------------------------------------------------

const STOP = 0;

export class Seen {
  constructor() {
    this.of = new Map(); // soldier id -> [{ kind, start, dur, at }], oldest first (at: when it takes over)
    this.hits = new Map(); // soldier id -> how he was hit, until he is seen to flinch
    this.spent = new Map(); // soldier id -> what he has used up
  }

  _add(id, e) {
    const list = this.of.get(id);
    if (list) list.push(e);
    else this.of.set(id, [e]);
  }

  // A snapshot as readSnapshot (net/protocol.js) gives it.
  arrived({ time, doing, hidden, whole }) {
    // (Joined or back: the server tells it all afresh.)
    if (whole) for (const m of [this.of, this.hits, this.spent]) m.clear();
    for (const id of hidden) if (this.of.has(id)) this._add(id, { kind: STOP, start: time, dur: 0, at: time });
    for (const r of doing) {
      if (!Array.isArray(r) || !Number.isInteger(r[0])) continue;
      const [id, kind = STOP, into = 0, dur = 0] = r;
      // (Seen as it is told, as the blood of the shot is.)
      if (kind === HIT || kind === SPENT) {
        if (Number.isInteger(into) && into >= 0 && into < (kind === HIT ? ZONES.length * WAYS : 4)) (kind === HIT ? this.hits : this.spent).set(id, into);
        continue;
      }
      if (!Number.isInteger(kind) || kind < STOP || kind > LAST || !Number.isFinite(into) || !Number.isFinite(dur)) continue;
      const start = time - into / 100;
      this._add(id, { kind, start, dur: dur / 100, at: Math.max(start, this.of.get(id)?.at(-1).at ?? -Infinity) });
    }
  }

  forget(id) {
    for (const m of [this.of, this.hits, this.spent]) m.delete(id);
  }

  struck(id) {
    const how = this.hits.get(id);
    if (how == null) return null;
    this.hits.delete(id);
    return how;
  }

  // What he is shown doing. clock: the battle time others are shown at, a
  // moment behind the newest snapshot (net/shown.js); now: the newest. A throw
  // is played at now, as the grenade itself is drawn as soon as it is told of:
  // it leaves his hand, not the air beside him.
  at(id, clock, now, out = {}) {
    const list = this.of.get(id);
    if (!list) return null;
    const when = (e) => (isThrow(e.kind) ? now : clock);
    while (list.length > 1 && list[1].at <= when(list[1])) list.shift();
    const e = list[0];
    const t = when(e) - e.start;
    if (e.at > when(e)) return null;
    if (e.kind === STOP || t >= lasts(e.kind, e.dur)) {
      if (list.length === 1) this.of.delete(id);
      return null;
    }
    out.kind = e.kind;
    out.t = t;
    out.dur = e.dur;
    return out;
  }
}
