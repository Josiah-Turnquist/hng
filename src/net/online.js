// An online battle in the browser (docs/MULTIPLAYER.md, Phase 1): the game
// server runs the battle; this page shows it and sends what the player does.
//
// - Everyone else (players and bots) and every vehicle are puppets: placed
//   where the server's snapshots say, a moment behind (75 to 150 thousandths
//   of a second, as the connection allows), gliding between snapshots rather
//   than jumping, and carried on a moment when one is late (shown.js). What
//   they do with their hands (a reload, a throw, a bandage) is played from the
//   moment the server says it began (doing.js), and one who is hit flinches.
// - The player's own soldier moves at once from his keys, run by the same
//   controls as offline, and is quietly corrected when the server saw him
//   somewhere else (compared at the input the server last used). So does the
//   vehicle he drives: run here as offline while he is at its wheel, and put
//   right the same way (a little at a time, or at once when far off).
// - Shots, deaths and blasts come as events and are drawn: tracers, impacts,
//   the kill feed. Only the server decides hits, health, deaths and points.
// - Weapons on the ground are the server's: its list is mirrored here
//   (game.pickups.list), so they are drawn and offered as offline. A pick-up
//   is done here at once on his key, and put right by what the server says he
//   carries (or, if it took nothing for that key, undone).
// - Enemies marked through binoculars are the server's too: it tells his side
//   its marks (game.spotting mirrors them, drawn as offline); nothing is marked
//   here by itself.
// - The server sends only the enemies he could know about (server/sending.js):
//   one it stops sending is put away here (_putAway) until it sends him again,
//   and then he is placed where he is at once. An enemy's health is never sent.
// - Each weapon is shown as fitted: his own with his upgrades and badges (as
//   the server arms him), others' and those on the ground with the upgrades
//   the server says they have.
//
//   const conn = await connect(soldier)          // { ws, welcome, roster, inbox } or throws
//   game.online = new OnlineBattle(game, conn, { reconnect })    // once the world is built
//     (reconnect: () => connect({ ...soldier, rejoin: true }): used when the
//     connection drops, to get him back into his soldier, which the server
//     holds for a minute)
//   (Game calls online.update(dt) each step and online.sendInput() each frame)
import { ACTION_LIST, encodeInput, readSnapshot, ammoOf, applyVehicleState, readPickups, readArms, readSpots, setGunState, fittedDef, PROTOCOL_VERSION } from './protocol.js';
import { badgeValue } from '../game/badges.js';
import { token } from './auth.js';
import { Shown, MIN_DELAY } from './shown.js';
import { Seen, setSpent, hitCode, GRAZE, isThrow, DRAW_BACK, THROW } from './doing.js';
import { WINDUP, SWING } from '../game/throwing.js';
import { ListReader } from './shared.js';
import { turnStance, STEP_HEIGHT } from '../actors/body.js';
import { Soldier } from '../game/soldier.js';
import { attachSoldierModel, removeSoldierModel } from '../game/soldierView.js';
import { WEAPONS } from '../weapons/defs.js';
import { AMMO } from '../weapons/ammo.js';
import { Weapon } from '../weapons/weapon.js';
import { charModel } from '../vehicles/effects.js';
import * as THREE from 'three';

// The vehicle he drives, put right: a little over CORRECT_TIME when the
// server had it more than CORRECT_MIN metres (or CORRECT_TURN radians) off;
// at once when more than SNAP_DIST metres or SNAP_TURN radians.
const CORRECT_TIME = 0.3;
const CORRECT_MIN = 0.08;
const CORRECT_TURN = 0.02;
const SNAP_DIST = 5;
const SNAP_TURN = 0.8;
// His own soldier put right (_correct): it gathers speed and loses it again, so
// his view is not jerked; 1/s, the higher the sooner.
const PULL_ME = 9;
const PULL_WHEELS = 7; // and the vehicle he drives
// How many steps the server may be behind on the way he went, and be right.
const BEHIND = 3;
const LEAD_MOST = 40; // and how many ahead on it at most
const _qd = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _vd = new THREE.Vector3();

// How far over what is under him another man has to be to count as in the air (m).
const IN_AIR = 0.08;
// How far behind the newest snapshot others are shown at the least (seconds):
// shown.js, which stretches it when snapshots come unevenly.
export const INTERP_DELAY = MIN_DELAY;
const SEND_EVERY = 1 / 60;

