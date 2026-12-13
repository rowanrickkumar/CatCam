// Spin-cat motion signal: a browser stand-in for meowmeow's
// frame_flow_signal(), which used OpenCV's dense Farneback optical flow on
// a 160x90 grayscale frame. Browsers don't ship OpenCV, so this estimates
// the same quantity - per-pixel horizontal motion in 160x90 pixel units -
// by block matching (with sub-pixel refinement), then reduces it exactly
// the way the Python did: magnitude = mean |flow_x| over the frame, and
// coherence = share of moving pixels that agree on one direction.
//
// Pure functions only, so tests/ can check it against real Farneback numbers.

export const FLOW_W = 160;
export const FLOW_H = 90;
export const NOISE_FLOOR_PX = 0.4; // SPIN_FLOW_NOISE_FLOOR_PX
export const MIN_MOVING_FRACTION = 0.15; // SPIN_FLOW_MIN_MOVING_FRACTION

const BLOCK = 8;
const SEARCH_X = 10;
const SEARCH_Y = 2;
// Tuned against real OpenCV Farneback output on the same frame pairs
// (tests/flow_pairs.py + tests/flow.test.mjs).
export const FLOW_PARAMS = {
  // mean |horizontal gradient| a block needs before its own match is trusted
  minBlockGrad: 2,
  // flat blocks borrow the average motion of measured blocks this far away...
  fillRadius: 2,
  // ...scaled down, since Farneback's estimate also fades out in flat areas
  fillWeight: 0.3,
  // 3x3 median over the block field
  median: true,
};

/** RGBA ImageData -> Float32 grayscale with OpenCV's BGR2GRAY weights. */
export function toGray(rgba, n = FLOW_W * FLOW_H) {
  const g = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  }
  return g;
}

function sad(prev, cur, bx, by, dx, dy, w) {
  let s = 0;
  for (let y = 0; y < BLOCK; y++) {
    const rp = (by + y) * w + bx;
    const rc = (by + y + dy) * w + bx + dx;
    for (let x = 0; x < BLOCK; x++) s += Math.abs(cur[rc + x] - prev[rp + x]);
  }
  return s;
}

/** Per-block horizontal flow (pixels/frame) from prev -> cur. */
export function blockFlowX(prev, cur, w = FLOW_W, h = FLOW_H) {
  const cols = [];
  const rows = [];
  for (let by = SEARCH_Y; by + BLOCK + SEARCH_Y <= h; by += BLOCK) rows.push(by);
  for (let bx = SEARCH_X; bx + BLOCK + SEARCH_X <= w; bx += BLOCK) cols.push(bx);

  const fx = new Float32Array(rows.length * cols.length);
  const known = new Uint8Array(fx.length);

  rows.forEach((by, ri) => {
    cols.forEach((bx, ci) => {
      const k = ri * cols.length + ci;
      // sideways detail: without horizontal gradients a block can't show
      // horizontal motion (aperture problem) - filled from neighbours below
      let grad = 0;
      for (let y = 0; y < BLOCK; y++) {
        const r = (by + y) * w + bx;
        for (let x = 0; x < BLOCK; x++) grad += Math.abs(prev[r + x + 1] - prev[r + x]);
      }
      if (grad / (BLOCK * BLOCK) < FLOW_PARAMS.minBlockGrad) return;

      let best = Infinity;
      let bestDx = 0;
      let bestDy = 0;
      for (let dy = -SEARCH_Y; dy <= SEARCH_Y; dy++) {
        for (let dx = -SEARCH_X; dx <= SEARCH_X; dx++) {
          const s = sad(prev, cur, bx, by, dx, dy, w);
          // tiny bias toward zero motion so ambiguous matches don't wander
          const biased = s * (1 + 0.002 * (Math.abs(dx) + Math.abs(dy)));
          if (biased < best) {
            best = biased;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
      let v = bestDx;
      if (bestDx > -SEARCH_X && bestDx < SEARCH_X) {
        const l = sad(prev, cur, bx, by, bestDx - 1, bestDy, w);
        const c = sad(prev, cur, bx, by, bestDx, bestDy, w);
        const r = sad(prev, cur, bx, by, bestDx + 1, bestDy, w);
        const denom = l - 2 * c + r;
        if (denom > 1e-6) v += Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / denom));
      }
      fx[k] = v;
      known[k] = 1;
    });
  });

  // Farneback's smoothing windows spread motion into flat areas; do the
  // same by giving each flat block the average of nearby measured blocks.
  const filled = Float32Array.from(fx);
  for (let ri = 0; ri < rows.length; ri++) {
    for (let ci = 0; ci < cols.length; ci++) {
      const k = ri * cols.length + ci;
      if (known[k]) continue;
      let sum = 0;
      let n = 0;
      for (let rr = ri - FLOW_PARAMS.fillRadius; rr <= ri + FLOW_PARAMS.fillRadius; rr++) {
        for (let cc = ci - FLOW_PARAMS.fillRadius; cc <= ci + FLOW_PARAMS.fillRadius; cc++) {
          if (rr < 0 || cc < 0 || rr >= rows.length || cc >= cols.length) continue;
          const kk = rr * cols.length + cc;
          if (known[kk]) {
            sum += fx[kk];
            n++;
          }
        }
      }
      filled[k] = n ? (FLOW_PARAMS.fillWeight * sum) / n : 0;
    }
  }
  if (!FLOW_PARAMS.median) return Array.from(filled);

  // Farneback's field is smooth; a 3x3 median removes the isolated false
  // matches block matching makes on repetitive edges.
  const smooth = new Array(filled.length);
  for (let ri = 0; ri < rows.length; ri++) {
    for (let ci = 0; ci < cols.length; ci++) {
      const win = [];
      for (let rr = ri - 1; rr <= ri + 1; rr++) {
        for (let cc = ci - 1; cc <= ci + 1; cc++) {
          if (rr < 0 || cc < 0 || rr >= rows.length || cc >= cols.length) continue;
          win.push(filled[rr * cols.length + cc]);
        }
      }
      win.sort((a, b) => a - b);
      smooth[ri * cols.length + ci] = win[win.length >> 1];
    }
  }
  return smooth;
}

/** (magnitude, coherence) exactly as frame_flow_signal() reduced them. */
export function flowSignal(prev, cur, w = FLOW_W, h = FLOW_H) {
  const fx = blockFlowX(prev, cur, w, h);
  if (fx.length === 0) return { magnitude: 0, coherence: 0 };
  let absSum = 0;
  for (const v of fx) absSum += Math.abs(v);
  const magnitude = absSum / fx.length;

  const moving = fx.filter((v) => Math.abs(v) > NOISE_FLOOR_PX);
  let coherence = 0;
  if (moving.length / fx.length >= MIN_MOVING_FRACTION) {
    const meanSign = Math.sign(moving.reduce((a, b) => a + b, 0) / moving.length);
    if (meanSign !== 0) coherence = moving.filter((v) => Math.sign(v) === meanSign).length / moving.length;
  }
  return { magnitude, coherence };
}
