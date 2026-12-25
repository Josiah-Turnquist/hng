// US Army, Normandy, summer 1944.
//   Infantry: M1 helmet (net, band, scrim; chin straps up, loose or buckled),
//     M1941 field jacket over the OD wool shirt (or the M1943 jacket, or the
//     wool shirt alone with the sleeves rolled), OD wool trousers, M1938 canvas
//     leggings over russet rough-out service shoes, M1923 cartridge belt (BAR
//     men: M1937 BAR belt; SMG men: pistol belt and magazine pouches), M1936
//     suspenders, M1928 haversack, M1910 canteen, first aid pouch, M1943
//     entrenching tool, M1 bayonet, bandolier.
//   Recon: as infantry, helmet net with burlap scrim, M17 binocular case.
//   Paratrooper: M2 helmet with A-yoke and chin cup under net and scrim,
//     M1942 jump jacket and trousers (cargo pockets, field-reinforced elbows and
//     knees), Corcoran jump boots, pistol belt, M3 knife on the leg, flag on the
//     right shoulder, Screaming Eagle on the left.
//   Tank crew: M1938 tanker helmet with M1944 goggles, winter combat jacket or
//     HBT coveralls, M1916 or M3 shoulder holster.
// Colors: OD shade 3 (cotton), OD 33 (wool), OD 7 (1943 items), khaki webbing.
import * as THREE from 'three';
import { registerOutfits, CELL, PI, V, B, legChain, chainPoint, pouch, rigidAt, hash1, overShoulder } from './soldierKit.js';
import { buildHelmet, buildTankHelmet, canteenUS, firstAidUS, shovelUS, bayonet, backpack, backFrame, bandolier, holster, binocularCase, knife, magPouch, slungBag, packRoll, fragGrenade } from './soldierGear.js';

export const US = {
  jacketM41: 0x8c805c, // OD shade 3 cotton poplin
  jacketM43: 0x5b5640, // OD 7 sateen
  shirt: 0x6e5d42, // OD 33 wool flannel
  trousers: 0x68583f, // OD 33 wool serge
  jump: 0x9a8e6a, // M1942 jump suit, light khaki
  reinforce: 0x5d5a43, // OD 7 canvas reinforcements
  hbt: 0x5e5d45, // OD 7 herringbone twill
  tankJacket: 0x7c6e4e,
  knit: 0x3e3b2e,
  leggings: 0x9a8b66,
  shoes: 0x563a20, // russet rough-out with dubbing
  jumpBoots: 0x5a3922,
  sole: 0x231a13,
  web: 0x8c7d58, // khaki webbing
  web7: 0x5f5940,
  helmet: 0x4a4c35, // OD flat with sand finish
  helmetIn: 0x3d3a2b,
  net: 0x46402c,
  chinstrap: 0x7a6e4e,
  strap: 0x7a6e4e,
  canteen: 0x857a58,
  tankHelmet: 0x3e2c1e,
  leather: 0x4a2f1c,
  metal: 0x48463e,
};

// The M3 knife strapped to the right shin.
function legKnife(o) {
  if (o.lod === 2) return;
  const P = legChain(1);
  const a = chainPoint(P, 0.605, new THREE.Vector3()),
    c = chainPoint(P, 0.79, new THREE.Vector3());
  knife(o.b, B.shinR, [a.x + 0.089, a.y, a.z + 0.004], [c.x + 0.048, c.y, c.z + 0.012], { color: 0x5a3a24, lod: o.lod });
}
// A fragmentation grenade hooked by its lever on what lies on the chest at
// (x, y): a suspender, or the cloth itself.
function grenadeOn(o, x, y) {
  fragGrenade(o.b, o.onFrame(x, y, -1, 0.001), { side: x > 0 ? 1 : -1 });
}
// The M1936 suspenders: 2 1/4 in. webbing narrowing to straps of 1 in., up the
// chest and over the shoulders, crossed at the back; a slide on each front
// strap and a snap hook into the belt's eyelets.
function suspenders(o, y) {
  if (o.lod === 2) return;
  const b = o.b;
  for (const s of [-1, 1]) {
    o.strap(
      [
        { x: s * 0.09, y: y - 0.008, side: -1 },
        { x: s * 0.094, y: 1.28, side: -1 },
        ...overShoulder(s, 0.099, 0.088),
        { x: s * 0.0, y: 1.26, side: 1 },
        { x: -s * 0.08, y: y - 0.008, side: 1 },
      ],
      0.031,
      0.0034,
      { color: US.web, cell: CELL.webbing, out: 0.002 },
    );
    o.slide(s * 0.0915, 1.205, 0.04, 0.024, { color: US.metal });
    if (o.lod) continue;
    for (const [x, side] of [[s * 0.09, -1], [-s * 0.08, 1]]) {
      const f = o.onFrame(x, y + 0.012, side, 0.0005);
      b.bones(rigidAt(f));
      b.material(CELL.metal);
      b.paint(US.metal);
      b.part();
      f.box(b, 0, 0.012, 0.002, 0.03, 0.007, 0.004, { r: 0.0015 });
      f.box(b, 0, -0.004, 0.002, 0.009, 0.03, 0.004, { r: 0.0018 });
    }
  }
}