// Join the battle: sign in to the game server with the player's token and
// soldier, and wait for the welcome. Messages that come meanwhile are kept.
export async function connect(soldier, { dev = null, url = null } = {}) {
  const t = dev ? null : await token();
  if (!t && !dev) throw new Error('Please sign in again');
  const ws = new WebSocket(url || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/play`);
  const inbox = [];
  return new Promise((ok, fail) => {
    let welcome = null;
    // (Given up on: the connection is closed too, so no soldier is left standing
    // in a battle for a page that has stopped waiting.)
    const giveUp = (e) => {
      fail(e);
      if (!welcome || !inbox.some((x) => x.k === 'r')) ws.close();
    };
    const timer = setTimeout(() => giveUp(Object.assign(new Error('The game server did not answer. Try again in a moment.'), { retry: true })), 30000);
    ws.onopen = () => ws.send(JSON.stringify({ k: 'h', v: PROTOCOL_VERSION, token: t, dev, soldier }));
    ws.onerror = () => giveUp(Object.assign(new Error('Could not reach the game server.'), { retry: true }));
    ws.onclose = (e) => {
      clearTimeout(timer);
      if (!welcome) fail(new Error(e.reason && e.reason !== 'refused' ? e.reason : 'The game server closed the connection.'));
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.k === 'x') {
        clearTimeout(timer);
        // (retry: worth trying again in a moment, without troubling the player.)
        return fail(Object.assign(new Error(m.why), { retry: !!m.retry, reload: !!m.reload, gone: !!m.gone }));
      }
      if (m.k === 'w') welcome = m;
      else inbox.push(m);
      // (Ready once the roster has come too.)
      if (welcome && inbox.some((x) => x.k === 'r')) {
        clearTimeout(timer);
        ok({ ws, welcome, inbox });
      }
    };
  });
}

export class OnlineBattle {
  constructor(game, { ws, welcome, inbox = [] }, { reconnect = null } = {}) {
    this.game = game;
    this.ws = ws;
    this.reconnect = reconnect;
    this.welcome = welcome;
    this.me = game.player.soldier;
    this.me.id = welcome.you;
    this.puppets = new Map(); // soldier id -> Soldier
    this.vehicles = new Map(); // vehicle id -> Vehicle
    this.snaps = []; // the last few snapshots, oldest first
    this.shown = new Shown(); // when and where the others are shown (shown.js)
    this.seen = new Seen(); // what they are doing with their hands (doing.js)
    this.seq = 0;
    this.history = []; // [{ seq, x, y, z }] where the player was as each input went
    this.driving = null; // the vehicle he drives, run here (not a puppet)
    this.lead = 0; // steps the server has run on without his inputs (_wayPoint)
    this.vhistory = []; // [{ seq, p, q }] where it was as each input went
    this.vcorrect = null; // { e: Vector3, q: Quaternion, left } still to put right
    this.pressed = new Set();
    this.sendT = 0;
    this.over = null;
    this.closed = false;
    this.deployAt = null; // while down: the point he chose (game.js _playerDeploy)
    this.seatOff = 0; // snapshots in a row that put him in another seat than here
    // Every round fired here is drawn only: the server fires the real one.
    const fire = game.projectiles.fire.bind(game.projectiles);
    game.projectiles.fire = (o) => fire({ ...o, visual: true });
    // Weapons on the ground: the server's list (_pickups), and his own pick-ups
    // done here at once, each kept until the server has had that key (_arms,
    // _unguess). (His own gun, left lying here meanwhile, has a number of its
    // own below 0, never one of the server's.)
    this.pickupRows = [];
    this.guesses = []; // [{ seq, id, slot, old, prev, left }]
    this.localPick = 0;
    const pk = game.pickups;
    if (pk) {
      const take = pk.take.bind(pk);
      pk.take = (s, d) => {
        const old = s.weapons[pk.slotFor(d.w)] || null;
        const prev = s.current;
        const slot = take(s, d);
        if (slot === null || s !== this.me) return slot;
        const left = old ? pk.list.at(-1) : null;
        if (left) left.id = -++this.localPick;
        this.guesses.push({ seq: this.seq + 1, id: d.id, slot, old, prev, left });
        return slot;
      };
    }
    // The lists the server shares with every browser (net/shared.js): a new
    // one is one more on() here (and one add in server/room.js battleLists).
    this.lists = new ListReader()
      .on('r', (m) => this._roster(m.s))
      .on('c', (m) => this._scores(m.s))
      .on('p', (m) => this._pickups(m))
      .on('m', (m) => this._spots(m));
    this._attach(ws, inbox);
  }

  _attach(ws, inbox = []) {
    this.ws = ws;
    for (const m of inbox) this._message(m);
    ws.onmessage = (e) => this._message(JSON.parse(e.data));
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.closed = true;
      // Dropped (not leaving, not over): back in by itself if it can be.
      // (Turned out by the server, as when he joins from another window: no
      // coming back by itself, or the two windows would take turns for ever.)
      if (this.turnedOut) this.game.hud?.flash(`${this.turnedOut} Press Esc to leave.`, 60);
      else if (!this.over && !this.leftOnPurpose && this.reconnect) this._rejoin();
      else if (!this.over && !this.leftOnPurpose) this.game.hud?.flash('Lost the connection to the game server', 30);
    };
  }

  // The connection dropped: try again every few seconds for most of the
  // minute the server holds his soldier. The battle goes on meanwhile; his
  // soldier there stands still until he is back.
  async _rejoin() {
    if (this.rejoining) return;
    this.rejoining = true;
    const hud = this.game.hud;
    const started = performance.now();
    hud?.flash('Connection lost. Getting you back in...', 60);
    for (let attempt = 0; !this.over && !this.leftOnPurpose; attempt++) {
      await new Promise((r) => setTimeout(r, attempt ? Math.min(4000, 1000 * attempt) : 300));
      if (this.over || this.leftOnPurpose) break;
      try {
        const conn = await this.reconnect();
        if (conn.welcome.you !== this.me.id) {
          conn.ws.close();
          throw Object.assign(new Error('Your place in that battle is gone.'), { gone: true });
        }
        this.closed = false;
        this.history.length = 0;
        this._attach(conn.ws, conn.inbox);
        hud?.flash('Back in the battle', 3);
        this.onRejoin?.();
        break;
      } catch (e) {
        if (e.reload || e.gone || performance.now() - started > 55000) {
          hud?.flash(e.gone ? 'You were away too long: a bot took your place. Press Esc to leave.' : 'Could not get back into the battle. Press Esc to leave.', 60);
          break;
        }
      }
    }
    this.rejoining = false;
  }

  _message(m) {
    if (this.lists.take(m)) return;
    if (m.k === 's') {
      // (A soldier left out, being as he was, is filled in from the snapshot before.)
      const snap = readSnapshot(m, this.snaps.at(-1)?.soldiers);
      this.snaps.push(snap);
      if (this.snaps.length > 30) this.snaps.shift();
      this.shown.arrived(snap.time, performance.now() / 1000);
      this.seen.arrived(snap);
      this._events(snap.events);
      // (How many steps the server has gone on past his last input it had: _wayPoint.)
      const last = this.snaps.at(-2);
      this.lead = last ? Math.max(0, Math.min(LEAD_MOST, this.lead + Math.round((snap.time - last.time) * 60) - (snap.ack - last.ack))) : 0;
      this._self(snap);
      this._unguess(snap.ack);
      this._driven(snap);
      this._points(snap);
      if (snap.allVehicles) this._dropGone(snap);
    } else if (m.k === 'a') this._arms(m);
    else if (m.k === 'n') this._scavenged(m);
    else if (m.k === 't') this.onChat?.(m);
    else if (m.k === 'g') {
      // What the battle earned him, worked out and kept by the server.
      this.reward = m;
      this.onReward?.(m);
      this._left?.();
    }
    else if (m.k === 'x') this.turnedOut = String(m.why || 'The game server closed the connection.');
    else if (m.k === 'o') {
      this.over = m;
      this.game.mode?.serverEnd?.(m.team, m.why);
    } else this.lists.keep(m);
  }

  // The scoreboard as the server counts it.
  _scores(list) {
    for (const [id, kills, deaths, score, captures] of list || []) {
      const s = id === this.me.id ? this.me : this.puppets.get(id);
      if (!s) continue;
      s.kills = kills;
      s.deaths = deaths;
      s.score = score;
      s.captures = captures;
    }
  }

  // --- Who is in the battle -----------------------------------------------------------

  _roster(list) {
    const g = this.game;
    const seen = new Set();
    for (const [id, team, name, faction, cls, seed, variant, loadout, fitted] of list) {
      seen.add(id);
      if (id === this.me.id) continue;
      let s = this.puppets.get(id);
      if (!s) {
        s = new Soldier(g, { faction, cls, loadout, team, name, x: 0, z: 0 });
        s.id = id;
        s.puppet = true;
        s.look = { seed, variant };
        s.alive = false; // (until a snapshot places him)
        s.deathTime = 999;
        g.soldiers.push(s);
        if (!g.headless) attachSoldierModel(g, s);
        this.puppets.set(id, s);
      }
      s.name = name;
      s.team = team;
      // What he carries, as fitted (a scope shows): a weapon he picked up, or
      // his own again once back in.
      if (Array.isArray(loadout))
        loadout.forEach((id, i) => {
          if (id != null && !WEAPONS[id]) return;
          const def = id == null ? null : fittedDef(id, Array.isArray(fitted) ? fitted[i] : 0);
          if ((s.weapons[i]?.def ?? null) !== def) s.weapons[i] = def ? new Weapon(def) : null;
        });
    }
    // Gone from the battle.
    for (const [id, s] of this.puppets) {
      if (seen.has(id)) continue;
      this.puppets.delete(id);
      this.seen.forget(id);
      g.soldiers.splice(g.soldiers.indexOf(s), 1);
      removeSoldierModel(s);
    }
  }

  // --- The player's own soldier ---------------------------------------------------------

  _self(snap) {
    const me = this.me;
    const st = snap.soldiers.find((x) => x.id === me.id);
    if (!st) return;
    const pc = this.game.player;
    me.health = st.health;
    // His bleeding as the server has it: the HUD's "Bleeding", the blurred
    // view, and the bandage key working here as on the server.
    me.bleed = st.alive ? st.bleed : 0;
    // The first word from the server: where it put him.
    if (!this.placed && st.alive) {
      this.placed = true;
      this._place(me, st);
      pc.look.yaw = st.yaw;
      pc.look.pitch = 0;
      this._seat(st, true);
    }
    if (me.alive && !st.alive) {
      // Down (the server says so): the death view, and back in when it puts him back.
      me.alive = false;
      me.health = 0;
      me.deathTime = 0;
      me.gunDropped = !me.vehicle && !!me.weapons[0];
      me.weapon?.setTrigger(false);
      this.history.length = 0;
      // His main weapon lies where he fell (the server's, told in its list: no
      // second one is dropped here); his own kind for when he is back in.
      if (!me.vehicle && me.weapons[0]) me.weapons[0] = me._arm(me.loadout?.[0], 0) || new Weapon(me.weapons[0].def);
      this.guesses.length = 0;
      this._mirror();
      return;
    }
    if (!me.alive && st.alive) {
      this.deployAt = null;
      me.alive = true;
      me.gunDropped = false;
      me.bleed = 0;
      me.deathTime = 0;
      me.rearm();
      me.resupply();
      for (const w of me.weapons) w?.fill();
      me.current = -1;
      pc._equip(0);
      this._place(me, st);
      pc.look.yaw = st.yaw;
      pc.look.pitch = 0;
      this.history.length = 0;
      // (A tank crewman comes back in in his tank: in it at once.)
      this._seat(st, true);
      return;
    }
    if (!me.alive) return;
    this._seat(st);
    if (me.vehicle) return;
    // Where he was when the server used his last input, against where the
    // server has him: the difference is taken off a little each step.
    const h = this._wayPoint(this.history, snap.ack, st);
    if (!h) return;
    const ex = st.x - h.x,
      ey = st.y - h.y,
      ez = st.z - h.z;
    const err = Math.hypot(ex, ez);
    if (err > 3) {
      // Far off (stuck, pushed, a door): to the server's place at once.
      this._place(me, { ...st, x: me.body.x + ex, y: me.body.y + ey, z: me.body.z + ez });
      for (const q of this.history) {
        q.x += ex;
        q.y += ey;
        q.z += ez;
      }
    } else if (err > 0.05) this.correct = Object.assign(this.correct || { vx: 0, vz: 0 }, { x: ex, z: ez });
  }

  // Of the way he went (hist: a place for each input), the place to compare with
  // where the server has him (at: x, z): the one of the input it last used, or, when
  // that is nearer, one just before it, or as many after it as the server has run
  // on without word of him. His inputs come late now and then: the server
  // plays the last one on meanwhile, and is where he went next, though it has not
  // had those inputs yet. (Taken for a mistake, that pulled him over a meter
  // forward and back again.) What is before those is dropped.
  _wayPoint(hist, ack, at) {
    let i = 0;
    while (i < hist.length && hist[i].seq < ack) i++;
    const was = hist[i];
    if (!was || was.seq !== ack) return null;
    if (i > BEHIND) hist.splice(0, i - BEHIND), (i = BEHIND);
    const end = Math.min(hist.length - 1, i + this.lead + 1);
    let best = null,
      near = Infinity;
    const p = (h) => h.p || h;
    for (let k = 0; k < Math.max(1, end); k++) {
      const a = p(hist[k]),
        b = p(hist[Math.min(end, k + 1)]);
      const dx = b.x - a.x,
        dz = b.z - a.z,
        l = dx * dx + dz * dz;
      const t = l > 1e-9 ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / l)) : 0;
      const d = (a.x + dx * t - at.x) ** 2 + (a.z + dz * t - at.z) ** 2;
      if (d < near - 1e-9) {
        near = d;
        best = { x: a.x + dx * t, y: a.y + (b.y - a.y) * t, z: a.z + dz * t, k, t };
      }
    }
    return best;
  }

  // --- Weapons on the ground ------------------------------------------------------------

  // The server's list of them.
  _pickups(m) {
    this.pickupRows = readPickups(m);
    this._mirror();
  }

  // game.pickups.list as the server has it, but for what he has picked up
  // here that the server has not answered yet (and his own gun he left for it).
  // Each is drawn and offered as offline (pickupView.js, hud.js). A gun he
  // carries is never on the ground too.
  _mirror() {
    const pk = this.game.pickups;
    if (!pk) return;
    const held = new Set(this.me.weapons.map((w) => w?.fromPickup).filter(Boolean));
    for (const g of this.guesses) held.add(g.id);
    const was = new Map(pk.list.map((d) => [d.id, d]));
    const list = [];
    for (const r of this.pickupRows) {
      if (held.has(r.id)) continue;
      let d = was.get(r.id);
      if (!d || d.w.def !== r.def) d = { id: r.id, w: setGunState(new Weapon(r.def), r.state), x: r.x, y: r.y, z: r.z, yaw: r.yaw, t: this.game.time, since: this.snaps.at(-1)?.time ?? -9 };
      list.push(d);
    }
    for (const g of this.guesses) if (g.left) list.push(g.left);
    pk.list = list;
  }

  // What he carries, slot by slot, as the server has it (after a pick-up, or
  // back after a dropped connection: all). A slot that differs here (another
  // gun, or another one of the same kind) takes the server's, with its
  // ammunition; one that agrees is left as it is (he may have fired since).
  _arms(m) {
    const a = readArms(m);
    if (!a) return;
    const me = this.me;
    this.guesses = a.all ? [] : this.guesses.filter((g) => g.seq > a.seq);
    const changed = new Set();
    a.weapons.forEach((x, i) => {
      if (x === undefined || i >= me.weapons.length) return;
      const have = me.weapons[i];
      if (x === null) {
        if (have) changed.add(i);
        me.weapons[i] = null;
        return;
      }
      if (have && have.def === x.def && (have.fromPickup || 0) === x.from) {
        if (a.all) setGunState(have, x.state);
        return;
      }
      const w = setGunState(this._weapon(x, i), x.state);
      if (x.from) w.fromPickup = x.from;
      me.weapons[i] = w;
      changed.add(i);
    });
    if (changed.size) me._updateLoad?.();
    // (In his hands, as on the server: the one he picked up, if that is what changed.)
    if (changed.has(a.slot) && me.weapons[a.slot]) {
      this._hold(a.slot);
      this.game.hud?.flash?.(`Picked up ${me.weapons[a.slot].def.name}`, 1.5);
    } else if (changed.has(me.current)) this._hold(me.weapons[me.current] ? me.current : 0);
    this._mirror();
  }

  // A weapon the server says he carries, made here as the server made it: his
  // own (from his loadout, not picked up) as he is armed, with his upgrades and
  // his badges' spare magazines; one picked up as it lay, fitted as it was,
  // and reloaded as quickly as he reloads his own (pickups.js take).
  _weapon(x, i) {
    const me = this.me;
    if (!x.from && me.loadout?.[i] === x.gun) return me._arm(x.gun, i, x.def);
    const w = new Weapon(x.def);
    w.reloadMul = badgeValue(me, 'fastReload', 1);
    return w;
  }

  // Each pick-up done here whose key the server has used without answering
  // with what he carries: it took nothing (someone else got there first, or
  // it was out of his reach there). Undone, latest first.
  _unguess(ack) {
    if (!this.guesses.length || this.guesses[0].seq > ack) return;
    const me = this.me;
    const due = this.guesses.filter((g) => g.seq <= ack).reverse();
    this.guesses = this.guesses.filter((g) => g.seq > ack);
    for (const g of due) {
      me.weapons[g.slot] = g.old;
      if (me.current === g.slot) this._hold(me.weapons[g.prev] ? g.prev : me.weapons[g.slot] ? g.slot : 0);
    }
    me._updateLoad?.();
    this._mirror();
  }

  _hold(slot) {
    this.me.current = -1;
    this.game.player._equip(slot);
  }

  // Scavenger took rounds for his main weapon, on the server: here too.
  _scavenged(m) {
    const w = this.me.weapons[0];
    const n = Math.min(200, Number(m.n) || 0);
    if (w && w.def.id === m.g && n > 0 && w.addRounds?.(Math.round(n))) this.game.hud?.flash?.('Ammunition taken', 1.2);
  }

  // --- Enemies marked through binoculars -------------------------------------------------

  // His side's marks as the server has them (game/spotting.js): drawn by the
  // HUD and the map as offline. One he has just spotted himself (or spotted
  // again) is named under his sights, as offline.
  _spots(m) {
    const sp = this.game.spotting;
    if (!sp) return;
    const was = sp.marks;
    const now = this.game.time;
    const team = this.me.team;
    sp.marks = new Map();
    for (const r of readSpots(m)) {
      const e = this.puppets.get(r.id);
      if (!e || e.team === team) continue;
      const by = r.by === this.me.id ? this.me : this.puppets.get(r.by) || null;
      const until = now + r.t;
      sp.marks.set(e, { team, until, by });
      const old = was.get(e);
      if (by === this.me && (!old || until > old.until + 1)) this.game.hud?.killConfirm?.(e.name, { verb: 'Spotted', quiet: true });
    }
  }

  // In or out of a vehicle: done here at once on his key, and put right when
  // the server still has him elsewhere half a second later (a seat taken
  // first by someone else, say).
  _seat(st, now = false) {
    const me = this.me;
    const pc = this.game.player;
    const sv = (st.vehicle && this.vehicles.get(st.vehicle)) || null;
    const here = me.vehicle || null;
    if (sv === here && (!sv || st.seat === me.seat)) return (this.seatOff = 0);
    if (++this.seatOff < 10 && !now) return;
    this.seatOff = 0;
    if (here) {
      here.occupants[me.seat] = null;
      me.vehicle = null;
      me.seat = -1;
      pc.exitedVehicle(here);
      this._place(me, st);
    }
    if (sv) {
      if (sv.occupants[st.seat] && sv.occupants[st.seat] !== me) sv.occupants[st.seat] = null;
      if (sv.enter(me, st.seat)) pc.vehicleCtl.entered(sv);
    }
  }

  // --- The vehicle he drives ------------------------------------------------------------

  // At the wheel of a vehicle (and it whole): it is run here from his keys,
  // as offline. Out of it, or another seat: a puppet again, placed as the
  // server says.
  _driveCheck() {
    const me = this.me;
    const v = me.alive && me.seat === 0 && me.vehicle?.alive && this.vehicles.get(me.vehicle.id) === me.vehicle ? me.vehicle : null;
    if (v === this.driving) return;
    const was = this.driving;
    if (was) {
      was.puppet = true;
      was._pm = null; // (its speed worked out afresh from the snapshots)
      was._state = null;
      // (It is a moment ahead here of where the updates have it: it slides back.)
      const p = was.body.position;
      was._shown = { on: true, x: p.x, y: p.y, z: p.z, vx: 0, vz: 0, sx: 0, sz: 0, q: was.body.quaternion.clone(), to: { x: p.x, y: p.y, z: p.z, q: was.body.quaternion.clone() }, off: false };
    }
    this.driving = v;
    this.vhistory.length = 0;
    this.vcorrect = null;
    if (v) v.puppet = false;
  }

  // Where the server had it after the input it last used, against where it
  // was here as that input went: the difference is put right.
  _driven(snap) {
    const v = this.driving;
    if (!v) return;
    const st = snap.vehicles.find((x) => x.id === v.id);
    if (!st) return;
    const hist = this.vhistory;
    const h = this._wayPoint(hist, snap.ack, st);
    if (!h) return;
    const e = new THREE.Vector3(st.x - h.x, st.y - h.y, st.z - h.z);
    // The turn from where it pointed here to where it pointed there.
    _qi.copy(hist[h.k].q).slerp(hist[Math.min(hist.length - 1, h.k + 1)].q, h.t);
    const q = new THREE.Quaternion(...st.q).normalize().multiply(_qi.invert());
    const turn = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
    const off = Math.hypot(e.x, e.z);
    if (off > SNAP_DIST || turn > SNAP_TURN) {
      // Far off (a crash here that didn't happen there, say): where the server has it, at once.
      this._moveDriven(e, q);
      this.vcorrect = null;
    } else if (off > CORRECT_MIN || turn > CORRECT_TURN || Math.abs(e.y) > 0.3) {
      e.vx = this.vcorrect?.e.vx || 0;
      e.vz = this.vcorrect?.e.vz || 0;
      this.vcorrect = { e, q, left: CORRECT_TIME };
    }
    else if (this.vcorrect) this.vcorrect.e.copy(e), this.vcorrect.q.copy(q);
  }

  // A share of the correction each step.
  _correctVehicle(dt) {
    const c = this.vcorrect;
    if (!c || !this.driving) return;
    const k = Math.min(1, dt / Math.max(dt, c.left));
    _vd.set(ease(c.e, 'x', 'vx', PULL_WHEELS, dt), c.e.y * k, ease(c.e, 'z', 'vz', PULL_WHEELS, dt));
    c.e.y *= 1 - k;
    _qd.identity().slerp(c.q, k);
    this._moveDriven(_vd, _qd);
    c.q.premultiply(_qd.invert());
    c.left -= dt;
    if (c.left <= 0 && Math.abs(c.e.x) + Math.abs(c.e.z) < 0.004 && Math.abs(c.e.vx) + Math.abs(c.e.vz) < 0.02) this.vcorrect = null;
  }

  // Moved by e and turned by q (about its own middle), with where it was
  // as each input went, so the next comparison counts what is already put right.
  _moveDriven(e, q) {
    const b = this.driving.body;
    b.position.add(e);
    b.quaternion.premultiply(q).normalize();
    b.velocity?.applyQuaternion(q);
    b.updateDerived?.();
    // (A bicycle or motorcycle keeps where it is in numbers of its own: told, or it puts the body back.)
    this.driving.bodyMoved?.();
    for (const h of this.vhistory) {
      h.p.add(e);
      h.q.premultiply(q).normalize();
    }
  }

  _place(s, st) {
    const b = s.body;
    b.x = st.x;
    b.y = st.y;
    b.z = st.z;
    b.vx = b.vy = b.vz = 0;
  }

  // Each step: a share of the correction (about a third of a second in all).
  _correct(dt) {
    const c = this.correct;
    if (!c || !this.me.alive || this.me.vehicle) return (this.correct = null);
    const b = this.me.body;
    const x = ease(c, 'x', 'vx', PULL_ME, dt),
      z = ease(c, 'z', 'vz', PULL_ME, dt);
    b.x += x;
    b.z += z;
    for (const q of this.history) {
      q.x += x;
      q.z += z;
    }
    if (Math.abs(c.x) + Math.abs(c.z) < 0.002 && Math.abs(c.vx) + Math.abs(c.vz) < 0.02) this.correct = null;
  }

  // --- What the player does -----------------------------------------------------------

  // Each frame, before the keys are cleared: what is held and what was pressed,
  // and where he faces, about 60 times a second.
  sendInput(dt) {
    if (this.closed || this.ws.readyState !== 1) return;
    const input = this.game.input;
    for (const a of ACTION_LIST) if (input.hit(a)) this.pressed.add(a);
    this.sendT += dt;
    if (this.sendT < SEND_EVERY) return;
    this.sendT = 0;
    const held = ACTION_LIST.filter((a) => input.is(a));
    const pc = this.game.player;
    // (Aiming that toggles on a press goes as held while it is on.)
    if (this.game.settings?.get('aimToggle')) {
      const i = held.indexOf('aim');
      if (i >= 0) held.splice(i, 1);
      if (pc.aimToggled) held.push('aim');
      this.pressed.delete('aim');
    }
    this.seq++;
    const [look, range, gun, lay = null] = this._aimOut(pc);
    this.ws.send(JSON.stringify(encodeInput({ seq: this.seq, held, pressed: [...this.pressed], look, range, gun, lay, deploy: this.me.alive ? null : this.deployAt })));
    this.pressed.clear();
    const b = this.me.body;
    this.history.push({ seq: this.seq, x: b.x, y: b.y, z: b.z });
    if (this.history.length > 240) this.history.shift();
    const v = this.driving;
    if (v) {
      this.vhistory.push({ seq: this.seq, p: v.body.position.clone(), q: v.body.quaternion.clone() });
      if (this.vhistory.length > 240) this.vhistory.shift();
    }
  }

  // --- Everyone else, between snapshots ---------------------------------------------------

  update(dt) {
    this._correct(dt);
    this._driveCheck();
    this._correctVehicle(dt);
    const snaps = this.snaps;
    if (!snaps.length) return;
    // The moment in the past that is shown, and the two snapshots either side
    // of it (shown.js).
    const at = this.shown.at(snaps, dt);
    // (The others are shown a moment in the past: so is a gun that falls from one's
    // hands, or it would lie there before they were seen to drop it.)
    if (this.game.pickups) this.game.pickups.shownAt = this.shown.clock;
    this._vehiclesAt(at.a, at.b, at);
    this._soldiersAt(at.a, at.b, at);
  }

  _soldiersAt(a, b, at) {
    const dt = at.dt;
    // (Turning and looking stop at the newest snapshot; only his going carries on past it.)
    const t = Math.min(1, at.t);
    const prev = new Map(a.soldiers.map((x) => [x.id, x]));
    const shown = (this._shownIds ??= new Set());
    shown.clear();
    for (const nb of b.soldiers) {
      const s = this.puppets.get(nb.id);
      if (!s) continue;
      shown.add(nb.id);
      let na = prev.get(nb.id) || nb;
      const bd = s.body;
      if (s.hidden) {
        // Sent again: there at once, not slid in from where he was last seen.
        s.hidden = false;
        na = nb;
        bd._shown = null;
        if (!nb.alive) s.deathTime = 5; // (fallen while out of sight: lying there)
      }
      // Where he is, and his speed for the walking and running of his legs.
      const was = bd._shown,
        vx = was?.on ? was.gx : bd.vx,
        vz = was?.on ? was.gz : bd.vz;
      const put = this.shown.place(bd, na, nb, at);
      // (Put somewhere new, or out of a seat: he faces as he does there, too.)
      bd.yaw = put ? nb.yaw : lerpAngle(na.yaw, nb.yaw, t);
      s.yaw = bd.yaw;
      s.pitch = lerp(na.pitch, nb.pitch, t);
      if (!s.alive && nb.alive) {
        // (Back in, or in sight again: he is as he is, he does not get up from where he fell.)
        bd.stance = bd.targetStance = nb.stance;
        bd.stanceT = 1;
      }
      // (Sent from the moment he sets off for it: it takes him as long here as there.)
      // (A row with no stance in it, from a stand-in server: as he is.)
      const to = nb.stance ?? bd.targetStance;
      if (bd.targetStance !== to) turnStance(bd, to);
      if (bd.stanceT < 1) bd.stanceT = Math.min(1, bd.stanceT + (bd.stanceTime > 0 ? dt / bd.stanceTime : 1));
      // (He counts as in it from where he does on the server: part of the way there.)
      if (bd.stanceT >= 1 || bd.stanceT > bd.stanceTurn) bd.stance = to;
      bd.sprinting = nb.sprinting;
      // (The server does not say who is in the air; it shows: he is over what is
      // under him. In a seat he is on it.)
      bd.onGround = !!nb.vehicle || !nb.alive || !this._inAir(bd, t < 0.5 ? na : nb);
      bd.moving = Math.hypot(bd.vx, bd.vz);
      s.aiming = nb.aiming;
      // (An enemy's health is never sent: only a teammate's, for the medics.)
      if (s.team === this.me.team) s.health = nb.health;
      if (nb.weapon !== s.current && s.weapons[nb.weapon]) s.current = nb.weapon;
      if (s.alive && !nb.alive) {
        s.alive = false;
        s.deathTime = 0;
        s.gunDropped = this._fell(nb.x, nb.z, nb.vehicle);
        s.fallV = null;
        // (The fallen go no further on the server, but they fall here as they were
        // running: stopped dead, a runner stood bolt upright and then dropped.)
        if (!nb.vehicle && !put) {
          s.fallV = { x: vx, z: vz };
          this.shown.fell(bd, nb, vx, vz, (x, z) => this._free(nb, x, z));
        }
      } else if (!s.alive && nb.alive) {
        s.alive = true;
        s.gunDropped = false;
        s.deathTime = 0;
        bd.vx = bd.vz = 0;
        if (bd._shown) bd._shown.lies = null;
      }
      if (!s.alive) {
        s.deathTime += dt;
        // (Kept until the fall is drawn: the page takes more than one step to a
        // picture, and at the next one they were standing still again.)
        if (s.fallV && s.deathTime < 0.25) (bd.vx = s.fallV.x), (bd.vz = s.fallV.z);
      }
      // What he is doing with his hands, from the moment he began it.
      s.doing = this.seen.at(s.id, this.shown.clock, this.shown.clock + this.shown.delay, (s._doing ??= {}));
      this._catchUp(s, dt, was);
      // Hit just now, and what he has used up (an empty launcher, his last grenade).
      const how = this.seen.struck(s.id);
      if (how != null && s.alive) s.struck = how;
      setSpent(s, this.seen.spent.get(s.id));
      const v = nb.vehicle ? this.vehicles.get(nb.vehicle) : null;
      s.vehicle = v || null;
      s.seat = v ? nb.seat : -1;
    }
    // Those the server no longer sends (an enemy he could not know about): put away.
    for (const s of this.puppets.values()) if (!s.hidden && !shown.has(s.id)) this._putAway(s);
    for (const v of this.vehicles.values()) v.occupants.fill(null);
    for (const s of this.puppets.values()) if (s.vehicle && s.seat >= 0) s.vehicle.occupants[s.seat] = s;
    const me = this.me;
    if (me.vehicle && me.seat >= 0) me.vehicle.occupants[me.seat] = me;
  }

  // Told of late, what he does with his hands had begun already: he is seen to begin
  // it all the same, at twice the pace until he is where he should be in it. A throw,
  // the arm drawn back and then swung, is one long movement: the swing itself is as
  // quick as an arm goes, and is never hurried.
  // One who was at it before he came in sight is where he is.
  _catchUp(s, dt, seen) {
    const d = s.doing,
      c = (s._late ??= { kind: null, t: 0, lag: 0, arm: -1 });
    if (d && isThrow(d.kind)) {
      const to = d.kind === THROW ? WINDUP + d.t : Math.min(d.t, WINDUP);
      const swing = c.arm >= WINDUP - 1e-6 && c.arm < WINDUP + SWING;
      // (His next one: from the start.)
      if (c.arm < 0 || c.arm > to + 0.1) c.arm = seen ? 0 : to;
      c.arm = Math.min(to, c.arm + dt * (swing ? 1 : 2));
      d.kind = c.arm < WINDUP ? DRAW_BACK : d.kind;
      if (d.kind === THROW) d.t = c.arm - WINDUP;
      else if (c.arm < WINDUP) d.t = c.arm;
      c.kind = d.kind;
      return;
    }
    c.arm = -1;
    if (!d) return (c.kind = null);
    if (c.kind !== d.kind || d.t < c.t) c.lag = seen && d.t > 0.06 && d.t < 0.5 ? d.t : 0;
    else if (c.lag > 0) c.lag = Math.max(0, c.lag - dt);
    c.kind = d.kind;
    c.t = d.t;
    d.t -= c.lag;
  }

  // Has the gun of a soldier who falls here just now come down beside them? (Then
  // it is no longer in their hands, as offline: game/pickups.js dropFrom.)
  _fell(x, z, inSeat) {
    if (inSeat) return false;
    const now = this.shown.clock;
    for (const d of this.game.pickups?.list || []) if (Math.abs(d.since - now) < 0.3 && Math.hypot(d.x - x, d.z - z) < 0.9) return true;
    return false;
  }

  // Is he jumping or falling, where a snapshot has him? A man on his feet is sent
  // at the very height of what he stands on, found by the same rule here
  // (actors/body.js). Worked out once for each snapshot.
  _inAir(body, row) {
    if (row.air === undefined) {
      const y = body._findGround(row.x, row.y + STEP_HEIGHT, row.z, STEP_HEIGHT + IN_AIR);
      row.air = y === null;
    }
    return row.air;
  }

  // Nothing a soldier would lie in or behind stands between a row's place and x, z.
  _free(row, x, z) {
    const dx = x - row.x,
      dz = z - row.z,
      d = Math.hypot(dx, dz) || 1e-6;
    return !this.game.world.collision.raycast(row.x, row.y + 0.6, row.z, dx / d, 0, dz / d, d + 0.3, this.game.tmpHit, 1, true);
  }

  // A soldier the server stopped sending (server/sending.js): as a puppet
  // not yet placed is, out of the battle here until a row for him comes
  // again. Not drawn (soldierView.js hides one down this long), no footsteps,
  // not hit by the rounds drawn here, on no map nor over any head (they look
  // only at the living); still on the scoreboard and named in the kill feed.
  _putAway(s) {
    s.hidden = true;
    s.alive = false;
    s.deathTime = 999;
    s.aiming = false;
    s.doing = null;
    s.vehicle = null;
    s.seat = -1;
    s.body.vx = s.body.vz = 0;
    s.body._shown = null;
    if (s.model) s.model.root.visible = false;
  }

  // An update with every vehicle: any we have that it doesn't (a wreck the
  // server took away) is gone.
  _dropGone(snap) {
    const g = this.game;
    const here = new Set(snap.vehicles.map((x) => x.id));
    for (const [id, v] of this.vehicles) {
      if (here.has(id) || v === this.me.vehicle) continue;
      this.vehicles.delete(id);
      v.removeFromWorld?.();
      const i = g.vehicles.indexOf(v);
      if (i >= 0) g.vehicles.splice(i, 1);
    }
  }

  // Vehicles between two updates. (One left out of an update hasn't moved: it
  // stays where it is.)
  _vehiclesAt(a, b, at) {
    const t0 = at.t,
      span = at.span;
    const g = this.game;
    // (Turning stops at the newest snapshot; going carries on a moment past it.)
    const t = Math.min(1, t0);
    const prev = new Map(a.vehicles.map((x) => [x.id, x]));
    for (const nb of b.vehicles) {
      let v = this.vehicles.get(nb.id);
      if (!v) {
        try {
          v = g.spawnVehicle(nb.def, nb.x, nb.z, 0);
        } catch (e) {
          console.warn('No vehicle', nb.def, e);
          continue;
        }
        v.id = nb.id;
        v.puppet = true;
        this.vehicles.set(nb.id, v);
      }
      // The one he drives goes as it goes here: only its damage, fire and
      // guns are the server's (where it is: _driven).
      if (v === this.driving) {
        v._shown = null;
        v.hp = nb.hp;
        this._wrecked(v, nb.alive);
        if (nb.state) applyVehicleState(v, nb.state, { motion: false });
        continue;
      }
      const na = prev.get(nb.id) || nb;
      // (Carried on past the newest snapshot the way it was going, unless it was put somewhere new; its turning stops there.)
      const put = Math.hypot(nb.x - na.x, nb.y - na.y, nb.z - na.z) > 6;
      const tp = put ? t : t0;
      const q = v.body.quaternion;
      q.set(...na.q);
      q.slerp(v._qb || (v._qb = q.clone()), 0);
      v._qb.set(...nb.q);
      q.slerp(v._qb, t);
      const go = put || !(span > 0) ? 0 : 1 / span;
      this.shown.drive(v, lerp(na.x, nb.x, tp), lerp(na.y, nb.y, tp), lerp(na.z, nb.z, tp), q, (nb.x - na.x) * go, (nb.z - na.z) * go, at, put);
      v.body.updateDerived?.();
      v.turretYaw = lerpAngle(na.turretYaw, nb.turretYaw, t);
      v.gunElev = lerp(na.gunElev, nb.gunElev, t);
      v.hp = nb.hp;
      this._wrecked(v, nb.alive);
      // Its speed, engine, damage and guns, as the server has them (puppets
      // aren't run here): for the HUD of whoever rides in it, and its sound.
      if (nb.state && v._state !== nb.state) {
        v._state = nb.state;
        applyVehicleState(v, nb.state);
      }
    }
    // One that just stopped (in the earlier update, not this one): where it stopped.
    const inB = new Set(b.vehicles.map((x) => x.id));
    for (const na of a.vehicles) {
      const v = inB.has(na.id) ? null : this.vehicles.get(na.id);
      if (!v || v === this.driving) continue;
      this.shown.drive(v, na.x, na.y, na.z, v.body.quaternion.set(...na.q), 0, 0, at, false);
      v.body.updateDerived?.();
      v.turretYaw = na.turretYaw;
      v.gunElev = na.gunElev;
    }
    for (const v of this.vehicles.values()) {
      if (!v._shown?.off || v === this.driving || inB.has(v.id) || prev.has(v.id)) continue;
      this.shown.rest(v, at);
      v.body.updateDerived?.();
    }
  }

  // Knocked out (the server says so): burnt black, as offline. (Its blast is
  // one of the server's events.)
  _wrecked(v, alive) {
    if (v.alive && !alive && !v.isBike) charModel(v);
    v.alive = alive;
  }

  // --- Points and the clock -------------------------------------------------------------

  _points(snap) {
    const mode = this.game.mode;
    if (!mode?.points || !snap.points) return;
    for (const p of snap.points) {
      const mp = mode.byId?.[p.id];
      if (!mp) continue;
      mp.owner = p.owner;
      mp.c = p.control;
      // Closed for coming back in (enemies on it) as the server has it, so the
      // deploy screen offers the points the server will put him at.
      if (mp.threat) {
        mp.threat[0] = mp.threat[1] = -99;
        if (p.closed && p.owner !== null) mp.threat[p.owner] = this.game.time;
      }
    }
    mode.timeLeft = snap.clock.timeLeft;
    mode.suddenDeath = snap.clock.suddenDeath;
  }

  // --- What happened ----------------------------------------------------------------------

  _events(list) {
    const g = this.game;
    for (const e of list) {
      if (e[0] === 'f') {
        // A round fired: drawn. The player's own already were, as he fired,
        // except a vehicle machine gun's (no weapon id) in a vehicle that is
        // not run here (a seat in one someone else drives): those fire only on
        // the server. (In the vehicle he drives the machine gun fires here too:
        // drawing the server's as well gave every round twice, with its flash,
        // its report and its strike, and the game stuttered.)
        const [, who, wid, x, y, z, vx, vy, vz, tracer, sound, aref] = e;
        const mine = who === this.me.id;
        if (mine && (wid !== '' || (this.driving && this.driving === this.me.vehicle))) continue;
        const s = mine ? this.me : this.puppets.get(who);
        const def = WEAPONS[wid];
        // (A tank's shell or a vehicle's machine gun: named by the server.)
        const ammo = ammoOf(aref) || AMMO[def?.ammo] || AMMO[s?.weapon?.def?.ammo];
        if (!ammo) continue;
        const px = x / 100,
          py = y / 100,
          pz = z / 100;
        g.projectiles.fire({ x: px, y: py, z: pz, vx: vx / 10, vy: vy / 10, vz: vz / 10, ammo, owner: s || null, weapon: def || { name: wid }, tracer: !!tracer, visual: true });
        if (s?.view && !mine) s.view.recoil = 1;
        // (A tank's gun: seen to run back, unless it was fired here.)
        if (s?.vehicle && s.vehicle !== this.driving && s.vehicle.ammoTypes?.includes(String(aref).slice(2))) s.vehicle.recoil = 1;
        const sp = Math.hypot(vx, vy, vz) || 1;
        if (!ammo.thrown) {
          g.effects.muzzle(px, py, pz, vx / sp, vy / sp, vz / sp, 0.8);
          const report = sound || def?.sound;
          if (report) g.audio?.gunshot?.(report, px, py, pz, { source: `s${who}`, isLocal: mine });
        }
      } else if (e[0] === 'd') {
        const [, who, by, wid] = e;
        const victim = who === this.me.id ? this.me : this.puppets.get(who);
        const killer = by === this.me.id ? this.me : this.puppets.get(by);
        if (!victim) continue;
        victim.killer = killer || null;
        g.hud?.killFeed?.(killer || null, victim, { weapon: WEAPONS[wid] || { name: String(wid || '') } });
        if (killer === this.me && victim !== this.me) g.hud?.killConfirm?.(victim.name);
      } else if (e[0] === 'h') {
        // He was hit (the server decides): the red, the jolt, the grunt, and
        // where it came from.
        const [, who, amount, x, z] = e;
        if (who !== this.me.id || !this.me.alive) continue;
        g.hurt?.(amount);
        // (Seen on his own body from outside a car, as offline.)
        if (x != null && z != null && amount >= GRAZE && this.me.model) this.me.struck = hitCode(this.me.body.x - x / 100, this.me.body.z - z / 100);
        if (x != null && z != null) g.hud?.shotFrom?.(x / 100, z / 100, 'hit', amount / 40);
      } else if (e[0] === 'x') {
        const [, x, y, z, size] = e;
        g.effects.explosion(x / 100, y / 100, z / 100, size / 10);
        // (A shell's burst from 12.5 up, as offline: game.js explode. It was 25, so a
        // tank's explosive shell sounded like a hand grenade online.)
        g.audio?.explosion?.(size >= 12.5 ? 'shellExplosion' : 'grenadeExplosion', x / 100, y / 100, z / 100);
      } else if (e[0] === 'vh') {
        // The vehicle he is in was struck: where from, and a jolt.
        const [, vid, how, big, x, z, by] = e;
        if (this.me.vehicle?.id !== vid || by === this.me.id) continue;
        g.hud?.shotFrom?.(x / 100, z / 100, big || how === 2 ? 'hit' : 'near', big ? 1 : 0.6);
        if (!big && how !== 2) continue;
        const vc = g.player?.vehicleCtl;
        if (vc) {
          vc.shake = Math.max(vc.shake || 0, how === 2 ? 1 : 0.6);
          vc.shakeT = 0;
        }
        const p = this.me.vehicle.body.position;
        g.audio?.impact?.('armor', p.x, p.y, p.z, 20000);
      } else if (e[0] === 've') {
        const [, vid, kind, by] = e;
        if (by === this.me.id) g.hud?.flash?.(kind === 'track' ? 'Track destroyed' : kind === 'fire' ? 'Target on fire' : kind, 2);
        // (His own tank's track or a fire: the tank's picture shows it, ui/hud.js _updateTank.)
        if (this.me.vehicle?.id === vid && this.me.vehicle.def.kind !== 'tracked') g.hud?.flash?.(kind === 'fire' ? 'We are on fire!' : kind, 2.5);
      }
    }
  }

  // Where he points: on foot his look, and his gun's line off it (with his
  // sway and his sight's setting, as his rounds are drawn here: the server's
  // leave along it too); in a vehicle the gun of his seat (and a tank
  // gunner's sight range), as his own controls set it.
  _aimOut(pc) {
    const v = this.me.vehicle;
    const role = v ? pc.vehicleCtl.role : null;
    if (role === 'gunner' && v.aim) return [[v.aim.yaw, v.aim.pitch], v.sightRange ?? null, null, v.layRange ?? null];
    if (role === 'bowMg' && v.bowAim) return [[v.bowAim.yaw, v.bowAim.pitch], null, null];
    if (role === 'sidecarMg' && v.mgAim) return [[v.mgAim.yaw, v.mgAim.pitch], null, null];
    return [[pc.look.yaw, pc.look.pitch], null, pc.gunOffset?.() ?? null];
  }

  // A line of chat to his side, or to everyone (all).
  say(text, all = false) {
    try {
      this.ws.send(JSON.stringify({ k: 't', text, all }));
    } catch {
      /* gone */
    }
  }

  // Leaving before the end: the server works out his rewards first (up to a few
  // seconds' wait for them).
  leave() {
    this.leftOnPurpose = true;
    if (this.reward || this.closed) return Promise.resolve(this.reward);
    try {
      this.ws.send(JSON.stringify({ k: 'l' }));
    } catch {
      return Promise.resolve(null);
    }
    return new Promise((ok) => {
      this._left = () => ok(this.reward);
      setTimeout(() => ok(this.reward), 6000);
    });
  }

  close() {
    this.closed = true;
    this.leftOnPurpose = true;
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

// How far to go now of what is left of c[at] (then taken off it), at the speed c[v]
// it has gathered: without a jerk at either end.
function ease(c, at, v, pull, dt) {
  const e = Math.exp(-pull * dt),
    k = pull * c[at] - c[v];
  const left = (c[at] + k * dt) * e;
  const go = c[at] - left;
  c[v] = (c[v] + pull * k * dt) * e;
  c[at] = left;
  return go;
}

const lerp = (a, b, t) => a + (b - a) * t;
export function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
