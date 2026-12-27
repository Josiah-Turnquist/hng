// Registry of procedural vehicle models: id -> builder(b: VehicleBuilder).
// Conventions are documented in vkit.js (meters, +X right, +Y up, -Z forward, origin on
// the ground at the middle of the wheelbase / track contact length).
//
// buildVehicle(id, textures) -> { root, parts, anchors, meta, mats, stats }
//   parts: { name: THREE.Group } all direct children of root, positioned at their pivot.
//     Wheeled: wheelFL, wheelFR, wheelRL, wheelRR, steeringWheel, windshield?, doors?
//     Tracked: turret, gun, road{L,R}{0..n} (0 = front), roller{L,R}{i}, sprocket{L,R},
//       idler{L,R}, pintleMg?, skirtL/R (Panzer IV Schürzen)
//     Half-track: wheelFL, wheelFR, steeringWheel, doors + the tracked running gear parts.
//   anchors: { name: Vector3 } in vehicle space at rest; meta.anchorParts[name] = part the
//     anchor moves with (anchors not listed there are on the body).
//   meta (all positions in vehicle space at rest):
//     id, name, faction 'us'|'de'|'su', type 'wheeled'|'tracked'|'halftrack', crew, seats,
//     dims { length, width, height } (bounding box incl. tracks), bounds { min, max },
//     bodyBounds { min, max } (without turret/gun/turret-mounted parts), pivots { part: xyz },
//     partParents { child: parent } (gun -> turret, pintleMg -> turret: see attachParts),
//     hinges { part: { axis, open } } (rotation axis in the part's frame, open angle in rad),
//     armor [{ name, part, center, half, rot (XYZ Euler), mm }] (names repeat when a plate
//     is split into strips), modules [{ name, part, center, half }] (names repeat),
//     specs { mass kg, maxSpeed km/h, power hp, ... } (reference data)
//     wheeled: wheelRadius, wheelWidth, wheelbase, trackWidth, wheels { part: xyz },
//       steeringAxis (unit vector of the steering column, toward the driver), maxSteer (rad),
//       groundClearance; opel_blitz also rearTrackWidth, dualRear
//     tracked: roadWheelRadius, roadWheels { count, z[], y }, wheelbase (= track ground
//       contact length), trackWidth (= 2 * track.offsetX), turretRing { center, radius },
//       gun { name, caliber }, gunElevation [down, up] deg, turretTraverse deg/s,
//       track { width, pitch, linkThickness, offsetX, path [[z, y]...] (closed loop of the
//       link centerline, counterclockwise in z-y = order the links travel when driving
//       forward; bottom run at y = linkThickness / 2), length, links, realLinks, sag,
//       guides [{ kind, part, z, y, r }] (circles the loop wraps; feed trackPath() with moved
//       road wheels to re-shape it), sprocketRadius, sprocketTeeth, idlerRadius, rollerRadius }
//     half-track: wheeled fields for the front axle (wheelRadius, trackWidth, wheelbase =
//       front axle -> track bogie center, frontAxleZ, trackBogieZ) + track,
//       roadWheelRadius, trackContactLength.
import * as THREE from 'three';
import { VehicleBuilder, trackPath, pathLength } from './vkit.js';
import * as us from './us.js';
import * as german from './german.js';
import * as soviet from './soviet.js';
import * as bikes from './bikes.js';
import { weatherVehicleMaterial, bakeModelPlaces } from '../weather.js';
import { addMarkings } from './markings.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export { trackPath, pathLength };

export const VEHICLE_MODELS = {
  willys_mb: us.willys_mb,
  m4a1_sherman: us.m4a1_sherman,
  m5a1_stuart: us.m5a1_stuart,
  panzer4_h: german.panzer4_h,
  tiger1: german.tiger1,
  t34_76: soviet.t34_76,
  t34_85: soviet.t34_85,
  kubelwagen: german.kubelwagen,
  opel_blitz: german.opel_blitz,
  m3_halftrack: us.m3_halftrack,
  gaz67: soviet.gaz67,
  bicycle: bikes.bicycle,
  wla: bikes.wla,
  wla_sidecar: bikes.wla_sidecar,
  r75: bikes.r75,
  r75_sidecar: bikes.r75_sidecar,
  m72: bikes.m72,
  m72_sidecar: bikes.m72_sidecar,
};

// Vehicle materials, created lazily (a texture preset is baked the first time a model uses
// it) and cached per TextureLibrary.
const cache = new WeakMap();