// Shoulder patches (6 to 7 cm, from the divisions' own drawings): the 1st's
// red one on an olive shield, the 29th's blue and grey, the 4th's four ivy
// leaves, the 90th's T and O.
function divisionPatch(o, div) {
  if (o.lod) return;
  const on = o.sleeveOn(-1, 0.075);
  const disc = (r, n = 9) => {
    const L = [],
      R = [];
    for (let i = 0; i < n; i++) {
      const a = (i / (n - 1)) * PI;
      L.push([-Math.sin(a) * r, Math.cos(a) * r]);
      R.push([Math.sin(a) * r, Math.cos(a) * r]);
    }
    return [L, R];
  };
  const red = 0x9c2c24;
  if (div === '1st') {
    o.sew(on, [[-0.029, 0.04], [-0.029, -0.022], [0, -0.042]], [[0.029, 0.04], [0.029, -0.022], [0, -0.042]], 0x4a4c34, { thick: true });
    o.sew(on, [[-0.002, 0.03], [-0.011, 0.02], [-0.0065, 0.018], [-0.0065, -0.028]], [[0.0065, 0.03], [0.0065, 0.02], [0.0065, 0.018], [0.0065, -0.028]], red, { lift: 0.0026 });
  } else if (div === '29th') {
    const [L, R] = disc(0.031);
    // (The two halves meet in an S.)
    const S = L.map(([, y]) => [0.0145 * Math.sin((y / 0.031) * PI), y]);
    o.sew(on, L, S, 0x2f3f66, { thick: true });
    o.sew(on, S, R, 0x8a8c8c, { thick: true });
  } else if (div === '4th') {
    o.sew(on, [[0, 0.036], [-0.036, 0], [0, -0.036]], [[0, 0.036], [0.036, 0], [0, -0.036]], 0x8a8058, { thick: true });
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const c = [dx * 0.0135, dy * 0.0135];
      o.sew(on, [[c[0], c[1] + 0.0115], [c[0] - 0.0085, c[1] + 0.001], [c[0], c[1] - 0.0115]], [[c[0], c[1] + 0.0115], [c[0] + 0.0085, c[1] + 0.001], [c[0], c[1] - 0.0115]], 0x355a2c, { lift: 0.0026 });
    }
  } else {
    o.sew(on, [[-0.031, 0.031], [-0.031, -0.031]], [[0.031, 0.031], [0.031, -0.031]], 0x55543a, { thick: true });
    const bar = (x0, y0, x1, y1) => o.sew(on, [[x0, y1], [x0, y0]], [[x1, y1], [x1, y0]], red, { lift: 0.0026 });
    bar(-0.022, 0.016, 0.022, 0.0215);
    bar(-0.003, -0.025, 0.003, 0.016);
    bar(-0.018, -0.02, 0.018, -0.015);
    bar(-0.02, -0.018, -0.0145, 0.008);
    bar(0.0145, -0.018, 0.02, 0.008);
    bar(-0.018, 0.006, 0.018, 0.0105);
  }
}
// Chevrons, points up, on both sleeves (8 cm wide): 1 a private first class,
// 2 a corporal, 3 a sergeant.
function chevrons(o, n) {
  if (o.lod) return;
  for (const s of [-1, 1]) {
    const on = o.sleeveOn(s, 0.165);
    const w = 0.036;
    o.sew(on, [[-w - 0.003, -0.014], [0, 0.014], [w + 0.003, -0.014]], [[-w - 0.003, -0.026 - 0.0125 * (n - 1)], [0, -0.002 - 0.0125 * (n - 1)], [w + 0.003, -0.026 - 0.0125 * (n - 1)]], 0x23252c, { thick: true });
    for (let k = 0; k < n; k++) {
      const y = 0.0105 - k * 0.0125;
      o.sew(on, [[-w, y - 0.0265], [0, y]], [[-w, y - 0.034], [0, y - 0.0085]], 0x8c8662, { lift: 0.0026 });
      o.sew(on, [[0, y], [w, y - 0.0265]], [[0, y - 0.0085], [w, y - 0.034]], 0x8c8662, { lift: 0.0026 });
    }
  }
}

