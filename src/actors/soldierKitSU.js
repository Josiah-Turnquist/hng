// Red Army, 1944.
//   Infantry: SSh-40 helmet or pilotka side cap with the red star, M1943
//     gymnastyorka (stand collar, three-button placket, khaki field shoulder
//     boards with red piping; often sun-bleached), sharovary breeches with
//     knee patches, kirza boots or ankle boots with obmotki windings; leather or
//     canvas belt with the star buckle, two Mosin cartridge pouches (SMG men: a
//     drum pouch), grenade pouch, veshmeshok on the back, rolled greatcoat
//     (skatka), canteen, MPL-50 shovel; a medal or the Guards badge on some.
//   Recon (razvedchik): amoeba camouflage oversuit with the hood down.
//   Paratrooper: padded jump helmet or SSh-40, jump coveralls, drum pouches.
//   Tank crew: padded shlemofon, dark coveralls, TT holster.
import * as THREE from 'three';
import { registerOutfits, CELL, CAMO_GREY, PI, B, legChain, chainPoint, pouch, button, starDecal, rigidAt, torsoWeights, buckle, torsoTheta } from './soldierKit.js';
import { buildHelmet, buildSideCap, buildTankHelmet, canteenSU, shovelSU, mosinPouch, magPouch, holster, veshmeshok, skatka, knife, binocularCase, torsoFrame, backFrame, slungBag, messTin } from './soldierGear.js';

// (No gloss at all, which the material takes for kirza: see soldierMaterials.js.)
const KIRZA = -1;
export const SU = {
  tunic: 0x857b56, // khaki cotton
  tunicFaded: 0xa0966e,
  tunicWool: 0x6e6648,
  trousers: 0x6a6146,
  trousersFaded: 0x7e7556,
  boots: 0x2b2824, // kirza
  sole: 0x15110e,
  shoe: 0x3b2c20,
  wrap: 0x6c6448, // obmotki
  leather: 0x4f3826,
  beltCanvas: 0x6e6648,
  buckleBrass: 0x9a7e45,
  buckleSteel: 0x6a6a62,
  pouch: 0x4a3626,
  pouchCloth: 0x6c6448,
  roll: 0x6e6350, // greatcoat cloth, grey-brown
  rollTie: 0x3e3426,
  bag: 0x887d5c,
  canteen: 0x6c684a,
  helmet: 0x48553a, // 4BO green
  helmetIn: 0x2f2a20,
  strap: 0x5b4a33,
  chinstrap: 0x5b4a33,
  pilotka: 0x7d7451,
  board: 0x746c48,
  piping: 0x9c2f38, // raspberry: infantry
  red: 0xa02a20,
  tankHelmet: 0x2b2a27,
  coverallBlue: 0x3a3f48,
  coverallBlack: 0x2a2a2c,
  jump: 0x7a755c,
  metal: 0x55534a,
};

// A knife on the belt at the right hip (the NR-40 scouts' knife).
function beltKnife(o) {
  if (o.lod === 2) return;
  const f = o.beltFrame(0.25, 1.06, 0.008);
  knife(o.b, rigidAt(f), f.point(0, 0, 0.01).toArray(), f.point(0.02, -0.2, 0.012).toArray(), { color: 0x2a2018, lod: o.lod });
}
// A pouch of dressings behind the left hip, for a man who carries a first-aid kit.
function firstAid(o, y) {
  if (!o.carry?.aid || o.lod === 2) return;
  pouch(o.b, o.beltFrame(2.98, y - 0.004, 0.006), { w: 0.07, h: 0.09, d: 0.03, flap: 0.45, color: SU.pouchCloth, cell: CELL.duck, fastener: 'button', lod: o.lod, r: 0.008 });
}

