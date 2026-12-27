// Men sit in and ride on every vehicle like people: nobody through the floor,
// the seat, the wheel or the next man, feet on something, hands holding
// something (measured by tools/seat_check.mjs, which measures far more of them;
// the pictures are debug/seats.html).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride, RIDES, DRIVES, GUNS } from '../tools/seatScene.mjs';
import { Look, checkRide, crew, faults, total } from '../tools/seat_check.mjs';
import { FINE } from '../tools/seatShape.mjs';
import { deepest, wrist } from '../tools/pose_check.mjs';
import { bodySurface } from '../tools/bodySurface.mjs';
import { B } from '../src/actors/soldierRig.js';
import { CAR_SEATS } from '../src/vehicles/carSeats.js';
import { VehicleController } from '../src/game/vehicleControl.js';

FINE.h = 0.014;
const ARMY = ['US', 'GE', 'SU'];

// Just above what was reached (cm).
const WORST = 4,
  PER_MAN = 6,
  ALL = 65;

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

// How far before the camera anything of his own head and helmet reaches (m).
const NEAR = 0.1; // (as src/game/game.js sets the camera)
function ownHead(m, cam) {
  const way = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion),
    v = new THREE.Vector3();
  let far = -9;
  m.root.traverse((o) => {
    const P = o.geometry?.attributes;
    if (!P?.skinIndex) return;
    for (let k = 0; k < P.position.count; k++) {
      if (P.skinIndex.getX(k) !== B.head || P.skinWeight.getX(k) < 0.9) continue;
      m.mp.point(B.head, v.fromBufferAttribute(P.position, k), v).applyMatrix4(m.root.matrixWorld);
      far = Math.max(far, v.sub(cam.position).dot(way));
    }
  });
  assert.ok(far > -9, 'there is a head to look at');
  return far;
}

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
      // (Nothing nearer than NEAR is drawn: his helmet and his face end before that.)
      const far = ownHead(s.model, cam);
      assert.ok(far < NEAR - 0.01, `${id} seat ${seat}: his own head ${(far * 100).toFixed(0)} cm before the camera`);
      const h = s.model.mp.point(B.head, new THREE.Vector3(0, 1.648, 0), new THREE.Vector3()).applyMatrix4(s.model.root.matrixWorld);
      assert.ok(cam.position.distanceTo(h) < (id === 'opel_blitz' ? 0.23 : 0.14), `${id} seat ${seat}: he looks from where his eyes are`);
    }
  }
});

test('bandaging himself in a car he keeps his elbows in, out of the next man and of its side', () => {
  for (const [id, army] of [['gaz67', 'GE'], ['gaz67', 'US'], ['willys_mb', 'GE'], ['opel_blitz', 'US']]) {
    const ride = new Ride(id, crew(army, id === 'opel_blitz' ? 6 : 4));
    ride.run(0.6).run(0.6, 0, 0, { draw: true });
    const men = ride.men.filter(Boolean);
    for (const s of men) s.action = 'bandage';
    for (let t = 0; t < 3.3; t += 1 / 30) {
      for (const s of men) s.actionT = t;
      ride.draw(1 / 30);
      if (Math.round(t * 30) % 6) continue;
      for (const f of faults(new Look(ride))) if (/^(upperArm|forearm)R in/.test(f.what) && /in man|in vehicle/.test(f.kind)) assert.ok(f.cm < 5, `${id} seat ${f.seat}, ${t.toFixed(1)} s: ${f.what} ${f.cm.toFixed(1)} cm`);
    }
  }
});

test('in the cab of the lorry no gun reaches through its roof over bumps, the longest least', () => {
  const men = crew('SU', 14).map((m, i) => (i < 2 || i === 3 || i === 9 ? { ...m, gun: i === 1 ? 'ptrd41' : m.gun } : null));
  const f = checkRide('opel_blitz', men, { drives: [DRIVES[1]] }).filter((x) => x.kind === 'gun out of roof');
  assert.deepEqual(f.map((x) => `seat ${x.seat} ${x.cm.toFixed(0)} cm`), []);
});

test('over bumps the driver of a car does not go into the hand of the man behind him', () => {
  for (const [id, army, gun, cls] of [['willys_mb', 'GE', 'mp40', 'recon'], ['gaz67', 'US', 'm1_garand', 'infantry']]) {
    const all = crew(army, 4);
    all[0] = { ...all[0], gun, cls };
    for (const f of checkRide(id, all, { drives: [DRIVES[1]] })) if (f.kind === 'in man') assert.ok(f.cm < 2, `${id}: ${f.what} ${f.cm.toFixed(1)} cm`);
  }
});

