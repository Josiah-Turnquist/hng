// The player's own view (weapons/viewmodel.js, actors/soldierFP.js): the hands
// are on what they work and never in the gun, the gun stays in the picture,
// and nothing leaps. The game's own ViewModel is run a 60th of a second at a
// time (tools/fp_scene.mjs) and measured as tools/fp_check.mjs does; that tool
// goes through every weapon and action, this only through a few.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ownArms } from '../tools/fp_scene.mjs';
import { lookAtWeapon } from '../tools/fp_check.mjs';
import { fineSleeveDrape } from '../src/actors/soldierDrape.js';

const own = await ownArms();
// What is wrong over some actions of a weapon: { kind: { over, worst, text } }.
// (own.play with only every other moment looked at would miss leaps: all are.)
function faults(id, acts) {
  const out = {};
  const seen = lookAtWeapon(
    own,
    id,
    (kind, text, x, f) => {
      const k = (out[kind] ||= { over: 0, worst: 0, text: '' });
      k.over += x;
      if (x > k.worst) (k.worst = x), (k.text = `${id}, ${f.at}: ${text}, ${x.toFixed(1)} over`);
    },
    { acts, picture: 12 },
  );
  out.seen = seen;
  return out;
}
// kind: [most for one moment, most a moment on average]
function within(f, limits) {
  for (const [kind, [worst, mean]] of Object.entries(limits)) {
    const k = f[kind];
    if (!k) continue;
    assert.ok(k.worst <= worst, `${kind}: ${k.text}`);
    assert.ok(k.over / f.seen <= mean, `${kind}: ${(k.over / f.seen).toFixed(2)} a moment, worst ${k.text}`);
  }
}

// (First: the swing of the walk runs on from one to the next.)
test('how the gun is drawn does not move where shots come from', () => {
  // Muzzle and line of fire at the end of each, as they were before the gun was
  // drawn any other way than it shoots.
  const want = {"kar98k":{"sprint":[[-0.317163,1.024774,-0.809679],[-0.465967,-0.494822,-0.733502]],"wall":[[0.170141,2.16682,-0.333453],[-0.004657,0.78433,-0.620326]],"aim":[[0,1.6,-0.78],[0,0,-1]],"reload":[[0.206332,1.666232,-0.844301],[0.020473,0.160061,-0.986895]]},"m1911a1":{"sprint":[[0.048278,1.269228,-0.315386],[-0.46569,-0.493326,-0.734685]],"reload":[[0.194718,1.513886,-0.520354],[0.015375,0.258337,-0.965933]]}};
  for (const [id, acts] of Object.entries(want))
    for (const [act, [m, b]] of Object.entries(acts)) {
      let last = null;
      own.play(id, (f) => f.look && f.what.match(/^(sprinting|at a wall|aiming|reloading, (magIn|boltClose))/) && (last = [own.vm.muzzleWorld.toArray(), own.vm.boreWorld.toArray()]), [act]);
      assert.ok(new THREE.Vector3(...last[0]).distanceTo(new THREE.Vector3(...m)) < 1e-4, `${id} ${act}: the muzzle at ${last[0].map((x) => x.toFixed(5))}`);
      assert.ok(new THREE.Vector3(...last[1]).distanceTo(new THREE.Vector3(...b)) < 1e-4, `${id} ${act}: the line of fire ${last[1].map((x) => x.toFixed(5))}`);
    }
});

test('working the bolt, the hand is round its handle and out of the way of the view', () => {
  within(faults('kar98k', ['aimedBolt']), { inside: [12, 0.8], 'off part': [4, 0.1], picture: [2, 0.1], leap: [2.5, 0.2] });
});

test('changing a magazine, the hand is on it; the slide and the cocking handle too', () => {
  within(faults('mp40', ['reload']), { inside: [12, 0.5], 'off part': [15, 0.2], picture: [0, 0], leap: [2, 0.2] });
  within(faults('m1911a1', ['reload']), { inside: [8, 0.3], 'off part': [15, 0.2], picture: [0, 0], leap: [2, 0.2] });
});

