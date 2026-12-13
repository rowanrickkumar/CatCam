// MediaPipe loading. Models ship with the site (models/), the WASM runtime
// comes from jsDelivr at the same version as the JS module.
import {
  FilesetResolver,
  HandLandmarker,
  FaceLandmarker,
  PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";

const DEFAULT_HAND = { minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 };
const DEFAULT_FACE = { minFaceDetectionConfidence: 0.5, minFacePresenceConfidence: 0.5, minTrackingConfidence: 0.5 };

let fileset = null;
const tasks = { hand: null, face: null, pose: null };
const pending = {};

async function create(Task, model, options) {
  // GPU where it works, CPU otherwise (some Safari/old GPU setups)
  for (const delegate of ["GPU", "CPU"]) {
    try {
      return await Task.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: model, delegate },
        runningMode: "VIDEO",
        ...options,
      });
    } catch (err) {
      if (delegate === "CPU") throw err;
      console.warn(`${model}: GPU delegate failed, retrying on CPU`, err);
    }
  }
}

const FACTORIES = {
  hand: () => create(HandLandmarker, "models/hand_landmarker.task", { numHands: 2, ...DEFAULT_HAND }),
  face: () =>
    create(FaceLandmarker, "models/face_landmarker.task", {
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      ...DEFAULT_FACE,
    }),
  pose: () => create(PoseLandmarker, "models/pose_landmarker.task", { numPoses: 1 }),
};

/** Create (once) and return a landmarker: "hand" | "face" | "pose". */
export async function getTask(kind) {
  if (tasks[kind]) return tasks[kind];
  if (!pending[kind]) {
    pending[kind] = (async () => {
      if (!fileset) fileset = await FilesetResolver.forVisionTasks(WASM);
      tasks[kind] = await FACTORIES[kind]();
      return tasks[kind];
    })();
  }
  return pending[kind];
}

/** Apply a cam's confidence settings (hamster uses 0.6), or reset to 0.5. */
export async function applyOptions(landmarkerOptions = {}) {
  if (tasks.hand) await tasks.hand.setOptions({ ...DEFAULT_HAND, ...(landmarkerOptions.hand || {}) });
  if (tasks.face) await tasks.face.setOptions({ ...DEFAULT_FACE, ...(landmarkerOptions.face || {}) });
}
