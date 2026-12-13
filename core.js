// Pure helpers shared by every cam pack. Nothing here touches the DOM or
// MediaPipe, so the packs (and tests/) can import it under Node too.
//
// Every formula is a straight port of the numpy code in the desktop
// Python cams, so thresholds tuned there keep meaning the same thing here.

// ---- vectors / geometry ---------------------------------------------------
export function pt(lm) {
  return { x: lm.x, y: lm.y, z: lm.z || 0 };
}

export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(a, k) {
  return { x: a.x * k, y: a.y * k, z: a.z * k };
}

export function mid(a, b) {
  return scale(add(a, b), 0.5);
}

/** 3D distance - numpy.linalg.norm(a - b) on (x, y, z). */
export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
}

/** 2D distance on (x, y) only - hamster's main.py measures this way. */
export function dist2(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function angleDeg(v1, v2) {
  const m1 = Math.hypot(v1.x, v1.y, v1.z);
  const m2 = Math.hypot(v2.x, v2.y, v2.z);
  if (m1 < 1e-9 || m2 < 1e-9) return 180;
  const c = Math.min(1, Math.max(-1, (v1.x * v2.x + v1.y * v2.y + v1.z * v2.z) / (m1 * m2)));
  return (Math.acos(c) * 180) / Math.PI;
}

/** finger_extended(): PIP->TIP bone roughly in line with MCP->PIP bone. */
export function fingerExtended(pts, mcp, pip, tip) {
  return angleDeg(sub(pts[pip], pts[mcp]), sub(pts[tip], pts[pip])) < 45;
}

export function handPoints(landmarks) {
  return landmarks.map(pt);
}

/** The finger-straightness reading every Python cam starts from. */
export function fingerStates(pts) {
  const indexUp = fingerExtended(pts, 5, 6, 8);
  const middleUp = fingerExtended(pts, 9, 10, 12);
  const ringUp = fingerExtended(pts, 13, 14, 16);
  const pinkyUp = fingerExtended(pts, 17, 18, 20);
  const curledCount = [indexUp, middleUp, ringUp, pinkyUp].filter((v) => !v).length;
  return { indexUp, middleUp, ringUp, pinkyUp, curledCount };
}

export function indexOnly(h) {
  return h.indexUp && !h.middleUp && !h.ringUp && !h.pinkyUp;
}

// ---- face transformation matrix -------------------------------------------
// MediaPipe hands JS the 4x4 matrix as raw packed data in COLUMN-major order
// (the protobuf MatrixData default). The Python tasks API transposes that
// back into a normal row-major numpy array (matrix_c.py: to_numpy), so the
// Python r[row, col] is data[col * rows + row] here.
export function rot(matrix, row, col) {
  const rows = matrix.rows || 4;
  return matrix.data[col * rows + row];
}

/** yaw_from_transform_matrix() - atan2(-r20, hypot(r00, r10)). */
export function yawFromMatrix(m) {
  const sy = Math.hypot(rot(m, 0, 0), rot(m, 1, 0));
  if (sy < 1e-6) return 0;
  return (Math.atan2(-rot(m, 2, 0), sy) * 180) / Math.PI;
}

/** Head roll (ear toward shoulder), degrees - atan2(r10, r00). */
export function rollFromMatrix(m) {
  return (Math.atan2(rot(m, 1, 0), rot(m, 0, 0)) * 180) / Math.PI;
}

/** Median of the values (numpy.median). */
export function medianOf(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** Meowmeow's pitch_from_transform_matrix() - atan2(r21, r22), no sy branch. */
export function pitchFromMatrix(m) {
  return (Math.atan2(rot(m, 2, 1), rot(m, 2, 2)) * 180) / Math.PI;
}

/** Jigglypuff's pitch_yaw_from_transform_matrix() (with the gimbal branch). */
export function pitchYawFromMatrix(m) {
  const sy = Math.hypot(rot(m, 0, 0), rot(m, 1, 0));
  let pitch;
  if (sy < 1e-6) pitch = Math.atan2(-rot(m, 1, 2), rot(m, 1, 1));
  else pitch = Math.atan2(rot(m, 2, 1), rot(m, 2, 2));
  const yaw = Math.atan2(-rot(m, 2, 0), sy);
  return { pitch: (pitch * 180) / Math.PI, yaw: (yaw * 180) / Math.PI };
}

/** Hamster's head_yaw_degrees() - asin(r02). */
export function asinYawFromMatrix(m) {
  const r02 = Math.max(-1, Math.min(1, rot(m, 0, 2)));
  return (Math.asin(r02) * 180) / Math.PI;
}

// ---- misc numeric -----------------------------------------------------------
/** numpy.percentile with the default linear interpolation. */
export function percentile(values, q) {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return 0;
  const pos = ((s.length - 1) * q) / 100;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export function median(values) {
  return percentile(values, 50);
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

/**
 * The 'a' channel OpenCV's cv2.COLOR_BGR2LAB gives an 8-bit pixel:
 * sRGB -> linear -> XYZ (D65) -> a = 500 * (f(X/Xn) - f(Y)), stored +128.
 */
export function labA8(r, g, b) {
  const R = srgbToLinear(r / 255);
  const G = srgbToLinear(g / 255);
  const B = srgbToLinear(b / 255);
  const X = (0.412453 * R + 0.35758 * G + 0.180423 * B) / 0.950456;
  const Y = 0.212671 * R + 0.71516 * G + 0.072169 * B;
  const a = 500 * (labF(X) - labF(Y)) + 128;
  return Math.round(Math.min(255, Math.max(0, a)));
}

export function fmt(v, digits = 2) {
  return typeof v === "number" ? v.toFixed(digits) : String(v);
}

export function signed(v, digits = 1) {
  return (v >= 0 ? "+" : "") + v.toFixed(digits);
}
