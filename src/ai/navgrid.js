// Walkability grid for the bots: 2 m cells over the play area. A cell is blocked
// by walls and other solid things at body height (grown by a soldier's radius),
// deep water without a bridge over it, and cliffs. Doorways are forced open so
// paths go through doors. A* finds routes; the route is then straightened by
// cutting corners wherever a straight line stays walkable.
//
// A thin wall (a house wall, a parapet, a fence) can stand between the middles
// of two open cells without blocking either. So the men's grid also notes which
// steps from a cell to the next go through something (cut), and no route takes
// them. (The vehicles keep so far off everything that no wall is missed.)
import { FLAG_SOLID, FLAG_WALKABLE, RayHit } from '../physics/collision.js';

const _ray = new RayHit();
const _boxes = [];

const SQRT2 = Math.SQRT2;
// How wide a berth (m) the vehicles' grid gives tree trunks: enough that a tank
// keeping to its route passes a trunk with room to spare.
// (Wider closes too much: at 2.4 m the attackers' way in through the woods was
// cut off from the rest of the map for vehicles.)
export const VEHICLE_TREE_BERTH = 2;
// Cells searched in one step of the battle for the routes being worked out a
// little at a time (findPathSoon): about a millisecond's worth, more for each
// search waiting, up to a limit.
const SLICE = 3000,
  SLICE_MORE = 2500,
  SLICE_MAX = 14000;
// A finished route is handed over only if the asker is still within this many
// meters of the way it goes (from where he asked, along it): he walks on while
// it is worked out, but one asked for before he was killed started across the map.
const START_SLACK = 10;
// How near (m) the middle of a man may come to a thing on his way past it, in
// judging a step or a straight line: a little less than his own radius, since
// he slides round a corner he brushes.
const BRUSH = 0.25;
// The same from where he stands (he may be pressed against the wall).
const BRUSH_START = 0.1;
// A door this far (m) above the ground is on an upper floor.
const UPSTAIRS = 2.4;
// How much higher (m) than the ground beside it a bridge's deck may be to be
// walked onto there, and how high above the floor a part of a house must reach
// to be a wall whatever the builder says (a floor over a cellar does not).
const ONTO_DECK = 0.9;
const TALL = 2;
// A floor this far (m) above or below him is not the one he stands on.
const OTHER_LEVEL = 1.6;
// Half the width (m) of what he slides round by himself: a trunk, a post.
const SLIM = 0.4;
// How far off (cells) to look for a cell he can get to from where he stands.
const START_LOOK = 3;
const UNDER_LOOK = 10;
// Cells the search heap has room for at first (it grows by doubling).
const HEAP_START = 4096;

export class NavGrid {
  constructor(world, { radius, cell = 2, centerX = 0, centerZ = 0 } = {}) {
    this.world = world;
    this.cell = cell;
    const half = Math.ceil(radius / cell) * cell;
    this.minX = centerX - half;
    this.minZ = centerZ - half;
    this.n = Math.round((2 * half) / cell);
    const N = this.n * this.n;
    this.cost = new Uint8Array(N); // 0 blocked, else step cost x10
    this.floorY = new Float32Array(N);
    this.doorAt = new Map(); // cell -> {x, z} of a doorway center
    this.cut = null; // men's grid: per cell, a bit for each of its eight steps (DX, DZ) that goes through something, and 256 times that bit for one round a corner that a doorway allows
    // Search scratch (reused between searches). seen: which search last
    // reached a cell, 2 * its number, plus one once the cell is done with.
    // The heap of cells still to look at starts small and grows as a search
    // needs it, up to a cell's worth each (most searches use a few thousand).
    // (A search can be paused between steps and taken up again (tick), and
    // the men's and the vehicles' grids each have one under way at once, so
    // two grids cannot share one set of these.)
    this.g = new Float32Array(N);
    this.parent = new Int32Array(N);
    this.seen = new Uint32Array(N);
    this.gen = 0;
    this.heap = new Int32Array(Math.min(N, HEAP_START));
    this.heapF = new Float32Array(Math.min(N, HEAP_START));
    // Routes asked for with findPathSoon: the one being worked out, those
    // waiting their turn, and the finished ones not yet collected.
    this.job = null;
    this.queue = [];
    this.answers = new Map();
    this.ticks = 0;
    this.closedOff = []; // places closed for a while (closeFor): { cells, was, until }
  }

  index(x, z) {
    const ix = Math.floor((x - this.minX) / this.cell),
      iz = Math.floor((z - this.minZ) / this.cell);
    if (ix < 0 || iz < 0 || ix >= this.n || iz >= this.n) return -1;
    return iz * this.n + ix;
  }

  cellX(i) {
    return this.minX + ((i % this.n) + 0.5) * this.cell;
  }

  cellZ(i) {
    return this.minZ + (Math.floor(i / this.n) + 0.5) * this.cell;
  }

  walkable(x, z) {
    const i = this.index(x, z);
    return i >= 0 && this.cost[i] > 0;
  }

