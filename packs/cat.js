// Meowmeow Cat - port of ~/Desktop/Gesture Meme Detector/gesture_meme.py
// (the newest version: spin cat at SPIN_MAG_THRESHOLD 0.65, huh cat, dance
// cat). Same thresholds, same check order.
import { dist, handPoints, fingerStates, indexOnly, mid, pt, yawFromMatrix, pitchFromMatrix, fmt, signed } from "../core.js";

const FACE_STALE_MS = 1200;
const SIDE_EYE_YAW_DEG = 15.0;
const SIDE_EYE_DOWN_PITCH_DEG = 12.0;
const EYE_WIDE_THRESHOLD = 0.01;
const HUH_JAW_THRESHOLD = 0.03;
const DANCE_TOP_ZONE_Y = 0.35;
const DANCE_BOTTOM_ZONE_Y = 0.65;
const SPIN_MAG_THRESHOLD = 0.65;
const SPIN_FRACTION_WINDOW_MS = 2200;
const SPIN_FRACTION_REQUIRED = 0.55;
const SPIN_FLOW_PEAK_HOLD_MS = 2000;
const HAND_COVER_FACE_DIST_FACE_LOST = 1.3;
const HAND_COVER_FACE_DIST_FACE_SEEN = 0.7;
const MOUTH_OPEN_JAW_THRESHOLD = 0.5;
const WINK_THRESHOLD = 0.5;

// Huss: three matched two-hand dribbles inside one clip window. The Python app
// (huss/huss.py) tracks each wrist, counts a down-stroke + up-stroke as one
// dribble, and pairs one dribble from each hand into a matched dribble.
const HUSS_BOUNCE_FRAC = 0.06; // a dribble leg must cover this much frame height
const HUSS_LEG_MAX_MS = 450; // each leg must finish this soon after the last turn
const HUSS_MATCH_MS = 350; // the two hands' bounces must be this close
const HUSS_REQUIRED = 3; // matched bounces needed for one huss
const HUSS_WINDOW_MS = 2200; // ...all inside this sliding window
const HUSS_SUPPRESS_MS = 900; // no re-trigger while the clip is talking
const HUSS_TURN_FRAC = 0.008; // reversal noise floor, so jitter has no direction
const HUSS_EMA_ALPHA = 0.5; // same smoothing as huss.py
const HUSS_RING = 8; // matched-bounce ring buffer

function classifyHand(lm) {
  const pts = handPoints(lm);
  const handScale = dist(pts[0], pts[9]) || 1e-6;
  const f = fingerStates(pts);
  return {
    ...f,
    thumbOut: dist(pts[4], pts[17]) / handScale > 1.05,
    handScale,
    indexTip: pts[8],
    wrist: pts[0],
    palmCenter: pts[9],
  };
}

function winkScore(bs) {
  const l = bs.eyeBlinkLeft || 0;
  const r = bs.eyeBlinkRight || 0;
  if (Math.max(l, r) < WINK_THRESHOLD) return 0;
  return Math.abs(l - r);
}

