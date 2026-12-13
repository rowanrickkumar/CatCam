// Hamster pack: glasses pinch, thumb votes, pointer-at-mouth, arm poses.
// Hand ratios use palm length; positional checks use face width or normalized
// frame units. The face is held for 1200ms so a hand covering the mouth still
// has a mouth to point at. Pose checks only run when a pose was supplied.

import {
  pt,
  dist,
  dist2,
  mid,
  sub,
  angleDeg,
  handPoints,
  fingerStates,
  fingerExtended,
  asinYawFromMatrix,
  fmt,
  signed,
} from "../core.js";

// --- shared face / hand units ------------------------------------------------
const FACE_STALE_MS = 1200;
const FACE_WIDTH_FALLBACK = 0.25; // normalized units, only before the first face
const MOUTH_FALLBACK = { x: 0.5, y: 0.55 };
const EYE_FALLBACK = { x: 0.5, y: 0.38 };

// --- hand thresholds ---------------------------------------------------------
const PINCH_PALM_MAX = 0.5; // thumb tip to index tip / palm length
const PINCH_MIDDLE_RATIO_MAX = 0.7; // pinch distance / thumb-to-middle-tip distance
const GLASSES_HEAD_DIST_FACE_W = 0.5; // pinch midpoint / face width from eye center
const FINGER_MOUTH_FRAME_DIST = 0.14; // index tip to mouth, normalized frame units
const THUMB_DY_PALM = 0.35; // (thumbIP.y - thumbTip.y) / palm length
const FIST_HEAD_DY_MAX = 0.15; // frame units from eye center
const FIST_HEAD_DX_MIN = 0.08;
const FIST_HEAD_DX_MAX = 0.3;

// --- pose thresholds ---------------------------------------------------------
const CROSS_ARMS_WRIST_DIST = 0.18; // frame units between wrists
const CROSS_ARMS_VIS_MIN = 0.5;
const BICEP_ELBOW_ANGLE_DEG = 100;
const BICEP_WRIST_ABOVE_SHOULDER = 0.06;
const BICEP_ELBOW_OUT = 0.06;

// --- face thresholds ---------------------------------------------------------
const SIDE_EYE_ASIN_YAW_DEG = 18;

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