function weaponKit(o, belt, role) {
  // Ammunition on the belt for the primary weapon.
  const b = o.b;
  const lod = o.lod;
  const y = belt.y;
  if (belt.kind === 'cartridge' || belt.kind === 'BAR') {
    // M1923: five two-clip pockets each side of the buckle; M1937 BAR belt: three
    // larger two-magazine pockets each side.
    const n = belt.kind === 'BAR' ? 3 : 5;
    const pw = belt.kind === 'BAR' ? 0.078 : 0.058;
    const ph = belt.kind === 'BAR' ? 0.105 : 0.082;
    for (const s of [-1, 1]) {
      for (let i = 0; i < n; i++) {
        if (lod === 2 && i % 2) continue;
        const d = 0.062 + (pw + 0.009) * i;
        const th = -PI / 2 + (s * d) / 0.15;
        const f = o.beltFrame(th, y - 0.006, 0.005);
        pouch(b, f, { w: lod === 2 ? pw * 2 : pw, h: ph, d: 0.028, flap: 0.44, color: US.web, lod, r: 0.01, bulge: 0.006, metal: US.metal });
      }
    }
  } else {
    // Pistol belt: magazine pouches by the buckle.
    const kind = role === 'smg' ? 'thompson' : 'carbine';
    for (const s of [-1, 1]) {
      const f = o.beltFrame(-PI / 2 + s * 0.62, y - 0.004, 0.005);
      if (kind === 'thompson') magPouch(b, f, { kind: 'thompson', color: US.web, lod, metal: US.metal });
      else pouch(b, f, { w: 0.078, h: 0.11, d: 0.028, flap: 0.42, color: US.web, lod, r: 0.01, bulge: 0.006, metal: US.metal });
    }
  }
}

