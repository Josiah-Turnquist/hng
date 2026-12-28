// Where the other soldiers and vehicles of an online battle are shown. The
// server sends where everyone is 30 times a second (a snapshot); they reach
// the page a little late and not evenly spaced, and the page draws 60 times a
// second or more. So others are shown a moment in the past, gliding between
// the two snapshots either side of that moment.
//
// How far in the past: as little as the connection allows. Each snapshot's
// lateness is measured against the promptest lately; the delay is one
// snapshot's time plus the worst lateness of the last few seconds, between
// MIN_DELAY and MAX_DELAY. When a snapshot is later still, others carry on
// the way they were going for up to AHEAD seconds rather than stopping dead
// and then jumping forward; and what is shown is eased toward where the
// snapshots say, so a correction is a nudge, not a jump.
//
//   const shown = new Shown()
//   shown.arrived(snap.time, performance.now() / 1000)   // as each snapshot comes
//   const at = shown.at(snaps, dt)        // each frame: { a, b, t, span, dt }
//   shown.place(body, na, nb, at)         // each soldier: x, y, z, vx, vz of body
//   shown.drive(v, x, y, z, q, vx, vz, at) // each vehicle
export const MIN_DELAY = 0.075; // s
export const MAX_DELAY = 0.15;
export const SNAP = 1 / 30; // s between snapshots
const AHEAD = 0.12; // s others may be carried on past the newest snapshot
const JUMP = 3; // m between two snapshots: he was put somewhere new (a respawn), not moved
const CLIMB = 8; // m/s: a vehicle goes up or down no quicker by itself,
const TURN = 3; // rad/s: and turns no quicker
const TOP_SPEED = 12; // m/s: faster than a man runs (he is riding): his legs are told nothing
const EASE = 14; // 1/s: how fast what is shown closes on where the snapshots say (how high)
const PULL = 22; // 1/s: and over the ground, gathering speed and losing it again
const HOLD = 9; // 1/s: and coming to a stop, no word for long, gentler: the next is mostly just late
const FAR = 0.6; // m: from about here on it gathers no more speed for being further off
const GRIP = 110; // m/s each second: a change of speed quicker than this was no one's doing, but a late update's

// Something drawn at `at` ({ on, x, z, ... }: where it was drawn last, and how fast it
// was meant to go) that belongs at x, z, going vx, vz. As long as it goes as things
// go it is drawn just there. When late updates move it, or stop it, all at once, it
// slides over, with no jerk at either end. False if it was too far off (most, m)
// for that, or not drawn before (at.on): it is there at once.
export function glide(at, x, z, vx, vz, dt, most, hold = false) {
  const ox = at.x + vx * dt - x,
    oz = at.z + vz * dt - z;
  const slides = at.on && dt > 0 && ox * ox + oz * oz < most * most;
  if (slides) {
    // (Of a sudden change of speed: what it cannot have done by itself.)
    const dx = at.vx - vx,
      dz = at.vz - vz,
      d = Math.hypot(dx, dz);
    const odd = d > GRIP * dt ? 1 - (GRIP * dt) / d : 0;
    const wx = at.sx + dx * odd,
      wz = at.sz + dz * odd;
    const pull = (hold ? HOLD : PULL) / Math.sqrt(1 + Math.hypot(ox, oz) / FAR);
    const e = Math.exp(-pull * dt),
      kx = wx + pull * ox,
      kz = wz + pull * oz;
    x += (ox + kx * dt) * e;
    z += (oz + kz * dt) * e;
    at.sx = (wx - pull * kx * dt) * e;
    at.sz = (wz - pull * kz * dt) * e;
  } else at.sx = at.sz = 0;
  at.on = true;
  at.x = x;
  at.z = z;
  at.vx = vx;
  at.vz = vz;
  return slides;
}

export class Shown {
  constructor() {
    this.clock = null; // the battle time shown
    this.delay = MIN_DELAY;
    this.base = null; // the promptest (page time - battle time) lately
    this.spread = 0; // the worst lateness lately (s)
  }

  // A snapshot of battle time `time` came at page time `now` (both s).
  arrived(time, now) {
    const off = now - time;
    // (The promptest creeps up, so two clocks that drift apart are followed.)
    this.base = this.base === null ? off : Math.min(off, this.base + 0.0002);
    const late = Math.min(0.5, off - this.base);
    // (The worst lateness is forgotten over some seconds.)
    this.spread = Math.max(late, this.spread - 0.0004);
    this.delay = Math.min(MAX_DELAY, Math.max(MIN_DELAY, SNAP + 0.01 + this.spread));
  }

  // The two snapshots to show between this frame, and how far along (t: 0 at
  // a, 1 at b, more than 1 when carrying on past the newest).
  at(snaps, dt) {
    const newest = snaps[snaps.length - 1].time;
    const want = newest - this.delay;
    // The shown time runs with the page's clock, steered gently to stay the
    // delay behind the newest snapshot.
    if (this.clock === null || Math.abs(want - this.clock) > 1) this.clock = want;
    else this.clock += dt * (1 + Math.max(-0.1, Math.min(0.1, (want - this.clock) * 2)));
    let a = snaps[0],
      b = snaps[snaps.length - 1];
    if (snaps.length > 1 && this.clock >= newest) a = snaps[snaps.length - 2];
    else
      for (let i = 0; i < snaps.length - 1; i++) {
        if (snaps[i].time <= this.clock && snaps[i + 1].time >= this.clock) {
          a = snaps[i];
          b = snaps[i + 1];
          break;
        }
      }
    const span = b.time - a.time;
    const t = span > 0 ? Math.max(0, Math.min(1 + AHEAD / span, (this.clock - a.time) / span)) : 1;
    return { a, b, t, span, dt };
  }

