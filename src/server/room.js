// One battle on the game server, with the players in it: the battle runs 60
// steps a second in real time, each player's inputs are used on the next step,
// and every player gets a snapshot 30 times a second (net/protocol.js). Bots
// fill the sides. A player who leaves is taken over by a bot. With nobody left
// for a minute (or the battle over), the room closes and stops using the
// processor, so the server can go to sleep (Railway's Serverless setting).
// Each player's rewards are worked out here, once: when the battle is decided,
// or when he leaves before (game/rewards.js); onReward keeps them.
//
//   const room = new BattleRoom({ perSide, attackers, defenders, send, sendAll })
//     (sendAll: every soldier sent to every player, as before server/sending.js chose; SEND_ALL=1)
//   await room.ready
//   room.join(client, { userId, name, faction, cls, loadout, soldierId, tank, badges, upgrades })   -> soldier id or throws
//     (badges and upgrades: what he wears and has fitted, checked again here: gear.js)
//   room.input(client, message); room.leaving(client); room.leave(client)
//   room.gone(client)       // his connection closed: held for him if he didn't mean to go
//   room.holding(userId) -> held soldier's id or null; room.heldSoldier(userId) -> his roster's id for it
//   room.rejoin(client, userId) -> soldier id or null; room.isOver: decided
//   room.release(userId)    // a held place given up at once (a bot takes over)
//   room.onClose = () => ...
//   room.onOver = (team) => ...   // decided: the winning side (ATT or DEF)
//   (war: { number, id, point } for a battle of the shared war, told to each player)
//   room.onReward = ({ client, userId, name, soldierId, reward }) => ...   (reward null: nothing earned)
//   room.onMinute = ({ perSide, players, step, worstStep, worstLag, lost }) => ...   // how it kept up (ms), each minute anyone plays
//   await room.finish()   // the server is stopping: everyone's rewards kept, then closed
//
// client: any object; send(client, text) sends it a message.
import { makeBattle, addPlayer, running, ATT, DEF } from './battle.js';
import { Recorder, TICK, CHECK_EVERY } from './record.js';
import { roster, scores, watchEvents, pickupList, armsOf, spotList, spotHint, PROTOCOL_VERSION } from '../net/protocol.js';
import { SharedLists } from '../net/shared.js';
import { Sending } from './sending.js';
import { cleanBadges, cleanUpgrades } from './gear.js';
import { BotBrain } from '../ai/bot.js';
import { useStream } from '../core/math.js';
import { battleReward } from '../game/rewards.js';
import { cleanChat, chatAllowed } from './social.js';
import { WEAPONS, DEFAULT_LOADOUT, LOADOUT_SLOTS, CLASS_POINTS, loadoutPoints } from '../weapons/defs.js';
import { TANK_IDS } from '../game/ribbons.js';

const SNAP_EVERY = 2; // 60 steps a second / 2 = 30 snapshots a second
const FULL_EVERY = 60; // every 60th snapshot (two seconds) has every vehicle, moved or not
const EMPTY_CLOSE = 60; // seconds with nobody in it
const OVER_CLOSE = 15; // seconds after the battle is decided
const INPUTS_PER_SECOND = 90; // more than this from one player, kept up, and the rest are dropped
const INPUTS_BURST = 180; // (the two seconds' worth a stalled connection can deliver at once)
const STEPS_AT_ONCE = 4; // steps run in one go before the server answers anything else
const CATCH_UP = 60; // steps behind (a second) that are still run, not dropped
const QUEUE_SLACK = 2; // inputs that may wait a step or two before the oldest are run together
const QUEUE_MOST = 15; // steps an input may wait while the battle catches up (a quarter second)
const SLOW_WARN = 10; // seconds between notes in the log that a battle can't keep up
export const HOLD = 60; // seconds a dropped player's soldier waits for him to come back

