// Uniforms and equipment of 1944 soldiers per army and class, and the person
// wearing them. The outfits themselves are in soldierKitUS.js, soldierKitGE.js
// and soldierKitSU.js; this module has the shared garment pieces (an Outfit
// builder with jackets, collars, pockets, buttons, trousers, footwear, belts and
// harness), the weathering, and the person parameters (face, skin, hair).
//
//   buildOutfit('GE', 'infantry', 3, 0, 'rifle') -> { b: SkinBuilder, info }
//   personParams('GE', rng); buildPerson(params, 0, info) -> SkinBuilder
//
// Variants are seeded: each (army, class, variant) always builds the same kit.
import * as THREE from 'three';
import { B, BIND, HEAD_CENTER } from './soldierRig.js';
import { settle } from './soldierStore.js';
import { SkinBuilder, torsoWeights, armWeights, legWeights, rigid, smooth01, weightsAt } from './soldierGeo.js';
import { CELL, CAMO_GREY } from './soldierMaterials.js';
import { camoCell, CAMO_BASE } from './soldierCamo.js';
import { buildTorsoGarment, buildSeat, buildSleeve, sleevePoint, buildElbowPatch, buildTrouserLeg, buildKneePatch, buildThighPocket, legDrape, trouserRows, bodySpheres, garmentPoint, garmentOffset, garmentFolds, torsoPoint, torsoNormal, torsoTheta, chainPoint, armChain, legChain, interpRows, frontness, backness, hash1, noise3, lerp, TORSO_ROWS } from './soldierBody.js';
import { buildBoot, buildLegging, buildGaiter, buildPuttee } from './soldierFeet.js';
import { buildHead, buildNeck, buildHand, buildForearm, personKind } from './soldierHead.js';
import { Frame, torsoFrame, torsoBand, torsoStrap, overShoulder, drawnIn, layOver, overAt, rigidAt, pouch, buckle, button, wireBuckle, starDecal } from './soldierGear.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;
export { PI, V };

export function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// The outfit builder: one SkinBuilder for the whole kit (cloth, leather and
// steel share the soldier material), plus what the person under it needs to
// know (headgear, rolled sleeves, gloves).
export class Outfit {
  constructor(faction, cls, variant, lod, role, rng) {
    this.faction = faction;
    this.cls = cls;
    this.variant = variant;
    this.lod = lod;
    this.role = role;
    this.rng = rng;
    this.b = new SkinBuilder(1, true);
    this.b.lowPoly = lod === 2;
    this.b.lod = lod;
    this.g = null;
    this.info = { headgear: 'helmet', rolled: 0, gloves: null, faction, cls, variant };
    this.dirt = 0.4;
    // A camouflage print the whole uniform is made in (its material cell:
    // soldierCamo.js), or null for the army's own issue.
    this.camo = null;
    // What he carries beside his main weapon, when it is known (carryOf): the
    // grenades, holster, binocular case and knife on him are then those he
    // has. null: not known (a model looked at on its own), and the kit decides.
    this.carry = null;
  }
  // Does he carry `what` ('grenades' | 'pistol' | 'binoculars' | 'knife' |
  // 'spade' | 'aid')?
  // otherwise: the kit's own answer (its draw, or what the class is issued),
  // used when his loadout is not known.
  carries(what, otherwise) {
    return this.carry ? !!this.carry[what] : otherwise;
  }
  // The color and cloth of a garment as this man wears it: the kit's own, or
  // his camouflage print when he has one and the piece is of cloth (not
  // knit, leather or webbing).
  cloth(color, cell) {
    if (this.camo === null) return { color, cell };
    const c = cell ?? this.b.cell;
    const garment = c === CELL.wool || c === CELL.cotton || c === CELL.hbt || c === CELL.duck || c === CELL.splinter || c === CELL.waterCamo || c === CELL.amoeba || c >= CAMO_BASE;
    return garment ? { color: CAMO_GREY, cell: this.camo } : { color, cell };
  }
  r() {
    this.draws = (this.draws || 0) + 1;
    return this.rng();
  }
  chance(p) {
    return this.r() < p;
  }
  pick(list) {
    return list[Math.floor(this.r() * list.length) % list.length];
  }
  // Uniform colors vary from issue to issue and fade in the sun: a small
  // random shift of a color (sRGB hex) -> THREE.Color.
  shade(hex, amount = 0.05, fade = 0) {
    const c = new THREE.Color(hex);
    const k = 1 + (this.r() - 0.5) * 2 * amount;
    c.multiplyScalar(k);
    // Faded cloth: greyer and a little lighter (a mid grey, so it doesn't wash out).
    if (fade) c.lerp(new THREE.Color(0.3, 0.29, 0.26), fade);
    return c;
  }

  // The clothes: what every man of his army, class and variant wears, whatever
  // his weapon and whatever he carries. fn builds them, and returns what the
  // rest of the kit needs to know of them. It must not ask for either (role,
  // carry). They are built once: the next man of the same kind gets the same
  // points, already dirtied, shaded by the body and by each other, and only
  // the gear put on over them is new (finish).
  clothes(fn) {
    if (!this.bakes) return fn();
    const b = this.b;
    const kept = CLOTHES.get(this.key);
    if (!kept) {
      const value = fn();
      settle(b, b.count);
      const state = {};
      for (const k of CLOTHES_STATE) state[k] = this[k];
      // (What is put on over them is noted on the garment: these are the notes so far.)
      if (this.g) state.g = { ...this.g, over: this.g.over?.slice() };
      const { cell, gloss, weights, primId } = b;
      this.under = { n: b.count, ni: b.ni, split: [], value, state, info: { ...this.info }, b: { cell, gloss, weights, primId, color: b.color.clone(), noShadow: new Set(b.noShadow), under: new Set(b.under) } };
      return value;
    }
    this.under = kept;
    b.take(kept);
    whole(kept.col, b.col);
    Object.assign(this, kept.state);
    if (this.g) this.g = { ...this.g, over: this.g.over?.slice() };
    Object.assign(this.info, kept.info);
    Object.assign(b, kept.b, { color: kept.b.color.clone(), noShadow: new Set(kept.b.noShadow), under: new Set(kept.b.under) });
    // (The draws they took, so that what follows draws what it always did.)
    for (let i = 0; i < this.draws; i++) this.rng();
    return kept.value;
  }

  // ---- torso piece -------------------------------------------------------
  // g: garment cut (see garmentOffset): hem, belt, cinch, blouse, flare, grow,
  // folds, seed, top / neckline. color, cell. colorFn(x, y, z, c) optional.
  torso(g, { color, cell = CELL.wool, colorFn = null }) {
    const b = this.b;
    ({ color, cell } = this.cloth(color, cell));
    // (folded: the cloth's folds are in the mesh at full detail; what is sewn
    // or strapped onto it follows them, or they come through it.)
    this.g = { seed: this.variant * 7 + 1, legs: this.legCut, folded: this.lod === 0, ...g, cell };
    b.material(cell);
    b.paint(color);
    if (colorFn) this.g.colorFn = colorFn;
    buildTorsoGarment(b, this.g, this.lod);
    return this.g;
  }

  // Trousers: seat and legs. end: where the legs stop (distance along the leg
  // from the hip joint: ~0.84 at the ankle, ~0.5 inside tall boots).
  // blouse: how far they billow where they are gathered in at `tuck`: over the
  // top edge of leggings or gaiters, or (into) down inside a tall boot.
  trousers({ color, cell = CELL.wool, style = 'straight', end = 0.84, blouse = 0, tuck = end - 0.03, into = false, seatTop = 1.06, waistband = false, bulk = 0.004, folds = 1, fly = true }) {
    const b = this.b;
    ({ color, cell } = this.cloth(color, cell));
    b.material(cell);
    b.paint(color);
    const cut = { end, style, blouse, tuck, folds, seed: this.variant };
    const drape = this.lod === 0 && folds ? { [-1]: legDrape(-1, cut), 1: legDrape(1, cut) } : null;
    buildSeat(b, { top: seatTop, lod: this.lod, waistband, bulk, style, drape, fly });
    for (const s of [-1, 1]) buildTrouserLeg(b, s, { lod: this.lod, bulk, into, ...cut });
    // A tunic or jacket skirt built after this hangs clear of these legs.
    this.legCut = trouserRows(bulk, style);
    this.legs = { bulk, style, drape };
  }

  // Patches sewn over the knees, on the trousers as cut.
  kneePatches({ color, cell, ...shape } = {}) {
    if (this.lod > 0) return;
    this.b.material(cell);
    this.b.paint(color);
    const { bulk, style, drape } = this.legs;
    for (const s of [-1, 1]) buildKneePatch(this.b, s, { bulk, style, drape: drape && drape[s] }, shape);
  }

