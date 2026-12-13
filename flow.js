/**
 * Horizontal motion signal for the "spin" gesture.
 *
 * Reading the hand's direction from a landmark solver is unreliable while it
 * rotates, so the spin is read from pixels instead: 8px block matching over a
 * downscaled frame. A spin produces a coherent left/right flow field; a wave,
 * a nod or detector jitter does not, which is what `coherence` measures.
 *
 * Pure and DOM-free (flat grey frames in, two numbers out) so it can be
 * exercised under `node --test`. It runs every frame, so the per-call scratch
 * buffers below are reused; nothing here recurses or holds state between calls.
 */

export const FLOW_W = 160;
export const FLOW_H = 90;

const BLOCK = 8;
const SEARCH_X = 10;
const SEARCH_Y = 2;

// Luma units (0..255).
const GRAD_MIN = 2.0; // mean |dI/dx| under this = aperture problem, skip block
const ZERO_BIAS = 0.05; // SAD penalty per pixel of displacement; breaks ties at 0

const MOVE_EPS = 0.4; // px/frame; below this a block is "not moving"
const MOVE_EPS2 = MOVE_EPS * MOVE_EPS;
const FILL_SCALE = 0.3; // filled blocks are guesses, so damp them
const FILL_RADIUS = 2; // blocks
const COHERENCE_MIN_MOVING = 0.15; // share of blocks that must move

/**
 * OpenCV's BGR2GRAY weights applied to flat RGBA input.
 * `out`, when supplied, lets the caller reuse a frame buffer (avoids 57KB of
 * garbage per frame at 160x90); without it the result is a fresh array.
 */
export function toGray(rgba, n = FLOW_W * FLOW_H, out) {
  const gray = out && out.length >= n ? out : new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    gray[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  }
  return gray;
}

// Reused scratch, grown on demand (tests may use other frame sizes).
let cap = 0;
let flowX = null;
let flowY = null;
let medX = null;
let medY = null;
let measured = null;
let med9 = null;

function ensureScratch(n) {
  if (n <= cap) return;
  cap = n;
  flowX = new Float32Array(n);
  flowY = new Float32Array(n);
  medX = new Float32Array(n);
  medY = new Float32Array(n);
  measured = new Uint8Array(n);
  med9 = new Float32Array(9);
}

function blockCost(prev, cur, w, h, x0, y0, dx, dy, limit) {
  const px = x0 + dx;
  const py = y0 + dy;
  const kx0 = px < 0 ? -px : 0;
  const kx1 = Math.min(BLOCK - 1, w - 1 - px);
  const ky0 = py < 0 ? -py : 0;
  const ky1 = Math.min(BLOCK - 1, h - 1 - py);
  const area = (kx1 - kx0 + 1) * (ky1 - ky0 + 1);
  // Blocks near the frame edge can only be compared on their overlap. A
  // sliver is not enough evidence, so refuse it rather than match noise.
  if (area < (BLOCK * BLOCK) / 2) return Infinity;

  const cap = limit * area;
  let sum = 0;
  for (let y = ky0; y <= ky1; y++) {
    let pi = (py + y) * w + px + kx0;
    let ci = (y0 + y) * w + x0 + kx0;
    for (let x = kx0; x <= kx1; x++, pi++, ci++) {
      const d = cur[ci] - prev[pi];
      sum += d < 0 ? -d : d;
    }
    if (sum > cap) return sum / area;
  }
  return sum / area;
}

/**
 * @param {ArrayLike<number>} prev flat grey frame, w*h
 * @param {ArrayLike<number>} cur  flat grey frame, w*h
 * @returns {{magnitude:number, coherence:number}}
 */
