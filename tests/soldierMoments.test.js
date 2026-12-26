// Soldiers on foot: moments that looked wrong in recorded battles, played again
// one by one. Each of these failed before it was put right (the figure in
// brackets is what it was then).
import test from 'node:test';
import assert from 'node:assert/strict';
import { B } from '../src/actors/soldierRig.js';
import { bodySurface } from '../tools/bodySurface.mjs';
import { check, deepest, handOff, kindOf, man } from '../tools/pose_check.mjs';

const STAND = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, onGround: true, yaw: 0, aimPitch: 0, aimYawOffset: 0, aiming: false, alive: true };
const CROUCH = { ...STAND, stance: 1, stanceBlend: 1 };
const LIE = { ...STAND, stance: 2, stanceBlend: 2 };
const DEG = 180 / Math.PI;
const play = (m, st, frames) => {
  for (let i = 0; i < frames; i++) m.update(1 / 60, typeof st === 'function' ? st(i) : st);
};
// What of the gun is deepest in the ground (cm), and what it is.
const inGround = (o, S, floor) => {
  const d = deepest({ m: o.m, S }, {}, floor);
  return [d.ground * 100, d.under];
};

test('no hand is turned right round against its forearm', () => {
  for (const id of ['mp34', 'svt40', 'gewehr43', 'm1919a6', 'mp40'])
    for (const state of ['lie aim', 'lie aim crawl', 'lie aim down 35', 'lie aim up a slope', 'lying, takes aim', 'lying, lowers it']) {
      const c = check(id, state, { men: [0] });
      const over = Math.max(c.bad['left forearm twisted'] || 0, c.bad['right forearm twisted'] || 0);
      assert.ok(over < 3, `${id}, ${state}: a hand turned ${over.toFixed(0)} degrees too far (up to 30)`);
    }
});

test('the legs of a machine gun stand on the ground, uphill, downhill and across', () => {
  for (const id of ['m1919a6', 'ptrd41', 'bar_m1918a2', 'mg42', 'dp28']) {
    const o = man(id, 0, { surface: false });
    const S = bodySurface(o.m);
    for (const [ax, az] of [[0, 0], [0.12, 0], [0, 0.12], [0, -0.12]]) {
      const g = (x, z) => ax * x + az * z;
      o.m.setGround(g);
      play(o.m, { ...LIE, aiming: true }, 60);
      const [d, what] = inGround(o, S, g);
      if (/bipod/.test(what)) assert.ok(d < 1, `${id}, ground ${ax} ${az}: ${what} by ${d.toFixed(1)} cm (2.4)`);
    }
    o.m.dispose();
  }
});

test('crawling, the butt of a long gun is not dragged through the ground', () => {
  for (const id of ['ptrd41', 'bar_m1918a2']) {
    const o = man(id, 0, { surface: false });
    const S = bodySurface(o.m);
    for (const [ax, az] of [[0, 0], [0.07, 0], [0, -0.07]]) {
      const g = (x, z) => ax * x + az * z;
      o.m.setGround(g);
      const crawl = { ...LIE, speed: 0.6, localVelZ: -0.6 };
      play(o.m, crawl, 60);
      for (let i = 0; i < 100; i++) {
        o.m.update(1 / 60, crawl);
        if (i % 4) continue;
        const [d, what] = inGround(o, S, g);
        assert.ok(d < 0.8, `${id}, ground ${ax} ${az}: ${what} by ${d.toFixed(1)} cm (2.4)`);
      }
    }
    o.m.dispose();
  }
});

test('a launcher loaded crouched keeps its mouth off the ground, and the next rocket too, lying', () => {
  for (const id of ['panzerschreck', 'bazooka_m1a1']) {
    const o = man(id, 0, { surface: false });
    const S = bodySurface(o.m);
    for (const [name, st] of [['crouched', { ...CROUCH, aiming: true }], ['crouched, uphill', { ...CROUCH, aiming: true }], ['lying', { ...LIE, aiming: true }]]) {
      const g = name.endsWith('uphill') ? (x, z) => -0.1 * z - 0.05 * x : () => 0;
      o.m.setGround(g);
      play(o.m, st, 60);
      for (let i = 0; i <= 200; i++) {
        o.m.update(1 / 60, { ...st, action: 'reload', actionT: i / 200 });
        if (i % 5) continue;
        const [d, what] = inGround(o, S, g);
        assert.ok(d < 3.5, `${id}, ${name}, reload at ${i / 200}: ${what} by ${d.toFixed(1)} cm (10)`);
      }
    }
    o.m.dispose();
  }
});

