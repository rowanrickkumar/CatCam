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
  const dbg = { yaw: 0, pitch: 0, jaw: 0, eyeWide: 0, smile: 0, brow: 0, wink: 0, mag: 0, frac: 0, peak: 0, hands: 0 };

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
      const hands = Array.isArray(ctx && ctx.hands) ? ctx.hands : [];
      updateFlow(ctx && ctx.now, ctx && ctx.flow);
      updateFace(ctx && ctx.now, ctx && ctx.face);
      dbg.hands = hands.length;
      return decide(ctx && ctx.now, hands);
    },
    debug() {
      return [
        `hands ${dbg.hands}   yaw ${signed(dbg.yaw)}° (side-eye ±${SIDE_EYE_YAW_DEG})   pitch ${signed(dbg.pitch)}° (look-down >${SIDE_EYE_DOWN_PITCH_DEG})`,
        `flow ${fmt(dbg.mag)} (>${SPIN_MAG_THRESHOLD})   spin fraction ${fmt(dbg.frac)} (>${SPIN_FRACTION_REQUIRED})   peak ${fmt(dbg.peak)}`,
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
  createDetector,
};