// The common infantry base (also recon).
function infantry(o, { recon = false } = {}) {
  const lod = o.lod;
  const b = o.b;
  const beltY = 1.07;
  o.clothes(() => {
    const jacket = recon ? o.pick(['M41', 'M41', 'M43']) : o.pick(['M41', 'M41', 'M41', 'M41', 'M43', 'shirt', 'shirt']);
    const rolled = jacket === 'shirt' && o.chance(0.6);
    o.dirt = 0.3 + 0.5 * o.r();
    const trouserC = o.shade(US.trousers, 0.06);
    o.trousers({ color: trouserC, style: 'straight', end: 0.552, blouse: 0.004, seatTop: jacket === 'shirt' ? 1.075 : 1.06, waistband: jacket === 'shirt' });
    const shirtC = o.shade(US.shirt, 0.05);
    if (jacket === 'M41') {
      const c = o.shade(US.jacketM41, 0.05, o.r() * 0.25);
      o.torso({ hem: 0.785, belt: beltY - 0.03, cinch: 0.007, blouse: 0.008, flare: 0.012, grow: 0.01, placket: true, placketTop: 1.38 }, { color: c, cell: CELL.cotton });
      o.collar('open', c, { cell: CELL.cotton, open: 1.385, lapel: 0.052, tip: [0.066, 1.435], shirt: shirtC });
      o.sleeves({ color: c, cell: CELL.cotton, cuff: 'band', bulk: 0.004 });
      // Slanted hand-warmer pocket flaps and the button flap over the zipper.
      b.material(CELL.cotton);
      for (const s of [-1, 1]) o.patch(s * 0.105, 0.94, 0.15, 0.022, { thick: 0.004, bulge: 0.002, color: c, tilt: s * -0.5 });
      o.buttons([[0.012, 1.19], [0.012, 1.28], [0.012, 1.37]], { color: 0x5c5640, r: 0.0075 });
      o.shoulderStraps({ color: c, w: 0.044, end: 'point', button: 0x5c5640 });
    } else if (jacket === 'M43') {
      const c = o.shade(US.jacketM43, 0.06, o.r() * 0.2);
      o.torso({ hem: 0.74, belt: beltY - 0.03, cinch: 0.008, blouse: 0.01, flare: 0.016, grow: 0.011, placket: true, folds: 1.2 }, { color: c, cell: CELL.cotton });
      o.collar('open', c, { cell: CELL.cotton, open: 1.4, lapel: 0.05, tip: [0.066, 1.44], shirt: shirtC });
      o.sleeves({ color: c, cell: CELL.cotton, cuff: 'band', bulk: 0.005 });
      b.material(CELL.cotton);
      for (const s of [-1, 1]) {
        o.pocket(s * 0.085, 1.4, 0.11, 0.13, { color: c, flapH: 0.045, button: 0x5a553e });
        o.pocket(s * 0.1, 0.99, 0.15, 0.17, { color: c, flapH: 0.05, button: 0x5a553e });
      }
      o.buttons([[0.01, 1.12], [0.01, 1.22], [0.01, 1.32], [0.01, 1.41]], { color: 0x5a553e });
      o.shoulderStraps({ color: c, w: 0.044, end: 'point', button: 0x5a553e });
    } else {
      // The OD wool shirt tucked into the trousers.
      o.torso({ hem: 0.99, belt: beltY - 0.03, cinch: 0.002, blouse: 0.012, flare: 0, grow: 0.006, placket: true, top: 1.49 }, { color: shirtC, cell: CELL.wool });
      o.collar('fold', shirtC, { cell: CELL.wool });
      o.sleeves({ color: shirtC, cell: CELL.wool, cuff: 'band', rolled });
      b.material(CELL.wool);
      for (const s of [-1, 1]) o.pocket(s * 0.08, 1.4, 0.11, 0.125, { color: shirtC, flapH: 0.04, button: 0x7a6a4e, flapShape: 'point' });
      o.buttons([[0.0, 1.13], [0.0, 1.21], [0.0, 1.29], [0.0, 1.37], [0.0, 1.44]], { color: 0x7a6a4e, r: 0.006 });
    }
    // Division patch on the left shoulder (1st, 4th, 29th, 90th divisions).
    if (o.chance(0.65)) {
      const div = o.pick(['1st', '29th', '4th', '90th']);
      divisionPatch(o, div);
    }
    // Rank on both sleeves: a sergeant, or by his number a private first class
    // or a corporal.
    if (o.chance(0.15)) chevrons(o, 3);
    else if (!rolled && hash1(o.variant * 5.1 + 2) < 0.4) chevrons(o, hash1(o.variant * 2.7) < 0.7 ? 1 : 2);
    // Leggings and service shoes.
    o.leggings({ color: o.shade(US.leggings, 0.06, o.r() * 0.2) });
    o.shoes({ color: o.shade(US.shoes, 0.08), sole: US.sole, suede: true, toeCap: true, rubber: true, laceTo: 4 });
  });
  // Belt.
  const role = o.role;
  const kind = role === 'mg' ? 'BAR' : role === 'rifle' || role === 'at' ? 'cartridge' : 'pistol';
  const belt = { y: beltY + 0.006, kind };
  o.belt(belt.y, kind === 'pistol' ? 0.057 : 0.07, { color: US.web, cell: CELL.webbing, thick: 0.005 });
  o.beltBuckle(belt.y, kind === 'pistol' ? 0.057 : 0.07, { w: 0.05, h: 0.045, color: US.metal, kind: 'hook' });
  weaponKit(o, belt, role);
  suspenders(o, belt.y);
  // Canteen right rear, first aid pouch front left, entrenching tool left rear, bayonet.
  canteenUS(b, o.beltFrame(0.95, belt.y - 0.065, 0.008), US, lod);
  if (o.carries('aid', true)) firstAidUS(b, o.beltFrame(-2.25, belt.y - 0.065, 0.006), US, lod);
  const haversack = !recon && o.chance(0.55);
  const tool = o.carries('spade', true);
  if (!haversack && lod < 2 && tool) shovelUS(b, o.beltFrame(2.35, belt.y - 0.065, 0.008), US, lod);
  const blade = o.chance(0.7);
  if (o.carries('knife', blade) && lod < 2) bayonet(b, o.beltFrame(2.85, belt.y - 0.06, 0.006), { len: 0.27, color: 0x3a3a2c, grip: 0x2a2a26, lod });
  let packFrame = null;
  if (haversack) {
    const f = (packFrame = backFrame(o.g, 1.44, 0.26, 0.36, 0.004));
    // The rolled M1928 pack with the entrenching tool carrier on its flap.
    backpack(b, f, { w: 0.27, h: 0.36, d: 0.12, color: o.shade(US.web, 0.05), lod, round: 0.035, straps: [-0.07, 0.07], strapColor: US.web, seed: o.variant });
    if (lod < 2 && tool) shovelUS(b, f.sub(0, -0.17, 0.125), US, lod);
  }
  // A cloth bandolier for Garand men; a fragmentation grenade on a suspender.
  if (role === 'rifle' && o.chance(0.3)) bandolier(b, o.g, US, { lod, kind: 'US', color: o.shade(0x8a8060, 0.05) });
  // A grenade on a suspender: his own, when his loadout is known.
  const gren = o.chance(0.4);
  if (o.carries('grenades', gren) && lod === 0) grenadeOn(o, -0.094, 1.31);
  if (recon && o.carries('binoculars', true)) binocularCase(b, o.beltFrame(-2.5, belt.y - 0.06, 0.008), { color: 0x4a3a28, lod });
  // (Any other man's binoculars hang on his chest; his pistol at the right hip.)
  if (!recon && o.carry?.binoculars) binocularCase(b, o.onFrame(0, 1.27, -1, 0.002), { color: 0x4a3a28, lod, g: o.g });
  if (o.carry?.pistol) holster(b, o.beltFrame(0.15, belt.y - 0.05, 0.008), { color: US.leather, lod, kind: 'US' });
  // Helmet.
  const net = recon || o.chance(0.6);
  // (What follows was added later: after the helmet's draws, so every man
  // keeps the kit he had.)
  const more = () => {
    // (Shared out by the variant's number, not drawn: the kit's own draws are
    // spent in a fixed order, and of the eight variants five carry the pack.)
    const v = o.variant;
    // The blanket (or raincoat) rolled in a horseshoe over the pack: three packs in five.
    const rolled = packFrame && (v + 1) % 3 !== 0;
    const rollC = rolled ? o.shade(0x5c563a, 0.06) : null;
    if (rolled && lod < 2) packRoll(b, packFrame, { w: 0.27, h: 0.36, d: 0.12, r: 0.045, color: rollC, cell: CELL.wool, tie: US.web, lod });
    // The gas mask in its bag at the left hip (carried ashore in Normandy,
    // and dropped by many soon after). With the pack only: without it the
    // shovel hangs there.
    if (packFrame && (v % 3 === 2 || v === 3)) slungBag(b, o.g, { theta: 2.12, y: belt.y - 0.02, w: 0.19, h: 0.24, d: 0.06, color: o.shade(0x55503a, 0.06), strap: US.web, lod, fastener: 'snap', r: 0.02 });
    // A second bandolier, and a second grenade.
    const second = role === 'rifle' && v % 4 === 1;
    const secondC = second ? o.shade(0x8a8060, 0.05) : null;
    if (second && lod < 2) bandolier(b, o.g, US, { lod, kind: 'US', color: secondC });
    if (lod === 0 && v % 2 === 0 && o.carries('grenades', true)) grenadeOn(o, 0.094, 1.32);
  };
  buildHelmet(b, 'US', US, {
    lod,
    cover: o.camo,
    net,
    band: net && o.chance(0.35),
    scrim: recon || (net && o.chance(0.15)),
    chin: o.pick(['back', 'back', 'loose', 'loose', 'loose', 'chin']),
    linerStrap: o.chance(0.3),
    seed: o.variant,
    paint: o.shade(US.helmet, 0.05),
  });
  more();
  o.weather(o.dirt);
}

