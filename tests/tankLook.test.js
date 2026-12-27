// How the tanks look (src/vehicles/weather.js, models/markings.js): field
// wear painted from where each point is on the vehicle, and national markings
// laid on the hull and turret.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildVehicle, instanceVehicle, makeVehicleMaterials } from '../src/vehicles/models/index.js';
import { charModel } from '../src/vehicles/effects.js';

const textures = () => ({ standard: () => new THREE.MeshStandardMaterial(), get: () => ({}) });
const TANKS = { m4a1_sherman: ['star', 4], m5a1_stuart: ['star', 4], panzer4_h: ['cross', 2], tiger1: ['cross', 2], t34_76: ['redStar', 2], t34_85: ['redStar', 2] };

test('every mesh of a vehicle knows where its points are on the vehicle, for its field wear', () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    for (const id of [...Object.keys(TANKS), 'willys_mb', 'opel_blitz', 'r75_sidecar']) {
      const v = buildVehicle(id, textures());
      const box = new THREE.Box3().setFromObject(v.root);
      let meshes = 0;
      v.root.traverse((o) => {
        if (!o.isMesh) return;
        meshes++;
        const a = o.geometry.attributes.aModel;
        assert.ok(a && a.itemSize === 4 && a.count === o.geometry.attributes.position.count, `${id}: ${o.name || 'a mesh'} has its places`);
        // (w marks them as baked: 2, one more on a wheel, two more on rubber and engine castings; y is the height above the ground.)
        const want = 2 + (/^(wheel|road|roller|sprocket|idler)/.test(o.parent.name) ? 1 : 0) + (['rubberTire', 'alu'].includes(o.material.name) ? 2 : 0);
        for (const i of [0, a.count >> 1, a.count - 1]) {
          assert.equal(a.getW(i), want, `${id}: ${o.parent.name}`);
          assert.ok(a.getY(i) > box.min.y - 0.01 && a.getY(i) < box.max.y + 0.01, `${id}: a point ${a.getY(i).toFixed(2)} m up`);
        }
      });
      assert.ok(meshes > 5);
      // The paint carries the wear; a copy made for a damaged vehicle keeps it.
      const paint = Object.values(v.mats).find((m) => m.userData?.vehWeather === 'paint');
      assert.ok(paint, `${id}: a weathered paint`);
    }
  } finally {
    console.warn = warn;
  }
});

test('each tank carries its markings on both sides, laid on its own skin; a wreck burns them dark', () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    for (const [id, [kind, sides]] of Object.entries(TANKS)) {
      const v = buildVehicle(id, textures());
      const marks = [];
      v.root.traverse((o) => o.userData.marking && marks.push(o));
      assert.ok(marks.length >= 1, `${id}: marked`);
      let left = 0,
        right = 0;
      v.root.updateMatrixWorld(true);
      const p = new THREE.Vector3();
      const half = v.meta.bounds.max[0];
      for (const m of marks) {
        assert.equal(m.material.name, `marking-${kind}`, id);
        const pos = m.geometry.attributes.position;
        assert.ok(pos.count >= 6, `${id}: ${pos.count / 3} triangles`);
        for (let i = 0; i < pos.count; i++) {
          p.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
          // On a side of the tank, not floating off it nor sunk through to the middle.
          assert.ok(Math.abs(p.x) > 0.5 && Math.abs(p.x) < half + 0.02, `${id}: a marking at x ${p.x.toFixed(2)}`);
          if (p.x < 0) left++;
          else right++;
        }
      }
      assert.ok(left > 0 && right > 0, `${id}: on both sides (${left} and ${right} points)`);
      assert.ok(marks.length * 2 >= sides / 2, id);
      // A copy for the battle keeps them as markings; burnt out, they go nearly black.
      const copy = instanceVehicle(id, textures());
      const copied = [];
      copy.root.traverse((o) => o.userData.marking && copied.push(o));
      assert.equal(copied.length, marks.length, `${id}: the copy has them`);
      charModel({ model: copy, def: {}, game: null });
      for (const m of copied) assert.ok(m.material.color.r < 0.06, `${id}: a burnt marking at ${m.material.color.r.toFixed(2)}`);
    }
  } finally {
    console.warn = warn;
  }
});

