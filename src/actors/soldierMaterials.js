// Materials of the soldiers: procedural textures for the fabrics, leather,
// painted steel, skin and camouflage of 1944 uniforms, registered with the
// texture library, baked side by side into one atlas, and a single material
// that picks each vertex's texture cell (so a whole soldier draws in one or two
// calls). Vertex colors carry the real colors; the neutral textures average
// about 0.5 and add weave, grain, wear and normal detail. The camouflage cells
// carry their own colors (paint those parts mid-grey).
import * as THREE from 'three';
import { addMaterials, addPhotos, PRESETS } from '../render/textures.js';
import { CLOTH_PHOTOS } from './clothPhotoData.js';
import { CAMO_BASE, CAMOS, CAMO_PRESETS, CAMO_COLS, CAMO_ROWS } from './soldierCamo.js';
import { addPatch, after, replace } from '../render/materialPatch.js';
import { BONE_COUNT } from './soldierRig.js';

// Texture cells of the atlas.
export const CELL = {
  wool: 0, // wool serge (2/2 twill): trousers, tunics, shirts, greatcoats
  cotton: 1, // cotton poplin / sateen / drill: field jackets, gymnastyorka, jump suits
  hbt: 2, // herringbone twill: fatigues, coveralls, Drillich
  duck: 3, // cotton duck canvas: leggings, gaiters, bags, covers
  webbing: 4, // woven cotton webbing: belts, straps, pouches (US)
  knit: 5, // rib knit: tanker jacket cuffs, collars, sweaters
  leather: 6, // smooth leather: boots, belts, pouches, holsters, chin straps
  suede: 7, // rough-out leather: US service shoes
  paint: 8, // painted steel with grit and chips: helmets, canteens, cans
  metal: 9, // small metal parts: buttons, buckles, D-rings, rivets
  skin: 10,
  face: 11, // the skin and hair of a head, painted in a fixed layout (headMesh.js headUV)
  splinter: 12, // German Splittertarn (own colors)
  waterCamo: 13, // German Sumpftarn 1943 (own colors)
  amoeba: 14, // Soviet amoeba (MKK) camouflage (own colors)
  burlap: 15, // hessian scrim
  wrinkle: 16, // folds and creases of worn cloth (a coarser layer over the cloth cells)
  hand: 17, // bare hands, painted in a fixed layout (soldierHead.buildHand sets the UVs)
  pack: 18, // sewn canvas packs and their flaps, painted in a fixed layout (soldierGear.softBag, layFlat)
  sack: 19, // a drawstring sack, painted in a fixed layout
  eye: 20, // (no texture cell of its own: an eyeball, drawn by the shader; uv = where on it, in radii from its front)
};
// Where each painted piece lies in its cell: [u0, v0, u1, v1].
export const PACK_UV = {
  body: [0.01, 0.006, 0.99, 0.554], // a boxy pack unrolled: side, outer face, side; top to bottom
  flapUS: [0.006, 0.576, 0.494, 0.994], // a flap from its hinge to its free edge, stencilled "U.S."
  flap: [0.506, 0.576, 0.994, 0.994], // the same, plain
  sack: [0.01, 0.01, 0.99, 0.99],
};
// The share of the unrolled body that is each side panel.
export const PACK_SIDE = 0.14;
// Mid-grey vertex color for cells with their own colors (x2 in the material = 1).
export const CAMO_GREY = new THREE.Color(0.5, 0.5, 0.5);

// What the two painted packs are drawn with.
const PACK_LIB = /* glsl */ `
    float pkBand(float d, float w) { return 1.0 - smoothstep(w * 0.55, w, abs(d)); }
    // A row of machine stitches: d across it, s along it (m).
    float pkSt(float d, float s) { return pkBand(d, 0.0014) * step(0.3, fract(s / 0.005)); }
    float pkBox(vec2 p, vec2 b) { vec2 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }
    // Used canvas: uneven threads and dye, water marks with a dark rim, dirt,
    // runs, soft creases. Returns how light it is; adds to the height h.
    float pkCanvas(vec2 uv, vec2 m, float seed, inout float h) {
      float tx = vnoise(vec2(m.x * 700.0, m.y * 45.0), vec2(4096.0), seed);
      float ty = vnoise(vec2(m.x * 45.0, m.y * 700.0), vec2(4096.0), seed + 1.0);
      float mott = fbm01(uv, vec2(7.0), 4, seed + 2.0);
      float t = (0.93 + 0.07 * (tx + ty)) * (0.84 + 0.32 * mott);
      float w = fbm01(uv, vec2(4.0), 3, seed + 3.0);
      t *= 1.0 - 0.09 * pkBand(w - 0.62, 0.02) - 0.035 * smoothstep(0.6, 0.66, w);
      t *= 1.0 - 0.16 * smoothstep(0.55, 0.85, fbm01(uv, vec2(10.0), 4, seed + 4.0));
      t *= 0.94 + 0.12 * fbm01(uv, vec2(48.0, 3.0), 2, seed + 5.0);
      float r = ridged(uv, vec2(4.0), 2, seed + 6.0);
      float cr = smoothstep(0.9, 0.99, r) * smoothstep(0.35, 0.6, fbm01(uv, vec2(3.0), 2, seed + 7.0));
      t *= 1.0 - 0.16 * cr + 0.06 * smoothstep(0.6, 0.85, r) * (1.0 - cr);
      h += (tx + ty) * 0.0001 - cr * 0.0011;
      return t;
    }
    // A raised seam (d across it, s along it): the ridge rubbed pale, a dark
    // groove and a row of stitches either side.
    float pkSeam(float d, float s, inout float h) {
      float welt = pkBand(d, 0.0032);
      float dark = pkBand(abs(d) - 0.0048, 0.0018);
      float st = pkSt(abs(d) - 0.008, s);
      h += welt * 0.0024 - dark * 0.0005 - st * 0.0007;
      return (1.0 + 0.22 * welt) * (1.0 - 0.3 * dark) * (1.0 - 0.38 * st);
    }`;