function belt(o, { y = 1.08, role = o.role, canvas = false } = {}) {
  const b = o.b;
  const lod = o.lod;
  o.belt(y, 0.045, { color: canvas ? SU.beltCanvas : SU.leather, cell: canvas ? CELL.webbing : CELL.leather, thick: 0.005 });
  const brass = o.chance(0.55);
  o.beltBuckle(y, 0.045, { w: 0.055, h: 0.05, color: brass ? SU.buckleBrass : SU.buckleSteel, kind: brass ? 'star' : 'frame' });
  if (role === 'smg' || role === 'mg') {
    magPouch(b, o.beltFrame(-PI / 2 - 0.85, y - 0.002, 0.006), { kind: 'drum', color: o.shade(SU.pouchCloth, 0.06), lod });
  } else {
    for (const s of [-1, 1]) mosinPouch(b, o.beltFrame(-PI / 2 + s * 0.72, y - 0.002, 0.006), SU, lod);
  }
  // Grenade pouch on the left hip.
  const grenC = o.shade(SU.pouchCloth, 0.06);
  if (lod < 2 && o.carries('grenades', true)) pouch(b, o.beltFrame(-PI + 0.35, y - 0.004, 0.006), { w: 0.1, h: 0.13, d: 0.048, flap: 0.4, color: grenC, cell: CELL.duck, fastener: 'button', lod, r: 0.02, bulge: 0.012 });
  canteenSU(b, o.beltFrame(1.1, y - 0.05, 0.008), SU, lod);
  // His pistol, if he carries one: at the right hip in front of the shovel.
  if (o.carry?.pistol) holster(b, o.beltFrame(-0.28, y - 0.03, 0.008), { color: SU.leather, lod, kind: 'GE' });
  if (lod < 2 && o.carries('spade', true)) shovelSU(b, o.beltFrame(0.45, y - 0.045, 0.008), SU, lod);
  firstAid(o, y);
}

// M1943 gymnastyorka: stand collar, placket with three buttons, worn outside the
// breeches under the belt.
function gymnastyorka(o, { color, pockets = false, board = SU.board, piping = SU.piping, cell = CELL.cotton }) {
  o.torso({ hem: 0.78, belt: 1.055, cinch: 0.013, blouse: 0.014, flare: 0.022, grow: 0.012, placket: true, placketBottom: 1.3, placketTop: 1.47, folds: 1.25 }, { color, cell });
  o.collar('stand', color, { cell });
  o.sleeves({ color, cell, cuff: 'band', bulk: 0.004 });
  o.buttons([[0.0, 1.335], [0.0, 1.385], [0.0, 1.435]], { color: 0x7a7250, r: 0.0062 });
  if (pockets) for (const s of [-1, 1]) o.pocket(s * 0.088, 1.405, 0.1, 0.12, { color, flapH: 0.04, flapShape: 'point', button: 0x7a7250 });
  o.shoulderStraps({ color: board, piping, w: 0.054, button: 0x7a7248, board: true, bars: [0, 0, 1, 0, 2, 0, 0, 3][o.variant % 8], barColor: 0x7e2430 });
}

function headgear(o, { capChance = 0.4 } = {}) {
  const b = o.b;
  if (o.chance(capChance)) {
    o.info.headgear = 'cap';
    buildSideCap(b, SU, { lod: o.lod, color: o.shade(SU.pilotka, 0.06, o.r() * 0.2), badge: 'star', tilt: 0.1 + o.r() * 0.12 });
    return;
  }
  buildHelmet(b, 'SU', SU, {
    lod: o.lod,
    cover: o.camo,
    chin: o.pick(['chin', 'chin', 'loose', 'back']),
    net: o.chance(0.08),
    seed: o.variant + 40,
    paint: o.shade(SU.helmet, 0.06),
    decal: o.chance(0.12) ? { color: SU.red, size: 0.03 } : null,
  });
}