  // Cargo pockets on the thighs, of the trousers' own cloth.
  thighPockets({ color, cell, metal, fill } = {}) {
    if (this.lod === 2) return;
    ({ color, cell } = this.cloth(color, cell));
    const { bulk, style, drape } = this.legs;
    for (const s of [-1, 1]) {
      this.b.material(cell);
      this.b.paint(color);
      buildThighPocket(this.b, s, { bulk, style, drape: drape && drape[s] }, { lod: this.lod, metal, fill });
    }
  }

  // Sleeves, both sides.
  sleeves({ color, cell = CELL.wool, cuff = 'band', bulk = 0, rolled = 0, cuffColor = null, wide = 0 }) {
    const b = this.b;
    ({ color, cell } = this.cloth(color, cell));
    b.material(cell);
    b.paint(color);
    // (Rolled: to just under the elbow, two or three turns of the cuff.)
    const end = rolled ? 0.352 + 0.02 * this.r() : 0.555;
    for (const s of [-1, 1]) buildSleeve(b, s, { lod: this.lod, bulk, cuff, end, roll: rolled ? 0.009 : 0, seed: this.variant * 3 + s, cuffColor, wide, ownView: this.ownView });
    if (rolled) this.info.rolled = end;
    this.sleeveCut = { bulk, wide };
  }

  // Canvas patches sewn over the elbows (field reinforcement), on the sleeves as cut.
  elbowPatches({ color, cell = CELL.duck } = {}) {
    if (this.lod > 0 || this.info.rolled) return;
    const b = this.b;
    b.material(cell);
    b.paint(color);
    for (const s of [-1, 1]) buildElbowPatch(b, s, this.sleeveCut || {});
  }

