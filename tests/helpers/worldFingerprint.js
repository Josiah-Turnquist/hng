// A fingerprint of the world a battle's rules play on: counts and hashes of the
// collision boxes (every number and mark, in order), the heightfield and its
// surface types, each route grid cell for cell, the capture points, the
// village's lists (doors, cover, blockers, spawn spots, bridges) and the
// vehicles' places. Two builds with the same fingerprint give the rules the
// same world. (What is only drawn is left out on purpose.)
//
//   const fp = worldFingerprint(g)   // g: a battle from makeBattle
import { createHash } from 'node:crypto';

const hash = (fill) => {
  const h = createHash('sha256');
  fill(h);
  return h.digest('hex').slice(0, 24);
};
const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

// A plain value as text with its keys in order and numbers in full.
function text(v) {
  if (v === null || v === undefined) return String(v);
  if (typeof v === 'number') return Object.is(v, -0) ? '0' : String(v);
  if (typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return `[${Array.from(v, text).join(',')}]`;
  return `{${Object.keys(v)
    .sort()
    .filter((k) => typeof v[k] !== 'function')
    .map((k) => `${k}:${text(v[k])}`)
    .join(',')}}`;
}

// The box fields that belong to the battle's bookkeeping, not to the world.
const SKIP = new Set(['id', 'stamp', 'owner']);
function boxText(b) {
  const o = {};
  for (const k of Object.keys(b)) if (!SKIP.has(k) && typeof b[k] !== 'function') o[k] = b[k];
  // (A vehicle's own boxes say only whose they are.)
  if (b.owner) o.owner = b.owner.isVehicle ? `vehicle:${b.owner.def?.id}` : typeof b.owner;
  return text(o);
}

export function worldFingerprint(g) {
  const w = g.world;
  const boxes = w.collision.boxes;
  const fp = {
    boxes: boxes.length,
    trees: boxes.filter((b) => b.tree).length,
    trunks: boxes.filter((b) => b.trunk).length,
    villageTagged: boxes.filter((b) => b.village).length,
    boxHash: hash((h) => {
      for (const b of boxes) h.update(boxText(b) + '\n');
    }),
    // Which boxes stand in which square of the collision grid, in order.
    gridHash: hash((h) => {
      const at = new Map(boxes.map((b, i) => [b, i]));
      for (const c of w.collision.cells) h.update(c.map((b) => at.get(b)).join(',') + ';');
    }),
    heightfield: `${w.hf.res}x${w.hf.res} ${w.hf.size} m`,
    heightHash: hash((h) => h.update(bytes(w.hf.heights))),
    surfaceHash: hash((h) => h.update(bytes(w.hf.surface))),
    heightRange: [w.hf.minH, w.hf.maxH],
    waterHash: hash((h) => {
      for (let x = -900; x <= 900; x += 7) for (let z = -900; z <= 900; z += 7) h.update(String(w.waterLevelAt(x, z)) + ',');
    }),
  };
  for (const [name, nav] of [
    ['nav', g.nav],
    ['vnav', g.vnav],
  ]) {
    fp[name] = {
      n: nav.n,
      open: nav.cost.reduce((a, c) => a + (c > 0), 0),
      costHash: hash((h) => h.update(bytes(nav.cost))),
      floorHash: hash((h) => h.update(bytes(nav.floorY))),
      areaHash: hash((h) => {
        h.update(bytes(nav.comp));
        h.update(text(nav.compSize));
      }),
      doorHash: hash((h) => h.update(text([...nav.doorAt]))),
    };
  }
  const v = w.village;
  fp.village = hash((h) => h.update(text({ doors: v.doors, cover: v.coverPoints, blockers: v.navBlockers, spawn: v.spawnHints, bridges: v.bridges, footprints: v.footprints, colliders: v.colliders.length })));
  fp.points = hash((h) => h.update(text(g.mode.points.map((p) => ({ id: p.id, kind: p.kind, x: p.x, y: p.y, z: p.z, r: p.radius, owner: p.owner, links: p.links.map((l) => l.id ?? l) })))));
  fp.vehicles = hash((h) => h.update(text(g.vehicles.map((x) => ({ id: x.def.id, x: x.body.position.x, y: x.body.position.y, z: x.body.position.z })))));
  return fp;
}