const GLSL = {
  soldierWool: /* glsl */ `
    // Wool serge, 2/2 twill: diagonal ribs (about 1 mm on real serge, drawn at 1.9 mm and
    // a little stronger than life so they still show a couple of meters away), fibres of
    // slightly different dye (the heathered look of wool cloth), streaks along the yarn,
    // fuzz, pilling and mottling.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float wob = fbm(uv, vec2(24.0), 3, 311.0) * 0.6;
      float rib = 0.5 + 0.5 * sin(((uv.x + uv.y) * 80.0 + wob) * 6.2831853);
      float fuzz = fbm01(uv, vec2(48.0), 2, 312.0);
      float mott = fbm01(uv, vec2(5.0), 4, 313.0);
      float pill = smoothstep(0.72, 0.9, fbm01(uv, vec2(40.0), 3, 314.0));
      float fib = vnoise(uv * 240.0, vec2(240.0), 315.0) * 2.0 - 1.0;
      float streak = fbm01(uv, vec2(36.0, 4.0), 3, 316.0);
      float a = (0.88 + 0.16 * rib) * (0.8 + 0.4 * fuzz) * (0.86 + 0.28 * streak) * (0.82 + 0.36 * mott) * (1.0 + 0.1 * pill) * (1.0 + 0.08 * fib);
      albedo = vec3(0.5 * a / 0.97) * vec3(1.0 + 0.05 * fib, 1.0, 1.0 - 0.05 * fib);
      rough = 0.9 + 0.08 * fuzz;
      metal = 0.0;
      height = rib * 0.00012 + fuzz * 0.00014 + pill * 0.0002 + streak * 0.00008;
      alpha = 1.0;
      if (uPhotoOn > 0.5) {
        // Real wool cloth (a photograph): its fibres, nap and mottling in place
        // of the drawn ones. The twill's ribs stay, fainter.
        vec2 ph = photo(uv);
        albedo = vec3(0.5 * (0.95 + 0.08 * rib) * mix(1.0, ph.x, 0.95)) * vec3(1.0 + 0.04 * fib, 1.0, 1.0 - 0.04 * fib);
        rough = 0.9 + 0.08 * clamp(1.5 - ph.x, 0.0, 1.0);
        height = rib * 0.00006 + ph.y * 4.0;
      }
    }`,
  soldierCotton: /* glsl */ `
    // Cotton poplin / drill: fine plain weave (drawn a little coarser and stronger than
    // life so it shows), slubs along the warp, faded fibres, mottling.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      vec2 p = uv * 90.0;
      vec2 f = fract(p);
      float chk = mod(floor(p.x) + floor(p.y), 2.0);
      float warp = sin(3.14159 * f.x) * (0.7 + 0.3 * sin(3.14159 * f.y));
      float weft = sin(3.14159 * f.y) * (0.7 + 0.3 * sin(3.14159 * f.x));
      float w = mix(weft, warp, chk);
      float slub = fbm01(uv, vec2(8.0, 64.0), 3, 322.0);
      float mott = fbm01(uv, vec2(5.0), 4, 323.0);
      float fib = vnoise(uv * 200.0, vec2(200.0), 324.0) * 2.0 - 1.0;
      float a = (0.86 + 0.2 * w) * (0.84 + 0.32 * slub) * (0.84 + 0.32 * mott) * (1.0 + 0.06 * fib);
      albedo = vec3(0.5 * a / 0.97) * vec3(1.0 + 0.03 * fib, 1.0, 1.0 - 0.04 * fib);
      rough = 0.86 + 0.1 * slub;
      metal = 0.0;
      height = w * 0.00006 + slub * 0.00014 + mott * 0.0002;
      alpha = 1.0;
      if (uPhotoOn > 0.5) {
        // Real plain-woven cloth (a photograph): its threads and slubs. A little
        // of the drawn, coarser weave stays so the cloth still reads from a few metres.
        vec2 ph = photo(uv);
        albedo = vec3(0.5 * (0.94 + 0.08 * w) * (1.0 + 2.4 * (ph.x - 1.0)) * (0.93 + 0.14 * slub) * (0.93 + 0.14 * mott));
        height = w * 0.00003 + ph.y * 7.0 + mott * 0.0001;
      }
    }`,
  soldierHBT: /* glsl */ `
    // Herringbone twill: diagonal ribs reversing in 4.5 mm columns.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float cols = 40.0;
      float c = floor(uv.x * cols);
      float dir = mod(c, 2.0) * 2.0 - 1.0;
      float lx = fract(uv.x * cols);
      float rib = 0.5 + 0.5 * sin((uv.y + dir * uv.x) * 110.0 * 6.2831853);
      float edge = smoothstep(0.0, 0.08, lx) * smoothstep(1.0, 0.92, lx);
      float mott = fbm01(uv, vec2(5.0), 4, 333.0);
      float fuzz = fbm01(uv, vec2(48.0), 2, 332.0);
      float a = (0.8 + 0.2 * rib) * (0.9 + 0.1 * edge) * (0.9 + 0.2 * mott) * (0.94 + 0.12 * fuzz);
      albedo = vec3(0.5 * a / 0.88);
      rough = 0.86 + 0.08 * fuzz;
      metal = 0.0;
      height = rib * 0.0002 * edge + fuzz * 0.0001;
      alpha = 1.0;
      if (uPhotoOn > 0.5) {
        // The herringbone is drawn; its yarn is real cotton's (a photograph).
        vec2 ph = photo(uv);
        albedo = vec3(0.5 * a / 0.88 * (1.0 + 2.0 * (ph.x - 1.0)));
        height = rib * 0.00016 * edge + ph.y * 5.0;
      }
    }`,
  soldierDuck: /* glsl */ `
    // Cotton duck canvas: coarse plain weave of about 1.3 mm threads.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      vec2 p = uv * 110.0;
      vec2 f = fract(p);
      float chk = mod(floor(p.x) + floor(p.y), 2.0);
      float warp = sin(3.14159 * f.x) * (0.6 + 0.4 * sin(3.14159 * f.y));
      float weft = sin(3.14159 * f.y) * (0.6 + 0.4 * sin(3.14159 * f.x));
      float h = mix(weft, warp, chk);
      float slub = fbm01(uv, vec2(12.0, 90.0), 3, 342.0);
      float mott = fbm01(uv, vec2(6.0), 4, 343.0);
      float a = (0.74 + 0.32 * h) * (0.9 + 0.18 * slub) * (0.88 + 0.24 * mott);
      albedo = vec3(0.5 * a / 0.9);
      rough = 0.92;
      metal = 0.0;
      height = h * 0.0003 + slub * 0.0001;
      alpha = 1.0;
      if (uPhotoOn > 0.5) {
        // Real canvas (a photograph): its own threads, knots and slubs.
        vec2 ph = photo(uv);
        albedo = vec3(0.5 * (1.0 + 1.5 * (ph.x - 1.0)) * (0.95 + 0.1 * slub) * (0.92 + 0.16 * mott));
        height = ph.y * 5.0 + h * 0.00006;
      }
    }`,
  soldierWebbing: /* glsl */ `
    // Woven cotton webbing: ribs along the strap (v), picks across, loose fibres and
    // dirty, darker patches where hands and sweat have rubbed.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      vec2 p = vec2(uv.x * 70.0, uv.y * 140.0);
      float rib = 0.5 + 0.5 * sin(p.x * 6.2831853);
      float pick = 0.5 + 0.5 * sin((p.y + floor(p.x) * 0.5) * 6.2831853);
      float h = rib * (0.7 + 0.3 * pick);
      float mott = fbm01(uv, vec2(4.0, 8.0), 4, 352.0);
      float fuzz = fbm01(uv, vec2(60.0), 3, 353.0);
      float stain = smoothstep(0.55, 0.8, fbm01(uv, vec2(5.0, 9.0), 4, 354.0));
      float a = (0.72 + 0.36 * h) * (0.86 + 0.28 * mott) * (0.94 + 0.12 * fuzz) * (1.0 - 0.22 * stain);
      albedo = vec3(0.5 * a / 0.88);
      rough = 0.9 - 0.08 * stain;
      metal = 0.0;
      height = h * 0.00035;
      alpha = 1.0;
    }`,
  soldierKnit: /* glsl */ `
    // 1x1 rib knit: raised wales of V-shaped stitches.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      vec2 p = vec2(uv.x * 36.0, uv.y * 60.0);
      float col = fract(p.x);
      float rib = smoothstep(0.0, 0.25, col) * smoothstep(1.0, 0.75, col);
      float v = fract(p.y + abs(col - 0.5) * 1.2);
      float st = smoothstep(0.0, 0.3, v) * smoothstep(1.0, 0.6, v);
      float h = rib * (0.6 + 0.4 * st);
      float mott = fbm01(uv, vec2(5.0), 4, 362.0);
      float a = (0.62 + 0.45 * h) * (0.92 + 0.16 * mott);
      albedo = vec3(0.5 * a / 0.9);
      rough = 0.95;
      metal = 0.0;
      height = h * 0.0007;
      alpha = 1.0;
    }`,
  soldierLeather: /* glsl */ `
    // Smooth leather: pebbled grain, pores, creases, scuffs that show the paler
    // leather under the finish, blotches of dubbin and polish (boots, belts, pouches).
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float grain = fbm01(uv, vec2(80.0), 2, 371.0);
      vec3 peb = voronoi(uv, vec2(120.0), 0.9, 376.0);
      float pebble = smoothstep(0.0, 0.18, peb.y - peb.x);
      float pores = vnoise(uv * 160.0, vec2(160.0), 372.0);
      float crease = ridged(uv, vec2(5.0, 12.0), 4, 373.0);
      float cr = smoothstep(0.7, 0.98, crease);
      float scuff = smoothstep(0.6, 0.84, fbm01(uv, vec2(9.0), 5, 374.0));
      float scratch = smoothstep(0.985, 1.0, sin((uv.x * 5.0 - uv.y * 3.0 + fbm(uv, vec2(4.0), 2, 377.0)) * 6.2831853 * 14.0)) * step(0.55, fbm01(uv, vec2(7.0), 3, 378.0));
      float big = fbm01(uv, vec2(3.0), 4, 375.0);
      float a = (0.9 + 0.14 * grain) * (0.94 + 0.08 * pebble) * (0.8 + 0.4 * big) * (1.0 - 0.22 * cr) * (1.0 + 0.5 * scuff) * (1.0 + 0.6 * scratch);
      albedo = vec3(0.5 * a / 1.08);
      rough = 0.5 + 0.12 * grain + 0.3 * scuff + 0.1 * cr + 0.1 * (1.0 - pebble);
      metal = 0.0;
      height = grain * 0.0002 + pebble * 0.00012 + pores * 0.0001 - cr * 0.0004 - scratch * 0.00008;
      alpha = 1.0;
      if (uPhotoOn > 0.5) {
        // Real worn leather (a photograph): its creases, and the scuffs and
        // scratches that show the paler hide. The fine grain and pores stay drawn.
        vec2 ph = photo(uv);
        float worn = smoothstep(1.15, 1.7, ph.x);
        albedo = vec3(0.5 * (0.93 + 0.1 * grain) * (0.95 + 0.07 * pebble) * mix(1.0, ph.x, 0.8));
        rough = 0.5 + 0.12 * grain + 0.32 * worn + 0.1 * (1.0 - pebble);
        height = ph.y * 2.0 + grain * 0.0001 + pebble * 0.0001 + pores * 0.00008;
      }
    }`,
  soldierSuede: /* glsl */ `
    // Rough-out (flesh side out) leather with dubbing: fuzzy, blotchy, matte.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float fuzz = fbm01(uv, vec2(80.0), 2, 381.0);
      float nap = vnoise(uv * vec2(160.0, 60.0), vec2(160.0, 60.0), 382.0);
      float blot = fbm01(uv, vec2(7.0), 4, 383.0);
      float crease = smoothstep(0.78, 0.98, ridged(uv, vec2(4.0, 10.0), 3, 384.0));
      float a = (0.78 + 0.3 * fuzz) * (0.92 + 0.12 * nap) * (0.8 + 0.4 * blot) * (1.0 - 0.25 * crease);
      albedo = vec3(0.5 * a / 0.95);
      rough = 0.9 + 0.08 * fuzz;
      metal = 0.0;
      height = fuzz * 0.0003 - crease * 0.0004;
      alpha = 1.0;
    }`,
  soldierPaint: /* glsl */ `
    // Painted steel with a gritty (sand or cork) finish, chips and scratches.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float sand = fbm01(uv, vec2(96.0), 2, 391.0);
      float grit = smoothstep(0.55, 0.85, vnoise(uv * 150.0, vec2(150.0), 392.0));
      float big = fbm01(uv, vec2(4.0), 4, 393.0);
      float chip = smoothstep(0.76, 0.79, fbm01(uv, vec2(12.0), 6, 394.0));
      float sw = fbm(uv, vec2(3.0), 3, 395.0);
      float scratch = smoothstep(0.992, 1.0, sin((uv.x * 3.0 + uv.y * 7.0 + sw * 2.0) * 6.2831853 * 9.0)) * step(0.6, fbm01(uv, vec2(6.0), 3, 396.0));
      float a = (0.86 + 0.16 * sand) * (0.88 + 0.24 * big) * (1.0 + 0.1 * grit);
      vec3 paint = vec3(0.5 * a / 0.98);
      vec3 steel = vec3(0.17, 0.165, 0.16);
      albedo = mix(paint, steel, max(chip, scratch * 0.8));
      rough = mix(0.72 + 0.14 * sand, 0.42, max(chip, scratch));
      metal = max(chip, scratch) * 0.7;
      height = sand * 0.00025 + grit * 0.0002 - chip * 0.00025;
      alpha = 1.0;
    }`,
  soldierMetal: /* glsl */ `
    // Small metal parts: stamped steel, brass or aluminum, worn bright on the edges.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float fine = fbm01(uv, vec2(80.0), 3, 401.0);
      float wear = smoothstep(0.55, 0.8, fbm01(uv, vec2(10.0), 4, 402.0));
      albedo = vec3(0.5) * (0.9 + 0.2 * fine) * (1.0 + 0.2 * wear);
      rough = mix(0.5, 0.3, wear) + fine * 0.08;
      metal = mix(0.55, 0.9, wear);
      height = fine * 0.0001;
      alpha = 1.0;
    }`,
  soldierSkin: /* glsl */ `
    // Skin: pores, fine mottling and blotches.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float pore = smoothstep(0.72, 0.95, vnoise(uv * 180.0, vec2(180.0), 411.0));
      float fine = fbm01(uv, vec2(60.0), 3, 412.0);
      float mott = fbm01(uv, vec2(6.0), 4, 413.0);
      float blot = fbm01(uv, vec2(14.0), 3, 414.0);
      albedo = vec3(0.5) * (0.95 + 0.08 * fine) * (0.94 + 0.12 * mott) * vec3(1.0, 0.985 + 0.03 * blot, 0.975 + 0.04 * blot) * (1.0 - 0.07 * pore);
      rough = 0.58 + 0.14 * fine + 0.1 * pore;
      metal = 0.0;
      height = -pore * 0.00007 + fine * 0.00005;
      // Alpha: the hairs of a forearm, lying down along it (FRAG_MAP).
      float hx = uv.x + 0.012 * sin(uv.y * 6.2832) + 0.006 * sin(uv.y * 18.85 + 1.0);
      float h1 = vnoise(vec2(hx * 260.0, uv.y * 12.0), vec2(260.0, 12.0), 415.0);
      float h2 = vnoise(vec2((uv.x - 0.015 * sin(uv.y * 6.2832 + 2.0)) * 230.0, uv.y * 10.0), vec2(230.0, 10.0), 416.0);
      alpha = max(smoothstep(0.55, 0.9, h1), smoothstep(0.55, 0.92, h2));
    }`,
  soldierFace: /* glsl */ `
    // Half a head in a fixed layout (the other half is its mirror): u from the
    // middle of the face (0) round past the eye (0.19), the temple (0.45) and
    // the ear (0.71) to the back (1); v from the collar (0.07) up over the lips
    // (0.3), the nostrils (0.44), the eyes (0.67) and the brows (0.73) to the
    // crown (0.92). A tenth of u is about 17 mm at the face, of v 20 mm.
    // The numbers a point are not a color but, for the shader to put
    // together with the man's own coloring (soldierMaterial, FRAG_FACE):
    //   red    how light the skin is (0.5 = as painted on the mesh)
    //   green  hair: the strands of the brow; on the scalp, the strands of the cropped hair
    //   blue   stubble
    //   alpha  the lines of age
    //   and in the place of metal: how much blood shows through the skin
    float fcG(vec2 p, vec2 c, vec2 r) { vec2 d = (p - c) / r; return exp(-dot(d, d)); }
    float fcL(float d, float w) { return exp(-(d * d) / (w * w)); }
    // Hairs side by side: across them and along them (mm), w mm wide, l mm long.
    float fcHairs(float across, float along, float w, float l, float seed) {
      return vnoise(vec2(across / w, along / l) + 200.0, vec2(4096.0), seed);
    }
    // Two sets of them, one crossing over the other.
    float fcTwo(float across, float along, float gk, float seed) {
      float a = fcHairs(across, along, 0.52 / gk, 7.0, seed);
      float b = fcHairs(across + along * 0.16, along + 3.0, 0.66 / gk, 6.0, seed + 0.5);
      return 0.55 * max(a, b) + 0.45 * a * b + 0.1;
    }
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      // (Set in from the cell's edges, mirrored over the middle line, so that far
      // off the cells beside it do not run into the face: FRAG_MAP does the same.)
      uv = (uv - 0.03) / 0.94;
      uv.x = abs(uv.x);
      // (Millimetres on the skin, as near as the drawing's scale allows.)
      float wy = clamp((uv.y - 0.5) * 2.0, -0.94, 0.94);
      vec2 mm = vec2(mix(uv.x * 170.0, 298.0 * (1.0 - pow(max(0.0, 1.0 - uv.x), 0.556)), 0.6), mix(wy * 100.0, 90.0 * wy / sqrt(1.0 - wy * wy), 0.6)) + 500.0;
      // (On a small texture the grain is drawn coarser, never finer than two texels.)
      float gk = clamp(uSize / 512.0, 0.4, 1.0);
      float u = uv.x;
      float v = uv.y;
      float t = 1.0;
      float h = 0.0;
      float lines = 0.0;
      // Pores and a fine uneven grain, coarser on the nose and the cheeks beside it.
      float coarse = max(fcG(uv, vec2(0.03, 0.5), vec2(0.09, 0.1)), 0.8 * fcG(uv, vec2(0.17, 0.5), vec2(0.1, 0.1)));
      float pore = smoothstep(0.62, 0.95, vnoise(mm * 0.8 * gk, vec2(4096.0), 801.0));
      float fine = vnoise((mm + vec2(mm.y, -mm.x) * 0.31) * 0.9 * gk, vec2(4096.0), 802.0);
      float mid = vnoise(mm * 0.33, vec2(4096.0), 803.0);
      float mott = vnoise(mm * 0.09, vec2(4096.0), 804.0);
      t *= (1.0 - pore * (0.05 + 0.1 * coarse)) * (0.96 + 0.08 * fine) * (0.93 + 0.14 * mid) * (0.92 + 0.16 * mott);
      h += fine * 0.07 - pore * (0.08 + 0.12 * coarse) + mid * 0.1;
      // Blood near the surface, in blotches: the cheeks, the end of the nose, its
      // wings, the ears, the lids and the chin; here and there a small spot.
      float blotch = smoothstep(0.25, 0.75, vnoise(mm * 0.13 + 31.0, vec2(4096.0), 806.0) * 0.6 + mid * 0.4);
      float blood = 0.36 * fcG(uv, vec2(0.25, 0.49), vec2(0.15, 0.1)) + 0.55 * fcG(uv, vec2(0.015, 0.49), vec2(0.08, 0.07)) + 0.8 * fcG(uv, vec2(0.72, 0.6), vec2(0.08, 0.2))
        + 0.55 * fcG(uv, vec2(0.17, 0.655), vec2(0.12, 0.045)) + 0.4 * fcG(uv, vec2(0.02, 0.2), vec2(0.09, 0.05));
      blood = (0.18 + blood) * (0.5 + 0.6 * blotch) + 0.5 * smoothstep(0.9, 0.97, vnoise(mm * 0.21 + 77.0, vec2(4096.0), 807.0));
      // The eye: the lash line of the upper lid (thicker to the outside), a
      // finer one below, the fold of the lid over it.
      float ex = (u - 0.193) / 0.069; // -1 the inner corner .. 1 the outer
      float in1 = smoothstep(1.35, 0.95, abs(ex));
      float up = 0.664 + 0.031 * (1.0 - ex * ex) + 0.004 * ex;
      float dn = 0.663 - 0.01 * (1.0 - ex * ex);
      t *= 1.0 - 0.94 * in1 * fcL(v - up - 0.0005, 0.0066 + 0.002 * ex);
      t *= 1.0 - 0.45 * in1 * smoothstep(-0.8, 0.6, ex) * fcL(v - dn, 0.004);
      // The socket: the soft shade between the lid and the brow, deepest beside the nose.
      t *= 1.0 - 0.2 * fcG(uv, vec2(0.175, 0.708), vec2(0.09, 0.02)) - 0.24 * fcG(uv, vec2(0.105, 0.685), vec2(0.032, 0.035));
      float fold = up + 0.017 - 0.006 * ex * ex;
      t *= 1.0 - 0.3 * in1 * fcL(v - fold, 0.0032);
      h -= 0.35 * in1 * fcL(v - fold, 0.004);
      // Between the lids, where the near head has its eyeball: a dark eye, for the far head, which has none.
      t *= 1.0 - 0.8 * smoothstep(1.0, 0.8, abs(ex)) * smoothstep(up + 0.002, up - 0.003, v) * smoothstep(dn - 0.002, dn + 0.003, v);
      // The wet rim under the eye.
      t *= 1.0 + 0.12 * in1 * fcL(v - dn + 0.005, 0.003);
      // Lips: dark where they meet, darker still at the corner, creased from top to bottom.
      float ly = 0.303 + 0.0065 * smoothstep(0.0, 0.04, u) - 0.006 * smoothstep(0.1, 0.147, u);
      float inL = smoothstep(0.155, 0.135, u);
      float lipH = 0.042 * sqrt(max(0.0, 1.0 - pow(u / 0.145, 2.0)));
      float lip = inL * smoothstep(1.0, 0.8, abs(v - ly) / max(lipH, 0.001));
      t *= 1.0 - 0.6 * inL * fcL(v - ly, v > ly ? 0.0045 : 0.0075);
      t *= 1.0 - 0.4 * fcG(uv, vec2(0.147, 0.3), vec2(0.014, 0.011));
      // (The upper lip turns down, away from the light; the lower one catches it.)
      t *= 1.0 + lip * (v > ly ? -0.12 : 0.08 * smoothstep(0.35, 0.6, abs(v - ly) / max(lipH, 0.001)));
      float lc = vnoise(vec2(mm.x * 1.1, mm.y * 0.1), vec2(4096.0), 811.0);
      t *= 1.0 - lip * 0.1 * smoothstep(0.5, 0.9, lc);
      h -= lip * 0.2 * smoothstep(0.4, 0.95, lc);
      // The edge of the lips is soft and a little lighter above.
      t *= 1.0 + 0.07 * inL * fcL(v - ly - lipH - 0.006, 0.006);
      t *= 1.0 - 0.14 * inL * fcL(v - ly + lipH + 0.012, 0.012);
      // Nostril, and the groove round the wing of the nose.
      t *= 1.0 - 0.75 * fcG(uv, vec2(0.05, 0.4365), vec2(0.022, 0.0085));
      float gr = length((uv - vec2(0.07, 0.468)) / vec2(0.034, 0.036)) - 1.0;
      t *= 1.0 - 0.2 * fcL(gr, 0.14) * smoothstep(0.055, 0.085, u);
      // Lines of age: the forehead, between the brows, crow's feet, under the
      // eyes, from the nose to the mouth, round the mouth and across the neck.
      float wv = (vnoise(vec2(mm.x * 0.045, mm.y * 0.012), vec2(4096.0), 821.0) - 0.5) * 0.02;
      float brk = smoothstep(0.3, 0.7, vnoise(vec2(mm.x * 0.07, mm.y * 0.12), vec2(4096.0), 822.0));
      float fz = smoothstep(0.785, 0.81, v) * smoothstep(0.885, 0.86, v) * smoothstep(0.36, 0.2, u);
      lines += 0.42 * fz * brk * (fcL(v - 0.806 - wv, 0.0048) + fcL(v - 0.829 - wv * 1.2, 0.005) + fcL(v - 0.851 - wv, 0.0045));
      lines += 0.5 * fcL(u - 0.028 - 0.1 * (v - 0.72), 0.0055) * smoothstep(0.69, 0.71, v) * smoothstep(0.765, 0.74, v);
      for (int i = 0; i < 4; i++) {
        float a = (float(i) - 1.4) * 0.42;
        vec2 d = uv - vec2(0.275, 0.665);
        float along = d.x * cos(a) + d.y * sin(a);
        lines += 0.5 * fcL(-d.x * sin(a) + d.y * cos(a) + along * along * 1.2, 0.0024) * smoothstep(0.0, 0.015, along) * smoothstep(0.075, 0.03, along);
      }
      lines += 0.7 * fcL(v - (0.622 + 0.55 * pow(u - 0.19, 2.0) * 6.0), 0.005) * smoothstep(0.11, 0.14, u) * smoothstep(0.27, 0.23, u);
      float nl = 0.102 + 0.068 * sin(clamp((0.485 - v) / 0.19, 0.0, 1.0) * 1.5708);
      lines += 0.55 * fcL(u - nl, 0.013) * smoothstep(0.485, 0.45, v) * smoothstep(0.29, 0.34, v);
      lines += 0.4 * fcL(u - 0.165 - 0.1 * (0.29 - v), 0.006) * smoothstep(0.29, 0.275, v) * smoothstep(0.22, 0.25, v);
      lines += 0.5 * smoothstep(0.16, 0.13, v) * smoothstep(0.55, 0.3, u) * (fcL(v - 0.128 - wv, 0.0025) + fcL(v - 0.107 + wv, 0.0025));
      h -= lines * 0.4;
      // The neck: the cords from behind the ears down to the breastbone, the
      // hollow in front of each, and the Adam's apple.
      float nk = smoothstep(0.17, 0.14, v + 0.1 * smoothstep(0.25, 0.6, u) * step(v, 0.4) - 0.14 * smoothstep(0.3, 0.65, u)) * smoothstep(0.05, 0.08, v);
      float cd = u - mix(0.1, 0.66, smoothstep(0.05, 0.31, v));
      float cord = nk * fcL(cd, 0.045);
      float pit = nk * fcL(cd + 0.085, 0.04) * smoothstep(0.02, 0.1, u); // (not down the middle of the throat)
      float apple = fcG(uv, vec2(0.0, 0.118), vec2(0.035, 0.02));
      t *= 1.0 + 0.05 * cord - 0.13 * pit + 0.05 * apple;
      h += 2.6 * cord - 1.2 * pit + 3.0 * apple;
      // The brow: hairs growing up and out from the nose, then lying along it,
      // the lower ones up and the upper ones down to meet in a ridge.
      float bs = clamp((u - 0.045) / 0.305, 0.0, 1.0); // 0 by the nose .. 1 the tail
      float bc = mix(0.729, 0.745, smoothstep(0.0, 0.62, bs)) - 0.036 * pow(max(0.0, (bs - 0.6) / 0.4), 1.6);
      float bw = mix(0.0185, 0.0155, bs) * (1.0 - 0.72 * smoothstep(0.55, 1.0, bs));
      float across = (v - bc) / bw;
      float ends = smoothstep(0.03, 0.075, u) * smoothstep(0.365, 0.3, u);
      vec2 bm = vec2(u * 170.0, (v - bc) * 210.0);
      float w0 = smoothstep(0.24, 0.1, bs);
      float w2 = smoothstep(0.4, 0.7, bs);
      float upright = fcTwo(bm.x - 0.3 * bm.y, bm.y, gk, 831.0);
      float slanting = fcTwo(bm.x * 0.6 - 0.8 * bm.y, bm.x * 0.8 + 0.6 * bm.y, gk, 833.0);
      float lying = fcTwo(bm.y * 0.97 - 0.16 * bm.x, bm.x, gk, 835.0);
      float strand = mix(mix(slanting, upright, w0), lying, w2);
      float body = ends * exp(-pow(abs(across), 2.6)) * (0.62 + 0.38 * smoothstep(0.0, 0.25, bs));
      float brow = clamp(body * 0.5 + body * smoothstep(0.3, 0.72, strand) * 0.65, 0.0, 1.0);
      // A few stray hairs round it.
      brow = max(brow, 0.6 * ends * exp(-pow(abs(across) / 1.7, 2.0)) * smoothstep(0.62, 0.8, strand));
      h += brow * strand * 0.5;
      // The scalp: cropped hair combed back and down, in clumps.
      float inBrow = step(u, 0.43) * step(v, 0.79);
      float sway = mm.x + (vnoise(mm * vec2(0.05, 0.03), vec2(4096.0), 841.0) - 0.5) * 14.0 + mm.y * 0.2;
      float c1 = fcTwo(sway, mm.y, gk, 842.0);
      float c2 = fcHairs(sway, mm.y, 2.6, 18.0, 843.0);
      float scalp = clamp(0.62 * c1 + 0.38 * c2, 0.0, 1.0);
      // (Between the brow's part of the picture and the scalp's a bare strip, or one would run into the other.)
      // (At the back of the head a texel is several millimetres wide: no strands.)
      scalp = mix(scalp, 0.52, smoothstep(0.93, 0.99, u));
      float hair = mix(scalp * max(smoothstep(0.445, 0.46, u), smoothstep(0.8, 0.812, v)), brow, inBrow);
      h += (1.0 - inBrow) * scalp * 0.3;
      // Stubble: the beard's ground from the sideburns down the jaw to the
      // throat, and the upper lip; thin on the cheeks, none on the lips.
      float top = mix(0.375, 0.6, smoothstep(0.3, 0.56, u));
      float bd = smoothstep(top + 0.02, top - 0.06, v) * smoothstep(0.075, 0.135, v) * smoothstep(0.68, 0.6, u);
      bd *= mix(1.0, smoothstep(0.64, 0.5, u) * 0.9 + 0.1, step(0.4, v));
      float mo = smoothstep(0.125, 0.1, u) * smoothstep(0.412, 0.395, v) * smoothstep(0.332, 0.345, v) * (0.75 + 0.25 * smoothstep(0.0, 0.03, u));
      float aroundMouth = smoothstep(0.95, 1.25, length((uv - vec2(0.0, 0.302)) / vec2(0.158, 0.05)));
      bd = max(bd * aroundMouth * (1.0 - 0.45 * fcG(uv, vec2(0.1, 0.24), vec2(0.03, 0.03))), mo * aroundMouth * 0.95);
      float dots = smoothstep(0.25, 0.95, vnoise((mm + vec2(mm.y * 0.4, 0.0)) * vec2(1.0, 0.75) * gk, vec2(4096.0), 851.0));
      float stub = bd * (0.68 + 0.32 * dots);
      h += bd * dots * 0.08;
      // Oily on the forehead, the nose, the cheekbones and the lips; dull on the cheeks and jaw.
      float oil = fcG(uv, vec2(0.02, 0.56), vec2(0.045, 0.14)) + 0.8 * fcG(uv, vec2(0.0, 0.82), vec2(0.24, 0.05)) + 0.7 * fcG(uv, vec2(0.27, 0.585), vec2(0.09, 0.035)) + 0.4 * fcG(uv, vec2(0.0, 0.2), vec2(0.06, 0.03));
      rough = 0.6 - 0.24 * min(1.0, oil) - 0.2 * lip + 0.08 * fine + 0.1 * pore + 0.06 * (mid - 0.5);
      rough = mix(rough, 0.62, max(brow, (1.0 - inBrow) * step(0.8, v)));
      albedo = vec3(clamp(0.5 * t, 0.0, 1.0), hair, stub);
      metal = clamp(mix(blood, 0.6, lip), 0.0, 1.0);
      height = h * 0.003;
      alpha = clamp(lines, 0.0, 1.0);
    }`,
  soldierSplinter: /* glsl */ `
    // German Splittertarn (1931): angular green and brown patches on a tan-grey
    // base, with short dark green rain strokes. Tile = 0.6 m.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      vec2 q = vec2(uv.x + uv.y, uv.y);
      vec3 v1 = voronoi(q, vec2(4.0, 6.0), 1.0, 431.0);
      vec3 v2 = voronoi(q + vec2(0.37, 0.11), vec2(5.0, 4.0), 1.0, 432.0);
      vec3 base = srgb(vec3(0.6, 0.57, 0.46));
      vec3 green = srgb(vec3(0.34, 0.39, 0.27));
      vec3 brown = srgb(vec3(0.42, 0.33, 0.23));
      vec3 c = base;
      if (v1.z < 0.34) c = green;
      else if (v1.z < 0.56) c = brown;
      if (v2.z < 0.18) c = green;
      float col = floor(uv.x * 90.0);
      float r = fract(uv.x * 90.0);
      float line = smoothstep(0.3, 0.42, r) * smoothstep(0.7, 0.58, r);
      float dash = step(0.55, hash12(vec2(col, floor(uv.y * 26.0)) + 3.7));
      c = mix(c, srgb(vec3(0.21, 0.27, 0.19)), line * dash * 0.9);
      vec2 p = uv * 200.0;
      float w = 0.5 + 0.5 * sin(p.x * 6.2831853) * sin(p.y * 6.2831853);
      float mott = fbm01(uv, vec2(8.0), 4, 433.0);
      albedo = c * (0.97 + 0.04 * w) * (0.92 + 0.16 * mott);
      rough = 0.85;
      metal = 0.0;
      height = w * 0.0001 + mott * 0.0002;
      alpha = 1.0;
    }`,
  soldierWaterCamo: /* glsl */ `
    // German Sumpftarn (1943): soft brown and green blotches on light tan, rain strokes.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float n1 = fbm01(uv, vec2(6.0), 5, 441.0);
      float n2 = fbm01(uv, vec2(7.0), 5, 442.0);
      vec3 c = srgb(vec3(0.67, 0.63, 0.5));
      c = mix(c, srgb(vec3(0.43, 0.46, 0.31)), smoothstep(0.5, 0.58, n1));
      c = mix(c, srgb(vec3(0.5, 0.4, 0.28)), smoothstep(0.54, 0.62, n2) * 0.85);
      float col = floor(uv.x * 100.0);
      float r = fract(uv.x * 100.0);
      float line = smoothstep(0.3, 0.42, r) * smoothstep(0.7, 0.58, r);
      float dash = step(0.6, hash12(vec2(col, floor(uv.y * 30.0)) + 9.1));
      c = mix(c, srgb(vec3(0.33, 0.33, 0.24)), line * dash * 0.7);
      vec2 p = uv * 200.0;
      float w = 0.5 + 0.5 * sin(p.x * 6.2831853) * sin(p.y * 6.2831853);
      albedo = c * (0.97 + 0.04 * w);
      rough = 0.86;
      metal = 0.0;
      height = w * 0.0001;
      alpha = 1.0;
    }`,
  soldierAmoeba: /* glsl */ `
    // Soviet amoeba (MKK) camouflage: dark brown blots on khaki.
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float n = fbm01(uv, vec2(5.0), 5, 451.0);
      float n2 = fbm01(uv, vec2(9.0), 4, 452.0);
      vec3 c = mix(srgb(vec3(0.55, 0.52, 0.35)), srgb(vec3(0.3, 0.25, 0.16)), smoothstep(0.55, 0.575, n + (n2 - 0.5) * 0.25));
      vec2 p = uv * 200.0;
      float w = 0.5 + 0.5 * sin(p.x * 6.2831853) * sin(p.y * 6.2831853);
      float mott = fbm01(uv, vec2(8.0), 4, 453.0);
      albedo = c * (0.97 + 0.04 * w) * (0.92 + 0.16 * mott);
      rough = 0.86;
      metal = 0.0;
      height = w * 0.0001 + mott * 0.0002;
      alpha = 1.0;
    }`,
  soldierHand: /* glsl */ `
    // The skin of a bare hand in a fixed layout (buildHand sets the UVs): the
    // palm and the back of the hand in u 0.01-0.49, round the hand from the
    // little-finger edge (0.13 palm, 0.25 thumb edge, 0.37 back) and v from
    // 4.5 cm above the wrist (0; 0.33 the wrist) to the knuckles (1); the five fingers in strips of 0.1 from
    // u 0.5 (thumb first), round the finger (0 pad, 0.5 nail side) and v from
    // the root (0) through the knuckle (0.19) and the joints (0.52, 0.76) to
    // the tip (0.94) and its rounded end. Creases of the palm and the joints, wrinkles over the knuckles,
    // veins on the back, nails with moons and dirty free edges. Sizes from an
    // adult man's hand (est.): palm 10 x 8.5 cm, fingers 1.5-1.9 cm across.
    float hLine(float d, float w) { return exp(-(d * d) / (w * w)); }
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      vec3 tint = vec3(1.0);
      float h = 0.0;
      float crease = 0.0;
      rough = 0.56;
      if (uv.x < 0.5) {
        float U = clamp((uv.x - 0.01) / 0.48, 0.0, 1.0);
        // (0 the wrist, 1 the knuckles; the last third is the start of the forearm.)
        float V = 1.5 * clamp((uv.y - 0.005) / 0.99, 0.0, 1.0) - 0.5;
        vec2 mm = vec2(U * 200.0, V * 92.5) + 100.0;
        rough = mix(0.67, 0.56, smoothstep(-0.4, 0.1, V)); // (as the forearm's skin where it meets it)
        float fine = vnoise(mm * 1.1, vec2(4096.0), 601.0);
        float mott = vnoise(mm * 0.12, vec2(4096.0), 602.0);
        tint *= (0.96 + 0.08 * fine) * (0.94 + 0.12 * mott);
        h += fine * 0.0004;
        float palm = 1.0 - smoothstep(0.17, 0.25, abs(U - 0.25));
        float back = 1.0 - smoothstep(0.17, 0.25, abs(U - 0.75));
        // Palm: the heart line from the little-finger edge toward the gap
        // between index and middle, the head line from the index edge across,
        // the life line round the ball of the thumb, bracelets at the wrist.
        float cU = clamp(U, 0.02, 0.37);
        float lH = hLine((V - (0.72 + 0.4 * cU + 0.04 * sin(cU * 9.0))) * 102.0, 0.75) * smoothstep(0.0, 0.04, U) * smoothstep(0.39, 0.33, U);
        float lHd = hLine((V - (0.6 + 0.12 * (U - 0.1) / 0.37 + 0.02 * sin(U * 14.0))) * 102.0, 0.7) * smoothstep(0.08, 0.16, U) * smoothstep(0.5, 0.45, U);
        float uL = 0.3 + 0.16 * sin(clamp(V / 0.71, 0.0, 1.0) * 1.5708);
        float lL = hLine((U - uL) * 200.0, 0.8) * smoothstep(0.08, 0.2, V) * smoothstep(0.76, 0.68, V);
        float lW = (hLine((V - 0.03) * 102.0, 0.5) + 0.7 * hLine((V - 0.075) * 102.0, 0.45)) * smoothstep(0.06, 0.12, U) * smoothstep(0.44, 0.38, U);
        float fl = smoothstep(0.62, 0.9, vnoise(vec2(mm.x * 0.35, mm.y * 1.4), vec2(4096.0), 603.0));
        crease += palm * (max(max(lH, lHd), max(lL, lW)) + fl * 0.18);
        tint *= mix(vec3(1.0), vec3(1.04, 0.97, 0.95), palm * 0.5);
        // Back: veins from the wrist toward the gaps between the knuckles,
        // wrinkles over the knuckles, a fine diamond grain.
        float vein = 0.0;
        for (int i = 0; i < 3; i++) {
          float fi = float(i);
          float u0 = 0.68 + fi * 0.07 + 0.012 * sin(V * 8.0 + fi * 2.1) + 0.02 * (V - 0.5) * (fi - 1.0);
          vein = max(vein, hLine((U - u0) * 200.0, 1.3) * smoothstep(0.05, 0.25, V) * smoothstep(0.88, 0.7, V));
        }
        tint *= mix(vec3(1.0), vec3(0.84, 0.88, 1.05), vein * 0.6 * back);
        h += vein * back * 0.0015;
        float kw = 0.0;
        for (int i = 0; i < 4; i++) {
          float uk = i == 0 ? 0.663 : i == 1 ? 0.735 : i == 2 ? 0.78 : 0.847;
          vec2 d = vec2((U - uk) * 200.0, (V - 0.97) * 102.0);
          float r = length(d * vec2(1.0, 1.3));
          kw = max(kw, (0.5 + 0.5 * cos(r * 1.9)) * smoothstep(9.0, 3.0, r) * smoothstep(1.5, 3.0, r));
        }
        float dia = abs(sin((mm.x + mm.y) * 2.2)) * abs(sin((mm.x - mm.y) * 2.2));
        crease += back * (kw * 0.6 + (1.0 - dia) * 0.1);
      } else {
        float k = floor((uv.x - 0.5) / 0.1);
        float Uf = clamp(((uv.x - 0.5 - k * 0.1) / 0.1 - 0.01) / 0.98, 0.0, 1.0);
        float V = clamp((uv.y - 0.005) / 0.99, 0.0, 1.0);
        float circ = k < 0.5 ? 53.0 : 48.0;
        vec2 mm = vec2(Uf * circ, V * 110.0);
        float fine = vnoise(mm * 1.2, vec2(4096.0), 611.0 + k);
        tint *= 0.96 + 0.08 * fine;
        h += fine * 0.0003;
        float dp = min(Uf, 1.0 - Uf);
        float pad = 1.0 - smoothstep(0.14, 0.3, dp);
        float dor = 1.0 - smoothstep(0.12, 0.3, abs(Uf - 0.5));
        // Flexion creases under the joints (the thumb has no crease at its root).
        float c = 0.0;
        if (k > 0.5) c = max(c, hLine((V - 0.24) * 110.0, 0.6) + 0.8 * hLine((V - 0.272) * 110.0, 0.5));
        c = max(c, hLine((V - 0.51) * 110.0, 0.6) + 0.8 * hLine((V - 0.535) * 110.0, 0.5));
        c = max(c, hLine((V - 0.755) * 110.0, 0.6));
        crease += pad * min(1.0, c);
        // Wrinkles over the middle and end joints, bowed toward the tip.
        float kj = 0.0;
        for (int j = 0; j < 2; j++) {
          float vc = j == 0 ? 0.52 : 0.76;
          float span = j == 0 ? 7.0 : 4.5;
          vec2 d = vec2((Uf - 0.5) * circ, (V - vc) * 110.0);
          float bow = d.y + 0.012 * d.x * d.x;
          kj = max(kj, (0.5 + 0.5 * cos(bow * 2.4)) * smoothstep(span, span * 0.4, abs(bow)) * smoothstep(9.0, 4.0, abs(d.x)));
        }
        crease += dor * kj * 0.65;
        // The nail: plate, the fold and cuticle round its base, the moon, the free edge.
        float nw = k < 0.5 ? 0.125 : 0.105;
        vec2 nq = vec2((Uf - 0.5) / nw, (V - 0.8925) / 0.0625);
        float nd = pow(pow(abs(nq.x), 3.0) + pow(abs(nq.y), 3.0), 1.0 / 3.0);
        float nail = 1.0 - smoothstep(0.9, 1.0, nd);
        float fold = hLine((nd - 1.0) * 6.0, 0.6) * step(nq.y, 0.3);
        float moon = smoothstep(-0.6, -0.95, nq.y) * nail;
        float edge = smoothstep(0.62, 0.8, nq.y) * nail;
        tint = mix(tint, tint * vec3(1.16, 1.0, 0.98), nail);
        tint = mix(tint, vec3(1.25, 1.18, 1.12), moon * 0.35);
        tint = mix(tint, vec3(1.35, 1.3, 1.2), edge * 0.6);
        tint *= 1.0 - 0.35 * fold;
        tint *= 1.0 - 0.45 * hLine((nq.y - 0.68) * 8.0, 0.7) * nail;
        h += nail * 0.0006 - fold * 0.0004;
        rough = mix(rough, 0.32, nail);
        tint *= mix(vec3(1.0), vec3(1.03, 0.97, 0.95), pad * smoothstep(0.8, 0.93, V));
      }
      float cr = clamp(crease, 0.0, 1.0);
      tint *= 1.0 - 0.36 * cr;
      albedo = vec3(0.5) * tint;
      height = h - cr * 0.0012;
      metal = 0.0;
      alpha = 1.0;
    }`,
  soldierPack: /* glsl */ `
    // Sewn canvas packs, painted in a fixed layout (soldierGear.js lays the UVs):
    //  - v 0 to 0.56: the body of a boxy pack unrolled, from the middle of one
    //    side round the outside to the middle of the other (side panel to u
    //    0.14, the outer face, side panel from 0.86), its top at v 0: 40 x 36 cm;
    //  - v 0.57 to 1: a flap from its hinge (top) to its free edge, 25 x 22 cm:
    //    in u 0 to 0.5 with "U.S." stencilled on it, in u 0.5 to 1 plain.
    // Seams stand up and are rubbed pale, with a row of stitches either side;
    // the flap's edge is bound in tape; the cloth is stained and creased. The
    // threads themselves come from the canvas cell (the material lays them over).
    ${PACK_LIB}
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float h = 0.0;
      float t = 1.0;
      if (uv.y < 0.565) {
        vec2 m = vec2((uv.x - 0.5) * 0.4, uv.y / 0.56 * 0.36);
        t = pkCanvas(uv, m, 701.0, h);
        float ax = abs(m.x);
        float face = 1.0 - smoothstep(0.136, 0.14, ax);
        // The seams down the corners and round the bottom; the hem of the mouth.
        t *= pkSeam(ax - 0.144, m.y, h);
        t *= pkSeam(m.y - 0.338, m.x, h);
        float hem = 1.0 - smoothstep(0.014, 0.016, m.y);
        float st = pkSt(m.y - 0.0125, m.x);
        // A flat seam across the face where two panels join: two rows of stitches.
        float dp = m.y - 0.232;
        float fell = pkBand(dp, 0.0062) * face;
        st = max(st, max(pkSt(dp - 0.0046, m.x), pkSt(dp + 0.0046, m.x)) * face);
        // The tabs the straps buckle to, each sewn down with a box and a cross.
        float tab = 0.0;
        for (int i = 0; i < 2; i++) {
          vec2 q = vec2(m.x - (i == 0 ? -0.07 : 0.07), m.y - 0.3);
          tab = max(tab, 1.0 - smoothstep(-0.0008, 0.0008, pkBox(q, vec2(0.0135, 0.03))));
          float sq = max(abs(q.x), abs(q.y));
          float dx = abs(sq - 0.0095);
          if (sq < 0.0095) dx = min(dx, min(abs(q.x - q.y), abs(q.x + q.y)) * 0.7071);
          st = max(st, pkBand(dx, 0.0013) * step(0.3, fract((q.x + q.y * 1.37) / 0.005)));
        }
        float ribs = 0.5 + 0.5 * sin(m.x * 3927.0);
        t = mix(t, t * 0.86 * (0.92 + 0.16 * ribs), tab);
        t *= (1.0 + 0.06 * hem + 0.06 * fell) * (1.0 - 0.38 * st);
        // Dirt toward the bottom, where it is set down; the belly rubbed paler.
        float n = fbm01(uv, vec2(9.0), 3, 720.0);
        t *= 1.0 - 0.32 * smoothstep(0.2, 0.36, m.y) * (0.35 + 0.65 * n);
        t *= 1.0 + 0.12 * (1.0 - smoothstep(0.04, 0.12, length(vec2(m.x, (m.y - 0.27) * 1.3)))) * n;
        h += (hem + fell) * 0.0006 + tab * 0.0012 - st * 0.0007;
      } else {
        bool us = uv.x < 0.5;
        vec2 m = vec2((fract(uv.x * 2.0) - 0.5) * 0.25, (uv.y - 0.57) / 0.43 * 0.22);
        t = pkCanvas(uv, m, 731.0, h);
        float ax = abs(m.x);
        // The tape binding the two sides and the free edge, stitched through.
        float de = min(0.125 - ax, 0.22 - m.y);
        float bind = 1.0 - smoothstep(0.012, 0.0132, de);
        float st = pkSt(de - 0.0092, (0.125 - ax) < (0.22 - m.y) ? m.y : m.x);
        float lip = pkBand(de - 0.0138, 0.0016);
        float worn = 1.0 - smoothstep(0.0, 0.0035, de);
        t = mix(t, t * 0.8, bind);
        t *= (1.0 - 0.3 * lip) * (1.0 + 0.28 * worn) * (1.0 - 0.4 * st);
        // Grime gathered along the two straps that lie over it.
        // (Only the stencilled flap has straps: the plain one closes bags and covers.)
        float sd = min(abs(m.x + 0.07), abs(m.x - 0.07));
        if (us) t *= 1.0 - 0.24 * pkBand(sd - 0.0145, 0.0045);
        // Faded by the sun in the middle; dirtier toward the free edge.
        t *= 1.0 + 0.1 * (1.0 - smoothstep(0.03, 0.12, length(vec2(m.x, m.y - 0.1))));
        t *= 1.0 - 0.2 * smoothstep(0.15, 0.22, m.y) * fbm01(uv, vec2(9.0), 3, 740.0);
        if (us) {
          // "U.S." in black stencil ink, 45 mm high, part worn away.
          // (Spread so the handle of a spade hung down the middle passes between the letters.)
          vec2 q = vec2(m.x, 0.108 - m.y);
          vec2 bar = vec2(0.0035, 0.0225);
          vec2 arm = vec2(0.012, 0.0035);
          vec2 dot = vec2(0.0035);
          float d = min(pkBox(q - vec2(-0.0485, 0.0), bar), pkBox(q - vec2(-0.0315, 0.0), bar));
          d = min(d, pkBox(q - vec2(-0.04, -0.019), arm));
          d = min(d, pkBox(q - vec2(-0.0205, -0.019), dot));
          d = min(d, min(pkBox(q - vec2(0.029, 0.019), arm), min(pkBox(q - vec2(0.029, 0.0), arm), pkBox(q - vec2(0.029, -0.019), arm))));
          d = min(d, min(pkBox(q - vec2(0.0205, 0.0095), vec2(0.0035, 0.013)), pkBox(q - vec2(0.0375, -0.0095), vec2(0.0035, 0.013))));
          d = min(d, pkBox(q - vec2(0.0485, -0.019), dot));
          float ink = 1.0 - smoothstep(0.0002, 0.0013, d);
          ink *= 0.74 + 0.26 * smoothstep(0.35, 0.6, fbm01(uv, vec2(90.0), 2, 745.0));
          ink *= 0.75 + 0.25 * smoothstep(0.3, 0.55, fbm01(uv, vec2(14.0), 2, 746.0));
          t *= 1.0 - 0.6 * ink;
        }
        h += bind * 0.0012 - st * 0.0007 - lip * 0.0005;
      }
      albedo = vec3(0.5 * t / 0.94);
      rough = 0.93;
      metal = 0.0;
      height = h * 2.0;
      alpha = 1.0;
    }`,
  soldierSack: /* glsl */ `
    // A drawstring sack of tent cloth (the Soviet veshmeshok), unrolled from one
    // side seam round the outside to the other, mouth at v 0: 47 x 40 cm. The
    // cloth gathered into pleats below the tied mouth, flat seams down the
    // sides and along the bottom, the lower corners doubled where the straps
    // are sewn on, stains and creases.
    ${PACK_LIB}
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float h = 0.0;
      vec2 m = vec2((uv.x - 0.5) * 0.47, uv.y * 0.4);
      float t = pkCanvas(uv, m, 761.0, h);
      float coarse = vnoise(vec2(m.x * 320.0, m.y * 22.0), vec2(4096.0), 771.0);
      t *= 0.94 + 0.12 * coarse;
      // Pleats running down from the mouth, dying out a hand's width below it.
      // (Some deep and long, some slight and short, none evenly spaced.)
      float wob = fbm(uv, vec2(5.0, 2.0), 3, 772.0);
      float ph = uv.x * 21.0 + wob * 2.2;
      float each = hash12(vec2(floor(ph), 7.0));
      float fade = 1.0 - smoothstep(0.02, 0.07 + 0.1 * each, m.y);
      float pl = 0.5 + 0.5 * cos(fract(ph) * 6.2831853);
      float deep = pl * pl * pl * pl * fade * (0.45 + 0.55 * each);
      t *= 1.0 - 0.42 * deep + 0.08 * fade * (1.0 - pl);
      h -= deep * 0.0016;
      float ax = abs(m.x);
      float st = 0.0;
      // The side seams and the bottom seam: felled flat, two rows of stitches.
      float ds = ax - 0.222;
      float db = m.y - 0.386;
      float fell = max(pkBand(ds, 0.0062), pkBand(db, 0.0062));
      st = max(max(pkSt(ds - 0.0046, m.y), pkSt(ds + 0.0046, m.y)), max(pkSt(db - 0.0046, m.x), pkSt(db + 0.0046, m.x)));
      // The lower corners, doubled.
      float dd = ((0.222 - ax) + (0.386 - m.y) - 0.08) * 0.7071;
      float dbl = (1.0 - smoothstep(-0.0008, 0.0008, dd)) * step(ax, 0.222) * step(m.y, 0.386);
      st = max(st, pkSt(dd + 0.004, m.x * 1.414) * step(ax, 0.222) * step(m.y, 0.386));
      t = mix(t, t * 0.9, dbl);
      t *= (1.0 + 0.07 * fell) * (1.0 - 0.38 * st);
      float n = fbm01(uv, vec2(9.0), 3, 780.0);
      t *= 1.0 - 0.34 * smoothstep(0.22, 0.4, m.y) * (0.35 + 0.65 * n);
      t *= 1.0 + 0.12 * (1.0 - smoothstep(0.05, 0.15, length(vec2(m.x, (m.y - 0.27) * 1.2)))) * n;
      h += fell * 0.0007 + dbl * 0.0007 - st * 0.0007;
      albedo = vec3(0.5 * t / 0.93);
      rough = 0.94;
      metal = 0.0;
      height = h * 2.0;
      alpha = 1.0;
    }`,
  soldierWrinkle: /* glsl */ `
    // Folds and creases of worn cloth, at the scale of a hand so they still read
    // a few meters away: soft ridges running round the limb or body (along u),
    // 2.5 to 4 cm apart, wandering and breaking off, and a few diagonal
    // creases; up to ~4 mm high. The albedo is the cavity (darker in the hollows).
    void surface(vec2 uv, out vec3 albedo, out float rough, out float height, out float metal, out float alpha) {
      float w1 = fbm(uv, vec2(3.0), 3, 501.0);
      float w2 = fbm(uv, vec2(2.0, 4.0), 2, 502.0);
      float f = 0.5 + 0.5 * sin((uv.y * 10.0 + w1 * 1.8 + w2 * 0.7) * 6.2831853);
      f = pow(f, 2.0);
      float keep = smoothstep(0.4, 0.75, fbm01(uv, vec2(3.0, 5.0), 3, 503.0));
      float dg = 0.5 + 0.5 * sin((uv.x * 2.0 + uv.y * 6.0 + w2 * 0.9) * 6.2831853);
      dg = pow(dg, 5.0) * smoothstep(0.45, 0.75, fbm01(uv, vec2(3.0), 2, 504.0));
      float h = clamp(f * keep + 0.7 * dg, 0.0, 1.2);
      height = h * 0.004;
      albedo = vec3(0.5 * (0.74 + 0.26 * smoothstep(0.0, 0.8, h)) / 0.87);
      rough = 0.9;
      metal = 0.0;
      alpha = 1.0;
    }`,
};