// (What others see of a man can begin in the middle of a bandage, and he can
// break one off to fight.)
test('a weapon goes to his back and comes back from it, never in one frame', () => {
  for (const id of ['svt40', 'gewehr43', 'mp40', 'm1_garand']) {
    const { m } = man(id, 0, { surface: false });
    const G = m.arms.G;
    let q = null,
      p = null;
    const step = (st, what) => {
      m.update(1 / 60, st);
      if (q) {
        const turn = G.q.angleTo(q) * DEG,
          far = G.p.distanceTo(p) * 100;
        assert.ok(turn < 25 && far < 14, `${id}, ${what}: his weapon turned ${turn.toFixed(0)} degrees and went ${far.toFixed(0)} cm in a frame (112 and 72)`);
      }
      q = G.q.clone();
      p = G.p.clone();
    };
    for (let i = 0; i < 60; i++) step({ ...CROUCH, aiming: true }, 'aiming');
    for (let i = 0; i < 60; i++) step({ ...CROUCH, action: 'bandage', actionT: 0.21 + i / 200 }, 'a bandage half begun');
    for (let i = 0; i < 60; i++) step(CROUCH, 'a bandage broken off');
    for (let i = 0; i < 90; i++) step({ ...CROUCH, aiming: true, action: 'reload', actionT: i / 120 }, 'a reload');
    for (let i = 0; i < 90; i++) step({ ...CROUCH, aiming: true, action: 'bandage', actionT: i / 200 }, 'a bandage begun in the middle of a reload');
    for (let i = 0; i < 60; i++) step(CROUCH, 'a bandage broken off again');
    // (And the hand is on it again soon.)
    assert.ok(handOff({ m }) < 0.01, `${id}: his left hand is ${(handOff({ m }) * 100).toFixed(0)} cm off it a second later`);
    m.dispose();
  }
});

test('killed and up again with another weapon, both hands are on it at once', () => {
  for (const id of ['gewehr43', 'kar98k', 'bazooka_m1a1']) {
    const o = man(id, 0, { surface: false }),
      { m } = o;
    play(m, CROUCH, 60);
    play(m, (i) => ({ alive: false, deathT: i / 60, hitDir: { x: 1, z: 0 } }), 90);
    m.root.position.set(40, 0, 40);
    m.setWeapon(man(id, 0, { surface: false }).m.gun, kindOf(id));
    for (let i = 0; i < 20; i++) {
      m.update(1 / 60, STAND);
      assert.ok(handOff(o) < 0.01, `${id}, frame ${i}: his left hand is ${(handOff(o) * 100).toFixed(0)} cm off it (up to 18)`);
    }
    m.dispose();
  }
});

test('crawling behind a machine gun as he aims it, his left hand is on it', () => {
  const o = man('m1919a6', 0, { surface: false });
  play(o.m, { ...LIE, speed: 0.6, localVelZ: -0.6 }, 90);
  play(o.m, { ...LIE, aiming: true, speed: 0.5, localVelX: 0.3, localVelZ: -0.4 }, 60);
  for (let i = 0; i < 60; i++) {
    o.m.update(1 / 60, { ...LIE, aiming: true, speed: 0.5, localVelX: 0.3, localVelZ: -0.4 });
    assert.ok(handOff(o) < 0.02, `${(handOff(o) * 100).toFixed(0)} cm off it (11)`);
  }
  o.m.dispose();
});