test('a gun on a rider\'s back lies on his pack, not in it', () => {
  // (Only his body was looked at, not the pack on it: guns lay up to 8 cm in it.)
  let all = 0,
    n = 0;
  for (const [id, army, guns] of [['bicycle', 'SU', ['mosin_9130', 'svt40']], ['wla', 'US', ['m1_garand', 'thompson_m1a1']], ['m72_sidecar', 'SU', ['dp28', 'mosin_9130']]])
    for (const gun of guns) {
      const r = new Ride(id, new Ride(id, []).v.seats.map(() => ({ army, cls: 'infantry', gun })));
      r.run(1).run(0.3, 0, 0, { draw: true });
      r.men.forEach((s, i) => {
        const d = {};
        deepest({ m: s.model, S: bodySurface(s.model) }, d, () => -99);
        assert.ok(d.body < 0.05, `${id} seat ${i}, ${gun}: ${(d.body * 100).toFixed(1)} cm in his ${d.where}`);
        all += Math.max(0, d.body - 0.025) * 100;
        n++;
      });
    }
  assert.ok(all / n < 0.3, `${(all / n).toFixed(2)} cm too deep, a man`);
});

test('launchers and submachine guns rest clear of the shins and forearms of those who have them', () => {
  // (4.8 cm in the shin behind the jeep's driver, 3.2 cm in the lorry driver's forearm, 3.3 in the sidecar.)
  for (const [id, seat, army, gun] of [['willys_mb', 2, 'GE', 'panzerschreck'], ['opel_blitz', 0, 'US', 'thompson_m1a1'], ['wla_sidecar', 1, 'US', 'bazooka_m1a1']]) {
    const men = Array.from({ length: seat + 1 }, (_, i) => (i === seat ? { army, cls: 'paratrooper', gun } : null));
    for (const f of checkRide(id, men)) if (f.kind.startsWith('gun')) assert.ok(f.cm < 2.5, `${id} seat ${seat}, ${f.state}: ${f.kind}: ${f.what} ${f.cm.toFixed(1)} cm (${gun})`);
  }
});

test('a motorcycle rider puts his foot down round the engine, not through it', () => {
  // (Straight from the peg to the ground his shin went 6.4 cm through it, and his
  // thigh stood 6 cm in it as he waited.)
  for (const id of ['wla', 'r75', 'm72'])
    for (const side of [-1, 1]) {
      const r = new Ride(id, [{ army: 'US', cls: 'infantry', gun: 'm1_garand' }]);
      r.run(2, 1).run(0.3, 0, 0, { draw: true });
      let down = 0;
      Object.defineProperty(r.v, 'footDown', { get: () => down, set() {} });
      for (let i = 0; i < 90; i++) {
        down = i < 45 ? side : 0;
        r.draw(1 / 60);
        if (i % 2) continue;
        for (const f of faults(new Look(r), 0)) if (f.kind === 'in vehicle' && /thigh|shin|foot/.test(f.what)) assert.ok(f.cm < 4.2, `${id}, ${side < 0 ? 'left' : 'right'} foot, frame ${i}: ${f.what} ${f.cm.toFixed(1)} cm`);
      }
    }
});

test('in a turn a rider\'s gun on his back does not swing into the man behind him or beside him', () => {
  // (Two and a half to four centimeters into a hand or a thigh.)
  for (const [id, army, shift] of [['r75_sidecar', 'GE', 2], ['r75_sidecar', 'SU', 1], ['m72_sidecar', 'SU', 6]]) {
    const men = crew(army, 3, shift);
    for (const f of checkRide(id, men, { drives: [DRIVES[0]] })) assert.ok(f.seat || f.kind !== 'gun in man' || f.cm < 1.3, `${id}, ${men[0].gun}, ${f.state}: ${f.what} ${f.cm.toFixed(1)} cm`);
  }
});

