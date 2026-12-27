// The links of a tank's track as drawn (src/vehicles/trackMesh.js): no
// daylight between one and the next, along the whole of the track.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride } from '../tools/seatScene.mjs';

test('the links of a track meet: the ground is not seen through it', () => {
  const warn = console.warn;
  console.warn = () => {};
  const M = new THREE.Matrix4(),
    p = new THREE.Vector3();
  for (const id of ['m4a1_sherman', 'm5a1_stuart', 'panzer4_h', 'tiger1', 't34_76', 't34_85']) {
    const r = new Ride(id, []);
    r.run(1).run(0.1, 0, 0, { draw: true });
    const t = r.v.tracksRenderer || r.v.trackRenderer || r.v.trackMesh || Object.values(r.v).find((x) => x?.meshes && x.pitch && x.count);
    const at = t.meshes[0].geometry.attributes.position;
    let zMax = 0;
    for (let i = 0; i < at.count; i++) if (at.getY(i) > 0 && Math.abs(at.getX(i)) > t.width * 0.45) zMax = Math.max(zMax, Math.abs(at.getZ(i)));
    const ends = (i, z) => (t.meshes[0].getMatrixAt(i, M), p.set(0, t.thick / 2, z).applyMatrix4(M).clone());
    let worst = 0;
    for (let i = 0; i < t.count; i++) {
      const j = (i + 1) % t.count;
      const gap = ends(i, 0).distanceTo(ends(j, 0)) - 2 * zMax;
      worst = Math.max(worst, gap);
    }
    assert.ok(worst < 0.004, `${id}: ${(worst * 100).toFixed(1)} cm between two links`);
  }
  console.warn = warn;
});
