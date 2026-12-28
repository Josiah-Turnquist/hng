// Grass under a vehicle stays under its floor. The floors of the open cars are
// 40 to 50 cm above the ground and the meadows grow knee-high, so blades stood
// up through the floor between the knees of the soldiers sitting there. Told
// here to the grass (world/vegetation/materials.js, makeGroundMaterial): the
// nearest few floors, each as three rows that turn a point on the map into
// (across, height over the floor, along), across and along 1 at the edge.
// Only drawn: nothing in the game asks the grass how tall it is.

// [x0, x1, z0, z1, height of the underside], in the model's own meters.
const FLOORS = {
  willys_mb: [-0.72, 0.72, -1.6, 1.43, 0.46],
  kubelwagen: [-0.65, 0.65, -1.7, 1.84, 0.39],
  gaz67: [-0.6, 0.6, -1.6, 1.44, 0.47],
  opel_blitz: [-1.05, 1.05, -2.4, 3.24, 0.86],
};
const BOAT_HALF = 0.26; // half the width of a sidecar's body
const BOAT_FLOOR = 0.17;
const AROUND = 0.16; // clumps this near outside the edge lean in over it
const NEAR = 60; // farther off than this nobody can tell
export const FLOORS_MAX = 4;

const floorOf = (v) => {
  const s = v.def.sidecar;
  return s ? [s.boatX - BOAT_HALF, s.boatX + BOAT_HALF, s.nose, s.tail, BOAT_FLOOR] : FLOORS[v.def.id];
};

const near = [];
// rows: 3 * FLOORS_MAX Vector4. Returns how many floors were written.
export function writeFloors(vehicles, eye, rows) {
  near.length = 0;
  for (const v of vehicles) {
    const e = v.model?.root.matrixWorld.elements;
    // (Rolled over, it presses the grass down some other way.)
    if (!e || e[5] < 0.5 || !(v.grassFloor ??= floorOf(v) || null)) continue;
    const d = (e[12] - eye.x) ** 2 + (e[13] - eye.y) ** 2 + (e[14] - eye.z) ** 2;
    if (d < NEAR * NEAR) near.push([d, v, e]);
  }
  near.sort((a, b) => a[0] - b[0]);
  const n = Math.min(near.length, FLOORS_MAX);
  for (let i = 0; i < n; i++) {
    const [, v, e] = near[i];
    const [x0, x1, z0, z1, y] = v.grassFloor;
    const row = (at, axis, mid, half) => {
      const a = e[axis] / half,
        b = e[axis + 1] / half,
        c = e[axis + 2] / half;
      rows[at].set(a, b, c, -(a * e[12] + b * e[13] + c * e[14]) - mid / half);
    };
    row(i * 3, 0, (x0 + x1) / 2, (x1 - x0) / 2 + AROUND);
    row(i * 3 + 1, 4, y, 1);
    row(i * 3 + 2, 8, (z0 + z1) / 2, (z1 - z0) / 2 + AROUND);
  }
  return n;
}