test('no gun goes out through the floor of a car', () => {
  // (The end of a Panzerschreck hung out half a meter under the GAZ-67.)
  for (const id of ['willys_mb', 'kubelwagen', 'gaz67'])
    for (const [army, gun] of [['GE', 'panzerschreck'], ['US', 'bazooka_m1a1'], ['GE', 'panzerfaust60'], ['SU', 'svt40']]) {
      const men = Array.from({ length: 4 }, (_, i) => (i ? { army, cls: 'infantry', gun } : null));
      const f = checkRide(id, men, { drives: [{ from: 0, looks: DRIVES[0].looks.slice(0, 1) }] }).find((x) => x.kind === 'gun under floor');
      assert.ok(!f, `${id} seat ${f?.seat}, ${gun}: ${f?.cm.toFixed(0)} cm under it`);
    }
});

test('a sidecar gunner holds a grip that is there, and neither wrist is bent too far', () => {
  // (The WLA's left hand lay on the corner of the ammunition box, its wrist bent 86
  // degrees; the M-72's right hand closed on the air beside the butt.)
  const p = new THREE.Vector3();
  for (const [id, army] of [['wla_sidecar', 'US'], ['r75_sidecar', 'GE'], ['m72_sidecar', 'SU']]) {
    const r = new Ride(id, [{ army }, { army }]);
    r.run(1).run(0.2, 0, 0, { draw: true });
    const m = r.men[1].model;
    for (const [f, h] of [[B.forearmL, B.handL], [B.forearmR, B.handR]]) assert.ok(wrist(m.mp, f, h).bend < 76, `${id}: a wrist bent ${wrist(m.mp, f, h).bend.toFixed(0)} degrees`);
    const { anchors, parts } = r.v.model;
    for (const grip of id === 'wla_sidecar' ? ['mgGripL', 'mgGripR'] : ['mgGripR']) {
      // (Something of the gun under where his hand closes, for his lower fingers.)
      let under = 0;
      r.v.model.root.updateMatrixWorld(true);
      const inv = r.v.model.root.matrixWorld.clone().invert();
      parts.mg.traverse((o) => {
        const P = o.isMesh && o.geometry.attributes.position;
        for (let i = 0; P && i < P.count; i++) {
          p.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv).sub(anchors[grip]);
          if (Math.hypot(p.x, p.z) < 0.06 && p.y < -0.03) under++;
        }
      });
      assert.ok(under > 3, `${id}: nothing for his hand at ${grip}`);
    }
  }
});

test('the longest guns in the GAZ-67 and in the lorry are in nobody and in nothing', () => {
  // (A Panzerschreck 5 cm in the GAZ-67 over bumps, a rifle through the next man's
  // hand, the feet of a PTRD's bipod in the boards of the lorry.)
  for (const [id, seat, army, gun, cls] of [['gaz67', 2, 'GE', 'panzerschreck', 'paratrooper'], ['gaz67', 0, 'SU', 'avs36', 'recon'], ['gaz67', 0, 'GE', 'panzerschreck', 'paratrooper'], ['gaz67', 2, 'US', 'm1919a6', 'recon'], ['opel_blitz', 1, 'SU', 'ptrd41', 'paratrooper'], ['opel_blitz', 0, 'SU', 'ppsh41', 'recon']]) {
    const all = GUNS[army],
      n = id === 'gaz67' ? 4 : 2;
    const men = crew(army, n, (((all.indexOf(gun) - seat) % all.length) + all.length) % all.length);
    assert.equal(men[seat].gun, gun);
    men[seat].cls = cls;
    for (const f of checkRide(id, men)) if (f.kind.startsWith('gun') && (f.seat === seat || f.what.includes(`seat ${seat}'s`))) assert.ok(f.cm < 2, `${id} seat ${seat}, ${gun}, ${f.state}: ${f.kind} ${f.what} ${f.cm.toFixed(1)} cm`);
  }
});

test('a rifle on a motorcycle rider\'s back is not in his chest', () => {
  // (A Garand on the back of whoever rides a WLA was 4 cm in him, so all the way off it too.)
  for (const [id, army, gun] of [['wla', 'US', 'm1_garand'], ['wla', 'SU', 'svt40'], ['m72', 'SU', 'dp28']]) {
    const r = new Ride(id, [{ army, cls: 'infantry', gun }]);
    r.run(1).run(0.3, 0, 0, { draw: true });
    const m = r.men[0].model;
    const d = deepest({ m, S: bodySurface(m) }, {}, () => -99);
    assert.ok(d.body < 0.032, `${id} ${gun}: ${(d.body * 100).toFixed(1)} cm, ${d.where}`);
  }
});
