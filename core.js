/**
 * core.js — pure math and hand/face feature extraction.
 *
 * DOM-free and dependency-free so that it can be imported by the browser
 * bundle and by `node --test` alike. Every function here is a leaf: no
 * globals are mutated, no inputs are mutated.
 *
 * Point convention: plain `{x, y, z}` objects with z optional. MediaPipe
 * normalized landmarks already look like this; `pt()` copies them so callers
 * never hand us a live result object we might accidentally hold on to.
 */

const RAD2DEG = 180 / Math.PI;
const DEG2RAD = Math.PI / 180;

/** Landmark indices for the four non-thumb fingers: [mcp, pip, tip]. */
const FINGERS = {
  index: [5, 6, 8],
  middle: [9, 10, 12],
  ring: [13, 14, 16],
  pinky: [17, 18, 20],
};

/** A finger bent more than this at the PIP is considered curled. */
const EXTENDED_MAX_ANGLE = 45;

// ---------------------------------------------------------------------------
// vector helpers
// ---------------------------------------------------------------------------

/** Copy a landmark (or point) into a plain `{x, y, z}` object. */
export function pt(lm) {
  return { x: lm.x, y: lm.y, z: lm.z ?? 0 };
}

/** a + b */
export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: (a.z ?? 0) + (b.z ?? 0) };
}

/** a - b */
export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) };
}

/** a * k */
export function scale(a, k) {
  return { x: a.x * k, y: a.y * k, z: (a.z ?? 0) * k };
}

/** Midpoint of a and b. */
export function mid(a, b) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: ((a.z ?? 0) + (b.z ?? 0)) / 2,
  };
}

/** Euclidean distance in 3D. */
export function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Distance in the image plane only. Depth from MediaPipe is relative to the
 * wrist and much noisier than x/y, so ratio-based gesture tests use this.
 */
