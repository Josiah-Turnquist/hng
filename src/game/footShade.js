// The soft dark on the ground under soldiers: where the boots touch it, and the
// wider, fainter patch where a man keeps the sky's light off it (his whole
// length when he lies down). It is what makes a man stand on the ground rather
// than in front of it, in the shade, beyond the reach of the sun's shadows and
// at graphics levels without contact shadows. All the soldiers' patches are one
// draw call: a small flat piece each, laid along the slope of what is under him.
// It goes as he leaves that: jumping, climbing down from a lorry, thrown from a
// saddle or lying dead across a bonnet, he has none. (It once stayed at the
// height of his feet or his seat, a dark disc through his hips.)
//
//   shade.add(s, dist);   // each soldier, each frame, once he is posed
//   shade.add(null);      // (a man who is not to be seen)
//   shade.under(v, dist); // each vehicle, each frame: what it stands on is dark too
import * as THREE from 'three';
import { B, BIND } from '../actors/soldierRig.js';

const MAX = 224; // soldiers and vehicles
const CLEAR = 0.4; // m: this far off the ground he shades it no more
const FAR = 140; // m: beyond this the patch is smaller than a pixel or two

const VERT = /* glsl */ `
attribute vec4 iAt; // the middle (world), half the size of the piece
attribute vec4 iA; // two lines on the ground, x z x z from the middle: the boots
attribute vec4 iB; // (lying: the trunk and the legs)
attribute vec4 iLook; // how far the dark reaches from the lines (m), how dark along each, how dark the wide patch
attribute vec2 iSlope;
varying vec2 vAt;
flat varying vec4 vA;
flat varying vec4 vB;
flat varying vec4 vLook;
flat varying float vSize;
void main() {
  vec2 q = position.xz * iAt.w;
  vAt = q;
  vA = iA;
  vB = iB;
  vLook = iLook;
  vSize = iAt.w;
  gl_Position = projectionMatrix * viewMatrix * vec4( iAt.x + q.x, iAt.y + 0.015 + dot( q, iSlope ), iAt.z + q.y, 1.0 );
}`;
const FRAG = /* glsl */ `
varying vec2 vAt;
flat varying vec4 vA;
flat varying vec4 vB;
flat varying vec4 vLook;
flat varying float vSize;
float toLine( vec4 l ) {
  vec2 ab = l.zw - l.xy;
  vec2 d = vAt - l.xy - ab * clamp( dot( vAt - l.xy, ab ) / max( dot( ab, ab ), 1e-6 ), 0.0, 1.0 );
  return dot( d, d );
}
void main() {
  float r2 = vLook.x * vLook.x;
  float a = toLine( vA );
  float b = toLine( vB );
  float wide = vLook.w * exp( - min( a, b ) / ( r2 * 9.0 ) );
  float open = ( 1.0 - vLook.y * exp( - a / r2 ) ) * ( 1.0 - vLook.z * exp( - b / r2 ) ) * ( 1.0 - wide );
  // (Down to nothing before the edge of the piece.)
  float edge = 1.0 - smoothstep( 0.6, 1.0, length( vAt ) / vSize );
  gl_FragColor = vec4( 0.0, 0.0, 0.0, ( 1.0 - open ) * edge );
}`;

const _v = new THREE.Vector3(),
  _f = new THREE.Vector3();

