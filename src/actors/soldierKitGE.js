// German Wehrmacht (Heer and Luftwaffe paratroopers), Normandy, summer 1944.
//   Infantry: M40 or M42 Stahlhelm (bare, net, or splinter cover; field cap on
//     some), M40 (pleated pockets, scalloped flaps) or M43 Feldbluse in field
//     grey with collar tabs, shoulder straps with white infantry piping and the
//     breast eagle; M40 trousers in marching boots, or Keilhose with canvas
//     gaiters and ankle boots; black leather belt and Y-straps, K98 cartridge
//     pouches (MP40 pouches for SMG men, P38 holster for MG gunners), bread bag
//     with canteen and cup, mess tin, gas mask can with gas cape bag, short
//     spade with the bayonet, stick grenade.
//   Recon: splinter-pattern smock over the tunic, covered helmet, binoculars.
//   Paratrooper: rimless M38 helmet (cover or net), Knochensack smock in
//     splinter or water pattern, bloused trousers over side-laced jump boots,
//     12-pocket bandolier.
//   Tank crew: black wrap jacket with pink piping and skull collar patches,
//     black trousers, black field cap, P38 holster.
import { registerOutfits, CELL, CAMO_GREY, PI, pouch, button, rigidAt, hash1, overShoulder } from './soldierKit.js';
import { buildHelmet, buildSideCap, buildFieldCap, canteenGE, breadBag, gasMaskCan, messTin, spadeGE, bayonet, k98Pouches, magPouch, holster, binocularCase, bandolier, stickGrenade, backFrame, packRoll, ammoBelt } from './soldierGear.js';

export const GE = {
  tunicM40: 0x5e6450, // feldgrau, greenish
  tunicM43: 0x66654f, // later feldgrau, browner
  trousers: 0x5f6155, // feldgrau / steingrau
  collarDark: 0x2f3a30, // bottle green (M36 collars, still seen)
  boots: 0x1c1a17,
  sole: 0x141210,
  leather: 0x1d1a17,
  buckle: 0x5f6258,
  blanket: 0x6b6c62, // field grey wool
  bag: 0x6a6850,
  bagTan: 0x7e7558,
  felt: 0x5e4632,
  can: 0x50564a,
  messTin: 0x4c5046,
  helmet: 0x4c5048,
  helmetIn: 0x3a2c20,
  strap: 0x1e1b18,
  chinstrap: 0x1e1b18,
  gaiters: 0x6c6850,
  canvas: 0x7a7050, // MP40 pouches
  black: 0x1c1c1e,
  pink: 0xc47a88,
  piping: 0xdcdcd2, // white: infantry
  pipingRecon: 0xb8862e, // golden yellow: reconnaissance
  litzen: 0x7e8074,
  eagle: 0x82857a,
  fjTrousers: 0x5c6052,
  fjHelmet: 0x4a4e45,
  cover: 0x7a7458,
  metal: 0x4c4c46,
};