  // ---- collars -----------------------------------------------------------
  // A collar has two parts: the stand, a band sewn to the neckline of the
  // garment and leaning in to the neck (40 cm round, ~6.4 cm in radius), and
  // the fall, folded over the stand's top edge and lying on the shoulders,
  // with its points at the front.
  //   kind: 'stand' (Soviet M43: no fall, closed by two buttons, the white
  // liner showing above it), 'standFall' (German, closed at the throat),
  // 'fold' (shirt style: longer points, open at the throat), 'open' (a jacket
  // worn open: the fall and, below its notch, the lapels, the shirt between
  // them), 'knit' (rib-knit band).
  // opts: tip [x, y]: where the points lie on the chest; gap: half the opening
  // at the throat, as an angle round the neck; open (kind 'open'): where the
  // lapels part, as a height; lapel: how wide the lapels are (m); shirt: the
  // color of the shirt in the opening; tie: of a necktie.
  //   Angles round the neck: 0 in front, + to the soldier's right, PI behind.
  collar(kind, color, { cell = null, tip = [0.041, 1.45], gap = 0.1, open = 1.36, lapel = 0.06, shirt = null, tie = null, wide = 0, liner = null } = {}) {
    const b = this.b;
    const lod = this.lod;
    const g = this.g || {};
    ({ color, cell } = this.cloth(color, cell));
    if (cell !== null) b.material(cell);
    b.paint(color);
    b.bones(torsoWeights);
    // (Far off, a band is enough.)
    const seg = [26, 12, 6][lod];
    const thetaOf = (a) => Math.atan2(-Math.cos(a), Math.sin(a));
    const wrap = (a) => a - 2 * PI * Math.round(a / (2 * PI));
    const upright = kind === 'stand' || kind === 'knit';
    if (kind === 'open') gap = Math.max(gap, 0.62);
    // Where the collar is sewn on, and the stand's top edge.
    // (Inside the garment's own top edge, wherever that is cut.)
    const seam = (a, o, up = 0) => garmentPoint(g, thetaOf(a), Math.min((g.top ?? 1.505) - 0.008, upright ? 1.4945 - 0.006 * Math.cos(a) + 0.002 * Math.sin(a) ** 2 : 1.49 - 0.014 * Math.cos(a)) + up, o, 0.0005);
    const top = (a, o, off = 0) => {
      const c = Math.cos(a),
        sn = Math.sin(a);
      const y = upright ? 1.53 - 0.016 * c : 1.525 - 0.0205 * c;
      const zf = upright ? 0.078 : 0.077;
      const r = (c > 0 ? zf : upright ? 0.069 : 0.074) + off;
      return o.set(sn * ((upright ? 0.071 : 0.0705) + off), y, 0.024 - c * r);
    };
    const as = (g0, n = seg) => {
      const us = [];
      for (let i = 0; i <= n; i++) us.push(g0 + ((2 * PI - 2 * g0) * i) / n);
      return us;
    };
    const p = new THREE.Vector3(),
      q = new THREE.Vector3(),
      n = new THREE.Vector3();
    // The stand: outside, over the top edge (the thickness of the cloth), and
    // down inside against the neck.
    const stand = (g0, off, y1 = 1) => {
      b.part();
      b.grid(
        as(g0),
        lod === 2 ? [0, 1] : upright ? [0, 0.12, 0.5, 0.92, 1, 1.1, 1.6] : [0, 0.12, 0.45, 0.8],
        (a, v, o) => {
          // (Deeper at a distance, where the garment's edge is cut coarser.)
          seam(a, p, lod ? -0.022 : -0.006);
          top(a, q, off);
          if (v <= 1) {
            o.copy(p).lerp(q, v * y1);
            // (Standing up before it leans in.)
            const belly = (upright ? 0.007 : 0.004) * Math.sin(v * PI) + (v > 0.1 && v < 0.95 ? 0.001 : 0);
            o.x += Math.sin(a) * belly;
            o.z -= Math.cos(a) * belly;
          } else {
            o.copy(q);
            const d = v < 1.2 ? 0.0024 : 0.005;
            o.x -= Math.sin(a) * d;
            o.z += Math.cos(a) * d;
            o.y -= v < 1.2 ? 0.0006 : 0.022;
          }
        },
        { center: V(0, 1.45, 0.021), normal: (pt, t) => t.set(pt.x, 0.02, pt.z - 0.02), shade: (i, j) => (j === 0 || (upright && i === 0) ? 0.6 : j === 6 ? 0.45 : j === 5 ? 0.8 : 1) },
      );
    };
    // The fall's outer edge: from the point on the chest up over the shoulder
    // and round behind.
    const tipT = torsoTheta(tip[0], tip[1], -1);
    const edgeY = (t) => (t < PI / 2 ? lerp(tip[1], 1.4955 - wide * 0.4, smooth01(gap, PI / 2, t) ** 0.7) : lerp(1.4955 - wide * 0.4, 1.4905 - wide, smooth01(PI / 2, PI, t)));
    const fallAt = (a, v, lift, o) => {
      a = wrap(a);
      if (v < 0) {
        // Inside the fold: down between the stand and the neck.
        top(a, o, -0.003);
        o.y -= v < -0.5 ? 0.014 : 0.0005;
        return o;
      }
      const t = Math.abs(a),
        s = a < 0 ? -1 : 1;
      const d0 = Math.atan2(-Math.cos(gap), Math.sin(gap));
      let th = Math.atan2(-Math.cos(t), Math.sin(t)) + (tipT - d0) * (1 - smooth01(gap, 1.5, t));
      if (s < 0) th = PI - th;
      garmentPoint(g, th, edgeY(t), q, 0.0045);
      top(a, p, 0.0005);
      p.y += 0.002;
      const e = Math.pow(v, 0.9);
      o.copy(p).lerp(q, e);
      // Rolled over at the fold, then lying on the shoulders.
      n.set(Math.sin(a), 0.75, -Math.cos(a)).normalize();
      o.addScaledVector(n, 0.0075 * Math.sin(PI * Math.min(1, v)) ** 0.8 + lift);
      // (Never inside the garment.)
      const y = Math.min(o.y, 1.5);
      garmentPoint(g, Math.atan2(o.z - 0.012, o.x), y, q, 0.004 + lift);
      const r0 = Math.hypot(o.x, o.z - 0.012),
        r1 = Math.hypot(q.x, q.z - 0.012);
      if (o.y < 1.5 && r0 < r1) {
        o.x *= r1 / r0;
        o.z = 0.012 + ((o.z - 0.012) * r1) / r0;
      }
      return o;
    };
    this.fallAt = fallAt;
    this.fallGap = gap;
    const fall = () => {
      b.part();
      const us = as(gap);
      // (The front edges and the outer edge turn down: the cloth's thickness.)
      const N = us.length - 1;
      const cols = lod ? us : [us[0], us[0] + 0.03, ...us.slice(1, N), us[N] - 0.03, us[N]];
      const last = cols.length - 1;
      b.grid(
        cols,
        lod ? [-0.2, 0, 0.5, 1] : [-1, -0.2, 0, 0.14, 0.45, 0.8, 0.97, 1],
        (a, v, o, i) => {
          fallAt(a, v, 0, o);
          if (!lod && (i === 0 || i === last || v === 1)) o.addScaledVector(n.set(Math.sin(a), 0.6, -Math.cos(a)).normalize(), -0.0036);
        },
        { center: V(0, 1.42, 0.02), normal: (pt, t) => t.set(pt.x, 0.05, pt.z - 0.02), shade: (i, j) => (!lod && (i === 0 || i === last || j === 7) ? 0.55 : j === 6 ? 0.93 : j === 0 ? 0.5 : 1) },
      );
    };
    if (upright) {
      stand(kind === 'knit' ? 0.02 : 0, 0);
      if (lod === 0 && kind === 'stand') {
        // Its two small buttons.
        b.material(CELL.metal);
        b.paint(0x7a7250);
        for (const v of [0.3, 0.76]) {
          seam(-0.06, p, -0.004);
          top(-0.06, q);
          p.lerp(q, v);
          p.z -= 0.0065 * Math.sin(v * PI) + 0.001;
          b.part(false);
          button(b, new Frame(p.clone(), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), PI).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -0.6))), 0, 0, 0, 0.0052, { h: 0.0032, seg: 8 });
        }
        if (cell !== null) b.material(cell);
        b.paint(color);
      }
      if (lod === 0 && kind === 'stand') {
        // The strip of white cotton basted inside it, a couple of millimetres
        // of it showing: changed every day, in the field when there was time.
        b.material(CELL.cotton);
        b.paint(liner ?? 0xb9b4a2);
        b.part(false);
        b.grid(as(0.05), [0, 1], (a, v, o) => (top(a, o, -0.0034), (o.y += 0.0024 - 0.012 * v)), { normal: (pt, t) => t.set(pt.x, 0, pt.z - 0.02) });
        b.grid(as(0.05), [0, 1], (a, v, o) => (top(a, o, -0.0028 - 0.0014 * v), (o.y += 0.0024)), { normal: (pt, t) => t.set(0, 1, 0) });
        if (cell !== null) b.material(cell);
        b.paint(color);
      }
      return;
    }
    if (kind === 'open' && lod < 2) this._lapels(color, cell, { open, lapel, shirt, tie, gap });
    // (Hooked shut under a closed collar.)
    stand(kind === 'standFall' ? 0.012 : gap + 0.05, 0);
    if (lod < 2) fall();
    b.bones(torsoWeights);
  }

  // The front of a jacket worn open: its lapels folded back on the chest, and
  // in the opening the shirt with its own collar (and tie).
  _lapels(color, cell, { open, lapel, shirt, tie }) {
    const b = this.b;
    const lod = this.lod;
    const g = this.g;
    const topY = 1.482;
    // The fold of the lapel at a height: from the middle of the chest out to the neck.
    const foldX = (v) => 0.004 + 0.05 * Math.pow(v, 1.15);
    // (Over the jacket's own folds.)
    const on = (x, y, lift, o) => {
      const th = torsoTheta(x, y, -1);
      return garmentPoint(g, th, y, o, lift + 0.0045 + (g.folded ? Math.max(0, garmentFolds(g, th, y)) : 0));
    };
    b.part();
    b.material(shirt === null ? cell : CELL.wool);
    if (shirt !== null) b.paint(shirt);
    // The shirt front.
    b.grid([-1, -0.5, -0.08, 0.08, 0.5, 1], lod ? [0, 0.5, 1] : [0, 0.2, 0.45, 0.7, 0.85, 1], (u, v, o) => on(u * (foldX(v) + 0.006), lerp(open, topY, v), 0.0012 + (Math.abs(u) < 0.1 ? 0.0016 : 0), o), { normal: (pt, t) => t.set(pt.x * 0.4, 0.1, -1) });
    if (!lod) {
      // Its collar: two points lying in the opening.
      for (const s of [-1, 1]) {
        b.part();
        const L = [[0.004, 1.476], [0.012, 1.462], [0.029, 1.434], [0.0305, 1.4325]],
          R = [[0.05, 1.487], [0.052, 1.474], [0.05, 1.45], [0.049, 1.4485]];
        b.grid([0, 0.05, 0.5, 1], [0, 1, 2, 3], (u, j, o, i) => on(s * lerp(L[j][0], R[j][0], u), lerp(L[j][1], R[j][1], u), i === 0 || j === 3 ? 0.002 : 0.006, o), { normal: (pt, t) => t.set(pt.x * 0.4, 0.2, -1), shade: (i, j) => (i === 0 || j === 3 ? 0.55 : 1) });
      }
      if (tie !== null) {
        b.paint(tie);
        b.material(CELL.cotton);
        b.part();
        b.grid([-1, 0, 1], [0, 1, 2, 3, 4], (u, j, o) => on(u * [0.011, 0.0085, 0.006, 0.013, 0.019][j], [1.478, 1.462, 1.455, 1.42, open][j], [0.006, 0.0075, 0.005, 0.0055, 0.003][j] - 0.003 * Math.abs(u), o), { normal: (pt, t) => t.set(0, 0.1, -1), shade: (i, j) => (j === 2 ? 0.6 : 1) });
      } else {
        b.material(CELL.paint, 0.2);
        b.paint(0x4a3f2e);
        const y = lerp(open, topY, 0.42);
        const f = torsoFrame(g, torsoTheta(0.0005, y, -1), y, 0.003, { plumb: false });
        button(b, f, 0, 0, 0, 0.0056, { seg: 7 });
      }
    }
    b.paint(color);
    if (cell !== null) b.material(cell);
    // The lapels: from the point where they part up to the notch under the collar.
    for (const s of [-1, 1]) {
      b.part();
      const rows = lod ? [0, 0.5, 0.86, 1] : [0, 0.12, 0.35, 0.6, 0.82, 0.88, 0.94, 1];
      const out = (v) => lapel * (v < 0.86 ? 0.1 + 0.9 * Math.pow(v / 0.86, 0.8) : lerp(0.92, 0.55, (v - 0.86) / 0.14));
      const last = rows.length - 1;
      b.grid(
        lod ? [0, 1] : [0, 0.12, 0.5, 0.94, 1],
        rows,
        (u, v, o, i, j) => {
          const x = foldX(v) + u * out(v),
            y = lerp(open - 0.004, topY, v) - u * out(v) * 0.42;
          const edge = !lod && (i === 4 || j === last);
          on(s * x, y, edge ? 0.0015 : 0.005 + 0.004 * Math.sin(u * 2.6 + 0.4) * (0.4 + 0.6 * v), o);
        },
        { normal: (pt, t) => t.set(pt.x * 0.6, 0.15, -1), shade: (i, j) => (!lod && (i === 4 || j === last) ? 0.55 : i === 0 ? 0.85 : 1) },
      );
    }
  }

  // Flat cloth or thread sewn on (insignia): a shape given by its left and
  // right outlines, rows of [x, y] from the top down in metres, laid on a
  // surface by `on(x, y, lift, out)` (chestOn, sleeveOn, collarOn), in pieces
  // of about a centimetre, so that it bends with what it is on (n: how many
  // across, when that is not enough or too many). Nearest view only.
  sew(on, L, R, color, { cell = CELL.duck, lift = 0.0018, n = 0, thick = false } = {}) {
    if (this.lod > 0) return;
    const b = this.b;
    b.material(cell);
    b.paint(color);
    b.part(thick);
    const wide = Math.max(...L.map((l, j) => Math.abs(R[j][0] - l[0])));
    n ||= Math.max(1, Math.ceil(wide / 0.0125));
    const us = [];
    for (let i = 0; i <= n; i++) us.push(i / n);
    const vs = [];
    for (let j = 0; j < L.length - 1; j++) {
      const m = Math.max(1, Math.ceil(Math.max(Math.abs(L[j][1] - L[j + 1][1]), Math.abs(R[j][1] - R[j + 1][1])) / 0.016));
      for (let k = 0; k < m; k++) vs.push(j + k / m);
    }
    vs.push(L.length - 1);
    const at = (M, v, k) => {
      const j = Math.min(M.length - 2, Math.floor(v));
      return lerp(M[j][k], M[j + 1][k], v - j);
    };
    const c = new THREE.Vector3(),
      d = new THREE.Vector3();
    const x = (L[0][0] + R[0][0]) / 2,
      y = (L[0][1] + R[L.length - 1][1]) / 2;
    const face = on(x, y, 0.02, d).sub(on(x, y, 0, c));
    b.grid(us, vs, (u, v, o) => on(lerp(at(L, v, 0), at(R, v, 0), u), lerp(at(L, v, 1), at(R, v, 1), u), lift, o), { normal: (pt, t) => t.copy(face) });
  }
  // (Across the chest from the middle at x0, y0, which side of him: x0 > 0 his right.)
  chestOn(x0, y0, tilt = 0) {
    const g = this.g;
    this.b.bones(torsoWeights);
    const ct = Math.cos(tilt),
      st = Math.sin(tilt);
    return (x, y, lift, o) => {
      // (x to the right as one looks at him: his left.)
      const X = x0 - (x * ct - y * st),
        Y = y0 + x * st + y * ct;
      const th = torsoTheta(X, Y, -1);
      return garmentPoint(g, th, Y, o, lift + overAt(g, th, Y) + (g.folded ? 0.9 * garmentFolds(g, th, Y) : 0));
    };
  }
  sleeveOn(side, s) {
    this.b.bones(armWeights(side));
    return (x, y, lift, o) => sleevePoint(side, s - y, x, lift + 0.0006, o, this.sleeveCut || {});
  }
  // On the collar's fall: x from its front edge outward, y up from the middle
  // of that edge (m), measured along the cloth. side: 1 his right.
  collarOn(side) {
    this.b.bones(torsoWeights);
    const { fallAt, fallGap: gap } = this;
    const p = new THREE.Vector3(),
      q = new THREE.Vector3();
    const deep = fallAt(side * gap, 0.1, 0, p).distanceTo(fallAt(side * gap, 0.95, 0, q)) / 0.85;
    // (The fall fans out toward its edge: how many metres an angle is there.)
    const span = [0, 0.25, 0.5, 0.75, 1].map((v) => fallAt(side * (gap + 0.05), v, 0, p).distanceTo(fallAt(side * (gap + 0.45), v, 0, q)) / 0.4);
    return (x, y, lift, o) => {
      const v = Math.min(0.985, Math.max(0.03, 0.54 - y / deep));
      const i = Math.min(3, Math.floor(v * 4));
      return fallAt(side * (gap + x / lerp(span[i], span[i + 1], v * 4 - i)), v, lift, o);
    };
  }

  // Height of the top of the shoulder (garment surface) at x, and the point.
  shoulderTop(x, out = new THREE.Vector3(), lift = 0) {
    const g = this.g || {};
    let yBest = 1.505,
      above = 0;
    for (let y = 1.505; y >= 1.43; y -= 0.0025) {
      const [, a] = interpRows(TORSO_ROWS, y);
      const w = a + garmentOffset(g, 0, y);
      if (w >= Math.abs(x)) {
        // (Between this height and the last: in steps, one layer of a shoulder
        // strap came up through the next.)
        yBest = above ? y + (0.0025 * (w - Math.abs(x))) / (w - above) : y;
        break;
      }
      above = w;
    }
    const [, , zf, zb] = interpRows(TORSO_ROWS, yBest);
    return out.set(x, yBest + lift, (zf + zb) / 2);
  }

  // ---- patches on the torso: pockets, flaps, plates ----------------------
  // A piece of cloth on the garment at (x, y) (x across the front or back),
  // w x h, standing `thick` off it with a bulge in the middle (sag: the bulge
  // sits low, as in a pocket with something in it). Its edges are sewn down
  // all round, or (free) only along the top, the others standing off like a
  // flap's. hem(s): how far its lower edge comes down at s (-0.5 .. 0.5 across),
  // as a share of h (1 = all the way).
  // side: -1 front, 1 back. Returns the frame at its center.
  patch(x, y, w, h, { side = -1, thick = 0.003, bulge = 0.004, sag = 0, color = null, cell = null, edge = 0.004, hem = null, free = false, tilt = 0, lod = this.lod, castShadow = true } = {}) {
    const b = this.b;
    if (lod === 2) return null;
    // (A pocket or panel of the garment is of its cloth.)
    if (color !== null || cell !== null) ({ color, cell } = this.cloth(color, cell));
    if (color !== null) b.paint(color);
    if (cell !== null) b.material(cell);
    b.bones(torsoWeights);
    b.part(castShadow);
    const g = this.g;
    const th0 = torsoTheta(x, y, side);
    // Circumferential scale at y: meters per radian.
    const a = torsoPoint(th0 + 0.01, y, new THREE.Vector3()),
      c = torsoPoint(th0 - 0.01, y, new THREE.Vector3());
    const mpr = a.distanceTo(c) / 0.02;
    const cuts = (len) => {
      const e = Math.min(0.3, edge / len);
      if (lod) return [-0.5, -0.5 + e, 0.5 - e, 0.5];
      const out = [-0.5, -0.5 + e];
      const n = Math.max(1, Math.round(len / 0.03));
      for (let i = 1; i < n; i++) out.push(-0.5 + e + ((1 - 2 * e) * i) / n);
      out.push(0.5 - e, 0.5);
      return out;
    };
    const ss = cuts(w),
      ts = cuts(h);
    const ct = Math.cos(tilt),
      st = Math.sin(tilt);
    const nS = ss.length - 1,
      nT = ts.length - 1;
    const at = (s, t, o, lift) => {
      const sx = s * w,
        ty = t > 0 || !hem ? t * h : h * (0.5 - (0.5 - t) * hem(s));
      const rx = sx * ct - ty * st,
        ry = sx * st + ty * ct;
      const th = th0 + (side < 0 ? -rx : rx) / mpr;
      // (Sewn to the cloth: it rides the cloth's folds, a little flatter.)
      garmentPoint(g || {}, th, y + ry, o, lift + (g?.folded && lod === 0 ? 0.85 * garmentFolds(g, th, y + ry) : 0));
      return th;
    };
    const full = (s, t) => {
      const u = Math.min(1, Math.max(-1, 2 * t));
      const v = sag ? Math.max(0, 1 - ((u + 0.35 * sag) / (u > -0.35 * sag ? 1 + 0.35 * sag : 1 - 0.35 * sag)) ** 2) : 1 - u ** 4;
      return thick + bulge * (1 - (2 * s) ** 4) * v;
    };
    b.grid(
      ss,
      ts,
      (s, t, o, i, j) => {
        const rim = i === 0 || i === nS || j === 0 || j === nT;
        const sewn = !free || j === nT;
        at(s, t, o, rim ? (sewn ? -0.0015 : thick * 0.35) : full(s, t));
      },
      {
        normal: (p) => torsoNormal(Math.atan2(p.z - 0.01, p.x), p.y),
        // (Its edge lies in the shadow of its own thickness, the doubled cloth
        // inside it is rubbed a little paler.)
        shade: lod ? null : (i, j) => (i === 0 || i === nS || j === 0 || j === nT ? (free ? 0.42 : 0.55) : i === 1 || i === nS - 1 || j === 1 || j === nT - 1 ? 1.07 : 1),
      },
    );
    // What is put on next goes over it.
    const o = new THREE.Vector3();
    for (let i = 0; i <= 10; i++)
      for (let j = 0; j <= 12; j++) {
        const s = i / 10 - 0.5,
          t = j / 12 - 0.5;
        layOver(g, at(s, t, o, 0), o.y, full(s * 0.96, t * 0.96));
      }
    return torsoFrame(g, th0, y, thick + bulge);
  }

  // A patch pocket with a buttoned flap (German M40 pleated pockets, US M1943
  // jacket, Soviet officer pockets). flapShape: 'straight' (corners rounded) |
  // 'scallop' (the German M36/M40 flap: a point in the middle between two
  // hollows) | 'point' (drawn down to the middle). pleat: a box pleat down the
  // middle. fill: how much is in it (m of bulge; the pockets of one man differ).
  pocket(x, y, w, h, { side = -1, color, flapH = 0.045, flapShape = 'straight', button: hasButton = null, buttonColor = 0x4a4a42, pleat = false, tilt = 0, fill = 0.007 } = {}) {
    if (this.lod === 2) return;
    // (Of the garment's cloth, whatever was built last: a pocket's own button
    // is metal, and the next pocket was made of it.)
    const cell = this.g?.cell ?? this.b.cell;
    const bulge = fill * (0.5 + 0.9 * hash1(this.variant * 3.3 + x * 91 + y * 17));
    const corner = (s) => (Math.abs(s) > 0.47 ? 0.94 : 1);
    this.patch(x, y - h / 2, w, h, { side, thick: 0.0032, bulge, sag: 1, color, cell, tilt, hem: corner });
    if (pleat && this.lod === 0) this.patch(x, y - h / 2, 0.026, h * 0.985, { side, thick: 0.0058, bulge, sag: 1, color, cell, tilt, edge: 0.0025 });
    if (!flapH) return;
    const hem =
      flapShape === 'point'
        ? (s) => 1 - 0.34 * Math.abs(s * 2)
        : flapShape === 'scallop'
          ? (s) => 0.9 + 0.1 * Math.cos(s * 2 * PI * 1.5) - (Math.abs(s) > 0.47 ? 0.08 : 0)
          : (s) => (Math.abs(s) > 0.47 ? 0.84 : 1);
    // (On a slanted pocket the flap goes with the slant.)
    const up = h / 2 - flapH / 2 + 0.004;
    const fx = x - side * up * Math.sin(tilt),
      fy = y - h / 2 + up * Math.cos(tilt);
    const over = bulge * 0.6 + (pleat ? 0.002 : 0);
    const f = this.patch(fx, fy, w + 0.007, flapH, { side, thick: 0.0068 + over * 0.7, bulge: 0.0035, color, cell, hem, free: true, tilt });
    if (hasButton !== null && f) {
      const b = this.b;
      b.material(CELL.metal);
      b.paint(hasButton === true ? buttonColor : hasButton);
      b.bones(rigidAt(f));
      b.part(false);
      if (this.lod) f.box(b, 0, -flapH * 0.24, 0.002, 0.012, 0.012, 0.003, { r: 0.0003, seg: [4, 3] });
      else button(b, f, 0, -flapH * (flapShape === 'straight' ? 0.18 : 0.26), over * 0.2 + 0.0002, 0.0078, { h: 0.0036, seg: 9 });
    }
  }

  // Buttons down the front (or anywhere): list of [x, y] at the garment front.
  buttons(list, { color = 0x45443a, r = 0.0085, side = -1, out = 0.0035, cell = CELL.metal } = {}) {
    if (this.lod === 2) return;
    const b = this.b;
    b.material(cell);
    b.paint(color);
    for (const [x, y] of list) {
      const th = torsoTheta(x, y, side);
      const f = torsoFrame(this.g, th, y, out + (this.g?.folded ? 0.9 * garmentFolds(this.g, th, y) : 0), { plumb: false });
      b.bones(rigidAt(f));
      // (Casting none of its own: round so small a thing it would be a blot.)
      b.part(false);
      if (this.lod === 1) f.box(b, 0, 0, 0, r * 1.8, r * 1.8, 0.004, { r: 0.0004, seg: [4, 3] });
      else button(b, f, 0, 0, -0.0005, r, { h: 0.004, seg: 9 });
    }
  }

  // Shoulder straps or boards from the sleeve seam in to the collar, buttoned
  // at that end. end: its shape there, 'round' | 'point' | 'board' (the Soviet
  // board: cut off square with its corners taken off). piping: the color of
  // the edge; bars: narrow stripes across it (a corporal's), that many in
  // barColor; board: stiff, lying flatter.
  shoulderStraps({ color, piping = null, w = 0.045, thick = 0.004, button: buttonColor = 0x55554c, board = false, end = board ? 'board' : 'round', bars = 0, barColor = 0x8a2030, cell = null, x0 = 0.166, x1 = 0.091 } = {}) {
    if (this.lod === 2) return;
    const b = this.b;
    const lod = this.lod;
    const len = x0 - x1;
    const p = new THREE.Vector3();
    // How wide it is u of the way in (0 the sleeve seam, 1 the collar).
    const half = (u, W) => {
      const q = u * len,
        left = len - q;
      if (end === 'board') return (W / 2) * (left < 0.016 ? lerp(0.52, 1, Math.max(0, left) / 0.016) : 1);
      const R = W / 2;
      const nar = lerp(1, 0.86, u);
      if (end === 'point') return R * nar * Math.min(1, left / 0.02 + 0.02);
      return left < R ? R * nar * Math.sqrt(Math.max(0.0004, 1 - (1 - left / R) ** 2)) : R * nar;
    };
    // A point on the shoulder's top, z across it.
    const on = (s, u, z, lift, o) => {
      this.shoulderTop(s * lerp(x0, x1, u), p);
      const drop = (board ? 2.2 : 3.4) * z * z;
      return o.set(p.x, p.y - drop + lift, p.z - 0.004 + z);
    };
    const layer = (s, W, lift, th, c, grow = 0, from = 0) => {
      b.paint(c);
      b.part();
      const us = lod ? [0, 0.6, 1] : [0, 0.03, 0.25, 0.5, 0.7, 0.84, 0.92, 0.97, 1];
      const vs = lod ? [-1, 1] : [-1, -0.94, 0, 0.94, 1];
      b.grid(
        vs,
        us,
        (v, u, o, i, j) => {
          const uu = Math.max(from, u * (1 + grow / len));
          const rim = !lod && (i === 0 || i === 4 || j === us.length - 1);
          on(s, Math.min(1.05, uu), v * half(u, W), rim ? lift - th * 0.8 : lift + (lod ? 0 : 0.0012 * (1 - v * v)), o);
        },
        { normal: (pt, t) => t.set(0, 1, 0), shade: (i, j) => (!lod && (i === 0 || i === 4 || j === us.length - 1) ? 0.6 : 1) },
      );
    };
    for (const s of [-1, 1]) {
      b.bones(torsoWeights);
      b.material(cell ?? (board ? CELL.cotton : this.g?.cell ?? CELL.wool));
      // (Arched a little over the braces that pass under it.)
      const lift = 0.0075;
      if (piping !== null) layer(s, w + 0.0062, lift, 0.004, piping, 0.003, 0.04);
      layer(s, w, lift + (piping !== null ? 0.0018 : 0), thick, color);
      if (lod) continue;
      if (bars) {
        b.paint(barColor);
        for (let k = 0; k < bars; k++) {
          b.part(false);
          const u = 0.45 + k * 0.13;
          b.grid([-1, 0, 1], [0, 1], (v, e, o) => on(s, u + (e * 0.0055) / len, v * half(u, w) * 0.99, lift + 0.0036 + 0.0012 * (1 - v * v), o), { normal: (pt, t) => t.set(0, 1, 0) });
        }
      }
      if (buttonColor !== null) {
        b.material(CELL.metal);
        b.paint(buttonColor);
        b.part();
        on(s, 1 - 0.0145 / len, 0, lift + 0.0022, p);
        const q = p.clone();
        const f = new Frame(q, new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), V(s * 0.25, 1, 0).normalize()));
        b.bones(rigidAt(f));
        button(b, f, 0, 0, 0, 0.0082, { h: 0.0038, seg: 9 });
      }
    }
    b.bones(torsoWeights);
  }

  // ---- belts and harness -------------------------------------------------
  // A belt band at height y (top edge), h high, on the garment.
  belt(y, h, { color, cell = CELL.leather, thick = 0.005 } = {}) {
    const b = this.b;
    b.material(cell);
    b.paint(color);
    torsoBand(b, this.g, y - h, y, thick, { lod: this.lod, extra: 0.001 });
  }
  // Frame on the belt (theta), facing out; y: top of the belt.
  beltFrame(theta, y, out = 0.006) {
    return torsoFrame(drawnIn(this.g), theta, y, out).hold();
  }
  // A belt's buckle, w x h, at the front of the belt whose top edge is at y and
  // which is `high`: lying on the belt wherever that stands out most under it.
  beltBuckle(y, high, opts) {
    const f = this.beltFrame(-PI / 2, y - high / 2, 0);
    const p = new THREE.Vector3();
    let out = 0;
    for (const dx of [-0.5, -0.25, 0, 0.25, 0.5])
      for (const dy of [-0.45, 0, 0.45]) {
        const yy = y - high * (0.5 - dy);
        const th = torsoTheta(dx * opts.w, yy, -1);
        const off = garmentOffset(drawnIn(this.g), th, yy) + (this.g.folded ? 0.0038 + 0.6 * Math.max(0, garmentFolds(this.g, th, yy)) : 0);
        torsoPoint(th, yy, p, off + 0.006);
        out = Math.max(out, f.p.z - p.z);
      }
    f.p.z -= out - 0.0008;
    buckle(this.b, f, { ...opts, lod: this.lod });
  }
  // Frame on top of whatever lies on the garment at (x, y), front or back: for
  // what is hooked or sewn to a strap there.
  onFrame(x, y, side = -1, out = 0) {
    const th = torsoTheta(x, y, side);
    return torsoFrame(this.g, th, y, overAt(this.g, th, y) + out, { plumb: false }).hold();
  }
  // A strap's buckle (an open frame), lying on the strap at (x, y).
  slide(x, y, w, h, { side = -1, color = 0x5a5a52, tilt = 0 } = {}) {
    if (this.lod) return;
    const b = this.b;
    const f = this.onFrame(x, y, side, -0.0012).sub(0, 0, 0, 0, 0, tilt);
    b.bones(rigidAt(f));
    b.material(CELL.metal);
    b.paint(color);
    b.part();
    wireBuckle(b, f, 0, 0, 0, w, h, { t: 0.0026 });
  }
  strap(cps, w, thick, { color, cell = CELL.leather, out = 0.003 } = {}) {
    const b = this.b;
    b.material(cell);
    b.paint(color);
    return torsoStrap(b, this.g, cps, w, thick, { out, lod: this.lod });
  }

  // ---- footwear ----------------------------------------------------------
  // What is on his feet (soldierFeet.js), a pair of each.
  // US M1938 canvas leggings over service shoes: laced up the outside round
  // hooks, a strap under the instep. Top ~40 cm above the ground.
  leggings({ color, lace, hooks } = {}) {
    for (const s of [-1, 1]) buildLegging(this.b, s, { lod: this.lod, color, lace, hooks, seed: this.variant + 2 });
    this.b.material(CELL.wool, 0);
  }
  // Tall boots pulled on (German marching boots, Soviet kirza boots): creased
  // round the ankle. high: the top, above the ground (m).
  tallBoots({ color, high = 0.375, folds = 1, gloss = 0.25, ...rest } = {}) {
    for (const s of [-1, 1]) buildBoot(this.b, s, { lod: this.lod, upper: color, shaft: 'pulled', high, folds, gloss, seed: this.variant * 3 + 1, ...rest });
    this.b.material(CELL.wool, 0);
  }
  // Laced shoes, ankle boots and jump boots.
  shoes({ color, high = 0.145, laces = 7, ...rest } = {}) {
    for (const s of [-1, 1]) buildBoot(this.b, s, { lod: this.lod, upper: color, high, laces, seed: this.variant + 1, ...rest });
    this.b.material(CELL.wool, 0);
  }
  // Short canvas gaiters (German Gamaschen) with two leather straps.
  gaiters({ color, strap }) {
    for (const s of [-1, 1]) buildGaiter(this.b, s, { lod: this.lod, color, strap, seed: this.variant + 5 });
    this.b.material(CELL.wool, 0);
  }
  puttees({ color }) {
    for (const s of [-1, 1]) buildPuttee(this.b, s, { lod: this.lod, color, seed: this.variant + s });
    this.b.material(CELL.wool, 0);
  }

  // ---- finishing ---------------------------------------------------------
  // Field wear: dust and mud from the ground up, dirty knees and elbows, the
  // seat and front from lying prone, faded shoulders; leather scuffed.
  weather(level = 0.5, { mud = new THREE.Color(0.11, 0.085, 0.06), dust = new THREE.Color(0.36, 0.32, 0.25) } = {}) {
    const b = this.b;
    const { pos: P, nor: N, col: C, mat } = b;
    const seed = this.variant * 3.7;
    // One point's color toward another, by k.
    let i3 = 0;
    const toward = (r, g, bl, k) => {
      C[i3] += (r - C[i3]) * k;
      C[i3 + 1] += (g - C[i3 + 1]) * k;
      C[i3 + 2] += (bl - C[i3 + 2]) * k;
    };
    // (The clothes, if kept, are dirty already.)
    for (let i = this.under?.col ? this.under.n : 0; i < b.count; i++) {
      const cell = mat[i * 2];
      if (cell === CELL.skin || cell === CELL.face || cell === CELL.metal) continue;
      i3 = i * 3;
      const x = P[i3],
        y = P[i3 + 1],
        z = P[i3 + 2],
        nx = N[i3],
        ny = N[i3 + 1],
        nz = N[i3 + 2];
      const n2 = noise3(x * 9, y * 9 + seed, z * 9); // patches
      const n = y < 0.7 ? noise3(x * 40 + seed, y * 40, z * 40) : 0; // blotches (of mud and dust, low down)
      const leather = cell === CELL.leather,
        suede = cell === CELL.suede;
      const cloth = !leather && !suede && cell !== CELL.paint;
      // Mud: wet earth splashed round the soles and up the boots, leggings and
      // trouser bottoms (to ~30 cm).
      if (y < 0.29) {
        const mudH = 1 - smooth01(0.03, 0.2 + 0.08 * n2, y);
        const mudAmt = mudH * smooth01(0.42, 0.72, n + (n2 - 0.5) * 0.6) * (0.4 + 0.6 * level);
        // (Leather less: the material adds caked mud round the welts per pixel.)
        if (mudAmt > 0) toward(mud.r, mud.g, mud.b, Math.min(0.9, mudAmt) * (leather ? 0.2 : 0.6));
      }
      // Dry dust from the ground to the knees, thinner higher up (Normandy,
      // June to August); the knees from kneeling, the elbows, the thighs and
      // the belly from lying prone.
      let d = 0;
      if (y < 0.7) {
        d = (1 - smooth01(0.05, 0.62, y + (n2 - 0.5) * 0.12)) * (0.35 + 0.65 * level) * (0.6 + 0.6 * n);
        if (y > 0.3) d += Math.exp(-(((y - 0.5) / 0.06) ** 2)) * (nz < -0.2 ? 1 : 0.25) * 0.7 * level * (0.6 + 0.6 * n2);
      }
      if (nz < -0.3 && y < 1.35 && y > 0.6) d += 0.18 * level * (0.4 + n2);
      if (y > 0.88 && y < 1.36 && Math.abs(x) > 0.16) d += Math.exp(-(((y - 1.12) / 0.07) ** 2)) * 0.45 * level * (0.6 + 0.6 * n2);
      d = Math.min(0.8, d);
      // (Linear-space blends: a little dust already greys black leather.)
      if (d > 0) toward(dust.r, dust.g, dust.b, d * (leather ? 0.12 : suede ? 0.25 : 0.45));
      if (cloth) {
        // Sun-faded shoulders and upper back: lighter and greyer.
        const sun = y > 1.15 ? smooth01(0.2, 0.9, ny) * smooth01(1.15, 1.45, y) : 0;
        if (sun > 0) {
          const L = C[i3] * 0.3 + C[i3 + 1] * 0.59 + C[i3 + 2] * 0.11;
          toward(L, L, L, 0.15 * sun);
          const f = 1 + 0.18 * sun * (0.5 + level);
          C[i3] *= f;
          C[i3 + 1] *= f;
          C[i3 + 2] *= f;
        }
        // Sweat and grime: under the arms, the collar, the small of the back.
        if (y > 0.75) {
          const ax = Math.abs(x);
          const pit = ax > 0.11 && ax < 0.24 ? Math.exp(-(((y - 1.3) / 0.06) ** 2)) * smooth01(0.11, 0.15, ax) * (1 - smooth01(0.2, 0.24, ax)) : 0;
          const collar = smooth01(1.42, 1.5, y) * (ax < 0.12 ? 1 : 0);
          const small = nz > 0.3 ? Math.exp(-(((y - 1.12) / 0.1) ** 2)) : 0;
          const g = Math.min(0.6, (pit * 0.5 + collar * 0.3 + small * 0.25) * (0.5 + level) * (0.6 + 0.6 * n2));
          if (g > 0) toward(0.05, 0.045, 0.035, g * 0.35);
        }
        // Uneven wear and fading across each garment (by whole panels).
        const f = 0.88 + 0.24 * noise3(x * 3 + seed, y * 3, z * 3 - seed);
        C[i3] *= f;
        C[i3 + 1] *= f;
        C[i3 + 2] *= f;
      }
      // Dusty helmet tops.
      if (cell === CELL.paint && y > 1.7 && ny > 0.4) toward(dust.r, dust.g, dust.b, 0.25 * level * (0.5 + n2));
    }
  }

  // Baked shading: the body and the larger kit occlude the sky (armpits, the
  // inside of the arms and thighs, the crotch, under the chin and the helmet
  // brim, round pouches and packs), and close contact darkens creases.
  finish() {
    const b = this.b;
    // (Of the clothes, if they are shared: u.)
    const u = this.under;
    const nu = u ? u.n : 0;
    const known = !!u?.col;
    const body = bodySpheres(this.info.headgear);
    const top = b.partSpheres(undefined, undefined, nu);
    if (u && !known) u.spheres = b.partSpheres(undefined, undefined, 0, nu);
    this.info.sphereSets = [body, u ? u.spheres : [], top]; // (soldierHead.js kitShade)
    this.info.spheres = this.info.sphereSets.flat();
    if (!this.bakes) return { b: b.pack(), info: this.info };
    // How much of the sky each point sees. (Not too deep: the finer shadows are
    // painted on top of it.)
    const n = b.count;
    const vis = new Float32Array(n).fill(1);
    if (u) {
      // The clothes: what the body and their own parts hide of it is kept with
      // them; the headgear and the gear, which differ, are added.
      const plain = bodySpheres();
      if (!known) {
        u.col = halved(b.col, nu * 3);
        b.sphereLight(vis, [...plain, ...u.spheres], 0, nu);
        u.vis = halved(vis, nu);
      } else whole(u.vis, vis);
      b.sphereLight(vis, [...body.slice(plain.length), ...top], 0, nu);
    }
    b.sphereLight(vis.subarray(nu), this.info.spheres, nu, n);
    // (Less on the clothes: most of what hides the sky from the chest and the
    // sleeves here is the arms by his sides, and he seldom holds them so.)
    b.dim(vis, 0.45, 0, nu);
    b.dim(vis.subarray(nu), 0.62, nu, n);
    // (Only the cloth is split for them: straps, leather and metal are fine
    // enough, or too small to show a line.)
    const cut = (cell) => cell !== CELL.webbing && cell !== CELL.leather && cell !== CELL.metal;
    if (this.lod < 2) b.bakeOutfit({ ...(this.lod ? { near: 0.032, out: 0.05, splits: 70, minEdge: 0.03 } : { splits: 200 }), cut, under: u });
    b.pack();
    if (u && !known) {
      // Kept for the next man of his kind. (Their points are the first of this
      // outfit's own lists, so all but the colors costs no memory.)
      const s = b.store();
      u.idx = s.idx.subarray(0, u.ni);
      u.prim = b.prim.subarray(0, nu);
      for (const [k, w] of [['pos', 3], ['nor', 4], ['uv', 2], ['si', 4], ['sw', 4], ['mat', 2]]) u[k] = s[k].subarray(0, nu * w);
      CLOTHES.set(this.key, u);
    }
    return { b, info: this.info };
  }
}

