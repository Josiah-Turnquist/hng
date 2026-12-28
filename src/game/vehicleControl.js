// The player inside a vehicle: driving, the tank gunner's sight and gun, the bow
// machine gun, passenger seats, and the cameras for each.
//
// Controls (like the original game; the default keys, all of which can be
// changed in Settings > Controls > Keys): W/S throttle and brake/reverse, A/D
// steer, Space handbrake (wheeled) or coaxial MG (tanks), left mouse fire, hold
// right mouse (or `) for the gunner's sight, mouse wheel sets the sight range, 1/2
// choose the shell, V switches camera, F1-F4 change seat, F gets out. On bicycles
// and motorcycles: Shift pedals hard (bicycle), Space is the rear brake, and the
// sidecar gunner lays his machine gun with the mouse.
import * as THREE from 'three';
import { approach, clamp, damp, DEG, wrapAngle } from '../core/math.js';
import { FLAG_SIGHT, RayHit } from '../physics/collision.js';
import { seatTurn } from '../vehicles/carSeats.js';
import { B } from '../actors/soldierRig.js';

const BASE_SENS = 0.0022;
const NATURAL_FOV = 31.6;
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _v3 = new THREE.Vector3();
const _qh = new THREE.Quaternion();
const _e2 = new THREE.Euler(0, 0, 0, 'YXZ');
const _hit = new RayHit();
// The camera this far from the middle of his head, the way he looks: where his
// drawn eyes are (m). His face and helmet are all nearer than what the camera
// starts to draw (0.1 m on, game.js), so they are never in the way.
export const CLEAR = 0.1,
  BOW = 0.22; // (and so much further ahead looking straight down)
// On the lorry's benches his gun stands right before his face: there he looks out past it.
export const PAST_GUN = 0.224;
const OVER_GUN = 0.2; // (and so much further looking down)
const OVER_PAN = 0.12; // (m: a DP's gunner lifts his head so far to see along it)
const HEAD_MIDDLE = new THREE.Vector3(0, 1.648, 0); // (level with his eyes, in the space his model is made in)

export class VehicleController {
  constructor(player) {
    this.player = player;
    this.game = player.game;
    this.input = player.input;
    this.camera = player.camera;
    this.view = 'third';
    this.orbit = { yaw: 0, pitch: -0.12, dist: 8 };
    this.look = { yaw: 0, pitch: 0 };
    this.sight = false;
    this.drive = 0;
    this.steer = 0;
    this.handbrake = false;
    this.wantFire = false;
    this.exitRequested = false;
    this.switchTo = -1;
    this.shake = 0;
    this.camDist = 8;
    this._heading = null; // the vehicle's heading at the last frame (third-person camera)
    this.aimPoint = new THREE.Vector3();
    this.gunPoint = new THREE.Vector3();
  }

  get soldier() {
    return this.player.soldier;
  }

  get vehicle() {
    return this.soldier.vehicle;
  }

  get role() {
    const v = this.vehicle;
    return v ? v.seats[this.soldier.seat]?.role || 'passenger' : null;
  }

  // Called when the player gets in.
  entered(v) {
    const f = v.forward;
    this.orbit.yaw = Math.atan2(-f.x, -f.z);
    this.orbit.pitch = -0.12;
    this.orbit.dist = v.def.kind === 'tracked' ? 9 : v.isBike ? (v.pedal ? 4 : 4.8) : 6;
    this.camDist = this.orbit.dist;
    this.idleLook = 0;
    this._heading = null;
    this._eyeLocal = null;
    this._headT = null;
    this._facing(v);
    this.view = 'third';
    this.sight = false;
    this.aimToggled = false;
    if (v.aim) {
      v.aim.yaw = this.orbit.yaw + v.turretYaw;
      v.aim.pitch = 0;
      v.layRange = null;
    }
  }

  // Where he looks as he sits down: ahead, or across the lorry from a bench down
  // its side.
  _facing(v) {
    this.look.yaw = seatTurn(v, this.soldier.seat);
    // On a bike he looks down the road over the lamp and front fender.
    this.look.pitch = v.isBike ? -0.36 : 0;
    this._eyeLocal = null;
  }

