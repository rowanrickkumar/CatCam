// Tests for core.js. Everything is synthesized locally: no fixtures, no DOM,
// no imports beyond node:test/node:assert.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  pt,
  add,
  sub,
  scale,
  mid,
  dist,
  dist2,
  angleDeg,
  fingerExtended,
  handPoints,
  fingerStates,
  indexOnly,
  rot,
  yawFromMatrix,
  pitchFromMatrix,
  rollFromMatrix,
  pitchYawFromMatrix,
  asinYawFromMatrix,
  percentile,
  median,
  medianOf,
  clamp,
  fmt,
  signed,
} from "../core.js";

// --- helpers ---------------------------------------------------------------

const EPS = 1e-9;
const near = (actual, expected, eps = EPS) =>
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `expected ${actual} ~= ${expected}`,
  );

const DEG = Math.PI / 180;

/** Rotate a 2D direction by `deg`. */
function turn(dx, dy, deg) {
  const t = deg * DEG;
  return {
    x: dx * Math.cos(t) - dy * Math.sin(t),
    y: dx * Math.sin(t) + dy * Math.cos(t),
  };
}

const FINGER_LAYOUT = {
  index: { mcp: 5, pip: 6, tip: 8, base: [0.42, 0.58], dir: [-0.22, -1] },
  middle: { mcp: 9, pip: 10, tip: 12, base: [0.5, 0.55], dir: [0, -1] },
  ring: { mcp: 13, pip: 14, tip: 16, base: [0.58, 0.57], dir: [0.18, -1] },
  pinky: { mcp: 17, pip: 18, tip: 20, base: [0.65, 0.62], dir: [0.34, -1] },
};

/**
 * Build 21 hand landmarks. Each finger argument is its bend at the PIP in
 * degrees: 0 = perfectly straight, 180 = folded back onto the palm.
 */
function makeHand(bends = {}) {
  const pts = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.9, z: 0 }));
  for (const [name, layout] of Object.entries(FINGER_LAYOUT)) {
    const bend = bends[name] ?? 0;
    const len = Math.hypot(layout.dir[0], layout.dir[1]);
    const dx = layout.dir[0] / len;
    const dy = layout.dir[1] / len;
    const [bx, by] = layout.base;
    const mcp = { x: bx, y: by, z: 0 };
    const pip = { x: mcp.x + dx * 0.075, y: mcp.y + dy * 0.075, z: 0 };
    const out = turn(dx, dy, bend);
    const tip = { x: pip.x + out.x * 0.055, y: pip.y + out.y * 0.055, z: 0 };
    pts[layout.mcp] = mcp;
    pts[layout.pip] = pip;
    pts[layout.tip] = tip;
  }
  return pts;
}

/** Rotate every landmark in the image plane (simulates palm rotation). */
function rotateHand(pts, deg) {
  return pts.map((p) => {
    const q = turn(p.x, p.y, deg);
    return { x: q.x, y: q.y, z: p.z };
  });
}

/** Build a 4x4 matrix object from row-major rows (MediaPipe packs columns). */
function mat4(rows) {
  const data = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) data[c * 4 + r] = rows[r][c];
  }
  return { rows: 4, cols: 4, data };
}

const IDENTITY = mat4([
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
  [0, 0, 0, 1],
]);

const rotX = (deg) =>
  mat4([
    [1, 0, 0, 0],
    [0, Math.cos(deg * DEG), -Math.sin(deg * DEG), 0],
    [0, Math.sin(deg * DEG), Math.cos(deg * DEG), 0],
    [0, 0, 0, 1],
  ]);

const rotY = (deg) =>
  mat4([
    [Math.cos(deg * DEG), 0, Math.sin(deg * DEG), 0],
    [0, 1, 0, 0],
    [-Math.sin(deg * DEG), 0, Math.cos(deg * DEG), 0],
    [0, 0, 0, 1],
  ]);