// The first n of a list of shares (0 to 1), kept in half the room. The
// list itself is rounded the same, so that the man they were made for looks no
// different from the next.
function halved(list, n) {
  const o = new Uint16Array(n);
  for (let i = 0; i < n; i++) o[i] = Math.min(65535, list[i] * 65535 + 0.5);
  whole(o, list);
  return o;
}
function whole(o, list) {
  for (let i = 0; i < o.length; i++) list[i] = o[i] / 65535;
}

// The clothes built so far, by army, class, variant, level of detail and print
// (Outfit.clothes).
const CLOTHES = new Map();
const CLOTHES_STATE = ['dirt', 'g', 'legCut', 'legs', 'sleeveCut', 'fallAt', 'fallGap', 'draws'];
export const clearClothes = () => CLOTHES.clear();
export const clothesKept = () => CLOTHES.size;

// ---------------------------------------------------------------------------
// Outfit registry: each army module adds { cls: { variants, build(o) } }.
export const OUTFITS = {};
export function registerOutfits(faction, table) {
  OUTFITS[faction] = table;
}
export function variantCount(faction, cls) {
  const t = OUTFITS[faction] || OUTFITS.US;
  return (t[cls] || t.infantry).variants;
}

// Build an outfit. role: the primary weapon's kind ('rifle' | 'smg' | 'mg' |
// 'mgBelt' | 'at'), for the ammunition he carries.
export function buildOutfit(faction, cls = 'infantry', variant = 0, lod = 0, role = 'rifle', { bakes = true, camo = null, carry = null, ownView = false } = {}) {
  const t = OUTFITS[faction] || OUTFITS.US;
  const def = t[cls] || t.infantry;
  const v = variant % def.variants;
  const rng = mulberry(hashStr(`${faction}|${cls}|${v}`));
  // (role 'mgBelt': a machine gunner whose gun is fed by belt. He is kitted as
  // any gunner, and carries a spare belt of rounds: Outfit.beltFed.)
  const beltFed = role === 'mgBelt';
  const o = new Outfit(faction, cls, v, lod, beltFed ? 'mg' : role, rng);
  o.beltFed = beltFed;
  o.carry = carry;
  // camo: the id of a print (soldierCamo.js CAMOS) the uniform is made in.
  o.camo = camo ? camoCell(camo) : null;
  // (bakes false: no shading, for the first-person arms, which are not by the
  // body where the bind pose has them.)
  o.bakes = bakes;
  // (ownView: his own arms as he sees them, the sleeves' folds small.)
  o.ownView = ownView;
  o.key = `${faction}|${cls}|${v}|${lod}|${o.camo ?? ''}`;
  def.build(o);
  const out = o.finish();
  // (How many random draws the kit took: the same at every level of detail,
  // or a man's kit would change as he comes nearer. tests/kits.test.js)
  out.info.draws = o.draws;
  return out;
}