export class BattleRoom {
  constructor({ perSide = 12, minutes = 30, attackers = 'US', defenders = 'GE', seed = (Math.random() * 2 ** 31) | 0, send, record = false, vehicles = true, difficulty = 'easy', war = null, sendAll = false, clock = null } = {}) {
    this.opts = { perSide, minutes, attackers, defenders, seed, vehicles, difficulty, war, sendAll };
    this.send = send;
    this.clock = clock;
    this.players = new Map(); // client -> { pc, userId, name, queue, budget }
    this.held = new Map(); // user id -> { client, p, since } (connection dropped; waiting for him)
    this.tick = 0;
    this.closed = false;
    this.onClose = null;
    this.onReward = null;
    this.onOver = null; // (winning side) when the battle is decided
    this.saving = []; // rewards on their way to the database
    this.rec = record ? new Recorder(this.opts) : null;
    // The lists every player's browser keeps as the server has them (net/shared.js):
    // who is in the battle, the scoreboard, the weapons on the ground, and the
    // enemies his side has marked through binoculars. A new one is one more add
    // in battleLists below (and one lists.on in net/online.js).
    this.lists = battleLists(new SharedLists({ send: (client, text) => this.send(client, text), game: () => this.g, audience: () => this._audience() }));
    this.ready = makeBattle(this.opts).then((g) => {
      this.g = g;
      this.events = watchEvents(g);
      // (sendAll: every soldier to everyone, the keeper's emergency switch SEND_ALL=1: server/main.mjs.)
      this.sending = new Sending(g, { sendAll });
      // Weapons on the ground: a player who picks one up is told what he
      // carries now, and one Scavenger took rounds for is told how many (each
      // after the step: _step).
      this.took = [];
      g.pickups.onTake = (s, d, slot) => this.took.push({ s, d, slot });
      g.pickups.onScavenge = (s, n) => this.took.push({ s, n });
      this.emptyFor = 0;
      this.overFor = 0;
      this._start();
      return this;
    });
  }

  // How many players fight on this side.
  playersOn(team) {
    let n = 0;
    for (const [, p] of this.players) if (p.pc.soldier.team === team) n++;
    for (const [, h] of this.held) if (h.p.pc.soldier.team === team) n++;
    return n;
  }

  // Which side a player of this army fights on, or null if his army isn't in this battle.
  sideOf(faction) {
    return faction === this.opts.attackers ? ATT : faction === this.opts.defenders ? DEF : null;
  }

  join(client, { userId, name, faction, cls = 'infantry', loadout = null, soldierId = null, tank = null, badges = null, upgrades = null }) {
    const g = this.g;
    const team = this.sideOf(faction);
    if (team === null) throw new Error(`This battle is ${this.opts.attackers} against ${this.opts.defenders}`);
    if (typeof cls !== 'string' || !Object.hasOwn(DEFAULT_LOADOUT, faction) || !Object.hasOwn(DEFAULT_LOADOUT[faction], cls)) throw new Error('Unknown class');
    for (const [, p] of this.players) if (p.userId === userId) throw new Error('You are already in this battle');
    if (this.held.has(userId)) this.release(userId);
    const kit = checkLoadout(faction, cls, loadout);
    // (Only real badges at real values, and real upgrades of the guns he carries: gear.js.)
    const who = { faction, cls, team, name, loadout: kit, tank: cls === 'tanker' ? (TANK_IDS[faction].includes(tank) ? tank : TANK_IDS[faction][0]) : null, badges: cleanBadges(badges), upgrades: cleanUpgrades(upgrades, kit) };
    const pc = addPlayer(g, who);
    this.rec?.join(this.tick, who, pc.soldier.id);
    this.players.set(client, { pc, userId, name, soldierId, queue: [], budget: INPUTS_PER_SECOND });
    this._welcome(client, pc, false);
    // (Everyone else sees him in the roster at once.)
    this.lists.check(this.tick, true);
    return pc.soldier.id;
  }

  // The players' soldiers (not those held for a dropped connection: they are sent nothing).
  _viewers() {
    const out = (this._viewList ??= []);
    out.length = 0;
    for (const [, p] of this.players) out.push(p.pc.soldier);
    return out;
  }

  // The players, and their sides, for the shared lists.
  *_audience() {
    for (const [client, p] of this.players) yield [client, p.pc.soldier.team];
  }

  _welcome(client, pc, back) {
    const g = this.g;
    this.fullNext = true; // (he sees every vehicle at once)
    this.players.get(client).seen = { rows: null }; // (and every soldier: server/sending.js)
    this.send(client, JSON.stringify({ k: 'w', v: PROTOCOL_VERSION, you: pc.soldier.id, map: g.mapDef.id ?? 'town', seed: this.opts.seed, side: pc.soldier.team, attackers: this.opts.attackers, defenders: this.opts.defenders, war: this.opts.war, back, tick: this.tick, rate: 1 / TICK }));
    // Every shared list (the roster first: his browser waits for it); and back
    // after a dropped connection, what he carries as the server has it (a
    // pick-up may have been lost on the way).
    this.lists.welcome(client, pc.soldier.team);
    if (back) this.send(client, JSON.stringify(armsOf(pc.soldier, { seq: pc.input.seq, all: true })));
  }