test('what goes into the gun is seen going in, a hand on it, and at no other time', () => {
  for (const [id, step, part, inside] of [
    ['kar98k', 'clip', 'clip', 10],
    ['bazooka_m1a1', 'load', 'rocket', 6],
    ['nagant_m1895', 'round', 'round', 6],
    ['m1917_revolver', 'moonIn', 'moon', 6],
  ]) {
    within(faults(id, ['reload']), { inside: [inside, 1], 'off part': [8, 0.1], picture: [4, 0.1], leap: [2.5, 0.3], nothing: [0, 0] });
    let shown = 0;
    own.play(id, (f) => {
      const L = own.vm.gun.loose;
      const p = L.items[part] || own.vm.gun.parts[part];
      if (f.step === step && L.root.visible && p.visible) shown++;
      // (The empty strip and the last round are still seen as the bolt closes.)
      if (!f.step && f.what.startsWith('aiming')) assert.ok(!L.root.visible, `${id}, ${f.what}: loose rounds are seen`);
    }, ['reload', 'aim']);
    assert.ok(shown > 5, `${id}: the ${part} seen in ${shown} moments of ${step}`);
  }
});

test('the hand of a machine gunner is seen on the cocking handle and on the barrel, and does not let go of a part between two steps', () => {
  within(faults('mg42', ['reload']), { inside: [14, 0.5], 'off part': [4, 0.1], picture: [2, 0.1], leap: [2.5, 0.2] });
  within(faults('dp28', ['reload']), { 'off part': [12, 0.1] });
});

test('the shield of a Panzerschreck does not come over the picture as he starts to run', () => {
  within(faults('panzerschreck', ['sprint']), { picture: [5, 0.1] });
});

test('running and close to a wall the gun stays in the picture, clear of the wall', () => {
  const f = faults('kar98k', ['sprint', 'wall']);
  within(f, { inside: [5, 0.3], picture: [0, 0], 'at a wall': [0, 0], leap: [1.5, 0.1] });
});

test('a grenade is carried in one hand, the fingers round it and not in it', () => {
  within(faults('mk2_grenade', ['hold']), { inside: [1, 0.2], leap: [0, 0] });
  // (The left hand is down, out of the picture.)
  const L = own.vm.fpArms.bones[8].position.clone().sub(own.cam.position);
  assert.ok(-L.y / -L.z > 0.6, `the left hand at ${L.toArray().map((x) => x.toFixed(2))}`);
});

test('the folds of his own sleeves are small and close together, not lumps', () => {
  for (const seed of [1, 2, 5, 9, 14])
    for (const side of [-1, 1]) {
      const d = fineSleeveDrape({ side, seed, elbow: 0.306, end: 0.555 });
      let most = 0,
        folds = 0;
      for (let a = -Math.PI; a < Math.PI; a += 0.2) {
        let up = false,
          low = 0,
          high = 0;
        for (let s = 0.03; s < 0.49; s += 0.001) {
          const h = d.at(s, a);
          most = Math.max(most, h);
          // (A fold: up at least 1 mm from the hollow before it, and down again.)
          if (h > high) high = h;
          if (h < low) low = h;
          if (!up && h > low + 0.001) (up = true), (high = h), folds++;
          if (up && h < high - 0.001) (up = false), (low = h);
        }
      }
      assert.ok(most > 0.002 && most < 0.0062, `seed ${seed}: ${(most * 1000).toFixed(1)} mm`);
      assert.ok(folds / 32 > 3, `seed ${seed}: ${(folds / 32).toFixed(1)} folds down the arm`);
    }
});

test('no wrist of his own that he sees is bent further than a wrist goes', () => {
  own.zeroed = true;
  for (const [id, acts] of [['mg42', ['reload']], ['knife_m3', ['hold', 'melee', 'sprint']], ['spade_ge', ['melee']], ['bazooka_m1a1', ['reload']], ['p38', ['aim']], ['mk2_grenade', ['throw']]]) within(faults(id, acts), { wrist: [12, 0.1] });
  own.zeroed = false;
});