// ---------------------------------------------------------------------------
// The person under the uniform: face and hands, varied by a seeded RNG.
// Skin tones (sRGB) from fair to dark; weights per army for the men who fought
// in Normandy and on the Eastern Front in 1944 (est.).
// (The browner a man the less red there is in him beside the brown: a tan that
// kept the red of pale skin came out as brick under warm light.)
const SKIN = [0xdab296, 0xd4a98b, 0xcea388, 0xbb9074, 0xa57b62, 0x8b614b, 0x6d4937, 0x54372a];
const SKIN_WEIGHTS = {
  US: [3, 4.5, 4, 2.5, 1.2, 0.4, 0.15, 0.05],
  GE: [3.5, 4.5, 3.5, 1.6, 0.4, 0, 0, 0],
  SU: [3, 4, 3.5, 2.6, 1.6, 0, 0, 0],
};
// Dark brown, brown, black, light brown, dark blond, auburn, blond, ash brown.
const HAIR = [0x2a1e16, 0x3a2a1e, 0x16120f, 0x5e4a33, 0x84693f, 0x5e3320, 0x9a7a4a, 0x4a3a2a];
// Dark brown, blue-grey, green, black-brown, grey, hazel, blue.
const EYES = [0x4e3626, 0x5a7286, 0x5f6a4c, 0x33241c, 0x727e86, 0x66563a, 0x54748e];