// Presets: [name, tile size (m), normal strength, the photograph of the real
// stuff it is made from (clothPhotoData.js), if any].
const CELLS = [
  ['soldierWool', 0.15, 1, 'wool'],
  ['soldierCotton', 0.15, 1, 'cotton'],
  ['soldierHBT', 0.18, 1, 'cotton'],
  ['soldierDuck', 0.14, 1, 'canvas'],
  ['soldierWebbing', 0.1, 1],
  ['soldierKnit', 0.1, 1],
  ['soldierLeather', 0.2, 1, 'leather'],
  ['soldierSuede', 0.15, 1],
  ['soldierPaint', 0.2, 1],
  ['soldierMetal', 0.1, 1],
  ['soldierSkin', 0.1, 0.6],
  ['soldierFace', 1, 1], // half a head
  ['soldierSplinter', 0.6, 1],
  ['soldierWaterCamo', 0.6, 1],
  ['soldierAmoeba', 0.7, 1],
  ['burlap', null, 1], // the library's own hessian
  ['soldierWrinkle', 0.32, 1],
  ['soldierHand', 1, 1], // one hand per cell
  ['soldierPack', 1, 1], // one layout per cell
  ['soldierSack', 1, 1],
];
const presets = {};
for (const [name, world, ns, photo] of CELLS) {
  if (!GLSL[name]) continue;
  presets[`${name}Tex`] = { mat: name, world, normalScale: ns, ...(photo ? { photo } : {}) };
}
if (!PRESETS.soldierWoolTex) {
  addPhotos(CLOTH_PHOTOS);
  addMaterials(GLSL, presets);
}
export const CELL_PRESETS = CELLS.map(([name]) => (GLSL[name] ? `${name}Tex` : name));
// The size of one repeat of a camouflage print (m), or 0 for plain cloth.
export const printSize = (cell) => (cell >= CAMO_BASE ? CAMOS[cell - CAMO_BASE].world : cell === CELL.splinter || cell === CELL.waterCamo || cell === CELL.amoeba ? CELLS[cell][1] : 0);
const COLS = 4;
const ROWS = Math.ceil(CELLS.length / COLS);

