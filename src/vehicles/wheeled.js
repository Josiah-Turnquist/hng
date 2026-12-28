// Wheeled vehicles (jeeps and field cars): engine with a real torque curve, a
// manual gearbox shifted for you (with the slow shifts of the period), brakes,
// and tires with a Pacejka-style grip curve that depends on the ground (dry road,
// grass, mud, sand...).
import * as THREE from 'three';
import { Vehicle, ROLL_CG, upperSide } from './vehicle.js';

// Cars and trucks turn tighter and grip harder sideways than the real ones, for
// gameplay, but less than bikes do (vehicle.js TURN_CIRCLE 0.55, TURN_GRIP
// 1.9): a turning circle 0.68 of the real one, 1.55 times the sideways grip.
const TURN_CIRCLE = 0.68;
const TURN_GRIP = 1.55;
import { clamp, approach } from '../core/math.js';

const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _left = new THREE.Vector3();
const _wr = new THREE.Vector3();
const _q = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);

// Simplified Pacejka "magic formula": normalized tire force for a slip value.
export function magic(x, B, C, E) {
  const bx = B * x;
  return Math.sin(C * Math.atan(bx - E * (bx - Math.atan(bx))));
}

export class WheeledVehicle extends Vehicle {
  constructor(game, def, model, x, z, yaw) {
    // (Gameplay: the weight sits lower than the real one, ROLL_CG in vehicle.js.)
    def = { ...def, cg: [def.cg[0], def.cg[1] * ROLL_CG, def.cg[2]] };
    super(game, def, model, x, z, yaw);
    const r = def.wheelRadius;
    const hw = def.track / 2;
    const hb = def.wheelbase / 2;
    const parts = model.parts || {};
    const s = def.suspension;
    const driveFront = def.driven === 'all' || def.driven === 'front';
    const driveRear = def.driven === 'all' || def.driven === 'rear';
    for (const [name, fx, fz, front] of [
      ['wheelFL', -hw, -hb, true],
      ['wheelFR', hw, -hb, true],
      ['wheelRL', -hw, hb, false],
      ['wheelRR', hw, hb, false],
    ]) {
      const p = parts[name]?.position;
      const w = this.addWheel({
        pos: p ? [p.x, p.y, p.z] : [fx, r, fz],
        radius: r,
        k: s.k,
        c: s.c,
        side: fx < 0 ? -1 : 1,
        steer: front ? 1 : 0,
        driven: front ? driveFront : driveRear,
        part: parts[name] || null,
      });
      w.front = front;
    }
    this.finishSuspension();
    // Rotating parts (engine flywheel, wheels) that the engine has to spin up.
    this.wheelInertia = 4 * 0.6 * def.wheelMass * r * r;

    // Hull collision spheres around the body (relative to the center of mass).
    const [W, , L] = def.dims;
    const [cx, cy, cz] = def.cg;
    for (const sx of [-1, 1])
      for (const sz of [-1, -0.33, 0.33, 1]) {
        const ex = sx * (W / 2 - 0.25) - cx;
        const ez = sz * (L / 2 - 0.25) - cz;
        this.samples.push({ p: new THREE.Vector3(ex, 0.5 - cy, ez), r: 0.25 });
        this.samples.push({ p: new THREE.Vector3(ex * 0.95, 1.0 - cy, ez * 0.95), r: 0.3 });
      }
    // The tires as drawn, a little smaller than the wheels that carry it on some:
    // drawn that much lower, to stand on the ground, and turning that much quicker.
    this.tireR = Math.min(r, model.meta?.wheelRadius || r);
    this.wheelSpin = 0;
    this.clutchSlip = 0;
    this.setupArmor();
    this.setupProxies();
  }