  frameInput(dt) {
    const v = this.vehicle;
    const input = this.input;
    const s = this.player.settings;
    const [mx, my] = input.takeMouse();
    const wheel = input.takeWheel();
    if (!v) return;
    if (input.hit('use')) this.exitRequested = true;
    for (let i = 0; i < 4; i++) if (input.hit(`seat${i + 1}`)) this.switchTo = i;
    if (input.remote) return this._remoteInput(v, input);
    if (input.hit('camera')) this.view = this.view === 'third' ? 'first' : 'third';
    const role = this.role;
    const inv = s.get('invertY') ? -1 : 1;
    const zoom = this.player.baseFov / Math.max(1, this.camera.fov);
    const sens = (BASE_SENS * s.get('mouseSensitivity')) / Math.max(1, zoom);

    // The aim key: held, or (Settings > Controls) from one press to the next.
    if (s.get('aimToggle')) {
      if (input.hit('aim')) this.aimToggled = !this.aimToggled;
    } else this.aimToggled = input.is('aim');
    if (role === 'gunner') {
      this.sight = this.aimToggled || this.view === 'first';
      if (this.sight) {
        // In the sight the mouse lays the gun directly, and the range is his to set.
        v.layRange = null;
        v.aim.yaw -= mx * sens * 0.6;
        v.aim.pitch = clamp(v.aim.pitch - my * sens * 0.6 * inv, -0.6, 0.7);
      } else {
        this.orbit.yaw -= mx * sens;
        this.orbit.pitch = clamp(this.orbit.pitch - my * sens * inv, -1.2, 0.6);
      }
      if (wheel && this.sight) v.setSightRange(v.sightRange - Math.sign(wheel) * v.def.gun.sight.ranges[2]);
      if (input.hit('zeroUp')) v.setSightRange(v.sightRange + v.def.gun.sight.ranges[2]);
      if (input.hit('zeroDown')) v.setSightRange(v.sightRange - v.def.gun.sight.ranges[2]);
      if (input.hit('fire')) this.wantFire = true;
      v.coax.trigger = input.is('handbrake');
      if (input.hit('ammo1')) this._ammo(v, 0);
      if (input.hit('ammo2')) this._ammo(v, 1);
      if (input.hit('ammo3')) this._ammo(v, 2);
    } else if (role === 'bowMg') {
      const mg = v.def.bowMg;
      if (this.view === 'first') {
        v.bowAim.yaw = clamp(v.bowAim.yaw - mx * sens * 0.7, -mg.traverse * DEG, mg.traverse * DEG);
        v.bowAim.pitch = clamp(v.bowAim.pitch - my * sens * 0.7 * inv, mg.elev[0] * DEG, mg.elev[1] * DEG);
      } else {
        this.orbit.yaw -= mx * sens;
        this.orbit.pitch = clamp(this.orbit.pitch - my * sens * inv, -1.2, 0.6);
      }
      v.bowMg.trigger = input.is('fire');
    } else if (role === 'sidecarMg') {
      // The sidecar gun: in first person the mouse swings it; in third person it
      // follows where the camera looks.
      if (this.view === 'first') {
        const d = v.def.sidecarMg;
        v.mgAim.yaw = clamp(v.mgAim.yaw - mx * sens * 0.8, -d.traverse * DEG, d.traverse * DEG);
        v.mgAim.pitch = clamp(v.mgAim.pitch - my * sens * 0.8 * inv, d.elev[0] * DEG, d.elev[1] * DEG);
      } else {
        this.orbit.yaw -= mx * sens;
        this.orbit.pitch = clamp(this.orbit.pitch - my * sens * inv, -1.2, 0.6);
      }
      v.mg.trigger = input.is('fire') && v.alive;
    } else {
      // Driver or passenger: look around.
      if (this.view === 'first') {
        const t = seatTurn(v, this.soldier.seat);
        this.look.yaw = clamp(this.look.yaw - mx * sens, t - 2.1, t + 2.1);
        this.look.pitch = clamp(this.look.pitch - my * sens * inv, -1.0, 0.9);
      } else {
        this.orbit.yaw -= mx * sens;
        this.orbit.pitch = clamp(this.orbit.pitch - my * sens * inv, -1.2, 0.6);
      }
    }
    if (this.soldier.seat === 0) {
      this.drive = (input.is('forward') ? 1 : 0) - (input.is('back') ? 1 : 0);
      this.steer = (input.is('right') ? 1 : 0) - (input.is('left') ? 1 : 0);
      this.handbrake = (v.def.kind === 'wheeled' || v.isBike) && input.is('handbrake');
      this.sprint = input.is('sprint');
    }
    // Bikes: the chase camera swings in behind when the mouse is left alone.
    this.idleLook = mx || my ? 0 : (this.idleLook || 0) + dt;
  }