export function makeVehicleMaterials(textures) {
  let mats = cache.get(textures);
  if (mats) return mats;
  const std = (preset, extra = {}) => () => {
    const t = textures.get(preset, 512);
    const m = new THREE.MeshStandardMaterial({
      map: t.map,
      normalMap: t.normalMap,
      roughnessMap: t.ormMap,
      metalnessMap: t.ormMap,
      roughness: 1,
      metalness: 1,
      ...extra,
    });
    m.name = preset;
    m.userData.texWorld = t.world;
    return m;
  };
  const plain = (opts, texWorld = 0.5) => () => {
    const m = new THREE.MeshStandardMaterial(opts);
    m.userData.texWorld = texWorld;
    return m;
  };
  const makers = {
    // Paint (planar-mapped at 2 m per tile).
    od: std('paintOD'), // US olive drab No. 9
    odCast: std('castOD'), // cast hull/turret in olive drab
    dunkelgelb: std('paintGerman'), // German RAL 7028
    germanGrey: std('paintGermanGrey'), // German RAL 7021
    castGerman: std('castGerman'), // cast mantlets/cupolas in dunkelgelb
    sovietGreen: std('paintSoviet'), // 4BO green
    sovietCast: std('castSoviet'), // cast turret in 4BO
    black: std('paintBlack'),
    // Bare metal.
    steel: std('steelPlain'),
    parkerized: std('steelParkerized'),
    blued: std('steelBlued'),
    track: std('trackSteel'), // track links (for the game's track builder), sprocket teeth
    // Soft goods.
    rubber: std('rubberTire'),
    canvasOD: std('canvasOD'),
    canvasGerman: std('canvasGerman'),
    canvasSoviet: std('canvasSoviet'),
    wood: std('woodPlanks'),
    leather: std('leatherBrown'),
    leatherBlack: std('leatherBlack'),
    // Untextured.
    glass: plain({ color: 0x2c3a44, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.35, depthWrite: false }),
    lamp: plain({ color: 0x70726c, roughness: 0.22, metalness: 0.85, emissive: 0x000000 }), // headlamp lens, unlit: grey glass over a dull reflector (raise emissive to light it)
    redLamp: plain({ color: 0x7a0c08, roughness: 0.25, metalness: 0.2, emissive: 0x000000 }),
    dark: plain({ color: 0x0c0c0c, roughness: 0.85, metalness: 0.1 }), // openings, vision slits, bores
    brass: plain({ color: 0xb08d57, roughness: 0.35, metalness: 1 }),
    // Motorcycles and bicycles: cast aluminum (crankcases, heads), nickel or
    // chrome plate (bicycle rims, bars, cranks), stove enamel (bicycle frames).
    alu: plain({ name: 'alu', color: 0x5c5b56, roughness: 0.62, metalness: 0.75 }),
    chrome: plain({ color: 0x84847f, roughness: 0.34, metalness: 1 }),
    enamel: plain({ color: 0x0e0e0f, roughness: 0.3, metalness: 0.2 }),
  };
  // Field wear (weather.js): paint gets all of it, the rest only its dust and mud.
  const PAINT = new Set(['od', 'odCast', 'dunkelgelb', 'germanGrey', 'castGerman', 'sovietGreen', 'sovietCast', 'black']);
  const DUSTY = new Set(['steel', 'parkerized', 'blued', 'rubber', 'canvasOD', 'canvasGerman', 'canvasSoviet', 'wood', 'leather', 'leatherBlack', 'dark', 'alu']);
  mats = {};
  for (const [k, make] of Object.entries(makers)) {
    let m = null;
    const made = () => {
      const x = make();
      if (PAINT.has(k)) weatherVehicleMaterial(THREE, x, { paint: true });
      else if (DUSTY.has(k)) weatherVehicleMaterial(THREE, x, { paint: false });
      return x;
    };
    Object.defineProperty(mats, k, { enumerable: true, get: () => (m ??= made()) });
  }
  cache.set(textures, mats);
  return mats;
}

const r3 = (v) => Math.round(v * 1000) / 1000;

// Build a vehicle by id. Returns { root, parts, anchors, meta, mats, stats }:
//   root: THREE.Group; parts: { name: Group } (all direct children of root, each positioned
//   at its pivot; re-parent with attachParts() or by hand); anchors: { name: Vector3 } in
//   vehicle space at rest; meta: see vkit.js / the model files.
export function buildVehicle(id, textures) {
  const fn = VEHICLE_MODELS[id];
  if (!fn) throw new Error(`No vehicle model ${id}`);
  const mats = makeVehicleMaterials(textures);
  const b = new VehicleBuilder(mats);
  b.meta.id = id;
  fn(b);
  const v = b.build(id);
  v.mats = mats;
  finish(v, b);
  return v;
}

