// What each player is sent of the battle, 30 times a second (server/room.js).
//
// Only what changed: every player gets his own snapshot (net/protocol.js), and
// in it only the soldiers whose row changed since the last one he was sent: a
// dead man or a bot standing at his post is sent once, not 30 times a second.
// The connection delivers every message, in order, so his browser fills in the
// ones left out from the snapshot before (net/protocol.js readSnapshot). A
// player joining or coming back has no snapshot before: he gets every row.
//
// Only what he could know about: an enemy's row goes to a player only while
// the player could know about him, so a cheat can't read every enemy's place
// out of the messages (and less is sent). It must never hide an enemy he can
// really see: when in doubt, the enemy is sent. An enemy is sent when
//   - he is within NEAR (close fighting, footsteps, corners);
//   - he fired or threw in the last HEARD_FOR seconds (heard and seen across
//     the map; the shot itself says where from anyway);
//   - his side's binoculars marked him for the player's side, or he is in a
//     vehicle (vehicles are always sent), or he killed this player in the last
//     KILLER_FOR seconds (the death camera), or he is dead and was being sent
//     when he died (until he is back in);
//   - nothing solid lies on a line from the player's eye to his head, chest or shoulders
//     (Sight below: leaves and hedges do not block, the ground and walls do),
//     and for SEEN_FOR seconds after the last clear line;
//   - or that line has not been checked lately (none made yet, or the rays of
//     each step, RAY_BUDGET, ran out before his turn).
// A teammate is always sent, and so is the player himself. An enemy's health is
// never sent (net/protocol.js soldierRow), nor the blows a player takes, except
// to him. When an enemy stops being sent, the player is told once (h: his id),
// and his browser puts that soldier away until a row for him comes again.
//
// What the soldiers he is sent are doing with their hands (a reload, a throw)
// goes with it, for those near enough to be seen at it, and that one of them was
// hit (an enemy only when he is in plain sight at that moment): net/doing.js.
//
//   const sending = new Sending(game, { sendAll })   // sendAll: everyone sent every soldier (SEND_ALL=1)
//   sending.step(soldiers)                          // each step: the players' soldiers (the sight checks)
//   sending.begin(tick, { events, sent, full })      // once a snapshot: the parts everyone shares
//   sending.textFor(memory, soldier, ack) -> text   // each player's own; memory: { rows: null } at first,
//                                                   // and again when he joins or comes back
//   sending.rays                                    // rays cast so far (for the measuring tool)
import { soldierRow, vehicleRows, pointRows, clockOf } from '../net/protocol.js';
import { Doings, watchHits } from '../net/doing.js';
import { FLAG_SIGHT, RayHit } from '../physics/collision.js';
import * as THREE from 'three';

export const NEAR = 120; // m: an enemy this close is always sent (close fighting, footsteps, corners)
export const HEARD_FOR = 4; // s: an enemy who fired or threw is sent this long after (the shot is heard and seen)
export const SEEN_FOR = 3; // s: an enemy once seen is sent this long after the last clear line to him
export const KILLER_FOR = 8; // s: the man who killed a player is sent this long after (his death camera)
export const CHECKS_PER_SECOND = 5; // how often the line between a player and each enemy is checked
export const RAY_BUDGET = 150; // rays cast a step at most for the checks (60 steps a second), shared fairly
export const AHEAD = 0.4; // s: the checks look this far ahead too, at each man's present speed
const STALE = 2 / CHECKS_PER_SECOND; // s: a check older than this no longer counts (doubt: sent)
// Where an enemy is looked for: his head and chest, by stance (stand, crouch, prone),
// as the bots look for each other (ai/tactics.js).
const CHEST = [1.0, 0.6, 0.18];
const SHOULDER = [1.42, 0.98, 0.25]; // and his shoulders, SHOULDER_OUT m either side
const SHOULDER_OUT = 0.24;
// A player in a vehicle may be looking from outside it (the vehicle's camera
// above and behind): also from this high over its middle.
const VEHICLE_VIEW_UP = 5;

export class Sending {
  constructor(game, { sendAll = false } = {}) {
    this.g = game;
    this.sendAll = sendAll;
    this.sight = sendAll ? null : new Sight(game);
    this.doings = new Doings();
    watchHits(game);
    // (A man hit: his own side is told, and an enemy who has him in plain sight.)
    this.sees = (me, x) => x.team === me.team || !this.sight || this.sight.inSight(me, x);
  }