function medals(o) {
  // (Drawn at every level of detail, shown at the nearest: a man's kit takes
  // the same draws however far off he is, or it would change as he came up.)
  const courage = o.chance(0.3),
    guards = o.chance(0.3);
  if (o.lod > 0) return;
  const b = o.b;
  // "For Courage" medal on the left breast; the Guards badge on the right.
  if (courage) {
    // A silver disc 3.7 cm across on a grey ribbon folded to five sides.
    const on = o.chestOn(-0.085, 1.4);
    o.sew(on, [[-0.012, 0.014], [-0.012, -0.004], [0, -0.016]], [[0.012, 0.014], [0.012, -0.004], [0, -0.016]], 0x84878c, { thick: true });
    for (const d of [-1, 1]) o.sew(on, [[d * 0.0105, 0.014], [d * 0.0105, -0.005]], [[d * 0.0085, 0.014], [d * 0.0085, -0.007]], 0x35486e, { lift: 0.0022 });
    const f = o.onFrame(-0.085, 1.4 - 0.03, -1, 0.0015);
    b.bones(rigidAt(f));
    b.material(CELL.metal);
    b.paint(0xaeaea6);
    b.part();
    button(b, f, 0, 0, 0, 0.0165, { h: 0.003, seg: 14, dish: 0.8 });
    b.paint(0x8c2a26);
    f.box(b, 0, -0.003, 0.0024, 0.019, 0.0028, 0.0012, { r: 0.0004 });
  }
  if (guards) {
    // The Guards badge: a white oval in a gold wreath under a red banner.
    const f = o.onFrame(0.085, 1.385, -1, 0.001);
    b.bones(rigidAt(f));
    b.material(CELL.metal);
    b.paint(0xa8873c);
    b.part();
    button(b, f, 0, 0, 0, 0.0175, { h: 0.003, seg: 14, dish: 1 });
    b.material(CELL.paint, 0.3);
    b.paint(0xc6c2b4);
    button(b, f, 0, -0.0005, 0.0022, 0.0118, { h: 0.0016, seg: 12, dome: true });
    b.paint(SU.red);
    f.box(b, -0.002, 0.0105, 0.0036, 0.031, 0.0095, 0.0022, { r: 0.001, rot: [0, 0, 0.06] });
    starDecal(b, f.point(0, -0.003, 0.0046), f.dir(0, 0, 1), 0.012);
  }
}

function infantry(o) {
  const b = o.b;
  const lod = o.lod;
  o.clothes(() => {
    o.dirt = 0.35 + 0.5 * o.r();
    const faded = o.r() * 0.9;
    const tc = o.shade(SU.tunic, 0.05).lerp(new THREE.Color(SU.tunicFaded), faded);
    const kirza = o.chance(0.6);
    const trc = o.shade(SU.trousers, 0.05).lerp(new THREE.Color(SU.trousersFaded), faded * 0.6);
    o.trousers({ color: trc, cell: CELL.cotton, style: 'breeches', end: kirza ? 0.572 : 0.552, blouse: kirza ? 0.005 : 0.013, into: kirza, bulk: 0.004 });
    // Oval knee reinforcement patches, sewn on at the factory.
    if (o.chance(0.6)) o.kneePatches({ color: trc.clone().multiplyScalar(0.92), cell: CELL.cotton, s0: 0.345, s1: 0.505, half: 0.95, oval: true });
    gymnastyorka(o, { color: tc, pockets: o.chance(0.25) });
    if (kirza) o.tallBoots({ color: SU.boots, sole: SU.sole, high: 0.388, gloss: KIRZA, folds: 1.3, iron: 1, loops: 0x7a7258 });
    else {
      o.puttees({ color: o.shade(SU.wrap, 0.06) });
      o.shoes({ color: SU.shoe, sole: SU.sole, laceTo: 4, iron: 1 });
    }
  });
  belt(o, { canvas: o.chance(0.35) });
  medals(o);
  // Veshmeshok on the back; the rolled greatcoat over the left shoulder.
  const roll = o.chance(0.5);
  const sack = o.chance(0.6) || !roll;
  // (Over the coat roll, when he has both: its mouth on the roll, its bottom
  // against the small of the back.)
  const back = backFrame(o.g, 1.39, 0.28, 0.38, 0.004);
  const pack = roll ? back.sub(0, 0, 0.066, 0.13) : back;
  if (sack) veshmeshok(b, pack, SU, lod, o.g);
  if (roll) skatka(b, o.g, SU, lod);
  headgear(o);
  // The gas mask bag at the left hip, on its strap over the right shoulder
  // (by 1944 it held bread, tobacco and grenades as often as a mask), and the
  // mess pot tied to the sack.
  if (o.chance(0.6)) slungBag(b, o.g, { theta: 2.12, y: 1.05, w: 0.19, h: 0.24, d: 0.06, color: o.shade(0x7c7556, 0.06), strap: 0x6c6448, lod, r: 0.025 });
  if (o.carry?.knife) beltKnife(o);
  if (o.carry?.binoculars) binocularCase(b, o.onFrame(0, 1.27, -1, 0.002), { color: 0x3a2a1c, lod, g: o.g });
  if (sack && o.chance(0.6) && lod < 2) messTin(b, pack.sub(0.02, -0.2, 0.084), { messTin: 0x4a5238, leather: SU.leather }, lod);
  o.weather(o.dirt);
}