export function dist2(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Angle between two vectors in degrees, 0..180.
 * A zero-length vector has no direction, so it is reported as 180° — the
 * conservative answer for "is this joint bent?" checks.
 */
export function angleDeg(v1, v2) {
  const l1 = Math.hypot(v1.x, v1.y, v1.z ?? 0);
  const l2 = Math.hypot(v2.x, v2.y, v2.z ?? 0);
  if (l1 === 0 || l2 === 0) return 180;
  const dot = v1.x * v2.x + v1.y * v2.y + (v1.z ?? 0) * (v2.z ?? 0);
  // Clamp before acos: floating point can push |cos| a hair past 1.
  const cos = clamp(dot / (l1 * l2), -1, 1);
  return Math.acos(cos) * RAD2DEG;
}

// ---------------------------------------------------------------------------
// hand features
// ---------------------------------------------------------------------------

/**
 * Is one finger extended, judged by the bone angle at its PIP joint?
 *
 * The two bones meeting at the PIP are (PIP -> MCP) and (PIP -> TIP). For a
 * straight finger those point in opposite directions, so `angleDeg` reports
 * ~180°; a folded finger swings the distal bone back alongside the proximal
 * one and the raw angle collapses toward 0°. The meaningful quantity is
 * therefore the *bend* — how far the joint departs from straight — and a
 * finger counts as extended when that bend is under 45°.
 *
 * This is invariant to palm rotation and hand size, unlike a tip-to-wrist
 * distance test, which is why packs use it.
 */
export function fingerExtended(pts, mcp, pip, tip) {
  const a = pts[mcp];
  const b = pts[pip];
  const c = pts[tip];
  if (!a || !b || !c) return false;
  const bend = 180 - angleDeg(sub(a, b), sub(c, b));
  return bend < EXTENDED_MAX_ANGLE;
}

/** MediaPipe landmark array -> fresh `[{x,y,z}]`. Accepts points too. */
export function handPoints(landmarks) {
  const out = [];
  if (!landmarks) return out;
  for (let i = 0; i < landmarks.length; i++) out.push(pt(landmarks[i]));
  return out;
}

/**
 * Per-finger up/down state from 21 hand landmarks.
 * `curledCount` counts the four fingers that are NOT extended (thumb excluded,
 * it has no reliable PIP test at this landmark layout).
 */
export function fingerStates(pts) {
  const state = {
    indexUp: false,
    middleUp: false,
    ringUp: false,
    pinkyUp: false,
    curledCount: 0,
  };
  if (!pts || pts.length < 21) {
    // Degenerate input: nothing usable, report the closed hand rather than
    // throwing inside a per-frame loop.
    state.curledCount = 4;
    return state;
  }
  state.indexUp = fingerExtended(pts, ...FINGERS.index);
  state.middleUp = fingerExtended(pts, ...FINGERS.middle);
  state.ringUp = fingerExtended(pts, ...FINGERS.ring);
  state.pinkyUp = fingerExtended(pts, ...FINGERS.pinky);
  state.curledCount =
    (state.indexUp ? 0 : 1) +
    (state.middleUp ? 0 : 1) +
    (state.ringUp ? 0 : 1) +
    (state.pinkyUp ? 0 : 1);
  return state;
}

/**
 * "Pointing" pose: index up, middle/ring/pinky down.
 * Accepts raw landmarks, `handPoints()` output, or an object carrying either
 * under `.landmarks` / `.pts` so packs can pass whatever they already hold.
 */
export function indexOnly(h) {
  if (!h) return false;
  const pts = Array.isArray(h)
    ? handPoints(h)
    : handPoints(h.pts || h.landmarks || []);
  const s = fingerStates(pts);
  return s.indexUp && !s.middleUp && !s.ringUp && !s.pinkyUp;
}

// ---------------------------------------------------------------------------
// 4x4 matrix access (MediaPipe facial transformation matrices)
// ---------------------------------------------------------------------------

/**
 * Read one element of a packed 4x4 matrix.
 * MediaPipe ships the data column-major: element (row, col) lives at
 * `col * rows + row`, NOT at `row * cols + col`.
 */
export function rot(matrix, row, col) {
  const data = matrix && matrix.data;
  if (!data) return NaN;
  const rows = matrix.rows || 4;
  const cols = matrix.cols || 4;
  if (row < 0 || col < 0 || row >= rows || col >= cols) return NaN;
  const i = col * rows + row;
  return i < data.length ? data[i] : NaN;
}

// Short local alias used by the decomposition helpers below.
const r = (m, row, col) => rot(m, row, col);

/** Yaw in degrees about the world Y axis, atan2(-r20, hypot(r00, r10)). */
export function yawFromMatrix(m) {
  const sy = Math.hypot(r(m, 0, 0), r(m, 1, 0));
  return Math.atan2(-r(m, 2, 0), sy) * RAD2DEG;
}

/** Pitch in degrees, atan2(r21, r22). */
export function pitchFromMatrix(m) {
  return Math.atan2(r(m, 2, 1), r(m, 2, 2)) * RAD2DEG;
}

/** Roll in degrees, atan2(r10, r00). */
export function rollFromMatrix(m) {
  return Math.atan2(r(m, 1, 0), r(m, 0, 0)) * RAD2DEG;
}

/**
 * Pitch and yaw together, gimbal-safe.
 *
 * The plain decomposition divides by cos(pitch); when that reaches zero
 * (|pitch| = 90°) yaw is still well defined by sign but pitch collapses into
 * a 0/0. In that degenerate band we hand the coupled pitch+roll to pitch
 * using the (r11, r12) pair instead, which stays finite. Yaw keeps its
 * atan2(-r20, ~0) value, i.e. +/-90°.
 */
export function pitchYawFromMatrix(m) {
  const sy = Math.hypot(r(m, 0, 0), r(m, 1, 0));
  const yaw = Math.atan2(-r(m, 2, 0), sy) * RAD2DEG;
  if (sy < 1e-6) {
    return { pitch: Math.atan2(-r(m, 1, 2), r(m, 1, 1)) * RAD2DEG, yaw };
  }
  return { pitch: Math.atan2(r(m, 2, 1), r(m, 2, 2)) * RAD2DEG, yaw };
}

/**
 * Yaw via asin(r02) in degrees. Cheaper than atan2 and symmetric about 0,
 * but only defined for |yaw| <= 90°; the clamp keeps rounding noise from
 * producing NaN.
 */
export function asinYawFromMatrix(m) {
  return Math.asin(clamp(r(m, 0, 2), -1, 1)) * RAD2DEG;
}

// ---------------------------------------------------------------------------
// statistics
// ---------------------------------------------------------------------------

/**
 * Percentile with numpy's default ("linear") interpolation.
 *
 * `q` is a fraction in [0, 1]; values above 1 are read as 0..100 percent so
 * that both calling styles stay correct. The input is copied, never sorted
 * in place — packs pass in arrays they reuse every frame.
 */
export function percentile(values, q) {
  if (!values || values.length === 0) return NaN;
  let t = Number(q);
  if (!Number.isFinite(t)) return NaN;
  if (t > 1) t /= 100;
  t = clamp(t, 0, 1);

  const sorted = Array.from(values, Number).sort((a, b) => a - b);
  const pos = t * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Median of the finite values. Ignores non-numbers and NaN/Infinity. */
export function median(values) {
  if (!values || values.length === 0) return NaN;
  const finite = Array.from(values, Number).filter(Number.isFinite);
  if (finite.length === 0) return NaN;
  return percentile(finite, 0.5);
}

/** Alias kept because packs were written against both names. */
export const medianOf = median;

/** Clamp v into [lo, hi]. */
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// display formatting (used by pack debug() lines)
// ---------------------------------------------------------------------------

/** Fixed-point formatting; non-numbers fall through as their String() form. */
export function fmt(v, digits = 2) {
  if (typeof v !== "number" || !Number.isFinite(v)) return String(v);
  return v.toFixed(digits);
}

/** Like fmt(), with an explicit "+" on positive numbers. */
export function signed(v, digits = 1) {
  if (typeof v !== "number" || !Number.isFinite(v)) return String(v);
  const s = v.toFixed(digits);
  return v > 0 ? "+" + s : s;
}