export class FootShade {
  constructor(world) {
    this.world = world;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = {};
    for (const [name, n] of [['iAt', 4], ['iA', 4], ['iB', 4], ['iLook', 4], ['iSlope', 2]]) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      this.attrs[name] = a;
    }
    g.instanceCount = 0;
    this.geo = g;
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    mat.name = 'foot shade';
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = 'foot shade';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1; // (first of the see-through things)
    // The list starts over with the first soldier after it was drawn.
    this.drawn = false;
    this.mesh.onAfterRender = () => (this.drawn = true);
    world.add(this.mesh);
    world.footShade = this;
  }

  _over() {
    if (!this.drawn) return;
    this.drawn = false;
    this.geo.instanceCount = 0;
  }

  // v: a vehicle, as it stands or drives. In the shade, where the sun draws no shadow
  // of it, a jeep hung over the cobbles as if it had been stuck on the picture.
  under(v, dist = 0) {
    this._over();
    const i = this.geo.instanceCount,
      far = 1 - THREE.MathUtils.smoothstep(dist, FAR, FAR * 1.4);
    if (!(far > 0) || i >= MAX || !v.model.root.visible) return;
    const hf = this.world.hf,
      { position: at, quaternion: q } = v.body,
      [wide, , long] = v.def.dims,
      up = 1 - 2 * (q.x * q.x + q.z * q.z);
    // Along it and across it, over the ground.
    let fx = 2 * (q.x * q.z + q.w * q.y),
      fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    const l = Math.hypot(fx, fz);
    if (up < 0.5 || l < 0.3) return;
    fx /= l;
    fz /= l;
    // (Its middle, not where its weight is: that lies further forward, or back.)
    const car = v.rig ? v.partPivots?.wheelS?.x || 0 : 0, // (an outfit: how far out its sidecar's wheel is)
      mid = _v.set(car / 2, 0, 0).applyMatrix4(v.model.root.matrixWorld),
      x = mid.x,
      z = mid.z,
      a = long * 0.36,
      b = v.isBike && !v.rig ? 0.02 : car ? Math.abs(car) / 2 - 0.2 : wide * 0.36;
    // The ground under it: a flat piece laid through the heights at its four corners.
    const h = (s, o) => hf.getHeight(x + fx * a * s + fz * b * o, z + fz * a * s - fx * b * o);
    const A = h(1, 1),
      C = h(1, -1),
      D = h(-1, 1),
      E = h(-1, -1),
      y = (A + C + D + E) / 4,
      along = (A + C - D - E) / (4 * a),
      across = b > 0.1 ? (A - C + D - E) / (4 * b) : 0;
    // (On a bridge, in the air or in the river it has none.)
    const off = Math.abs(mid.y - y);
    const k = far * (1 - THREE.MathUtils.smoothstep(off, 0.12, CLEAR)) * (v.waterDepth > 0.05 ? 0 : 1) * (this.world.quality?.ssao ? 0.85 : 1);
    if (k <= 0) return;
    const { iAt, iA, iB, iLook, iSlope } = this.attrs;
    const bump = Math.min(0.06, Math.abs(A - C - D + E) / 4);
    iAt.setXYZW(i, x, y + bump, z, Math.hypot(long, wide) * 0.72 + 0.3);
    iSlope.setXY(i, along * fx + across * fz, along * fz - across * fx);
    iA.setXYZW(i, -fx * a - fz * b, -fz * a + fx * b, fx * a - fz * b, fz * a + fx * b);
    iB.setXYZW(i, -fx * a + fz * b, -fz * a - fx * b, fx * a + fz * b, fz * a - fx * b);
    if (v.isBike && !v.rig) iLook.setXYZW(i, 0.08, 0.35 * k, 0.35 * k, 0.3 * k);
    else iLook.setXYZW(i, wide * 0.11, 0.34 * k, 0.34 * k, 0.5 * k);
    for (const o of [iAt, iA, iB, iLook, iSlope]) o.needsUpdate = true;
    this.geo.instanceCount = i + 1;
  }

  // s: the soldier (his model posed for this frame), or null for one not seen.
  // dist: how far off he is (m).
  add(s, dist = 0) {
    this._over();
    const i = this.geo.instanceCount;
    if (!s || dist > FAR || i >= MAX) return;
    const m = s.model;
    const root = m.root.position;
    // (Which way he faces, from his turn as a whole: tilted with a machine he gets
    // off, rotation.y alone can be the wrong way round.)
    const q = m.root.quaternion;
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
    const c = Math.cos(yaw),
      n = Math.sin(yaw);
    const x = root.x + m.mp.p[B.hips].x * c + m.mp.p[B.hips].z * n,
      z = root.z - m.mp.p[B.hips].x * n + m.mp.p[B.hips].z * c;
    // The height and the slope under his middle; a floor or a bridge is level.
    const hf = this.world.hf;
    const h = hf.getHeight(x, z);
    const under = s.view?.under ? s.view.under.at(x, z) : Math.abs(h - root.y) < 0.35 ? h : root.y;
    const ground = Math.abs(h - under) < 0.05;
    const sx = ground ? (hf.getHeight(x + 0.4, z) - hf.getHeight(x - 0.4, z)) / 0.8 : 0,
      sz = ground ? (hf.getHeight(x, z + 0.4) - hf.getHeight(x, z - 0.4)) / 0.8 : 0;
    const over = root.y - under;
    // A point of the body, as the pose has it now: across and along the ground
    // from his root, and its height over the root.
    const at = (bone) => {
      const p = m.mp.p[bone];
      return _v.set(p.x * c + p.z * n, p.y, -p.x * n + p.z * c);
    };
    const { iAt, iA, iB, iLook, iSlope } = this.attrs;
    // Lying down (crawling, or dead) or on his feet: by how low the hips are
    // over the feet or the head over the hips.
    const lying = Math.abs(m.mp.p[B.head].y - m.mp.p[B.hips].y) < 0.32;
    const mid = at(B.hips);
    const mx = mid.x,
      mz = mid.z,
      hipY = mid.y;
    let size = 0.85,
      off; // how far the lowest of him is off the ground (m)
    if (lying) {
      size = 1.5;
      const h = at(B.head);
      iA.setXYZW(i, h.x - mx, h.z - mz, 0, 0);
      const l = at(B.footL),
        lx = l.x,
        lz = l.z,
        r = at(B.footR);
      iB.setXYZW(i, 0, 0, (lx + r.x) / 2 - mx, (lz + r.z) / 2 - mz);
      const { p } = m.mp;
      off = over + Math.min(p[B.hips].y - 0.14, p[B.head].y - 0.12, p[B.footL].y - 0.1, p[B.footR].y - 0.1);
      iLook.setXYZW(i, 0.24, 0.6, 0.54, 0.3);
    } else {
      off = Infinity;
      // The boots: from the heel to the toe, fainter as a foot leaves the ground.
      const foot = (bone, out) => {
        const p = at(bone);
        const x = p.x - mx,
          z = p.z - mz,
          up = p.y - BIND[bone].y;
        // (On a slope one foot stands lower than the other.)
        off = Math.min(off, up + over - x * sx - z * sz);
        const f = _f.set(0, 0, -1).applyQuaternion(m.mp.q[bone]);
        const fx = f.x * c + f.z * n,
          fz = -f.x * n + f.z * c;
        out.setXYZW(i, x - fx * 0.05, z - fz * 0.05, x + fx * 0.15, z + fz * 0.15);
        return Math.max(0, 1 - Math.max(0, up) / 0.22);
      };
      const l = foot(B.footL, iA),
        r = foot(B.footR, iB);
      // (Crouched, he keeps more of the sky off.)
      const low = THREE.MathUtils.clamp((0.95 - hipY) / 0.5, 0, 1);
      iLook.setXYZW(i, 0.105, 0.6 * l, 0.6 * r, 0.3 + 0.12 * low);
    }
    const near = 1 - THREE.MathUtils.smoothstep(off, 0.1, CLEAR);
    if (near <= 0) return;
    iAt.setXYZW(i, x, under, z, size);
    iSlope.setXY(i, sx, sz);
    // Fainter far off, and where the picture gets contact shadows of its own.
    const k = near * (1 - THREE.MathUtils.smoothstep(dist, FAR * 0.6, FAR)) * (this.world.quality?.ssao ? 0.85 : 1);
    iLook.setY(i, iLook.getY(i) * k);
    iLook.setZ(i, iLook.getZ(i) * k);
    iLook.setW(i, iLook.getW(i) * k);
    for (const a of [iAt, iA, iB, iLook, iSlope]) a.needsUpdate = true;
    this.geo.instanceCount = i + 1;
  }
}