function recon(o) {
  const b = o.b;
  const lod = o.lod;
  o.clothes(() => {
    o.dirt = 0.4 + 0.4 * o.r();
    // Amoeba oversuit: loose hooded smock and trousers over the uniform.
    o.trousers({ color: CAMO_GREY, cell: CELL.amoeba, style: 'straight', end: 0.572, blouse: 0.01, into: true, bulk: 0.01 });
    o.torso({ hem: 0.74, belt: 1.055, cinch: 0.014, blouse: 0.016, flare: 0.02, grow: 0.016, placket: true, placketBottom: 1.3, folds: 1.3 }, { color: CAMO_GREY, cell: CELL.amoeba });
    o.collar('fold', CAMO_GREY, { cell: CELL.amoeba });
    o.sleeves({ color: CAMO_GREY, cell: CELL.amoeba, cuff: 'band', bulk: 0.008, wide: 0.004 });
    if (lod < 2) {
      // The hood, down behind the neck.
      const f = torsoFrame(o.g, PI / 2, 1.44, 0.01);
      b.bones((x, y, z, out) => out.set([B.chest, B.neck, 0, 0, 0.6, 0.4, 0, 0]));
      b.material(CELL.amoeba);
      b.paint(CAMO_GREY);
      b.part();
      f.ell(b, 0, 0.01, 0.02, 0.1, 0.05, 0.04, { nu: lod ? 6 : 12, nv: lod ? 4 : 7 });
    }
    o.tallBoots({ color: SU.boots, sole: SU.sole, high: 0.388, gloss: KIRZA, folds: 1.3, iron: 1, loops: 0x7a7258 });
  });
  belt(o, { canvas: o.chance(0.5) });
  // The scouts' knife on the belt.
  if (o.carries('knife', true)) beltKnife(o);
  const glasses = o.chance(0.4);
  if (o.carries('binoculars', glasses)) binocularCase(b, o.onFrame(0, 1.27, -1, 0.002), { color: 0x3a2a1c, lod, g: o.g });
  headgear(o, { capChance: 0.6 });
  o.weather(o.dirt);
}

function paratrooper(o) {
  const b = o.b;
  const lod = o.lod;
  o.clothes(() => {
    o.dirt = 0.3 + 0.4 * o.r();
    const c = o.shade(SU.jump, 0.06, o.r() * 0.2);
    // Jump coveralls: one piece, chest pockets, belted.
    o.trousers({ color: c, cell: CELL.cotton, style: 'jump', end: 0.572, blouse: 0.009, into: true, bulk: 0.008, seatTop: 1.06 });
    o.torso({ hem: 0.785, belt: 1.055, cinch: 0.012, blouse: 0.014, flare: 0.004, grow: 0.012, placket: true, folds: 1.2 }, { color: c, cell: CELL.cotton });
    o.collar('fold', c, { cell: CELL.cotton });
    o.sleeves({ color: c, cell: CELL.cotton, cuff: 'band', bulk: 0.007 });
    for (const s of [-1, 1]) o.pocket(s * 0.088, 1.4, 0.11, 0.13, { color: c, flapH: 0.04, button: 0x3a3a30 });
    o.tallBoots({ color: SU.boots, sole: SU.sole, high: 0.388, gloss: KIRZA, folds: 1.15, iron: 1, loops: 0x7a7258 });
  });
  belt(o, { role: o.role === 'rifle' ? 'rifle' : 'smg' });
  if (o.carries('knife', true)) beltKnife(o);
  veshmeshok(b, backFrame(o.g, 1.39, 0.28, 0.38, 0.004), SU, lod, o.g);
  if (o.carry?.binoculars) binocularCase(b, o.onFrame(0, 1.27, -1, 0.002), { color: 0x3a2a1c, lod, g: o.g });
  const bag = o.chance(0.45);
  if (bag) slungBag(b, o.g, { theta: 2.12, y: 1.05, w: 0.19, h: 0.24, d: 0.06, color: o.shade(0x7c7556, 0.06), strap: 0x6c6448, lod, r: 0.025 });
  if (o.chance(0.5)) {
    o.info.headgear = 'tank';
    buildTankHelmet(b, 'SU', SU, { lod, color: o.shade(0x4a3424, 0.08) });
  } else headgear(o, { capChance: 0 });
  o.weather(o.dirt);
}