// ---------------------------------------------------------------------------
// The shader patch: sample the atlas cell of each vertex, tiled by the vertex
// UVs (meters), with explicit gradients so mipmaps follow the tiling and stay
// inside the cell. Skin gets a little light wrap (subsurface scattering, est.),
// and `gloss` makes eyes, lips and polished leather shine.
const VERT_DECL = /* glsl */ `
attribute vec2 soldierMat;
flat varying vec4 vSCell; // the texture cell; his own wear; his hair's color; his face (setSoldierWear)
flat varying float vSShade; // how much of the sky the trees over him keep off (setSoldierShade)
centroid varying float vSGloss;
varying vec2 vSUv;
varying float vSCrease;
varying vec3 vSBind;
varying vec3 vSBindN;`;
// Crease strength: some everywhere (base), most where the skin weights blend
// between bones (elbows, knees, the waist, armpits, the crotch), where cloth
// bunches. The first-person sleeves, seen from a hand's breadth, get more.
const vertMain = (base) => /* glsl */ `
vSCell = vec4( soldierMat.x, 0.0, 0.0, 0.0 );
vSShade = 0.0;
vSGloss = soldierMat.y;
vSUv = uv;
// The bind pose position and normal: fixed on the body however he moves, so
// the dirt, fading and sweat stay put on the cloth.
vSBind = position;
vSBindN = normal;
#ifdef USE_SKINNING
  // This man's own wear (setSoldierWear): one spare texel after the bones.
  {
    int sSz = textureSize( boneTexture, 0 ).x;
    int sJ = ${BONE_COUNT * 4};
    if ( sJ < sSz * sSz ) {
      vec4 sOwn = texelFetch( boneTexture, ivec2( sJ % sSz, sJ / sSz ), 0 );
      vSCell.yzw = sOwn.xyz;
      vSShade = sOwn.w;
    }
  }
  float sMaxW = max( max( skinWeight.x, skinWeight.y ), max( skinWeight.z, skinWeight.w ) );
  vSCrease = ${base.toFixed(2)} + 0.9 * smoothstep( 0.0, 0.3, 1.0 - sMaxW );
  // On the body (hips, spine, chest: bones 0 to 2) the creases are much
  // fainter than on the limbs: they run round, as cloth bunches at an elbow or
  // knee, and all over a tunic's front they looked like crumpled paper.
  vSCrease *= 1.0 - 0.65 * dot( skinWeight, vec4( lessThan( skinIndex, vec4( 2.5 ) ) ) );
#else
  vSCrease = ${base.toFixed(2)};
#endif`;
// Helpers of the weathering layer (below).
const WEATHER_FUNCS = /* glsl */ `
float sHash3( vec3 p ) {
  p = fract( p * 0.1031 );
  p += dot( p, p.zyx + 31.32 );
  return fract( ( p.x + p.y ) * p.z );
}
// Smooth value noise in 3D, 0..1.
float sNoise3( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  vec2 e = vec2( 1.0, 0.0 );
  return mix(
    mix( mix( sHash3( i ), sHash3( i + e.xyy ), f.x ), mix( sHash3( i + e.yxy ), sHash3( i + e.xxy ), f.x ), f.y ),
    mix( mix( sHash3( i + e.yyx ), sHash3( i + e.xyx ), f.x ), mix( sHash3( i + e.yxx ), sHash3( i + e.xxx ), f.x ), f.y ),
    f.z );
}
// A line of half width w (m) at distance d (m); aa = the change of d over a pixel.
// Smoothed over the pixel, and fainter when it is thinner than a pixel.
float sLine( float d, float w, float aa ) {
  aa = max( aa, 1e-6 );
  return ( 1.0 - smoothstep( w - aa, w + aa, abs( d ) ) ) * min( 1.0, w / aa );
}`;