  _drive(dt) {
    const d = this.def;
    const b = this.body;
    const inp = this.input;
    // Steering: rate-limited, and drivers use less lock at speed. Let go, the
    // wheel spins back to the middle (caster) quicker than it is turned.
    const speedK = 1 / (1 + Math.abs(this.speed) / 12);
    const want = inp.steer * speedK;
    const back = Math.abs(want) < Math.abs(this.steer) || want * this.steer < 0;
    this.steer = approach(this.steer, want, dt * (back ? 6 : 2.4));

    // Engine and gearbox.
    const groundSpeed = this.wheelSpin * d.wheelRadius;
    const ratio = this._engineRpm(groundSpeed, d.wheelRadius, inp.throttle, dt);
    const broken = this.modules.transmission <= 0;
    let engineTorque = broken ? 0 : this._engineTorque(inp.throttle);
    // Off the throttle in gear the engine holds the vehicle back.
    let engineBrake = 0;
    if (inp.throttle < 0.05 && ratio !== 0 && !broken && this.engineOn) {
      const over = clamp((this.rpm - d.engine.idle * 1.3) / 600, 0, 1);
      engineBrake = -0.14 * torqueMax(d) * over * Math.sign(groundSpeed || this.speed || 1) * Math.sign(ratio);
    }
    const wheelTorque = (engineTorque + engineBrake) * ratio * d.efficiency;
    // Part of the force goes into spinning up the engine and wheels.
    const rotMass = (d.engine.inertia * ratio * ratio + this.wheelInertia) / (d.wheelRadius * d.wheelRadius);
    const share = d.mass / (d.mass + rotMass);
    const driven = this.wheels.filter((w) => w.driven).length;
    // (With the gameplay gain on the push: see ACCEL_GAIN in vehicle.js.)
    const push = this._gain((wheelTorque * share) / d.wheelRadius) * d.wheelRadius;
    // Four-wheel drive with no center differential (the transfer case locks the
    // axles together): the axle with the weight on it, and so the grip, takes
    // the torque. Each axle shares its part equally between its wheels.
    let fzF = 0,
      fzR = 0,
      nF = 0,
      nR = 0;
    for (const w of this.wheels)
      if (w.driven) {
        if (w.front) (fzF += Math.max(0, w.fz)), nF++;
        else (fzR += Math.max(0, w.fz)), nR++;
      }
    const axle = (w) => (!nF || !nR ? 1 : fzF + fzR > 0 ? (w.front ? fzF : fzR) / (fzF + fzR) : 0.5);
    const torqueOf = (w) => (w.driven && driven ? (push * axle(w)) / (w.front ? nF : nR) : 0);
    this.load = clamp(Math.abs(engineTorque) / torqueMax(d), 0, 1);

    _fwd.set(0, 0, -1).applyQuaternion(b.quaternion);
    // Front wheel angle: tighter than the real lock gives (gameplay, see
    // TURN_CIRCLE), as far as the tires can follow: at speed, past about 0.7 of
    // their grip, more lock would only scrub them and the turn would fade.
    const real = this.steer * d.steerMax;
    let mu = 0,
      nMu = 0;
    for (const w of this.wheels)
      if (w.onGround) {
        mu += this.surfaceAt(w).mu;
        nMu++;
      }
    mu = nMu ? mu / nMu : 0.7;
    const sat = Math.atan((d.wheelbase * 0.8 * mu * TURN_GRIP * 9.81) / Math.max(this.speed * this.speed, 0.1)) + 0.05;
    const a = -Math.sign(real) * Math.min(Math.atan(Math.tan(Math.abs(real)) / TURN_CIRCLE), sat);
    let slipSum = 0;
    let spinSum = 0;
    let n = 0;
    for (const w of this.wheels) {
      // Ackermann steering: the inner front wheel turns more.
      let steerAngle = 0;
      if (w.steer) {
        if (Math.abs(a) > 1e-4) {
          const R = d.wheelbase / Math.tan(Math.abs(a));
          const inner = (a > 0 && w.side < 0) || (a < 0 && w.side > 0);
          steerAngle = Math.sign(a) * Math.atan(d.wheelbase / (R + (inner ? -1 : 1) * (d.track / 2)));
        }
      }
      w.steerAngle = steerAngle;
      if (!w.onGround || w.fz <= 0) {
        w.slip = 0;
        // (Off the ground it turns on at the speed it had: a driven wheel with the
        // others on its shaft, quicker with the gas down, the rest running down slowly.)
        const on = w.driven ? (this.wheelSpin || 0) + (torqueOf(w) / w.radius) * 0.002 : w.spin * (1 - 0.3 * dt);
        w.spin = approach(w.spin, on, dt * 40);
        continue;
      }
      // Wheel heading on the ground plane.
      _q.setFromAxisAngle(Y, steerAngle);
      const wf = _v.copy(_fwd).applyQuaternion(_q);
      wf.addScaledVector(w.normal, -wf.dot(w.normal)).normalize();
      const wr = _wr.crossVectors(wf, w.normal).normalize();
      const p = w.contactNow;
      b.pointVelocity(p, _vel);
      const vLong = _vel.dot(wf);
      const vLat = _vel.dot(wr);
      const surf = this.surfaceAt(w);
      const mu = surf.mu * (this.waterDepth > 0.3 ? 0.75 : 1);
      const Fz = Math.min(w.fz, w.load * 3);
      const maxF = mu * Fz;
      const maxFy = maxF * TURN_GRIP; // (sideways: gameplay grip, see vehicle.js)

      // Along the wheel: drive torque, brakes and rolling resistance.
      const perWheel = torqueOf(w);
      let fx = w.driven ? perWheel / w.radius : 0;
      let brake = inp.brake * d.brakeForce * (w.front ? 0.3 : 0.2);
      if (inp.handbrake && !w.front) brake = Math.max(brake, d.brakeForce * 0.35);
      // Stopped with no input: the driver (or the parking brake) holds it still.
      if (inp.throttle < 0.05 && Math.abs(this.speed) < 0.5) brake = Math.max(brake, d.brakeForce * 0.25);
      const stopF = (Math.abs(vLong) * d.mass) / dt / 4; // force that would stop this corner this step
      fx -= Math.sign(vLong) * Math.min(brake, stopF);
      fx -= Math.sign(vLong) * Math.min(stopF, surf.roll * Fz);
      // Across the wheel: slip angle through the tire curve. Old bias-ply tires
      // peak at about 10 degrees of slip and hold most of their grip beyond it.
      const slipAngle = Math.atan2(vLat, Math.abs(vLong) + 0.8);
      let fy = -maxFy * magic(slipAngle, 9, 1.9, 0.95);
      if (Math.abs(vLong) < 2) {
        // At walking pace the slip angle is meaningless: plain sideways friction.
        const lowF = clamp((-vLat * d.mass) / dt / 4 * 0.5, -maxFy, maxFy);
        const t = Math.abs(vLong) / 2;
        fy = lowF * (1 - t) + fy * t;
      }
      // Friction circle (an ellipse with the extra sideways grip): drive/brake
      // and cornering share the same grip.
      const e = Math.hypot(fx / maxF, fy / maxFy);
      let slip = 0;
      if (e > 1) {
        slip = 1 - 1 / e;
        fx /= e;
        fy /= e;
      }
      w.slip = slip;
      slipSum += slip;
      b.applyForce(_v.copy(wf).multiplyScalar(fx).addScaledVector(wr, fy), p);
      // Wheel speed: rolling, plus wheelspin or lock-up when grip runs out.
      let spin = vLong / w.radius;
      if (slip > 0.05 && w.driven && Math.abs(perWheel) > 1) spin += Math.sign(perWheel) * slip * 12;
      if (brake > maxF * 1.1 && slip > 0.2) spin *= 0.2; // locked wheel
      w.spin = spin;
      if (w.driven) {
        spinSum += spin;
        n++;
      }
    }
    this.wheelSpin = n ? spinSum / n : this.speed / d.wheelRadius;
    this.slipping = slipSum / Math.max(1, this.wheels.length);
    this._shift(dt);
  }