function pickWeighted(rng, w) {
  let sum = 0;
  for (const x of w) sum += x;
  let r = rng() * sum;
  for (let i = 0; i < w.length; i++) {
    r -= w[i];
    if (r <= 0) return i;
  }
  return w.length - 1;
}

export function personParams(faction, rng) {
  // (Men of the same number in different armies are not brothers.)
  for (let i = { GE: 3, SU: 5 }[faction] || 0; i > 0; i--) rng();
  const tone = pickWeighted(rng, SKIN_WEIGHTS[faction] || SKIN_WEIGHTS.US);
  const dark = tone >= 5;
  // Soviet soldiers from Central Asia and the Far East (est. one in eight).
  const asian = faction === 'SU' && rng() < 0.13;
  const hairI = dark || asian ? (rng() < 0.75 ? 2 : 0) : pickWeighted(rng, tone === 4 ? [3, 2, 3, 0, 0, 0, 0, 0.5] : [3, 3, 1.5, 2, 1.2, 0.6, 0.6, 2]);
  const r = () => rng();
  const skin = new THREE.Color(SKIN[asian ? Math.max(1, Math.min(4, tone + 1)) : tone]);
  // Small random warmth shift, and a summer in the field: tanned and weathered.
  skin.offsetHSL((r() - 0.5) * 0.015, (r() - 0.5) * 0.08, (r() - 0.5) * 0.03);
  skin.lerp(new THREE.Color(0x957056), 0.12 + 0.12 * r()).multiplyScalar(0.94);
  // (Less orange than the swatches: under warm light and the filmic tone
  // curve they came out like a tan in a bottle.)
  skin.offsetHSL(0, dark ? -0.16 : -0.1, -0.015);
  const hair = new THREE.Color(HAIR[hairI]).multiplyScalar(0.85 + 0.3 * r()).offsetHSL(0, hairI > 3 ? -0.12 : -0.04, 0);
  const eyeI = dark || asian || tone === 4 ? (rng() < 0.3 ? 0 : 3) : pickWeighted(rng, hairI === 4 || hairI === 6 ? [1, 3, 1.2, 0.2, 1.6, 0.8, 2.5] : [3, 2, 1.2, 1.2, 1.2, 1.2, 1]);
  // How old he is (0: eighteen .. 1: thirty-five and looking it; most were in
  // their early twenties), and how worn out.
  const age = r() ** 2.4;
  const tired = 0.1 + 0.7 * r();
  const look = {
    tone,
    asian,
    skin,
    hair,
    age,
    tired,
    brows: hair.clone().multiplyScalar(0.75),
    lips: skin.clone().lerp(new THREE.Color(0x8e4840), dark ? 0.25 : 0.3 + 0.25 * r()),
    eyeColor: new THREE.Color(EYES[eyeI]).multiplyScalar(0.8 + 0.4 * r()),
    // (Shaved this morning, days ago, or hardly needing to: the youngest have little.)
    stubble: (r() < 0.75 ? 0.25 + 0.75 * r() : 0.12 * r()) * (0.45 + 0.55 * Math.min(1, age * 2.2)),
    ruddy: 0.45 + r() * (dark ? 0.3 : 0.9),
    burn: r() < 0.45 ? 0.25 + 0.6 * r() : 0.1 * r(),
    dirt: r() < 0.75 ? 0.15 + r() * 0.75 : 0,
    browThick: r(),
    recede: r() < 0.15 + 0.35 * age ? r() : 0,
    sides: 0.55 + r() * 0.4,
    hairTop: 0.006 + r() * 0.012,
    shape: {
      jaw: 0.92 + r() * 0.15,
      chin: 0.93 + r() * 0.16,
      width: (asian ? 1.03 : 0.96) + r() * 0.08,
      nose: 0.85 + r() * 0.27,
      noseW: (asian ? 1.04 : 0.86) + r() * 0.28,
      noseBridge: asian ? 0.15 + r() * 0.3 : 0.7 + r() * 0.45,
      noseHook: r() < 0.3 ? r() : r() < 0.3 ? -r() : 0,
      brow: (asian ? 0.6 : 0.8) + r() * 0.45,
      cheek: (asian ? 1.05 : 0.75) + r() * 0.5,
      cheekY: (r() - 0.5) * 0.008,
      lips: 0.74 + r() * 0.46,
      eyeSize: 0.93 + r() * 0.13,
      eyeSpace: 0.95 + r() * 0.1,
      lid: asian ? 0.7 + r() * 0.3 : r() * 0.2,
      lidOpen: 0.9 + r() * 0.15,
      length: 0.95 + r() * 0.09,
      forehead: 0.9 + r() * 0.25,
      earSize: 0.92 + r() * 0.16,
      earOut: 0.6 + r() * 0.9,
      skull: 0.96 + r() * 0.07,
      gaunt: r() * (0.3 + 0.7 * age),
    },
  };
  look.face = faceOf(r, look);
  return look;
}