  // Build from the terrain, water, solid boxes (and the village's own lists of
  // blockers and doors when given).
  // (treeRadius: how wide a berth tree trunks are given, when wider than
  // agentRadius: a vehicle can back off a wall, but among trunks it has
  // nowhere to turn.)
  // (startHop: how far, in meters, a route may begin from where its asker
  // stands when he is in a pocket cut off from where he is going: a vehicle
  // backed in among trees, whose berths join up round it, would otherwise be
  // told there is no way to anywhere, and stand there for the rest of the
  // battle. Not for men on foot, whose pockets have walls.)
  // (minHeight: how far above the ground a thing must stand to be in the
  // way: for men, what they cannot step or vault over; for vehicles less, since
  // a tank that takes a garden wall for nothing sits on it with its tracks in
  // the air.)
  // (thinWalls: note the steps that go through something thin, see the top.)
  build({ blockers = null, doors = [], agentRadius = 0.35, treeRadius = 0, startHop = 0, minHeight = 0.9, maxSlopeDeg = 38, thinWalls = agentRadius < this.cell * Math.SQRT1_2 } = {}) {
    this.startHop = startHop;
    this.minHeight = minHeight;
    const { world, n, cell } = this;
    const hf = world.hf;
    const coll = world.collision;
    const maxRise = Math.tan((maxSlopeDeg * Math.PI) / 180) * cell;
    // 1. Ground: slope and water.
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const i = iz * n + ix;
        const x = this.minX + (ix + 0.5) * cell,
          z = this.minZ + (iz + 0.5) * cell;
        const h = hf.getHeight(x, z);
        this.floorY[i] = h;
        let c = 10;
        const rise = Math.max(Math.abs(hf.getHeight(x + cell * 0.5, z) - hf.getHeight(x - cell * 0.5, z)), Math.abs(hf.getHeight(x, z + cell * 0.5) - hf.getHeight(x, z - cell * 0.5)));
        if (rise > maxRise) c = 0;
        else if (rise > maxRise * 0.6) c = 18; // steep: slow going
        const wl = world.waterLevelAt?.(x, z);
        if (wl !== null && wl !== undefined && c > 0) {
          const depth = wl - h;
          if (depth > 1.1) c = 0;
          else if (depth > 0.3) c = 30; // wading: avoid unless needed
        }
        this.cost[i] = c;
      }
    }
    // 2. Walkable decks (bridges) open cells over water or gaps.
    for (const b of coll.boxes) {
      if (!(b.flags & FLAG_WALKABLE) || !b.enabled) continue;
      if (b.owner?.isVehicle) continue;
      this._raster(b.cx, b.cz, b.hx, b.hz, b.ax, b.az, -0.1, (i, x, z) => {
        const top = b.maxY;
        const ground = hf.getHeight(x, z);
        if (top > ground + 0.4 && top < ground + 12 && this.cost[i] === 0) {
          // Only a deck if it's a broad, flat surface.
          if (b.hx > 0.8 && b.hz > 0.8 && Math.abs(b.ay[1]) > 0.97) {
            this.cost[i] = 10;
            this.floorY[i] = top;
          }
        }
      });
    }
    // For men: a bridge's cells over the banks are its deck too, not the ground
    // under it (a route went from the foot of the abutment "onto" the deck).
    const decks = new Set();
    if (thinWalls)
      for (const b of coll.boxes) {
        if (b.village?.nav !== false || !b.village.tag?.startsWith('bridge') || Math.abs(b.ay[1]) < 0.97 || b.hx < 0.8 || b.hz < 0.8) continue;
        this._raster(b.cx, b.cz, b.hx, b.hz, b.ax, b.az, 0, (i, x, z) => {
          if (b.maxY < hf.getHeight(x, z) + 0.4 || (decks.has(i) && b.maxY <= this.floorY[i])) return;
          this.cost[i] = 10;
          this.floorY[i] = b.maxY;
          decks.add(i);
        });
      }
    // 3. Solid things at body height (grown by the agent's radius). Body height
    // is measured from each cell's own floor, so a bridge's piers and the
    // masonry under its deck don't cut the deck, and overhangs don't block.
    const list = blockers || this._blockersFromWorld();
    for (const b of list) {
      const ax = [Math.cos(b.yaw), 0, -Math.sin(b.yaw)];
      const az = [Math.sin(b.yaw), 0, Math.cos(b.yaw)];
      const lo = b.minY ?? -Infinity,
        hi = b.maxY ?? Infinity;
      this._raster(b.cx, b.cz, b.hx, b.hz, ax, az, b.tree ? Math.max(agentRadius, treeRadius) : agentRadius, (i) => {
        const f = this.floorY[i];
        if (lo > f + 0.6 || hi < f + minHeight) return;
        this.cost[i] = 0;
      });
    }
    // 4. Doorways: open a short corridor through each door.
    const doorOf = new Map();
    for (const d of doors) {
      const fx = Math.sin(d.yaw),
        fz = Math.cos(d.yaw);
      // (Not a door upstairs: it would open the wall below it.)
      if (d.y > (world.hf.getHeight(d.x, d.z) ?? d.y) + UPSTAIRS) continue;
      for (let s = -1.6; s <= 1.6; s += cell * 0.4) {
        const i = this.index(d.x + fx * s, d.z + fz * s);
        if (i < 0) continue;
        if (this.cost[i] === 0) this.cost[i] = 12;
        this.doorAt.set(i, { x: d.x + fx * s, z: d.z + fz * s });
        if (!doorOf.has(i)) doorOf.set(i, new Set());
        doorOf.get(i).add(d);
      }
    }
    // 5. Prefer to keep off walls: cells next to blocked ones cost a little more.
    const next = this.cost.slice();
    for (let iz = 1; iz < n - 1; iz++)
      for (let ix = 1; ix < n - 1; ix++) {
        const i = iz * n + ix;
        if (!this.cost[i] || this.doorAt.has(i)) continue;
        if (!this.cost[i - 1] || !this.cost[i + 1] || !this.cost[i - n] || !this.cost[i + n]) next[i] = Math.min(250, this.cost[i] + 6);
      }
    this.cost = next;
    if (thinWalls) this._cutSteps(list, doorOf, decks);
    this._label();
  }

  // Where a route through a cell goes: its middle, or the middle of its doorway.
  _spot(i) {
    return this.doorAt.get(i) || { x: this.cellX(i), z: this.cellZ(i) };
  }

  // Note the steps between open cells that go through one of the blockers.
  // (Through a doorway itself nothing is cut: its frame is close on both sides.)
  _cutSteps(list, doorOf, decks) {
    const { n, cell, cost, floorY } = this;
    const cut = (this.cut = new Uint16Array(n * n));
    // (A doorway standing at an angle to the grid may lead from a cell to the
    // next one across a corner.)
    const oneDoor = (i, j) => {
      const a = doorOf.get(i),
        b = a && doorOf.get(j);
      if (b) for (const d of a) if (b.has(d)) return true;
      return false;
    };
    for (const i of doorOf.keys())
      for (let k = 4; k < 8; k++) if (oneDoor(i, i + DZ[k] * n + DX[k])) cut[i] |= 256 << k;
    // On or off a bridge only where its deck meets the ground.
    for (const i of decks)
      for (let k = 0; k < 8; k++) {
        const j = i + DZ[k] * n + DX[k];
        if (Math.abs(floorY[i] - floorY[j]) < ONTO_DECK) continue;
        cut[i] |= 1 << k;
        cut[j] |= 1 << BACK[k];
      }
    const reach = cell + BRUSH + 0.8; // (0.8: how far off a cell's middle its doorway may be, about)
    for (const b of [...list, ...this.world.collision.boxes.filter(inside)]) {
      if (slipRound(b)) continue;
      const c = Math.cos(b.yaw),
        s = Math.sin(b.yaw);
      const rx = Math.abs(c) * b.hx + Math.abs(s) * b.hz + reach,
        rz = Math.abs(s) * b.hx + Math.abs(c) * b.hz + reach;
      const x0 = Math.max(1, Math.floor((b.cx - rx - this.minX) / cell)),
        x1 = Math.min(n - 2, Math.floor((b.cx + rx - this.minX) / cell));
      const z0 = Math.max(0, Math.floor((b.cz - rz - this.minZ) / cell)),
        z1 = Math.min(n - 2, Math.floor((b.cz + rz - this.minZ) / cell));
      for (let iz = z0; iz <= z1; iz++)
        for (let ix = x0; ix <= x1; ix++) {
          const i = iz * n + ix;
          if (!cost[i]) continue;
          for (const k of FORWARD) {
            const j = i + DZ[k] * n + DX[k];
            if (!cost[j] || cut[i] & (1 << k)) continue;
            if (!this._blocks(b, (floorY[i] + floorY[j]) / 2)) continue;
            if (oneDoor(i, j)) continue;
            const p = this._spot(i),
              q = this._spot(j);
            if (!crosses(b, c, s, p.x, p.z, q.x, q.z, BRUSH)) continue;
            cut[i] |= 1 << k;
            cut[j] |= 1 << BACK[k];
          }
        }
    }
  }

  // Does it stop a man standing at that height?
  _blocks(b, floor) {
    if (b.minY > floor + 0.6) return false;
    return b.maxY >= floor + (inside(b) && !isFurniture(b) ? TALL : this.minHeight - 0.05);
  }

  // Can a man go straight from one place to the other, measured against the
  // walls themselves and not the cells? (Short ways: a few meters at a time.)
  _clear(x0, z0, x1, z1, pad = BRUSH, y0, y1) {
    const pieces = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 8));
    for (let k = 0; k < pieces; k++) {
      const ax = x0 + ((x1 - x0) * k) / pieces,
        az = z0 + ((z1 - z0) * k) / pieces,
        bx = x0 + ((x1 - x0) * (k + 1)) / pieces,
        bz = z0 + ((z1 - z0) * (k + 1)) / pieces;
      const i = this.index((ax + bx) / 2, (az + bz) / 2);
      if (i < 0) return false;
      const f = y0 === undefined ? this.floorY[i] : y0 + ((y1 - y0) * (k + 0.5)) / pieces;
      for (const b of this.world.collision.query(Math.min(ax, bx) - pad, f, Math.min(az, bz) - pad, Math.max(ax, bx) + pad, f + 2, Math.max(az, bz) + pad, _boxes, FLAG_SOLID)) {
        if (!(inTheWay(b) || inside(b)) || slipRound(b) || !this._blocks(b, f)) continue;
        if (crosses(b, Math.cos(b.yaw), Math.sin(b.yaw), ax, az, bx, bz, pad)) return false;
      }
    }
    return true;
  }

  // Connected areas (cells joined by open neighbors, as paths move). A search
  // between areas that don't connect gives up at once instead of flooding the
  // map, and inMainArea() tells big open areas from pockets boxed in by walls.
  _label() {
    const { n, cost, cut } = this;
    const N = n * n;
    const comp = new Int32Array(N).fill(-1);
    const sizes = [];
    const q = new Int32Array(N);
    for (let s = 0; s < N; s++) {
      if (!cost[s] || comp[s] >= 0) continue;
      const id = sizes.length;
      let head = 0,
        tail = 0;
      q[tail++] = s;
      comp[s] = id;
      while (head < tail) {
        const c = q[head++];
        const cx = c % n;
        if (cut && cut[c]) {
          // (Beside a thin wall: step by step, as a search goes.)
          const cz = (c - cx) / n;
          for (let k = 0; k < 8; k++) {
            const nx = cx + DX[k],
              nz = cz + DZ[k];
            if (nx < 0 || nz < 0 || nx >= n || nz >= n || cut[c] & (1 << k)) continue;
            const j = nz * n + nx;
            if (!cost[j] || comp[j] >= 0 || (k > 3 && (!cost[cz * n + nx] || !cost[nz * n + cx]) && !(cut[c] & (256 << k)))) continue;
            comp[j] = id;
            q[tail++] = j;
          }
          continue;
        }
        if (cx > 0 && cost[c - 1] && comp[c - 1] < 0) (comp[c - 1] = id), (q[tail++] = c - 1);
        if (cx < n - 1 && cost[c + 1] && comp[c + 1] < 0) (comp[c + 1] = id), (q[tail++] = c + 1);
        if (c >= n && cost[c - n] && comp[c - n] < 0) (comp[c - n] = id), (q[tail++] = c - n);
        if (c < N - n && cost[c + n] && comp[c + n] < 0) (comp[c + n] = id), (q[tail++] = c + n);
      }
      sizes.push(tail);
    }
    this.comp = comp;
    this.compSize = sizes;
    this.mainSize = sizes.reduce((a, b) => Math.max(a, b), 0);
  }

  inMainArea(x, z) {
    const i = this.index(x, z);
    return i >= 0 && this.cost[i] > 0 && this.compSize[this.comp[i]] >= this.mainSize * 0.2;
  }

  _blockersFromWorld() {
    const out = [];
    for (const b of this.world.collision.boxes) {
      if (!inTheWay(b)) continue;
      out.push({ cx: b.cx, cz: b.cz, hx: b.hx, hz: b.hz, yaw: b.yaw, minY: b.minY, maxY: b.maxY, flags: b.flags, tree: !!b.tree || b.village?.tag === 'tree', village: b.village });
    }
    return out;
  }

  // Call fn for each cell whose center lies in an oriented rectangle grown by pad.
  _raster(cx, cz, hx, hz, ax, az, pad, fn) {
    const ex = hx + pad,
      ez = hz + pad;
    if (ex <= 0 || ez <= 0) return;
    const rx = Math.abs(ax[0]) * ex + Math.abs(az[0]) * ez;
    const rz = Math.abs(ax[2]) * ex + Math.abs(az[2]) * ez;
    const { cell, n } = this;
    const x0 = Math.max(0, Math.floor((cx - rx - this.minX) / cell)),
      x1 = Math.min(n - 1, Math.floor((cx + rx - this.minX) / cell));
    const z0 = Math.max(0, Math.floor((cz - rz - this.minZ) / cell)),
      z1 = Math.min(n - 1, Math.floor((cz + rz - this.minZ) / cell));
    for (let iz = z0; iz <= z1; iz++)
      for (let ix = x0; ix <= x1; ix++) {
        const x = this.minX + (ix + 0.5) * cell - cx,
          z = this.minZ + (iz + 0.5) * cell - cz;
        const lx = x * ax[0] + z * ax[2],
          lz = x * az[0] + z * az[2];
        if (Math.abs(lx) <= ex && Math.abs(lz) <= ez) fn(iz * n + ix, x + cx, z + cz);
      }
  }

  // Nearest walkable cell to a point (searching outward in rings).
  nearestWalkable(x, z, maxR = 20) {
    const i0 = this.index(x, z);
    if (i0 >= 0 && this.cost[i0]) return i0;
    const n = this.n;
    const ix = Math.floor((x - this.minX) / this.cell),
      iz = Math.floor((z - this.minZ) / this.cell);
    for (let r = 1; r <= maxR; r++) {
      let best = -1,
        bd = Infinity;
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const jx = ix + dx,
            jz = iz + dz;
          if (jx < 0 || jz < 0 || jx >= n || jz >= n) continue;
          const j = jz * n + jx;
          if (!this.cost[j]) continue;
          const d = dx * dx + dz * dz;
          if (d < bd) {
            bd = d;
            best = j;
          }
        }
      if (best >= 0) return best;
    }
    return -1;
  }

  // For a man on foot: the nearest open cell he can walk straight to from
  // here (and back), not one on the other side of the wall he stands at.
  // (y: how high he stands, when known: beside a bridge he is not on it.)
  _cellBy(x, z, y) {
    const i0 = this.index(x, z);
    if (i0 < 0) return this.nearestWalkable(x, z);
    // (Nothing near: the cell he is in.)
    if (this.cost[i0] === 10 && !this.cut[i0] && !(Math.abs(this.floorY[i0] - y) > OTHER_LEVEL)) return i0;
    const n = this.n;
    const ix = i0 % n,
      iz = (i0 - ix) / n;
    // (Under a bridge the grid knows only the deck over him: then a longer
    // look round for open ground, up the bank too.)
    for (const R of y === undefined ? [START_LOOK] : [START_LOOK, UNDER_LOOK]) {
      const near = [];
      for (let dz = -R; dz <= R; dz++)
        for (let dx = -R; dx <= R; dx++) {
          const jx = ix + dx,
            jz = iz + dz;
          if (jx < 0 || jz < 0 || jx >= n || jz >= n) continue;
          const j = jz * n + jx;
          if (!this.cost[j]) continue;
          const off = Math.abs(this.floorY[j] - y);
          if (off > OTHER_LEVEL && (R === START_LOOK || off > R || Math.abs(this.floorY[j] - this.world.hf.getHeight(this.cellX(j), this.cellZ(j))) > 0.3)) continue;
          const p = this._spot(j);
          near.push({ j, p, d: j === i0 ? -1 : Math.hypot(p.x - x, p.z - z) });
        }
      near.sort((a, b) => a.d - b.d);
      for (const { j, p } of near) if (R === START_LOOK ? this._clear(x, z, p.x, p.z, BRUSH_START) : this._clear(x, z, p.x, p.z, BRUSH, y, this.floorY[j])) return j;
    }
    return this.nearestWalkable(x, z);
  }

  // Where a route begins. For a vehicle standing where the grid lets nobody
  // be (hard up against a wall, a hedge bank or a tree, inside the room the
  // grid leaves round them): the nearest open cell it can get to in a straight
  // line, not the nearest of all, which may be on the far side of the wall
  // (its route then began through the wall, and it pushed at it for minutes).
  _startCell(sx, sz, y) {
    if (this.cut) return this._cellBy(sx, sz, y);
    const i0 = this.index(sx, sz);
    if ((i0 >= 0 && this.cost[i0]) || !this.startHop) return this.nearestWalkable(sx, sz);
    const n = this.n;
    const R = Math.ceil(this.startHop / this.cell);
    const ix = Math.floor((sx - this.minX) / this.cell),
      iz = Math.floor((sz - this.minZ) / this.cell);
    const near = [];
    for (let dz = -R; dz <= R; dz++)
      for (let dx = -R; dx <= R; dx++) {
        const jx = ix + dx,
          jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= n || jz >= n || dx * dx + dz * dz > R * R) continue;
        const j = jz * n + jx;
        if (this.cost[j]) near.push(j);
      }
    const d2 = (j) => (this.cellX(j) - sx) ** 2 + (this.cellZ(j) - sz) ** 2;
    near.sort((a, b) => d2(a) - d2(b));
    const hf = this.world.hf;
    const coll = this.world.collision;
    const y0 = hf.getHeight(sx, sz) + 0.6;
    for (let k = 0; k < near.length && k < 48; k++) {
      const j = near[k];
      const cx = this.cellX(j),
        cz = this.cellZ(j);
      const cy = hf.getHeight(cx, cz) + 0.6;
      const dx = sx - cx,
        dy = y0 - cy,
        dz = sz - cz;
      const len = Math.hypot(dx, dy, dz);
      // (From the cell back to him: his own hull, and other vehicles, are no wall.)
      if (len < 0.5 || !coll.raycast(cx, cy, cz, dx / len, dy / len, dz / len, len, _ray, FLAG_SOLID, false) || _ray.box?.owner?.isVehicle) return j;
    }
    return this.nearestWalkable(sx, sz);
  }

  // Close the cells round a point for some seconds: a vehicle has found
  // something there the grid did not know was in its way, and the routes
  // worked out meanwhile go round it. now: the battle's clock.
  closeFor(x, z, radius, seconds, now) {
    const n = this.n;
    const R = Math.ceil(radius / this.cell);
    const ix = Math.floor((x - this.minX) / this.cell),
      iz = Math.floor((z - this.minZ) / this.cell);
    const cells = [],
      was = [];
    for (let dz = -R; dz <= R; dz++)
      for (let dx = -R; dx <= R; dx++) {
        const jx = ix + dx,
          jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= n || jz >= n) continue;
        const j = jz * n + jx;
        if (!this.cost[j] || (this.cellX(j) - x) ** 2 + (this.cellZ(j) - z) ** 2 > radius * radius) continue;
        cells.push(j);
        was.push(this.cost[j]);
        this.cost[j] = 0;
      }
    if (cells.length) this.closedOff.push({ cells, was, until: now + seconds });
  }

  _reopen(now) {
    for (let k = this.closedOff.length - 1; k >= 0; k--) {
      const c = this.closedOff[k];
      if (now < c.until) continue;
      for (let i = 0; i < c.cells.length; i++) this.cost[c.cells[i]] = c.was[i];
      this.closedOff.splice(k, 1);
    }
  }

  // The nearest open cell of one connected area, within maxR cells, or -1.
  _nearestOf(x, z, area, maxR) {
    const n = this.n;
    const ix = Math.floor((x - this.minX) / this.cell),
      iz = Math.floor((z - this.minZ) / this.cell);
    let best = -1,
      bd = Infinity;
    for (let dz = -maxR; dz <= maxR; dz++)
      for (let dx = -maxR; dx <= maxR; dx++) {
        const jx = ix + dx,
          jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= n || jz >= n) continue;
        const j = jz * n + jx;
        const d = dx * dx + dz * dz;
        if (d >= bd || d > maxR * maxR || !this.cost[j] || this.comp[j] !== area) continue;
        bd = d;
        best = j;
      }
    return best;
  }

  // A* from (sx, sz) to (gx, gz). Returns [{x, z}, ...] or null. With partial,
  // a search that runs out of steps returns the route to the point it got
  // closest to the goal (flagged .partial), to walk while planning on from there.
  // All of it at once: a long route across the map takes tens of milliseconds,
  // which is a stutter in a battle. The bots ask with findPathSoon instead.
  findPath(sx, sz, gx, gz, maxExpand = 80000, { partial = false, y } = {}) {
    // (The search's working data is shared: one part way through starts again.)
    const R = this.shared || this;
    if (R.job) R.job.restart = true;
    const job = this._begin(sx, sz, gx, gz, maxExpand, partial, y);
    if (job.done) return job.path;
    this._advance(job, Infinity);
    return this._finish(job);
  }

  // The same route, worked out a little each step of the battle (tick) and
  // handed over when it is ready: undefined while it is being worked out, then
  // what findPath would have returned (and lastFail as it would have set it).
  // who: whoever is asking (one search each; asking again while waiting is
  // how to collect the answer).
  // (A grid made from another and sharing its working data, shared, as the
  // bikes' is from the vehicles': the two take turns through the one queue.)
  findPathSoon(who, sx, sz, gx, gz, maxExpand = 80000, { partial = false, y } = {}) {
    const R = this.shared || this;
    const moved = (o) => Math.hypot(o.gx - gx, o.gz - gz) > 20;
    const done = R.answers.get(who);
    if (done) {
      R.answers.delete(who);
      // (An answer to somewhere he no longer wants to go, or from somewhere he
      // no longer is, is dropped.)
      if (!moved(done) && offRoute(done, sx, sz) <= START_SLACK) {
        this.lastFail = done.fail;
        return done.path;
      }
    }
    const ask = { who, grid: this, sx, sz, gx, gz, maxExpand, partial, y };
    const waiting = R.queue.findIndex((q) => q.who === who);
    if (R.job?.who === who) {
      if (moved(R.job.ask)) {
        R.job.ask = ask;
        R.job.restart = true;
      }
    } else if (waiting >= 0) {
      if (moved(R.queue[waiting])) R.queue[waiting] = ask;
    } else R.queue.push(ask);
    this.lastFail = 'thinking';
    return undefined;
  }

  // Forget whatever this asker was waiting for (he was killed and is back
  // somewhere else).
  forget(who) {
    const R = this.shared || this;
    R.answers.delete(who);
    const i = R.queue.findIndex((q) => q.who === who);
    if (i >= 0) R.queue.splice(i, 1);
    if (R.job?.who === who) R.job.cancel = true;
  }

  // One step's share of the searches waiting (called once a step by the game).
  // More of them waiting (a whole side setting off at once): a bigger share,
  // so nobody stands about for long.
  tick(now) {
    if (this.shared) return;
    this.ticks++;
    if (this.closedOff.length && now !== undefined) this._reopen(now);
    if (this.answers.size) for (const [who, a] of this.answers) if (this.ticks - a.at > 1200) this.answers.delete(who);
    let budget = Math.min(SLICE_MAX, SLICE + SLICE_MORE * this.queue.length);
    while (budget > 0) {
      let job = this.job;
      if (!job) {
        const q = this.queue.shift();
        if (!q) return;
        job = q.grid._begin(q.sx, q.sz, q.gx, q.gz, q.maxExpand, q.partial, q.y);
        job.who = q.who;
        job.ask = q;
        budget -= 200;
        if (job.done) {
          this.answers.set(q.who, { path: job.path, fail: q.grid.lastFail, at: this.ticks, gx: q.gx, gz: q.gz, sx: q.sx, sz: q.sz });
          continue;
        }
        this.job = job;
      } else if (job.cancel) {
        this.job = null;
        continue;
      } else if (job.restart) {
        const q = job.ask;
        this.job = null;
        this.queue.unshift(q);
        continue;
      }
      // The search, then (in a step of its own: it can take as long) the tidying of its route.
      if (!job.over) {
        const before = job.expanded;
        job.ask.grid._advance(job, budget);
        budget -= job.expanded - before + 1;
        if (!job.over) return;
        if (job.found || job.partial) return;
      }
      this.job = null;
      const path = job.ask.grid._finish(job);
      this.answers.set(job.who, { path, fail: job.ask.grid.lastFail, at: this.ticks, gx: job.ask.gx, gz: job.ask.gz, sx: job.ask.sx, sz: job.ask.sz });
      return;
    }
  }

  // The start of a search: its state, or (done) the answer where there is
  // nothing to search.
  _begin(sx, sz, gx, gz, maxExpand, partial, y) {
    const n = this.n;
    let start = this._startCell(sx, sz, y);
    const goal = this.cut ? this._cellBy(gx, gz) : this.nearestWalkable(gx, gz);
    // Why the last search failed: 'blocked' (no open cell nearby), 'apart' (the
    // two ends are in areas that don't connect) or 'limit' (too long a route).
    this.lastFail = null;
    if (start < 0 || goal < 0) {
      this.lastFail = 'blocked';
      return { done: true, path: null };
    }
    if (start === goal) return { done: true, path: [{ x: gx, z: gz }] };
    if (this.comp && this.comp[start] !== this.comp[goal]) {
      // (A vehicle in a pocket: from the nearest cell that does join up.)
      const out = this.startHop ? this._nearestOf(sx, sz, this.comp[goal], Math.ceil(this.startHop / this.cell)) : -1;
      if (out < 0) {
        this.lastFail = 'apart';
        return { done: true, path: null };
      }
      start = out;
    }
    const gen = ++this.gen;
    const gxI = goal % n,
      gzI = Math.floor(goal / n);
    const dx = Math.abs((start % n) - gxI),
      dz = Math.abs(Math.floor(start / n) - gzI);
    const h0 = 10 * (dx + dz) + (10 * SQRT2 - 20) * Math.min(dx, dz);
    this.seen[start] = 2 * gen;
    this.g[start] = 0;
    this.parent[start] = -1;
    this.heap[0] = start;
    this.heapF[0] = h0;
    return { sx, sz, gx, gz, maxExpand, partial, start, goal, gen, gxI, gzI, size: 1, expanded: 0, best: start, bestH: h0, found: false, over: false };
  }

  // Carry a search on by up to `budget` cells. job.over once it has found the
  // goal, run out of cells or reached its limit.
  _advance(job, budget) {
    const n = this.n;
    const { g, parent, seen, cost, cut } = this;
    let { heap, heapF } = this;
    const { gen, goal, gxI, gzI, maxExpand } = job;
    const open = 2 * gen,
      done = open + 1;
    const N = n * n;
    const h = (i) => {
      const dx = Math.abs((i % n) - gxI),
        dz = Math.abs(Math.floor(i / n) - gzI);
      return 10 * (dx + dz) + (10 * SQRT2 - 20) * Math.min(dx, dz);
    };
    let size = job.size;
    const push = (i, f) => {
      // (More room, up to a cell's worth: as many as the heap ever held.
      // Made on the grid whose scratch this is: the bikes' grid uses the
      // vehicles'.)
      if (size >= heap.length && heap.length < N) {
        const R = this.shared || this;
        const len = Math.min(N, heap.length * 2);
        const h2 = new Int32Array(len),
          f2 = new Float32Array(len);
        h2.set(heap);
        f2.set(heapF);
        R.heap = heap = h2;
        R.heapF = heapF = f2;
      }
      let k = size++;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heapF[p] <= f) break;
        heap[k] = heap[p];
        heapF[k] = heapF[p];
        k = p;
      }
      heap[k] = i;
      heapF[k] = f;
    };
    const pop = () => {
      const top = heap[0];
      const li = heap[--size],
        lf = heapF[size];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= size) break;
        if (c + 1 < size && heapF[c + 1] < heapF[c]) c++;
        if (heapF[c] >= lf) break;
        heap[k] = heap[c];
        heapF[k] = heapF[c];
        k = c;
      }
      heap[k] = li;
      heapF[k] = lf;
      return top;
    };
    let expanded = job.expanded;
    const stop = expanded + budget;
    let found = false;
    let over = false;
    let best = job.best,
      bestH = job.bestH;
    for (;;) {
      if (size <= 0) {
        over = true;
        break;
      }
      if (expanded >= stop) break;
      const cur = pop();
      if (seen[cur] === done) continue;
      seen[cur] = done;
      if (cur === goal) {
        found = true;
        over = true;
        break;
      }
      const hc = h(cur);
      if (hc < bestH) {
        bestH = hc;
        best = cur;
      }
      if (++expanded > maxExpand) {
        over = true;
        break;
      }
      const cx = cur % n,
        cz = (cur - cx) / n;
      const walls = cut ? cut[cur] : 0;
      for (let k = 0; k < 8; k++) {
        const dx = DX[k],
          dz = DZ[k];
        const nx = cx + dx,
          nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= n || nz >= n || walls & (1 << k)) continue;
        const j = nz * n + nx;
        const cj = cost[j];
        if (!cj || seen[j] === done) continue;
        // No cutting corners past blocked cells.
        if (dx && dz && (!cost[cz * n + nx] || !cost[nz * n + cx]) && !(walls & (256 << k))) continue;
        const step = (dx && dz ? SQRT2 : 1) * (cj + cost[cur]) * 0.5;
        const ng = g[cur] + step;
        if (seen[j] !== open || ng < g[j]) {
          seen[j] = open;
          g[j] = ng;
          parent[j] = cur;
          push(j, ng + h(j));
        }
      }
    }
    job.size = size;
    job.expanded = expanded;
    job.best = best;
    job.bestH = bestH;
    job.found = found;
    job.over = over;
  }

  // A finished search's route (or null), with lastFail set.
  _finish(job) {
    const { parent } = this;
    const { sx, sz, gx, gz, start, goal, found, partial, best } = job;
    this.lastFail = null;
    let end = goal;
    if (!found) {
      this.lastFail = 'limit';
      if (!partial || best === start) return null;
      end = best;
    }
    const cells = [];
    for (let c = end; c !== -1; c = parent[c]) cells.push(c);
    cells.reverse();
    const path = found ? this._smooth(cells, gx, gz) : this._smooth(cells, this.cellX(end), this.cellZ(end));
    // Standing in a blocked cell (pressed against a wall or hedge): step to
    // the open cell the route starts from first.
    // (Or in one with a wall between him and where the route goes on.)
    if (this.index(sx, sz) !== start || (this.cut && !this._clear(sx, sz, path[0].x, path[0].z, BRUSH_START))) path.unshift(this.cut ? this._spot(start) : { x: this.cellX(start), z: this.cellZ(start) });
    if (!found) path.partial = true;
    return path;
  }

  // Keep only the turning points: skip ahead while a straight line stays on
  // walkable cells; always keep doorways.
  _smooth(cells, gx, gz) {
    const out = [];
    let i = 0;
    while (i < cells.length - 1) {
      let j = cells.length - 1;
      for (; j > i + 1; j--) {
        if (this._hasDoorBetween(cells, i, j)) continue;
        if (!this.cut) {
          if (this.lineWalkable(this.cellX(cells[i]), this.cellZ(cells[i]), this.cellX(cells[j]), this.cellZ(cells[j]))) break;
          continue;
        }
        const p = this._spot(cells[i]),
          q = this._spot(cells[j]);
        if (this.lineWalkable(p.x, p.z, q.x, q.z)) break;
      }
      const c = cells[j];
      const door = this.doorAt.get(c);
      out.push(door ? { x: door.x, z: door.z, door: true } : { x: this.cellX(c), z: this.cellZ(c) });
      i = j;
    }
    if (out.length) {
      const last = out[out.length - 1];
      // (Round the end of a wall to it: from the cell's middle, not straight.)
      const from = this.cut && (out.length > 1 ? out[out.length - 2] : this._spot(cells[0]));
      if (this.cut && this.index(gx, gz) >= 0 && !this._clear(from.x, from.z, gx, gz)) {
        if (this._clear(last.x, last.z, gx, gz, BRUSH_START)) out.push({ x: gx, z: gz });
      } else if (this.walkable(gx, gz)) {
        last.x = gx;
        last.z = gz;
      }
    }
    return out;
  }

  _hasDoorBetween(cells, i, j) {
    for (let k = i + 1; k < j; k++) if (this.doorAt.has(cells[k])) return true;
    return false;
  }

  // Is the straight line walkable (cells along it all open, a little margin)?
  lineWalkable(x0, z0, x1, z1) {
    const d = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.ceil(d / (this.cell * 0.5));
    let maxCost = 0;
    for (let s = 0; s <= steps; s++) {
      const t = steps ? s / steps : 0;
      const i = this.index(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
      if (i < 0 || !this.cost[i]) return false;
      maxCost = Math.max(maxCost, this.cost[i]);
    }
    if (maxCost >= 30) return false; // don't straighten a path into the water
    // (A thin wall may stand in the line without filling a cell.)
    return !this.cut || this._clear(x0, z0, x1, z1);
  }
}