const FRAG_DECL = /* glsl */ `
uniform vec4 uSCells[${CELLS.length}];
uniform sampler2D uSCamo;
uniform float uSLift;
uniform vec4 uSCamoCells[${CAMOS.length}];
flat varying vec4 vSCell;
flat varying float vSShade;
centroid varying float vSGloss;
varying vec2 vSUv;
varying float vSCrease;
varying vec3 vSBind;
varying vec3 vSBindN;
vec2 sAtlasUv;
vec2 sDx;
vec2 sDy;
vec2 sWrUv;
vec2 sWDx;
vec2 sWDy;
float sSkin = 0.0;
bool sEye = false;
bool sOwnColor = false; // the vertex color is already in
float sGloss = 0.0; // how wet or polished (a head keeps how much hair there is in its place)
float sRough = -1.0; // roughness, where the shader draws the thing itself (eyes)
float sEyeAA; // the share of an eyeball's radius a pixel covers
vec4 sOrm; // roughness (g) and metal (b) from the atlas; on a face b is the blood under the skin
float sCloth = 0.0;
float sCrease = 0.0;
int sCellI = 0;
float sCav = 1.0; // cavity of the folds and seams (1 = open), darkens the sky light
float sDust = 0.0; // dust on the surface (a dull, pale sheen)
float sFine = 1.0; // how much of the fine texture shows (1 close by, 0 far off)
float sNear = 1.0; // 1 close by, 0 where a pixel covers a finger's width of him
float sBody = 1.0; // the sky's light kept out by his own limbs and gear (1 = open)
// How much of a texture still shows when a pixel covers m of its cell and lim is
// the most a cell can be shrunk by: past that its threads and creases are finer
// than the pixels and would crawl and sparkle as he moves.
float sShows( float m, float lim ) { return 1.0 - smoothstep( 0.8, 2.6, m / lim ); }
// A cell's average (its middle, on the copy of the atlas where it is 2 texels wide).
vec4 sAverage( sampler2D atlas, vec4 cell, vec2 size ) {
  return textureLod( atlas, cell.xy + 0.5 * size, log2( float( textureSize( atlas, 0 ).x ) * cell.z * 0.5 ) );
}
${WEATHER_FUNCS}`;
// First person only: the gun held in the hands darkens the skin and cloth
// round it (no shadow maps in the view model scene): three capsules in world
// space (fore-end, grip, the stock between them) occlude the light by their
// share of the view from the surface, so the fingers wrapped round the wood
// are dark where they touch it.
const VM_VERT_DECL = /* glsl */ `
varying vec3 vSWPos;`;
const VM_VERT_MAIN = /* glsl */ `
vSWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`;
const VM_FRAG_DECL = /* glsl */ `
uniform vec4 uSOcc[ 6 ];
varying vec3 vSWPos;
float sGunOcclusion( vec3 p, vec3 n ) {
  float vis = 1.0;
  for ( int i = 0; i < 3; i ++ ) {
    vec4 A = uSOcc[ i * 2 ];
    vec4 Bc = uSOcc[ i * 2 + 1 ];
    if ( A.w > 0.0 ) {
      vec3 ab = Bc.xyz - A.xyz;
      float h = clamp( dot( p - A.xyz, ab ) / max( dot( ab, ab ), 1e-8 ), 0.0, 1.0 );
      vec3 d = A.xyz + ab * h - p;
      float l = max( length( d ), 1e-5 );
      float c = max( 0.0, dot( n, d / l ) );
      float k = A.w / max( l, A.w );
      vis *= 1.0 - 0.75 * c * k;
    }
  }
  return vis;
}`;
const VM_FRAG_AO = /* glsl */ `
{
  float sGO = sGunOcclusion( vSWPos, inverseTransformDirection( normal, viewMatrix ) );
  reflectedLight.indirectDiffuse *= sGO;
  reflectedLight.indirectSpecular *= sGO;
  reflectedLight.directDiffuse *= mix( 1.0, sGO, 0.5 );
  reflectedLight.directSpecular *= sGO;
}`;