const rotZ = (deg) =>
  mat4([
    [Math.cos(deg * DEG), -Math.sin(deg * DEG), 0, 0],
    [Math.sin(deg * DEG), Math.cos(deg * DEG), 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ]);

// --- points and vectors ----------------------------------------------------

test("pt copies x/y and defaults z", () => {
  assert.deepEqual(pt({ x: 1, y: 2 }), { x: 1, y: 2, z: 0 });
  assert.deepEqual(pt({ x: 1, y: 2, z: 3 }), { x: 1, y: 2, z: 3 });
});

test("handPoints returns fresh {x,y,z} copies", () => {
  const source = [{ x: 0.1, y: 0.2 }];
  const pts = handPoints(source);
  assert.deepEqual(pts, [{ x: 0.1, y: 0.2, z: 0 }]);
  source[0].x = 0.9;
  assert.equal(pts[0].x, 0.1, "output must not alias input");
  assert.deepEqual(handPoints(null), []);
});

test("add / sub / scale / mid", () => {
  const a = { x: 1, y: 2, z: 3 };
  const b = { x: 4, y: 6, z: 8 };
  assert.deepEqual(add(a, b), { x: 5, y: 8, z: 11 });
  assert.deepEqual(sub(b, a), { x: 3, y: 4, z: 5 });
  assert.deepEqual(scale(a, 2), { x: 2, y: 4, z: 6 });
  assert.deepEqual(mid(a, b), { x: 2.5, y: 4, z: 5.5 });
  // z is optional everywhere.
  assert.deepEqual(add({ x: 1, y: 1 }, { x: 1, y: 1 }), { x: 2, y: 2, z: 0 });
});

// --- distances -------------------------------------------------------------

test("dist is 3D, dist2 ignores z", () => {
  const a = { x: 0, y: 0, z: 0 };
  const b = { x: 3, y: 4, z: 12 };
  assert.equal(dist(a, b), 13); // 3-4-12 triple
  assert.equal(dist2(a, b), 5); // 3-4 triple, depth dropped
  assert.equal(dist2({ x: 1, y: 1, z: 0.5 }, { x: 4, y: 5, z: 0.5 }), 5);
  assert.equal(dist({ x: 1, y: 1 }, { x: 1, y: 1 }), 0);
});

// --- angles ----------------------------------------------------------------

test("angleDeg: 0/90/180 and zero vector -> 180", () => {
  const x = { x: 1, y: 0, z: 0 };
  const y = { x: 0, y: 1, z: 0 };
  const z = { x: 0, y: 0, z: 1 };
  assert.equal(angleDeg(x, x), 0);
  near(angleDeg(x, y), 90);
  near(angleDeg(x, { x: -1, y: 0, z: 0 }), 180);
  near(angleDeg(y, z), 90);
  assert.equal(angleDeg({ x: 0, y: 0, z: 0 }, x), 180);
  assert.equal(angleDeg(x, { x: 0, y: 0 }), 180);
  // 45° in the xy plane.
  near(angleDeg(x, { x: 1, y: 1, z: 0 }), 45);
});

// --- fingers ---------------------------------------------------------------

test("fingerExtended: straight index is extended, folded is not", () => {
  const straight = makeHand({});
  assert.equal(fingerExtended(straight, 5, 6, 8), true);

  const folded = makeHand({ index: 180 });
  assert.equal(fingerExtended(folded, 5, 6, 8), false);

  // 30° of bend is still "up"; 60° is not.
  assert.equal(fingerExtended(makeHand({ index: 30 }), 5, 6, 8), true);
  assert.equal(fingerExtended(makeHand({ index: 60 }), 5, 6, 8), false);
});

test("fingerExtended survives palm rotation (bone angles, not distances)", () => {
  const straight = rotateHand(makeHand({}), 37);
  const folded = rotateHand(makeHand({ index: 180 }), 37);
  assert.equal(fingerExtended(straight, 5, 6, 8), true);
  assert.equal(fingerExtended(folded, 5, 6, 8), false);
});

test("fingerExtended is false on missing landmarks", () => {
  assert.equal(fingerExtended([], 5, 6, 8), false);
  assert.equal(fingerExtended(makeHand({}), 5, 6, 99), false);
});

test("fingerStates and indexOnly on an index-only hand", () => {
  const hand = makeHand({ middle: 180, ring: 180, pinky: 180 });
  const states = fingerStates(hand);
  assert.deepEqual(states, {
    indexUp: true,
    middleUp: false,
    ringUp: false,
    pinkyUp: false,
    curledCount: 3,
  });
  assert.equal(indexOnly(hand), true);
  assert.equal(indexOnly({ pts: hand }), true);
  assert.equal(indexOnly({ landmarks: hand }), true);
});

test("fingerStates: open hand and fist", () => {
  const open = fingerStates(makeHand({}));
  assert.deepEqual(open, {
    indexUp: true,
    middleUp: true,
    ringUp: true,
    pinkyUp: true,
    curledCount: 0,
  });
  assert.equal(indexOnly(makeHand({})), false);

  const fist = fingerStates(
    makeHand({ index: 180, middle: 180, ring: 180, pinky: 180 }),
  );
  assert.deepEqual(fist, {
    indexUp: false,
    middleUp: false,
    ringUp: false,
    pinkyUp: false,
    curledCount: 4,
  });
  assert.equal(indexOnly(makeHand({ index: 180 })), false);
});

test("fingerStates tolerates degenerate input", () => {
  const empty = fingerStates([]);
  assert.equal(empty.curledCount, 4);
  assert.equal(empty.indexUp, false);
  assert.equal(indexOnly(null), false);
});

// --- matrix access + euler angles -----------------------------------------

test("rot reads packed column-major data", () => {
  const m = mat4([
    [1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
  ]);
  // data[col*4+row]: element (2,1) is data[6] === 10.
  assert.equal(m.data[6], 10);
  assert.equal(rot(m, 2, 1), 10);
  assert.equal(rot(m, 3, 0), 13);
  assert.equal(rot(m, 0, 3), 4);

  // rows defaults to 4 when the object only carries a data array.
  assert.equal(rot({ data: m.data }, 2, 1), 10);
  assert.ok(Number.isNaN(rot(m, 4, 0)));
  assert.ok(Number.isNaN(rot(null, 0, 0)));
});

test("identity matrix yields zero yaw/pitch/roll", () => {
  near(yawFromMatrix(IDENTITY), 0);
  near(pitchFromMatrix(IDENTITY), 0);
  near(rollFromMatrix(IDENTITY), 0);
  near(asinYawFromMatrix(IDENTITY), 0);
  const { pitch, yaw } = pitchYawFromMatrix(IDENTITY);
  near(pitch, 0);
  near(yaw, 0);
});

test("yaw of a hand-built Y rotation is reported in degrees", () => {
  const m = rotY(30);
  near(yawFromMatrix(m), 30, 1e-7);
  near(pitchFromMatrix(m), 0, 1e-7);
  near(rollFromMatrix(m), 0, 1e-7);
  near(asinYawFromMatrix(m), 30, 1e-7);
  const { pitch, yaw } = pitchYawFromMatrix(m);
  near(yaw, 30, 1e-7);
  near(pitch, 0, 1e-7);
});

test("pitch and roll of hand-built X/Z rotations", () => {
  near(pitchFromMatrix(rotX(25)), 25, 1e-7);
  near(yawFromMatrix(rotX(25)), 0, 1e-7);
  near(rollFromMatrix(rotZ(-40)), -40, 1e-7);
  near(pitchFromMatrix(rotZ(-40)), 0, 1e-7);
});

test("pitchYawFromMatrix handles gimbal lock at yaw 90", () => {
  const m = rotY(90);
  // hypot(r00, r10) is ~6e-17 here, so the degenerate branch is taken.
  const { pitch, yaw } = pitchYawFromMatrix(m);
  near(yaw, 90, 1e-6);
  near(pitch, 0, 1e-6);
  near(yawFromMatrix(m), 90, 1e-6);
});

test("asinYawFromMatrix clamps out-of-range input", () => {
  const bad = mat4([
    [1, 0, 2, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ]);
  near(asinYawFromMatrix(bad), 90);
  const badNeg = mat4([
    [1, 0, -2, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ]);
  near(asinYawFromMatrix(badNeg), -90);
});

// --- statistics ------------------------------------------------------------

test("percentile matches numpy linear interpolation", () => {
  const values = [1, 2, 3, 4];
  assert.equal(percentile(values, 0), 1);
  assert.equal(percentile(values, 0.25), 1.75); // pos 0.75
  assert.equal(percentile(values, 0.5), 2.5);
  assert.equal(percentile(values, 0.75), 3.25); // pos 2.25
  assert.equal(percentile(values, 1), 4);
  assert.equal(percentile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(percentile([7], 0.42), 7);
  // Percent style (0..100) is tolerated too.
  assert.equal(percentile(values, 50), 2.5);
  assert.ok(Number.isNaN(percentile([], 0.5)));
});

test("percentile sorts a copy and never mutates its input", () => {
  const values = [3, 1, 4, 2];
  assert.equal(percentile(values, 0.5), 2.5);
  assert.deepEqual(values, [3, 1, 4, 2]);
});

test("median / medianOf", () => {
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([5, 1, 3, 2, 4]), 3);
  assert.equal(median([2.5, 1.5]), 2);
  assert.ok(Number.isNaN(median([])));
  assert.equal(median([1, NaN, 3]), 2, "non-finite entries are ignored");
  assert.equal(medianOf([1, 2, 3, 4]), median([1, 2, 3, 4]));
});

test("clamp", () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(15, 0, 10), 10);
  assert.equal(clamp(0.5, 0, 1), 0.5);
  assert.equal(clamp(-0.2, 0, 1), 0);
});

// --- formatting ------------------------------------------------------------

test("fmt coerces non-numbers and fixes digits", () => {
  assert.equal(fmt(1.2345), "1.23");
  assert.equal(fmt(1.236, 2), "1.24");
  assert.equal(fmt(2, 0), "2");
  assert.equal(fmt(0.5), "0.50");
  assert.equal(fmt("open"), "open");
  assert.equal(fmt(null), "null");
  assert.equal(fmt(undefined), "undefined");
  assert.equal(fmt(NaN), "NaN");
  assert.equal(fmt(true), "true");
});

test("signed marks positive numbers, formats negatives and non-numbers", () => {
  assert.equal(signed(3.14159), "+3.1");
  assert.equal(signed(-2), "-2.0");
  assert.equal(signed(0), "0.0");
  assert.equal(signed(0.25, 2), "+0.25");
  assert.equal(signed("n/a"), "n/a");
  assert.equal(signed(undefined), "undefined");
});