function tanker(o) {
  const b = o.b;
  const lod = o.lod;
  o.clothes(() => {
    o.dirt = 0.3 + 0.4 * o.r();
    o.info.headgear = 'tank';
    const c = o.shade(o.chance(0.6) ? SU.coverallBlue : SU.coverallBlack, 0.08);
    o.trousers({ color: c, cell: CELL.duck, style: 'straight', end: 0.572, blouse: 0.009, into: true, bulk: 0.008 });
    o.torso({ hem: 0.785, belt: 1.055, cinch: 0.012, blouse: 0.013, flare: 0.004, grow: 0.013, placket: true, folds: 1.1 }, { color: c, cell: CELL.duck });
    o.collar('fold', c, { cell: CELL.duck });
    o.sleeves({ color: c, cell: CELL.duck, cuff: 'band', bulk: 0.007 });
    o.pocket(-0.085, 1.395, 0.12, 0.13, { color: c, flapH: 0.042, button: 0x3a3a38 });
    o.tallBoots({ color: SU.boots, sole: SU.sole, high: 0.388, gloss: KIRZA, folds: 1.15, iron: 1, loops: 0x7a7258 });
    o.belt(1.08, 0.045, { color: SU.leather, cell: CELL.leather });
    o.beltBuckle(1.08, 0.045, { w: 0.055, h: 0.05, color: SU.buckleSteel, frame: true });
  });
  if (o.carries('pistol', true)) holster(b, o.beltFrame(-0.2, 1.05, 0.008), { color: SU.leather, lod, kind: 'GE' });
  // (A crewman has what else he carries, and nothing by issue.)
  if (o.carry?.knife) beltKnife(o);
  if (o.carry?.spade && lod < 2) shovelSU(b, o.beltFrame(0.6, 1.035, 0.008), SU, lod);
  firstAid(o, 1.08);
  if (o.carry?.grenades && lod < 2) pouch(b, o.beltFrame(-PI + 0.35, 1.076, 0.006), { w: 0.1, h: 0.13, d: 0.048, flap: 0.4, color: SU.pouchCloth, cell: CELL.duck, fastener: 'button', lod, r: 0.02, bulge: 0.012 });
  if (o.carry?.binoculars) binocularCase(b, o.onFrame(0, 1.27, -1, 0.002), { color: 0x3a2a1c, lod, g: o.g });
  if (o.role === 'smg') magPouch(b, o.beltFrame(-PI / 2 - 0.85, 1.078, 0.006), { kind: 'drum', color: o.shade(SU.pouchCloth, 0.06), lod });
  buildTankHelmet(b, 'SU', SU, { lod, color: o.shade(SU.tankHelmet, 0.1) });
  o.weather(o.dirt);
}

registerOutfits('SU', {
  infantry: { variants: 8, build: infantry },
  recon: { variants: 4, build: recon },
  paratrooper: { variants: 4, build: paratrooper },
  tanker: { variants: 3, build: tanker },
});