  get rays() {
    return this.sight?.rays ?? 0;
  }

  // Each step: the lines between the players and their enemies, a few at a time.
  step(soldiers) {
    this.sight?.step(soldiers);
  }

  begin(tick, { events = [], sent = null, full = true } = {}) {
    const g = this.g;
    this.sight?.note(events);
    // Each soldier's row, as text, made once for everyone: as his own side
    // sees it, and as the other side does (no health).
    this.rows = g.soldiers.map((x) => ({ x, id: x.id, own: JSON.stringify(soldierRow(x)), enemy: JSON.stringify(soldierRow(x, true)) }));
    this.ids = new Set(this.rows.map((r) => r.id));
    this.doings.look(g.soldiers, g.time);
    // The blows a player took (h) are his alone; every other event goes to everyone.
    this.common = [];
    this.hurt = new Map();
    for (const e of events) {
      if (e[0] === 'h') (this.hurt.get(e[1]) ?? this.hurt.set(e[1], []).get(e[1])).push(e);
      else this.common.push(e);
    }
    this.commonText = JSON.stringify(this.common).slice(1, -1);
    this.head = `{"k":"s","t":${tick},"tm":${Math.round(g.time * 1000)},"s":[`;
    this.vehicles = `,"v":${JSON.stringify(vehicleRows(g, sent, full))}`;
    // (The points: left out of a player's snapshot while they are as he was last sent them.)
    this.points = JSON.stringify(pointRows(g));
    this.tail = `,"m":${JSON.stringify(clockOf(g))}${sent ? `,"vf":${full ? 1 : 0}` : ''}`;
  }

  // One player's snapshot: his own row always, and every other row he is sent
  // that is not the same as the one he was last sent. memory.rows: what he was
  // last sent of each soldier (null: nothing yet, so every row goes).
  textFor(memory, me, ack) {
    const fresh = !memory.rows;
    const sentRows = (memory.rows ??= new Map());
    if (fresh) {
      memory.doing = new Map();
      memory.spent = new Map();
    }
    const out = [];
    const away = [];
    for (const r of this.rows) {
      const enemy = r.x.team !== me.team;
      if (enemy && this.sight && !this.sight.sends(me, r.x)) {
        // No longer sent: told once.
        if (sentRows.delete(r.id)) away.push(r.id);
        continue;
      }
      const text = enemy ? r.enemy : r.own;
      if (!fresh && r.x !== me && sentRows.get(r.id) === text) continue;
      sentRows.set(r.id, text);
      out.push(text);
    }
    // Soldiers gone from the battle: his browser is told to forget them too.
    for (const id of sentRows.keys())
      if (!this.ids.has(id)) {
        sentRows.delete(id);
        memory.spent.delete(id);
        away.push(id);
      }
    const doing = [this.doings.textFor(memory.doing, me, sentRows), this.doings.spentFor(memory.spent, me, sentRows), this.doings.hitsFor(me, sentRows, this.sees)].filter(Boolean).join(',');
    const hurt = this.hurt.get(me.id);
    const events = hurt ? [this.commonText, JSON.stringify(hurt).slice(1, -1)].filter(Boolean).join(',') : this.commonText;
    const points = fresh || memory.points !== this.points ? `,"p":${(memory.points = this.points)}` : '';
    return `${this.head}${out.join(',')}]${fresh ? '' : ',"sd":1'}${away.length ? `,"h":[${away.join(',')}]` : ''}${doing ? `,"d":[${doing}]` : ''}${this.vehicles}${points}${this.tail},"e":[${events}],"a":${ack | 0}}`;
  }
}

// Who each player could know about. Nothing here rolls the battle's dice or
// writes to anything its rules read: it only looks (the collision world's rays
// count their own queries, which the rules never read back).
export class Sight {
  constructor(game) {
    this.g = game;
    this.views = new Map(); // a player's soldier -> { pairs: Map(enemy -> pair), alive }
    this.firedAt = new Map(); // soldier id -> battle time he last fired or threw
    this.killedBy = new Map(); // soldier id -> { by: killer's id, t }
    this.cursor = 0;
    this.rays = 0;
    this.hit = new RayHit();
    this.stamp = 0;
    this.eyes = new WeakMap(); // a player's soldier -> { stamp, list } (where he may look from, this step)
    this.marks = new WeakMap(); // a soldier -> { stamp, list } (where he may be seen, this step)
  }