// Field wear, painted per pixel over the textures and vertex colors, from the
// bind pose position and normal (fixed on the body however he moves), so it
// looks the same at every level of detail and reads from 10 to 50 m:
//  - cloth: uneven dye and washing, sun-faded shoulders, upper back and outer
//    sleeves, sweat under the arms and down the spine with a pale rim of salt,
//    grime at the cuffs, the collar, where the hands wipe and on worn edges;
//  - the ground: mud round the boots and splashed up the legs, dust thinning
//    toward the waist, the knees (more on the right, the kneeling knee), the
//    seat, the elbows and the front from lying prone, dust on top surfaces;
//  - leather: matte and dusty, polished toes, darker patches of dubbin, creases
//    round the ankle, paler worn edges; webbing and canvas: dirty dark edges;
//  - seams with their stitching on the uniforms (close up only).
// How dirty, faded and sweaty each man is comes from his own seed (setSoldierWear).
const WEATHER = /* glsl */ `
{
  vec3 P = vSBind;
  vec3 N = normalize( vSBindN );
  float side = P.x < 0.0 ? -1.0 : 1.0;
  float ax = abs( P.x );
  // (Everything that takes a derivative is worked out here, outside the branch.)
  #ifndef FLAT_SHADED
    float sCurv = length( fwidth( vNormal ) ) / max( length( fwidth( vViewPosition ) ), 1e-5 );
  #else
    float sCurv = 0.0;
  #endif
  // How much of him a pixel covers (m): what is finer than that fades out.
  float sPx = length( fwidth( P ) );
  // (Edges: only close by. Far off, where a pixel spans a whole fold, every
  // outline counted as one, and he changed color with the level of detail: there
  // the same little everywhere, as much as edges take up of him on average.)
  sNear = 1.0 - smoothstep( 0.004, 0.016, sPx );
  float edge = mix( 0.16, smoothstep( 40.0, 160.0, sCurv ), sNear );
  // Seams: where the surface turns from front to back (trouser outseams and
  // inseams, the side seams of the tunic, the shoulder seams on top, the
  // sleeve seams), and round the armhole. Distance in meters, roughly.
  float sR = P.y < 0.92 ? 0.08 : ( ax > 0.17 && P.y < 1.38 ? 0.05 : 0.14 );
  float seamD = abs( N.z ) * sR;
  if ( P.y > 1.2 && P.y < 1.5 ) seamD = min( seamD, abs( ax - ( 0.165 + ( P.y - 1.32 ) * 0.12 ) ) );
  float seamAA = fwidth( seamD );
  int sc = sCellI;
  float garment = ( sc <= 2 || sc == 5 || ( sc >= 12 && sc <= 14 ) ) ? 1.0 : 0.0;
  float bag = ( sc == ${CELL.pack} || sc == ${CELL.sack} ) ? 1.0 : 0.0;
  float canvas = ( sc == 3 || sc == 4 || sc == 15 || bag > 0.5 ) ? 1.0 : 0.0;
  float leath = ( sc == 6 || sc == 7 ) ? 1.0 : 0.0;
  // Kirza, the rubbered canvas of Soviet boots (a gloss below nothing marks it).
  float kirza = leath > 0.5 && vSGloss < -0.01 ? 1.0 : 0.0;
  float paint = sc == 8 ? 1.0 : 0.0;
  float worn = garment + canvas + leath + paint;
  // His own body keeps some of the sky off him, whatever the graphics level: the
  // insides of the legs, the sides of the chest under the arms and the insides of
  // the arms, the neck under the chin and helmet.
  float inward = smoothstep( 0.1, 0.9, - N.x * side );
  float legs = inward * ( 1.0 - smoothstep( 0.78, 0.9, P.y ) ) * smoothstep( 0.2, 0.6, P.y );
  float arms = max( inward * step( 0.17, ax ), smoothstep( 0.4, 1.0, N.x * side ) * step( ax, 0.19 ) ) * smoothstep( 0.86, 1.0, P.y ) * ( 1.0 - smoothstep( 1.28, 1.4, P.y ) );
  float neck = ( 1.0 - smoothstep( 0.06, 0.1, length( P.xz - vec2( 0.0, 0.01 ) ) ) ) * smoothstep( 1.4, 1.45, P.y ) * ( 1.0 - smoothstep( 1.5, 1.56, P.y ) );
  sBody = ( 1.0 - vSShade ) * ( 1.0 - 0.45 * max( legs, arms ) ) * ( 1.0 - 0.4 * neck );
  if ( worn > 0.5 ) {
    float sd = vSCell.y;
    float dirt = sd > 0.0 ? 0.45 + 0.55 * fract( sd * 13.17 ) : 0.65;
    float fade = sd > 0.0 ? 0.25 + 0.75 * fract( sd * 7.31 + 0.3 ) : 0.5;
    float sweat = sd > 0.0 ? 0.15 + 0.85 * fract( sd * 3.97 + 0.6 ) : 0.4;
    vec3 so = vec3( 37.1, 11.7, 23.3 ) * fract( sd * 5.3 );
    float n2 = sNoise3( P * 3.0 + so );
    float n1 = sNoise3( P * 8.0 - so );
    // (The finer noise only where it can show, each grain fading out as it nears
    // the size of a pixel: at 1080 lines about 45, 15 and 8 m off.)
    float nf = 0.5;
    float spl = 0.0;
    n1 = mix( n1, 0.5, smoothstep( 0.4, 1.0, sPx * 8.0 ) );
    if ( sPx < 0.0526 ) {
      n1 = n1 * 0.65 + mix( sNoise3( P * 19.0 + so.yzx ), 0.5, smoothstep( 0.4, 1.0, sPx * 19.0 ) ) * 0.35;
      if ( sPx < 0.0182 ) nf = mix( sNoise3( P * 55.0 + so.zxy ), 0.5, smoothstep( 0.4, 1.0, sPx * 55.0 ) );
      if ( sPx < 0.0091 ) spl = sNoise3( P * 110.0 + so ) * ( 1.0 - smoothstep( 0.4, 1.0, sPx * 110.0 ) );
    }
    vec3 c = diffuseColor.rgb;
    float L = dot( c, vec3( 0.3, 0.59, 0.11 ) );
    float rT = roughnessFactor;
    float cl = garment + canvas;
    // ---- cloth ----
    // Dye lots, washing and wear: never one flat color over a panel.
    c *= mix( vec3( 1.0 ), ( 0.8 + 0.4 * n2 ) * ( 0.88 + 0.24 * n1 ) * mix( vec3( 1.035, 1.0, 0.94 ), vec3( 0.97, 1.0, 1.04 ), n1 ), cl );
    // Sun: paler and greyer on top of the shoulders, the upper back and the outer sleeves.
    float sun = max( smoothstep( 0.15, 0.85, N.y ) * smoothstep( 1.16, 1.36, P.y ), smoothstep( 0.05, 0.75, N.z ) * smoothstep( 0.95, 1.4, P.y ) * 0.85 );
    sun = max( sun, smoothstep( 0.3, 0.9, N.x * side ) * smoothstep( 0.95, 1.3, P.y ) * 0.5 );
    sun *= fade * ( 0.5 + 0.5 * n2 ) * cl;
    c = mix( c, vec3( L ) * vec3( 1.07, 1.04, 0.92 ) * 1.5 + 0.004, sun * 0.5 );
    // Sweat under the arms and down the spine: darker, a pale rim of salt where it dried.
    float pit = 1.0 - smoothstep( 0.03, 0.11, length( ( P - vec3( side * 0.15, 1.29, 0.015 ) ) * vec3( 1.3, 0.7, 1.1 ) ) + ( n1 - 0.5 ) * 0.06 );
    float spine = ( 1.0 - smoothstep( 0.015, 0.075, ax + ( n1 - 0.5 ) * 0.05 ) ) * smoothstep( 0.2, 0.6, N.z ) * smoothstep( 1.0, 1.12, P.y ) * ( 1.0 - smoothstep( 1.3, 1.45, P.y ) );
    float sw = max( pit, spine * 0.85 ) * garment;
    // (Soaked in from the middle outward with no edge to it: with one, and a pale
    // rim all round, there was an oval drawn on the back of every plain jacket.)
    float wet = smoothstep( 0.1, 1.0, sw ) * sweat * ( 0.6 + 0.8 * n1 );
    float salt = smoothstep( 0.06, 0.2, sw ) * ( 1.0 - smoothstep( 0.2, 0.36, sw ) ) * sweat * smoothstep( 0.45, 0.7, n1 );
    c *= ( 1.0 - 0.3 * wet ) * ( 1.0 + 0.16 * salt );
    // Grime: cuffs, collar, where the hands wipe on the thighs, worn edges and hems.
    float cuff = 1.0 - smoothstep( 0.05, 0.13, length( P - vec3( side * 0.212, 0.9, 0.01 ) ) );
    float collar = smoothstep( 1.41, 1.46, P.y ) * ( 1.0 - smoothstep( 0.085, 0.115, length( P.xz - vec2( 0.0, 0.01 ) ) ) );
    float wipe = ( 1.0 - smoothstep( 0.03, 0.11, length( P - vec3( side * 0.16, 0.8, -0.07 ) ) ) ) * 0.6;
    // (A pack's corners and edges are rubbed pale instead: below.)
    float grime = clamp( max( max( cuff, collar ), wipe ) * ( 0.55 + 0.6 * n1 ) + edge * 0.7 * ( 1.0 - bag ), 0.0, 1.0 ) * ( 0.55 + 0.45 * dirt ) * cl;
    c = mix( c, c * vec3( 0.42, 0.4, 0.37 ), grime * 0.85 );
    rT = mix( rT, 0.62, grime * 0.5 );
    // Webbing and canvas: blotchy stains.
    c *= 1.0 - 0.22 * smoothstep( 0.55, 0.8, n1 ) * canvas;
    // Packs: corners and edges rubbed pale and fuzzy; dirt underneath, where they are set down.
    c = mix( c, c * 1.4 + vec3( 0.012, 0.011, 0.009 ), edge * 0.55 * bag );
    c *= 1.0 - 0.3 * smoothstep( 0.2, 0.9, -N.y ) * ( 0.5 + 0.5 * n1 ) * bag;
    // Seams: a dark groove, the doubled cloth either side, a row of stitches.
    float sOk = max( 1.0 - smoothstep( 0.55, 0.8, abs( N.y ) ), step( 1.36, P.y ) * step( 0.06, ax ) ) * step( 0.12, P.y ) * garment;
    float groove = sLine( seamD, 0.0008, seamAA ) * sOk;
    float allow = clamp( sLine( seamD, 0.006, seamAA ) * sOk - groove, 0.0, 1.0 );
    float stitch = sLine( seamD - 0.0045, 0.0005, seamAA ) * step( 0.4, fract( ( P.x + P.y + P.z ) * 300.0 ) ) * sOk;
    c *= ( 1.0 - 0.32 * groove ) * ( 1.0 + 0.1 * allow * ( 0.5 + nf ) ) * ( 1.0 - 0.25 * stitch );
    sCav *= 1.0 - 0.4 * groove;
    // ---- leather ----
    float boot = 1.0 - smoothstep( 0.45, 0.55, P.y );
    float toe = smoothstep( -0.1, -0.16, P.z ) * ( 1.0 - smoothstep( 0.1, 0.14, P.y ) );
    float oil = smoothstep( 0.55, 0.75, n2 * 0.5 + n1 * 0.5 );
    // Creases round the ankle (the folds of a jackboot), across the shaft.
    float fold = boot * smoothstep( 0.08, 0.12, P.y ) * ( 1.0 - smoothstep( 0.24, 0.34, P.y ) ) * ( 1.0 - abs( N.y ) );
    float fw = 0.5 + 0.5 * sin( ( P.y + ( n1 - 0.5 ) * 0.025 + ( n2 - 0.5 ) * 0.03 ) * 150.0 );
    float fcr = pow( fw, 6.0 ) * fold;
    float crest = smoothstep( 0.5, 0.0, fw ) * fold;
    vec3 lc = c * ( 1.0 - 0.25 * oil );
    lc = mix( lc, lc * 1.9 + vec3( 0.014, 0.009, 0.005 ), edge * 0.65 );
    lc *= 1.0 - 0.45 * fcr;
    lc = mix( lc, lc * 1.35 + vec3( 0.006, 0.004, 0.002 ), crest * 0.5 );
    // (Kirza is one even color, pressed all over with small pebbles, and takes no polish.)
    if ( kirza > 0.5 ) {
      float peb = 0.5;
      float pk = sPx * 460.0;
      if ( pk < 1.25 ) peb = mix( smoothstep( 0.25, 0.7, sNoise3( P * 460.0 ) ), 0.5, smoothstep( 0.45, 1.25, pk ) );
      lc = mix( c, lc, 0.35 ) * ( 0.78 + 0.44 * peb );
    }
    c = mix( c, lc, leath );
    // (Waxed and rubbed hide: a soft, broad highlight along a boot's shaft.)
    float lr = mix( 0.6, 0.43, oil );
    lr = mix( lr, 0.34, toe );
    lr = mix( lr, 0.9, min( 1.0, edge * 0.6 + fcr * 0.5 ) );
    lr = mix( lr, 0.86, kirza );
    rT = mix( rT, clamp( lr + ( roughnessFactor - 0.65 ) * 0.5, 0.0, 1.0 ), leath );
    // ---- paint ----
    // A helmet's dull paint, handled and rained on: a slight sheen on the crown,
    // in patches, never a shine.
    rT = mix( rT, rT * mix( 0.68, 0.86, n1 ), paint );
    // ---- the ground ----
    // Mud: a band from the soles with a ragged top, thicker in places, and
    // small splashes above it.
    float mudLine = 0.05 + 0.17 * dirt + 0.06 * ( n2 - 0.5 );
    float mudTop = mudLine + ( n1 - 0.5 ) * 0.1 + ( nf - 0.5 ) * 0.04;
    float mud = ( 1.0 - smoothstep( mudTop - 0.05, mudTop, P.y ) ) * ( 0.55 + 0.45 * smoothstep( 0.3, 0.7, n1 ) );
    float splash = smoothstep( 0.8, 0.86, spl ) * ( 1.0 - smoothstep( mudLine, mudLine + 0.35, P.y ) );
    mud = max( mud, splash * 0.8 ) * ( 0.5 + 0.5 * dirt );
    // (On leather, wiped and polished: caked only round the welt, patchy above.)
    mud *= mix( 1.0, ( 1.0 - smoothstep( 0.025, 0.06, P.y ) ) * 0.8 + 0.35 * smoothstep( 0.45, 0.75, n1 ) * ( 1.0 - toe ), leath );
    float dust = ( 1.0 - smoothstep( 0.1, 1.0, P.y ) ) * ( 0.3 + 0.7 * n1 ) * dirt * 0.45;
    float knee = ( 1.0 - smoothstep( 0.035, 0.11, length( ( P - vec3( side * 0.1, 0.47, -0.06 ) ) * vec3( 1.0, 0.6, 1.0 ) ) + ( n1 - 0.5 ) * 0.06 ) ) * ( 1.0 - smoothstep( -0.4, 0.2, N.z ) ) * ( side > 0.0 ? 1.0 : 0.65 );
    float seat = ( 1.0 - smoothstep( 0.04, 0.14, length( ( P - vec3( side * 0.075, 0.86, 0.11 ) ) * vec3( 1.0, 0.8, 1.0 ) ) ) ) * smoothstep( -0.2, 0.5, N.z ) * 0.7;
    float elbow = ( 1.0 - smoothstep( 0.03, 0.1, length( P - vec3( side * 0.21, 1.1, 0.05 ) ) + ( n1 - 0.5 ) * 0.05 ) ) * 0.85;
    float prone = smoothstep( -0.2, -0.75, N.z ) * smoothstep( 0.5, 0.62, n2 * 0.6 + n1 * 0.4 ) * step( 0.45, P.y ) * step( P.y, 1.42 ) * 0.55;
    float earth = max( max( knee * 1.3, seat ), max( elbow, prone ) ) * dirt * ( 0.6 + 0.5 * n1 );
    float top = smoothstep( 0.3, 0.95, N.y ) * ( 0.15 + 0.3 * n1 ) * dirt * ( 1.0 - 0.7 * toe );
    float dst = clamp( max( dust + earth, top ), 0.0, 0.85 );
    vec3 dustC = vec3( 0.2, 0.17, 0.13 ) * ( 0.85 + 0.3 * n1 );
    // (Dust clings less to leather, except in the creases and down by the welt.)
    c = mix( c, dustC, dst * mix( 0.75, ( 0.12 + 0.5 * max( fcr, 1.0 - smoothstep( 0.02, 0.08, P.y ) ) ) * ( 1.0 - 0.8 * toe ), leath ) );
    float wetMud = smoothstep( 0.4, 0.75, nf * 0.5 + n1 * 0.5 );
    vec3 mudC = mix( vec3( 0.09, 0.073, 0.053 ), vec3( 0.046, 0.035, 0.025 ), wetMud );
    c = mix( c, mudC, mud * 0.9 );
    rT = mix( rT, 1.0, dst );
    rT = mix( rT, mix( 0.95, 0.5, wetMud ), mud );
    sDust = dst;
    diffuseColor.rgb = c;
    roughnessFactor = rT;
  }
  // Buckles, studs and wet leather are smaller than a pixel from some way off:
  // there they keep a soft sheen and lose the sharp shine, which would come and
  // go as he moves.
  roughnessFactor = mix( max( roughnessFactor, 0.62 ), roughnessFactor, sEye ? 1.0 : sNear );
}`;