function createDetector() {
  let lastFace = null; // { mouthCenter, faceWidth, mouthOpen, yaw, t }
  let faceSeenThisFrame = false;
  let flowHistory = []; // [t, magnitude]
  let peakHistory = []; // [t, magnitude * coherence]
  const dbg = {
    yaw: 0, pitch: 0, jaw: 0, eyeWide: 0, smile: 0, brow: 0, wink: 0, mag: 0, frac: 0, peak: 0, hands: 0,
    hussL: 0, hussR: 0, hussMatched: 0, hussAge: null, hussSuppress: 0,
  };

  // ---- huss: two hands dribbling in lockstep ------------------------------
  // Two fixed hand slots (leftmost / rightmost wrist) with preallocated state.
  // Nothing here allocates while the camera is running.
  const hussHands = [hussHand(), hussHand()];
  const hussMatched = new Float64Array(HUSS_RING); // ring of matched bounce times
  const huss = { head: 0, count: 0, pendingSide: -1, pendingT: 0, suppressUntil: 0 };

  function hussHand() {
    return {
      seen: false,
      x: 0,
      prevY: 0,
      dir: 0, // +1 = moving down (y grows), -1 = moving up, 0 = unknown
      turnT: 0, // when the current leg started (previous direction change)
      turnY: 0, // y at that turn
      extreme: 0, // running bottom (dir down) or top (dir up)
      extremeT: 0,
      pending: false, // a bottom is waiting for its up-stroke
      bottomY: 0,
      bottomT: 0,
      downStartT: 0,
      downAmp: 0,
      count: 0, // bounces seen this episode, for the HUD
    };
  }

  function resetHand(st) {
    st.seen = false;
    st.dir = 0;
    st.pending = false;
  }

  function wristY(lm, frameH) {
    const w = lm && lm[0];
    if (!w || typeof w.y !== "number") return null;
    const h = frameH > 0 ? frameH : 1;
    // MediaPipe hands over y already normalised to the frame; if a caller
    // ever passes pixels, fold them back into the same 0..1 space.
    return w.y > 1 ? w.y / h : w.y;
  }

  function hussOldest() {
    return huss.count
      ? hussMatched[(huss.head - huss.count + HUSS_RING) % HUSS_RING]
      : null;
  }

  /** One hand sample; returns the bounce's bottom timestamp, or -1. */
  function hussSample(st, y, now) {
    if (!st.seen) {
      st.seen = true;
      st.prevY = y;
      st.dir = 0;
      st.extreme = y;
      st.extremeT = now;
      st.turnY = y;
      st.turnT = now;
      st.pending = false;
      return -1;
    }

    const smooth = HUSS_EMA_ALPHA * y + (1 - HUSS_EMA_ALPHA) * st.prevY;
    const dy = smooth - st.prevY;
    st.prevY = smooth;

    if (st.dir === 0) {
      if (dy > HUSS_TURN_FRAC) {
        st.dir = 1;
        st.extreme = smooth;
        st.extremeT = now;
        st.turnY = smooth;
        st.turnT = now;
      } else if (dy < -HUSS_TURN_FRAC) {
        st.dir = -1;
        st.extreme = smooth;
        st.extremeT = now;
        st.turnY = smooth;
        st.turnT = now;
      }
      return -1;
    }

    if (st.dir > 0) {
      if (smooth >= st.extreme) {
        st.extreme = smooth;
        st.extremeT = now;
      } else if (st.extreme - smooth >= HUSS_TURN_FRAC) {
        // Confirmed bottom: remember it, then wait for the up-stroke.
        st.pending = true;
        st.bottomY = st.extreme;
        st.bottomT = st.extremeT;
        st.downAmp = st.extreme - st.turnY;
        st.downStartT = st.turnT;
        st.dir = -1;
        st.extreme = smooth;
        st.extremeT = now;
        st.turnY = smooth;
        st.turnT = now;
      }
    } else if (smooth <= st.extreme) {
      st.extreme = smooth;
      st.extremeT = now;
    } else if (smooth - st.extreme >= HUSS_TURN_FRAC) {
      // The top arrived before this bottom produced a full up-stroke.
      st.pending = false;
      st.dir = 1;
      st.extreme = smooth;
      st.extremeT = now;
      st.turnY = smooth;
      st.turnT = now;
    }

    if (st.dir < 0 && st.pending && st.bottomY - smooth >= HUSS_BOUNCE_FRAC) {
      const fastDown = st.bottomT - st.downStartT <= HUSS_LEG_MAX_MS;
      const fastUp = now - st.bottomT <= HUSS_LEG_MAX_MS;
      const deepEnough = st.downAmp >= HUSS_BOUNCE_FRAC;
      st.pending = false;
      if (fastDown && fastUp && deepEnough) return st.bottomT;
    }
    return -1;
  }

  function hussAddMatched(t, now) {
    hussMatched[huss.head] = t;
    huss.head = (huss.head + 1) % HUSS_RING;
    if (huss.count < HUSS_RING) huss.count++;
    while (huss.count > 0) {
      const oldest = hussMatched[(huss.head - huss.count + HUSS_RING) % HUSS_RING];
      if (t - oldest > HUSS_WINDOW_MS) huss.count--;
      else break;
    }

    if (huss.count >= HUSS_REQUIRED) {
      huss.count = 0;
      huss.head = 0;
      huss.pendingSide = -1;
      huss.suppressUntil = now + HUSS_SUPPRESS_MS;
      hussHands[0].count = 0;
      hussHands[1].count = 0;
      return true;
    }
    return false;
  }

  function hussBounce(side, t, now) {
    if (now <= huss.suppressUntil) return false;
    if (huss.pendingSide >= 0 && huss.pendingSide !== side && t - huss.pendingT <= HUSS_MATCH_MS) {
      huss.pendingSide = -1;
      return hussAddMatched(t, now);
    }
    huss.pendingSide = side;
    huss.pendingT = t;
    return false;
  }

  function hussProcess(side, lm, now, frameH) {
    const y = wristY(lm, frameH);
    if (y === null) return false;
    const st = hussHands[side];
    st.x = lm[0].x;
    const bounceT = hussSample(st, y, now);
    if (bounceT < 0) return false;
    st.count++;
    return hussBounce(side, bounceT, now);
  }

  function nearestSlot(x) {
    const a = hussHands[0];
    const b = hussHands[1];
    if (a.seen && !b.seen) return 0;
    if (b.seen && !a.seen) return 1;
    if (!a.seen && !b.seen) return x < 0.5 ? 0 : 1;
    return Math.abs(x - a.x) <= Math.abs(x - b.x) ? 0 : 1;
  }

  function updateHuss(now, handLms, frameH) {
    const n = handLms.length;
    let fired = false;

    if (n === 0) {
      resetHand(hussHands[0]);
      resetHand(hussHands[1]);
      huss.pendingSide = -1;
      huss.count = 0; // no hands means no stale pair history
      huss.head = 0;
    } else if (n === 1) {
      const lm = handLms[0];
      const w = lm && lm[0];
      if (w && typeof w.x === "number") {
        const slot = nearestSlot(w.x);
        fired = hussProcess(slot, lm, now, frameH);
        resetHand(hussHands[1 - slot]);
      }
      huss.pendingSide = -1; // one hand can never complete a pair
    } else {
      const a = handLms[0];
      const b = handLms[1];
      const ax = a && a[0] && typeof a[0].x === "number" ? a[0].x : 0;
      const bx = b && b[0] && typeof b[0].x === "number" ? b[0].x : 0;
      const leftIsA = ax <= bx;
      fired = hussProcess(0, leftIsA ? a : b, now, frameH) || fired;
      fired = hussProcess(1, leftIsA ? b : a, now, frameH) || fired;
    }

    dbg.hussL = hussHands[0].count;
    dbg.hussR = hussHands[1].count;
    dbg.hussMatched = huss.count;
    const first = hussOldest();
    dbg.hussAge = first === null ? null : Math.max(0, now - first) / 1000;
    dbg.hussSuppress = Math.max(0, huss.suppressUntil - now) / 1000;
    return fired;
  }

  function updateFlow(now, flow) {
    if (!flow) return;
    flowHistory.push([now, flow.magnitude]);
    flowHistory = flowHistory.filter(([t]) => now - t < SPIN_FRACTION_WINDOW_MS);
    peakHistory.push([now, flow.magnitude * flow.coherence]);
    peakHistory = peakHistory.filter(([t]) => now - t < SPIN_FLOW_PEAK_HOLD_MS);
    dbg.mag = flow.magnitude;
    dbg.peak = Math.max(0, ...peakHistory.map(([, s]) => s));
    const elevated = flowHistory.filter(([, m]) => m > SPIN_MAG_THRESHOLD).length;
    dbg.frac = flowHistory.length ? elevated / flowHistory.length : 0;
  }

  function isSpinning(now) {
    flowHistory = flowHistory.filter(([t]) => now - t < SPIN_FRACTION_WINDOW_MS);
    if (!flowHistory.length) return false;
    const elevated = flowHistory.filter(([, m]) => m > SPIN_MAG_THRESHOLD).length;
    return elevated / flowHistory.length > SPIN_FRACTION_REQUIRED;
  }

  function updateFace(now, face) {
    faceSeenThisFrame = !!face;
    if (!face) return;
    const f = face.landmarks;
    const upper = pt(f[13]);
    const lower = pt(f[14]);
    const mouthCenter = mid(upper, lower);
    const faceWidth = dist(pt(f[234]), pt(f[454]));
    let yaw = 0;
    let pitch = 0;
    if (face.matrix) {
      yaw = yawFromMatrix(face.matrix);
      pitch = pitchFromMatrix(face.matrix);
    }
    lastFace = { mouthCenter, faceWidth, mouthOpen: dist(upper, lower) / faceWidth, yaw, t: now };
    dbg.yaw = yaw;
    dbg.pitch = pitch;
    const bs = face.blendshapes || {};
    dbg.jaw = bs.jawOpen || 0;
    dbg.smile = Math.max(bs.mouthSmileLeft || 0, bs.mouthSmileRight || 0);
    dbg.brow = bs.browInnerUp || 0;
    dbg.wink = winkScore(bs);
    dbg.eyeWide = Math.max(bs.eyeWideLeft || 0, bs.eyeWideRight || 0);
  }

  function decide(now, handLms) {
    const fresh = lastFace && now - lastFace.t < FACE_STALE_MS;

    // spinning in the chair beats everything else, hands included
    if (isSpinning(now)) return "spinCat";

    if (handLms.length === 0) {
      if (fresh && dbg.jaw > HUH_JAW_THRESHOLD && dbg.eyeWide > EYE_WIDE_THRESHOLD) return "huhCat";
      if (fresh && Math.abs(lastFace.yaw) > SIDE_EYE_YAW_DEG) return "sideEyeCat";
      if (fresh && dbg.pitch > SIDE_EYE_DOWN_PITCH_DEG) return "sideEyeDownCat";
      return "default";
    }

    // mouth open WITH a hand anywhere in frame
    if (fresh && dbg.jaw > MOUTH_OPEN_JAW_THRESHOLD) return "mouthOpenCat";

    const hands = handLms.map(classifyHand);

    if (hands.length === 2) {
      if (indexOnly(hands[0]) && indexOnly(hands[1])) {
        const avgScale = (hands[0].handScale + hands[1].handScale) / 2;
        if (dist(hands[0].indexTip, hands[1].indexTip) / avgScale < 1.4) return "twoFingersTogether";
      }
      if (fresh) {
        const { mouthCenter, faceWidth } = lastFace;
        const nearFace = hands.every((h) => dist(h.palmCenter, mouthCenter) / faceWidth < 2.2);
        if (nearFace) {
          const headTopY = mouthCenter.y - faceWidth * 1.1;
          if (hands.every((h) => h.palmCenter.y < headTopY)) return "twoHandsOnHead";
          if (hands.every((h) => h.curledCount === 4)) return "crashOutCat";
        }
      }
      if (hands.every((h) => h.curledCount === 0)) {
        const ys = hands.map((h) => h.palmCenter.y).sort((a, b) => a - b);
        if (ys[0] < DANCE_TOP_ZONE_Y && ys[1] > DANCE_BOTTOM_ZONE_Y) return "danceCat";
      }
    }

    const h = hands[0];
    if (h.curledCount === 4) return "fist";
    if (h.thumbOut && h.pinkyUp && !h.indexUp && !h.middleUp && !h.ringUp) return "rockstar";
    if (indexOnly(h)) {
      if (fresh && dist(h.indexTip, lastFace.mouthCenter) / lastFace.faceWidth < 0.55) return "shhh";
      return "oneFingerUp";
    }
    if (fresh) {
      const d = dist(h.palmCenter, lastFace.mouthCenter) / lastFace.faceWidth;
      const thr = faceSeenThisFrame ? HAND_COVER_FACE_DIST_FACE_SEEN : HAND_COVER_FACE_DIST_FACE_LOST;
      if (d < thr) return "handCoverFace";
    }
    if (h.curledCount === 0) return "handStretchedOut";
    if (fresh && Math.abs(lastFace.yaw) > SIDE_EYE_YAW_DEG) return "sideEyeCat";
    return "default";
  }

  return {
    update(ctx) {
      const now = ctx && typeof ctx.now === "number" ? ctx.now : 0;
      const hands = ctx && Array.isArray(ctx.hands) ? ctx.hands : [];
      updateFlow(now, ctx && ctx.flow);
      updateFace(now, ctx && ctx.face);
      dbg.hands = hands.length;
      // A deliberate two-hand dribble beats every pose, including the spin.
      if (updateHuss(now, hands, ctx && ctx.frameH)) return "hussCat";
      return decide(now, hands);
    },
    debug() {
      return [
        `hands ${dbg.hands}   yaw ${signed(dbg.yaw)}° (side-eye ±${SIDE_EYE_YAW_DEG})   pitch ${signed(dbg.pitch)}° (look-down >${SIDE_EYE_DOWN_PITCH_DEG})`,
        `flow ${fmt(dbg.mag)} (>${SPIN_MAG_THRESHOLD})   spin fraction ${fmt(dbg.frac)} (>${SPIN_FRACTION_REQUIRED})   peak ${fmt(dbg.peak)}`,
        `huss bounces L ${dbg.hussL}  R ${dbg.hussR}   first matched ${dbg.hussAge === null ? "—" : `${fmt(dbg.hussAge)}s`}   matched ${dbg.hussMatched}/${HUSS_REQUIRED}   suppress ${fmt(dbg.hussSuppress)}s`,
        `jawOpen ${fmt(dbg.jaw)}  eyeWide ${fmt(dbg.eyeWide)}  (huh >${HUH_JAW_THRESHOLD}/${EYE_WIDE_THRESHOLD}, laugh >${MOUTH_OPEN_JAW_THRESHOLD})`,
        `smile ${fmt(dbg.smile)}  browRaise ${fmt(dbg.brow)}  wink ${fmt(dbg.wink)}  (not wired to a meme)`,
      ];
    },
  };
}

