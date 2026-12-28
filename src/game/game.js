// A running match: the world, the people and vehicles in it, and the rules.
import * as THREE from 'three';
import { Loop } from '../core/loop.js';
import { World } from './world.js';
import { Pipeline, LAYER_WORLD } from '../render/pipeline.js';
import { Effects } from '../render/effects.js';
import { RayHit } from '../physics/collision.js';
import { MAPS } from '../world/maps.js';
import { Soldier } from './soldier.js';
import { PlayerController } from './player.js';
import { FACTIONS, DEFAULT_LOADOUT } from '../weapons/defs.js';
import { Hud } from '../ui/hud.js';
import { RangeMode } from './modes/range.js';
import { AssaultMode, ATT, DEF } from './modes/assault.js';
import { attachSoldierModel, updateSoldierView, soldierWork } from './soldierView.js';
import { ThrownView } from './thrownView.js';
import { ProjectileView } from './projectileView.js';
import { assembleBattle } from './assemble.js';
import { PickupView } from './pickupView.js';
import { gaussRandom, rand, RNG, useStream } from '../core/math.js';
import { Casings } from '../render/casings.js';
import { RibbonTally, LONG_RANGE } from './ribbons.js';
import { STANCE } from '../actors/body.js';
import { AMMO } from '../weapons/ammo.js';
import { hitboxesFor, raycastSoldier } from './hitboxes.js';
import { spawnVehicle, prepareVehicles } from '../vehicles/index.js';
import { updateVehicleEffects, charModel, addHitMark } from '../vehicles/effects.js';
import { SURFACE_INFO } from '../world/heightfield.js';
import { MATERIALS } from '../ballistics/materials.js';
import { updateVehicleSound } from '../vehicles/sound.js';
import { clamp } from '../core/math.js';

// Enemy gunfire within this many meters shows which way it came from (the shot marks).
// The tank each army's crews bring unless they chose another.
const ARMY_TANK = { US: 'm4a1_sherman', GE: 'panzer4_h', SU: 't34_76' };
// The squares soldiers and vehicles are sorted into for flying rounds
// (_nearby), and the longest ray looked up that way (m).
const DYN_CELL = 32;
const DYN_REACH = 48;
const HEAR_RANGE = 300;

// A tank's own shells pass over it for their first 40 m of flight (they leave
// from a muzzle out over its own hull, and may burst on a wall just in front).
const OWN_GUN_CLEAR = 40;

// The point the player chose to deploy at, among opts (the deploy screen's
// list): kept by its name (d.id), so it stays chosen while the list changes
// round it (points taken and lost, the order by the front, a server's
// update). Only while it can't be had is another one shown in its place
// (where it was in the list), and his choice comes back with it. step: -1 or 1
// for the one before or after (the lean keys), which becomes his choice.
// Returns its place in opts (d.index).
export function pickSpawn(opts, d, step = 0) {
  let i = d.id != null ? opts.findIndex((o) => o.id === d.id) : -1;
  if (i < 0) i = Math.min(Math.max(0, d.index | 0), opts.length - 1);
  if (step) {
    i = (i + step + opts.length) % opts.length;
    d.id = opts[i].id;
  }
  d.id ??= opts[i].id;
  return i;
}