function paratrooper(o) {
  const lod = o.lod;
  const b = o.b;
  o.clothes(() => {
    o.dirt = 0.4 + 0.5 * o.r();
    const jc = o.shade(US.jump, 0.05, o.r() * 0.2);
    const reinforced = o.chance(0.6);
    // M1942 jump trousers bloused over the boots, with cargo pockets.
    o.trousers({ color: jc, cell: CELL.cotton, style: 'jump', end: 0.645, blouse: 0.013, seatTop: 1.06, bulk: 0.008 });
    o.thighPockets({ color: jc, cell: CELL.cotton, metal: US.metal });
    // Knee patches of OD 7 canvas.
    if (reinforced) o.kneePatches({ color: US.reinforce, cell: CELL.duck, s0: 0.345, s1: 0.482, half: 0.8 });
    o.torso({ hem: 0.8, belt: 1.04, cinch: 0.008, blouse: 0.014, flare: 0.016, grow: 0.012, placket: true, folds: 1.3 }, { color: jc, cell: CELL.cotton });
    o.collar('fold', jc, { cell: CELL.cotton });
    o.sleeves({ color: jc, cell: CELL.cotton, cuff: 'band', bulk: 0.006, wide: 0.004 });
    // Slanted chest and hip pockets with snap flaps.
    b.material(CELL.cotton);
    for (const s of [-1, 1]) {
      o.pocket(s * 0.088, 1.405, 0.125, 0.15, { color: jc, flapH: 0.046, button: US.metal, tilt: s * 0.3, fill: 0.011 });
      o.pocket(s * 0.105, 1.005, 0.15, 0.17, { color: jc, flapH: 0.05, button: US.metal, tilt: s * 0.18, fill: 0.014 });
    }
    if (reinforced) o.elbowPatches({ color: US.reinforce });
    // Flag on the right shoulder, 101st Airborne eagle on the left.
    if (lod === 0) {
      const f = o.sleeveOn(1, 0.085);
      const bar = (x0, y0, x1, y1, c, lift, thick = false) => o.sew(f, [[x0, y1], [x0, y0]], [[x1, y1], [x1, y0]], c, { lift, thick });
      // (Printed cotton, 5 x 9 cm.)
      bar(-0.043, -0.0245, 0.043, 0.0245, 0xb8b2a2, 0.0018, true);
      for (let k = 0; k < 4; k++) bar(-0.043, 0.0208 - k * 0.0138, 0.043, 0.0245 - k * 0.0138 + 0.002, 0x93302a, 0.0028);
      bar(-0.043, -0.002, -0.007, 0.0245, 0x2a3558, 0.0036);
      for (const [x, y] of [[-0.036, 0.018], [-0.025, 0.018], [-0.014, 0.018], [-0.0305, 0.011], [-0.0195, 0.011], [-0.036, 0.004], [-0.025, 0.004], [-0.014, 0.004]]) bar(x - 0.0014, y - 0.0014, x + 0.0014, y + 0.0014, 0xb8b2a2, 0.0044);
      // The eagle's white head with its yellow beak on a black shield, the
      // "Airborne" tab over it.
      const e = o.sleeveOn(-1, 0.08);
      o.sew(e, [[-0.024, 0.026], [-0.027, 0.0], [-0.022, -0.022], [0, -0.036]], [[0.024, 0.026], [0.027, 0.0], [0.022, -0.022], [0, -0.036]], 0x17171a, { thick: true });
      o.sew(e, [[-0.008, 0.019], [-0.015, 0.011], [-0.013, 0.0], [-0.006, -0.012], [-0.002, -0.02]], [[0.007, 0.018], [0.012, 0.012], [0.012, 0.004], [0.013, -0.01], [0.004, -0.02]], 0xd2cebf, { lift: 0.0026 });
      o.sew(e, [[-0.013, 0.0075], [-0.021, 0.002], [-0.019, -0.004]], [[-0.013, 0.0075], [-0.012, 0.0015], [-0.013, -0.001]], 0xc09a38, { lift: 0.003 });
      o.sew(e, [[-0.026, 0.0375], [-0.026, 0.0285]], [[0.026, 0.0375], [0.026, 0.0285]], 0x17171a, { thick: true });
      o.sew(e, [[-0.02, 0.0348], [-0.02, 0.0312]], [[0.02, 0.0348], [0.02, 0.0312]], 0xb09040, { lift: 0.0024 });
    }
    // Corcoran jump boots: 10 in. russet leather, laced all the way up the
    // front through twelve pairs of eyelets, toe cap, rubber heel.
    o.shoes({ color: o.shade(US.jumpBoots, 0.06), sole: US.sole, high: 0.305, gloss: 0.35, laces: 12, laceColor: 0x2a1c12, toeCap: true, rubber: true });
  });
  // Pistol belt, suspenders, pouches, holster, canteen, first aid on the suspenders.
  const beltY = 1.07;
  o.belt(beltY, 0.057, { color: US.web, cell: CELL.webbing });
  o.beltBuckle(beltY, 0.057, { w: 0.05, h: 0.04, color: US.metal, kind: 'hook' });
  weaponKit(o, { y: beltY, kind: 'pistol' }, o.role === 'rifle' ? 'rifle' : 'smg');
  if (o.carries('pistol', true)) holster(b, o.beltFrame(0.15, beltY - 0.05, 0.008), { color: US.leather, lod, kind: 'US' });
  canteenUS(b, o.beltFrame(0.9, beltY - 0.06, 0.008), US, lod);
  suspenders(o, beltY);
  // (The first aid pouch tied to the left suspender.)
  if (lod < 2 && o.carries('aid', true)) firstAidUS(b, o.onFrame(-0.096, 1.375, -1, 0.001), US, lod);
  // (A paratrooper's folding shovel on the belt, a grenade on a suspender and
  // binoculars on the chest: when he carries them.)
  if (o.carry?.spade && lod < 2) shovelUS(b, o.beltFrame(2.35, beltY - 0.065, 0.008), US, lod);
  if (o.carry?.grenades && lod === 0) grenadeOn(o, 0.094, 1.32);
  if (o.carry?.binoculars) binocularCase(b, o.onFrame(0, 1.25, -1, 0.002), { color: 0x4a3a28, lod, g: o.g });
  // Musette bag on the back, the M3 knife on the right leg.
  backpack(b, backFrame(o.g, 1.38, 0.27, 0.27, 0.004), { w: 0.28, h: 0.28, d: 0.1, color: o.shade(US.web, 0.05), lod, round: 0.03, straps: [-0.07, 0.07], strapColor: US.web, seed: o.variant });
  if (o.carries('knife', true)) legKnife(o);
  // M2 helmet: net and scrim, chin cup.
  buildHelmet(b, 'M2', US, { lod, cover: o.camo, net: o.chance(0.85), scrim: o.chance(0.6), band: o.chance(0.3), chin: o.pick(['chin', 'chin', 'loose']), seed: o.variant + 50, paint: o.shade(US.helmet, 0.05) });
  o.weather(o.dirt);
}