  // Online, a puppet (vehicle.js followPose): the wheels roll with its speed and
  // the front ones steer into the turn it makes (Ackermann, as _drive), and the
  // steering wheel turns with them.
  _followParts(dt, moved) {
    super._followParts(dt, moved);
    const d = this.def;
    const u = this.followSpeed;
    // The front wheels' angle for the turn (+ = left), held when too slow to tell.
    if (Math.abs(u) > 0.5) {
      // (Plus what the tires give away to slip in a turn: est. 0.04 rad a g.)
      const want = clamp(Math.atan((d.wheelbase * this.yawRate) / u) + (0.04 * u * this.yawRate) / 9.81, -1, 1);
      this._followSteer = approach(this._followSteer || 0, want, 2 * dt);
    } else if (!this.occupants[0]) this._followSteer = approach(this._followSteer || 0, 0, dt);
    const a = this._followSteer || 0;
    // The driver's wheel: the lock that gives it (the inverse of _drive's).
    const real = Math.atan(Math.tan(Math.abs(a)) * TURN_CIRCLE);
    this.steer = clamp((-Math.sign(a) * real) / (d.steerMax || 0.6), -1, 1);
    // How fast it slides to its left. (The speed it is worked out from is a tenth
    // of a second old: it still points the way the car did then.)
    _left.set(-1, 0, 0).applyQuaternion(this.body.quaternion);
    const left = this.body.velocity.dot(_left) + 0.1 * u * this.yawRate;
    for (const w of this.wheels) {
      let steerAngle = 0;
      if (w.steer && Math.abs(a) > 1e-4) {
        const R = d.wheelbase / Math.tan(Math.abs(a));
        const inner = (a > 0 && w.side < 0) || (a < 0 && w.side > 0);
        steerAngle = Math.sign(a) * Math.atan(d.wheelbase / (R + (inner ? -1 : 1) * (d.track / 2)));
      }
      w.steerAngle = steerAngle;
      // (In a turn the outer wheels roll further than the inner ones.)
      // (And a steered one goes by all it has of the way the car goes, sideways too.)
      const on = u + this.yawRate * w.model.x;
      w.spin = (on * Math.cos(steerAngle) + (left - this.yawRate * (w.model.z - this.cg.z)) * Math.sin(steerAngle)) / w.radius;
    }
    this.wheelSpin = u / d.wheelRadius;
  }