// Belt, harness and the kit hanging on it.
function beltKit(o, { y = 1.07, role = o.role, bread = true, can = true, spade = true, harness = true, bandolierFJ = false, tin = true } = {}) {
  const b = o.b;
  const lod = o.lod;
  o.belt(y, 0.045, { color: GE.leather, cell: CELL.leather, thick: 0.005 });
  o.beltBuckle(y, 0.045, { w: 0.062, h: 0.05, color: GE.buckle, kind: 'eagle' });
  // Ammunition.
  if (role === 'smg') {
    for (const s of [-1, 1]) magPouch(b, o.beltFrame(-PI / 2 + s * 0.85, y - 0.004, 0.006), { kind: 'MP40', color: o.shade(GE.canvas, 0.06), lod, metal: GE.metal });
  } else if (role === 'mg') {
    // (A gunner's pistol in place of the left pouch: when he has one.)
    if (o.carries('pistol', true)) holster(b, o.beltFrame(-PI / 2 - 0.9, y - 0.03, 0.008), { color: GE.leather, lod, kind: 'GE' });
    pouch(b, o.beltFrame(-PI / 2 + 0.8, y - 0.004, 0.006), { w: 0.11, h: 0.12, d: 0.04, color: GE.leather, cell: CELL.leather, lod, fastener: 'strap' });
  } else if (!bandolierFJ) {
    for (const s of [-1, 1]) k98Pouches(b, o.beltFrame(-PI / 2 + s * 0.78, y - 0.002, 0.006), GE, lod);
  }
  // Any other man's pistol, if he carries one: at the right hip, between the
  // pouches and the bread bag. Binoculars hang on the chest.
  if (role !== 'mg' && o.carry?.pistol) holster(b, o.beltFrame(-0.12, y - 0.03, 0.008), { color: GE.leather, lod, kind: 'GE' });
  // Y-straps: from the front pouches over the shoulders to a ring at the back,
  // one strap down to the belt.
  if (harness) {
    for (const s of [-1, 1]) {
      o.strap(
        [
          { x: s * 0.1, y: y + 0.006, side: -1 },
          { x: s * 0.099, y: 1.28, side: -1 },
          ...overShoulder(s, 0.101, 0.086),
          { x: s * 0.03, y: 1.31, side: 1 },
          { x: 0, y: 1.265, side: 1 },
        ],
        0.028,
        0.0036,
        { color: GE.leather, cell: CELL.leather, out: 0.002 },
      );
      // The narrower strap with its buckle and holes, down to the pouch's ring.
      o.slide(s * 0.1, 1.2, 0.036, 0.026, { color: 0x6a6c64 });
      if (lod) continue;
      for (const yy of [1.17, 1.15, 1.13]) {
        const f = o.onFrame(s * 0.1, yy, -1, -0.0005);
        b.bones(rigidAt(f));
        b.material(CELL.metal);
        b.paint(0x5a5a52);
        button(b, f, 0, 0, 0, 0.0028, { h: 0.0014, seg: 6, dish: 0.3 });
      }
    }
    o.strap([{ x: 0, y: 1.27, side: 1 }, { x: 0, y: y - 0.01, side: 1 }], 0.03, 0.0036, { color: GE.leather, cell: CELL.leather, out: 0.002 });
    // Ring where the straps meet, on its leather.
    if (lod === 0) {
      const f = o.onFrame(0, 1.268, 1, 0);
      b.bones(rigidAt(f));
      b.material(CELL.leather);
      b.paint(GE.leather);
      b.part();
      button(b, f, 0, 0, 0, 0.027, { h: 0.003, seg: 12, dish: 0.9, dome: true });
      b.material(CELL.metal);
      b.paint(0x6a6c64);
      b.part();
      const ring = [];
      for (let i = 0; i <= 12; i++) ring.push({ c: f.point(Math.cos((i / 12) * 2 * PI) * 0.017, Math.sin((i / 12) * 2 * PI) * 0.017, 0.0042), rx: 0.0022, rz: 0.0022 });
      b.tube(ring, { seg: 5, side: f.dir(0, 0, 1).toArray() });
    }
  }
  if (bread) {
    const f = o.beltFrame(0.95, y - 0.045, 0.008);
    breadBag(b, f, { ...GE, bag: o.shade(o.chance(0.5) ? GE.bag : GE.bagTan, 0.05) }, lod);
    if (lod < 2) canteenGE(b, f.sub(0.062, -0.02, 0.066), GE, lod);
    // (The mess tin: strapped to the bread bag, unless it rides on an assault frame.)
    if (o.chance(0.8) && tin && lod < 2) messTin(b, f.sub(-0.066, -0.015, 0.066), GE, lod);
  }
  // (Far enough round the back to leave the spade on the left hip clear.)
  if (can) gasMaskCan(b, o.beltFrame(1.95, y + 0.08, 0.02), GE, lod, { cape: o.chance(0.7) });
  // The spade on the left hip and the bayonet beside it: each when he carries it.
  sideArms(o, y, spade, spade);
  firstAid(o, y);
}