test('lying over the edge of a stair or a landing his hips are not in it', () => {
  const T = 0.7; // (as steep as stairs are)
  const SHAPES = {
    'the top of the stairs': (u) => (u < 0 ? T * u : 0),
    'the foot of the stairs': (u) => (u > 0 ? T * u : 0),
    'a landing': (u) => (u < 0 ? T * u : u > 1 ? T * (u - 1) : 0),
    'one step down': (u) => (u < 0 ? -0.19 : 0),
  };
  const { m } = man('kar98k', 0, { surface: false });
  for (const [name, f] of Object.entries(SHAPES))
    for (const aiming of [false, true])
      for (let a = 0; a < 2 * Math.PI - 0.1; a += Math.PI / 4)
        for (let s = -1.2; s < 1.25; s += 0.3) {
          const g = (x, z) => f(s - Math.cos(a) * z + Math.sin(a) * x) - f(s);
          m.setGround(g);
          m.anim.lay = false;
          play(m, { ...LIE, aiming }, 40);
          for (const h of m.getHitboxes([])) {
            if (h.part !== 'pelvis') continue;
            const deep = 100 * Math.max(g(h.ax, h.az) - h.ay + h.r, g(h.bx, h.bz) - h.by + h.r);
            assert.ok(deep < 6, `${name}, ${(a * DEG).toFixed(0)} degrees, ${s.toFixed(1)} m: his hips ${deep.toFixed(0)} cm in it (18)`);
          }
        }
  m.dispose();
});

test('going down to lie on a slope with his weapon slung, it neither goes through his hips nor jumps', () => {
  const { m, S } = man('m1_garand', 0);
  const G = m.arms.G;
  for (const [ax, az] of [[0, 0], [0.1, 0.05], [-0.1, 0.1]]) {
    m.setGround((x, z) => ax * x + az * z);
    play(m, (i) => ({ ...CROUCH, yaw: 0, action: 'bandage', actionT: 0.2 + i / 400 }), 100);
    let p = null,
      v = 0;
    for (let i = 0; i < 60; i++) {
      const u = i / 45;
      m.update(1 / 60, { ...LIE, stance: 2, stanceBlend: 1 + Math.min(1, u) ** 2 * (3 - 2 * Math.min(1, u)), action: 'bandage', actionT: 0.45 + i / 400 });
      const d = deepest({ m, S }, {}, () => -99);
      if (/hips|thigh/.test(d.where)) assert.ok(d.body < 0.055, `frame ${i}: ${d.where} by ${(d.body * 100).toFixed(1)} cm (8.5)`);
      if (p) {
        const w = G.p.distanceTo(p) * 100;
        if (i > 2) assert.ok(w - v < 4, `frame ${i}: it leapt ${(w - v).toFixed(1)} cm`);
        v = w;
      }
      p = G.p.clone();
    }
  }
  m.dispose();
});

test('going down and up again his chest does not turn at once, and his right knee stays out of the ground', () => {
  for (const id of ['svt40', 'panzerschreck', 'm1919a6']) {
    const { m } = man(id, 0, { surface: false });
    for (const [from, to] of [[2, 1], [1, 2]])
      for (const aiming of [false, true]) {
        const at = (s) => ({ ...STAND, stance: Math.round(s), stanceBlend: s, aiming });
        play(m, at(from), 90);
        let q = null,
          was = 0;
        for (let i = 0; i < 70; i++) {
          const u = Math.min(1, i / 45); // (as long as the game takes over it)
          m.update(1 / 60, at(from + (to - from) * u * u * (3 - 2 * u)));
          const c = m.mp.q[B.chest];
          if (q) {
            const turn = c.angleTo(q) * DEG;
            if (i > 2) assert.ok(turn - was < 0.6, `${id}, ${from} to ${to}, frame ${i}: his chest turned ${(turn - was).toFixed(1)} degrees at once (1.1)`);
            was = turn;
          }
          q = c.clone();
          const knee = 7 - 100 * m.mp.p[B.shinR].y;
          assert.ok(knee < 5, `${id}, ${from} to ${to}, frame ${i}: his knee ${knee.toFixed(0)} cm too low (6.4)`);
        }
      }
    m.dispose();
  }
});