  // --- A dropped connection ---

  // His connection closed. If he chose to leave (or the battle is decided)
  // he is gone; else his soldier waits for him, standing where he was, for
  // HOLD seconds (his rewards wait too).
  gone(client) {
    const p = this.players.get(client);
    if (!p) return;
    if (p.rewarded || this.g.mode?.over || this.closed) return this.leave(client);
    this.players.delete(client);
    this.lists.forget(client);
    p.pc.input.drop();
    p.queue.length = 0;
    this.held.set(p.userId, { client, p, since: this.g.time });
  }

  // The soldier held for this player (his id), or null.
  holding(userId) {
    return this.held.get(userId)?.p.pc.soldier.id ?? null;
  }

  // Which of his kept soldiers is held (the id in his roster), or null.
  heldSoldier(userId) {
    return this.held.get(userId)?.p.soldierId ?? null;
  }

  // Decided (won or lost)?
  get isOver() {
    return !!this.g?.mode?.over;
  }

  // Back in: the same soldier, wherever he is now. Null if nothing was held.
  rejoin(client, userId) {
    const h = this.held.get(userId);
    if (!h) return null;
    this.held.delete(userId);
    h.p.queue = [];
    h.p.budget = INPUTS_PER_SECOND;
    this.players.set(client, h.p);
    this._welcome(client, h.p.pc, true);
    // (Decided while he was away: he is told, so his battle ends too.)
    const over = this.g.mode?.over;
    if (over) this.send(client, JSON.stringify({ k: 'o', team: over.team, why: over.why ?? '' }));
    return h.p.pc.soldier.id;
  }

  // Not coming back (or gone too long): as if he had left.
  release(userId) {
    const h = this.held.get(userId);
    if (!h) return;
    this.held.delete(userId);
    this.players.set(h.client, h.p);
    this.leave(h.client);
  }

  // An input message: kept for the next step (up to a budget a second, so
  // nobody can flood the server).
  input(client, message) {
    const p = this.players.get(client);
    if (!p) return;
    const now = this.clock ? this.clock.now() : performance.now();
    p.budget = Math.min(INPUTS_BURST, p.budget + ((now - (p.budgetAt ?? now)) / 1000) * INPUTS_PER_SECOND);
    p.budgetAt = now;
    if (p.budget < 1) return;
    p.budget--;
    p.queue.push(message);
  }

  // A line of chat: to his side, or to everyone (all).
  chat(client, text, all = false) {
    const p = this.players.get(client);
    const t = cleanChat(text);
    if (!p || !t || !chatAllowed((p.chat ??= []))) return;
    const team = p.pc.soldier.team;
    const msg = JSON.stringify({ k: 't', from: p.pc.soldier.id, name: p.name, team, all: !!all, text: t });
    for (const [c, q] of this.players) if (all || q.pc.soldier.team === team) this.send(c, msg);
  }

  // He is leaving (the pause menu): his rewards now, so he can see them.
  leaving(client) {
    const p = this.players.get(client);
    if (p) this._reward(client, p, false);
  }

  // A player gone: a bot takes his soldier over where he stands. (Gone before
  // the battle is decided: a defeat for him.)
  leave(client) {
    const p = this.players.get(client);
    if (!p) return;
    // (This battle's own dice: another battle here may have stepped last, core/math.js.)
    useStream(this.g.rng);
    this._reward(client, p, false);
    this.players.delete(client);
    this.lists.forget(client);
    const g = this.g;
    const s = p.pc.soldier;
    // (Aim that kept turning faster than a person can: in the log, to look into.)
    if (p.pc.snaps > 30) console.warn(`${p.name}: aim turned faster than a person can ${p.pc.snaps} times this battle`);
    s.tally = null;
    g.remotePlayers = g.remotePlayers.filter((x) => x !== p.pc);
    s.remote = false;
    s.retire = false;
    s.name = `${s.name} (bot)`;
    s.brain = new BotBrain(g, s);
    this.lists.check(this.tick, true);
  }