// Field blouse: M40 or M43.
function feldbluse(o, model, { color, piping = GE.piping } = {}) {
  const b = o.b;
  const c = color;
  o.torso({ hem: 0.79, belt: 1.045, cinch: 0.011, blouse: 0.012, flare: 0.014, grow: 0.011, placket: true, folds: 1.1 }, { color: c, cell: CELL.wool });
  const collarC = model === 'M40' && o.chance(0.25) ? GE.collarDark : c;
  o.collar('standFall', collarC, { cell: CELL.wool, tip: [0.042, 1.447], gap: 0.07 });
  o.sleeves({ color: c, cell: CELL.wool, cuff: 'band', bulk: 0.003 });
  b.material(CELL.wool);
  const pleat = model === 'M40';
  const flapShape = model === 'M40' ? 'scallop' : 'straight';
  for (const s of [-1, 1]) {
    o.pocket(s * 0.086, 1.395, 0.105, 0.125, { color: c, flapH: 0.045, flapShape, button: 0x787a6e, pleat });
    o.pocket(s * 0.1, 1.0, 0.135, 0.15, { color: c, flapH: 0.055, flapShape, button: 0x787a6e, pleat });
  }
  o.buttons([[0.0, 1.08], [0.0, 1.17], [0.0, 1.26], [0.0, 1.35], [0.0, 1.43]], { color: 0x787a6e, r: 0.0075 });
  o.shoulderStraps({ color: c, piping, w: 0.045, button: 0x787a6e });
  // A corporal's tress along nothing but his sleeve: the left arm's chevron of
  // a Gefreiter, silver-grey on a dark triangle (by the variant's number).
  if (o.lod === 0 && hash1(o.variant * 3.9 + 1) < 0.35) {
    const on = o.sleeveOn(-1, 0.15);
    o.sew(on, [[-0.034, 0.02], [0, -0.032]], [[0.034, 0.02], [0, -0.032]], GE.collarDark, { thick: true });
    for (const s of [-1, 1]) o.sew(on, [[s * 0.03, 0.0165], [0, -0.0265]], [[s * 0.021, 0.0165], [0, -0.0145]], GE.litzen, { lift: 0.0028 });
  }
  // Collar tabs (Litzen), each two bars of mouse grey with a darker line down
  // the middle, and the breast eagle over the right pocket.
  litzen(o, collarC === GE.collarDark ? GE.collarDark : null);
  breastEagle(o, 0.066, 1.4215, GE.eagle);
}

function litzen(o, ground) {
  if (o.lod) return;
  for (const s of [-1, 1]) {
    const on = o.collarOn(s);
    // (Standing along the collar's front edge, one beside the other: the patch
    // 3 cm across and 5.5 high.)
    const bar = (x, w, h, c, lift) => o.sew(on, [[x - w / 2, h / 2], [x - w / 2, -h / 2]], [[x + w / 2, h / 2], [x + w / 2, -h / 2]], c, { lift });
    if (ground === null) bar(0.0205, 0.029, 0.054, GE.collarDark, 0.0018);
    for (const x of [0.0145, 0.0265]) {
      bar(x, 0.0088, 0.047, GE.litzen, 0.0027);
      bar(x, 0.0014, 0.042, 0x4a5046, 0.0035);
    }
  }
}

// The eagle with its straight wings (9 cm across): each wing three feathered
// steps, the body, and the wreath in its claws. flying: the Luftwaffe's, wings
// drooping, for the paratroopers' smock.
function breastEagle(o, x, y, color, { flying = false, cell = CELL.duck } = {}) {
  if (o.lod) return;
  const on = o.chestOn(x, y);
  const back = 0x3a4236;
  for (const d of [-1, 1]) {
    if (flying) {
      o.sew(on, [[d * 0.003, 0.006], [d * 0.02, 0.013], [d * 0.043, 0.009]], [[d * 0.003, -0.005], [d * 0.018, 0.001], [d * 0.036, 0.0]], color, { cell, lift: 0.0018 });
      continue;
    }
    o.sew(on, [[d * 0.002, 0.0125], [d * 0.047, 0.0125]], [[d * 0.002, -0.0035], [d * 0.03, 0.0]], back, { lift: 0.0016 });
    o.sew(on, [[d * 0.003, 0.0105], [d * 0.044, 0.0105]], [[d * 0.003, 0.0065], [d * 0.041, 0.0065]], color, { cell, lift: 0.0026 });
    o.sew(on, [[d * 0.003, 0.0055], [d * 0.036, 0.0055]], [[d * 0.003, 0.0022], [d * 0.032, 0.0022]], color, { cell, lift: 0.0026 });
    o.sew(on, [[d * 0.003, 0.0012], [d * 0.026, 0.0012]], [[d * 0.003, -0.0018], [d * 0.021, -0.0018]], color, { cell, lift: 0.0026 });
  }
  o.sew(on, [[-0.002, 0.0145], [-0.0042, 0.008], [-0.0045, -0.001], [-0.002, -0.008]], [[0.0035, 0.0145], [0.0042, 0.008], [0.0045, -0.001], [0.002, -0.008]], color, { cell, lift: 0.0032 });
  const L = [],
    R = [];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * PI;
    L.push([-Math.sin(a) * 0.0072, -0.0135 + Math.cos(a) * 0.0072]);
    R.push([Math.sin(a) * 0.0072, -0.0135 + Math.cos(a) * 0.0072]);
  }
  o.sew(on, L, R, color, { cell, lift: 0.0026 });
  const k = ([a, b]) => [a * 0.55, -0.0135 + (b + 0.0135) * 0.55];
  o.sew(on, L.map(k), R.map(k), back, { cell, lift: 0.0034 });
}

