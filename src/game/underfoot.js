// What is under a man: the ground, or the floor, stairs, bridge or rubble he is
// really on. His drawn model asks for it many times a frame (where each foot
// goes, where a dead man comes to rest), so the few boxes round him are picked
// out once and kept until he has moved on; in the open there are none, and it
// is the bare ground, at no more cost than before.
//
//   const u = new Underfoot(world);
//   u.near(x, y, z, dead, cars);      // each frame: where he is, his feet at y
//   u.walls                            // round a dead man: what he can lie against
//   u.at(x, z)                         // the height of what is under a place by him
//
// What is over his head is never under him: a floor counts when he could step up
// on it from where he is (as his body does: actors/body.js _findGround), or where
// the stairs he is on lead to it (stairs are ramps to the game).
import { FLAG_SOLID, FLAG_FOLIAGE } from '../physics/collision.js';

const STEP = 0.45; // m: what his body steps up on (actors/body.js)
const REACH = 1.4, // m: how far from his feet it is asked for
  REACH_DEAD = 2.6; // (he falls his own length, and slides)
const KEEP = 0.4; // m: he may move this far before the boxes are picked anew,
const AGE = 30; // or this many frames (a wall that broke, a car that came)
// A step's edge falls off over a few centimeters, not all at once: a foot on
// its way over it comes up before it, and nothing leaps.
const EDGE = 0.08,
  FALL = 4;

const _list = [];

// The top of a box at (x, z), or -Infinity where that is off it.
function top(b, x, z) {
  if (x < b.minX - EDGE || x > b.maxX + EDGE || z < b.minZ - EDGE || z > b.maxZ + EDGE) return -Infinity;
  const px = x - b.cx,
    pz = z - b.cz,
    up = b.ay;
  const y = (b.hy - up[0] * px - up[2] * pz) / up[1];
  const u = Math.abs(b.ax[0] * px + b.ax[1] * y + b.ax[2] * pz) - b.hx,
    w = Math.abs(b.az[0] * px + b.az[1] * y + b.az[2] * pz) - b.hz;
  const off = Math.max(u, w);
  return off > EDGE ? -Infinity : b.cy + y - (off > 0 ? off * FALL : 0);
}

export class Underfoot {
  constructor(world) {
    this.hf = world.hf;
    this.collision = world.collision;
    this.boxes = [];
    this.walls = []; // round a dead man: what is solid there and not under him
    this.x = Infinity;
    this.y = this.z = this.age = 0;
    this.dead = this.cars = this.cellar = false;
  }

  near(x, y, z, dead = false, cars = false) {
    if (this.age-- > 0 && dead === this.dead && cars === this.cars && Math.abs(y - this.y) < 0.1 && (x - this.x) ** 2 + (z - this.z) ** 2 < KEEP * KEEP) return;
    Object.assign(this, { x, y, z, dead, cars, age: AGE });
    this.boxes.length = this.walls.length = 0;
    if (!this.collision) return;
    this.cellar = this.hf.getHeight(x, z) > y + STEP;
    const r = (dead ? REACH_DEAD : REACH) + KEEP;
    // (A living man's feet reach no further down than this; a dead one may go over the edge.)
    const list = this.collision.query(x - r, y - (dead ? 12 : 0.7), z - r, x + r, y + STEP + (dead ? 1.5 : 0.8), z + r, _list, FLAG_SOLID);
    if (!list.length) return;
    // The ramps first (stairs, rubble at a breach): what they lead up to counts too.
    let level = y + STEP;
    for (const b of list) {
      if (b.ay[1] < 0.6 || b.ay[1] > 0.995 || (b.owner?.body && !cars)) continue;
      const near = top(b, Math.min(b.maxX, Math.max(b.minX, x)), Math.min(b.maxZ, Math.max(b.minZ, z)));
      // (Its nearest corner may be off it: then by its lower end.)
      if (near > y + STEP || (near === -Infinity && b.minY > y)) continue;
      this.boxes.push(b);
      level = Math.max(level, Math.min(b.maxY, y + r) + 0.05);
    }
    for (const b of list) if (b.ay[1] > 0.995 && b.maxY <= level && !(b.owner?.body && !cars)) this.boxes.push(b);
    if (dead) for (const b of list) if (!b.owner?.body && !(b.flags & FLAG_FOLIAGE) && b.enabled !== false && !this.boxes.includes(b)) this.walls.push(b);
    _list.length = 0;
  }

  at(x, z) {
    const { boxes } = this;
    let h = this.hf.getHeight(x, z);
    if (!boxes.length) return h;
    if (this.cellar) h = -Infinity;
    // (Up a slope or stairs from him no steeper than this.)
    const most = this.y + STEP + Math.hypot(x - this.x, z - this.z);
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.maxY <= h || !b.enabled) continue;
      const t = top(b, x, z);
      if (t > h && t <= most) h = t;
    }
    return h === -Infinity ? this.y : h;
  }
}