// Is this box something to go round? (Not a vehicle: it moves on.)
function inTheWay(b) {
  if (!(b.flags & FLAG_SOLID) || !b.enabled || b.owner?.isVehicle) return false;
  // Parts the village builder marks as never in the way (floors, steps,
  // roofs, a bridge's deck and the masonry under it).
  if (b.village?.nav === false) return false;
  // Ramps and slabs are tilted surfaces to walk on; tilted solid volumes
  // (a hedge bank following a slope) still block.
  return !((Math.abs(b.pitch) > 0.05 || Math.abs(b.roll) > 0.05) && b.flags & FLAG_WALKABLE);
}

// Things in the houses the builder marks as never in the way, since they
// close no cell: they do stand in it, though. Whatever reaches well above a
// man's head from the floor (a pillar, the core of a winding stair), and
// furniture too high to hop over (the pews of the church).
const inside = (b) => b.village?.nav === false && (b.flags & FLAG_SOLID) > 0 && b.enabled && !(Math.abs(b.pitch) > 0.05 || Math.abs(b.roll) > 0.05) && (b.maxY - b.minY > TALL || isFurniture(b));
const isFurniture = (b) => b.village?.nav === false && b.material === 'wood' && b.maxY - b.minY > 0.85 && b.maxY - b.minY < 1.3;