function tanker(o) {
  const lod = o.lod;
  const b = o.b;
  o.clothes(() => {
    o.dirt = 0.25 + 0.4 * o.r();
    const coveralls = o.chance(0.4);
    // Canvas leggings over the trousers on some (laced over them, so the legs are bloused).
    const leggings = !coveralls && o.chance(0.5);
    o.info.headgear = 'tank';
    if (coveralls) {
      const c = o.shade(US.hbt, 0.06, o.r() * 0.2);
      o.trousers({ color: c, cell: CELL.hbt, style: 'straight', end: 0.82, seatTop: 1.06, bulk: 0.008 });
      o.torso({ hem: 0.785, belt: 1.04, cinch: 0.008, blouse: 0.012, flare: 0.004, grow: 0.012, placket: true }, { color: c, cell: CELL.hbt });
      o.collar('fold', c, { cell: CELL.hbt });
      o.sleeves({ color: c, cell: CELL.hbt, cuff: 'band', bulk: 0.007 });
      for (const s of [-1, 1]) o.pocket(s * 0.085, 1.4, 0.12, 0.14, { color: c, flapH: 0.042, button: 0x3a3a30 });
      o.buttons([[0, 1.12], [0, 1.22], [0, 1.32], [0, 1.42]], { color: 0x3a3a30, r: 0.007 });
    } else {
      o.trousers({ color: o.shade(US.trousers, 0.06), style: 'straight', end: leggings ? 0.552 : 0.82, blouse: leggings ? 0.004 : 0, seatTop: 1.06, waistband: true });
      const c = o.shade(US.tankJacket, 0.05, o.r() * 0.2);
      // Winter combat jacket: zipped, knit collar, cuffs and waistband.
      o.torso({ hem: 0.93, belt: 1.0, cinch: 0.0, blouse: 0.012, flare: 0, grow: 0.014, placket: true, folds: 1, loose: true }, { color: c, cell: CELL.cotton });
      b.material(CELL.knit);
      b.paint(US.knit);
      if (lod < 2) {
        o.b.part();
        // Knit waistband.
        o.belt(0.99, 0.065, { color: US.knit, cell: CELL.knit, thick: 0.012 });
      }
      o.collar('knit', US.knit, { cell: CELL.knit });
      o.sleeves({ color: c, cell: CELL.cotton, cuff: 'knit', bulk: 0.008, cuffColor: US.knit });
      // The zipper, its slide near the top.
      o.patch(0, 1.2, 0.011, 0.5, { color: 0x4e4838, cell: CELL.metal, thick: 0.005, bulge: 0.0005, edge: 0.002 });
      if (lod === 0) {
        const f = o.onFrame(0, 1.438);
        b.bones(rigidAt(f));
        b.paint(0x6a6450);
        f.box(b, 0, 0, 0.0015, 0.0085, 0.012, 0.004, { r: 0.001 });
        f.box(b, 0, -0.016, 0.0015, 0.005, 0.022, 0.0015, { r: 0.0005 });
      }
      for (const s of [-1, 1]) o.patch(s * 0.11, 1.08, 0.025, 0.15, { color: c, thick: 0.004, bulge: 0.002, tilt: s * 0.35 });
    }
    o.shoes({ color: o.shade(US.shoes, 0.08), sole: US.sole, suede: true, toeCap: true, rubber: true, laceTo: 4 });
    if (leggings) o.leggings({ color: o.shade(US.leggings, 0.06) });
  });
  // Pistol: M3 shoulder holster under the left arm, or on a pistol belt.
  // (No pistol, no holster: neither the shoulder rig nor the one on the belt.)
  const pistol = o.carries('pistol', true);
  if (o.chance(0.5) && lod < 2 && pistol) {
    o.strap(
      [
        { t: -PI * 0.86, y: 1.27 },
        { x: 0.0, y: 1.335, side: -1 },
        ...overShoulder(1, 0.1, 0.092),
        { x: 0.0, y: 1.335, side: 1 },
        { t: PI * 0.86, y: 1.27 },
      ],
      0.025,
      0.0035,
      { color: US.leather, cell: CELL.leather },
    );
    holster(b, o.beltFrame(-PI + 0.25, 1.28, 0.012), { color: US.leather, lod, kind: 'US' });
  } else {
    const beltY = 1.07;
    o.belt(beltY, 0.057, { color: US.web, cell: CELL.webbing });
    o.beltBuckle(beltY, 0.057, { w: 0.05, h: 0.04, color: US.metal, kind: 'hook' });
    if (pistol) holster(b, o.beltFrame(0.15, beltY - 0.05, 0.008), { color: US.leather, lod, kind: 'US' });
    if (o.role === 'smg') magPouch(b, o.beltFrame(-PI / 2 - 0.6, beltY - 0.004, 0.005), { kind: 'thompson', color: US.web, lod });
  }
  // (A crewman has what else he carries, and nothing by issue.)
  if (o.carry?.knife) legKnife(o);
  if (o.carry?.spade && lod < 2) shovelUS(b, o.beltFrame(2.35, 1.0, 0.008), US, lod);
  if (o.carry?.aid) firstAidUS(b, o.beltFrame(-2.25, 1.0, 0.006), US, lod);
  if (o.carry?.grenades && lod === 0) grenadeOn(o, 0.085, 1.33);
  if (o.carry?.binoculars) binocularCase(b, o.onFrame(0, 1.25, -1, 0.002), { color: 0x4a3a28, lod, g: o.g });
  buildTankHelmet(b, 'US', US, { lod, goggles: o.chance(0.75), color: o.shade(US.tankHelmet, 0.08) });
  o.weather(o.dirt);
}

registerOutfits('US', {
  infantry: { variants: 8, build: (o) => infantry(o) },
  recon: { variants: 4, build: (o) => infantry(o, { recon: true }) },
  paratrooper: { variants: 5, build: (o) => paratrooper(o) },
  tanker: { variants: 4, build: (o) => tanker(o) },
});