  // On the game server: his browser says where the gun of his seat points (its
  // look, and a tank gunner's sight range: net/protocol.js); the keys work as at home.
  _remoteInput(v, input) {
    const role = this.role;
    const look = input.look;
    if (role === 'gunner') {
      if (look && v.aim) {
        v.aim.yaw = look[0];
        v.aim.pitch = clamp(look[1], -0.6, 0.7);
      }
      if (input.range != null && input.range !== v.sightRange) v.setSightRange(input.range);
      // (Laid from the outside view: the distance to the point he aims at.)
      v.layRange = input.lay ?? null;
      if (input.hit('fire')) this.wantFire = true;
      if (v.coax) v.coax.trigger = input.is('handbrake');
      if (input.hit('ammo1')) this._ammo(v, 0);
      if (input.hit('ammo2')) this._ammo(v, 1);
      if (input.hit('ammo3')) this._ammo(v, 2);
    } else if (role === 'bowMg' && v.bowMg) {
      const mg = v.def.bowMg;
      if (look) {
        v.bowAim.yaw = clamp(look[0], -mg.traverse * DEG, mg.traverse * DEG);
        v.bowAim.pitch = clamp(look[1], mg.elev[0] * DEG, mg.elev[1] * DEG);
      }
      v.bowMg.trigger = input.is('fire');
    } else if (role === 'sidecarMg' && v.mg) {
      const d = v.def.sidecarMg;
      if (look) {
        v.mgAim.yaw = clamp(look[0], -d.traverse * DEG, d.traverse * DEG);
        v.mgAim.pitch = clamp(look[1], d.elev[0] * DEG, d.elev[1] * DEG);
      }
      v.mg.trigger = input.is('fire') && v.alive;
    }
    if (this.soldier.seat === 0) {
      this.drive = (input.is('forward') ? 1 : 0) - (input.is('back') ? 1 : 0);
      this.steer = (input.is('right') ? 1 : 0) - (input.is('left') ? 1 : 0);
      this.handbrake = (v.def.kind === 'wheeled' || v.isBike) && input.is('handbrake');
      this.sprint = input.is('sprint');
    }
  }

  _ammo(v, i) {
    if (v.selectAmmo(i)) this.player.hud?.flash(`Loading ${v.nextAmmo}`);
  }

  // Fixed-step part: controls go to the vehicle, guns fire.
  update(dt) {
    const v = this.vehicle;
    const s = this.soldier;
    if (!v) return;
    if (this.exitRequested) {
      this.exitRequested = false;
      if (v.exit(s)) {
        this.player.exitedVehicle(v);
        return;
      }
    }
    if (this.switchTo >= 0) {
      const to = this.switchTo;
      this.switchTo = -1;
      if (to !== s.seat && to < v.seats.length) {
        if (s.seat === 0) v.driverInput(0, 0, true);
        if (v.switchSeat(s, to)) {
          this.view = 'third';
          this._facing(v);
          this.player.hud?.flash(v.seats[to].name);
        }
      }
    }
    if (s.seat === 0) v.driverInput(this.drive, this.steer, this.handbrake, this.sprint);
    if (this.role === 'gunner' && this.wantFire) {
      this.wantFire = false;
      const p = v.fireMain(s);
      if (p) {
        this.shake = 1;
        this.shakeT = 0;
      }
      else if (!v.loaded) this.game.audio?.play?.('dryFire', null, { volume: 0.4 });
    }
    this.wantFire = false;
    // Machine guns: only the one of his own seat (one left firing in another
    // seat was his too, and its rounds counted as his).
    const role = this.role;
    if (v.coax && role === 'gunner') {
      const n = v.coax.takeShots();
      for (let i = 0; i < n; i++) this._mgShot(v, v.coax, 'coaxMuzzle', v.boreDir(_v2));
    }
    if (v.bowMg && role === 'bowMg') {
      const n = v.bowMg.takeShots();
      if (n) {
        _q.setFromEuler(_e.set(v.bowAim.pitch, v.bowAim.yaw, 0, 'YXZ')).premultiply(v.body.quaternion);
        const dir = _v2.set(0, 0, -1).applyQuaternion(_q);
        for (let i = 0; i < n; i++) this._mgShot(v, v.bowMg, 'bowMgMuzzle', dir);
      }
    }
    if (v.mg && role === 'sidecarMg') {
      const n = v.mg.takeShots();
      for (let i = 0; i < n; i++) this._mgShot(v, v.mg, 'mgMuzzle', v.mgDir(_v2));
    }
  }

