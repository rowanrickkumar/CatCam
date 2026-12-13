// Cat pack: flow-driven spin plus a library of head and hand poses.
// Every threshold is a ratio (palm length / face width / frame fraction) so
// camera distance and hand size do not change the result. The last good face
// is kept for 1200ms because a palm over the mouth otherwise kills the face
// landmarks exactly when the "hand over face" poses should fire.

import {
  pt,
  dist,
  dist2,
  mid,
  handPoints,
  fingerStates,
  fingerExtended,
  pitchYawFromMatrix,
  fmt,
  signed,
} from "../core.js";

// --- shared face / hand units ------------------------------------------------
const FACE_STALE_MS = 1200;
const FACE_WIDTH_FALLBACK = 0.25; // normalized units, only before the first face
const MOUTH_FALLBACK = { x: 0.5, y: 0.55 };

// --- spin --------------------------------------------------------------------
const SPIN_MAG_MIN = 0.65; // flow magnitude, unitless
const SPIN_WINDOW_MS = 2200;
const SPIN_FRACTION_MIN = 0.55;
const SPIN_MIN_SPAN_MS = 700; // ignore the first frames of a fresh window
const SPIN_MIN_SAMPLES = 8;
const SPIN_SAMPLE_CAP_MS = 120;

// --- head-only checks --------------------------------------------------------
const JAW_HUH_MIN = 0.03; // blendshape score
const EYE_WIDE_HUH_MIN = 0.01;
const YAW_SIDE_EYE_DEG = 15;
const PITCH_SIDE_EYE_DOWN_DEG = 12;
const JAW_MOUTH_OPEN_MIN = 0.5;

// --- two-hand checks ---------------------------------------------------------
const FINGERS_GAP_PALM = 1.4; // index tip gap / mean palm length
const HANDS_HEAD_ABOVE_FACE_W = 1.1; // palms above mouthY - 1.1 * faceWidth
const HANDS_NEAR_FACE_W = 2.2;
const CRASH_NEAR_FACE_W = 2.2;
const DANCE_SPLIT_Y_FRAC = 0.35; // one palm above, one below this frame fraction

// --- one-hand checks ---------------------------------------------------------
const SHSH_MOUTH_DIST_FACE_W = 0.55; // index tip / face width
const COVER_FACE_DIST_FACE_W = 0.7; // palm center / face width, face live
const COVER_FACE_STALE_DIST_FACE_W = 0.9; // same, face held from an earlier frame

function blendScore(face, name) {
  const bs = face && face.blendshapes;
  if (!bs) return 0;
  let cats = bs;
  if (!Array.isArray(cats) && Array.isArray(cats.categories)) cats = cats.categories;
  if (Array.isArray(cats) && cats[0] && cats[0].categories) cats = cats[0].categories;
  if (Array.isArray(cats) && Array.isArray(cats[0])) cats = cats[0];
  for (let i = 0; i < cats.length; i++) {
    if (cats[i] && cats[i].categoryName === name) return cats[i].score || 0;
  }
  return 0;
}

function eyeWideScore(face) {
  return Math.max(blendScore(face, "eyeWideLeft"), blendScore(face, "eyeWideRight"));
}

function faceWidthOf(face) {
  if (!face || !face.landmarks) return FACE_WIDTH_FALLBACK;
  const w = dist(pt(face.landmarks[234]), pt(face.landmarks[454]));
  return w > 0.001 ? w : FACE_WIDTH_FALLBACK;
}

function mouthOf(face) {
  if (!face || !face.landmarks) return MOUTH_FALLBACK;
  return mid(pt(face.landmarks[13]), pt(face.landmarks[14]));
}

function palmLength(pts) {
  const l = dist(pts[0], pts[9]);
  return l > 0.001 ? l : 1;
}

function palmCenter(pts) {
  return mid(pts[0], pts[9]);
}

function isIndexOnly(st) {
  return st.indexUp && !st.middleUp && !st.ringUp && !st.pinkyUp;
}

function spinFraction(hist, now) {
  if (hist.length < SPIN_MIN_SAMPLES) return 0;
  const first = hist[0].t;
  const last = hist[hist.length - 1].t;
  if (last - first < SPIN_MIN_SPAN_MS) return 0;
  let hitMs = 0;
  let totalMs = 0;
  for (let i = 0; i < hist.length; i++) {
    const t = hist[i].t;
    const next = i + 1 < hist.length ? hist[i + 1].t : Math.min(now, t + SPIN_SAMPLE_CAP_MS);
    const w = Math.max(0, next - t);
    totalMs += w;
    if (hist[i].hit) hitMs += w;
  }
  return totalMs > 0 ? hitMs / totalMs : 0;
}