  // Shots and deaths from the snapshot's events.
  note(events) {
    const now = this.g.time;
    for (const e of events) {
      if (e[0] === 'f' && e[1]) this.firedAt.set(e[1], now);
      else if (e[0] === 'd') this.killedBy.set(e[1], { by: e[2], t: now });
    }
  }

  _pair(view, e) {
    let p = view.pairs.get(e);
    if (!p) view.pairs.set(e, (p = { checked: -1e9, seenUntil: -1e9, sent: false, eAlive: e.alive, sticky: false }));
    return p;
  }

  // Each step: new players, players back in after dying (both checked
  // afresh, at once), and as many due lines as the rays allow, in turn.
  step(soldiers) {
    const g = this.g;
    const now = g.time;
    this.stamp++;
    const live = new Set(soldiers);
    for (const s of this.views.keys()) if (!live.has(s)) this.views.delete(s);
    for (const s of soldiers) {
      let view = this.views.get(s);
      if (!view) this.views.set(s, (view = { pairs: new Map(), alive: s.alive }));
      else if (s.alive && !view.alive) view.pairs.clear(); // (back in: starts afresh)
      view.alive = s.alive;
      if (s.alive && !view.pairs.size) for (const e of g.soldiers) if (e.team !== s.team && !this._needsNoLook(s, e, now)) this._look(s, this._pair(view, e), e);
    }
    // The due lines, in turn round every (player, enemy) pair, until the step's rays run out.
    const list = g.soldiers;
    const n = soldiers.length * list.length;
    if (!n) return;
    const startRays = this.rays;
    for (let k = 0; k < n && this.rays - startRays < RAY_BUDGET; k++) {
      const i = this.cursor++ % n;
      const s = soldiers[Math.floor(i / list.length)];
      const e = list[i % list.length];
      if (!s.alive || e.team === s.team) continue;
      const view = this.views.get(s);
      const p = this._pair(view, e);
      if (now - p.checked < 1 / CHECKS_PER_SECOND || this._needsNoLook(s, e, now)) continue;
      this._look(s, p, e);
    }
    this.cursor %= n;
  }