  // A few steps at a time, then the server answers everything else waiting
  // (sign-in, saves, the other battles): a battle that can't keep up on a slow
  // machine runs a little slow rather than leaving the server deaf.
  _start() {
    // (The time it goes by: the computer's, or a clock handed in, { now() } in
    // thousandths of a second. With one handed in the room does not run by
    // itself: each call of turn() does what one firing of its timer does, so a
    // test can say what time it is and see exactly what the room makes of it.)
    const now = this.clock ? () => this.clock.now() : () => performance.now();
    let start = now();
    let warned = 0;
    // (How many steps behind the clock: a battle being built waits for it, battle.js breather.)
    this.lag = () => Math.floor((now() - start) / 1000 / TICK) - this.tick;
    this.health = { steps: 0, stepMs: 0, worstStep: 0, worstLag: 0, lost: 0 };
    running.add(this);
    this.turn = () => {
      if (this.closed) return;
      let due = Math.floor((now() - start) / 1000 / TICK);
      // (A hiccup, a new battle being built: the steps missed are run now, so
      // the players' soldiers go as far as their screens showed them going.
      // More than CATCH_UP behind: the rest of the lost time is dropped.)
      const h = this.health;
      h.worstLag = Math.max(h.worstLag, (due - this.tick) * TICK * 1000);
      if (due - this.tick > CATCH_UP) {
        h.lost += (due - this.tick - 1) * TICK * 1000;
        start += (due - this.tick - 1) * TICK * 1000;
        due = this.tick + 1;
        if (now() - warned > SLOW_WARN * 1000) {
          warned = now();
          console.warn(`battle ${this.opts.attackers} against ${this.opts.defenders}: the server can't keep up (${this.opts.perSide} a side)`);
        }
      }
      try {
        for (let n = 0; n < STEPS_AT_ONCE && this.tick < due && !this.closed; n++) {
          this.behind = due - this.tick - 1;
          const t = performance.now();
          this._step();
          const ms = performance.now() - t;
          h.steps++;
          h.stepMs += ms;
          h.worstStep = Math.max(h.worstStep, ms);
        }
      } catch (e) {
        // One bad step mustn't stop the server: noted (once a second at most), and on.
        if (!(this._lastError > performance.now() - 1000)) {
          console.error('battle step failed', e);
          this.onError?.(e);
        }
        this._lastError = performance.now();
      }
      if (!this.clock) this._timer = setTimeout(() => this.turn(), this.tick < due ? 0 : 4);
    };
    if (!this.clock) this.turn();
  }

  _step() {
    const g = this.g;
    this.tick++;
    for (const [, p] of this.players) {
      // His inputs one a step, in order, as his screen played them (two that
      // came in together are not run as one step, which put him behind
      // where his screen had him). If they pile up beyond the steps still to
      // run (or than a quarter second's worth), the oldest go together, so
      // they never wait long.
      const n = Math.min(p.queue.length, 1 + Math.max(0, p.queue.length - Math.min(this.behind || 0, QUEUE_MOST) - QUEUE_SLACK));
      for (const m of p.queue.splice(0, n)) {
        this.rec?.input(this.tick, p.pc.soldier.id, m);
        g.applyInput(p.pc.soldier.id, m);
      }
    }
    g.update(TICK);
    // Who each player could know about: a few lines of sight a step (server/sending.js).
    this.sending.step(this._viewers());
    // A weapon picked up (or ammunition scavenged): he is told what he carries
    // now, then everyone what lies on the ground (and the roster below, what
    // he is seen carrying).
    for (const x of this.took.splice(0)) {
      for (const [client, p] of this.players) {
        if (p.pc.soldier !== x.s) continue;
        if (x.d) this.send(client, JSON.stringify(armsOf(x.s, { seq: p.pc.input.seq, taken: x.d, slot: x.slot })));
        else this.send(client, JSON.stringify({ k: 'n', g: x.s.weapons[0]?.def.id ?? '', n: x.n }));
      }
    }
    // The shared lists that changed (net/shared.js): the roster, the
    // scoreboard, the weapons on the ground, each side's marks.
    this.lists.check(this.tick);
    if (this.rec && this.tick % CHECK_EVERY === 0) this.rec.check(this.tick, g);
    if (this.tick % SNAP_EVERY === 0) {
      const n = this.tick / SNAP_EVERY;
      const full = this.fullNext || n % FULL_EVERY === 0;
      this.fullNext = false;
      // Each player his own: only the soldiers that changed since his last (server/sending.js).
      this.sending.begin(this.tick, { events: this.events.take(), sent: (this.sentVehicles ??= new Map()), full });
      for (const [client, p] of this.players) this.send(client, this.sending.textFor((p.seen ??= { rows: null }), p.pc.soldier, p.pc.input.seq));
    }
    // How the server kept up this minute (the admin page's stats), while anyone plays.
    if (this.tick % 3600 === 0) {
      const h = this.health;
      if (this.players.size && h.steps) this.onMinute?.({ perSide: this.opts.perSide, players: this.players.size, step: +(h.stepMs / h.steps).toFixed(2), worstStep: Math.round(h.worstStep), worstLag: Math.round(h.worstLag), lost: Math.round(h.lost) });
      this.health = { steps: 0, stepMs: 0, worstStep: 0, worstLag: 0, lost: 0 };
    }
    // Closing: empty for a minute, or a while after the battle is decided.
    if (this.tick % 60 === 0) {
      this.emptyFor = this.players.size || this.held.size ? 0 : this.emptyFor + 1;
      for (const [id, h] of this.held) if (g.time - h.since >= HOLD) this.release(id);
      if (g.mode.over) {
        if (this.overFor === 0) {
          this._broadcast(JSON.stringify({ k: 'o', team: g.mode.over.team, why: g.mode.over.why ?? '' }));
          for (const [client, p] of this.players) this._reward(client, p, p.pc.soldier.team === g.mode.over.team);
          for (const [, h] of this.held) this._reward(h.client, h.p, h.p.pc.soldier.team === g.mode.over.team);
          this.onOver?.(g.mode.over.team);
        }
        this.overFor++;
      }
      if (this.emptyFor >= EMPTY_CLOSE || this.overFor >= OVER_CLOSE) this.close();
    }
  }

