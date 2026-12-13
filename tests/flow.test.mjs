import test from "node:test";
import assert from "node:assert/strict";

import { FLOW_W, FLOW_H, toGray, flowSignal } from "../flow.js";

const W = 160;
const H = 90;

/**
 * Vertical-edge texture (a pseudo-random stripe ramp) with no repetition
 * inside the ±10px search window, so block matching has one clear minimum.
 * `shift` moves the pattern: cur = texture(shift) is prev shifted right.
 */
function texture(w, h, shift = 0) {
  const frame = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let u = ((x - shift) * 37) % 53;
      if (u < 0) u += 53;
      frame[y * w + x] = 20 + (u / 53) * 215;
    }
  }
  return frame;
}

/** Left half of the frame moves right, right half moves left. */
function split(w, h, splitX = 80) {
  const frame = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const shift = x < splitX ? 2 : -2;
      let u = ((x - shift) * 37) % 53;
      if (u < 0) u += 53;
      frame[y * w + x] = 20 + (u / 53) * 215;
    }
  }
  return frame;
}

/** Smooth (band-limited) texture: lets bilinear subpixel shifts be exact. */
function smooth(w, h) {
  const frame = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      frame[y * w + x] =
        110 + 55 * Math.sin(0.17 * x + 0.3) + 25 * Math.sin(0.055 * x + 1.7);
    }
  }
  return frame;
}

/** cur(x) = prev(x - shift), sampled bilinearly. */
function shifted(frame, w, h, shift) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = x - shift;
      const i = Math.floor(t);
      const a = t - i;
      const x0 = Math.max(0, Math.min(w - 1, i));
      const x1 = Math.max(0, Math.min(w - 1, i + 1));
      const v0 = frame[y * w + x0];
      const v1 = frame[y * w + x1];
      out[y * w + x] = v0 + (v1 - v0) * a;
    }
  }
  return out;
}

test("constants match the 160x90 processing frame", () => {
  assert.equal(FLOW_W, 160);
  assert.equal(FLOW_H, 90);
});

test("toGray uses OpenCV BGR2GRAY weights on RGBA input", () => {
  const rgba = new Uint8ClampedArray([10, 20, 30, 255, 200, 100, 50, 0]);
  const gray = toGray(rgba, 2);
  assert.equal(gray.length, 2);
  assert.ok(Math.abs(gray[0] - (0.299 * 10 + 0.587 * 20 + 0.114 * 30)) < 1e-4);
  assert.ok(Math.abs(gray[1] - (0.299 * 200 + 0.587 * 100 + 0.114 * 50)) < 1e-4);
  assert.ok(Math.abs(gray[0] - 18.15) < 1e-4);
});

test("toGray can write into a caller-owned buffer", () => {
  const out = new Float32Array(1);
  const gray = toGray(new Uint8Array([0, 0, 0, 255]), 1, out);
  assert.equal(gray, out);
  assert.equal(out[0], 0);
});

test("identical frames produce no motion", () => {
  const frame = texture(W, H, 0);
  const { magnitude, coherence } = flowSignal(frame, frame, W, H);
  assert.ok(magnitude < 0.01, `magnitude ${magnitude}`);
  assert.equal(coherence, 0);
});

test("flat frames are skipped, not treated as motion", () => {
  const flat = new Float32Array(W * H).fill(128);
  const other = new Float32Array(W * H).fill(129);
  const { magnitude, coherence } = flowSignal(flat, other, W, H);
  assert.equal(magnitude, 0);
  assert.equal(coherence, 0);
});

test("a 2px rightward pan gives magnitude ~2 and full coherence", () => {
  const prev = texture(W, H, 0);
  const cur = texture(W, H, 2);
  const { magnitude, coherence } = flowSignal(prev, cur, W, H);
  assert.ok(Math.abs(magnitude - 2) < 0.35, `magnitude ${magnitude}`);
  assert.ok(coherence > 0.95, `coherence ${coherence}`);
});

test("a 2px leftward pan is coherent too (sign is not the signal)", () => {
  const prev = texture(W, H, 0);
  const cur = texture(W, H, -2);
  const { magnitude, coherence } = flowSignal(prev, cur, W, H);
  assert.ok(Math.abs(magnitude - 2) < 0.35, `magnitude ${magnitude}`);
  assert.ok(coherence > 0.95, `coherence ${coherence}`);
});

test("subpixel parabola recovers a 1.5px pan", () => {
  const prev = smooth(W, H);
  const cur = shifted(prev, W, H, 1.5);
  const { magnitude, coherence } = flowSignal(prev, cur, W, H);
  assert.ok(Math.abs(magnitude - 1.5) < 0.1, `magnitude ${magnitude}`);
  assert.ok(coherence > 0.95, `coherence ${coherence}`);
});

test("opposing halves keep magnitude but lose coherence", () => {
  const prev = texture(W, H, 0);
  const cur = split(W, H);
  const { magnitude, coherence } = flowSignal(prev, cur, W, H);
  assert.ok(magnitude > 1.5, `magnitude ${magnitude}`);
  assert.ok(coherence < 0.65, `coherence ${coherence}`);
  assert.ok(coherence > 0.2, `coherence ${coherence}`);
});