function finish(v, b) {
  const { root, meta, parts } = v;
  meta.pivots = {};
  for (const [name, g] of Object.entries(parts)) meta.pivots[name] = g.position.toArray().map(r3);
  root.updateMatrixWorld(true);
  // National markings, painted on the hull and turret (markings.js).
  addMarkings(meta.id, parts);
  root.updateMatrixWorld(true);
  // (Where each point is on the vehicle, for its field wear: weather.js.)
  bakeModelPlaces(THREE, root);
  const all = new THREE.Box3().setFromObject(root);
  const body = new THREE.Box3();
  const turretParts = new Set(['turret', 'gun', ...Object.keys(meta.partParents || {})]);
  for (const [name, g] of Object.entries(parts)) if (!turretParts.has(name)) body.expandByObject(g);
  if (meta.track) {
    // Include the track belts the game builds along meta.track.path.
    const t = meta.track;
    let z0 = Infinity,
      z1 = -Infinity,
      y1 = -Infinity;
    for (const [z, y] of t.path) {
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
      y1 = Math.max(y1, y);
    }
    const h = t.linkThickness / 2,
      x = t.offsetX + t.width / 2;
    for (const box of [all, body]) {
      box.expandByPoint(new THREE.Vector3(-x, 0, z0 - h));
      box.expandByPoint(new THREE.Vector3(x, y1 + h, z1 + h));
    }
  }
  const size = all.getSize(new THREE.Vector3());
  meta.dims = { length: r3(size.z), width: r3(size.x), height: r3(size.y) };
  meta.bounds = { min: all.min.toArray().map(r3), max: all.max.toArray().map(r3) };
  meta.bodyBounds = { min: body.min.toArray().map(r3), max: body.max.toArray().map(r3) };
  let triangles = 0,
    drawCalls = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    drawCalls++;
    triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
  });
  v.stats = { primitives: b.primitives, triangles, drawCalls };
}

// Cheap copies: the first call per (textures, id) builds a prototype; every call returns new
// groups/meshes that share its geometry and materials (meta is shared, treat it as
// read-only; do not dispose the geometry of an instance while others are alive).
const protos = new WeakMap();

// The built model a type's copies are made from (built on first use: tens of
// milliseconds, a hundred and more for a tank).
function protoOf(id, textures) {
  let byId = protos.get(textures);
  if (!byId) protos.set(textures, (byId = new Map()));
  let proto = byId.get(id);
  if (!proto) byId.set(id, (proto = buildVehicle(id, textures)));
  return proto;
}

// Build a type's model ahead of need (while a battle loads), so the first one
// to appear in the battle costs no more than the rest.
export function prepareVehicle(id, textures) {
  if (VEHICLE_MODELS[id]) protoOf(id, textures);
}

// A vehicle's shadow cost as much as the vehicle: every piece of it (some 25
// for a jeep, 65 for a tank, one per material per part) was drawn again into
// each shadow map. A shadow has no materials, so a big part (hull, turret,
// body) casts its shadow as one mesh, a stand-in that draws nothing on screen,
// and of a small part (a wheel) only the largest piece casts.
let hiddenMat = null;
function hiddenMaterial() {
  return (hiddenMat ||= Object.assign(
    new THREE.ShaderMaterial({
      vertexShader: 'void main() { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); }',
      fragmentShader: 'void main() { gl_FragColor = vec4( 0.0 ); }',
      colorWrite: false,
      depthWrite: false,
      depthTest: false,
    }),
    { name: 'vehicle:shadowOnly' },
  ));
}

