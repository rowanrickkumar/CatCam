/**
 * MediaPipe task loader.
 *
 * The vision bundle and WASM come from jsDelivr (the only network dependency
 * besides fonts); the model files are local and relative so the app still
 * works when served from a GitHub Pages subpath. Everything is memoized:
 * the app keeps one set of landmarkers for the whole session.
 */

import {
  FilesetResolver,
  HandLandmarker,
  FaceLandmarker,
  PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const VERSION = "0.10.14";
const WASM_PATH = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;

const MODELS = {
  hand: "models/hand_landmarker.task",
  face: "models/face_landmarker.task",
  pose: "models/pose_landmarker_lite.task",
};

const CONFIDENCE_DEFAULTS = {
  minDetectionConfidence: 0.5,
  minPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
};

const CONFIDENCE_KEYS = Object.keys(CONFIDENCE_DEFAULTS);

let filesetPromise = null;
const tasks = { hand: null, face: null, pose: null };
const pending = { hand: null, face: null, pose: null };
const overrides = { hand: {}, face: {} };

function fileset() {
  if (!filesetPromise) {
    filesetPromise = FilesetResolver.forVisionTasks(WASM_PATH).catch((err) => {
      filesetPromise = null; // allow a later retry after a transient 404/network
      throw err;
    });
  }
  return filesetPromise;
}

function shape(kind) {
  if (kind === "hand") return { numHands: 2 };
  if (kind === "face") {
    return {
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    };
  }
  return { numPoses: 1 };
}

function create(kind, fs, options) {
  if (kind === "hand") return HandLandmarker.createFromOptions(fs, options);
  if (kind === "face") return FaceLandmarker.createFromOptions(fs, options);
  return PoseLandmarker.createFromOptions(fs, options);
}

async function createTask(kind) {
  const fs = await fileset();
  const options = {
    baseOptions: { modelAssetPath: MODELS[kind], delegate: "GPU" },
    runningMode: "VIDEO",
    ...CONFIDENCE_DEFAULTS,
    ...overrides[kind],
    ...shape(kind),
  };

  try {
    return await create(kind, fs, options);
  } catch {
    // WebGL may exist without the shader/kernel support MediaPipe needs
    // (older ANGLE drivers, some Safari builds). CPU inference is slower but
    // dependable; the GPU error alone is usually a red herring, so only the
    // CPU failure is surfaced.
    const cpu = {
      ...options,
      baseOptions: { ...options.baseOptions, delegate: "CPU" },
    };
    return await create(kind, fs, cpu);
  }
}

/**
 * @param {"hand"|"face"|"pose"} kind
 * Resolves to a ready-to-use landmarker in VIDEO mode.
 */
export async function getTask(kind) {
  if (!MODELS[kind]) {
    throw new TypeError(`unknown landmarker: ${kind}`);
  }
  if (tasks[kind]) return tasks[kind];
  if (pending[kind]) return pending[kind]; // concurrent callers share one build

  const p = createTask(kind).then(
    (task) => {
      tasks[kind] = task;
      pending[kind] = null;
      return task;
    },
    (err) => {
      pending[kind] = null; // a failed build should not be cached
      throw err;
    },
  );
  pending[kind] = p;
  return p;
}

function confidencePatch(opts) {
  const out = {};
  if (!opts) return out;
  for (const key of CONFIDENCE_KEYS) {
    if (opts[key] !== undefined) out[key] = opts[key];
  }
  return out;
}

/**
 * Merge confidence overrides into the defaults. Existing tasks are updated in
 * place; tasks not built yet simply pick the values up at creation time.
 * @param {{hand?: object, face?: object}} opts
 */
export async function applyOptions(opts) {
  if (!opts) return;
  const updates = [];
  for (const kind of ["hand", "face"]) {
    const patch = confidencePatch(opts[kind]);
    if (!Object.keys(patch).length) continue;
    overrides[kind] = { ...overrides[kind], ...patch };
    const task = tasks[kind];
    if (task) {
      updates.push(
        task.setOptions({
          ...CONFIDENCE_DEFAULTS,
          ...overrides[kind],
          ...shape(kind),
        }),
      );
    }
  }
  await Promise.all(updates);
}