// The spade and the bayonet on the left hip. hasSpade, hasBlade: what the kit
// would give him when his loadout is not known.
function sideArms(o, y, hasSpade, hasBlade) {
  const b = o.b;
  const lod = o.lod;
  const spade = o.carries('spade', hasSpade),
    blade = o.carries('knife', hasBlade);
  if ((!spade && !blade) || lod === 2) return;
  const f = o.beltFrame(2.9, y - 0.045, 0.006);
  if (spade) spadeGE(b, f, GE, lod);
  if (blade) bayonet(b, f.sub(0.0, 0.02, 0.032), { len: 0.3, color: 0x1e1e1c, grip: 0x3a2618, lod, frog: GE.leather });
}
// A pouch of dressings on the left of the belt, for a man who carries a
// first-aid kit (his loadout says so; the kit alone never gives one).
function firstAid(o, y) {
  if (!o.carry?.aid || o.lod === 2) return;
  pouch(o.b, o.beltFrame(-2.98, y - 0.004, 0.006), { w: 0.07, h: 0.09, d: 0.03, flap: 0.45, color: GE.canvas, cell: CELL.duck, fastener: 'strap', lod: o.lod, r: 0.008, metal: GE.metal });
}

// The assault frame on the upper back, with what it carries.
function assaultFrame(o) {
  const b = o.b;
  const lod = o.lod;
  const webC = o.shade(GE.canvas, 0.05),
    bagC = o.shade(GE.canvas, 0.05);
  if (lod === 2) return;
  const f = backFrame(o.g, 1.435, 0.24, 0.27, 0.006);
  b.bones(rigidAt(f));
  b.material(CELL.webbing);
  b.paint(webC);
  b.part();
  f.box(b, 0, -0.135, 0.006, 0.2, 0.25, 0.012, { r: 0.004 });
  // The mess tin at the top, the bag for the iron ration and tent pegs below.
  messTin(b, f.sub(0, -0.008, -0.004), GE, lod);
  pouch(b, f.sub(0, -0.165, 0.012), { w: 0.19, h: 0.095, d: 0.045, flap: 0.5, color: bagC, cell: CELL.duck, fastener: 'strap', lod, r: 0.018, bulge: 0.012 });
  // The blanket rolled round them. (It was the shelter quarter, but on a roll
  // no thicker than an arm its big splinter print came out as shiny stripes.)
  packRoll(b, f.sub(0, -0.01, 0.012), { w: 0.19, h: 0.27, r: 0.036, color: GE.blanket, cell: CELL.wool, tie: GE.leather, lod, drop: 0.9 });
}

function headgear(o, st, { allowCap = true, cover = 0.15, net = 0.2 } = {}) {
  const b = o.b;
  const lod = o.lod;
  if (allowCap && o.chance(0.12)) {
    o.info.headgear = 'cap';
    buildFieldCap(b, st, { lod, color: o.shade(GE.tunicM43, 0.05) });
    return;
  }
  const r = o.r();
  const kind = o.chance(0.45) ? 'M42' : 'GE';
  buildHelmet(b, kind, GE, {
    lod,
    // (His camouflage print, if he wears one, covers the helmet too.)
    cover: o.camo ?? (r < cover ? 'splinter' : null),
    net: r >= cover && r < cover + net,
    band: o.chance(0.3),
    chin: o.pick(['chin', 'chin', 'back', 'loose']),
    seed: o.variant + 20,
    paint: o.shade(GE.helmet, 0.05),
  });
}

