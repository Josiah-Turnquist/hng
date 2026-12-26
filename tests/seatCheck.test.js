// Men sit in and ride on every vehicle like people: nobody through the floor,
// the seat, the wheel or the next man, feet on something, hands holding
// something (measured by tools/seat_check.mjs, which measures far more of them;
// the pictures are debug/seats.html).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride, RIDES, DRIVES } from '../tools/seatScene.mjs';
import { checkRide, crew, total } from '../tools/seat_check.mjs';
import { FINE } from '../tools/seatShape.mjs';
import { CAR_SEATS } from '../src/vehicles/carSeats.js';
import { VehicleController } from '../src/game/vehicleControl.js';

FINE.h = 0.014;
const ARMY = ['US', 'GE', 'SU'];

// Just above what was reached (cm).
const WORST = 5.5,
  PER_MAN = 8.5,
  ALL = 115;

test('every seat of every vehicle, still, driving, turning and on bumps', () => {
  let all = 0;
  RIDES.forEach((id, i) => {
    // (On the lorry's benches, where all sit alike, two men a side.)
    const men = crew(ARMY[i % 3], new Ride(id, []).v.seats.length, i % 2).map((m, k) => (k > 3 && k !== 8 && k !== 9 ? null : m));
    const n = men.filter(Boolean).length;
    const list = checkRide(id, men);
    const cm = total(list);
    all += cm;
    list.sort((a, b) => b.cm - a.cm);
    const f = list[0];
    if (f) assert.ok(f.cm < WORST, `${id} seat ${f.seat}, ${f.state}: ${f.kind}: ${f.what} ${f.cm.toFixed(1)} cm (${f.man.gun})`);
    assert.ok(cm / n < PER_MAN, `${id}: ${(cm / n).toFixed(1)} cm of faults a man`);
  });
  assert.ok(all < ALL, `${all.toFixed(0)} cm in all`);
});

test('launchers, machine guns and tall rifles stay out of everybody, the car and its roof', () => {
  const cm = (id, guns, seats) => {
    const n = new Ride(id, []).v.seats.length;
    const men = Array.from({ length: n }, (_, i) => (seats.includes(i) ? { army: ARMY[i % 3], cls: 'infantry', gun: guns[i % guns.length] } : null));
    const f = checkRide(id, men, { drives: [DRIVES[0]] }).filter((x) => x.kind.startsWith('gun'));
    return Math.max(0, ...f.map((x) => x.cm));
  };
  const TUBES = ['panzerschreck', 'bazooka_m1a1', 'panzerfaust60'];
  for (const id of ['willys_mb', 'gaz67', 'kubelwagen', 'opel_blitz']) {
    const seats = id === 'opel_blitz' ? [0, 1, 2, 3, 4, 8, 9] : [0, 1, 2, 3];
    assert.ok(cm(id, TUBES, seats) < 5.5, `${id}, launchers`);
    assert.ok(cm(id, ['mosin_9130', 'dp28', 'svt40', 'mg42'], seats) < 5.5, `${id}, long guns`);
  }
  for (const id of ['r75_sidecar', 'm72_sidecar', 'wla_sidecar']) assert.ok(cm(id, TUBES, [0, 1, 2]) < 7, `${id}, launchers`);
});

test('the drawn man stays by the seat the game has him in, and pitches and rolls with the car', () => {
  for (const id of Object.keys(CAR_SEATS)) {
    const n = CAR_SEATS[id].seats.length;
    const r = new Ride(id, crew('US', n));
    r.run(0.5, 0, 0, { draw: true });
    const p = new THREE.Vector3();
    r.men.forEach((s, i) => {
      const d = r.v.seatPos(i, p, 'hip').distanceTo(s.model.root.position);
      assert.ok(d < 0.2, `${id} seat ${i}: drawn ${(d * 100).toFixed(0)} cm from the game's seat`);
    });
    r.v.body.quaternion.setFromEuler(new THREE.Euler(0.2, 0.7, 0.15, 'YXZ'));
    r.draw();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(r.v.body.quaternion);
    for (const s of r.men) assert.ok(new THREE.Vector3(0, 1, 0).applyQuaternion(s.model.root.quaternion).dot(up) > 0.999);
    // Out of it he stands upright again.
    const s = r.men[1];
    r.v.exit(s);
    for (let i = 0; i < 16; i++) r.draw(); // (it takes him 0.45 s)
    assert.ok(new THREE.Vector3(0, 1, 0).applyQuaternion(s.model.root.quaternion).y > 0.9999);
  }
});

test('the driver keeps hold of the wheel from lock to lock, and aims at nothing', () => {
  for (const id of Object.keys(CAR_SEATS)) {
    const r = new Ride(id, crew('GE', 1));
    const [s] = r.men;
    s.aiming = true;
    r.draw(1);
    const hub = r.v.model.anchors.steeringHub,
      a = new THREE.Vector3();
    for (const steer of [-1, -0.4, 0, 0.7, 1]) {
      r.v.steer = steer;
      for (let i = 0; i < 3; i++) r.draw();
      assert.ok(s.model.anim.sm.aim < 0.01, 'a seated man was posed as aiming');
      for (const z of s.model.getHitboxes([])) {
        if (!z.part.startsWith('hand')) continue;
        r.v.model.root.worldToLocal(a.set((z.ax + z.bx) / 2, (z.ay + z.by) / 2, (z.az + z.bz) / 2)).sub(hub);
        const d = a.length();
        assert.ok(Math.abs(d - CAR_SEATS[id].wheel) < 0.06, `${id}: ${z.part} ${d.toFixed(2)} m from the middle of the wheel at ${steer}`);
      }
    }
  }
});

test('first person in a car: the camera is clear of his own head, whichever way he looks', () => {
  for (const [id, seat] of [['willys_mb', 0], ['gaz67', 1], ['opel_blitz', 4], ['opel_blitz', 10], ['r75_sidecar', 2], ['bicycle', 0]]) {
    const men = [];
    men[seat] = { army: 'US', cls: 'infantry', gun: null };
    const r = new Ride(id, Array.from({ length: seat + 1 }, (_, i) => men[i] || null));
    const s = r.men[seat];
    const cam = new THREE.PerspectiveCamera(70, 1.8, 0.05, 100);
    r.game.world.shadows.updateFrustums = () => {};
    const c = new VehicleController({ game: r.game, soldier: s, camera: cam, baseFov: 70, input: {} });
    r.draw();
    c.entered(r.v);
    c.view = 'first';
    if (id === 'opel_blitz') {
      // Down the side of a lorry he starts out looking across it.
      c.render(1 / 60);
      const x = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).x;
      assert.ok(seat < 8 ? x > 0.99 : x < -0.99, 'looks across the lorry');
    }
    const turn = c.look.yaw;
    for (const yaw of [0, -1.2, 1.2, 2]) {
      c.look.yaw = turn + yaw;
      for (let i = 0; i < 3; i++) {
        c.render(1 / 60);
        r.draw();
      }
      const h = s.model.getHitboxes([]).find((z) => z.part === 'head');
      const d = cam.position.distanceTo(new THREE.Vector3((h.ax + h.bx) / 2, (h.ay + h.by) / 2, (h.az + h.bz) / 2));
      assert.ok(d > h.r + 0.08 && d < 0.4, `${id} seat ${seat}: the camera ${(d * 100).toFixed(0)} cm from the middle of his head`);
    }
  }
});