test('no lamp, casting or plating of a machine is near white', () => {
  const mats = makeVehicleMaterials(textures());
  for (const k of ['lamp', 'alu', 'chrome']) {
    const c = mats[k].color;
    assert.ok(Math.max(c.r, c.g, c.b) < 0.27, `${k}: ${c.getHexString()}`); // (linear: half of it on screen)
  }
});

test('the lorry can be seen into and out of: nothing but glass between its driver and the windows', () => {
  const v = buildVehicle('opel_blitz', textures());
  v.root.updateMatrixWorld(true);
  const eye = new THREE.Vector3(-0.45, 1.95, -0.4);
  const ray = new THREE.Raycaster();
  const met = (from, to) => {
    ray.set(from, to.clone().sub(from).normalize());
    ray.far = from.distanceTo(to);
    return ray.intersectObject(v.root, true).filter((h) => h.object.material !== v.mats.glass).map((h) => h.object.parent.name);
  };
  // (Ahead, out by either side window, and back from out there: metal is only drawn on its outer face.)
  for (const at of [[-0.45, 1.8, -4.5], [-3, 1.85, -0.5], [3, 1.85, -0.6]]) {
    const p = new THREE.Vector3(...at);
    assert.deepEqual(met(eye, p), [], `out to ${at}`);
    assert.deepEqual(met(p, eye), [], `in from ${at}`);
  }
  // Up through the roof there is metal, seen from below and from above.
  assert.ok(met(eye, new THREE.Vector3(-0.45, 4, -0.4)).length && met(new THREE.Vector3(-0.45, 4, -0.4), eye).length);
});

test('the jeep carries its star on both sides and on the bonnet, in one mesh', () => {
  const v = buildVehicle('willys_mb', textures());
  const marks = [];
  v.root.traverse((o) => o.userData.marking && marks.push(o));
  assert.equal(marks.length, 1);
  const { position: pos, normal: n } = marks[0].geometry.attributes;
  const at = { left: 0, right: 0, top: 0 };
  for (let i = 0; i < pos.count; i++) at[n.getY(i) > 0.7 ? 'top' : pos.getX(i) < 0 ? 'left' : 'right']++;
  assert.ok(at.left && at.right && at.top, JSON.stringify(at));
});

test('a motorcycle wheel is seen through between its spokes, and a car wheel shows its painted disc', () => {
  const ray = new THREE.Raycaster();
  // What is met first straight in at the wheel from its outer side, round a circle on it.
  const met = (id, part, at) => {
    const v = buildVehicle(id, textures());
    v.root.updateMatrixWorld(true);
    const w = v.parts[part],
      c = new THREE.Vector3().setFromMatrixPosition(w.matrixWorld),
      s = Math.sign(c.x) || 1;
    return Array.from({ length: 90 }, (_, i) => {
      const a = (i / 90) * 2 * Math.PI;
      ray.set(new THREE.Vector3(c.x + s, c.y + Math.sin(a) * at, c.z + Math.cos(a) * at), new THREE.Vector3(-s, 0, 0));
      return ray.intersectObject(w, true)[0]?.object.material.name || '';
    });
  };
  for (const id of ['wla', 'r75', 'm72']) {
    const list = met(id, 'wheelF', 0.17);
    assert.ok(!list.includes('rubberTire') && list.filter((x) => !x).length > 45, `${id}: ${list.filter((x) => !x).length} of 90 clear`);
  }
  for (const [id, part] of [['willys_mb', 'wheelFL'], ['willys_mb', 'wheelRR'], ['kubelwagen', 'wheelFR'], ['gaz67', 'wheelFL'], ['opel_blitz', 'wheelFR']]) {
    assert.ok(met(id, part, 0.15).every((x) => x.startsWith('paint')), `${id} ${part}: its disc`);
  }
});
