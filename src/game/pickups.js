// Weapons lying on the ground. A soldier killed drops his main weapon beside
// him, with what ammunition he had left in it and for it; anyone on foot can
// pick it up (the player with the use key), leaving the gun he carried in that
// slot in its place. Dropped weapons stay a couple of minutes.
//
// Online, the game server's list is the one that counts: it keeps this list
// for its battle and tells each browser (server/room.js, net/protocol.js
// pickupList), and a browser's list only mirrors it (net/online.js), so there
// nothing drops, goes or is scavenged by itself.
import { badgeValue } from './badges.js';
import { Weapon } from '../weapons/weapon.js';
import { rand } from '../core/math.js';

const LIFE = 120; // s a dropped weapon stays
const MAX = 60; // weapons lying about at once (the oldest go first)
const REACH = 1.7; // m from the soldier


export class Pickups {
  constructor(game) {
    this.game = game;
    this.list = []; // { id, w, x, y, z, yaw, t }
    this.changed = false; // (the list changed since the game server last told the browsers)
    this.onTake = null; // (s, d, slot): someone picked one up (the game server tells him)
    this.onScavenge = null; // (s, rounds): Scavenger took ammunition (the same)
  }

  // A weapon put down at (x, z).
  put(w, x, z, yaw = rand() * Math.PI * 2) {
    const y = this.game.world.hf.getHeight(x, z);
    const ids = (this.game.ids ??= { soldier: 0, vehicle: 0, pickup: 0 });
    const d = { id: ++ids.pickup, w, x, y, z, yaw, t: this.game.time };
    this.list.push(d);
    while (this.list.length > MAX) this.list.shift();
    this.changed = true;
    return d;
  }

  // Killed: his main weapon falls beside him; he gets a fresh one of his own
  // when he comes back. (A grenade he was cooking falls too: throwing.js.)
  dropFrom(s) {
    const w = s.weapons[0];
    if (!w || s.vehicle || this.game.online) return null;
    w.setTrigger(false);
    if (w.state === 'reloading') w.cancelReload();
    // (His own loadout gun, armed as his badges have it, even if he died holding one he picked up.)
    s.weapons[0] = s._arm?.(s.loadout?.[0], 0) || new Weapon(w.def);
    s.gunDropped = true;
    // (Another gun in his hands now: on the game server, everyone is told.)
    if (s.weapons[0].def.id !== w.def.id) this.game.rosterChanged = true;
    const a = rand() * Math.PI * 2,
      r = 0.4 + rand() * 0.4;
    return this.put(w, s.body.x + Math.cos(a) * r, s.body.z + Math.sin(a) * r);
  }

  // The nearest weapon within reach of a soldier on foot, or null.
  nearest(s) {
    if (s.vehicle || !s.alive) return null;
    const b = s.body;
    let best = null,
      bestD = REACH;
    for (const d of this.list) {
      const dist = Math.hypot(d.x - b.x, d.z - b.z);
      if (dist < bestD && Math.abs(d.y - b.y) < 1.5) {
        bestD = dist;
        best = d;
      }
    }
    return best ? { d: best, dist: bestD } : null;
  }

  // Which of the soldier's slots a weapon goes in.
  slotFor(w) {
    return { sidearm: 1, equipment: 2, closecombat: 5, binoculars: 6 }[w.def.slot] ?? 0;
  }

  // Pick it up: it goes in its slot, and what he had there is left in its place.
  take(s, d) {
    const i = this.list.indexOf(d);
    if (i < 0) return null;
    this.list.splice(i, 1);
    this.changed = true;
    const slot = this.slotFor(d.w);
    const old = s.weapons[slot];
    if (old) {
      old.setTrigger(false);
      if (old.state === 'reloading') old.cancelReload();
      this.put(old, d.x, d.z, d.yaw);
    }
    s.weapons[slot] = d.w;
    // (He reloads it as quickly as his own: Fast Reload is his, not the gun's.)
    d.w.reloadMul = badgeValue(s, 'fastReload', 1);
    // (Which one it was, so the game server and his browser can tell they agree: net/online.js.)
    d.w.fromPickup = d.id;
    s._updateLoad?.();
    // (Seen in his hands by everyone, on the game server.)
    this.game.rosterChanged = true;
    this.onTake?.(s, d, slot);
    return slot;
  }

  update() {
    if (this.game.online) return;
    const t = this.game.time;
    if (this.list.length && t - this.list[0].t > LIFE) {
      this.list = this.list.filter((d) => t - d.t <= LIFE);
      this.changed = true;
    }
    this._scavenge(this.game.player?.soldier);
    // (Each player in a battle on the game server.)
    for (const p of this.game.remotePlayers || []) this._scavenge(p.soldier);
  }

  // Scavenger (a combat badge, game/badges.js): walking past a fallen man's gun
  // the player takes part of a magazine for his own main weapon from it, once
  // per gun.
  _scavenge(s) {
    const share = badgeValue(s, 'scavenger', 0);
    if (!share || !s.alive || s.vehicle) return;
    const w = s.weapons[0];
    if (!w || w.def.type === 'grenade' || !w.def.capacity) return;
    for (const d of this.list) {
      if (d.scavenged || Math.hypot(d.x - s.body.x, d.z - s.body.z) > 2) continue;
      d.scavenged = true;
      const n = Math.ceil(w.def.capacity * share);
      if (!w.addRounds?.(n)) continue;
      if (s === this.game.player?.soldier) this.game.hud?.flash?.('Ammunition taken', 1.2);
      this.onScavenge?.(s, n);
    }
  }
}