function infantry(o) {
  const b = o.b;
  const lod = o.lod;
  o.clothes(() => {
    o.dirt = 0.3 + 0.5 * o.r();
    const boots = o.chance(0.6);
    const model = o.chance(0.5) ? 'M40' : 'M43';
    const tc = o.shade(model === 'M40' ? GE.tunicM40 : GE.tunicM43, 0.05, o.r() * 0.15);
    if (boots) o.trousers({ color: o.shade(GE.trousers, 0.05), style: 'straight', end: 0.592, tuck: 0.562, blouse: 0.006, into: true });
    else o.trousers({ color: o.shade(GE.trousers, 0.05), style: 'straight', end: 0.71, blouse: 0.007 });
    feldbluse(o, model, { color: tc });
    if (boots) o.tallBoots({ color: GE.boots, sole: GE.sole, high: 0.368, gloss: 0.3, nails: true, iron: 2, loops: 0x8a8268 });
    else {
      o.gaiters({ color: o.shade(GE.gaiters, 0.06), strap: GE.leather });
      o.shoes({ color: GE.boots, sole: GE.sole, gloss: 0.2, laceTo: 4, nails: true, iron: 2 });
    }
  });
  // The assault frame (Gefechtsgepäck, issued from 1939): a webbing A-frame
  // on the Y-straps carrying the mess tin, a small bag and the shelter
  // quarter rolled round them. About two men in five; one in four of the
  // rest has the shelter quarter rolled on the back of his belt instead.
  const frame = o.chance(0.4);
  const roll = o.chance(0.3);
  beltKit(o, { tin: !frame });
  // Stick grenades in the belt: his own, when his loadout is known.
  const g1 = o.chance(0.35);
  if (o.carries('grenades', g1) && lod === 0) stickGrenade(b, o.beltFrame(-PI / 2 - 0.35, 1.06, 0.012), lod);
  if (frame) assaultFrame(o);
  else if (roll && lod < 2) {
    const f = o.beltFrame(PI / 2, 1.0, 0.03);
    b.bones(rigidAt(f));
    b.material(CELL.splinter);
    b.paint(CAMO_GREY);
    b.part();
    f.cyl(b, [-0.15, 0, 0.0], [0.15, 0, 0.0], 0.04, 0.04, { seg: lod ? 6 : 12 });
  }
  headgear(o, GE);
  // A second stick grenade in the belt on some.
  if (o.chance(0.4) && o.carries('grenades', true) && lod === 0) stickGrenade(b, o.beltFrame(-PI / 2 + 0.35, 1.06, 0.012), lod);
  if (o.carry?.binoculars) binocularCase(b, o.onFrame(0, 1.27, -1, 0.002), { color: 0x1c1a17, lod, g: o.g });
  // A man with a belt-fed gun (MG 34, MG 42) carries the next belt round his
  // neck. Nobody else does: it is for his gun, not decoration.
  if (o.beltFed && lod < 2) ammoBelt(b, o.g, { lod });
  o.weather(o.dirt);
}