export default {
  id: "cat",
  name: "Meowmeowcatcam",
  source: "~/Desktop/Gesture Meme Detector/gesture_meme.py",
  defaultGesture: "default",
  // home-page card crop: show more of the top so the ears fit
  coverPosition: "50% 25%",
  needs: { blendshapes: true, flow: true },
  debounce: { mode: "streak", stableFrames: 5, fallbackMs: 600 },
  memes: {
    hussCat: ["huss-cat-2.jpg"],
    spinCat: ["spin cat.mp4"],
    huhCat: ["huh.png"],
    sideEyeCat: ["side eye cat.jpg"],
    sideEyeDownCat: ["side eye.png"],
    mouthOpenCat: ["laugh and point .jpg"],
    twoFingersTogether: ["uwucat.jpg", "uwucatt.jpg", "fingers together muehehe .jpg"],
    twoHandsOnHead: ["two hands on head .jpg"],
    crashOutCat: ["crashout cat .jpg"],
    danceCat: ["two palms up.mp4"],
    fist: ["punchcat.jpg"],
    rockstar: ["cat.jpg"],
    shhh: ["shhcat.jpg"],
    oneFingerUp: ["profcat.jpg", "professorcat.jpg"],
    handCoverFace: ["hand cover face .jpg"],
    handStretchedOut: ["hand stretched out, palm facing up .jpg"],
    default: ["pokercat.jpg"],
  },
  // label + how to trigger, in the order the detector checks them
  guide: {
    hussCat: ["Huss huss huss", "Dribble both hands like a basketball, three bounces in two seconds."],
    spinCat: ["O I I A I", "Spin in your chair. Beats everything else."],
    huhCat: ["Huh", "Mouth open and eyes wide, no hands up."],
    sideEyeCat: ["Side eye", "Turn your head 15° or more."],
    sideEyeDownCat: ["Judgy cat munching", "Tilt your head down, no hands."],
    mouthOpenCat: ["Laugh and point", "Mouth wide open with a hand anywhere in frame."],
    twoFingersTogether: ["Muehehe", "Both index fingers up, tips touching."],
    twoHandsOnHead: ["Devastated cat", "Both hands up above your head."],
    crashOutCat: ["Crash out cat", "Two clenched fists up beside your face."],
    danceCat: ["Dance cat", "Two open palms, one high in the frame, one low."],
    fist: ["Punch", "One fist."],
    rockstar: ["Rockstar", "Thumb and pinky out (shaka)."],
    shhh: ["Shhh", "Index finger on your lips."],
    oneFingerUp: ["One finger up", "Index finger up, away from your face."],
    handCoverFace: ["Kidnap cat", "Hand over your face."],
    handStretchedOut: ["I have no monies", "Open palm out, away from your face."],
    default: ["Pokercat", "Nothing in particular."],
  },
  // gestures backed by a real audio file rather than the synth recipes
  sounds: {
    hussCat: "huss.mp3",
  },
  createDetector,
};