  // Sent anyway, whatever the line (no rays spent on him).
  _needsNoLook(s, e, now) {
    if (e.vehicle) return true;
    const a = s.body,
      b = e.body;
    if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2 < NEAR * NEAR) return true;
    if (now - (this.firedAt.get(e.id) ?? -1e9) <= HEARD_FOR) return true;
    const mark = this.g.spotting?.marks.get(e);
    if (mark && mark.team === s.team && mark.until > now) return true;
    const kb = this.killedBy.get(s.id);
    return !!kb && kb.by === e.id && now - kb.t <= KILLER_FOR;
  }

  // Is the enemy e sent to the player s, now? (Once a snapshot, for each.)
  sends(s, e) {
    const now = this.g.time;
    const view = this.views.get(s);
    if (!view) return true; // (not looked for yet: sent)
    const p = this._pair(view, e);
    // Dead while he was being sent: sent on, until he is back in.
    if (p.eAlive && !e.alive) p.sticky = p.sent;
    if (e.alive) p.sticky = false;
    p.eAlive = e.alive;
    let yes = this._needsNoLook(s, e, now) || (!e.alive && p.sticky);
    // A dead player keeps what he was sent (and the cheap reasons above).
    if (!yes && !s.alive) yes = p.sent;
    else if (!yes) yes = p.seenUntil > now || now - p.checked > STALE;
    p.sent = yes;
    return yes;
  }

  // Is there a clear line from s to the enemy e, this moment?
  inSight(s, e) {
    const view = s.alive && this.views.get(s);
    return !!view && this._look(s, this._pair(view, e), e);
  }

  // The lines from where s may look to where e may be: clear, and he is seen.
  _look(s, p, e) {
    const now = this.g.time;
    p.checked = now;
    const eyes = this._eyes(s);
    const marks = this._marks(e);
    for (const a of eyes)
      for (const b of marks)
        if (this._clear(a, b)) {
          p.seenUntil = now + SEEN_FOR;
          return true;
        }
    // Head and chest hidden: his shoulders, either side of them as the player
    // sees him (a man showing only a shoulder round a corner is still there).
    const a = eyes[0];
    const b = e.body;
    const dx = b.x - a.x,
      dz = b.z - a.z;
    const d = Math.hypot(dx, dz) || 1;
    const st = Math.max(0, Math.min(2, Math.round(b.stance) || 0));
    for (const side of [SHOULDER_OUT, -SHOULDER_OUT]) {
      _p.x = b.x - (dz / d) * side;
      _p.y = b.y + SHOULDER[st];
      _p.z = b.z + (dx / d) * side;
      if (this._clear(a, _p)) {
        p.seenUntil = now + SEEN_FOR;
        return true;
      }
    }
    return false;
  }

  // Where a player may look from: his eye, and where it will be in AHEAD
  // seconds at his present speed. In a vehicle: his seat's eye, and above it.
  _eyes(s) {
    let c = this.eyes.get(s);
    if (c?.stamp === this.stamp) return c.list;
    const list = [];
    const v = s.vehicle;
    if (v) {
      const p = v.seatPos ? v.seatPos(Math.max(0, s.seat), _v) : null;
      const at = p ? { x: p.x, y: p.y, z: p.z } : { x: s.body.x, y: s.body.y + 1.6, z: s.body.z };
      list.push(at);
      const vel = v.body?.velocity;
      if (vel && (vel.x * vel.x + vel.z * vel.z) * AHEAD * AHEAD > 0.25 * 0.25) list.push({ x: at.x + vel.x * AHEAD, y: at.y + (vel.y || 0) * AHEAD, z: at.z + vel.z * AHEAD });
      const m = v.body?.position || at;
      list.push({ x: m.x, y: m.y + VEHICLE_VIEW_UP, z: m.z });
    } else {
      const b = s.body;
      const at = b.eyePosition({ x: 0, y: 0, z: 0 });
      list.push(at);
      if ((b.vx * b.vx + b.vz * b.vz) * AHEAD * AHEAD > 0.25 * 0.25) list.push({ x: at.x + b.vx * AHEAD, y: at.y, z: at.z + b.vz * AHEAD });
    }
    this.eyes.set(s, { stamp: this.stamp, list });
    return list;
  }

  // Where an enemy may be seen: his head and his chest, and both where they
  // will be in AHEAD seconds at his present speed.
  _marks(e) {
    let c = this.marks.get(e);
    if (c?.stamp === this.stamp) return c.list;
    const b = e.body;
    const head = b.eyePosition({ x: 0, y: 0, z: 0 });
    head.y += 0.08;
    const st = Math.max(0, Math.min(2, Math.round(b.stance) || 0));
    const chest = { x: (b.x + head.x) / 2, y: b.y + CHEST[st], z: (b.z + head.z) / 2 };
    const list = [head, chest];
    if ((b.vx * b.vx + b.vz * b.vz) * AHEAD * AHEAD > 0.25 * 0.25) {
      const dx = b.vx * AHEAD,
        dz = b.vz * AHEAD;
      list.push({ x: head.x + dx, y: head.y, z: head.z + dz }, { x: chest.x + dx, y: chest.y, z: chest.z + dz });
    }
    this.marks.set(e, { stamp: this.stamp, list });
    return list;
  }

  // Nothing solid from a to b: the ground and whatever blocks the bots' sight
  // (walls, trunks, banks; ai/tactics.js), but not leaves or hedges, which the
  // game treats as cover to see through, and not vehicles, which move (and a
  // player looks out of his own).
  _clear(a, b) {
    const coll = this.g.world.collision;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.5) return true;
    const ux = dx / len,
      uy = dy / len,
      uz = dz / len;
    let from = 0,
      ignore = null;
    for (let k = 0; k < 4; k++) {
      this.rays++;
      const left = len - 0.3 - from;
      if (left <= 0) return true;
      if (!coll.raycast(a.x + ux * from, a.y + uy * from, a.z + uz * from, ux, uy, uz, left, this.hit, FLAG_SIGHT, true, ignore)) return true;
      const box = this.hit.box;
      if (!box || !box.owner?.occupants) return false;
      from += this.hit.t + 0.01;
      ignore = box;
    }
    return true;
  }
}

const _v = new THREE.Vector3();
const _p = { x: 0, y: 0, z: 0 };