function eyeCenterOf(face) {
  if (!face || !face.landmarks) return EYE_FALLBACK;
  return mid(pt(face.landmarks[33]), pt(face.landmarks[263]));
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

function thumbUpRatio(pts) {
  return (pts[3].y - pts[4].y) / palmLength(pts);
}

function armMetrics(sh, el, wr) {
  if (!sh || !el || !wr) return { angle: 180, wristUp: 0, elbowOut: 0 };
  return {
    angle: angleDeg(sub(sh, el), sub(wr, el)),
    wristUp: sh.y - wr.y,
    elbowOut: Math.abs(el.x - sh.x),
  };
}

function poseVisible(lm) {
  return lm && (lm.visibility == null ? 1 : lm.visibility);
}

export default {
  id: "hamster",
  name: "Biscuit",
  tagline: "Tiny cheeks, enormous opinions.",
  emoji: "🐹",
  accent: "#d9628b",
  defaultGesture: "pokerHam",
  needs: { flow: false, pose: true },
  landmarkerOptions: {
    hand: {
      minHandDetectionConfidence: 0.6,
      minHandPresenceConfidence: 0.6,
      minTrackingConfidence: 0.6,
    },
    face: {
      minFaceDetectionConfidence: 0.6,
      minFacePresenceConfidence: 0.6,
      minTrackingConfidence: 0.6,
    },
  },
  debounce: { mode: "vote", window: 12, majority: 7 },

  memes: {
    glasses: ["ham-smug.svg"],
    thumbsUp: ["ham-happy.svg"],
    thumbsDown: ["ham-sad.svg"],
    fingerMouth: ["ham-smug.svg"],
    nerd: ["ham-smug.svg"],
    crossArms: ["ham-smug.svg"],
    bicep: ["ham-happy.svg"],
    twoHands: ["ham-happy.svg"],
    sideEye: ["ham-smug.svg"],
    pokerHam: ["ham-poker.svg"],
  },

  stickers: {
    glasses: "🤓",
    thumbsUp: "👍",
    thumbsDown: "👎",
    fingerMouth: "🤫",
    nerd: "🤓",
    crossArms: "🙅",
    bicep: "💪",
    twoHands: "🙌",
    sideEye: "👀",
    pokerHam: "🐹",
  },

  fx: {
    glasses: "zoom",
    thumbsUp: "zoom",
    thumbsDown: "shake",
    fingerMouth: "none",
    nerd: "none",
    crossArms: "tilt",
    bicep: "zoom",
    twoHands: "none",
    sideEye: "tilt",
    pokerHam: "none",
  },

  // Key order is the detector check order, first match wins.
  guide: {
    glasses: ["Glasses", "Pinch thumb and index together at eye level."],
    thumbsUp: ["Thumbs Up", "Fist with the thumb pointing up."],
    thumbsDown: ["Thumbs Down", "Fist with the thumb pointing down."],
    fingerMouth: ["Finger To Mouth", "One index finger touching your lips."],
    nerd: ["Nerd", "Point a finger away from your face, or rest a fist by your head."],
    crossArms: ["Cross Arms", "Forearms crossed between shoulders and hips."],
    bicep: ["Bicep", "Bend an elbow hard with the wrist above the shoulder."],
    twoHands: ["Two Hands", "Both hands up. Anything not covered above."],
    sideEye: ["Side Eye", "Turn your head past 18° left or right."],
    pokerHam: ["Poker Ham", "Just look at the camera. Default pose."],
  },

  createDetector() {
    const S = {
      face: null,
      faceAt: -Infinity,
      faceSeen: false,
      dbg: {
        pinch: 0,
        pinchRatio: 0,
        headDist: 0,
        thumbDy: 0,
        mouthDist: 0,
        fistDx: 0,
        fistDy: 0,
        crossWrist: 0,
        elbow: 180,
        wristUp: 0,
        elbowOut: 0,
        yaw: 0,
        hands: 0,
        hasPose: false,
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
      const eyes = eyeCenterOf(face);
      let yaw = 0;
      if (face && face.matrix) yaw = asinYawFromMatrix(face.matrix) || 0;

      const pts = hands.length ? handPoints(hands[0]) : null;
      const st = pts ? fingerStates(pts) : null;
      const palm = pts ? palmLength(pts) : 1;
      const pinch = pts ? dist(pts[4], pts[8]) / palm : 0;
      const pinchMiddle = pts ? dist(pts[4], pts[12]) / palm : 0;
      const pinchRatio = pinchMiddle > 0.001 ? pinch / pinchMiddle : 0;
      const pinchMid = pts ? mid(pts[4], pts[8]) : { x: 0, y: 0 };
      const headDist = pts ? dist2(pinchMid, eyes) / fw : 0;
      const thumbDy = pts ? thumbUpRatio(pts) : 0;
      const mouthDist = pts ? dist2(pts[8], mouth) : 0;
      const palmC = pts ? palmCenter(pts) : { x: 0, y: 0 };
      const fistDx = palmC.x - eyes.x;
      const fistDy = palmC.y - eyes.y;

      const d = S.dbg;
      d.pinch = pinch;
      d.pinchRatio = pinchRatio;
      d.headDist = headDist;
      d.thumbDy = thumbDy;
      d.mouthDist = mouthDist;
      d.fistDx = fistDx;
      d.fistDy = fistDy;
      d.yaw = yaw;
      d.hands = hands.length;
      d.hasPose = Boolean(ctx.pose && ctx.pose.length >= 25);

      // Pose metrics are computed once so debug is complete even without a match.
      let crossArms = false;
      let bicep = false;
      const p = ctx.pose;
      if (p && p.length >= 25) {
        const wl = p[15];
        const wr = p[16];
        d.crossWrist = dist2(wl, wr);
        const shoulderY = (p[11].y + p[12].y) / 2;
        const hipY = (p[23].y + p[24].y) / 2;
        const wristY = (wl.y + wr.y) / 2;
        crossArms =
          d.crossWrist < CROSS_ARMS_WRIST_DIST &&
          wristY > shoulderY &&
          wristY < hipY &&
          poseVisible(wl) >= CROSS_ARMS_VIS_MIN &&
          poseVisible(wr) >= CROSS_ARMS_VIS_MIN;

        const left = armMetrics(p[11], p[13], p[15]);
        const right = armMetrics(p[12], p[14], p[16]);
        const best = left.angle <= right.angle ? left : right;
        d.elbow = best.angle;
        d.wristUp = best.wristUp;
        d.elbowOut = best.elbowOut;
        bicep =
          best.angle < BICEP_ELBOW_ANGLE_DEG &&
          best.wristUp > BICEP_WRIST_ABOVE_SHOULDER &&
          best.elbowOut > BICEP_ELBOW_OUT;
      }

      if (pts) {
        const thumbOut = fingerExtended(pts, 2, 3, 4);
        const fist = st.curledCount === 4;

        // A closed fist is never a glasses pinch; it is handled as nerd below.
        if (
          !fist &&
          pinch < PINCH_PALM_MAX &&
          pinchRatio < PINCH_MIDDLE_RATIO_MAX &&
          headDist < GLASSES_HEAD_DIST_FACE_W
        ) {
          return "glasses";
        }

        if (fist && thumbOut && thumbDy > THUMB_DY_PALM) return "thumbsUp";
        if (fist && thumbOut && thumbDy < -THUMB_DY_PALM) return "thumbsDown";

        if (isIndexOnly(st) && mouthDist < FINGER_MOUTH_FRAME_DIST) return "fingerMouth";

        const fistByHead =
          face &&
          fist &&
          Math.abs(fistDy) < FIST_HEAD_DY_MAX &&
          Math.abs(fistDx) >= FIST_HEAD_DX_MIN &&
          Math.abs(fistDx) <= FIST_HEAD_DX_MAX;
        if (isIndexOnly(st) || fistByHead) return "nerd";
      }

      if (crossArms) return "crossArms";
      if (bicep) return "bicep";

      if (hands.length >= 2) return "twoHands";

      if (Math.abs(yaw) > SIDE_EYE_ASIN_YAW_DEG) return "sideEye";

      return "pokerHam";
    }

    function debug() {
      const d = S.dbg;
      return [
        `pinch ${fmt(d.pinch)} (<0.50)  pinch/mid ${fmt(d.pinchRatio)} (<0.70)  eye→head ${fmt(d.headDist)} (<0.50)`,
        `thumb dy ${fmt(d.thumbDy)} (>0.35 | <-0.35)  index→mouth ${fmt(d.mouthDist)} (<0.14)  fist dx ${fmt(d.fistDx)} (0.08–0.30) dy ${fmt(d.fistDy)} (<0.15)`,
        `pose ${d.hasPose ? "yes" : "no"}  wrists ${fmt(d.crossWrist)} (<0.18)  elbow ${fmt(d.elbow)}° (<100)  wristUp ${fmt(d.wristUp)} (>0.06)  elbowOut ${fmt(d.elbowOut)} (>0.06)`,
        `asinYaw ${signed(d.yaw)}° (>18)  hands ${d.hands}  jaw ${fmt(blendScore(S.face, "jawOpen"))}  face ${S.faceSeen ? "live" : S.face ? "held" : "none"}`,
      ];
    }

    return { update, debug };
  },
};
