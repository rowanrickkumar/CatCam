// Dog pack: hand-first reactions (thumbs up, peace, point, open palm) with
// face-only fallbacks last so a clear hand pose wins over a head tilt.
// Distances are ratios of palm length or face width. Face data is held for
// 1200ms so a hand near the mouth does not erase the mouth it is pointing at.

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

// --- hand thresholds ---------------------------------------------------------
const FIST_CURLED_COUNT = 4;
const THUMB_UP_DY_PALM = 0.2; // (thumbIP.y - thumbTip.y) / palm length
const THUMB_AWAY_PINKY_PALM = 1.0; // thumb tip to pinky MCP / palm length
const SHSH_MOUTH_DIST_FACE_W = 0.5; // index tip / face width
const OPEN_PALM_Z_DIFF_MAX = 0.02; // mean tip z - mean MCP z (negative = facing cam)

// --- face thresholds ---------------------------------------------------------
const YAW_SIDE_EYE_DEG = 18;
const JAW_TONGUE_OUT_MIN = 0.35;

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

function isIndexOnly(st) {
  return st.indexUp && !st.middleUp && !st.ringUp && !st.pinkyUp;
}

function isPeace(st) {
  return st.indexUp && st.middleUp && !st.ringUp && !st.pinkyUp;
}

function thumbUpRatio(pts) {
  return (pts[3].y - pts[4].y) / palmLength(pts);
}

function thumbAwayRatio(pts) {
  return dist(pts[4], pts[17]) / palmLength(pts);
}

function tipMinusMcpZ(pts) {
  const tips = (pts[8].z + pts[12].z + pts[16].z + pts[20].z) / 4;
  const mcps = (pts[5].z + pts[9].z + pts[13].z + pts[17].z) / 4;
  return tips - mcps;
}

export default {
  id: "dog",
  name: "Sir Waggington",
  tagline: "Scruffy optimist with no poker face.",
  emoji: "🐶",
  accent: "#4c7bd9",
  defaultGesture: "pokerDog",
  needs: { flow: false, pose: false },
  debounce: { mode: "streak", stableFrames: 5, fallbackMs: 600 },

  memes: {
    thumbsUp: ["dog-happy.svg"],
    fist: ["dog-shock.svg"],
    peace: ["dog-happy.svg"],
    pointUp: ["dog-smug.svg"],
    shhh: ["dog-smug.svg"],
    openPalm: ["dog-happy.svg"],
    twoHands: ["dog-happy.svg"],
    sideEye: ["dog-smug.svg"],
    tongueOut: ["dog-happy.svg"],
    pokerDog: ["dog-poker.svg"],
  },

  stickers: {
    thumbsUp: "👍",
    fist: "✊",
    peace: "✌️",
    pointUp: "☝️",
    shhh: "🤫",
    openPalm: "🖐️",
    twoHands: "🙌",
    sideEye: "👀",
    tongueOut: "😛",
    pokerDog: "🐶",
  },

  fx: {
    thumbsUp: "zoom",
    fist: "shake",
    peace: "none",
    pointUp: "tilt",
    shhh: "none",
    openPalm: "none",
    twoHands: "zoom",
    sideEye: "tilt",
    tongueOut: "zoom",
    pokerDog: "none",
  },

  // Key order is the detector check order, first match wins.
  guide: {
    thumbsUp: ["Thumbs Up", "One fist, thumb pointing clearly skyward."],
    fist: ["Fist", "One hand: curl all four fingers."],
    peace: ["Peace", "One hand: index and middle up, the rest curled."],
    pointUp: ["Point Up", "One index finger up, held away from your mouth."],
    shhh: ["Shhh", "One index finger touching your lips."],
    openPalm: ["Open Palm", "One flat hand, palm facing the camera."],
    twoHands: ["Two Hands", "Both hands up. Anything that is not a pose below."],
    sideEye: ["Side Eye", "Turn your head past 18° left or right."],
    tongueOut: ["Tongue Out", "Open your mouth like you are panting."],
    pokerDog: ["Poker Dog", "Just look at the camera. Default pose."],
  },

  createDetector() {
    const S = {
      face: null,
      faceAt: -Infinity,
      faceSeen: false,
      dbg: {
        yaw: 0,
        jaw: 0,
        hands: 0,
        curled: 0,
        thumbDy: 0,
        thumbAway: 0,
        mouthDist: 0,
        zDiff: 0,
        faceW: FACE_WIDTH_FALLBACK,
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
      let yaw = 0;
      if (face && face.matrix) {
        const py = pitchYawFromMatrix(face.matrix);
        yaw = py.yaw || 0;
      }

      const pts = hands.length ? handPoints(hands[0]) : null;
      const st = pts ? fingerStates(pts) : null;
      const thumbDy = pts ? thumbUpRatio(pts) : 0;
      const thumbAway = pts ? thumbAwayRatio(pts) : 0;
      const zDiff = pts ? tipMinusMcpZ(pts) : 0;
      const tipDist = pts ? dist2(pts[8], mouth) / fw : 0;

      const d = S.dbg;
      d.yaw = yaw;
      d.jaw = jaw;
      d.hands = hands.length;
      d.curled = st ? st.curledCount : 0;
      d.thumbDy = thumbDy;
      d.thumbAway = thumbAway;
      d.mouthDist = tipDist;
      d.zDiff = zDiff;
      d.faceW = fw;

      // Hand checks first; the face only gets a turn when no hand matches.
      if (pts) {
        const thumbOut = fingerExtended(pts, 2, 3, 4);
        if (
          st.curledCount === FIST_CURLED_COUNT &&
          thumbOut &&
          thumbDy > THUMB_UP_DY_PALM &&
          thumbAway > THUMB_AWAY_PINKY_PALM
        ) {
          return "thumbsUp";
        }

        if (st.curledCount === FIST_CURLED_COUNT) return "fist";

        if (isPeace(st)) return "peace";

        if (isIndexOnly(st)) {
          if (tipDist > SHSH_MOUTH_DIST_FACE_W) return "pointUp";
          return "shhh";
        }

        if (st.curledCount === 0 && zDiff < OPEN_PALM_Z_DIFF_MAX) return "openPalm";
      }

      if (hands.length >= 2) return "twoHands";

      if (Math.abs(yaw) > YAW_SIDE_EYE_DEG) return "sideEye";

      if (jaw > JAW_TONGUE_OUT_MIN) return "tongueOut";

      return "pokerDog";
    }

    function debug() {
      const d = S.dbg;
      return [
        `yaw ${signed(d.yaw)}° (>18)  jaw ${fmt(d.jaw)} (>0.35)  hands ${d.hands}  curled ${d.curled}`,
        `thumb dy ${fmt(d.thumbDy)} (>0.20)  thumb–pinky ${fmt(d.thumbAway)} (>1.00)  tipZ–MCPz ${fmt(d.zDiff)} (<0.02)`,
        `index→mouth ${fmt(d.mouthDist)} (shhh <0.50, point >0.50)  face width ${fmt(d.faceW)}`,
      ];
    }

    return { update, debug };
  },
};