function recon(o) {
  const b = o.b;
  const lod = o.lod;
  o.clothes(() => {
    o.dirt = 0.35 + 0.4 * o.r();
    o.trousers({ color: o.shade(GE.trousers, 0.05), style: 'straight', end: 0.592, tuck: 0.562, blouse: 0.006, into: true });
    // Splinter smock (pullover) over the tunic: loose, thigh length, laced neck.
    o.torso({ hem: 0.74, belt: 1.045, cinch: 0.012, blouse: 0.016, flare: 0.02, grow: 0.016, folds: 1.3 }, { color: CAMO_GREY, cell: CELL.splinter });
    o.collar('fold', CAMO_GREY, { cell: CELL.splinter });
    o.sleeves({ color: CAMO_GREY, cell: CELL.splinter, cuff: 'band', bulk: 0.008, wide: 0.003 });
    for (const s of [-1, 1]) o.patch(s * 0.1, 1.33, 0.13, 0.03, { color: CAMO_GREY, cell: CELL.splinter, thick: 0.006, bulge: 0.002 });
    o.tallBoots({ color: GE.boots, sole: GE.sole, high: 0.368, gloss: 0.3, nails: true, iron: 2, loops: 0x8a8268 });
  });
  beltKit(o, { bread: true, can: o.chance(0.5), spade: o.chance(0.5) });
  if (o.carries('binoculars', true)) binocularCase(b, o.onFrame(0, 1.27, -1, 0.002), { color: 0x1c1a17, lod, g: o.g });
  if (o.carry?.grenades && lod === 0) stickGrenade(b, o.beltFrame(-PI / 2 - 0.35, 1.06, 0.012), lod);
  headgear(o, GE, { allowCap: true, cover: 0.6, net: 0.2 });
  o.weather(o.dirt);
}

function paratrooper(o) {
  const b = o.b;
  const lod = o.lod;
  const water = o.clothes(() => {
    o.dirt = 0.35 + 0.45 * o.r();
    const water = o.chance(0.35);
    const cell = water ? CELL.waterCamo : CELL.splinter;
    o.trousers({ color: o.shade(GE.fjTrousers, 0.05), style: 'jump', end: 0.795, blouse: 0.012, bulk: 0.007 });
    // Knochensack: loose, thigh length, legs closed by press studs.
    o.torso({ hem: 0.67, belt: 1.05, cinch: 0.012, blouse: 0.016, flare: 0.022, grow: 0.016, placket: true, folds: 1.3 }, { color: CAMO_GREY, cell });
    o.collar('fold', CAMO_GREY, { cell });
    o.sleeves({ color: CAMO_GREY, cell, cuff: 'band', bulk: 0.008, wide: 0.004 });
    for (const s of [-1, 1]) {
      o.pocket(s * 0.09, 1.38, 0.13, 0.03, { color: CAMO_GREY, flapH: 0.03 });
      o.pocket(s * 0.1, 0.93, 0.15, 0.15, { color: CAMO_GREY, flapH: 0.045, button: 0x4a4a44 });
    }
    // Luftwaffe eagle on the right breast.
    breastEagle(o, 0.07, 1.42, 0xa2a29a, { flying: true });
    // Jump boots of the second pattern, laced up the front (the first had its
    // lacing at the side), with ribbed rubber soles.
    o.shoes({ color: GE.boots, sole: GE.sole, high: 0.2, laces: 10, gloss: 0.2, rubber: true });
    return water;
  });
  const smg = o.role === 'smg';
  beltKit(o, { bread: true, can: false, spade: o.chance(0.6), harness: true, bandolierFJ: !smg });
  if (!smg) bandolier(b, o.g, GE, { lod, kind: 'FJ', color: water ? 0x7c7860 : 0x6a6c5a });
  // (A stick grenade in the belt and binoculars on the chest: when he carries them.)
  if (o.carry?.grenades && lod === 0) stickGrenade(b, o.beltFrame(-PI / 2 - 0.35, 1.04, 0.012), lod);
  if (o.carry?.binoculars) binocularCase(b, o.onFrame(0, 1.27, -1, 0.002), { color: 0x1c1a17, lod, g: o.g });
  // FJ gas mask in its cloth bag on the left.
  const maskBagC = o.shade(GE.fjTrousers, 0.04);
  if (lod < 2) pouch(b, o.beltFrame(1.95, 1.0, 0.012), { w: 0.13, h: 0.24, d: 0.07, color: maskBagC, cell: CELL.duck, lod, fastener: 'button', r: 0.03 });
  buildHelmet(b, 'FJ', GE, {
    lod,
    cover: ((own) => o.camo ?? own)(o.chance(0.45) ? 'splinter' : null),
    net: o.chance(0.3),
    band: o.chance(0.3),
    chin: 'chin',
    seed: o.variant + 30,
    paint: o.shade(GE.fjHelmet, 0.05),
  });
  o.weather(o.dirt);
}