  syncModel(dt = 0) {
    if (super.syncModel() === false) return;
    for (const w of this.wheels) {
      if (!w.part) continue;
      w.angle += (w.spin * dt * w.radius) / this.tireR;
      // Suspension travel moves the wheel up and down relative to the body.
      const travel = w.compression - w.droop;
      w.part.position.set(w.model.x, w.model.y + clamp(travel, -w.droop, w.bump + 0.05) - (w.radius - this.tireR), w.model.z);
      w.part.rotation.set(-w.angle, w.steerAngle, 0, 'YXZ');
    }
    const sw = this.model.parts?.steeringWheel;
    // (About its own column, and only as far as a man's hands go round without letting go.)
    if (sw) sw.quaternion.setFromAxisAngle(_col.fromArray(this.model.meta?.steeringAxis || UP_Z), -this.steer * WHEEL_LOCK);
    if (this.def.id === 'opel_blitz') this._doors(dt);
    this.model.root.updateMatrixWorld(true);
    this.updateArmor();
  }

  // The cab of a lorry that goes over: its men are thrown out by the door that is
  // up (tumble.js), which flies open and falls shut when it stands again. And
  // whoever climbs in or out of it opens his own (mount.js: swings, how long yet, s).
  _doors(dt) {
    const root = this.model.root,
      q = root.quaternion,
      up = 1 - 2 * (q.x * q.x + q.z * q.z);
    if (!this.ajar) {
      if (up > 0.5 && !this.swings) return;
      this.ajar = [0, 0];
      root.updateMatrixWorld(true);
      this.flung = upperSide(root);
    }
    let open = 0;
    for (const s of [-1, 1]) {
      const i = s < 0 ? 0 : 1,
        opens = this.swings?.[i] > 0,
        want = opens || (up < 0.8 && this.flung !== -s) ? DOOR : 0;
      if (opens) this.swings[i] -= dt;
      this.ajar[i] += clamp(want - this.ajar[i], -DOOR_FAST * dt, DOOR_FAST * dt);
      this.model.parts[s < 0 ? 'doorFL' : 'doorFR'].rotation.y = s * this.ajar[i];
      open += this.ajar[i];
    }
    if (up > 0.8 && !open) this.ajar = this.swings = null;
  }
}
const DOOR = 1.7, // how far a door stands open (rad),
  DOOR_FAST = 14; // and how fast it goes there (rad/s)

// How far the drawn steering wheel turns at full lock (rad).
export const WHEEL_LOCK = 1.05;
const _col = new THREE.Vector3(),
  UP_Z = [0, 0, 1];

function torqueMax(d) {
  return d._tmax || (d._tmax = Math.max(...d.engine.torque.map((p) => p[1])));
}