// How a part's pieces cast: { geo } (one merged stand-in) for a big part with
// several casting pieces, { keep } (the one piece that goes on casting) for a
// small one, or null (as built); merged: which of its meshes that covers.
// Worked out once per part of a built model.
function shadowPlan(group) {
  if (group.userData.shadowPlan !== undefined) return group.userData.shadowPlan;
  // (Not two-sided pieces, canvas and thin sheet: they cast from both faces, on their own.)
  const casters = group.children.filter((c) => c.isMesh && c.castShadow && c.geometry?.attributes?.position && c.material?.side !== THREE.DoubleSide && !Array.isArray(c.material));
  let plan = null;
  if (casters.length > 1) {
    const box = new THREE.Box3();
    let big = casters[0],
      bigR = 0;
    for (const c of casters) {
      if (!c.geometry.boundingBox) c.geometry.computeBoundingBox();
      box.union(c.geometry.boundingBox);
      if (!c.geometry.boundingSphere) c.geometry.computeBoundingSphere();
      if (c.geometry.boundingSphere.radius > bigR) {
        bigR = c.geometry.boundingSphere.radius;
        big = c;
      }
    }
    const meshes = group.children.filter((c) => c.isMesh);
    const merged = casters.map((c) => meshes.indexOf(c));
    if (box.getSize(new THREE.Vector3()).length() < 1.5) plan = { merged, keep: meshes.indexOf(big) };
    else {
      let nv = 0,
        ni = 0;
      for (const c of casters) {
        nv += c.geometry.attributes.position.count;
        ni += c.geometry.index ? c.geometry.index.count : c.geometry.attributes.position.count;
      }
      const pos = new Float32Array(nv * 3);
      const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
      let v = 0,
        k = 0;
      for (const c of casters) {
        const p = c.geometry.attributes.position;
        for (let i = 0; i < p.count; i++) {
          pos[(v + i) * 3] = p.getX(i);
          pos[(v + i) * 3 + 1] = p.getY(i);
          pos[(v + i) * 3 + 2] = p.getZ(i);
        }
        const ix = c.geometry.index;
        if (ix) for (let i = 0; i < ix.count; i++) idx[k++] = ix.getX(i) + v;
        else for (let i = 0; i < p.count; i++) idx[k++] = v + i;
        v += p.count;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      geo.setDrawRange(0, 0);
      plan = { merged, geo };
    }
  }
  group.userData.shadowPlan = plan;
  return plan;
}

// From far off nobody sees a wheel turn or ride its spring, yet every wheel
// was two or three draws of its own (a tank's running gear, 44). So a built
// model also has all its wheels as one mesh per material, standing where they
// do at rest, to draw in their place from a distance (vehicle.js). Not for
// bikes, which have a far model of their own.
const WHEEL_PART = /^(wheel|road|roller|sprocket|idler)/;
function farWheels(proto) {
  if (proto.farWheels !== undefined) return proto.farWheels;
  proto.farWheels = null;
  if (proto.parts.far) return null;
  const byMat = new Map();
  let count = 0;
  for (const [name, g] of Object.entries(proto.parts)) {
    if (!WHEEL_PART.test(name)) continue;
    count++;
    for (const c of g.children) {
      if (!c.isMesh || c.userData.marking || Array.isArray(c.material)) continue;
      const geo = c.geometry.clone();
      geo.translate(g.position.x, g.position.y, g.position.z);
      if (!byMat.has(c.material)) byMat.set(c.material, { cast: c.castShadow, receive: c.receiveShadow, geos: [] });
      byMat.get(c.material).geos.push(geo);
    }
  }
  if (count < 2) return null;
  const meshes = [];
  for (const [material, m] of byMat) {
    const geo = mergeGeometries(m.geos, false);
    if (!geo) return null;
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    meshes.push({ geo, material, receive: m.receive });
  }
  // Their shadow, as one stand-in.
  const group = new THREE.Group();
  for (const m of meshes) {
    const mesh = new THREE.Mesh(m.geo, m.material);
    mesh.castShadow = true;
    group.add(mesh);
  }
  const plan = shadowPlan(group);
  return (proto.farWheels = { meshes, shade: plan?.geo || null });
}

export function instanceVehicle(id, textures) {
  const proto = protoOf(id, textures);
  const root = new THREE.Group();
  root.name = proto.root.name;
  const parts = {};
  for (const [name, g] of Object.entries(proto.parts)) {
    const ng = new THREE.Group();
    ng.name = name;
    ng.position.copy(g.position);
    for (const c of g.children) {
      if (!c.isMesh) continue;
      const mesh = new THREE.Mesh(c.geometry, c.material);
      mesh.castShadow = c.castShadow;
      mesh.receiveShadow = c.receiveShadow;
      // (A painted marking stays one: its name, its place in the drawing order, what it is.)
      mesh.name = c.name;
      mesh.renderOrder = c.renderOrder;
      if (c.userData.marking) mesh.userData = { ...c.userData };
      ng.add(mesh);
    }
    const plan = shadowPlan(g);
    if (plan) {
      for (const i of plan.merged) ng.children[i].castShadow = i === plan.keep;
      if (plan.geo) {
        const shade = new THREE.Mesh(plan.geo, hiddenMaterial());
        shade.name = 'shadow';
        shade.castShadow = true;
        shade.receiveShadow = false;
        shade.userData.shadowProxy = true;
        // (All of it into the shadow maps, none of it to the screen.)
        shade.onBeforeShadow = () => plan.geo.setDrawRange(0, Infinity);
        shade.onAfterShadow = () => plan.geo.setDrawRange(0, 0);
        ng.add(shade);
      }
    }
    root.add(ng);
    parts[name] = ng;
  }
  const anchors = {};
  for (const [k, p] of Object.entries(proto.anchors)) anchors[k] = p.clone();
  root.userData = { anchors, parts, meta: proto.meta };
  // All the wheels as one, for drawing from far off (hidden until then).
  let wheelsFar = null;
  const fw = farWheels(proto);
  if (fw) {
    const group = new THREE.Group();
    group.name = 'wheelsFar';
    group.visible = false;
    for (const m of fw.meshes) {
      const mesh = new THREE.Mesh(m.geo, m.material);
      mesh.castShadow = !fw.shade;
      mesh.receiveShadow = m.receive;
      group.add(mesh);
    }
    if (fw.shade) {
      const shade = new THREE.Mesh(fw.shade, hiddenMaterial());
      shade.name = 'shadow';
      shade.castShadow = true;
      shade.receiveShadow = false;
      shade.userData.shadowProxy = true;
      shade.onBeforeShadow = () => fw.shade.setDrawRange(0, Infinity);
      shade.onAfterShadow = () => fw.shade.setDrawRange(0, 0);
      group.add(shade);
    }
    root.add(group);
    wheelsFar = { group, parts: Object.keys(parts).filter((k) => WHEEL_PART.test(k)).map((k) => parts[k]) };
  }
  return { root, parts, anchors, meta: proto.meta, mats: proto.mats, stats: proto.stats, wheelsFar };
}

// With no screen (the game server), a vehicle needs its model's skeleton and
// none of its shapes: the parts as positioned groups (the wheels, the turret
// and gun turn and move them), the anchors (seats, muzzles, eyes) and the
// meta (armor, modules, pivots, bounds). Each type's model is built once in
// full, since its bounds are measured from its shapes, and only that skeleton
// is kept: no geometry, materials, shadow stand-ins or far wheels. The copies
// are made as instanceVehicle makes them, less the meshes. (One per kind,
// whatever the textures: a skeleton has no materials.)
const bare = new Map();
function bareOf(id, textures) {
  let b = bare.get(id);
  if (!b) {
    const full = protos.get(textures)?.get(id) || buildVehicle(id, textures);
    b = { name: full.root.name, parts: Object.entries(full.parts).map(([name, g]) => [name, g.position.clone()]), anchors: full.anchors, meta: full.meta, stats: full.stats };
    bare.set(id, b);
  }
  return b;
}

export function prepareBareVehicle(id, textures) {
  if (VEHICLE_MODELS[id]) bareOf(id, textures);
}

export function bareVehicle(id, textures) {
  const proto = bareOf(id, textures);
  const root = new THREE.Group();
  root.name = proto.name;
  const parts = {};
  for (const [name, pos] of proto.parts) {
    const ng = new THREE.Group();
    ng.name = name;
    ng.position.copy(pos);
    root.add(ng);
    parts[name] = ng;
  }
  const anchors = {};
  for (const [k, p] of Object.entries(proto.anchors)) anchors[k] = p.clone();
  root.userData = { anchors, parts, meta: proto.meta };
  return { root, parts, anchors, meta: proto.meta, mats: null, stats: proto.stats, wheelsFar: null };
}

// Re-parent the parts listed in meta.partParents (gun -> turret, turret hatches and pintle
// MG -> turret...) so they follow their parent, keeping the rest pose. Optional helper.
export function attachParts(v) {
  const piv = v.meta.pivots;
  for (const [child, parent] of Object.entries(v.meta.partParents || {})) {
    const c = v.parts[child],
      p = v.parts[parent];
    if (!c || !p) continue;
    p.add(c);
    c.position.set(piv[child][0] - piv[parent][0], piv[child][1] - piv[parent][1], piv[child][2] - piv[parent][2]);
  }
  return v;
}