// A trunk or a post: he slides round it by himself.
const slipRound = (b) => (b.tree || b.trunk || b.village?.tag === 'pole') && b.hx < SLIM && b.hz < SLIM;

// Does the line from a to b, seen from above, come within pad of a box
// turned by the yaw whose cosine and sine are c and s?
function crosses(box, c, s, ax, az, bx, bz, pad) {
  const px = ax - box.cx,
    pz = az - box.cz;
  const dx = bx - ax,
    dz = bz - az;
  let t0 = 0,
    t1 = 1;
  for (let k = 0; k < 2; k++) {
    const o = k ? px * s + pz * c : px * c - pz * s,
      d = k ? dx * s + dz * c : dx * c - dz * s,
      h = (k ? box.hz : box.hx) + pad;
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(o) > h) return false;
      continue;
    }
    const a = (-h - o) / d,
      b = (h - o) / d;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return false;
  }
  return true;
}

// How far (x, z) is from an answer's route, taken from where it was asked
// along its first few legs (or from where it was asked, when none was found).
function offRoute(a, x, z) {
  let best = Math.hypot(x - a.sx, z - a.sz);
  const p = a.path;
  if (!p) return best;
  let px = a.sx,
    pz = a.sz;
  for (let i = 0; i < Math.min(p.length, 6) && best > START_SLACK; i++) {
    const qx = p[i].x,
      qz = p[i].z;
    const ex = qx - px,
      ez = qz - pz;
    const L = ex * ex + ez * ez;
    const t = L > 0 ? Math.max(0, Math.min(1, ((x - px) * ex + (z - pz) * ez) / L)) : 0;
    best = Math.min(best, Math.hypot(x - px - ex * t, z - pz - ez * t));
    px = qx;
    pz = qz;
  }
  return best;
}

// The eight steps from a cell; half of them (the rest are their ways back).
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];
const FORWARD = [0, 2, 4, 6];
const BACK = [1, 0, 3, 2, 7, 6, 5, 4];