// The rest of a man's face, in amounts (0..1) of the head's own shapes
// (headMeshData.js, named in tools/extract_head.py): what kind of face it is,
// the set of it (grim, tired, hard, or at rest), his nose, mouth, chin and
// ears, his age, and a little crookedness.
function faceOf(r, { age, tired, asian }) {
  const f = {};
  const add = (name, v) => (f[name] = (f[name] || 0) + Math.max(0, v));
  // One way or the other of a pair, up to `most`.
  const either = (name, most, up = '+', down = '-') => {
    const v = (r() * 2 - 1) * most;
    add(name + (v > 0 ? up : down), Math.abs(v));
  };
  // The build of the face.
  const kind = r();
  const much = 0.3 + 0.5 * r();
  if (kind < 0.2) add('longBox', much * 0.6);
  else if (kind < 0.4) add('wedge', much);
  else if (kind < 0.52) add('diamond', much * 0.6);
  else if (kind < 0.64) add('round', much * 0.55);
  add('fat-', (0.05 + 0.35 * r()) * age);
  either('jawBones', 0.35);
  add('chinPoint', r() < 0.3 ? 0.25 * r() : 0);
  add('chinCleft', r() < 0.25 ? 0.5 + 0.5 * r() : 0);
  add('cheekHollow', (0.1 + 0.6 * age) * r() * r());
  add('underbite', r() < 0.15 ? 0.35 * r() : 0);
  // The set of it.
  const set = r();
  const how = 0.5 + 0.5 * r();
  if (set < 0.14) {
    // Grim: the mouth shut hard, the brows down. (More so on an older man.)
    add('browsDown', (0.16 + 0.14 * age) * how);
    add('lipsTight', 0.2 * how);
    add('mouthDown', 0.2 * how);
  } else if (set < 0.26) {
    // Eyes narrowed against the light.
    add('browsDown', 0.14 * how);
    add('squint', 0.25 * how);
  } else if (set < 0.52) {
    // Worn out: heavy lids, brows drawn up in the middle.
    add('browsWorry', 0.4 * how);
    add('lidHeavy', 0.35 * how);
    add('mouthDown', 0.12 * how);
  } else if (set < 0.64) {
    // Half amused.
    add('mouthUp', 0.4 * how);
    add('squint', 0.12 * how);
  } else {
    // Calm, or a little anxious.
    add('browsWorry', 0.28 * (how - 0.5));
    add('mouthUp', 0.12 * how);
  }
  either('brow', 0.4, 'High', 'Low');
  // Eyes.
  either('eyeOpen', asian ? 0.15 : 0.35);
  add('eyeOpen-', 0.12);
  either('eyeSlant', 0.4);
  add('lidHeavy', asian ? 0 : 0.22 + 0.4 * r() * r());
  add('eyeBags', 0.25 * r() + 0.4 * tired * age);
  // Nose.
  if (!asian) either('noseBend', 0.45);
  add('noseGreek', r() < 0.2 ? 0.35 * r() : 0);
  add('noseFlare', 0.2 * r());
  either('noseTip', 0.45);
  // (Not far: with a long nose besides, it ends in a spike.)
  either('noseDeep', 0.12);
  add('noseDeep-', asian ? 0 : 0.25);
  either('noseBridge', 0.5);
  // Mouth.
  either('upperLip', asian ? 0.1 : 0.3);
  either('lowerLip', asian ? 0.1 : 0.25);
  either('mouth', 0.3, 'High', 'Low');
  // Ears.
  either('earLobe', 0.6);
  add('earSquare', 0.5 * r());
  add('earBack', 0.3 * r());
  // Years: the face settles and the lines from nose to mouth deepen.
  add('age+', 0.8 * Math.max(0, age - 0.15));
  add('laughLines', 0.6 * Math.max(0, age - 0.1));
  // No face is the same on both sides.
  add('crookedNose', 0.5 * r() * r());
  add('crookedMouth', 0.5 * r() * r());
  add('crookedJaw', 0.5 * r());
  add('crookedBrow', 0.35 * r());
  return f;
}

