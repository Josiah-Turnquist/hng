// The chosen soldier in 3D on the Heroes screen, standing at ease with his weapon
// in a pool of warm evening light, turned by dragging. Drawn with the game's own
// renderer into its canvas behind the menus, only while the menus show. It also
// takes side-view pictures of guns for the weapon cards, and pictures of the
// parts their upgrades fit.
//
//   const pv = new SoldierPreview(app.renderer);
//   pv.show({ faction, cls, seed, variant, primary, picks });   // weapon id, and
//                          // the upgrades fitted to it { slot: id } (a scope shows)
//   pv.frame(el);          // where on the page he stands (the middle of el)
//   pv.start(); pv.stop(); pv.dispose();
//   const url = pv.gunPicture('m1_garand');   // data: URL, cached
//   pv.gunPicture('kar98k', 240, 70, picks);  // with its upgrades fitted
//   pv.partPicture('kar98k', 'u80');          // the part an upgrade fits, the same
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TextureLibrary } from '../render/textures.js';
import { makeGunMaterials } from '../weapons/models/kit.js';
import { MODELS, buildGun } from '../weapons/models/index.js';
import { partOf, partKey, buildPart } from '../weapons/models/upgradeParts.js';
import { WEAPONS } from '../weapons/defs.js';
import { upgradedDef } from '../weapons/upgrades.js';
import { SoldierModel } from '../actors/soldierModel.js';
import { soldierMaterial } from '../actors/soldierMaterials.js';
import { roleOf, carryOf } from '../actors/soldierKit.js';
import { B } from '../actors/soldierRig.js';

const KIND = { rifle: 'rifle', semi: 'rifle', sniper: 'rifle', assault: 'rifle', carbine: 'rifle', atRifle: 'rifle', smg: 'smg', lmg: 'lmg', pistol: 'pistol', revolver: 'pistol', launcher: 'launcher', grenade: 'grenade', binoculars: 'binoculars', firstaid: 'grenade', medkit: 'grenade', wrench: 'grenade' };

// A perspective camera looking at obj along dir (from obj toward the camera),
// as close as it can be with obj inside `fill` of the picture both ways,
// centered. In the camera's own axes (z toward the camera) a point (x, y, z)
// is in view when |x - cx| <= a (cz - z) with a = tan(fov / 2) * aspect * fill,
// and likewise for y: the nearest camera (cx, cy, cz) follows directly from the
// extremes of z +- x / a and z +- y / b. focus = [z0, z1]: frame only the part
// of obj between those z (its own), the rest may run out of the picture.
function frameView(obj, dir, fov, aspect, fill, focus = null) {
  const cam = new THREE.PerspectiveCamera(fov, aspect, 0.001, 50);
  cam.position.set(...dir);
  cam.lookAt(0, 0, 0);
  const inv = cam.quaternion.clone().invert();
  const tan = Math.tan((fov * Math.PI) / 360);
  const a = tan * aspect * fill,
    b = tan * fill;
  let A = -Infinity,
    B = -Infinity,
    C = -Infinity,
    D = -Infinity,
    zMin = Infinity,
    zMax = -Infinity;
  const v = new THREE.Vector3();
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      if (focus && (v.z < focus[0] || v.z > focus[1])) continue;
      v.applyQuaternion(inv);
      A = Math.max(A, v.z + v.x / a);
      B = Math.max(B, v.z - v.x / a);
      C = Math.max(C, v.z + v.y / b);
      D = Math.max(D, v.z - v.y / b);
      zMin = Math.min(zMin, v.z);
      zMax = Math.max(zMax, v.z);
    }
  });
  const cz = Math.max((A + B) / 2, (C + D) / 2);
  cam.position.set((a * (A - B)) / 2, (b * (C - D)) / 2, cz).applyQuaternion(cam.quaternion);
  cam.near = Math.max(0.0005, (cz - zMax) * 0.5);
  cam.far = cz - zMin + 3; // (what runs out of focus goes on behind)
  cam.updateProjectionMatrix();
  return cam;
}

// The model a gun is drawn with, with the upgrades fitted to it (picks
// { slot: id }): a scope upgrade puts the rifle in its mount with the scope
// on it (models/upgradeScopes.js), as in battle. The other upgrades are inside
// the gun, or not modeled on it yet, and leave it as it is.
function modelId(id, picks = null) {
  const d = picks && Object.keys(picks).length ? upgradedDef(id, picks) : WEAPONS[id];
  if (!d) return null;
  return MODELS[d.model] ? d.model : MODELS[id] ? id : null;
}

// Backdrops for the soldier: sky colors top to horizon to bottom, the fog, and
// layers of shapes along the horizon, from far (pale,
// very blurred) to near (darker, less blurred). shapes: what stands in the haze.
const BACKDROPS = {
  dark: { sky: ['#0d0e0c', '#0d0e0c', '#0d0e0c'], fog: '#0d0e0c', shapes: null },
  smoke: { field: ['#3a3a36', '#0e0e0c'], sky: ['#15161a', '#3a3a38', '#151512'], fog: '#2a2a28', shapes: ['trees', 'village', 'trees'], tone: ['#4a4a46', '#2e2e2b', '#1e1e1c'], blur: [26, 16, 9] },
  mist: { field: ['#7d817c', '#23251f'], sky: ['#39434b', '#a7acaa', '#4a4c48'], fog: '#9fa3a0', haze: '#a9aca6', glow: '#d9c7a6', shapes: ['woods', 'hamlet', 'woods'], fence: '#2b2e27', tone: ['#8d9291', '#6f7473', '#535955'], blur: [12, 5, 5] },
  dusk: { field: ['#7a5636', '#1e160e'], sky: ['#2a2018', '#b8814a', '#2a2218'], fog: '#7a5a3a', shapes: ['ruins', 'trees', 'tank'], tone: ['#8e6440', '#5a3e26', '#2c2016'], blur: [28, 16, 9] },
  pale: { field: ['#b8b5a9', '#76726a'], sky: ['#9a9a92', '#d6d3c8', '#8e8b80'], fog: '#c4c1b6', shapes: ['trees', 'village'], tone: ['#bdbaaf', '#a3a094'], blur: [30, 18] },
  night: { field: ['#1c2330', '#05060a'], sky: ['#06080e', '#1c2433', '#07090c'], fog: '#151b26', shapes: ['trees', 'village', 'trees'], tone: ['#2a3343', '#1a2130', '#10141c'], blur: [24, 14, 8] },
};
export const BACKDROP_NAMES = Object.keys(BACKDROPS);