export class Game {
  constructor(app, opts) {
    this.app = app;
    this.opts = opts;
    // The battle's dice (core/math.js rand): from its seed, so it can be
    // played back.
    this.seed = opts.seed ?? (Math.random() * 2 ** 32) >>> 0;
    this.rng = new RNG(this.seed);
    useStream(this.rng);
    this.renderer = app.renderer;
    this.input = app.input;
    this.settings = app.settings;
    this.quality = app.settings.quality;
    this.time = 0;
    this.camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, this.quality.viewDistance);
    this.camera.rotation.order = 'YXZ';
    this.spectator = { yaw: 0, pitch: 0, speed: 12 };
    this.soldiers = [];
    this.vehicles = [];
    this.tmpHit = new RayHit();
    this.cameraMode = 'first';
    this.audio = app.audio || null;
    this.paused = false;
  }

  async load(progress) {
    useStream(this.rng);
    const def = MAPS[this.opts.map] || MAPS.town;
    this.mapDef = def;
    this.world = new World(this.renderer, this.camera, this.settings, def);
    // (The land is three fifths of the bar; routes, soldiers and the first
    // picture the rest. The bar used to stand full, saying Ready, through
    // all of that.)
    const step = async (p, msg) => {
      progress(p, msg);
      await new Promise((r) => requestAnimationFrame(() => r()));
    };
    await this.world.build((p, msg) => progress(p * 0.6, msg === 'Ready' ? 'The land is ready' : msg));
    // Mode.
    const faction = this.opts.faction || 'GE';
    const cls = this.opts.cls || 'infantry';
    const def0 = DEFAULT_LOADOUT[faction][cls];
    // A soldier's whole loadout (one item or none per slot, LOADOUT_SLOTS) as
    // his roster has it; a partial one (the ?weapon= link) on his class's kit.
    const given = this.opts.loadout;
    const loadout = given?.length >= def0.length ? given.slice() : def0.map((d, i) => given?.[i] || d);
    const modeName = this.opts.mode && this.opts.mode !== 'auto' ? this.opts.mode : def.objectives ? 'assault' : 'range';
    const assault = modeName === 'assault' && !!def.objectives;
    const attack = (this.opts.side || 'attack') === 'attack';
    // (On the range, team 0.)
    const team = !assault ? 0 : attack ? ATT : DEF;
    // The parts that carry the game's rules, made as on the game server
    // (assemble.js); this screen's own parts in the one step marked for them.
    await assembleBattle(this, {
      screen: () => {
        this.pipeline = new Pipeline(this.renderer, this.quality);
        this.pipeline.setSky(this.world.sky.skyCube);
        this.effects = new Effects(this.world);
        this.casings = new Casings(this.world, this.audio);
        this.hud = new Hud(this);
      },
      routes: assault ? { radius: (def.playRadius || 700) + 60, doors: this.world.village?.doors || [] } : null,
      mode: () => {
        if (!assault) return new RangeMode(this);
        const enemy = this.opts.enemy || (faction === 'GE' ? 'US' : 'GE');
        return new AssaultMode(this, {
          online: !!this.opts.online,
          attackers: attack ? faction : enemy,
          defenders: attack ? enemy : faction,
          playerTeam: team,
          perSide: this.opts.bots || Number(this.app.params.get('bots') || 24),
          minutes: this.opts.minutes || Number(this.app.params.get('minutes') || 20),
        });
      },
      step,
    });
    // The land's programs start compiling while the soldiers are dressed.
    // (After the effects, whose lights are part of what each program is.)
    this._warmPicture(false);
    await step(0.7, 'Mustering the soldiers');
    const spawn = this.mode.playerSpawn();
    const player = new Soldier(this, { faction, cls, loadout, team, name: 'You', isPlayer: true, x: spawn.x, z: spawn.z, badges: this.opts.badges || [], upgrades: this.opts.upgrades || null });
    player.yaw = spawn.yaw;
    this.soldiers.push(player);
    this.player = new PlayerController(this, player);
    this.player.look.yaw = spawn.yaw;
    attachSoldierModel(this, player);
    // What the player does this battle, for his ribbons (game/ribbons.js). A
    // paratrooper's every time into battle counts as a jump. (Each soldier a
    // person plays keeps his own tally, s.tally: on the game server, every
    // player's.)
    this.ribbonTally = new RibbonTally();
    player.tally = this.ribbonTally;
    if (cls === 'paratrooper') this.ribbonTally.jump();
    this.mode.start();
    this.prepareTanks();
    this.deploy = { t: 0, index: 0 };
    // Every program the picture needs, soldiers and vehicles now among them,
    // compiled before the first frame is asked for.
    await step(0.94, 'Readying the picture');
    await this._warmPicture(true);

    // Optional fixed camera for screenshots: ?cam=x,y,z,yawDeg,pitchDeg
    const cam = this.app.params.get('cam');
    if (cam) {
      const [x, y, z, yaw, pitch] = cam.split(',').map(Number);
      this.cameraMode = 'spectate';
      this.camera.position.set(x, y, z);
      this.spectator.yaw = ((yaw || 0) * Math.PI) / 180;
      this.spectator.pitch = ((pitch || 0) * Math.PI) / 180;
    }
    this.loop = new Loop({
      step: 1 / 120,
      update: (dt) => this.update(dt),
      render: (fdt, alpha) => this.render(fdt, alpha),
    });
    // (Not once the battle is decided: the mouse is then for the results
    // screen, and a click that took it back left the player with no cursor.)
    this.app.canvas.addEventListener('click', () => {
      if (!this.paused && !this.mode?.over) this.input.lock();
    });
    // Tank crews start in their tank.
    if (cls === 'tanker') this._deployInTank(player);
  }

  start() {
    this.loop.start();
  }

  // Start the compiling of the programs the world's picture needs, as the
  // world is drawn (into the pipeline's own target, the world's layer); with
  // wait, come back when they are all ready. Where the browser compiles in the
  // background this is side by side and holds nothing up; where it can't,
  // they are compiled as they are first drawn, as before.
  async _warmPicture(wait) {
    const r = this.renderer,
      cam = this.camera;
    const prev = r.getRenderTarget();
    const layers = cam.layers.mask;
    let ready = null;
    try {
      cam.layers.set(LAYER_WORLD);
      r.setRenderTarget(this.pipeline.sceneRT);
      if (wait && r.compileAsync) ready = r.compileAsync(this.world.scene, cam);
      else r.compile(this.world.scene, cam);
    } catch (e) {
      console.warn('Compiling ahead failed; the programs are compiled as they are drawn', e);
    } finally {
      r.setRenderTarget(prev);
      cam.layers.mask = layers;
    }
    // (At most ten seconds: a first frame that stutters beats a bar that never ends.)
    if (ready) await Promise.race([ready.catch(() => {}), new Promise((res) => setTimeout(res, 10000))]);
  }

  resize(w, h, pr) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.pipeline.setSize(w, h, pr);
    this.world.shadows.updateFrustums();
    this.hud?.resize(w, h);
  }

  // A clear, level spot for a vehicle near (x, z), or null.
  findParking(x, z, minR = 0, maxR = 60, half = 2.5, nav = this.nav) {
    const hf = this.world.hf;
    const coll = this.world.collision;
    for (let r = minR; r < maxR; r += 5) {
      const n = r < 1 ? 1 : 10;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r * 0.37;
        const px = x + Math.cos(a) * r,
          pz = z + Math.sin(a) * r;
        if (nav && !(nav.inMainArea ? nav.inMainArea(px, pz) : nav.walkable(px, pz))) continue;
        if (this.world.waterLevelAt?.(px, pz) != null) continue;
        const h = hf.getHeight(px, pz);
        if (Math.abs(hf.getHeight(px + half, pz) - hf.getHeight(px - half, pz)) > half * 0.25) continue;
        if (Math.abs(hf.getHeight(px, pz + half) - hf.getHeight(px, pz - half)) > half * 0.25) continue;
        if (coll.query(px - half, h + 0.2, pz - half * 1.4, px + half, h + 2.5, pz + half * 1.4, [], 1).length) continue;
        // (Parked bicycles have no collision box: keep clear of them too.)
        if (this.vehicles.some((v) => v.isBike && (v.body.position.x - px) ** 2 + (v.body.position.z - pz) ** 2 < (half * 1.4 + 1.5) ** 2)) continue;
        return { x: px, z: pz };
      }
    }
    return null;
  }

  // The tanks this battle's armies bring: built now, while it loads (a tank's
  // model built as it drove in stalled the battle for a tenth of a second).
  prepareTanks() {
    const ids = new Set();
    for (const s of this.soldiers) ids.add((s.isPlayer && this.opts.tank) || s.tankId || ARMY_TANK[s.faction]);
    ids.delete(undefined);
    prepareVehicles(this, ids);
  }

  // Put a soldier in a fresh tank of their army near where they stand.
  _deployInTank(s) {
    // (The player's own choice; a player on the game server brings his, s.tankId.)
    const id = (s.isPlayer && this.opts.tank) || s.tankId || ARMY_TANK[s.faction];
    if (!id) return null;
    const b = s.body;
    // Somewhere a tank can actually drive out of (not wedged between houses).
    const spot = this.findParking(b.x, b.z, 8, 160, 3.5, this.vnav || this.nav) || this.findParking(b.x, b.z, 6, 80, 3.5) || { x: b.x - Math.sin(s.yaw) * 6, z: b.z - Math.cos(s.yaw) * 6 };
    const v = this.spawnVehicle(id, spot.x, spot.z, s.yaw);
    v.team = s.team;
    // (Its wreck is taken away in time: AssaultMode.update.)
    v.crewBrought = true;
    v.enter(s, 0);
    if (s.isPlayer) this.player.vehicleCtl.entered(v);
    return v;
  }

  // One round from a vehicle's machine gun (coaxial, bow or roof).
  vehicleMgShot(v, mg, anchor, dir, owner) {
    const d = mg.def;
    const ammo = AMMO[d.ammo];
    const m = v.anchorWorld(anchor, new THREE.Vector3()) || v.muzzleWorld?.(new THREE.Vector3()) || v.body.position.clone();
    const dd = dir.clone();
    const sig = 0.0012;
    dd.x += gaussRandom(0, sig);
    dd.y += gaussRandom(0, sig);
    dd.z += gaussRandom(0, sig);
    dd.normalize();
    const mv = ammo.mv * (1 + gaussRandom(0, 0.006));
    const bv = v.body.velocity;
    const p = this.projectiles.fire({
      x: m.x,
      y: m.y,
      z: m.z,
      vx: dd.x * mv + bv.x,
      vy: dd.y * mv + bv.y,
      vz: dd.z * mv + bv.z,
      ammo,
      owner,
      weapon: { name: d.name, vehicle: true, sound: d.sound },
      tracer: d.tracerEvery > 0 && mg.shots % d.tracerEvery === 0,
    });
    p.ignoreTarget = v;
    if (owner) owner.lastShotTime = this.time;
    owner?.tally?.shot(p.weapon, owner);
    this.effects.muzzle(m.x, m.y, m.z, dd.x, dd.y, dd.z, 0.6);
    this.audio?.gunshot?.(d.sound, m.x, m.y, m.z, { isLocal: owner === this.player?.soldier, source: `v${v.id}` });
  }

  spawnVehicle(id, x, z, yaw = 0) {
    const v = spawnVehicle(this, id, x, z, yaw);
    this.vehicles.push(v);
    return v;
  }

  // --- simulation ----------------------------------------------------------------------
  update(dt) {
    if (this.paused && !this.online) return;
    useStream(this.rng);
    this.time += dt;
    // Online: others placed from the server's snapshots (net/online.js).
    this.online?.update(dt);
    // The bots' routes, worked out a little each step (ai/navgrid.js; the
    // bikes' grid takes its turns through the vehicles').
    this.nav?.tick(this.time);
    if (this.vnav !== this.nav) this.vnav?.tick(this.time);
    this._guard(this.player.soldier, () => this.player.update(dt));
    // Players on a game server, each driven by his input messages (server/battle.js).
    for (const p of this.remotePlayers || [])
      this._guard(p.soldier, () => {
        p.frameInput(dt);
        p.update(dt);
        p.input.endFrame();
      });
    // (Online, vehicles are puppets the server moves: only what shows follows.)
    for (const v of this.vehicles) this._guard(v, () => (v.puppet ? v.followPose?.(dt) : v.step(dt)));
    // (With a screen, drawing puts each vehicle's parts in place: render. With
    // none, here: its muzzle, seats and armour are found from them.)
    if (this.headless) for (const v of this.vehicles) this._guard(v, () => v.syncMoved(dt));
    for (const s of this.soldiers) {
      // (The player was moved above, even when a bot stands in for him on the game server.)
      if (s.isPlayer || s.remote || s.puppet || s === this.player?.soldier) continue;
      this._guard(s, () => {
        if (s.alive && s.brain) s.brain.update(dt);
        s.update(dt);
      });
      if (s.suppression) s.suppression = Math.max(0, s.suppression - dt * 0.35);
    }
    this._playerDeploy(dt);
    this._ribbonMoves(dt);
    this._footsteps();
    this._runOver();
    this.projectiles.update(dt);
    this.pickups?.update();
    this.spotting?.update(dt);
    this._guard(this.mode, () => this.mode.update?.(dt));
  }

  // An enemy's gun heard (within HEAR_RANGE): a faint mark on the ring pointing
  // to it, however far off his shot goes (hud.js shotFrom 'heard').
  _heardShot(o) {
    const me = this.player?.soldier;
    const a = o?.owner;
    if (!me?.alive || !a || a === me || a.team === me.team || o.ammo?.fragment || o.ammo?.thrown) return;
    const d = Math.hypot(o.x - me.body.x, o.z - me.body.z);
    if (d < 4 || d > HEAR_RANGE) return;
    this.hud?.shotFrom?.(o.x, o.z, 'heard', 1 - d / HEAR_RANGE);
  }

  // How the players get about, for their ribbons (game/ribbons.js): on foot by
  // gait (Physical Training, Combat Movement); driving (Tank Driver, Driver,
  // Chauffeur when men ride with him) or cycling (Physical Training).
  _ribbonMoves(dt) {
    for (const s of this.soldiers) if (s.tally && s.alive) this._ribbonMove(s, s.tally, dt);
  }

  _ribbonMove(me, t, dt) {
    const v = me.vehicle;
    if (!v) {
      const b = me.body;
      const m = b.moving * dt;
      if (!b.onGround || m <= 0) return;
      if (b.stance === STANCE.CROUCH) t.move('crouch', m);
      else if (b.stance === STANCE.PRONE) return;
      else if (b.sprinting) t.move('sprint', m);
      else t.move(b.moving < 2.2 ? 'walk' : 'run', m);
      return;
    }
    if (me.seat !== 0) return;
    const m = Math.abs(v.speed) * dt;
    if (v.def.kind === 'tracked') return t.drive(m);
    const kind = v.isBike ? (v.pedal ? 'bicycle' : 'motorcycle') : (v.def.mass || 0) > 2500 ? 'truck' : 'car';
    t.ride(kind, m, v.occupants.some((o, i) => i > 0 && o && o.alive));
  }

  // Points taken or turned neutral by a player (the Tactical ribbon).
  onPointTaken(s) {
    s.tally?.event('capture');
  }

  onPointNeutral(s) {
    s.tally?.event('neutralize');
  }

  // Is this soldier on a point his side is taking (or holding against takers)?
  _onPoint(s, taking) {
    for (const p of this.mode?.points || []) {
      if (Math.hypot(s.body.x - p.x, s.body.z - p.z) >= p.radius) continue;
      if (taking ? p.owner !== s.team && this.mode.capturable?.(p, s.team) !== false : true) return p;
    }
    return null;
  }

  // A bug in one soldier, vehicle or rule shouldn't stop the whole battle (an
  // error thrown every step would freeze it): report it once and go on. Headless
  // (tests, tuning) errors still stop everything, so they get noticed.
  _guard(who, fn) {
    if (this.headless) return fn();
    try {
      fn();
    } catch (e) {
      if (!who._updateError) {
        who._updateError = true;
        console.error(`Update failed for ${who.name || who.def?.id || who.constructor?.name || 'something'}; carrying on without it`, e);
      }
    }
  }

  // A bot's shot: from the eye along its aim, with the weapon's own accuracy and
  // a pointing error when not using the sights.
  botFire(s, w) {
    const d = w.def;
    const b = s.body;
    const eye = b.eyePosition({ x: 0, y: 0, z: 0 });
    const cp = Math.cos(s.pitch);
    let dx = -Math.sin(s.yaw) * cp,
      dy = Math.sin(s.pitch),
      dz = -Math.cos(s.yaw) * cp;
    let err = s.aiming ? 0 : (d.hipError * Math.PI) / 180 * 0.5;
    // The rifle's own spread and the man's hold (his shot strays from where his
    // sights were: bot.js SKILL.hold), worse from the hip or with a machine gun
    // held up off its bipod.
    const hold = (s.brain?.skill?.hold ?? 0) * (s.aiming ? 1 : 1.5) * (d.bipod && !s.supported ? 1.5 : 1);
    err = Math.hypot(err, d.accuracy * 0.000291 * 0.42, hold);
    dx += gaussRandom(0, err);
    dy += gaussRandom(0, err);
    dz += gaussRandom(0, err);
    const l = Math.hypot(dx, dy, dz);
    dx /= l;
    dy /= l;
    dz /= l;
    const mv = d.mv * (1 + gaussRandom(0, 0.006));
    const tracer = d.tracerEvery > 0 && w.shotsFired % d.tracerEvery === 0;
    const sx = eye.x + dx * 0.3,
      sy = eye.y + dy * 0.3,
      sz = eye.z + dz * 0.3;
    this.projectiles.fire({ x: sx, y: sy, z: sz, vx: dx * mv + b.vx, vy: dy * mv + b.vy, vz: dz * mv + b.vz, ammo: w.ammo, owner: s, weapon: d, tracer });
    s.lastShotTime = this.time;
    if (s.view) s.view.recoil = 1;
    const m = s.model?.muzzleWorld;
    const mx = m ? m.x : sx,
      my = m ? m.y : sy,
      mz = m ? m.z : sz;
    this.effects.muzzle(mx, my, mz, dx, dy, dz, 0.8);
    this.audio?.gunshot?.(d.sound, mx, my, mz, { source: `s${s.id}` });
  }

  // Sounds of other soldiers handling their weapons.
  onWeaponEvent(s, w, ev) {
    if (ev.type === 'sound') this.audio?.play?.(ev.id, { x: s.body.x, y: s.body.y + 1.2, z: s.body.z }, { volume: 0.8 });
  }

  // Dead player: choose where to go back in (jump deploys, the lean keys change
  // the point, and the deploy screen's map and list: hud.js).
  _playerDeploy(dt) {
    const s = this.player.soldier;
    const d = this.deploy;
    if (s.alive) {
      d.t = 0;
      d.go = false;
      d.freed = false;
      if (this.deployOpen) this.hud.deployScreen?.(null);
      this.deployOpen = false;
      return;
    }
    d.t += dt;
    const input = this.input;
    // Online, once chosen: the server puts him in (net/online.js sends the choice).
    if (this.online?.deployAt) {
      this.hud.setDeploy(this.online.rejoining ? 'Connection lost. Getting you back in...' : this.online.closed ? 'Lost the connection to the game server' : `Deploying at ${this.online.deployAt}...`);
      return;
    }
    const opts = this.mode.deployOptions ? this.mode.deployOptions() : null;
    if (opts && opts.length) {
      d.index = pickSpawn(opts, d, input.hit('leanLeft') ? -1 : input.hit('leanRight') ? 1 : 0);
      const o = opts[d.index];
      const wait = Math.max(0, o.delay - d.t);
      this.hud.setDeploy(`Deploy at ${o.id}${o.name !== o.id ? ` ${o.name}` : ''} ${wait > 0 ? `in ${wait.toFixed(0)} s` : `: press ${input.key('jump')}`}   (${input.key('leanLeft')} / ${input.key('leanRight')}: ${opts.length} points)`);
      // After a moment of the death camera, the deploy map, and the mouse to use it.
      if (d.t > 1.5 && !this.mode.over) {
        this.deployOpen = true;
        this.hud.deployScreen?.({ opts, index: d.index, t: d.t });
        if (!d.freed) {
          d.freed = true;
          input.unlock();
        }
      }
      if (wait <= 0 && (input.hit('jump') || d.go)) {
        d.go = false;
        if (this.online) {
          this.online.deployAt = o.id;
          this.hud.deployScreen?.(null);
          this.deployOpen = false;
          input.lock();
          return;
        }
        this.mode.spawnSoldier(s, o.point);
        if (s.cls === 'paratrooper') s.tally?.jump();
        this.player.look.yaw = s.yaw;
        this.player.look.pitch = 0;
        s.current = -1; // (his gun may be a new one: see Soldier.rearm)
        this.player._equip(0);
        if (s.cls === 'tanker') this._deployInTank(s);
        this.hud.deployScreen?.(null);
        this.deployOpen = false;
        input.lock();
      }
    } else if (!opts) {
      const wait = Math.max(0, 5 - d.t);
      this.hud.setDeploy(wait > 0 ? `Back in ${wait.toFixed(0)} s` : `Press ${input.key('jump')} to go back in`);
      if (wait <= 0 && input.hit('jump')) {
        const sp = this.mode.playerSpawn();
        const b = s.body;
        b.x = sp.x;
        b.z = sp.z;
        b.y = this.world.hf.getHeight(sp.x, sp.z);
        s.revive();
        s.current = -1;
        this.player._equip(0);
        this.player.look.yaw = sp.yaw;
      }
    } else this.hud.setDeploy('No point to deploy at');
  }

  // Footsteps: the ground's own sound; crawling and walking are quieter.
  _footsteps() {
    const a = this.audio;
    if (!a) return;
    for (const s of this.soldiers) {
      const b = s.body;
      if (!b.stepEvent || !s.alive || s.vehicle) continue;
      let surface;
      if (b.waterDepth > 0.15) surface = 'water';
      else if (b.groundOnTerrain) surface = SURFACE_INFO[b.groundSurface]?.step || 'dirt';
      else {
        const m = b.groundBox?.material;
        surface = m === 'wood' || m === 'plank' ? 'wood' : m === 'sandbag' ? 'sand' : 'stone';
      }
      const loud = b.sprinting;
      const vol = b.stance === 2 ? 0.35 : b.stance === 1 || s.intent.walk ? 0.55 : 1;
      if (s.isPlayer) a.footstep(surface, null, 0, 0, { loud, volume: vol * 0.7 });
      else a.footstep(surface, b.x, b.y, b.z, { loud, volume: vol });
    }
  }

  // Vehicles knock down (and hurt) people in their way; slow ones just push.
  _runOver() {
    const p = new THREE.Vector3();
    for (const v of this.vehicles) {
      const b = v.body;
      const [W, H, L] = v.def.dims;
      const reach = Math.hypot(W, L) / 2 + 0.6;
      // (A bicycle or motorcycle that lies on the ground: a man steps over it. Its
      // outline is the one it has standing, and lying it put men 1 or 2 m away
      // at once. One that still slides is as before.)
      if (v.fallen && b.velocity.lengthSq() < 1) continue;
      for (const s of this.soldiers) {
        // (Another player's or a bot's figure online is where the game server has
        // him, and that has done this already: done again here, on places a
        // moment old, he was put 30 to 60 cm off every frame.)
        if (!s.alive || s.vehicle || s.puppet) continue;
        // (Not by the vehicle he has just got off, or been thrown from: he
        // lands beside it as it goes on, and it used to run him down.)
        if (s.leftVehicle === v && this.time - s.leftAt < 1.5) continue;
        const sb = s.body;
        const dx = sb.x - b.position.x,
          dz = sb.z - b.position.z;
        if (dx * dx + dz * dz > reach * reach) continue;
        v.worldToModel(p.set(sb.x, sb.y + 0.5, sb.z), p);
        // (A sidecar outfit lies all to one side of its motorcycle: about that
        // one, a man who got off stood in the outline with nothing near him, and
        // was moved 60 cm at once a moment later.)
        p.x -= v.midX;
        const r = 0.35;
        if (p.y < -0.3 || p.y > H + 0.3) continue;
        const ox = W / 2 + r - Math.abs(p.x),
          oz = L / 2 + r - Math.abs(p.z);
        if (ox <= 0 || oz <= 0) continue;
        // Out of the hull sideways (or ahead), toward him.
        const side = ox < oz ? new THREE.Vector3(Math.sign(p.x) || 1, 0, 0) : new THREE.Vector3(0, 0, Math.sign(p.z) || 1);
        side.applyQuaternion(b.quaternion);
        // How fast the vehicle itself drives into him there, less how fast he is
        // getting out of its way. (His own running into it does not count: it
        // made a sprint into a parked bicycle or jeep cost 20 to 70 health.)
        const vel = b.pointVelocity(new THREE.Vector3(sb.x, sb.y + 0.5, sb.z), new THREE.Vector3());
        const rel = vel.x * side.x + vel.z * side.z - Math.max(0, sb.vx * side.x + sb.vz * side.z);
        if (rel > 2.2) {
          const dmg = 2 * rel * rel * Math.pow(v.def.mass / 1000, 0.3);
          s.damage(dmg, { kind: 'vehicle', attacker: v.driver || v.lastDriver, vehicle: v, weapon: { name: v.def.name } });
        }
        // Out of its outline the shortest way that leaves him room to stand.
        // (It was the shortest way whatever was there: beside a bank or a wall
        // he was put into it, put back into the machine the next step, and so
        // on, and neither a bot nor a player could walk or jump out.)
        let out = side,
          push = Math.min(ox, oz) + 0.02;
        if (!v._roomToStand(sb.x + out.x * push, sb.y, sb.z + out.z * push, v)) {
          const sx = Math.sign(p.x) || 1,
            sz = Math.sign(p.z) || 1;
          const ways = [
            [sx, 0, ox],
            [0, sz, oz],
            [-sx, 0, W + 2 * r - ox],
            [0, -sz, L + 2 * r - oz],
          ].sort((a, b) => a[2] - b[2]);
          for (const [wx, wz, far] of ways.slice(1)) {
            const to = new THREE.Vector3(wx, 0, wz).applyQuaternion(b.quaternion);
            if (!v._roomToStand(sb.x + to.x * (far + 0.02), sb.y, sb.z + to.z * (far + 0.02), v)) continue;
            out = to;
            push = far + 0.02;
            break;
          }
        }
        // (Along its side he keeps his own speed: taken from him every step,
        // a parked machine held on to a man who brushed along it.)
        const own = sb.vx * out.x + sb.vz * out.z;
        const ax = sb.vx - own * out.x,
          az = sb.vz - own * out.z;
        sb.x += out.x * push;
        sb.z += out.z * push;
        sb.vx = vel.x * 0.8 + out.x * 2 + ax;
        sb.vz = vel.z * 0.8 + out.z * 2 + az;
      }
    }
  }

  // Soldiers and vehicles by 32 m square of the map, made afresh in each step
  // that asks: a flying round (and its near misses) is checked against the
  // ones in the squares its short hop crosses, not every soldier and vehicle
  // in the battle for every hop of every round. They are entered with a
  // metre or two to spare, since some move after it is made.
  _nearby(x0, z0, x1, z1) {
    let grid = this._dyn;
    if (!grid || grid.time !== this.time) {
      grid = this._dyn ||= { cells: new Map(), soldiers: [], vehicles: [], n: 0, pool: [] };
      grid.time = this.time;
      for (const c of grid.cells.values()) {
        c.s.length = 0;
        c.v.length = 0;
        grid.pool.push(c);
      }
      grid.cells.clear();
      const cellAt = (cx, cz) => {
        const k = (cx + 512) * 2048 + cz + 512;
        let c = grid.cells.get(k);
        if (!c) grid.cells.set(k, (c = grid.pool.pop() || { s: [], v: [] }));
        return c;
      };
      const put = (x, z, r, list, item) => {
        const a0 = Math.floor((x - r) / DYN_CELL),
          a1 = Math.floor((x + r) / DYN_CELL),
          b0 = Math.floor((z - r) / DYN_CELL),
          b1 = Math.floor((z + r) / DYN_CELL);
        for (let cz = b0; cz <= b1; cz++) for (let cx = a0; cx <= a1; cx++) cellAt(cx, cz)[list].push(item);
      };
      for (const s of this.soldiers) put(s.body.x, s.body.z, 3.5, 's', s);
      for (const v of this.vehicles) put(v.body.position.x, v.body.position.z, (v.radius || 4) + 2, 'v', v);
    }
    const S = grid.soldiers,
      V = grid.vehicles;
    S.length = 0;
    V.length = 0;
    const mark = ++grid.n;
    const a0 = Math.floor(Math.min(x0, x1) / DYN_CELL),
      a1 = Math.floor(Math.max(x0, x1) / DYN_CELL),
      b0 = Math.floor(Math.min(z0, z1) / DYN_CELL),
      b1 = Math.floor(Math.max(z0, z1) / DYN_CELL);
    for (let cz = b0; cz <= b1; cz++) {
      for (let cx = a0; cx <= a1; cx++) {
        const c = grid.cells.get((cx + 512) * 2048 + cz + 512);
        if (!c) continue;
        for (const o of c.s) if (o._near !== mark) (o._near = mark), S.push(o);
        for (const o of c.v) if (o._near !== mark) (o._near = mark), V.push(o);
      }
    }
    return grid;
  }

  _raycastDynamic(ox, oy, oz, dx, dy, dz, max, p) {
    // (A long ray, not a round's hop: against everything.)
    const near = max <= DYN_REACH ? this._nearby(ox, oz, ox + dx * max, oz + dz * max) : null;
    let best = this._raycastSoldiers(ox, oy, oz, dx, dy, dz, max, p, near ? near.soldiers : this.soldiers);
    for (const v of near ? near.vehicles : this.vehicles) {
      if (v === p.ignoreTarget || (v === p.ignoreVehicle && p.distance < OWN_GUN_CLEAR)) continue;
      const hit = v.raycastArmor(ox, oy, oz, dx, dy, dz, best ? best.t : max);
      if (hit && (!best || hit.t < best.t)) best = hit;
    }
    return best;
  }

  _raycastSoldiers(ox, oy, oz, dx, dy, dz, max, p, among = this.soldiers) {
    let best = null;
    for (const s of among) {
      // (Online, a soldier the server is not sending is not here: net/online.js _putAway.)
      if (s === p.owner || s === p.ignoreTarget || s.hidden) continue;
      // Crews inside tanks are behind armor (hit through the vehicle damage model).
      if (s.vehicle && s.vehicle.def.kind === 'tracked') continue;
      const b = s.body;
      // Quick reject with a bounding sphere around the soldier.
      const cx = b.x - ox,
        cy = b.y + 0.9 - oy,
        cz = b.z - oz;
      const t = cx * dx + cy * dy + cz * dz;
      if (t < -1.5 || t > max + 1.5) continue;
      const px = cx - dx * t,
        py = cy - dy * t,
        pz = cz - dz * t;
      if (px * px + py * py + pz * pz > 1.8 * 1.8) continue;
      const hit = raycastSoldier(s, ox, oy, oz, dx, dy, dz, max);
      if (hit && (!best || hit.t < best.t)) {
        best = hit;
        best.target = s;
      }
    }
    if (best) best.material = 'flesh';
    return best;
  }

  _onImpact(p, info) {
    const fx = this.effects;
    // Online, a round is drawn only: its mark, blood or sparks, nothing more.
    if (p.visual) {
      if (info.kind === 'exit' || info.detonate) return;
      fx.impact(info.material === 'flesh' ? { ...info, effect: 'blood' } : info);
      this.audio?.impact?.(info.material, info.x, info.y, info.z, info.energy);
      return;
    }
    // A thrown grenade knocking off a man or a vehicle: only the knock is heard
    // (it hurts nobody until it goes off).
    if (info.kind === 'bounce' && info.target) {
      this.audio?.impact?.(info.material, info.x, info.y, info.z, info.energy);
      return;
    }
    if (info.target?.isVehicle) {
      this._vehicleImpact(p, info);
      return;
    }
    if (info.detonate) {
      this.explode(info.x, info.y, info.z, p);
      return;
    }
    if (info.target && info.material === 'flesh') {
      if (info.kind !== 'exit') {
        const dmg = info.target.hit(info, p);
        fx.impact({ ...info, effect: 'blood' });
        this.audio?.impact('flesh', info.x, info.y, info.z, info.energy);
        if (p.owner === this.player.soldier && dmg > 0) this.hud.hitMarker(info.target.alive ? 1 : 2);
        // Hit: the HUD points to where the shot came from.
        if (info.target === this.player.soldier && dmg > 0) this.hud?.shotFrom?.(p.ox, p.oz, 'hit', dmg / 40);
        // A bot hit knows someone is shooting at him (and may answer from further off).
        if (p.owner && p.owner.team !== info.target.team) info.target.brain?.shotAt?.(p.owner);
      }
      return;
    }
    if (info.kind === 'exit') {
      fx.impact({ ...info, energy: info.energy * 0.3 });
      return;
    }
    // A hit on a tree trunk: the splinters and the hole come off the round bark, not on the face of
    // the box standing in for it.
    const tr = info.box?.trunk;
    if (tr) {
      const dx = info.x - tr.x,
        dz = info.z - tr.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-4) {
        info.nx = dx / d;
        info.ny = 0;
        info.nz = dz / d;
        info.x = tr.x + info.nx * tr.r;
        info.z = tr.z + info.nz * tr.r;
      }
    }
    fx.impact(info);
    this.mode.onImpact?.(p, info);
    // Bullet holes on hard surfaces (not on soft ground or water).
    const m = info.material;
    if (info.kind !== 'ricochet' && m !== 'water' && m !== 'foliage' && !info.ground) {
      const tint = HOLE_TINT[m] || HOLE_TINT.default;
      const size = 0.02 + Math.min(0.06, p.ammo.diameter * 3) + (m === 'plaster' || m === 'brick' ? 0.04 : 0);
      fx.bulletHole(info.x, info.y, info.z, info.nx, info.ny, info.nz, size, tint);
    }
    if (info.kind === 'ricochet') this.audio?.play('ricochet', info, { volume: 0.6 });
    else this.audio?.impact(m, info.x, info.y, info.z, info.energy);
  }

  // A bullet or shell hitting a vehicle's armor.
  _vehicleImpact(p, info) {
    const v = info.target;
    const fx = this.effects;
    const wasAlive = v.alive;
    const res = v.onHit(info, p);
    this.onVehicleHit?.(v, p, info, wasAlive);
    // Where it struck stays marked: a hole, a gouge or a scorch.
    addHitMark(v, info, p.ammo);
    const big = p.ammo.diameter >= 0.019 || p.ammo.heat;
    fx.impact({ ...info, effect: 'sparks', energy: big ? info.energy * 0.05 : info.energy });
    if (info.kind === 'ricochet') this.audio?.play?.('ricochet', info, { volume: big ? 1 : 0.6 });
    else this.audio?.impact?.('armor', info.x, info.y, info.z, big ? 20000 : info.energy);
    if (big && info.kind === 'penetrate') {
      fx.spawn?.('spark', info.x, info.y, info.z, { count: 30, dir: [info.dirX * 4, info.dirY * 4, info.dirZ * 4], spread: 3, speed: 3 });
      fx.flashLight?.(info.x, info.y, info.z, 12, 8, 0.06);
    }
    if (info.detonate) this.explode(info.x, info.y, info.z, p, v);
    // Our own vehicle hit: point to where it came from (a shell or a hole
    // through the armor in red; small arms rattling off it, pale).
    if (v === this.player?.soldier.vehicle && p.owner !== this.player.soldier) {
      this.hud?.shotFrom?.(p.ox, p.oz, big || info.kind === 'penetrate' ? 'hit' : 'near', big ? 1 : 0.6);
      // A shell, a rocket or anything that came through: a jolt (as a battle
      // on the server gives him: net/online.js). Nothing is written for it.
      if (big || info.kind === 'penetrate') {
        const vc = this.player.vehicleCtl;
        if (vc) {
          vc.shake = Math.max(vc.shake || 0, info.kind === 'penetrate' ? 1 : 0.6);
          vc.shakeT = 0;
        }
      }
    }
    if (p.owner === this.player?.soldier && big) {
      const msg = info.kind === 'penetrate' ? 'Penetration' : info.kind === 'ricochet' ? 'Ricochet' : 'No penetration';
      this.hud?.flash(`${msg} (${Math.round(info.penMM || 0)} mm vs ${Math.round(info.effMM || 0)} mm)`, 2);
      if (info.kind === 'penetrate') this.hud.hitMarker(wasAlive && !v.alive ? 2 : 1);
    }
    this.mode.onImpact?.(p, info);
    return res;
  }

  onVehicleDestroyed(v, attacker, cause) {
    const p = v.body.position;
    const big = v.def.kind === 'tracked';
    if (v.isBike) {
      // A bicycle is simply wrecked; a motorcycle's petrol tank goes up in a
      // burst of flame, not a blast.
      if (!v.def.pedal) {
        this.effects.spawn('fire', p.x, p.y + 0.3, p.z, { count: 5, spread: 1, speed: 1.5, scale: 0.7 });
        this.effects.spawn('smoke', p.x, p.y + 0.5, p.z, { count: 3, spread: 1, speed: 1, scale: 0.6 });
        this.effects.flashLight(p.x, p.y + 0.6, p.z, 10, 8, 0.25);
        this.audio?.play?.('fuelWhoosh', p, { volume: 0.9 });
        charModel(v);
      }
    } else {
      this.effects.explosion(p.x, p.y + 0.5, p.z, big ? (cause === 'ammo' ? 4 : 2.5) : 1.6);
      this.audio?.explosion?.('shellExplosion', p.x, p.y, p.z);
      charModel(v);
    }
    this.hud?.killFeed(attacker, { name: v.def.name, faction: v.def.faction }, { kind: 'vehicle', weapon: { name: cause } });
    // (Not for knocking out his own side's machine.)
    const foe = attacker && (v.occupants?.some((o) => o && o.team !== attacker.team) || (v.def.faction && v.def.faction !== attacker.faction));
    if (foe) attacker.tally?.vehicleKill(v.lastWeapon, attacker);
    if (attacker && attacker === this.player?.soldier) {
      this.hud?.hitMarker(2);
      if (foe) this.hud?.killConfirm?.(v.def.name, { verb: 'Destroyed' });
    }
    // An ammunition explosion throws the turret off.
    if (cause === 'ammo' && v.model.parts?.turret) {
      v.turretFly = { vy: 9 + rand() * 5, vx: (rand() - 0.5) * 3, vz: (rand() - 0.5) * 3, spin: (rand() - 0.5) * 4 };
    }
  }

  onVehicleEvent(v, kind, attacker) {
    if (attacker === this.player?.soldier) this.hud?.flash(kind === 'track' ? 'Track destroyed' : kind === 'fire' ? 'Target on fire' : kind, 2);
    // (His own tank's track or a fire: the tank's picture shows it, ui/hud.js _updateTank.)
    if (this.player?.soldier.vehicle === v && v.def.kind !== 'tracked') this.hud?.flash(kind === 'fire' ? 'We are on fire!' : kind, 2.5);
  }

  _onExpire(p, why) {
    // (Online, blasts come from the server: net/online.js.)
    if (why === 'fuse' && p.ammo.explosive && !p.visual) this.explode(p.x, p.y, p.z, p);
  }

  // Supersonic bullets crack as they pass the listener; slow ones whiz.
  _onSegment(p, x0, y0, z0, x1, y1, z1) {
    if (p.ammo.thrown) return;
    this._botsNearMiss(p, x0, y0, z0, x1, y1, z1);
    const me = this.player?.soldier;
    if (!me || p.owner === me) return;
    const e = this.player.eye;
    const sx = x1 - x0,
      sy = y1 - y0,
      sz = z1 - z0;
    const len2 = sx * sx + sy * sy + sz * sz;
    if (len2 < 1e-9) return;
    let t = ((e.x - x0) * sx + (e.y - y0) * sy + (e.z - z0) * sz) / len2;
    if (t < 0 || t > 1) return;
    const cx = x0 + sx * t - e.x,
      cy = y0 + sy * t - e.y,
      cz = z0 + sz * t - e.z;
    const miss = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (miss < 8 && !p.crackPlayed) {
      p.crackPlayed = true;
      this.audio?.crack(e.x + cx, e.y + cy, e.z + cz, miss, p.speed);
      this.player.suppression = Math.min(1, (this.player.suppression || 0) + (1 - miss / 8) * 0.4);
      // An enemy bullet close by: a pale mark points to where it came from.
      if (miss < 6 && !p.ammo.fragment && (!p.owner || p.owner.team !== me.team)) this.hud?.shotFrom?.(p.ox, p.oz, 'near', 1 - miss / 6);
    }
  }

  // Bullets cracking past bots keep their heads down and give the shooter away.
  _botsNearMiss(p, x0, y0, z0, x1, y1, z1) {
    const sx = x1 - x0,
      sy = y1 - y0,
      sz = z1 - z0;
    const len2 = sx * sx + sy * sy + sz * sz;
    if (len2 < 1e-9) return;
    const mx = (x0 + x1) / 2,
      mz = (z0 + z1) / 2;
    const reach2 = len2 / 4 + 25;
    const among = len2 <= DYN_REACH * DYN_REACH ? this._nearby(Math.min(x0, x1) - 5, Math.min(z0, z1) - 5, Math.max(x0, x1) + 5, Math.max(z0, z1) + 5).soldiers : this.soldiers;
    for (const s of among) {
      if (!s.brain || !s.alive || s === p.owner || (p.owner && s.team === p.owner.team)) continue;
      const b = s.body;
      if ((b.x - mx) ** 2 + (b.z - mz) ** 2 > reach2) continue;
      const ey = b.y + 1.2;
      const t = ((b.x - x0) * sx + (ey - y0) * sy + (b.z - z0) * sz) / len2;
      if (t < 0 || t > 1) continue;
      const miss = Math.hypot(x0 + sx * t - b.x, y0 + sy * t - ey, z0 + sz * t - b.z);
      if (miss > 4) continue;
      s.suppression = Math.min(1, (s.suppression || 0) + (1 - miss / 4) * 0.25);
      if (p.owner) {
        if (s.brain.shotAt) s.brain.shotAt(p.owner);
        else s.brain.aware.set(p.owner, Math.min(1.2, (s.brain.aware.get(p.owner) || 0) + 0.35));
      }
      if (!s.brain.target) s.brain.lookYaw = Math.atan2(sx, sz);
    }
  }

  // HE explosion: blast and fragments (fragments are real projectiles).
  explode(x, y, z, p, skipVehicle = null) {
    const ex = p.ammo.explosive;
    this.effects.explosion(x, y, z, 0.6 + Math.sqrt(ex.blast) * 1.2);
    this.audio?.explosion(ex.blast > 0.3 ? 'shellExplosion' : 'grenadeExplosion', x, y, z);
    // A shell bursting close in front of the gun that fired it (on a wall the
    // gun was laid against): it spares the vehicle that fired it, as the shell
    // itself does (see _raycastDynamic).
    const own = p.ignoreVehicle && p.distance < OWN_GUN_CLEAR ? p.ignoreVehicle : null;
    // Blast: falls off quickly with distance; cover between blocks it.
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      // (Tank crews are behind armor: the blast reaches them through the tank.)
      if (s.vehicle?.def.kind === 'tracked') continue;
      const dx = s.body.x - x,
        dy = s.body.y + 1 - y,
        dz = s.body.z - z;
      const d = Math.hypot(dx, dy, dz);
      if (d > ex.radius * 2) continue;
      if (!this.world.collision.lineOfSight(x, y + 0.2, z, s.body.x, s.body.y + 1, s.body.z)) continue;
      const blast = (ex.blast * (ex.men ?? 1) * 900) / Math.max(1, d * d);
      if (blast > 1) s.damage(blast, { kind: 'explosion', attacker: p.owner, weapon: p.weapon, ox: x, oz: z });
      if (blast > 1 && s === this.player?.soldier) this.hud?.shotFrom?.(x, z, 'hit', blast / 40);
    }
    // Vehicles: blast against thin-skinned ones, tracks of tanks close by.
    for (const v of this.vehicles) {
      if (!v.alive || v === skipVehicle || v === own) continue;
      const vp = v.body.position;
      const d = Math.max(0.5, Math.hypot(vp.x - x, vp.y - y, vp.z - z) - Math.hypot(...v.def.dims) / 4);
      if (d > ex.radius * 1.5) continue;
      const armored = v.def.kind === 'tracked';
      v.damage((ex.blast * (armored ? 60 : 900)) / (d * d), p.owner, 'blast');
    }
    // Fragments.
    const n = Math.min(60, ex.fragments || 30);
    // (Spent below 150 m/s: by then a splinter does a scratch at most, and
    // sixty of them followed through the air for a second and a half more
    // after every burst cost more than the rest of the battle's bullets.)
    const frag = { diameter: 0.004, mass: 0.0008, bc: 0.015, drag: 'G1', maxAge: 1.5, spent: 150, fragment: true };
    for (let i = 0; i < n; i++) {
      const u = rand() * 2 - 1,
        th = rand() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      let dx = r * Math.cos(th),
        dy = Math.abs(u) * 0.8 + 0.05,
        dz = r * Math.sin(th);
      const v = 900 + rand() * 600;
      const f = this.projectiles.fire({ x, y: y + 0.15, z, vx: dx * v, vy: dy * v, vz: dz * v, ammo: frag, owner: p.owner, weapon: p.weapon });
      f.ignoreVehicle = own;
    }
  }

  // A rifle shot from far off (the Recon ribbon: semi-automatic and bolt-action
  // rifles, at LONG_RANGE or more).
  _farShot(a, s, cause) {
    const t = cause?.weapon?.type;
    if (cause?.kind !== 'bullet' || !['semi', 'carbine', 'rifle', 'sniper'].includes(t)) return false;
    return Math.hypot(a.body.x - s.body.x, a.body.z - s.body.z) >= LONG_RANGE;
  }

  // The player hurt: a red flash at the edges, the view jolts, and he grunts.
  onDamage(s, amount, cause) {
    const a = cause?.attacker;
    if (a?.tally && a.team !== s.team) {
      a.tally.damage(cause.weapon, a, amount);
      if (this._farShot?.(a, s, cause)) a.tally.far('dmg', Math.min(amount, 100));
      // (Should someone else finish him, the player has an assist.)
      s.hurtByPlayer = { who: a, t: this.time, weapon: cause.weapon };
    }
    if (s !== this.player?.soldier) return;
    this.hurt(amount);
  }

  // What the player feels when hit (here, or told by the game server online:
  // net/online.js): the red at the edges of the screen, the jolt, the grunt.
  hurt(amount) {
    this.hud?.damage(amount);
    this.player?.flinch?.(amount);
    if (amount >= 4) this.audio?.play?.('hurtGrunt', null, { volume: Math.min(1, 0.45 + amount / 60) });
  }

  // Scores as in the original game: +5 a kill, -10 a team kill, -1 a suicide.
  onDeath(s, cause) {
    const a = cause?.attacker;
    if (a && a !== s) {
      if (a.team !== s.team) {
        a.kills++;
        a.score += 5;
        // The kill mark for the player however he killed (run over, blown up,
        // bled out), not only by a bullet.
        const t = a.tally;
        if (t) {
          t.kill(cause?.weapon, a, !!cause?.headshot);
          // Tactical: a kill while taking a point; Defense: the man killed was
          // taking one; Recon: a rifle kill from far off.
          if (this._onPoint?.(a, true)) t.event('killWhileCapturing');
          if (this._onPoint?.(s, true)) t.event('killCapturing');
          if (this._farShot?.(a, s, cause)) t.far(cause?.headshot ? 'head' : 'kill');
        }
        if (a === this.player?.soldier) {
          this.hud?.hitMarker(2);
          this.hud?.killConfirm?.(s.name, { points: 5, headshot: !!cause?.headshot });
        }
      } else a.score -= 10;
    } else if (a === s) s.score -= 1;
    // A kill assist: a player hurt him in the last 15 s and someone else (or
    // his bleeding) finished him.
    const h = s.hurtByPlayer;
    s.hurtByPlayer = null;
    const me = h?.who;
    if (me?.tally && a !== me && s.team !== me.team && this.time - h.t < 15) {
      me.tally.assist(h.weapon, me);
      if (me === this.player?.soldier) this.hud?.killConfirm?.(s.name, { verb: 'Assist', quiet: true });
    }
    this.hud?.killFeed(a, s, cause);
  }

  // Spent case thrown out of the player's gun (from the ejection port).
  spawnCasing(pos, w, quat) {
    if (!pos || !quat) return;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
    const b = this.player.soldier.body;
    this.casings.ejectCase(pos, right, up, back, w.ammo, new THREE.Vector3(b.vx, b.vy, b.vz));
  }

  // The M1 Garand's en-bloc clip pinging out.
  spawnClip(pos) {
    if (!pos) return;
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const b = this.player.soldier.body;
    this.casings.ejectClip(pos, up, new THREE.Vector3(b.vx, b.vy, b.vz));
  }

  // --- rendering --------------------------------------------------------------------
  render(frameDt) {
    const input = this.input;
    if (this.cameraMode === 'spectate') this._spectate(frameDt);
    else this.player.frameInput(frameDt);
    // Online: what the player does goes to the server before the keys are cleared.
    this.online?.sendInput(frameDt);
    // The map key opens and closes the battle map (hud.js).
    if (input.hit('map')) this.hud.mapOpen = !this.hud.mapOpen;
    input.endFrame();
    for (const v of this.vehicles) {
      v.syncModel(frameDt);
      this.world.footShade?.under(v, v.body.position.distanceTo(this.camera.position));
    }
    if (this.cameraMode === 'first') this.player.render(frameDt);
    else this.camera.updateMatrixWorld();

    const camPos = this.camera.position;
    const fp = this.cameraMode === 'first';
    for (const s of this.soldiers) updateSoldierView(this, s, frameDt, camPos, fp);
    (this.thrownView ||= new ThrownView(this)).update(frameDt, camPos);
    (this.projectileView ||= new ProjectileView(this)).update(frameDt);
    (this.pickupView ||= new PickupView(this)).update(camPos);
    for (const v of this.vehicles) {
      updateVehicleEffects(this, v, frameDt);
      if (this.audio) updateVehicleSound(this, v, frameDt);
    }
    if (this.audio) {
      const c = this.camera;
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion);
      const u = new THREE.Vector3(0, 1, 0).applyQuaternion(c.quaternion);
      this.audio.setListener(c.position.x, c.position.y, c.position.z, f.x, f.y, f.z, u.x, u.y, u.z);
    }
    this.world.vegetation?.underFloors?.(this.vehicles, camPos);
    this.world.update(this.time, camPos);
    this.world.shadows.update();
    this.effects.update(frameDt, camPos, this.world.fogColor);
    if (!this.paused) this.casings.update(frameDt);
    const colors = FACTION_TRACERS;
    const cp = this.camera.position;
    const trails = this.settings.get('bulletTrails') ? { x: cp.x, y: cp.y, z: cp.z, skip: this.player?.soldier } : null;
    this.effects.tracerZoom = this.camera.fov / (this.player?.baseFov || 70);
    this.effects.updateTracers(this.projectiles.active, (p) => colors[p.owner?.faction] || colors.GE, trails);
    this.hud.update(frameDt);
    const vm = this.cameraMode === 'first' && !this.player.soldier.vehicle ? this.player.viewmodel : null;
    this.pipeline.grade.uniforms.uDamage.value = clamp(this.hud.damageFlash, 0, 1);
    // Bleeding hard or nearly dead: the edges of the view blur.
    const me = this.player?.soldier;
    this.pipeline.grade.uniforms.uBlur.value = me?.alive ? clamp(me.bleed / 2.5, 0, 0.6) + (me.health < 25 ? 0.25 : 0) : 0;
    // (The first-person gun and arms only while they are shown: not when killed,
    // scoped, or seen from outside.)
    const fpv = vm?.visible ? vm : null;
    this.pipeline.render(this.world.scene, this.camera, fpv?.scene, fpv?.camera, this.time, { aim: fpv ? fpv.aim : 0, dt: frameDt });
    if (this.loop) soldierWork(this, performance.now() - this.loop.last, frameDt * 1000);
  }

  _spectate(frameDt) {
    const input = this.input;
    const [mx, my] = input.takeMouse();
    const s = this.spectator;
    s.yaw -= mx * 0.0022;
    s.pitch = clamp(s.pitch - my * 0.0022, -1.5, 1.5);
    this.camera.rotation.set(s.pitch, s.yaw, 0);
    const fwd = new THREE.Vector3(0, 0, -1).applyEuler(this.camera.rotation);
    const right = new THREE.Vector3(1, 0, 0).applyEuler(this.camera.rotation);
    const sp = s.speed * (input.is('sprint') ? 5 : 1) * frameDt;
    if (input.is('forward')) this.camera.position.addScaledVector(fwd, sp);
    if (input.is('back')) this.camera.position.addScaledVector(fwd, -sp);
    if (input.is('right')) this.camera.position.addScaledVector(right, sp);
    if (input.is('left')) this.camera.position.addScaledVector(right, -sp);
  }
}

const HOLE_TINT = {
  wood: new THREE.Color(0.55, 0.45, 0.35),
  plank: new THREE.Color(0.55, 0.45, 0.35),
  brick: new THREE.Color(0.75, 0.55, 0.45),
  plaster: new THREE.Color(0.9, 0.88, 0.82),
  stone: new THREE.Color(0.8, 0.8, 0.78),
  concrete: new THREE.Color(0.8, 0.8, 0.78),
  steel: new THREE.Color(0.6, 0.6, 0.62),
  armor: new THREE.Color(0.7, 0.7, 0.72),
  default: new THREE.Color(0.7, 0.68, 0.62),
};

const FACTION_TRACERS = Object.fromEntries(Object.entries(FACTIONS).map(([k, f]) => [k, f.tracer]));