// The person: head, neck, hands (and forearms for rolled sleeves). info: the
// outfit's info (headgear, rolled sleeves, gloves).
// (Built in the outfit's own long lists, so pack() or store() it before
// anything else is built: storePerson does.)
function personOf(params, lod, info) {
  const skin = new SkinBuilder(1, true);
  skin.same = personKind(lod, info);
  skin.lowPoly = lod === 2;
  skin.lod = lod;
  buildHead(skin, params, { lod, info });
  buildNeck(skin, { lod, person: params, info });
  for (const s of [-1, 1]) buildHand(skin, s, { lod, person: params, glove: info.gloves });
  if (info.rolled) for (const s of [-1, 1]) buildForearm(skin, s, { lod, person: params, from: info.rolled - 0.03 });
  return skin;
}
export const buildPerson = (params, lod = 0, info = {}) => personOf(params, lod, info).pack();
// The same as it is kept and drawn (soldierStore.js), and nothing besides.
export const storePerson = (params, lod = 0, info = {}) => personOf(params, lod, info).store();

// Helpers shared by the army modules.
// What a soldier carries that shows on him, from his loadout (weapon
// definitions, empty slots allowed): { grenades, pistol, binoculars, knife,
// spade, aid } (knife: a knife or bayonet; aid: a first-aid or medic's kit).
// carryKey: the same as a short string (for caches).
const CARRIED = ['grenades', 'pistol', 'binoculars', 'knife', 'spade', 'aid'];
export function carryOf(defs = []) {
  const c = { grenades: false, pistol: false, binoculars: false, knife: false, spade: false, aid: false };
  for (const d of defs) {
    if (!d) continue;
    if (d.type === 'grenade') c.grenades = true;
    else if (d.type === 'pistol' || d.type === 'revolver') c.pistol = true;
    else if (d.type === 'binoculars') c.binoculars = true;
    else if (d.type === 'melee' && /knife|bayonet/.test(d.id || '')) c.knife = true;
    else if (d.type === 'melee' && /spade/.test(d.id || '')) c.spade = true;
    else if (d.type === 'firstaid' || d.type === 'medkit') c.aid = true;
  }
  return c;
}
export const carryKey = (c) => (c ? CARRIED.map((k) => (c[k] ? k[0] : '-')).join('') : '');

// The kit a weapon calls for: what a soldier's outfit is built for (defs.js
// weapons: type, and for machine guns how they are fed).
export const roleOf = (def) => (!def ? 'rifle' : def.type === 'smg' ? 'smg' : def.type === 'lmg' ? (def.feed === 'belt' ? 'mgBelt' : 'mg') : def.type === 'launcher' || def.type === 'atRifle' ? 'at' : 'rifle');

export { CELL, CAMO_GREY, torsoTheta, torsoPoint, torsoNormal, garmentPoint, garmentOffset, chainPoint, armChain, legChain, interpRows, frontness, backness, hash1, lerp, smooth01, torsoWeights, armWeights, legWeights, rigid, weightsAt, B, BIND, HEAD_CENTER, Frame, torsoFrame, rigidAt, pouch, buckle, button, wireBuckle, starDecal, layOver, overAt, overShoulder };