  // One soldier's body between his two snapshots na and nb: where he is
  // shown, and his speed over the ground for the walking of his legs.
  place(body, na, nb, { t, span, dt }) {
    const dx = nb.x - na.x,
      dy = (nb.y || 0) - (na.y || 0),
      dz = nb.z - na.z;
    // Put somewhere new between the two (a respawn, into or out of a seat): he
    // is there at once, standing, not flown across at thousands of meters a
    // second. (The step from a seat to the ground beside it is short, but it is
    // not his speed either: carried on with it when the next snapshot came late,
    // he was shown up to a third of a meter past where he got out. How he gets
    // from the seat to the ground is drawn by vehicles/mount.js.)
    const jumped = (na.vehicle || 0) !== (nb.vehicle || 0) || dx * dx + dy * dy + dz * dz > JUMP * JUMP;
    let x = nb.x,
      y = nb.y || 0,
      z = nb.z,
      vx = 0,
      vz = 0;
    if (!jumped && span > 0) {
      x = na.x + dx * t;
      y = (na.y || 0) + dy * Math.min(1, t);
      z = na.z + dz * t;
      vx = dx / span;
      vz = dz / span;
    }
    // (No word for so long that he is carried on no further: his legs stop with
    // him, or he would run on the spot until the next one came.)
    const held = t * span >= span + AHEAD - 1e-6;
    const at = (body._shown ||= { on: false, x: 0, y: 0, z: 0, vx: 0, vz: 0, sx: 0, sz: 0, gx: 0, gz: 0 });
    if (jumped) (at.on = false), (at.lies = null);
    // (Fallen a little further on than the server has them: they lie where they were seen to fall.)
    if (at.lies) (x += at.lies.x), (z += at.lies.z);
    const high = at.on ? (at.y - y) * Math.exp(-EASE * dt) : 0;
    const near = glide(at, x, z, held ? 0 : vx, held ? 0 : vz, dt, 2.5, held);
    at.y = near ? y + high : y;
    body.x = at.x;
    body.y = at.y;
    body.z = at.z;
    if (vx * vx + vz * vz > TOP_SPEED * TOP_SPEED || held) vx = vz = 0;
    // (How he went before that, for one who is seen to fall when the word comes: online.js.)
    if (!held) (at.gx = vx), (at.gz = vz);
    body.vx = vx;
    body.vz = vz;
    return jumped;
  }
  // Killed while no word came: they had been carried on past where they fell, and
  // sliding back there pulled a runner over backward. They lie where they are seen
  // to fall instead. vx, vz: how they were going; free(x, z): nothing
  // stands between there and x, z. Told at the frame of their death, after place().
  fell(body, nb, vx, vz, free) {
    const at = body._shown,
      x = at.x - nb.x,
      z = at.z - nb.z,
      far = x * x + z * z;
    if (x * vx + z * vz <= 0 || far > 1.2 * 1.2 || !free(at.x, at.z)) return;
    at.lies = { x, z };
    at.sx = at.sz = 0;
  }

  // One vehicle: at x, y, z, turned as q (kept: it is changed), going vx, vz. It
  // slides over a late update's jump too, and turns over it (it leaped half a
  // meter and its driver with it). put: it was put somewhere new, there at once.
  drive(v, x, y, z, q, vx, vz, { t, span, dt }, put) {
    const at = (v._shown ||= { on: false, x: 0, y: 0, z: 0, vx: 0, vz: 0, sx: 0, sz: 0, q: q.clone(), to: { x: 0, y: 0, z: 0, q: q.clone() }, off: false });
    at.to.x = x;
    at.to.y = y;
    at.to.z = z;
    at.to.q.copy(q);
    if (put) at.on = false;
    const held = t * span >= span + AHEAD - 1e-6;
    const y0 = at.y,
      p = v.body.position;
    if (glide(at, x, z, held ? 0 : vx, held ? 0 : vz, dt, 4, held)) {
      // (Only what is more than it climbs or turns by itself: the rest is as sent.)
      const up = y0 - y,
        more = Math.max(0, Math.abs(up) - CLIMB * dt);
      y += Math.sign(up) * more * Math.exp(-EASE * dt);
      const c = Math.min(1, Math.abs(q.x * at.q.x + q.y * at.q.y + q.z * at.q.z + q.w * at.q.w)),
        off = 2 * Math.acos(c);
      const lag = Math.max(0, off - TURN * dt) * Math.exp(-EASE * dt);
      if (lag > 1e-3) q.slerp(at.q, lag / off);
    }
    at.y = y;
    at.q.copy(q);
    p.set(at.x, y, at.z);
    // (Still on its way there: seen to, even when no update names it any more.)
    at.off = Math.abs(at.x - x) + Math.abs(at.z - z) > 0.002 || Math.abs(y - at.to.y) > 0.002 || Math.abs(q.dot(at.to.q)) < 1 - 1e-7;
  }

  // On to where it belongs, for a vehicle no update speaks of any more.
  rest(v, at) {
    const to = v._shown.to;
    this.drive(v, to.x, to.y, to.z, v.body.quaternion.copy(to.q), 0, 0, at, false);
  }
}