  _mgShot(v, mg, anchor, dir) {
    this.game.vehicleMgShot(v, mg, anchor, dir, this.soldier);
  }

  // Per-frame camera.
  render(dt) {
    const v = this.vehicle;
    const cam = this.camera;
    if (!v) return;
    const role = this.role;
    this.shake = damp(this.shake, 0, 5, dt);
    let fov = this.player.baseFov;
    const up = _v2.set(0, 1, 0).applyQuaternion(v.body.quaternion);
    // Looking through a sight from inside: don't draw our own vehicle.
    v.model.root.visible = !((role === 'gunner' && this.sight) || (role === 'bowMg' && this.view === 'first'));
    if (role === 'gunner' && this.sight) {
      // Gunner's telescope: looks along the gun's line of sight, real magnification.
      const sd = v.def.gun.sight;
      const eye = v.anchorWorld('gunnerEye', _v) || v.muzzleWorld(_v);
      cam.position.copy(eye);
      const dir = v.sightDir(new THREE.Vector3());
      lookAlong(cam, dir, up);
      fov = sightFov(sd);
    } else if (role === 'bowMg' && this.view === 'first') {
      const m = v.anchorWorld('bowMgMuzzle', _v) || _v.copy(v.body.position);
      _q.setFromEuler(_e.set(v.bowAim.pitch, v.bowAim.yaw, 0, 'YXZ')).premultiply(v.body.quaternion);
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(_q);
      cam.position.copy(m).addScaledVector(dir, -0.75).addScaledVector(up, 0.17);
      lookAlong(cam, dir, up);
      const sd = v.def.bowMg.sight;
      if (sd) fov = sightFov(sd);
    } else if (role === 'sidecarMg' && this.view === 'first' && v.mg) {
      // Behind the sidecar gun: from the gunner's eyes, looking along the bore.
      const dir = v.mgDir(new THREE.Vector3());
      this._headEye(v, cam.position).addScaledVector(dir, CLEAR);
      // (Over the round magazine that lies on top of the gun, not into the side of it.)
      if (v.def.id === 'm72_sidecar') cam.position.addScaledVector(up, OVER_PAN);
      lookAlong(cam, dir, up);
    } else if (this.view === 'first') {
      // Seat view: turn your head inside the vehicle. On a bike the head follows
      // the heading and the slope but stays nearer level than the leaning machine.
      let head = v.isBike ? _qh.setFromEuler(_e2.set(v.pitch, v.yaw, -v.lean * (v.rig ? 1 : 0.7), 'YXZ')) : v.body.quaternion;
      // Thrown out of a car that rolled over (vehicles/mount.js) he looks from
      // where he is, and upright: in his seat his eyes would be in the ground.
      const out = this.soldier.model?.anim?.mount?.clear;
      this.outK = approach(this.outK || 0, out ? 1 : 0, dt * 2.5);
      if (this.outK > 0) {
        const f = _v3.set(0, 0, -1).applyQuaternion(v.body.quaternion);
        head = _qh.setFromEuler(_e2.set(0, Math.atan2(-f.x, -f.z), 0, 'YXZ'));
        if (this.outK < 1) head.slerp(v.body.quaternion, 1 - this.outK);
      }
      // (Riding, he looks a little into the bend by himself.)
      const bend = v.isBike && this.soldier.seat === 0 ? (this.soldier.model?.anim?.mount?.look ?? 0) : 0;
      _q.setFromEuler(_e.set(this.look.pitch, this.look.yaw + bend, 0, 'YXZ')).premultiply(head);
      cam.quaternion.copy(_q);
      const at = _v3.set(0, 0, -1).applyQuaternion(cam.quaternion);
      const bench = v.def.id === 'opel_blitz' && this.soldier.seat > 1;
      this._headEye(v, cam.position).addScaledVector(at, bench ? PAST_GUN : CLEAR);
      // (Looking down he bends his neck, head and all: else he looked into his own collar.)
      if (at.y < 0 && !bench) {
        const bow = (BOW * at.y * at.y) / (Math.hypot(at.x, at.z) || 1);
        cam.position.x += at.x * bow;
        cam.position.z += at.z * bow;
      }
      // (On a bench he leans out over his gun to look down: held upright before him,
      // it would be cut open where the camera starts to draw.)
      if (at.y < 0 && bench) {
        const flat = Math.hypot(at.x, at.z),
          over = _v.set(-Math.sign(this._eyeLocal?.x || 0), 0, 0).applyQuaternion(v.body.quaternion),
          his = Math.max(0, (over.x * at.x + over.z * at.z) / (flat || 1)); // (not to his neighbour's side)
        cam.position.addScaledVector(over, his * (PAST_GUN * (1 - flat) - OVER_GUN * at.y));
      }
      // A rider sees the lamp, bars and tank at the edge of his vision: a little
      // more of it on the screen than the usual field of view gives.
      if (v.isBike) fov += 10;
      if (out) cam.position.y = Math.max(cam.position.y, this.game.world.hf.getHeight(cam.position.x, cam.position.z) + 0.15);
    } else {
      // Third person: orbit around the vehicle; walls and the ground pull the camera in.
      // The camera turns with the vehicle (the mouse looks round from there) and
      // swings in behind it under way when the mouse is left alone; but a
      // gunner's view is where his gun points, and stays on target while the
      // hull turns under it. Bikes: the camera doesn't roll with the lean.
      const target = v.isBike
        ? _v.copy(v.body.position).add(_v3.set(0, 0.95, 0))
        : _v.copy(v.body.position).addScaledVector(up, v.def.kind === 'tracked' ? 1.9 : 1.2);
      const o = this.orbit;
      const f = _v3.set(0, 0, -1).applyQuaternion(v.body.quaternion);
      const heading = v.isBike ? v.yaw : Math.atan2(-f.x, -f.z);
      const follow = role !== 'gunner' && role !== 'sidecarMg';
      if (follow && this._heading !== null) o.yaw += wrapAngle(heading - this._heading);
      this._heading = heading;
      if (follow && this.idleLook > 1.2 && Math.abs(v.speed) > 3) {
        o.yaw += wrapAngle(heading - o.yaw) * (1 - Math.exp(-1.6 * dt));
        o.pitch = damp(o.pitch, v.isBike ? -0.14 : -0.12, 1.2, dt);
      }
      const back = new THREE.Vector3(Math.sin(o.yaw) * Math.cos(o.pitch), -Math.sin(o.pitch), Math.cos(o.yaw) * Math.cos(o.pitch));
      let dist = o.dist;
      const proxies = v.proxies || [];
      for (const p of proxies) p.box.enabled = false;
      if (this.game.world.collision.raycast(target.x, target.y, target.z, back.x, back.y, back.z, dist, _hit, FLAG_SIGHT, true)) dist = Math.max(1.2, _hit.t - 0.3);
      for (const p of proxies) p.box.enabled = true;
      this.camDist = dist < this.camDist ? dist : damp(this.camDist, dist, 3, dt);
      cam.position.copy(target).addScaledVector(back, this.camDist);
      const gy = this.game.world.hf.getHeight(cam.position.x, cam.position.z) + 0.4;
      if (cam.position.y < gy) cam.position.y = gy;
      cam.rotation.set(o.pitch, o.yaw, 0, 'YXZ');
      cam.updateMatrixWorld();
      if (role === 'gunner') this._aimFromCamera(v);
      else if (role === 'sidecarMg' && v.mg) this._aimMgFromCamera(v);
    }
    if (this.shake > 0.01) {
      // The gun's jolt: a nod and a wobble that die away in half a second,
      // sized to the view so that a telescope is not thrown about. (It was
      // a new random direction every frame, up to half a degree: through a
      // sight of twelve degrees, a fit.)
      this.shakeT = (this.shakeT || 0) + dt;
      const k = this.shake * this.shake * 0.006 * (cam.fov / 70);
      cam.rotation.x += k * Math.sin(this.shakeT * 38);
      cam.rotation.y += k * 0.6 * Math.sin(this.shakeT * 29 + 1);
    }
    if (Math.abs(fov - cam.fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
      this.game.world.shadows.updateFrustums();
    }
    cam.updateMatrixWorld();
  }

  // Third person: the gun follows where the camera looks (the point under the
  // screen center), like the original game.
  _aimFromCamera(v) {
    const cam = this.camera;
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const proxies = v.proxies || [];
    for (const p of proxies) p.box.enabled = false;
    const c = this.game.world.collision;
    const hit = c.raycast(cam.position.x, cam.position.y, cam.position.z, dir.x, dir.y, dir.z, 2500, _hit, 2 | 4, true);
    for (const p of proxies) p.box.enabled = true;
    const dist = hit ? _hit.t : 2000;
    this.aimPoint.copy(cam.position).addScaledVector(dir, dist);
    const from = v.muzzleWorld(_v);
    // The gun is raised for the distance to that point, so the shell lands on
    // it (at the sky: for the range set on the sight).
    v.layRange = hit ? clamp(from.distanceTo(this.aimPoint), 5, 3000) : null;
    const to = _v2.copy(this.aimPoint).sub(from).normalize();
    v.aim.yaw = Math.atan2(-to.x, -to.z);
    v.aim.pitch = Math.asin(clamp(to.y, -1, 1));
    // Where the gun points right now, at the same distance (for the HUD marker).
    this.gunPoint.copy(from).addScaledVector(v.sightDir(_v2), from.distanceTo(this.aimPoint));
  }

  // The middle of his head, level with his eyes: of the drawn man's, wherever his
  // seat or leaning to the bars put it. Last frame's head (he is posed after the
  // camera), carried along with the machine; the seat's eye point until there is
  // one. (The camera goes from there out the way he looks, as his eyes do when he
  // turns his head, so that his own face is never in the way.)
  _headEye(v, out) {
    const m = this.soldier.model;
    const T = (this._headT ??= { p: new THREE.Vector3(), q: new THREE.Quaternion(), ok: false });
    if (m?.eyeWorld && T.ok) {
      const e = (this._eyeLocal ||= new THREE.Vector3());
      m.mp.point(B.head, HEAD_MIDDLE, e).applyMatrix4(m.root.matrixWorld);
      e.sub(T.p).applyQuaternion(_qh.copy(T.q).invert());
    }
    T.p.copy(v.body.position);
    T.q.copy(v.body.quaternion);
    T.ok = !!m?.eyeWorld;
    if (!this._eyeLocal) return v.seatPos(this.soldier.seat, out, 'eye');
    return out.copy(this._eyeLocal).applyQuaternion(v.body.quaternion).add(v.body.position);
  }

  // The same for the sidecar gun: the gunner swings it toward the point under
  // the screen center.
  _aimMgFromCamera(v) {
    const cam = this.camera;
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const proxies = v.proxies || [];
    for (const p of proxies) p.box.enabled = false;
    const c = this.game.world.collision;
    const hit = c.raycast(cam.position.x, cam.position.y, cam.position.z, dir.x, dir.y, dir.z, 1500, _hit, 2 | 4, true);
    for (const p of proxies) p.box.enabled = true;
    this.aimPoint.copy(cam.position).addScaledVector(dir, hit ? _hit.t : 1200);
    const from = v.anchorWorld('mgMuzzle', _v);
    v.aimMgAt(_v2.copy(this.aimPoint).sub(from).normalize());
    this.gunPoint.copy(from).addScaledVector(v.mgDir(_v2), from.distanceTo(this.aimPoint));
  }
}

// Point the camera along a direction, keeping the vehicle's "up" (so the view
// tilts with the hull, as through a real sight).
const _lm = new THREE.Matrix4();
const _o = new THREE.Vector3();
function lookAlong(cam, dir, up) {
  _lm.lookAt(_o, dir, up);
  cam.quaternion.setFromRotationMatrix(_lm);
  cam.rotation.setFromQuaternion(cam.quaternion, 'YXZ');
}

// Vertical camera FOV through a sight: the natural view divided by the sight's
// magnification, so things look as big as they did through the real optic. The
// HUD draws the edge of the field where it falls (or at the screen's edge).
export function sightFov(sd) {
  return (2 * Math.atan(Math.tan((NATURAL_FOV * DEG) / 2) / sd.mag)) / DEG;
}
