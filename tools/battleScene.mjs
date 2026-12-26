// Whole battles with every soldier's real model in them and no screen, for
// tools/battle_watch.mjs and tests/battleWatch.test.js. The rules are the game
// server's (src/server/battle.js); each man is posed every drawn frame by the
// browser's own updateSoldierView (src/game/soldierView.js), the vehicles put in
// place first, in the order Game.render has it.
//
//   const b = await offlineBattle({ seed, perSide, attackers, defenders });
//   const b = await onlineBattle({ ... , sending: 'all' | 'real' });
//   b.frame();                  // a sixtieth of a second
//   b.skip(seconds);            // offline: on without drawing
//   b.game                      // the battle whose soldiers are drawn: posed, with models
//   b.truth(s)                  // online: the server's own soldier for a drawn one (offline: s)
//   b.close();                  // Math.random as it was
//
// Online, a real battle room (src/server/room.js) runs, and what it sends one
// player goes through the browser's side of it (src/net/online.js), which poses
// everyone else as puppets. That player hurts nobody, cannot be hurt, and is put
// near the fighting every few seconds. sending 'all': the server sends him every
// soldier (so that all are measured); 'real': only those he could know about.
//
// A run repeats exactly: the battle has its own dice, and Math.random (which
// gives each man his habits) and the page's clock are stood in for here.
import * as THREE from 'three';
import { makeBattle } from '../src/server/battle.js';
import { BattleRoom } from '../src/server/room.js';
import { OnlineBattle } from '../src/net/online.js';
import { Shown } from '../src/net/shown.js';
import { RemoteInput } from '../src/net/protocol.js';
import { attachSoldierModel, updateSoldierView } from '../src/game/soldierView.js';
import { Soldier } from '../src/game/soldier.js';
import { PlayerController } from '../src/game/player.js';
import { DEFAULT_LOADOUT } from '../src/weapons/defs.js';
import { RNG } from '../src/core/math.js';

export const FRAME = 1 / 60;

function seeded(seed) {
  const real = Math.random,
    rng = new RNG(seed);
  Math.random = () => rng.next();
  return () => (Math.random = real);
}

// What a battle without a screen lacks and drawing its soldiers wants.
function forDrawing(g) {
  // (All at the middle level of detail: the bones move as they do close up, but
  // at the plainest his hands have no fingers.)
  g.world.quality = { soldierLodDistance: [0, 1e9] };
  g.camera ??= new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
  g.loop = { running: true };
  g.settings ??= { get: () => null };
}

const _cam = new THREE.Vector3(),
  _eye = new THREE.Vector3();
// One drawn frame: Game.render, less what is only light and sound. (Each man is
// looked at from 8 m off, so his gun is the one he has close up.)
function draw(g, dt) {
  // (Each vehicle seen from close by too: far off, its bars, pedals and wheels stand still.)
  const eye = g.camera.position;
  _eye.copy(eye);
  for (const v of g.vehicles) eye.copy(v.body.position), v.syncModel(dt);
  eye.copy(_eye);
  for (const s of g.soldiers) {
    if (s.hidden) continue; // (online, one the server does not send)
    if (!s.model) attachSoldierModel(g, s);
    _cam.set(s.body.x, s.body.y + 1.5, s.body.z + 8);
    updateSoldierView(g, s, dt, _cam, true);
    // (The gear he no longer carries comes off in a quiet moment: soldierWork.)
    if (s.model.behind >= 0) s.model.finish(s.model.behind);
  }
}

export async function offlineBattle({ seed = 1, perSide = 12, attackers = 'US', defenders = 'GE', vehicles = true } = {}) {
  const close = seeded(seed + 77);
  const g = await makeBattle({ seed, perSide, attackers, defenders, vehicles, minutes: 60 });
  forDrawing(g);
  return {
    kind: 'offline',
    game: g,
    truth: (s) => s,
    // On with the battle without drawing it (to where the fighting is).
    skip(seconds) {
      for (let i = 0; i < seconds * 120; i++) g.update(FRAME / 2);
    },
    frame() {
      // (Two steps a frame, as the browser's loop has it.)
      g.update(FRAME / 2);
      g.update(FRAME / 2);
      draw(g, FRAME);
    },
    close,
  };
}

export async function onlineBattle({ seed = 1, perSide = 12, attackers = 'US', defenders = 'GE', vehicles = true, sending = 'all' } = {}) {
  const close = seeded(seed + 77);
  let inbox = [],
    take = null;
  const room = new BattleRoom({ perSide, seed, attackers, defenders, vehicles, minutes: 60, difficulty: 'normal', sendAll: sending === 'all', clock: { now: () => 0 }, send: (_, text) => (take ? take(JSON.parse(text)) : inbox.push(JSON.parse(text))) });
  await room.ready;
  const cli = await makeBattle({ perSide: 1, seed, attackers, defenders, vehicles: false, minutes: 60 });
  const id = room.join('watcher', { userId: 'watcher', name: 'Watcher', faction: attackers, cls: 'infantry' });
  const mine = room.g.soldiers.find((s) => s.id === id);
  mine.damage = () => {};
  forDrawing(cli);
  cli.headless = false; // (a page: its vehicles are drawn whole, its soldiers have models)
  cli._guard = (who, fn) => fn(); // (but what goes wrong is not passed over)
  cli.soldiers.length = 0;
  const me = new Soldier(cli, { faction: attackers, cls: 'infantry', loadout: DEFAULT_LOADOUT[attackers].infantry, team: mine.team, name: 'Watcher', isPlayer: true, x: 0, z: 0 });
  me.isPlayer = true;
  cli.soldiers.push(me);
  cli.input = Object.assign(new RemoteInput(), { key: () => 'Space', lock() {}, unlock() {} });
  cli.player = new PlayerController(cli, me, { input: cli.input, view: false });
  cli.deploy = { t: 0, index: 0 };
  cli.mode.online = true;
  // (The page's clock is the battle's own here: updates come as evenly as they are sent.)
  let now = 0;
  const arrived = Shown.prototype.arrived;
  cli.online = new OnlineBattle(cli, { ws: { send() {}, close() {}, readyState: 1 }, welcome: { you: id }, inbox: [] });
  cli.online.shown.arrived = (time) => arrived.call(cli.online.shown, time, now);
  for (const m of inbox) cli.online._message(m);
  take = (m) => cli.online._message(m);
  const of = new Map();
  // Near the fighting: beside the man nearest to an enemy.
  const follow = () => {
    let best = null,
      near = 1e9;
    const up = room.g.soldiers.filter((s) => s.alive && s !== mine && !s.vehicle);
    for (const a of up)
      for (const b of up) {
        if (a.team !== mine.team || b.team === a.team) continue;
        const d = Math.hypot(a.body.x - b.body.x, a.body.z - b.body.z);
        if (d < near) (near = d), (best = a);
      }
    if (best) Object.assign(mine.body, { x: best.body.x + 1.5, y: best.body.y, z: best.body.z + 1.5, vx: 0, vy: 0, vz: 0 });
  };
  let n = 0;
  return {
    kind: sending === 'all' ? 'online' : 'online, as sent',
    game: cli,
    room,
    truth(s) {
      if (!of.has(s.id)) of.set(s.id, room.g.soldiers.find((x) => x.id === s.id) || null);
      return of.get(s.id);
    },
    frame() {
      now += FRAME;
      if (n++ % 300 === 120) follow();
      room._step();
      cli.update(FRAME);
      draw(cli, FRAME);
    },
    close() {
      room.close();
      close();
    },
  };
}