  // What his battle earned him, once (game/rewards.js).
  _reward(client, p, won) {
    if (p.rewarded) return;
    p.rewarded = true;
    const s = p.pc.soldier;
    const reward = battleReward(s, { won, defending: s.team === DEF, seconds: this.g.time - (s.joinedAt ?? 0) });
    // (info: for the stats, telemetry.js.)
    const info = { army: s.faction, cls: s.cls, gun: s.weapons?.[0]?.def?.id || '', seconds: Math.round(this.g.time - (s.joinedAt ?? 0)), kills: s.kills || 0, deaths: s.deaths || 0, captures: s.captures || 0, won, early: !this.g.mode?.over };
    const saving = this.onReward?.({ client, userId: p.userId, name: p.name, soldierId: p.soldierId, reward, info });
    if (saving?.then) this.saving.push(saving.catch(() => {}));
  }

  // The server is stopping (a new version going up): each player's battle so
  // far is kept, as if he had left, and the room closes.
  async finish() {
    if (this.g) for (const [client, p] of this.players) this._reward(client, p, false);
    if (this.g) for (const [, h] of this.held) this._reward(h.client, h.p, false);
    await Promise.all(this.saving);
    this.close();
  }

  _broadcast(text) {
    for (const [client] of this.players) this.send(client, text);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    running.delete(this);
    clearTimeout(this._timer);
    this.onClose?.(this);
  }
}

// The lists a battle shares with every player's browser (net/shared.js), as
// the rooms declare them (and the tests that stand in for a room).
export function battleLists(lists) {
  return lists
    .add('r', { make: roster, every: 6 }) // who is in the battle, and what each carries
    .add('c', { make: scores, every: 60 }) // the scoreboard
    .add('p', { make: pickupList, every: 2 }) // the weapons lying on the ground
    .add('m', { make: spotList, per: 'team', every: 2, hint: spotHint }); // the enemies each side has marked
}

// A loadout the player's browser asked for, if it is one his army and class may
// carry within his equipment points; else his class's starting kit. (Which
// guns he has opened and bought is checked on the server once soldiers are
// kept there, in Phase 2.)
export function checkLoadout(faction, cls, ids) {
  const dflt = DEFAULT_LOADOUT[faction][cls];
  if (!Array.isArray(ids) || ids.length !== LOADOUT_SLOTS.length) return dflt;
  const ok = ids.every((id, i) => {
    if (id == null) return i > 0;
    const w = WEAPONS[id];
    return w && (w.faction === faction || w.anyArmy) && w.classes.includes(cls) && w.slot === LOADOUT_SLOTS[i];
  });
  return ok && loadoutPoints(ids) <= CLASS_POINTS[cls] ? ids.map((x) => x ?? null) : dflt;
}