export default {
  id: "cat",
  name: "Meowmeow",
  tagline: "Deadpan tabby, deeply unimpressed.",
  emoji: "🐱",
  accent: "#e0803a",
  defaultGesture: "pokerCat",
  needs: { flow: true, pose: false },
  debounce: { mode: "streak", stableFrames: 5, fallbackMs: 600 },

  memes: {
    spinCat: ["cat-shock.svg"],
    huhCat: ["cat-shock.svg"],
    sideEyeCat: ["cat-smug.svg"],
    sideEyeDownCat: ["cat-smug.svg"],
    mouthOpenCat: ["cat-happy.svg"],
    twoFingersTogether: ["cat-happy.svg"],
    twoHandsOnHead: ["cat-shock.svg"],
    crashOutCat: ["cat-sad.svg"],
    danceCat: ["cat-happy.svg"],
    fist: ["cat-shock.svg"],
    rockstar: ["cat-happy.svg"],
    shhh: ["cat-smug.svg"],
    oneFingerUp: ["cat-happy.svg"],
    handCoverFace: ["cat-shock.svg"],
    handStretchedOut: ["cat-happy.svg"],
    pokerCat: ["cat-poker.svg"],
  },

  stickers: {
    spinCat: "🌀",
    huhCat: "😳",
    sideEyeCat: "👀",
    sideEyeDownCat: "🙄",
    mouthOpenCat: "😮",
    twoFingersTogether: "🤞",
    twoHandsOnHead: "🙆",
    crashOutCat: "😤",
    danceCat: "💃",
    fist: "✊",
    rockstar: "🤘",
    shhh: "🤫",
    oneFingerUp: "☝️",
    handCoverFace: "🙈",
    handStretchedOut: "🙌",
    pokerCat: "🐱",
  },

  fx: {
    spinCat: "zoom",
    huhCat: "shake",
    sideEyeCat: "tilt",
    sideEyeDownCat: "tilt",
    mouthOpenCat: "zoom",
    twoFingersTogether: "none",
    twoHandsOnHead: "shake",
    crashOutCat: "shake",
    danceCat: "zoom",
    fist: "none",
    rockstar: "zoom",
    shhh: "none",
    oneFingerUp: "tilt",
    handCoverFace: "none",
    handStretchedOut: "tilt",
    pokerCat: "none",
  },

  // Key order is the detector check order, first match wins.
  guide: {
    spinCat: ["Spin Cat", "Wave both hands fast across the frame for a moment."],
    huhCat: ["Huh Cat", "No hands: drop your jaw and widen your eyes."],
    sideEyeCat: ["Side Eye", "No hands: turn your head past 15° left or right."],
    sideEyeDownCat: ["Side Eye Down", "No hands: tilt your chin down and look up at the lens."],
    mouthOpenCat: ["Mouth Open", "With a hand in frame, open your mouth wide."],
    twoFingersTogether: ["Two Fingers", "Both hands: point one finger each, tips close together."],
    twoHandsOnHead: ["Hands On Head", "Both palms above your head, close to your face."],
    crashOutCat: ["Crash Out", "Both fists up beside your face."],
    danceCat: ["Dance", "Both palms open, one high and one low."],
    fist: ["Fist", "One hand: curl all four fingers."],
    rockstar: ["Rockstar", "One hand: thumb and pinky out only."],
    shhh: ["Shhh", "One finger to your lips."],
    oneFingerUp: ["One Finger Up", "One index finger up, away from your mouth."],
    handCoverFace: ["Hand Over Face", "Cover your mouth with your palm."],
    handStretchedOut: ["Hand Out", "One open hand, palm out."],
    pokerCat: ["Poker Cat", "Just look at the camera. Default pose."],
  },

  createDetector() {
    const S = {
      face: null,
      faceAt: -Infinity,
      faceSeen: false,
      flowHist: [],
      dbg: {
        yaw: 0,
        pitch: 0,
        jaw: 0,
        eyeWide: 0,
        mag: 0,
        spin: 0,
        hands: 0,
        curled: 0,
        faceW: FACE_WIDTH_FALLBACK,
        mouthDist: 0,
      },
    };

    function update(ctx) {
      const now = ctx.now;
      const hands = ctx.hands || [];

      S.faceSeen = Boolean(ctx.face);
      if (ctx.face) {
        S.face = ctx.face;
        S.faceAt = now;
      }
      const face = ctx.face || (S.face && now - S.faceAt <= FACE_STALE_MS ? S.face : null);
      if (!face) S.face = null;

      const fw = faceWidthOf(face);
      const mouth = mouthOf(face);
      const jaw = blendScore(face, "jawOpen");
      const eyeWide = eyeWideScore(face);
      let yaw = 0;
      let pitch = 0;
      if (face && face.matrix) {
        const py = pitchYawFromMatrix(face.matrix);
        yaw = py.yaw || 0;
        pitch = py.pitch || 0;
      }

      if (ctx.flow) {
        S.flowHist.push({ t: now, hit: (ctx.flow.magnitude || 0) > SPIN_MAG_MIN });
        const cutoff = now - SPIN_WINDOW_MS;
        while (S.flowHist.length && S.flowHist[0].t < cutoff) S.flowHist.shift();
      }
      const spin = spinFraction(S.flowHist, now);

      const d = S.dbg;
      d.yaw = yaw;
      d.pitch = pitch;
      d.jaw = jaw;
      d.eyeWide = eyeWide;
      d.mag = ctx.flow ? ctx.flow.magnitude || 0 : 0;
      d.spin = spin;
      d.hands = hands.length;
      d.faceW = fw;

      // 1. Spin beats every hand pose.
      if (spin >= SPIN_FRACTION_MIN) return "spinCat";

      // 2. No hands: only the face can act.
      if (!hands.length) {
        if (jaw > JAW_HUH_MIN && eyeWide > EYE_WIDE_HUH_MIN) return "huhCat";
        if (Math.abs(yaw) > YAW_SIDE_EYE_DEG) return "sideEyeCat";
        if (pitch > PITCH_SIDE_EYE_DOWN_DEG) return "sideEyeDownCat";
        return "pokerCat";
      }

      // 3. A wide-open mouth wins over any hand shape.
      if (jaw > JAW_MOUTH_OPEN_MIN) {
        d.curled = 0;
        return "mouthOpenCat";
      }

      // 4. Two-hand pair poses.
      if (hands.length >= 2) {
        const a = handPoints(hands[0]);
        const b = handPoints(hands[1]);
        const sa = fingerStates(a);
        const sb = fingerStates(b);
        d.curled = Math.min(sa.curledCount, sb.curledCount);
        const avgPalm = (palmLength(a) + palmLength(b)) / 2;

        if (isIndexOnly(sa) && isIndexOnly(sb) && dist2(a[8], b[8]) / avgPalm < FINGERS_GAP_PALM) {
          return "twoFingersTogether";
        }

        const pa = palmCenter(a);
        const pb = palmCenter(b);
        const headTopY = mouth.y - HANDS_HEAD_ABOVE_FACE_W * fw;
        if (
          pa.y < headTopY &&
          pb.y < headTopY &&
          dist2(pa, mouth) < HANDS_NEAR_FACE_W * fw &&
          dist2(pb, mouth) < HANDS_NEAR_FACE_W * fw
        ) {
          return "twoHandsOnHead";
        }

        if (
          sa.curledCount === 4 &&
          sb.curledCount === 4 &&
          dist2(pa, mouth) < CRASH_NEAR_FACE_W * fw &&
          dist2(pb, mouth) < CRASH_NEAR_FACE_W * fw
        ) {
          return "crashOutCat";
        }

        if (sa.curledCount === 0 && sb.curledCount === 0) {
          const hi = pa.y < pb.y ? pa : pb;
          const lo = pa.y < pb.y ? pb : pa;
          if (hi.y < DANCE_SPLIT_Y_FRAC && lo.y >= DANCE_SPLIT_Y_FRAC) return "danceCat";
        }
      }

      // 5. One-hand shapes (with two hands, the first hand may still match).
      const pts = handPoints(hands[0]);
      const st = fingerStates(pts);
      const palm = palmCenter(pts);
      d.curled = st.curledCount;
      d.mouthDist = dist2(palm, mouth) / fw;

      if (st.curledCount === 4) return "fist";

      const thumbOut = fingerExtended(pts, 2, 3, 4);
      if (!st.indexUp && !st.middleUp && !st.ringUp && st.pinkyUp && thumbOut) {
        return "rockstar";
      }

      if (isIndexOnly(st)) {
        const tipDist = dist2(pts[8], mouth) / fw;
        d.mouthDist = tipDist;
        if (tipDist < SHSH_MOUTH_DIST_FACE_W) return "shhh";
        return "oneFingerUp";
      }

      const coverLimit = S.faceSeen
        ? COVER_FACE_DIST_FACE_W
        : COVER_FACE_STALE_DIST_FACE_W;
      if (dist2(palm, mouth) / fw < coverLimit) return "handCoverFace";

      if (st.curledCount === 0) return "handStretchedOut";

      if (Math.abs(yaw) > YAW_SIDE_EYE_DEG) return "sideEyeCat";
      return "pokerCat";
    }

    function debug() {
      const d = S.dbg;
      return [
        `yaw ${signed(d.yaw)}° (>15)  pitch ${signed(d.pitch)}° (>12)  jaw ${fmt(d.jaw)} (>0.03 / >0.50)  eyeWide ${fmt(d.eyeWide)} (>0.01)`,
        `flow mag ${fmt(d.mag)} (>0.65)  spin ${fmt(d.spin)} (>0.55)  hands ${d.hands}  curled ${d.curled}`,
        `face ${S.faceSeen ? "live" : S.face ? "held" : "none"}  width ${fmt(d.faceW)}  hand→mouth ${fmt(d.mouthDist)} (<0.70 live / <0.90 held)`,
      ];
    }

    return { update, debug };
  },
};