export function flowSignal(prev, cur, w, h) {
  const bw = Math.floor(w / BLOCK);
  const bh = Math.floor(h / BLOCK);
  const nBlocks = bw * bh;
  if (nBlocks <= 0) return { magnitude: 0, coherence: 0 };

  ensureScratch(nBlocks);

  // 1. Block matching with skip for blocks that cannot constrain an x shift.
  for (let by = 0; by < bh; by++) {
    const y0 = by * BLOCK;
    for (let bx = 0; bx < bw; bx++) {
      const x0 = bx * BLOCK;
      const i = by * bw + bx;

      let gsum = 0;
      for (let y = 0; y < BLOCK; y++) {
        const row = (y0 + y) * w + x0;
        for (let x = 1; x < BLOCK; x++) {
          const g = cur[row + x] - cur[row + x - 1];
          gsum += g < 0 ? -g : g;
        }
      }
      if (gsum / (BLOCK * (BLOCK - 1)) < GRAD_MIN) {
        measured[i] = 0;
        flowX[i] = 0;
        flowY[i] = 0;
        continue;
      }
      measured[i] = 1;

      const dxMin = -SEARCH_X;
      const dxMax = SEARCH_X;
      const dyMin = -SEARCH_Y;
      const dyMax = SEARCH_Y;

      let bestDx = 0;
      let bestDy = 0;
      let best = Infinity;
      for (let dy = dyMin; dy <= dyMax; dy++) {
        const yBias = ZERO_BIAS * (dy < 0 ? -dy : dy);
        for (let dx = dxMin; dx <= dxMax; dx++) {
          const cost =
            blockCost(prev, cur, w, h, x0, y0, dx, dy, best) +
            ZERO_BIAS * (dx < 0 ? -dx : dx) +
            yBias;
          if (cost < best) {
            best = cost;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }

      // 2. Subpixel refinement along x only; the spin is a horizontal sweep.
      //    Skipped at an exact match so two identical frames report zero
      //    instead of fitting the noise in the neighbouring SAD values.
      const sCenter = blockCost(
        prev,
        cur,
        w,
        h,
        x0,
        y0,
        bestDx,
        bestDy,
        Infinity,
      );
      let offset = 0;
      if (
        sCenter > 1e-9 &&
        bestDx > dxMin &&
        bestDx < dxMax
      ) {
        const sMinus = blockCost(
          prev,
          cur,
          w,
          h,
          x0,
          y0,
          bestDx - 1,
          bestDy,
          Infinity,
        );
        const sPlus = blockCost(
          prev,
          cur,
          w,
          h,
          x0,
          y0,
          bestDx + 1,
          bestDy,
          Infinity,
        );
        const denom = sMinus - 2 * sCenter + sPlus;
        if (denom > 1e-6) {
          offset = (0.5 * (sMinus - sPlus)) / denom;
          if (offset > 0.5) offset = 0.5;
          else if (offset < -0.5) offset = -0.5;
        }
      }

      // Match displacement is p_prev - p_cur, so negate for content motion.
      flowX[i] = -(bestDx + offset);
      flowY[i] = -bestDy;
    }
  }

  // 3. Fill aperture-problem blocks from measured neighbours. Scaling down
  //    keeps guesses from manufacturing a coherent field on their own.
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const i = by * bw + bx;
      if (measured[i]) continue;
      let sx = 0;
      let sy = 0;
      let count = 0;
      const yLo = Math.max(0, by - FILL_RADIUS);
      const yHi = Math.min(bh - 1, by + FILL_RADIUS);
      const xLo = Math.max(0, bx - FILL_RADIUS);
      const xHi = Math.min(bw - 1, bx + FILL_RADIUS);
      for (let ny = yLo; ny <= yHi; ny++) {
        for (let nx = xLo; nx <= xHi; nx++) {
          const j = ny * bw + nx;
          if (!measured[j]) continue;
          sx += flowX[j];
          sy += flowY[j];
          count++;
        }
      }
      if (count) {
        flowX[i] = (sx / count) * FILL_SCALE;
        flowY[i] = (sy / count) * FILL_SCALE;
      }
    }
  }

  // 4. 3x3 median smooths isolated bad matches (occlusions, motion blur).
  for (let by = 0; by < bh; by++) {
    const yLo = by > 0 ? by - 1 : 0;
    const yHi = by < bh - 1 ? by + 1 : bh - 1;
    for (let bx = 0; bx < bw; bx++) {
      const xLo = bx > 0 ? bx - 1 : 0;
      const xHi = bx < bw - 1 ? bx + 1 : bw - 1;
      let k = 0;
      for (let ny = yLo; ny <= yHi; ny++) {
        for (let nx = xLo; nx <= xHi; nx++) {
          med9[k++] = flowX[ny * bw + nx];
        }
      }
      for (let i = 1; i < k; i++) {
        const v = med9[i];
        let j = i - 1;
        while (j >= 0 && med9[j] > v) {
          med9[j + 1] = med9[j];
          j--;
        }
        med9[j + 1] = v;
      }
      medX[by * bw + bx] = med9[k >> 1];
    }
  }
  for (let by = 0; by < bh; by++) {
    const yLo = by > 0 ? by - 1 : 0;
    const yHi = by < bh - 1 ? by + 1 : bh - 1;
    for (let bx = 0; bx < bw; bx++) {
      const xLo = bx > 0 ? bx - 1 : 0;
      const xHi = bx < bw - 1 ? bx + 1 : bw - 1;
      let k = 0;
      for (let ny = yLo; ny <= yHi; ny++) {
        for (let nx = xLo; nx <= xHi; nx++) {
          med9[k++] = flowY[ny * bw + nx];
        }
      }
      for (let i = 1; i < k; i++) {
        const v = med9[i];
        let j = i - 1;
        while (j >= 0 && med9[j] > v) {
          med9[j + 1] = med9[j];
          j--;
        }
        med9[j + 1] = v;
      }
      medY[by * bw + bx] = med9[k >> 1];
    }
  }

  // 5. Aggregate. Magnitude ignores direction so a wave still shows motion;
  //    coherence only means something when enough blocks actually move.
  let sumAbsX = 0;
  let moving = 0;
  let signSum = 0;
  for (let i = 0; i < nBlocks; i++) {
    const vx = medX[i];
    const vy = medY[i];
    sumAbsX += vx < 0 ? -vx : vx;
    if (vx * vx + vy * vy > MOVE_EPS2) {
      moving++;
      signSum += vx < 0 ? -1 : 1;
    }
  }

  let coherence = 0;
  if (moving / nBlocks >= COHERENCE_MIN_MOVING) {
    const meanSign = signSum < 0 ? -1 : 1;
    let agree = 0;
    for (let i = 0; i < nBlocks; i++) {
      const vx = medX[i];
      const vy = medY[i];
      if (vx * vx + vy * vy > MOVE_EPS2 && (vx < 0 ? -1 : 1) === meanSign) {
        agree++;
      }
    }
    coherence = agree / moving;
  }

  return { magnitude: sumAbsX / nBlocks, coherence };
}