// Paint a backdrop's sky and its shapes on a canvas (seeded, so the same each time).
function paintBackdrop(b) {
  const W = 1600,
    H = 900;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, b.sky[0]);
  g.addColorStop(0.58, b.sky[1]);
  g.addColorStop(1, b.sky[2]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const asTexture = () => {
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  if (!b.shapes) return asTexture();
  let x0 = 7;
  const rnd = () => ((x0 = (x0 * 16807) % 2147483647) - 1) / 2147483646;
  const horizon = H * 0.6;
  // The sun low behind the haze: the sky warm and pale along the horizon.
  if (b.glow) {
    ctx.save();
    ctx.translate(W * 0.42, horizon - 30);
    ctx.scale(1, 0.42);
    const s = ctx.createRadialGradient(0, 0, 0, 0, 0, W * 0.6);
    for (let k = 0; k <= 10; k++) s.addColorStop(k / 10, b.glow + Math.round(200 * Math.pow(Math.cos((k / 10) * (Math.PI / 2)), 2.4)).toString(16).padStart(2, '0'));
    ctx.fillStyle = s;
    ctx.fillRect(-W, -H * 2, W * 3, H * 4);
    ctx.restore();
  }
  b.shapes.forEach((kind, layer) => {
    ctx.save();
    ctx.filter = `blur(${b.blur[layer]}px)`;
    ctx.fillStyle = b.tone[layer];
    const base = horizon + layer * (b.glow ? 9 : 24);
    const scale = 1 + layer * (b.glow ? 0.05 : 0.45);
    if (kind === 'trees')
      for (let x = -60; x < W + 60; x += 30 + rnd() * 50) {
        const h = (60 + rnd() * 110) * scale;
        for (let k = 0; k < 3; k++) {
          ctx.beginPath();
          ctx.ellipse(x + (rnd() - 0.5) * 30, base - h * (0.45 + k * 0.2), h * 0.28, h * 0.3, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillRect(x - 4, base - h * 0.4, 8, h * 0.4);
      }
    if (kind === 'woods')
      // A wood's edge along the horizon: many small crowns of all heights in
      // clumps, with gaps, here and there a poplar standing over the rest.
      for (let x = -80; x < W + 80; x += 7 + rnd() * 11) {
        const clump = 0.5 + 0.35 * Math.sin(x * 0.0071 + layer * 2.6) + 0.22 * Math.sin(x * 0.023 + layer) + 0.12 * Math.sin(x * 0.061);
        if (clump < 0.12) continue;
        const h = (20 + 62 * clump) * (0.6 + rnd() * 0.55) * scale;
        ctx.beginPath();
        if (rnd() < 0.03) ctx.ellipse(x, base - h * 1.1, h * 0.14, h * 0.75, 0, 0, Math.PI * 2);
        else
          for (let k = 0; k < 5; k++) {
            const w = 9 + rnd() * 13;
            ctx.ellipse(x + (rnd() - 0.5) * 26, base - h * (0.2 + rnd() * 0.75), w, w * (0.7 + rnd() * 0.6), 0, 0, Math.PI * 2);
          }
        ctx.rect(x - 9, base - h * 0.55, 18, h * 0.55 + 6);
        ctx.fill();
      }
    if (kind === 'hamlet') {
      // A village across the fields: a church with its tower and spire, and
      // roofs of all heights huddled to either side, some seen from the end,
      // some from the side, with chimneys.
      const house = (x, w, h, end) => {
        ctx.beginPath();
        ctx.moveTo(x, base + 8);
        ctx.lineTo(x, base - h);
        ctx.lineTo(x + w * (end ? 0.5 : 0.1), base - h - w * (end ? 0.52 : 0.3));
        if (!end) ctx.lineTo(x + w * 0.9, base - h - w * 0.3);
        ctx.lineTo(x + w, base - h);
        ctx.lineTo(x + w, base + 8);
        ctx.fill();
        ctx.fillRect(x + w * 0.76, base - h - w * 0.42, w * 0.09, w * 0.3);
      };
      for (const [at, n] of [[W * 0.1, 9], [W * 0.66, 10]]) {
        let x = at;
        for (let k = 0; k < n; k++) {
          const w = 34 + rnd() * 34;
          house(x, w, 16 + rnd() * 20, rnd() < 0.45);
          x += w * (0.75 + rnd() * 0.6);
        }
      }
      const x = W * 0.265;
      house(x, 92, 40, false);
      ctx.fillRect(x + 82, base - 118, 30, 126);
      ctx.beginPath();
      ctx.moveTo(x + 79, base - 116);
      ctx.lineTo(x + 97, base - 206);
      ctx.lineTo(x + 115, base - 116);
      ctx.fill();
    }
    if (kind === 'village' || kind === 'ruins')
      for (let x = 40 + rnd() * 80; x < W; x += 120 + rnd() * 160) {
        const w = (70 + rnd() * 90) * scale,
          h = (50 + rnd() * 70) * scale;
        ctx.beginPath();
        if (kind === 'ruins') {
          // Broken walls: jagged tops.
          ctx.moveTo(x, base);
          for (let k = 0; k <= 6; k++) ctx.lineTo(x + (w * k) / 6, base - h * (0.4 + rnd() * 0.6));
          ctx.lineTo(x + w, base);
        } else {
          ctx.moveTo(x, base);
          ctx.lineTo(x, base - h);
          ctx.lineTo(x + w / 2, base - h - h * 0.55);
          ctx.lineTo(x + w, base - h);
          ctx.lineTo(x + w, base);
        }
        ctx.fill();
        if (kind === 'village' && rnd() < 0.18) {
          // A church spire.
          ctx.beginPath();
          ctx.moveTo(x + w * 0.4, base - h);
          ctx.lineTo(x + w * 0.5, base - h - 190 * scale);
          ctx.lineTo(x + w * 0.6, base - h);
          ctx.fill();
        }
      }
    if (kind === 'soldiers')
      for (let k = 0; k < 9; k++) {
        const x = rnd() * W,
          h = (70 + rnd() * 30) * scale;
        ctx.beginPath();
        ctx.ellipse(x, base - h * 0.92, h * 0.07, h * 0.08, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(x - h * 0.1, base - h * 0.82, h * 0.2, h * 0.45);
        ctx.fillRect(x - h * 0.08, base - h * 0.4, h * 0.07, h * 0.4);
        ctx.fillRect(x + h * 0.01, base - h * 0.4, h * 0.07, h * 0.4);
        ctx.fillRect(x + h * 0.08, base - h * 0.8, h * 0.4, h * 0.03); // his rifle
      }
    if (kind === 'tank')
      for (const x of [W * 0.18, W * 0.8]) {
        const s = 1.6 * scale;
        ctx.fillRect(x - 80 * s, base - 34 * s, 160 * s, 34 * s);
        ctx.fillRect(x - 40 * s, base - 60 * s, 80 * s, 28 * s);
        ctx.fillRect(x + 30 * s, base - 50 * s, 90 * s, 8 * s);
      }
    ctx.restore();
  });
  // The ground running down from the horizon to the bottom of the picture:
  // rolling fields in bands, paler and sharper far off, darker and more
  // blurred near (out of focus in front of him), strewn with bushes, rocks,
  // fence posts, shell craters and grass, bigger the nearer they are.
  const far = b.field?.[0] || b.tone[0],
    near = b.field?.[1] || b.sky[2];
  const mix = (t) => {
    const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const A = p(far),
      B = p(near);
    return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
  };
  const bands = 7;
  for (let k = 0; k < bands; k++) {
    const t = k / (bands - 1);
    const y = horizon + 10 + Math.pow(t, 1.6) * (H - horizon);
    ctx.save();
    ctx.filter = `blur(${(6 + t * 22).toFixed(0)}px)`;
    ctx.fillStyle = mix(t);
    ctx.beginPath();
    ctx.moveTo(-80, H + 80);
    const amp = 10 + t * 40,
      freq = 0.002 + rnd() * 0.004,
      ph = rnd() * 10;
    for (let x = -80; x <= W + 80; x += 40) ctx.lineTo(x, y + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 2.7 + ph * 2) * amp * 0.4);
    ctx.lineTo(W + 80, H + 80);
    ctx.fill();
    ctx.restore();
  }
  // Things on the ground, near ones bigger and more blurred.
  for (let i = 0; i < 70; i++) {
    const t = Math.pow(rnd(), 0.8);
    const y = horizon + 18 + t * (H - horizon);
    const x = rnd() * W;
    const s = 6 + t * 70;
    ctx.save();
    ctx.filter = `blur(${(4 + t * 16).toFixed(0)}px)`;
    ctx.fillStyle = mix(Math.min(1, t + 0.25));
    const kind = rnd();
    ctx.beginPath();
    if (kind < 0.4) {
      // A bush or a clump of grass.
      for (let k = 0; k < 4; k++) ctx.ellipse(x + (rnd() - 0.5) * s, y - s * 0.3, s * (0.4 + rnd() * 0.3), s * (0.25 + rnd() * 0.2), 0, 0, Math.PI * 2);
    } else if (kind < 0.6) {
      // A rock.
      ctx.ellipse(x, y, s * 0.5, s * 0.25, 0, 0, Math.PI * 2);
    } else if (kind < 0.75) {
      // A shell crater: a dark hollow with a rim.
      ctx.ellipse(x, y, s * 1.2, s * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = mix(Math.max(0, t - 0.3));
      ctx.beginPath();
      ctx.ellipse(x, y - s * 0.12, s * 1.3, s * 0.12, 0, Math.PI, Math.PI * 2);
    } else if (kind < 0.88) {
      // A fence post, leaning.
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((rnd() - 0.5) * 0.3);
      ctx.fillRect(-s * 0.05, -s * 0.9, s * 0.1, s * 0.9);
      ctx.restore();
    } else {
      // Tall grass.
      for (let k = 0; k < 6; k++) {
        const gx = x + (rnd() - 0.5) * s;
        ctx.moveTo(gx, y);
        ctx.lineTo(gx + (rnd() - 0.5) * s * 0.4, y - s * (0.6 + rnd() * 0.6));
        ctx.lineTo(gx + s * 0.06, y);
      }
    }
    ctx.fill();
    ctx.restore();
  }
  if (b.fence) {
    ctx.save();
    ctx.filter = 'blur(3px)';
    ctx.fillStyle = b.fence;
    // A fence running away over the fields, two wires between leaning posts.
    let px = null;
    ctx.strokeStyle = b.fence;
    ctx.lineWidth = 2;
    for (let k = 0; k < 13; k++) {
      const t = k / 12;
      const x = W * 1.02 - W * 0.34 * (1 - Math.pow(1 - t, 2.2)),
        h = 100 - 74 * (1 - Math.pow(1 - t, 2.2)),
        y = horizon + 76 - 100 * (1 - Math.pow(1 - t, 2.2)) + (rnd() - 0.5) * 4;
      const lean = (rnd() - 0.5) * 0.16 * h;
      ctx.beginPath();
      ctx.moveTo(x - h * 0.04, y);
      ctx.lineTo(x - h * 0.03 + lean, y - h);
      ctx.lineTo(x + h * 0.03 + lean, y - h);
      ctx.lineTo(x + h * 0.04, y);
      ctx.fill();
      if (px)
        for (const u of [0.45, 0.85]) {
          ctx.beginPath();
          ctx.moveTo(px[0] + px[3] * u, px[1] - px[2] * u);
          ctx.quadraticCurveTo((px[0] + x) / 2, (px[1] + y) / 2 - ((px[2] + h) / 2) * (u - 0.1), x + lean * u, y - h * u);
          ctx.stroke();
        }
      px = [x, y, h, lean];
    }
    ctx.restore();
  }
  // Haze over all of it, thickest along the horizon.
  const h = ctx.createLinearGradient(0, horizon - 260, 0, horizon + 140);
  h.addColorStop(0, 'rgba(0,0,0,0)');
  h.addColorStop(0.6, `${b.fog}66`);
  h.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = h;
  ctx.fillRect(0, 0, W, H);
  // Fine grain: without it such soft shades show as steps.
  const img = ctx.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() + rnd() - 1) * 4;
    for (let k = 0; k < 3; k++) img.data[i + k] += n;
  }
  ctx.putImageData(img, 0, 0);
  return asTexture();
}

// What surrounds him, for the light that comes from everywhere and for what
// shines on the helmet, the leather and the steel: an overcast sky, dark ground,
// a big soft window of light on the key light's side (its long highlight is what
// shapes leather and painted steel) and a strip of cool sky behind each shoulder.
function portraitSurroundings() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vDir;\nvoid main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      float glow( vec3 d, vec3 at, float wide ) { return pow( max( 0.0, dot( d, normalize( at ) ) ), wide ); }
      void main() {
        vec3 d = normalize( vDir );
        vec3 c = mix( vec3( 0.10, 0.092, 0.08 ), vec3( 0.52, 0.58, 0.66 ), smoothstep( -0.25, 0.9, d.y ) );
        c += vec3( 4.4, 4.0, 3.4 ) * glow( d, vec3( -0.75, 0.62, 0.55 ), 14.0 );
        c += vec3( 2.2, 2.7, 3.3 ) * glow( d, vec3( 0.9, 0.42, -0.62 ), 18.0 );
        c += vec3( 1.5, 1.7, 1.9 ) * glow( d, vec3( -0.8, 0.5, -0.75 ), 18.0 );
        // (Light thrown back up from the ground in front of him, warm: it reaches under the helmet.)
        c += vec3( 0.5, 0.43, 0.35 ) * glow( d, vec3( -0.25, -0.3, 1.0 ), 3.0 );
        gl_FragColor = vec4( c, 1.0 );
      }`,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), mat));
  return scene;
}

// He is drawn on his own into a picture finer than the screen, with smoothed
// edges, and laid over the backdrop: how much finer, at most how many pixels,
// and how fine his shadows are, by the graphics level. (On a screen with fine
// pixels the canvas is as fine as the screen already.) Low draws him at the
// canvas's own fineness, as it always did.
const FINENESS = {
  low: { over: 1, pixels: 1.6e6, shadow: 1024 },
  medium: { over: 1.5, pixels: 3.2e6, shadow: 2048 },
  high: { over: 2, pixels: 5e6, shadow: 2048 },
};

// A card that can't keep up with the finer picture (this many slow frames
// running) draws him as Low does from then on. slowFrames: how many in a row
// there have been, after one that took `ms`; once it is enough it stays so, or
// the picture would go back and forth between the two.
export const SLOW_FRAMES = 20;
export const slowFrames = (soFar, ms) => (soFar >= SLOW_FRAMES ? soFar : ms > 45 ? soFar + 1 : 0);

export class SoldierPreview {
  // quality: a function giving the graphics level in use (settings.js), or none.
  constructor(renderer, { quality = null } = {}) {
    this.renderer = renderer;
    this.quality = quality;
    this.lib = new TextureLibrary(renderer, { size: 512 });
    // (His cloth is seen from close by here: as finely drawn as in a battle at
    // the higher levels. The guns' materials stay at half that.)
    this.slow = 0; // slow frames in a row
    const mat = soldierMaterial(this.lib, { cellSize: this._fine().over > 1 ? 512 : 256 });
    // (A portrait is of the face: his skin gets more of the soft light from all
    // round than his clothes do, so that it is not lost under the helmet.)
    if (mat.userData.skinLift) mat.userData.skinLift.value = 1.2;
    this.gunMats = makeGunMaterials(this.lib);
    const scene = new THREE.Scene();
    this.scene = scene;
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; // (for the pictures of guns)
    const around = portraitSurroundings();
    this.portraitEnv = pmrem.fromScene(around, 0.02).texture;
    around.traverse((o) => (o.geometry?.dispose(), o.material?.dispose()));
    pmrem.dispose();
    scene.environment = this.portraitEnv;
    scene.environmentIntensity = 0.55;
    // A portrait's lights. The key: high on the left, a little warm, the only one
    // whose shadows matter. The fill: soft and cool from ahead and to the right, low enough to reach a face
    // under its helmet, just enough to
    // see into the shadow side. Two lights from behind that draw a bright edge
    // round him and lift him off the backdrop, the stronger on the shadow side.
    const key = new THREE.DirectionalLight(0xffecd8, 3.7);
    key.position.set(-4.4, 4.4, 2.7);
    key.castShadow = true;
    const cam = key.shadow.camera;
    cam.left = cam.bottom = -1.5;
    cam.right = cam.top = 1.5;
    cam.near = 2;
    cam.far = 11;
    key.target.position.set(0, 0.92, 0);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.012;
    this.keyLight = key;
    const fill = new THREE.DirectionalLight(0xb4c6e0, 0.95);
    fill.position.set(2.2, 1.1, 4);
    const rim = new THREE.DirectionalLight(0xe4ecfa, 4.6);
    rim.position.set(3.0, 2.6, -3.4);
    const rim2 = new THREE.DirectionalLight(0xfff0dc, 2.6);
    rim2.position.set(-3.2, 2.4, -3.2);
    scene.add(key, key.target, fill, rim, rim2);
    // The ground: nothing but his shadow on it, and the dark where his boots
    // touch it; the backdrop shows through.
    const g = new THREE.PlaneGeometry(6, 6);
    g.rotateX(-Math.PI / 2);
    const groundMat = new THREE.ShadowMaterial({ color: 0x0b0a08, depthWrite: false });
    this.feet = { value: [new THREE.Vector4(), new THREE.Vector4()] }; // heel x, z and toe x, z
    groundMat.onBeforeCompile = (sh) => {
      sh.uniforms.uFeet = this.feet;
      sh.vertexShader = 'varying vec2 vXZ;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vXZ = position.xz;');
      sh.fragmentShader =
        `uniform vec4 uFeet[ 2 ];
        varying vec2 vXZ;
        // How dark the ground is d meters from the sole of a boot.
        float underFoot( vec4 f ) {
          vec2 ab = f.zw - f.xy;
          float h = clamp( dot( vXZ - f.xy, ab ) / max( dot( ab, ab ), 1e-6 ), 0.0, 1.0 );
          float d = length( vXZ - f.xy - ab * h );
          return 0.8 * exp( -d * d / 0.0045 ) + 0.42 * exp( -d * d / 0.045 );
        }
        ` +
        sh.fragmentShader.replace(
          'gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );',
          `float far = 1.0 - smoothstep( 0.15, 1.25, length( vXZ ) );
          float dark = ( 1.0 - getShadowMask() ) * 0.62 * far;
          dark = 1.0 - ( 1.0 - dark ) * ( 1.0 - min( 0.85, underFoot( uFeet[ 0 ] ) ) ) * ( 1.0 - min( 0.85, underFoot( uFeet[ 1 ] ) ) );
          gl_FragColor = vec4( color, dark );`,
        );
    };
    const ground = new THREE.Mesh(g, groundMat);
    ground.receiveShadow = true;
    scene.add(ground);
    // The backdrop and, over it, the picture of him: two flat pieces.
    this.flatCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const flat = (fragmentShader, uniforms, extra) => {
      const mat = new THREE.ShaderMaterial({
        vertexShader: 'varying vec2 vUv;\nuniform vec4 uBox;\nvoid main() { vUv = uv; gl_Position = vec4( mix( uBox.xy, uBox.zw, uv ), 0.0, 1.0 ); }',
        fragmentShader,
        uniforms: { uBox: { value: new THREE.Vector4(-1, -1, 1, 1) }, ...uniforms },
        depthTest: false,
        depthWrite: false,
        ...extra,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      mesh.frustumCulled = false;
      const sc = new THREE.Scene();
      sc.add(mesh);
      return { scene: sc, mat };
    };
    // (uMan: the middle of him across and his feet, uSpan: his height, all in
    // shares of the page: soft light in the haze behind his shoulders and a pool
    // of it on the ground round him.)
    this.back = flat(
      /* glsl */ `
      uniform sampler2D tBack;
      uniform vec4 uFit;
      uniform vec4 uMan;
      uniform vec3 uHaze;
      varying vec2 vUv;
      void main() {
        // (Up and down from the horizon, wherever on the page that is: uFit.)
        float up = vUv.y - uFit.w;
        vec3 c = texture2D( tBack, vec2( ( vUv.x - 0.5 ) * uFit.x + 0.5, 0.4 + up * ( up > 0.0 ? uFit.y : uFit.z ) ) ).rgb;
        vec2 p = ( vUv - vec2( uMan.x, uMan.y + uMan.z * 0.66 ) ) * vec2( uMan.w, 1.0 ) / uMan.z;
        float behind = exp( -dot( p, p ) * 1.9 );
        vec2 q = ( vUv - uMan.xy ) * vec2( uMan.w, 1.0 ) / uMan.z;
        q.y *= 3.6;
        float pool = exp( -dot( q, q ) * 2.6 );
        c = mix( c, uHaze, behind * 0.3 );
        c *= 1.0 + 0.55 * pool;
        gl_FragColor = linearToOutputTexel( vec4( c, 1.0 ) );
        // (A little noise: without it such soft shades show as steps.)
        float n = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
        gl_FragColor.rgb += ( n - 0.5 ) / 160.0;
      }`,
      { tBack: { value: null }, uFit: { value: new THREE.Vector4(1, 1, 1, 0.4) }, uMan: { value: new THREE.Vector4(0.5, 0.1, 0.8, 1.6) }, uHaze: { value: new THREE.Color() } },
      { toneMapped: false },
    );
    // (Each pixel of the page is the average of four points of the finer
    // picture, brought into the screen's range first: a bright edge against a
    // dark one then stays smooth.)
    this.over = flat(
      /* glsl */ `
      uniform sampler2D tMan;
      uniform vec2 uTap;
      varying vec2 vUv;
      vec4 tap( vec2 o ) {
        vec4 t = texture2D( tMan, vUv + o * uTap );
        if ( t.a < 0.002 ) return vec4( 0.0 );
        return vec4( toneMapping( t.rgb / t.a ) * t.a, t.a );
      }
      void main() {
        vec4 c = tap( vec2( -1.0, -1.0 ) ) + tap( vec2( 1.0, -1.0 ) ) + tap( vec2( -1.0, 1.0 ) ) + tap( vec2( 1.0, 1.0 ) );
        c *= 0.25;
        if ( c.a < 0.002 ) discard;
        gl_FragColor = vec4( linearToOutputTexel( vec4( c.rgb / c.a, 1.0 ) ).rgb * c.a, c.a );
      }`,
      { tMan: { value: null }, uTap: { value: new THREE.Vector2() } },
      { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor },
    );
    this.picture = null; // (the picture he is drawn into: _render)
    this.camera = new THREE.PerspectiveCamera(26, 1, 0.1, 40);
    // He stands on a turntable: turning him (on his own, or dragged) turns
    // the table, not the man. (Turned as a soldier, his feet stay put on the
    // ground and his legs twist until a foot steps round: in the preview that
    // read as twitching.)
    this.stand = new THREE.Group();
    scene.add(this.stand);
    // Facing the camera (models face -z), turned a little toward the light.
    this.yaw = Math.PI - 0.45;
    this.targetYaw = this.yaw;
    this.model = null;
    this.key = '';
    this.running = false;
    this.cx = 0.5;
    this.pictures = new Map();
    this._state = { stance: 0, stanceBlend: 0, speed: 0, localVelX: 0, localVelZ: 0, sprinting: false, onGround: true, yaw: 0, aimPitch: -0.05, aimYawOffset: 0, aiming: false, lean: 0, recoil: 0, action: null, actionT: 0, alive: true, deathT: 0, seated: false };
  }

  // The backdrop behind him (BACKDROPS): a painted sky with blurred shapes
  // in the haze, the ground fading into it.
  setBackdrop(name = 'dark') {
    const b = BACKDROPS[name] || BACKDROPS.dark;
    if (this.backdrop === b) return;
    this.backdrop = b;
    this.backTex?.dispose();
    this.backTex = paintBackdrop(b);
    const u = this.back.mat.uniforms;
    u.tBack.value = this.backTex;
    u.uHaze.value.set(b.haze || b.fog);
  }

  // Dress and arm the soldier (rebuilt only when something changed).
  // (loadout: all he carries, as weapon ids, so the gear on him is his own.)
  show({ faction, cls, seed, variant, primary, picks = null, loadout = null }) {
    const mid = modelId(primary, picks);
    const k = `${faction}|${cls}|${seed}|${variant}|${primary}|${mid}|${loadout ? loadout.join(',') : ''}`;
    if (k === this.key) return;
    this.key = k;
    if (this.model) {
      this.stand.remove(this.model.root);
      this.model.dispose?.();
    }
    const def = WEAPONS[primary];
    const kind = KIND[def?.type] || 'rifle';
    let m;
    try {
      m = new SoldierModel(faction, this.lib, { seed, lod: 0, cls, role: roleOf(def), variant, carry: loadout ? carryOf(loadout.map((id) => WEAPONS[id])) : null });
    } catch (e) {
      console.warn('Soldier preview failed', e);
      this.model = null;
      return;
    }
    if (mid) m.setWeapon(buildGun(mid, this.gunMats, { lod: 0 }), kind);
    m.setGround(() => 0);
    m.root.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    this.stand.add(m.root);
    this.model = m;
    // Settle into the pose (he faces the table's front; the table turns).
    this._state.yaw = 0;
    for (let i = 0; i < 90; i++) m.update(1 / 60, this._state);
  }

  // Stand him in the middle of el (a box on the page), the camera framing him there.
  frame(el) {
    this.el = el;
  }

  // Turn him by dragging across el.
  enableDrag(el) {
    let x0 = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest?.('button')) return; // (a button over him: its click, not a turn)
      x0 = e.clientX;
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (x0 === null) return;
      this.targetYaw += (e.clientX - x0) * 0.012;
      x0 = e.clientX;
    });
    const end = () => (x0 = null);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  start() {
    if (this.running) return;
    this.running = true;
    const r = this.renderer;
    this._saved = { tm: r.toneMapping, exp: r.toneMappingExposure, shadows: r.shadowMap.enabled, type: r.shadowMap.type, auto: r.shadowMap.autoUpdate };
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = true; // (a battle turns it off)
    let last = performance.now();
    const tick = () => {
      if (!this.running) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      this.slow = slowFrames(this.slow, now - last);
      last = now;
      this._render(dt);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.raf);
    const r = this.renderer;
    const s = this._saved;
    r.toneMapping = s.tm;
    r.toneMappingExposure = s.exp;
    r.shadowMap.enabled = s.shadows;
    r.shadowMap.type = s.type;
    r.shadowMap.autoUpdate = s.auto;
    r.setClearColor(0x000000, 1);
    r.clear();
  }

  _render(dt) {
    const r = this.renderer;
    const W = r.domElement.clientWidth || innerWidth,
      H = r.domElement.clientHeight || innerHeight;
    const size = r.getSize(new THREE.Vector2());
    if (Math.abs(size.x - W) > 1 || Math.abs(size.y - H) > 1) r.setSize(W, H, false);
    // Where he stands on the page.
    let cx = W / 2,
      bottom = H * 0.92,
      top = H * 0.12;
    if (this.el?.isConnected) {
      const b = this.el.getBoundingClientRect();
      if (b.width > 40 && b.height > 80) {
        cx = b.left + b.width / 2;
        top = b.top + b.height * 0.07;
        // On a small window the name plate and his badges stand in a column at
        // the left (styles.css): he has the rest of the box to himself, from top
        // to bottom, instead of standing small behind them.
        const plates = [...this.el.querySelectorAll('.fe-nameplate, .hx-badges')].map((e) => e.getBoundingClientRect()).filter((r) => r.height);
        const right = Math.max(b.left, ...plates.map((r) => r.right));
        const beside = plates.length > 0 && right < b.left + b.width * 0.68 && plates.every((r) => r.left < b.left + b.width * 0.1);
        if (beside) {
          cx = (right + b.right) / 2;
          top = b.top + b.height * 0.03;
        }
        // Feet above whatever sits under him (the name plate, or his badge),
        // if it is in the lower half of the box.
        const under = beside ? [] : plates.filter((r) => r.top > b.top + b.height * 0.5);
        bottom = under.length ? Math.min(b.bottom, ...under.map((r) => r.top)) - b.height * 0.035 : b.bottom - b.height * 0.04;
      }
    }
    const cam = this.camera;
    cam.aspect = W / H;
    // Frame a 2 m tall man from top to bottom of the box, from 5.2 m away.
    const dist = 5.2;
    const tall = Math.max(0.2 * H, bottom - top);
    cam.fov = (2 * Math.atan(((2.05 * H) / tall / 2) / dist) * 180) / Math.PI;
    const midY = (top + bottom) / 2;
    cam.position.set(0, 1.12, dist);
    cam.lookAt(0, 0.98, 0);
    // Only the part of the page he can reach is drawn finely: his height and a
    // little more, and a rifle's length to either side.
    const x0 = Math.max(0, Math.floor(cx - tall * 0.6)),
      x1 = Math.min(W, Math.ceil(cx + tall * 0.6)),
      y0 = Math.max(0, Math.floor(top - tall * 0.05)),
      y1 = Math.min(H, Math.ceil(bottom + tall * 0.1));
    this._step(dt);
    const ratio = r.getPixelRatio();
    const man = x1 - x0 > 8 && y1 - y0 > 8;
    if (man) {
      // The view centered on the box: shift the image so the soldier stands there.
      cam.setViewOffset(W, H, W / 2 - cx + x0, H / 2 - midY + y0, x1 - x0, y1 - y0);
      cam.updateProjectionMatrix();
      const f = this._fine();
      const over = Math.max(1, Math.min(ratio >= 1.5 ? 1 : f.over, Math.sqrt(f.pixels / ((x1 - x0) * (y1 - y0))) / ratio));
      const w = Math.round((x1 - x0) * ratio * over),
        h = Math.round((y1 - y0) * ratio * over);
      if (!this.picture) this.picture = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
      else if (this.picture.width !== w || this.picture.height !== h) this.picture.setSize(w, h);
      const sh = this.keyLight.shadow;
      if (sh.mapSize.x !== f.shadow) {
        sh.mapSize.set(f.shadow, f.shadow);
        sh.map?.dispose();
        sh.map = null;
      }
      this._placeFeet();
      const clear = r.getClearColor(new THREE.Color()),
        alpha = r.getClearAlpha();
      r.setClearColor(0x000000, 0);
      r.setRenderTarget(this.picture);
      r.clear();
      r.render(this.scene, cam);
      r.setClearColor(clear, alpha);
      const o = this.over.mat.uniforms;
      o.tMan.value = this.picture.texture;
      o.uBox.value.set((x0 / W) * 2 - 1, 1 - (y1 / H) * 2, (x1 / W) * 2 - 1, 1 - (y0 / H) * 2);
      const t = over > 1.1 ? 0.25 / ratio : 0; // (a quarter of a screen pixel each way)
      o.uTap.value.set(t / (x1 - x0), t / (y1 - y0));
    }
    const u = this.back.mat.uniforms;
    u.uMan.value.set(cx / W, 1 - bottom / H, tall / H, W / H);
    // The painted backdrop keeps its shape (cut to fit the page, not stretched)
    // and its horizon, 0.4 up the picture, stays level with his waist wherever
    // he stands on the page: set by the page alone, on a small window he stood
    // in the sky.
    const fit = (W / H / (16 / 9)) * 0.98;
    const across = Math.min(0.98, fit),
      along = Math.min(0.98, (0.98 * 0.98) / fit);
    const horizon = Math.min(0.9, 1 - bottom / H + (0.4 * tall) / H);
    u.uFit.value.set(across, Math.min(along, 0.59 / (1 - horizon)), Math.min(along, 0.39 / horizon), horizon);
    r.setRenderTarget(null);
    r.render(this.back.scene, this.flatCam);
    if (man) {
      const auto = r.autoClear;
      r.autoClear = false;
      r.render(this.over.scene, this.flatCam);
      r.autoClear = auto;
    }
  }

  // How finely to draw him (FINENESS), by the graphics level in use.
  // (tests/soldierPreview.test.js)
  _fine() {
    if (this.slow >= SLOW_FRAMES) return FINENESS.low;
    const q = this.quality?.();
    return FINENESS[!q ? 'high' : q.shadowMapSize < 2048 || !q.shadows ? 'low' : q.aa === 'fxaa' ? 'medium' : 'high'];
  }

  // Where his boots are, for the dark under them.
  _placeFeet() {
    const v = this.feet.value;
    [B.footL, B.footR].forEach((i, k) => {
      const e = this.model?.bones[i]?.matrixWorld.elements;
      if (!e) return v[k].set(9, 9, 9, 9);
      // (The ankle; the boot runs 6 cm behind it and 17 cm ahead, along its -z.)
      const l = Math.hypot(e[8], e[10]) || 1;
      const fx = -e[8] / l,
        fz = -e[10] / l;
      v[k].set(e[12] - fx * 0.05, e[14] - fz * 0.05, e[12] + fx * 0.15, e[14] + fz * 0.15);
    });
  }

  // One frame of his idle (breathing) and of the turntable's turn.
  _step(dt) {
    this.targetYaw += dt * 0.05; // a slow turn on his own
    this.yaw += (this.targetYaw - this.yaw) * Math.min(1, dt * 8);
    this.stand.rotation.y = this.yaw;
    if (this.model) this.model.update(dt, this._state);
  }

  // A side view of a gun on a clear background, muzzle to the right (data: URL).
  gunPicture(id, w = 240, h = 80, picks = null) {
    const mid = modelId(id, picks);
    if (!mid) return '';
    const key = `${mid}@${w}x${h}`;
    if (this.pictures.has(key)) return this.pictures.get(key);
    const gun = buildGun(mid, this.gunMats, { lod: 0 });
    // Binoculars read best from behind and a little to the side and above (the
    // two eyecups side by side, the halves running off behind them). A kit or
    // tool is modeled as the hand holds it: meta.picture turns it to show its
    // face, lying along.
    if (gun.meta.binoculars) gun.root.rotation.set(0.35, Math.PI / 2 - 0.6, 0, 'YXZ');
    if (gun.meta.picture) gun.root.rotation.set(...gun.meta.picture);
    const scene = this._pictureScene(gun.root);
    const box = new THREE.Box3().setFromObject(gun.root);
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    // Seen from its right side (+x), muzzle (-z) to the right.
    const len = Math.max(s.z, (s.y * w) / h) * 1.08;
    const cam = new THREE.OrthographicCamera(-len / 2, len / 2, (len * h) / w / 2, (-len * h) / w / 2, 0.01, 10);
    cam.position.set(c.x + 3, c.y, c.z);
    cam.lookAt(c);
    const url = this._snapshot(scene, cam, w, h);
    this.pictures.set(key, url);
    return url;
  }

  // The part an upgrade (u...) or a round (a...) fits to this gun (barrel, bolt,
  // spring, trigger group, sights, scope, cartridge), seen from three quarters
  // and filling a picture on a clear background (data: URL). Guns that take the
  // same part share its picture.
  partPicture(gun, upgradeId, w = 160, h = 110) {
    const part = partOf(gun, upgradeId);
    if (!part) return '';
    const key = `part:${partKey(part)}@${w}x${h}`;
    if (this.pictures.has(key)) return this.pictures.get(key);
    const built = buildPart(part, this.gunMats, { lod: 0 });
    const scene = this._pictureScene(built.root);
    const view = built.meta.view || {};
    const cam = frameView(built.root, view.dir || [0.7, 0.5, 0.5], view.fov || 20, w / h, 0.88, view.focus);
    const url = this._snapshot(scene, cam, w, h);
    this.pictures.set(key, url);
    return url;
  }

  // A scene for a picture: obj under a warm key light and a cool fill.
  _pictureScene(obj) {
    const scene = new THREE.Scene();
    scene.environment = this.env;
    scene.environmentIntensity = 0.6;
    const k = new THREE.DirectionalLight(0xfff0dc, 2.4);
    k.position.set(2, 3, 1);
    const f = new THREE.DirectionalLight(0xc0d0e8, 0.8);
    f.position.set(2, -1, -2);
    scene.add(k, f, new THREE.AmbientLight(0xffffff, 0.25), obj);
    obj.updateMatrixWorld(true);
    return scene;
  }

  // Render a picture scene on a clear background (data: URL), then free its
  // geometry.
  _snapshot(scene, cam, w, h) {
    const r = this.renderer;
    // Twice the size, scaled down for smooth edges.
    const rt = new THREE.WebGLRenderTarget(w * 2, h * 2, { colorSpace: THREE.SRGBColorSpace });
    const saved = { clear: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha() };
    r.setRenderTarget(rt);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(scene, cam);
    const px = new Uint8Array(w * 2 * h * 2 * 4);
    r.readRenderTargetPixels(rt, 0, 0, w * 2, h * 2, px);
    r.setRenderTarget(null);
    r.setClearColor(saved.clear, saved.alpha);
    rt.dispose();
    scene.traverse((o) => o.geometry?.dispose?.());
    const big = document.createElement('canvas');
    big.width = w * 2;
    big.height = h * 2;
    const bctx = big.getContext('2d');
    const img = bctx.createImageData(w * 2, h * 2);
    // (Rows come bottom up.)
    for (let y = 0; y < h * 2; y++) img.data.set(px.subarray((h * 2 - 1 - y) * w * 8, (h * 2 - y) * w * 8), y * w * 8);
    bctx.putImageData(img, 0, 0);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const octx = out.getContext('2d');
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(big, 0, 0, w, h);
    return out.toDataURL('image/png');
  }

  dispose() {
    this.stop();
    if (this.model) this.stand.remove(this.model.root);
    this.scene.traverse((o) => {
      o.geometry?.dispose?.();
    });
    for (const f of [this.back, this.over]) {
      f.mat.dispose();
      f.scene.children[0].geometry.dispose();
    }
    this.picture?.dispose();
    this.backTex?.dispose();
    this.keyLight.shadow.map?.dispose();
    this.portraitEnv.dispose();
    this.env.dispose();
    this.lib.dispose?.();
  }
}