// A head (CELL.face): the skin painted on the mesh, with the face's own texture
// (soldierFace) and the man's own hair, stubble, age and dirt (setSoldierWear).
// vSGloss is how much hair grows there. Everything here is on the bind pose, so
// it stays put, and none of it is finer than the texture, so it holds far off.
const FRAG_FACE = /* glsl */ `
    float hc = vSCell.z;
    vec3 sHair = hc > 0.5 ? vec3( floor( hc / 65536.0 ), mod( floor( hc / 256.0 ), 256.0 ), mod( hc, 256.0 ) ) / 255.0 : vec3( 0.2, 0.16, 0.13 );
    sHair *= sHair; // (kept as square roots)
    float mc = vSCell.w;
    float sStub = mod( mc, 32.0 ) / 31.0;
    float sAge = mod( floor( mc / 32.0 ), 32.0 ) / 31.0;
    float sBrow = mc > 0.5 ? 0.6 + 0.4 * mod( floor( mc / 32768.0 ), 16.0 ) / 15.0 : 0.8;
    // (What is drawn on the face, its hollows, folds and pores, a little stronger
    // than drawn: in full sun a pale face was one flat color.)
    vec3 fc = diffuseColor.rgb * vColor * sTexel.r * ( 0.74 + 0.68 * sTexel.r );
    // (Dirt settles in the lines, so even a boy's show when he has not washed.)
    fc *= 1.0 - vec3( 0.34, 0.42, 0.44 ) * sTexel.a * min( 1.0, sAge + 0.4 * sDirt ) * ( 1.0 + min( vSGloss, 0.0 ) );
    // Blood through the skin; hardly seen on a dark one.
    // (Only where there is most of it: ears, nose, cheeks, lids and lips. A little
    // everywhere made the whole man red.)
    fc *= 1.0 + vec3( 0.05, - 0.25, - 0.22 ) * max( sOrm.b * 1.2 - 0.2, 0.0 ) * smoothstep( 0.04, 0.3, vColor.r );
    float inBrow = step( vSUv.x, 0.437 ) * step( vSUv.y, 0.795 );
    // Stubble: the grey-blue shadow of a beard under the skin, and its hairs.
    float sb = sTexel.b * sStub * ( 1.0 + min( vSGloss, 0.0 ) );
    fc = mix( fc, fc * vec3( 0.5, 0.525, 0.56 ) + sHair * 0.12, sb * 0.8 );
    fc *= sDirtOn;
    fc = mix( fc, sHair * 0.7, min( 1.0, sTexel.g * 1.05 ) * sBrow * inBrow );
    // The hair: thinning out strand by strand at its edge.
    float ha = vSGloss * ( 1.0 - inBrow );
    float hk = smoothstep( 0.0, 0.42, ha * 1.4 - ( 1.0 - sTexel.g ) * 0.7 );
    fc = mix( fc, sHair * ( 0.45 + 1.0 * sTexel.g ), hk );
    sSkin *= 1.0 - 0.8 * hk;
    diffuseColor.rgb = fc;`;
// An eyeball (CELL.eye), drawn point by point: vSUv is where on it, in its own
// radii from the middle of its front; the vertex color is the iris's. The white
// is far from white (the lids and lashes shade it), redder in the corners; the
// iris has fibres, a dark rim and light let in from above on its lower half.
const FRAG_EYE = /* glsl */ `
    vec2 e = vSUv + vec2( 0.0, 0.05 ); // (looking level: the upper lid over the top of the iris, not the pupil)
    float ed = length( e );
    float ea = atan( e.y, e.x );
    float aa = max( sEyeAA, 0.004 );
    float fib = 0.5 + 0.5 * sin( ea * 23.0 + sin( ea * 7.0 ) * 2.0 + ed * 9.0 );
    vec3 iris = vColor * ( 0.62 + 0.24 * fib * smoothstep( 0.4, 0.05, sEyeAA * 8.0 ) ) * ( 1.0 - 1.1 * e.y );
    iris = mix( iris, iris * 1.2 + vec3( 0.007, 0.004, 0.002 ), smoothstep( 0.27, 0.18, ed ) );
    iris *= 1.0 - 0.8 * smoothstep( 0.28, 0.385, ed );
    iris = mix( iris, vec3( 0.003 ), smoothstep( 0.16 + aa, 0.16 - aa, ed ) );
    // (Far off, where the lashes over it are finer than a pixel, the white takes their shade.)
    vec3 white = mix( vec3( 0.25, 0.215, 0.19 ), vec3( 0.29, 0.15, 0.115 ), smoothstep( 0.35, 0.85, abs( e.x ) ) ) * ( 1.0 - 0.45 * smoothstep( 0.06, 0.35, sEyeAA ) );
    vec3 ec = mix( white, iris, smoothstep( 0.385 + aa, 0.385 - aa, ed ) );
    // The upper lid and its lashes shade the top of it.
    float shade = 1.0 - 0.7 * smoothstep( -0.1, 0.24, e.y ) - 0.15 * smoothstep( -0.18, -0.34, e.y ) - 0.25 * smoothstep( 0.35, 0.8, abs( e.x ) );
    diffuseColor.rgb = ec * max( shade, 0.08 );
    sCav = max( shade, 0.08 );
    sRough = mix( 0.3, 0.07, smoothstep( 0.45, 0.37, ed ) );`;

// (Cells are square in texels; with fewer rows than columns they are shorter
// in v: the cell's v size is its u size times columns / rows.)
const FRAG_MAP = /* glsl */ `
{
  int sc = int( vSCell.x + 0.5 );
  // A camouflage print (soldierCamo.js): the cloth is cotton, the print is
  // laid over it below.
  int sCamo = -1;
  sEyeAA = length( fwidth( vSUv ) );
  sEye = sc == ${CELL.eye};
  bool sFace = sc == ${CELL.face};
  // (On a face and a bare arm it is how much hair grows there.)
  sGloss = sFace || sc == ${CELL.skin} ? 0.0 : max( vSGloss, 0.0 );
  sOwnColor = sFace || sEye;
  if ( sEye ) sc = ${CELL.skin};
  if ( sc >= ${CAMO_BASE} ) {
    sCamo = sc - ${CAMO_BASE};
    sc = ${CELL.cotton};
  }
  sCellI = sc;
  vec4 cr = uSCells[ sc ];
  vec2 t = sFace ? 0.03 + 0.94 * vSUv : vSUv * cr.w;
  float pad = 0.006;
  vec2 csz = vec2( cr.z, cr.z * ${(COLS / ROWS).toFixed(6)} );
  vec2 span = csz * ( 1.0 - 2.0 * pad );
  sAtlasUv = cr.xy + csz * pad + fract( t ) * span;
  vec2 gx = dFdx( t ) * span;
  vec2 gy = dFdy( t ) * span;
  float m = max( length( gx ), length( gy ) );
  float lim = min( csz.x, csz.y ) / 20.0;
  if ( m > lim ) { gx *= lim / m; gy *= lim / m; }
  sDx = gx;
  sDy = gy;
  // (Faces and hands are painted in a fixed layout: they keep their features.)
  sFine = sFace || sEye || sc == ${CELL.hand} ? 1.0 : sShows( m, lim );
  sSkin = ( ( sc == ${CELL.skin} && ! sEye ) || sFace || sc == ${CELL.hand} ) ? 1.0 : 0.0;
  bool sBag = sc == ${CELL.pack} || sc == ${CELL.sack};
  sCloth = ( sc <= 5 || ( sc >= 12 && sc <= 15 ) || sBag ) ? 1.0 : 0.0;
  vec4 sTexel = textureGrad( map, sAtlasUv, sDx, sDy );
  if ( sFine < 1.0 ) sTexel = mix( sAverage( map, cr, csz ), sTexel, sFine );
  sOrm = textureGrad( roughnessMap, sAtlasUv, sDx, sDy );
  // Bare skin is dirty too: dust and grease rubbed in, streaked by sweat.
  vec3 sDirtOn = vec3( 1.0 );
  float sDirt = mod( floor( vSCell.w / 1024.0 ), 32.0 ) / 31.0;
  if ( sSkin * sDirt > 0.0 ) {
    vec3 dp = vSBind * vec3( 30.0, 22.0, 30.0 ) + fract( vSCell.y * 7.7 ) * 40.0;
    // (On a face the fine part follows its pores and folds, where dirt settles.)
    float dg = sFace ? clamp( 2.6 - 4.4 * sTexel.r, 0.0, 1.0 ) : sNoise3( dp * vec3( 4.3, 2.3, 4.3 ) );
    float dm = smoothstep( 0.42, 0.78, sNoise3( dp ) * 0.65 + dg * 0.35 ) * sDirt;
    sDirtOn = mix( vec3( 1.0 ), vec3( 0.56, 0.53, 0.49 ), dm * ( sFace ? 0.75 : 0.5 ) );
    sDust = dm * 0.4;
  }
  if ( sFace ) {
${FRAG_FACE}
  } else if ( sEye ) {
${FRAG_EYE}
  } else {
    diffuseColor.rgb *= sTexel.rgb;
    if ( sc == ${CELL.skin} ) diffuseColor.rgb *= 1.0 - vec3( 0.2, 0.25, 0.28 ) * sTexel.a * vSGloss;
    diffuseColor.rgb *= sDirtOn;
  }
  if ( sBag ) {
    // A painted pack: the threads of its canvas come from the canvas cell,
    // laid flat on it from the side it faces (x2: the cloth averages 0.5), and
    // fainter than on plain canvas, which is too coarse for a tight-woven pack.
    vec3 bn = abs( vSBindN );
    vec3 bx = dFdx( vSBind );
    vec3 by = dFdy( vSBind );
    vec4 dr = uSCells[ ${CELL.duck} ];
    vec2 dt = bn.z > max( bn.x, bn.y ) ? vSBind.xy : bn.x > bn.y ? vSBind.zy : vSBind.xz;
    vec2 ddx = ( bn.z > max( bn.x, bn.y ) ? bx.xy : bn.x > bn.y ? bx.zy : bx.xz ) * dr.w * span;
    vec2 ddy = ( bn.z > max( bn.x, bn.y ) ? by.xy : bn.x > bn.y ? by.zy : by.xz ) * dr.w * span;
    float dm = max( length( ddx ), length( ddy ) );
    if ( dm > lim ) { ddx *= lim / dm; ddy *= lim / dm; }
    diffuseColor.rgb *= mix( vec3( 1.0 ), 2.0 * textureGrad( map, dr.xy + csz * pad + fract( dt * dr.w ) * span, ddx, ddy ).rgb, 0.55 );
  }
  if ( sCamo >= 0 ) {
    // (Its own atlas, tiled like the cloth's; x2: the cloth averages 0.5.)
    vec4 kr = uSCamoCells[ sCamo ];
    vec2 kt = vSUv * kr.w;
    vec2 ksz = vec2( kr.z, kr.z * ${(CAMO_COLS / CAMO_ROWS).toFixed(6)} );
    vec2 kspan = ksz * ( 1.0 - 2.0 * pad );
    vec2 kx = dFdx( kt ) * kspan;
    vec2 ky = dFdy( kt ) * kspan;
    float km = max( length( kx ), length( ky ) );
    float klim = min( ksz.x, ksz.y ) / 20.0;
    if ( km > klim ) { kx *= klim / km; ky *= klim / km; }
    vec3 kc = textureGrad( uSCamo, kr.xy + ksz * pad + fract( kt ) * kspan, kx, ky ).rgb;
    float kf = sShows( km, klim );
    if ( kf < 1.0 ) kc = mix( sAverage( uSCamo, kr, ksz ).rgb, kc, kf );
    diffuseColor.rgb *= 2.0 * kc;
  }
  // Dyed wool and cotton reflect little light (uniform cloth ~5-15%, est.):
  // the swatch colors are taken down so a soldier reads darker than sunlit grass.
  diffuseColor.rgb *= 1.0 - 0.28 * sCloth;
  // Skin of men a summer outdoors: a little darker and warmer than the swatch.
  // (Not by much: warm light and the picture's own contrast add more of it.)
  diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.76, 0.7, 0.657 ), sSkin );
  // Folds and creases: a coarser layer on the garment cloths (wool, cotton,
  // herringbone, camouflage; less on canvas and knit).
  vec4 wr = uSCells[ ${CELL.wrinkle} ];
  vec2 wt = vSUv * wr.w;
  vec2 wsz = vec2( wr.z, wr.z * ${(COLS / ROWS).toFixed(6)} );
  vec2 wspan = wsz * ( 1.0 - 2.0 * pad );
  sWrUv = wr.xy + wsz * pad + fract( wt ) * wspan;
  vec2 wx = dFdx( wt ) * wspan;
  vec2 wy = dFdy( wt ) * wspan;
  float wm = max( length( wx ), length( wy ) );
  if ( wm > lim ) { wx *= lim / wm; wy *= lim / wm; }
  sWDx = wx;
  sWDy = wy;
  float wk = sc <= 2 ? 1.0 : ( sc == 3 || sBag ) ? 0.6 : sc == 5 ? 0.3 : ( sc >= 12 && sc <= 14 ) ? 1.0 : 0.0;
  // (None on skin: hands, arms and faces have their shapes in the mesh and their
  // creases in their own pictures.)
  sCrease = wk * vSCrease;
  sCrease *= sShows( wm, lim );
  if ( sCrease > 0.001 ) {
    sCav = mix( 1.0, textureGrad( map, sWrUv, sWDx, sWDy ).r * 2.0, min( 1.0, sCrease ) );
    diffuseColor.rgb *= sCav;
  }
}`;