function tanker(o) {
  const b = o.b;
  const lod = o.lod;
  const black = o.clothes(() => {
    o.dirt = 0.2 + 0.35 * o.r();
    o.info.headgear = 'cap';
    const black = o.shade(GE.black, 0.08);
    o.trousers({ color: black, style: 'straight', end: 0.825, blouse: 0.003, waistband: true, seatTop: 1.07 });
    // Short double-breasted wrap jacket with wide lapels.
    o.torso({ hem: 0.93, belt: 0.97, cinch: 0.0, blouse: 0.0, flare: 0.0, grow: 0.012, placket: true, placketX: -0.06, folds: 0.8 }, { color: black, cell: CELL.wool });
    o.collar('open', black, { cell: CELL.wool, open: 1.3, lapel: 0.082, tip: [0.064, 1.446], shirt: o.shade(0x6a6a5e, 0.05), tie: 0x1c1c1e });
    o.sleeves({ color: black, cell: CELL.wool, cuff: 'band', bulk: 0.003 });
    o.buttons([[0.07, 1.1], [0.07, 1.22], [0.07, 1.34]], { color: 0x2a2a2a, r: 0.009 });
    o.shoulderStraps({ color: black, piping: GE.pink, w: 0.045, button: 0x3a3a3a });
    // Skull collar patches, piped in pink, and the eagle in grey on black.
    for (const s of [-1, 1]) {
      if (lod) break;
      const on = o.collarOn(s);
      const box = (x0, x1, h, c, lift, cell = CELL.duck, y = 0) => o.sew(on, [[x0, y + h / 2], [x0, y - h / 2]], [[x1, y + h / 2], [x1, y - h / 2]], c, { cell, lift });
      box(0.006, 0.05, 0.033, GE.pink, 0.0018);
      box(0.009, 0.047, 0.027, 0x121214, 0.0032);
      // The skull: a round crown, narrowing to the jaw, with its two eyes.
      const cx = 0.028;
      const pale = 0xaaaaa2;
      const rows = [[0.0088, 0.0022], [0.0068, 0.0052], [0.0025, 0.0066], [-0.0012, 0.0054], [-0.0026, 0.0034], [-0.0074, 0.003]];
      o.sew(on, rows.map(([y, w]) => [cx - w, y]), rows.map(([y, w]) => [cx + w, y]), pale, { cell: CELL.metal, lift: 0.0044 });
      for (const x of [-0.0042, 0.0014]) box(cx + x, cx + x + 0.0028, 0.0032, 0x121214, 0.0056, CELL.duck, 0.0022);
    }
    breastEagle(o, 0.092, 1.36, 0x9a9c94);
    o.shoes({ color: GE.boots, sole: GE.sole, gloss: 0.25, nails: true, iron: 1 });
    o.belt(1.04, 0.045, { color: GE.leather, cell: CELL.leather });
    o.beltBuckle(1.04, 0.045, { w: 0.055, h: 0.045, color: 0x4a4a46, frame: true });
    return black;
  });
  if (o.carries('pistol', true)) holster(b, o.beltFrame(-PI / 2 - 0.9, 1.01, 0.008), { color: GE.leather, lod, kind: 'GE' });
  // (A crewman has no spade or bayonet unless he carries one.)
  sideArms(o, 1.04, false, false);
  firstAid(o, 1.04);
  if (o.carry?.grenades && lod === 0) stickGrenade(b, o.beltFrame(-PI / 2 - 0.35, 1.03, 0.012), lod);
  if (o.carry?.binoculars) binocularCase(b, o.onFrame(0, 1.27, -1, 0.002), { color: 0x1c1a17, lod, g: o.g });
  if (o.role === 'smg') magPouch(b, o.beltFrame(-PI / 2 + 0.85, 1.036, 0.02), { kind: 'MP40', color: o.shade(GE.canvas, 0.06), lod });
  if (o.chance(0.5)) buildSideCap(b, GE, { lod, color: black, badge: 'eagle', tilt: 0.1, german: true });
  else buildFieldCap(b, GE, { lod, color: black });
  o.weather(o.dirt);
}

registerOutfits('GE', {
  infantry: { variants: 8, build: infantry },
  recon: { variants: 4, build: recon },
  paratrooper: { variants: 5, build: paratrooper },
  tanker: { variants: 3, build: tanker },
});
