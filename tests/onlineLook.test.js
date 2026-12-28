// How the other soldiers of an online battle are drawn between what the server
// sends: one who is killed lets go of the one gun they had and falls the way they
// were running, a mouse thrown half way round is drawn as a turn, and nobody runs
// on the spot when the connection stops for a moment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scene } from '../tools/doing_check.mjs';
import { spinLag } from '../src/game/soldierView.js';
import { Shown } from '../src/net/shown.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

test('killed while running: one gun, seen to fall when they do, and they fall on', async () => {
  const s = await scene();
  const cli = s.able.cli,
    puppet = cli.online.puppets.get(s.baker.id);
  s.held = ['forward', 'sprint'];
  s.run(1.2);
  const going = Math.hypot(puppet.body.vx, puppet.body.vz);
  assert.ok(going > 3, `running (${going.toFixed(1)} m/s)`);
  const had = new Set(cli.pickups.list.map((d) => d.id));
  s.baker.die({ kind: 'bullet' });
  let fell = null,
    early = 0;
  s.run(0.5, () => {
    const lies = cli.pickups.list.some((d) => !had.has(d.id) && !(d.since > cli.pickups.shownAt));
    if (puppet.alive) early += lies;
    else fell ??= { v: Math.hypot(puppet.body.vx, puppet.body.vz), dropped: puppet.gunDropped, lies };
  });
  assert.ok(fell, 'seen to fall');
  assert.ok(fell.dropped, 'the gun is out of their hands');
  assert.ok(fell.lies, 'and on the ground');
  assert.ok(early <= 3, `it lay there ${early} steps before they fell`);
  assert.ok(fell.v > 0.8 * going, `falls on at ${fell.v.toFixed(1)} of ${going.toFixed(1)} m/s`);
  // (And whole again when they are back.)
  s.put(s.baker, s.at.x, s.at.z);
  s.held = [];
  s.run(0.5);
  assert.equal(puppet.alive, true);
  assert.equal(puppet.gunDropped, false);
});

test('killed while no word came: they fall on where they are seen, not dragged back', async () => {
  const s = await scene();
  const p = s.able.cli.online.puppets.get(s.baker.id),
    go = s.boxes.get('A');
  let kept = null;
  s.boxes.set('A', (m) => (kept ? kept.push(m) : go(m)));
  s.held = ['forward', 'sprint'];
  s.run(1.2);
  const vx = p.body.vx,
    vz = p.body.vz,
    going = Math.hypot(vx, vz);
  assert.ok(going > 3, `running (${going.toFixed(1)} m/s)`);
  kept = [];
  s.run(0.02);
  s.baker.die({ kind: 'bullet' });
  s.run(0.38);
  const late = kept;
  kept = null;
  late.forEach(go);
  let fell = 0,
    steps = 0,
    back = 0,
    x = 0,
    z = 0;
  s.run(0.6, () => {
    // (The page draws every second step or so: still going a few steps on.)
    if (!p.alive && steps < 5) fell = steps++ ? Math.min(fell, Math.hypot(p.body.vx, p.body.vz)) : Math.hypot(p.body.vx, p.body.vz);
    if (!p.alive && steps > 1) back += Math.max(0, -((p.body.x - x) * vx + (p.body.z - z) * vz) / going);
    x = p.body.x;
    z = p.body.z;
  });
  assert.ok(fell > 0.8 * going, `falls on at ${fell.toFixed(1)} of ${going.toFixed(1)} m/s`);
  assert.ok(back < 0.05, `dragged back ${(back * 100).toFixed(0)} cm`);
  // (Back in, they are where the server has them.)
  s.held = [];
  s.put(s.baker, s.at.x, s.at.z);
  s.run(0.8);
  const off = Math.hypot(p.body.x - s.baker.body.x, p.body.z - s.baker.body.z);
  assert.ok(p.alive && off < 0.03, `${(off * 100).toFixed(0)} cm off`);
});

test('a mouse thrown round is drawn as a turn, a common turn as it is', () => {
  const v = { stepY: 0, stepX: 0, stepZ: 0 },
    b = { x: 0, z: 0, yaw: 3 };
  spinLag(v, b, 1 / 60, true);
  // A computer's soldier turns 5 radians a second at most.
  for (let i = 0; i < 30; i++) (b.yaw -= 5 / 60), assert.equal(spinLag(v, b, 1 / 60, true), 0);
  let was = b.yaw,
    n = 0;
  b.yaw += 2.4;
  for (; n < 60; n++) {
    const y = b.yaw + spinLag(v, b, 1 / 60, true);
    const d = Math.abs(wrap(y - was));
    assert.ok(d < 0.25, `turned ${((d * 180) / Math.PI).toFixed(0)} degrees in one picture`);
    was = y;
    if (y === b.yaw) break;
  }
  assert.ok(n < 18, `there in ${n} pictures`);
  // Put somewhere else: there at once.
  (b.yaw += 2), (b.x += 5);
  assert.equal(spinLag(v, b, 1 / 60, true), 0);
});

test('no word from the server: nobody runs on the spot', () => {
  const shown = new Shown(),
    body = {},
    snaps = [0, 1, 2, 3, 4, 5].map((i) => ({ time: i / 30, row: { x: i / 6, y: 0, z: 0 } }));
  let still = 0;
  for (let i = 0; i < 60; i++) {
    const at = shown.at(snaps, 1 / 60),
      was = body.x;
    shown.place(body, at.a.row, at.b.row, at);
    if (i > 2 && Math.abs(body.x - was) < 0.005) {
      still++;
      assert.equal(body.vx, 0);
    } else if (i > 2 && i < 8) assert.ok(body.vx > 4);
  }
  assert.ok(still > 20);
});