// The small sharp light in an eye: the brightest of the sky mirrored in the wet
// front of it, by the edge of the pupil, so that no eye is dead. As bright as
// the light round him; where it is finer than a pixel it is spread
// over one and fainter by as much, so that it never sparkles.
const CATCHLIGHT = /* glsl */ `
if ( sRough >= 0.0 ) {
  // (Round and soft edged, as a patch of bright sky mirrored in a wet curve is.)
  float cw = max( 0.06, sEyeAA );
  float cd = length( vSUv - vec2( 0.1, 0.07 ) );
  reflectedLight.directSpecular += reflectedLight.indirectDiffuse / max( diffuseColor.rgb, vec3( 0.002 ) ) * 2.8 * exp( - 1.1 * cd * cd / ( cw * cw ) ) * ( 0.06 * 0.06 ) / ( cw * cw );
}
`;

function cellUniforms(atlas) {
  return CELL_PRESETS.map((name, i) => {
    const r = atlas.rect(i);
    const world = PRESETS[name]?.world || 0.5;
    return new THREE.Vector4(r[0], r[1], r[2] - r[0], 1 / world);
  });
}

// Each man's own field wear (how dirty, how faded, how sweaty; and where the
// blotches fall), from his seed. Soldiers with the same kit share their outfit
// geometry and the material, so the value rides in a spare texel of his
// skeleton's bone texture, just after the bone matrices (read once per vertex).
export function setSoldierWear(skeleton, seed, person = null) {
  const n = skeleton.bones.length;
  const need = n * 4 + 1;
  let size = Math.max(4, Math.ceil(Math.sqrt(need) / 4) * 4);
  if (!skeleton.boneTexture || skeleton.boneTexture.image.width < size) {
    if (skeleton.boneTexture) size = Math.max(size, skeleton.boneTexture.image.width);
    const data = new Float32Array(size * size * 4);
    data.set(skeleton.boneMatrices.subarray(0, n * 16));
    skeleton.boneTexture?.dispose();
    skeleton.boneMatrices = data;
    skeleton.boneTexture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
  }
  const x = Math.sin(seed * 91.7 + 3.1) * 43758.5453;
  // (Never 0: 0 means "not set" to the shader.)
  skeleton.boneMatrices[n * 16] = 0.02 + 0.97 * (x - Math.floor(x));
  // The color of his hair (square roots, a byte each) and the look of his face:
  // stubble, age, dirt and how heavy his brows are, for the head's part of the shader.
  if (person) {
    const byte = (c) => Math.round(Math.sqrt(Math.min(1, Math.max(0, c))) * 255);
    const of = (v, n) => Math.round(Math.min(1, Math.max(0, v || 0)) * n);
    skeleton.boneMatrices[n * 16 + 1] = byte(person.hair.r) * 65536 + byte(person.hair.g) * 256 + byte(person.hair.b);
    skeleton.boneMatrices[n * 16 + 2] = of(person.stubble, 31) + of(person.age, 31) * 32 + of(person.dirt, 31) * 1024 + of(person.browThick ?? 0.5, 15) * 32768;
  }
  skeleton.boneTexture.needsUpdate = true;
}

// How much of the sky's light the trees over him keep off (0 to 1), in the same
// spare texel. (Sent with the bones, every frame he is drawn.)
export function setSoldierShade(skeleton, shade) {
  const at = skeleton.bones.length * 16 + 3;
  if (skeleton.boneMatrices.length > at) skeleton.boneMatrices[at] = shade;
}

const inside = (src) => src.replaceAll('varying ', 'centroid varying ');
const MATS = new WeakMap();
const NO_TEX = {};

// The soldier material for a texture library (shared by every soldier).
// textures: TextureLibrary or null (tests: plain vertex colors).
// viewmodel: a separate instance for the first-person scene (not set up for
// the world's cascaded shadows).
export function soldierMaterial(textures, { viewmodel = false, cellSize } = {}) {
  const key = textures || NO_TEX;
  let entry = MATS.get(key);
  if (!entry) MATS.set(key, (entry = {}));
  const which = viewmodel ? 'vm' : 'world';
  if (entry[which]) return entry[which];
  let mat;
  if (!textures || !textures.atlas) {
    mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  } else {
    const size = cellSize || Math.min(512, Math.max(128, (textures.size || 1024) / 2));
    const atlas = textures.atlas('soldiers', CELL_PRESETS, { cols: COLS, cellSize: size });
    mat = new THREE.MeshStandardMaterial({
      map: atlas.map,
      normalMap: atlas.normalMap,
      roughnessMap: atlas.ormMap,
      metalnessMap: atlas.ormMap,
      roughness: 1,
      metalness: 1,
      vertexColors: true,
    });
    // The neutral textures average ~0.5, so vertex colors carry the real colors.
    mat.color.setScalar(2);
    const cells = { value: cellUniforms(atlas) };
    // The camouflage prints, in an atlas of their own (color only).
    const camoAtlas = textures.atlas('soldierCamo', CAMO_PRESETS, { cols: CAMO_COLS, cellSize: size, normals: false, orm: false });
    const camo = { value: camoAtlas.map };
    const lift = { value: 0 }; // (more light from all round on the skin: the main screen's portrait)
    mat.userData.skinLift = lift;
    const camoCells = {
      value: CAMOS.map((c, i) => {
        const r = camoAtlas.rect(i);
        return new THREE.Vector4(r[0], r[1], r[2] - r[0], 1 / c.world);
      }),
    };
    // First person: the gun's occluding capsules, set each frame (FirstPersonArms.place).
    const occ = { value: Array.from({ length: 6 }, () => new THREE.Vector4()) };
    if (viewmodel) mat.userData.gunOcc = occ;
    addPatch(mat, viewmodel ? 'soldier-atlas-vm' : 'soldier-atlas', (shader) => {
      shader.uniforms.uSCells = cells;
      shader.uniforms.uSCamo = camo;
      shader.uniforms.uSLift = lift;
      shader.uniforms.uSCamoCells = camoCells;
      let vs = shader.vertexShader;
      vs = after(vs, '#include <common>', VERT_DECL);
      vs = after(vs, '#include <uv_vertex>', vertMain(viewmodel ? 0.6 : 0.22));
      if (viewmodel) {
        shader.uniforms.uSOcc = occ;
        vs = after(vs, '#include <common>', VM_VERT_DECL);
        vs = after(vs, '#include <worldpos_vertex>', VM_VERT_MAIN);
      }
      // Color, hair and facing are read inside each triangle, not at the middle of
      // the pixel, which can lie past the edge of a thin one: carried on out there
      // a color ran below nothing, and black and white points flashed at the
      // corners of mouths and eyes and along collars, straps and buckles.
      vs = vs.replace('#include <color_pars_vertex>', inside(THREE.ShaderChunk.color_pars_vertex)).replace('#include <normal_pars_vertex>', inside(THREE.ShaderChunk.normal_pars_vertex));
      shader.vertexShader = vs;
      let fs = shader.fragmentShader.replace('#include <color_pars_fragment>', inside(THREE.ShaderChunk.color_pars_fragment)).replace('#include <normal_pars_fragment>', inside(THREE.ShaderChunk.normal_pars_fragment));
      fs = after(fs, '#include <common>', FRAG_DECL);
      if (viewmodel) {
        fs = after(fs, '#include <common>', VM_FRAG_DECL);
        fs = after(fs, '#include <aomap_fragment>', VM_FRAG_AO);
        // The player's own hands, a hand's breadth from the eye and never in a
        // shadow map, come out lighter than skin out in the world: a little less.
        // The sleeves, seen from a hand's breadth and without the world's sky and
        // bounce light, keep the cloth's own swatch value (not darkened for distance).
        fs = after(fs, '#include <map_fragment>', 'diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.93, 0.925, 0.91 ), sSkin ) * ( 1.0 + 0.35 * sCloth );');
      }
      fs = replace(fs, '#include <map_fragment>', FRAG_MAP);
      // (Heads and eyes have put their own vertex colors in already.)
      fs = replace(fs, '#include <color_fragment>', 'if ( ! sOwnColor ) {\n#include <color_fragment>\n}');
      fs = replace(fs, '#include <roughnessmap_fragment>', THREE.ShaderChunk.roughnessmap_fragment.replace('texture2D( roughnessMap, vRoughnessMapUv )', 'sOrm') + '\nroughnessFactor = sRough >= 0.0 ? sRough : mix( roughnessFactor, 0.16, sGloss );\n' + WEATHER);
      fs = replace(fs, '#include <metalnessmap_fragment>', THREE.ShaderChunk.metalnessmap_fragment.replace('texture2D( metalnessMap, vMetalnessMapUv )', 'sOrm') + '\nmetalnessFactor *= 1.0 - sSkin;');
      // (replaceAll: the chunk samples the normal map in both its object and tangent space branches.)
      fs = replace(
        fs,
        '#include <normal_fragment_maps>',
        THREE.ShaderChunk.normal_fragment_maps
          .replaceAll('texture2D( normalMap, vNormalMapUv )', 'textureGrad( normalMap, sAtlasUv, sDx, sDy )')
          .replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * sFine;\n\tif ( sCrease > 0.001 ) mapN.xy += ( textureGrad( normalMap, sWrUv, sWDx, sWDy ).xy * 2.0 - 1.0 ) * sCrease;'),
      );
      // Cloth is matte: wool and cotton reflect little and have no glossy rim.
      // Skin: a soft sheen, not a bright edge round the face against the sky.
      // The folds, seams and creases keep out some of the sky light.
      fs = after(fs, '#include <aomap_fragment>', CATCHLIGHT + 'reflectedLight.indirectDiffuse *= mix( 1.0, sCav, 0.6 ) * ( 1.0 + uSLift * sSkin );\nreflectedLight.indirectSpecular *= sCav;');
      // Out in the world: what his own body keeps off, and the nap of wool and
      // cotton, which catches the sky along his outline as it does the sun: a
      // soft edge that lifts him off dark leaves behind him in the shade.
      // (Fainter far off, where it is thinner than a pixel and would flicker.)
      if (!viewmodel)
        fs = after(
          fs,
          '#include <aomap_fragment>',
          `// (And the sky is above: what faces up, the top of each fold, gets more of
// it, what faces down less. In the shade, with no sun to model him, this is
// what gives him his shape; less on skin, which light passes through.)
float sUp = smoothstep( -0.9, 0.9, inverseTransformDirection( normal, viewMatrix ).y );
sBody *= mix( 0.56 + 0.52 * sUp, 0.7 + 0.34 * sUp, sSkin );
// (What shines and does not face up shows the ground, not the bright sky: black
// boots stay black.)
reflectedLight.indirectSpecular *= sBody * mix( 0.3 + 0.7 * sUp, 1.0, sSkin );
reflectedLight.indirectDiffuse *= sBody * ( 1.0 + ( 0.3 + 0.4 * sNear ) * sCloth * pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 ) );`,
        );
      fs = after(fs, '#include <lights_physical_fragment>', 'material.specularColor *= 1.0 - 0.75 * sCloth - 0.2 * sSkin * ( 1.0 - sGloss );\nmaterial.specularF90 = mix( material.specularF90, 0.15, sCloth );\nmaterial.specularF90 = mix( material.specularF90, 0.12, sSkin * ( 1.0 - sGloss ) );');
      fs = replace(
        fs,
        '#include <lights_physical_pars_fragment>',
        THREE.ShaderChunk.lights_physical_pars_fragment.replace(
          'vec3 irradiance = dotNL * directLight.color;',
          `vec3 irradiance = dotNL * directLight.color;
	float sWrap = saturate( ( dot( geometryNormal, directLight.direction ) + 0.4 ) / 1.4 );
	// (Added to the soft light only. It was once added to the light the shine is
	// worked out from as well: where the skin turns edge-on to the eye just past
	// the shadow line, that shine is divided by next to nothing, and a bright
	// white fringe ran round every face and hand.)
	reflectedLight.directDiffuse += max( sWrap - dotNL, 0.0 ) * directLight.color * vec3( 0.36, 0.19, 0.14 ) * sSkin * BRDF_Lambert( material.diffuseColor );
	// Wool and cotton: no glossy highlight but a soft, wide sheen where the
	// cloth turns away from the eye (loose fibres catching the light), a little
	// past the shadow line too; paler on dusty cloth.
	float sNV = saturate( dot( geometryNormal, geometryViewDir ) );
	float sFz = sCloth * pow( 1.0 - sNV, 3.0 ) * saturate( ( dot( geometryNormal, directLight.direction ) + 0.35 ) / 1.35 );
	reflectedLight.directDiffuse += directLight.color * sFz * ( material.diffuseColor * 0.55 + vec3( 0.01 + 0.03 * sDust ) );`,
        ),
      );
      shader.fragmentShader = fs;
    });
    mat.userData.atlas = atlas;
  }
  mat.name = viewmodel ? 'soldier:viewmodel' : 'soldier';
  entry[which] = mat;
  return mat;
}
