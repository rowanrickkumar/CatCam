// Synthesised meme audio engine: one-shot gesture stings + UI cues.
//
// Every gesture gets an original recipe (see sounds.js / AUDIO2.md) that loops
// for as long as the gesture is on screen. Nothing here touches the DOM or Web
// Audio at import time: the context is lazy, and every browser API is
// feature-detected so `node --test` can import this file.
//
// The short version of the scheduler:
//   * cycles start at exact AudioContext times (cycle N = start + N * period),
//   * a timer only wakes us up to schedule the *next* 0.35 s of audio,
//   * oscillators/noise are scheduled ahead of time, so timer jitter never
//     becomes audible drift.
//
// All voices of one gesture feed a per-gesture gain node ("bus"). Switching fades
// the bus out over 40 ms while the new bus fades in from silence.
//
// Signal path (added in AUDIO2):
//
//   voices -> per-gesture bus -> master gain (0.55) -> compressor -> soft clip
//          -> destination
//   voices (reverb > 0) -> send -> convolver -> return (0.24) -> master gain
//
// The per-recipe trim keeps the summed dry+wet peak at or below -0.9 dBFS
// before the compressor; the tanh clipper is only a safety net.

// `import * as` (rather than a named import) is deliberate: sounds.js is owned
// by another agent and may not export CUE_SOUNDS yet. A missing named export
// would be a link-time SyntaxError and break module load; a namespace import
// simply leaves the property undefined, which readCueSounds() handles.
import * as soundPack from "./sounds.js";

const MASTER_GAIN = 0.55; // contract default; recipe gain multiplies this
const PEAK_CEILING = 0.9; // headroom below 0 dBFS after summing every voice
const LOOKAHEAD = 0.35; // seconds of audio scheduled in advance
const TICK_MS = 350; // scheduler interval; equals the lookahead so no gaps
const START_DELAY = 0.06; // first cycle starts just after "now"
const ATTACK = 0.006; // 6 ms attack default
const STOP_FADE = 0.015; // de-click for stop()/mute(); not a musical fade
const SWITCH_FADE = 0.04; // 40 ms cross-fade when play() changes gesture
const HOLD_RELEASE = 0.02; // release tail for curve: "hold"
const FLOOR = 0.0001; // exponential ramps cannot reach 0
const DEFAULT_VOICE_GAIN = 0.5;
const DEFAULT_NOISE_BAND = 1200;
const MIN_PERIOD = 0.4;
const MAX_PERIOD = 4;
const MAX_VOICES = 8; // AUDIO2 hard rule (was 6)
const MAX_VOICE_DURATION = 60; // cues are one-shot; keep accidental infinity out
const NOISE_SECONDS = 1.5;

const SUB_GAIN = 0.55; // sub sine, one octave below the voice
const REVERB_SECONDS = 1.4;
const REVERB_RETURN = 0.24;
const REVERB_DECAY = 4.6;
const CLIP_CURVE_SCALE = 0.65; // y = tanh(0.65x)/0.65, endpoint ~= -1.12 dBFS
const MIN_CUE_RATE = 0.9;
const MAX_CUE_RATE = 1.6; // the unlock ladder rises a step per gesture

const WAVES = new Set(["sine", "square", "sawtooth", "triangle"]);
const CURVES = new Set(["exp", "linear", "hold"]);
const FILTER_TYPES = new Set(["lowpass", "highpass", "bandpass"]);
const FILTER_MIN_HZ = 20;
const FILTER_MAX_HZ = 16000;
const MAX_FILTER_Q = 1000;
const MAX_UNISON = 3;
const MAX_VIBRATO_DEPTH = 1200; // cents
const MAX_DETUNE = 2400; // cents; clamp only, data validation is looser

// Cue names are public API (register/unlock), not recipes. They let
// validateSounds() recognise a cue map even when sounds.js has not exported
// CUE_SOUNDS yet. The recipes themselves always come from CUE_SOUNDS.
const CUE_NAMES = new Set(["register", "unlock"]);
const EMPTY_SOUNDS = Object.freeze({});

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function isUnitNumber(value) {
  return isFiniteNumber(value) && value >= 0 && value <= 1;
}

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function clampGain(value, fallback) {
  return isFiniteNumber(value) ? clamp(value, 0, 1) : fallback;
}

function formatSeconds(value) {
  return `${Math.round(value * 1000) / 1000}s`;
}

/** Live read of sounds.js's CUE_SOUNDS; safe when the export is absent/empty. */
function readSounds() {
  try {
    const sounds = soundPack ? soundPack.SOUNDS : null;
    return sounds && typeof sounds === "object" && !Array.isArray(sounds) ? sounds : EMPTY_SOUNDS;
  } catch {
    return EMPTY_SOUNDS;
  }
}

function readCueSounds() {
  try {
    const cues = soundPack ? soundPack.CUE_SOUNDS : null;
    return cues && typeof cues === "object" && !Array.isArray(cues) ? cues : EMPTY_SOUNDS;
  } catch {
    return EMPTY_SOUNDS;
  }
}

// ---------------------------------------------------------------------------
// Static DSP tables (plain typed arrays, no AudioContext needed)
// ---------------------------------------------------------------------------

/** tanh soft clip. Slope 1 at 0, endpoint tanh(0.65)/0.65 ~= 0.879 (-1.12 dBFS). */
const CLIP_CURVE = (() => {
  const length = 2048;
  const curve = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const x = (i * 2) / (length - 1) - 1;
    curve[i] = Math.tanh(CLIP_CURVE_SCALE * x) / CLIP_CURVE_SCALE;
  }
  return curve;
})();

/** Cache of per-voice drive curves, keyed by drive in thousandths. */
const driveCurves = new Map();

function driveCurve(drive) {
  const amount = clamp(drive, 0, 1);
  const key = Math.round(amount * 1000);
  const cached = driveCurves.get(key);
  if (cached) return cached;

  // Contract: tanh(x * (1 + 8*drive)).
  const k = 1 + 8 * (key / 1000);
  const length = 2048;
  const curve = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const x = (i * 2) / (length - 1) - 1;
    curve[i] = Math.tanh(x * k);
  }
  driveCurves.set(key, curve);
  return curve;
}

// ---------------------------------------------------------------------------
// Pure validation helper (safe to call under Node, no AudioContext needed)
// ---------------------------------------------------------------------------

function normalizeGestureKeys(gestureKeys) {
  if (!gestureKeys) return null;
  if (Array.isArray(gestureKeys)) return new Set(gestureKeys);
  if (gestureKeys instanceof Set) return new Set(gestureKeys);
  if (typeof gestureKeys === "object") return new Set(Object.keys(gestureKeys));
  return null;
}

/**
 * True when a recipe map is a cue map: the caller said so, the map is the live
 * CUE_SOUNDS export, or every key is a known cue name. Cues are one-shot, so
 * their `period` is optional and `at + dur <= period` does not apply.
 */
function isCueMap(sounds, keys, explicit) {
  if (explicit === true) return true;
  if (explicit === false) return false;

  const cues = readCueSounds();
  if (cues && sounds === cues) return true;

  const cueKeys = new Set(CUE_NAMES);
  for (const key of Object.keys(cues)) cueKeys.add(key);

  const ownKeys = Object.keys(sounds);
  if (ownKeys.length === 0) return false;
  if (!ownKeys.every((key) => cueKeys.has(key))) return false;
  if (keys) {
    const requested = [...keys];
    if (requested.length === 0) return false;
    if (!requested.every((key) => cueKeys.has(key))) return false;
  }
  return true;
}

function validateFilter(filter, label, problems) {
  if (filter === undefined) return;
  if (!filter || typeof filter !== "object" || Array.isArray(filter)) {
    problems.push(`${label}.filter must be an object { type, freq, q }`);
    return;
  }

  if (!FILTER_TYPES.has(filter.type)) {
    problems.push(
      `${label}.filter.type must be one of ${[...FILTER_TYPES].map((t) => `"${t}"`).join(", ")}`
    );
  }

  if (!isFiniteNumber(filter.freq)) {
    problems.push(`${label}.filter.freq is required and must be a number in Hz`);
  } else if (filter.freq < FILTER_MIN_HZ || filter.freq > FILTER_MAX_HZ) {
    problems.push(
      `${label}.filter.freq must be between ${FILTER_MIN_HZ} and ${FILTER_MAX_HZ} Hz`
    );
  }

  if (
    filter.q !== undefined &&
    (!isFiniteNumber(filter.q) || filter.q <= 0 || filter.q > MAX_FILTER_Q)
  ) {
    problems.push(`${label}.filter.q must be a number greater than 0 and at most ${MAX_FILTER_Q}`);
  }
}

function validateVoice(voice, vlabel, period, oneShot, problems) {
  if (!voice || typeof voice !== "object" || Array.isArray(voice)) {
    problems.push(`${vlabel} must be a voice object`);
    return;
  }

  const at = voice.at;
  const dur = voice.dur;

  if (!isFiniteNumber(at)) {
    problems.push(`${vlabel}.at is required and must be a number`);
  } else if (at < 0) {
    problems.push(`${vlabel}.at must not be negative`);
  }

  if (!isFiniteNumber(dur)) {
    problems.push(`${vlabel}.dur is required and must be a number`);
  } else if (dur <= 0) {
    problems.push(`${vlabel}.dur must be greater than 0`);
  } else if (dur > MAX_VOICE_DURATION) {
    problems.push(`${vlabel}.dur must be at most ${MAX_VOICE_DURATION} seconds`);
  }

  // Cues are one-shot: they may omit `period`, and a one-shot voice does not
  // need to fit inside a loop period.
  if (
    !oneShot &&
    isFiniteNumber(at) &&
    isFiniteNumber(dur) &&
    isFiniteNumber(period) &&
    at + dur > period + 0.001
  ) {
    problems.push(
      `${vlabel} ends at ${formatSeconds(at + dur)}, past the ${formatSeconds(period)} period`
    );
  }

  if (voice.gain !== undefined && !isUnitNumber(voice.gain)) {
    problems.push(`${vlabel}.gain must be a number between 0 and 1`);
  }

  if (voice.noise === true) {
    if (voice.band !== undefined && !isFiniteNumber(voice.band)) {
      problems.push(`${vlabel}.band must be a number in Hz`);
    }
    if (voice.q !== undefined && !isFiniteNumber(voice.q)) {
      problems.push(`${vlabel}.q must be a number`);
    }
  } else {
    if (voice.from === undefined) {
      problems.push(`${vlabel}.from is required for oscillator voices`);
    } else if (!isFiniteNumber(voice.from)) {
      problems.push(`${vlabel}.from must be a number in Hz`);
    } else if (voice.from < 20 || voice.from > 12000) {
      problems.push(`${vlabel}.from must be between 20 and 12000 Hz`);
    }

    if (voice.wave !== undefined && !WAVES.has(voice.wave)) {
      problems.push(
        `${vlabel}.wave must be one of ${[...WAVES].map((w) => `"${w}"`).join(", ")}`
      );
    }
  }

  if (voice.to !== undefined && !isFiniteNumber(voice.to)) {
    problems.push(`${vlabel}.to must be a number in Hz`);
  }
  if (voice.detune !== undefined && !isFiniteNumber(voice.detune)) {
    problems.push(`${vlabel}.detune must be a number in cents`);
  }
  if (voice.pan !== undefined && (!isFiniteNumber(voice.pan) || voice.pan < -1 || voice.pan > 1)) {
    problems.push(`${vlabel}.pan must be a number between -1 and 1`);
  }
  if (voice.curve !== undefined && !CURVES.has(voice.curve)) {
    problems.push(
      `${vlabel}.curve must be one of ${[...CURVES].map((c) => `"${c}"`).join(", ")}`
    );
  }

  // --- AUDIO2 voice fields ------------------------------------------------
  validateFilter(voice.filter, vlabel, problems);

  if (voice.drive !== undefined && !isUnitNumber(voice.drive)) {
    problems.push(`${vlabel}.drive must be a number between 0 and 1`);
  }

  if (voice.reverb !== undefined && !isUnitNumber(voice.reverb)) {
    problems.push(`${vlabel}.reverb must be a number between 0 and 1`);
  }

  if (voice.attack !== undefined && (!isFiniteNumber(voice.attack) || voice.attack < 0)) {
    problems.push(`${vlabel}.attack must be a number of seconds, 0 or greater`);
  }

  if (voice.sub !== undefined && typeof voice.sub !== "boolean") {
    problems.push(`${vlabel}.sub must be a boolean`);
  }

  if (voice.unison !== undefined) {
    const unison = voice.unison;
    if (!unison || typeof unison !== "object" || Array.isArray(unison)) {
      problems.push(`${vlabel}.unison must be an object { count, detune }`);
    } else {
      if (
        !isFiniteNumber(unison.count) ||
        !Number.isInteger(unison.count) ||
        unison.count < 1 ||
        unison.count > MAX_UNISON
      ) {
        problems.push(`${vlabel}.unison.count must be an integer between 1 and ${MAX_UNISON}`);
      }
      if (unison.detune !== undefined && !isFiniteNumber(unison.detune)) {
        problems.push(`${vlabel}.unison.detune must be a number in cents`);
      }
    }
  }

  if (voice.vibrato !== undefined) {
    const vibrato = voice.vibrato;
    if (!vibrato || typeof vibrato !== "object" || Array.isArray(vibrato)) {
      problems.push(`${vlabel}.vibrato must be an object { rate, depth }`);
    } else {
      if (!isFiniteNumber(vibrato.rate) || vibrato.rate <= 0) {
        problems.push(`${vlabel}.vibrato.rate must be a positive number in Hz`);
      }
      if (!isFiniteNumber(vibrato.depth)) {
        problems.push(`${vlabel}.vibrato.depth is required and must be a number in cents`);
      } else if (vibrato.depth < 0 || vibrato.depth > MAX_VIBRATO_DEPTH) {
        problems.push(`${vlabel}.vibrato.depth must be between 0 and ${MAX_VIBRATO_DEPTH} cents`);
      }
    }
  }
}

/**
 * Check a sounds.js-style recipe map against the pack's gesture keys.
 * Pure: only reads its arguments. Returns human-readable problems, [] if valid.
 *
 * Cue maps (`CUE_SOUNDS`) use the same recipe shape but are one-shot, so
 * `period` is optional. Pass `{ oneShot: true }` to force cue rules; otherwise
 * the live CUE_SOUNDS export (or a register/unlock-keyed map) is detected.
 *
 * @param {Record<string, object>} sounds
 * @param {Iterable<string>|Record<string, unknown>|null} [gestureKeys]
 * @param {{ oneShot?: boolean, cues?: boolean, kind?: "gesture"|"cue" }} [options]
 * @returns {string[]}
 */
export function validateSounds(sounds, gestureKeys, options) {
  const problems = [];

  if (!sounds || typeof sounds !== "object" || Array.isArray(sounds)) {
    return ["sounds must be an object mapping gesture keys to recipes"];
  }

  const keys = normalizeGestureKeys(gestureKeys);
  const explicit =
    options === true
      ? true
      : options === false
        ? false
        : options && typeof options === "object"
          ? (options.oneShot ?? options.cues ?? (options.kind === "cue" ? true : undefined))
          : undefined;
  const oneShot = isCueMap(sounds, keys, explicit);

  if (!oneShot && hasOwn(sounds, "default")) {
    problems.push('sounds must not define "default": the waiting cat is silent');
  }

  for (const key of Object.keys(sounds)) {
    const label = `sounds.${key}`;
    const recipe = sounds[key];

    if (!recipe || typeof recipe !== "object" || Array.isArray(recipe)) {
      problems.push(`${label} must be a recipe object`);
      continue;
    }

    const period = recipe.period;
    if (oneShot) {
      // Optional, but if present it must still be a sane positive duration.
      if (period !== undefined && (!isFiniteNumber(period) || period <= 0)) {
        problems.push(`${label}.period must be a positive number when provided`);
      }
    } else if (!isFiniteNumber(period)) {
      problems.push(`${label}.period is required and must be a number`);
    } else if (period < MIN_PERIOD || period > MAX_PERIOD) {
      problems.push(`${label}.period must be between ${MIN_PERIOD} and ${MAX_PERIOD} seconds`);
    }

    if (recipe.gain !== undefined && !isUnitNumber(recipe.gain)) {
      problems.push(`${label}.gain must be a number between 0 and 1`);
    }

    const voices = recipe.voices;
    if (!Array.isArray(voices)) {
      problems.push(`${label}.voices is required and must be an array`);
    } else if (voices.length === 0) {
      problems.push(`${label}.voices must contain at least one voice`);
    } else {
      if (voices.length > MAX_VOICES) {
        problems.push(`${label}.voices has ${voices.length} voices; the maximum is ${MAX_VOICES}`);
      }

      voices.forEach((voice, index) => {
        validateVoice(voice, `${label}.voices[${index}]`, period, oneShot, problems);
      });
    }

    if (keys && !oneShot && key !== "default" && !keys.has(key)) {
      problems.push(`${label} has no matching gesture in this pack`);
    }
  }

  // Only gesture maps must cover every gesture; cue keys are a fixed pair.
  if (keys && !oneShot) {
    for (const key of keys) {
      if (key !== "default" && !hasOwn(sounds, key)) {
        problems.push(`gesture "${key}" has no sound recipe`);
      }
    }
  }

  return problems;
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

/**
 * @param {{ sounds?: Record<string, object>, muted?: boolean }} [options]
 * @returns {{
 *   unlock: () => boolean,
 *   play: (gesture: string) => void,
 *   cue: (name: string, options?: { rate?: number }) => boolean,
 *   stop: () => void,
 *   setMuted: (muted: boolean) => void,
 *   readonly muted: boolean,
 *   readonly playing: string | null,
 *   destroy: () => void
 * }}
 */
export function createMemeAudio({ sounds, muted = false } = {}) {
  // No `window`, `document` or `AudioContext` is read at module scope; even the
  // constructor lookup waits for the first unlock() (which is also when a
  // polyfill, if any, has definitely been installed).
  const recipes = sounds && typeof sounds === "object" ? sounds : {};

  let ctx = null;
  let master = null; // 0.55 gain, the input of the fixed master chain
  let masterChain = []; // master input -> compressor -> clipper, for destroy()
  let reverb = null; // { convolver, returnGain } created on first send
  let noiseBuffer = null; // one shared white-noise buffer per context
  let current = null; // gesture key we want on screen (survives mute/visibility)
  let group = null; // active playback: { gesture, recipe, bus, period, origin, cycle }
  let timer = null; // setInterval handle for the lookahead loop
  let mutedNow = !!muted;
  let destroyed = false;

  const liveVoices = new Set(); // { sources, nodes, bus }
  const buses = new Set(); // every per-gesture gain node, fading or active
  const cleanupTimers = new Set();

  // ---- environment -------------------------------------------------------

  function documentHidden() {
    // Guarded because this file must be importable under Node.
    return typeof document !== "undefined" && document.hidden === true;
  }

  function ensureContext() {
    if (destroyed || ctx) return ctx;
    const AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (typeof AudioContextCtor !== "function") return null;

    let created = null;
    try {
      created = new AudioContextCtor();

      // bus sum -> master gain -> compressor -> soft clip -> destination
      const input = created.createGain();
      input.gain.value = MASTER_GAIN;

      const chain = [input];
      let tail = input;

      if (typeof created.createDynamicsCompressor === "function") {
        try {
          const compressor = created.createDynamicsCompressor();
          compressor.threshold.value = -20;
          compressor.knee.value = 6;
          compressor.ratio.value = 5;
          compressor.attack.value = 0.003;
          compressor.release.value = 0.25;
          tail.connect(compressor);
          tail = compressor;
          chain.push(compressor);
        } catch {
          // Keep the chain usable even if a node rejects its params.
        }
      }

      if (typeof created.createWaveShaper === "function") {
        try {
          const clipper = created.createWaveShaper();
          clipper.curve = CLIP_CURVE;
          clipper.oversample = "2x";
          tail.connect(clipper);
          tail = clipper;
          chain.push(clipper);
        } catch {
          // Ditto: a missing clipper is not worth losing audio over.
        }
      }

      tail.connect(created.destination);

      ctx = created;
      master = input;
      masterChain = chain;
    } catch {
      // Private mode / no output device / unsupported: stay a safe no-op.
      if (created) {
        try {
          const closing = created.close();
          if (closing && typeof closing.catch === "function") closing.catch(() => {});
        } catch {
          // already closed / unsupported
        }
      }
      ctx = null;
      master = null;
      masterChain = [];
    }
    return ctx;
  }

  function getNoiseBuffer() {
    // White noise, made once per context and reused by every noise voice.
    if (noiseBuffer || !ctx) return noiseBuffer;
    try {
      const length = Math.max(1, Math.round(ctx.sampleRate * NOISE_SECONDS));
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      noiseBuffer = buffer;
    } catch {
      noiseBuffer = null;
    }
    return noiseBuffer;
  }

  // ---- shared reverb -----------------------------------------------------

  /** 1.4 s exponential-decay noise impulse, decorrelated L/R. */
  function makeReverbImpulse() {
    const rate = ctx.sampleRate;
    const length = Math.max(1, Math.round(rate * REVERB_SECONDS));
    const buffer = ctx.createBuffer(2, length, rate);
    const fadeIn = Math.max(1, Math.round(rate * 0.002)); // 2 ms de-click

    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      // Independent noise plus a slightly different decay constant gives the
      // two channels a decorrelated tail rather than a mono reverb.
      const decay = REVERB_DECAY + channel * 0.35;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const envelope = Math.exp(-decay * t);
        const onset = i < fadeIn ? i / fadeIn : 1;
        data[i] = (Math.random() * 2 - 1) * envelope * onset;
      }
    }
    return buffer;
  }

  function ensureReverb() {
    if (!ctx || !master) return null;
    if (reverb) return reverb;

    try {
      const convolver = ctx.createConvolver();
      convolver.buffer = makeReverbImpulse();
      convolver.normalize = true; // let the convolver keep the tail's level sane

      const returnGain = ctx.createGain();
      returnGain.gain.value = REVERB_RETURN;
      convolver.connect(returnGain);
      returnGain.connect(master); // wet path is compressed/clipped with the dry

      reverb = { convolver, returnGain };
    } catch {
      reverb = null;
    }
    return reverb;
  }

  /**
   * Tear the convolver down. A ConvolverNode cannot be flushed, so this is how
   * stop()/mute()/hidden guarantee that the waiting cat has no reverb tail.
   * The next voice with reverb > 0 lazily creates a fresh, silent one.
   */
  function disposeReverb() {
    if (!reverb) return;
    const { convolver, returnGain } = reverb;
    reverb = null;
    try {
      convolver.disconnect();
    } catch {
      // already disconnected
    }
    try {
      returnGain.disconnect();
    } catch {
      // already disconnected
    }
  }

  // ---- voice construction ------------------------------------------------

  /**
   * Envelope maths for one voice.
   *   0 -> peak over `attack` (default 6 ms; linear, because an exponential
   *   ramp cannot start at 0). attack 0 sets the peak immediately: a click.
   *   "exp"   : peak -> 0.0001 exponentially across the body
   *   "linear": peak -> 0 linearly across the body
   *   "hold"  : flat at peak, then a short exponential release at the tail
   * All times are absolute AudioContext times, which is what makes the loop
   * drift-free: they are derived from the cycle start, not from timer ticks.
   */
  function makeEnvelope(peak, when, endAt, curve, attack) {
    const node = ctx.createGain();
    const body = Math.max(0.001, endAt - when);
    const requested = isFiniteNumber(attack) ? Math.max(0, attack) : ATTACK;
    const attackSeconds = Math.min(requested, body * 0.5);
    const attackEnd = when + attackSeconds;
    const gain = node.gain;

    if (attackSeconds <= 0) {
      gain.setValueAtTime(peak, when);
    } else {
      gain.setValueAtTime(0, when);
      gain.linearRampToValueAtTime(peak, attackEnd);
    }

    if (curve === "linear") {
      gain.linearRampToValueAtTime(0, endAt);
    } else if (curve === "hold") {
      const releaseAt = Math.max(attackEnd, endAt - HOLD_RELEASE);
      gain.setValueAtTime(peak, releaseAt);
      if (endAt > releaseAt) gain.exponentialRampToValueAtTime(FLOOR, endAt);
      else gain.setValueAtTime(FLOOR, endAt);
    } else if (endAt > attackEnd) {
      gain.exponentialRampToValueAtTime(FLOOR, endAt);
    } else {
      gain.setValueAtTime(FLOOR, endAt);
    }

    return node;
  }

  function removeVoice(record, hard = false) {
    if (!liveVoices.has(record)) return;
    liveVoices.delete(record);
    if (hard) {
      for (const source of record.sources) {
        try {
          source.stop();
        } catch {
          // already stopped / never started
        }
      }
    }
    for (const node of record.nodes) {
      try {
        node.disconnect();
      } catch {
        // disconnected twice or already collected
      }
    }
  }

  function makePanner(pan, when) {
    if (!isFiniteNumber(pan) || typeof ctx.createStereoPanner !== "function") return null;
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(clamp(pan, -1, 1), when);
    return panner;
  }

  function pitchHz(value) {
    const max = Math.max(20, ctx.sampleRate / 2 - 20);
    return clamp(value, 1, max);
  }

  function normalizeUnison(unison) {
    if (!unison || typeof unison !== "object") return { count: 1, detune: 0 };
    const count = Number.isInteger(unison.count) ? clamp(unison.count, 1, MAX_UNISON) : 1;
    const detune = isFiniteNumber(unison.detune) ? clamp(unison.detune, -MAX_DETUNE, MAX_DETUNE) : 0;
    return { count, detune };
  }

  function unisonOffsets(count, detune) {
    if (count <= 1) return [0];
    if (count === 2) return [-detune / 2, detune / 2];
    return [-detune, 0, detune];
  }

  function normalizeVibrato(vibrato) {
    if (!vibrato || typeof vibrato !== "object") return null;
    const depth = isFiniteNumber(vibrato.depth) ? clamp(vibrato.depth, 0, MAX_VIBRATO_DEPTH) : 0;
    if (!(depth > 0)) return null;
    const rate = isFiniteNumber(vibrato.rate) && vibrato.rate > 0 ? clamp(vibrato.rate, 0.01, 100) : 5;
    return { rate, depth };
  }

  function reverbAmount(value) {
    return isFiniteNumber(value) ? clamp(value, 0, 1) : 0;
  }

  /**
   * Per-voice biquad. Oscillators only get one when the recipe asks for it;
   * noise defaults to the historical band-pass (band/q) and uses `filter`
   * instead when present.
   */
  function makeVoiceFilter(voice, when) {
    const spec = voice.filter;
    let type;
    let freq;
    let q;

    if (spec && typeof spec === "object" && !Array.isArray(spec)) {
      type = FILTER_TYPES.has(spec.type) ? spec.type : "bandpass";
      freq = isFiniteNumber(spec.freq) ? spec.freq : null;
      q = isFiniteNumber(spec.q) ? spec.q : 1;
    } else if (voice.noise === true) {
      type = "bandpass";
      freq = isFiniteNumber(voice.band) ? voice.band : DEFAULT_NOISE_BAND;
      q = isFiniteNumber(voice.q) ? voice.q : 1;
    } else {
      return null;
    }

    if (!isFiniteNumber(freq)) return null;

    const filter = ctx.createBiquadFilter();
    filter.type = type;
    const maxHz = Math.max(FILTER_MIN_HZ, Math.min(FILTER_MAX_HZ, ctx.sampleRate / 2 - 100));
    filter.frequency.setValueAtTime(clamp(freq, FILTER_MIN_HZ, maxHz), when);
    filter.Q.setValueAtTime(clamp(q, 0.0001, MAX_FILTER_Q), when);
    return filter;
  }

  /** envelope -> drive -> pan. Returns the last node (pan or envelope). */
  function connectTail(voice, when, envelope, nodes) {
    let tail = envelope;

    const drive = isFiniteNumber(voice.drive) ? clamp(voice.drive, 0, 1) : 0;
    if (drive > 0 && typeof ctx.createWaveShaper === "function") {
      const shaper = ctx.createWaveShaper();
      shaper.curve = driveCurve(drive);
      shaper.oversample = "2x";
      tail.connect(shaper);
      tail = shaper;
      nodes.push(shaper);
    }

    const panner = makePanner(voice.pan, when);
    if (panner) {
      tail.connect(panner);
      tail = panner;
      nodes.push(panner);
    }

    return tail;
  }

  /** Dry path into the bus plus an optional post-envelope reverb send. */
  function connectOutputs(tail, voice, when, dest, nodes) {
    tail.connect(dest);

    const amount = reverbAmount(voice.reverb);
    if (!(amount > 0)) return;
    const shared = ensureReverb();
    if (!shared) return;

    const send = ctx.createGain();
    send.gain.setValueAtTime(amount, when);
    tail.connect(send);
    send.connect(shared.convolver);
    nodes.push(send);
  }

  function startVoice(sources, nodes, bus, when, endAt) {
    const record = { sources, nodes, bus, startAt: when };
    liveVoices.add(record);

    const primary = sources[0];
    if (primary) primary.onended = () => removeVoice(record);

    try {
      for (const source of sources) {
        source.start(when);
        source.stop(endAt + 0.02); // leave room for the release, then free nodes
      }
    } catch {
      removeVoice(record, true);
      return null;
    }
    return record;
  }

  /** Band-passed (or filtered) burst from the shared white-noise buffer. */
  function noiseVoice(voice, when, endAt, peak, dest) {
    const buffer = getNoiseBuffer();
    if (!buffer) return null;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = makeVoiceFilter(voice, when);
    const envelope = makeEnvelope(peak, when, endAt, normalizeCurve(voice.curve), voice.attack);

    const nodes = [source];
    if (filter) {
      source.connect(filter);
      filter.connect(envelope);
      nodes.push(filter);
    } else {
      source.connect(envelope);
    }
    nodes.push(envelope);

    const tail = connectTail(voice, when, envelope, nodes);
    connectOutputs(tail, voice, when, dest, nodes);

    return startVoice([source], nodes, dest, when, endAt);
  }

  /**
   * Oscillator voice: exponential pitch glide, unison stack, vibrato, sub and
   * pan. `rate` (cues only, 0.9..1.2) scales every oscillator frequency; noise
   * voices never see it.
   */
  function toneVoice(voice, when, endAt, peak, dest, rate) {
    const wave = WAVES.has(voice.wave) ? voice.wave : "sine";
    const fromBase = isFiniteNumber(voice.from) ? voice.from : 440;
    const toBase = isFiniteNumber(voice.to) && voice.to > 0 ? voice.to : null;
    const from = pitchHz(fromBase * rate);
    const to = toBase === null ? null : pitchHz(toBase * rate);

    const unison = normalizeUnison(voice.unison);
    const detuneOffsets = unisonOffsets(unison.count, unison.detune);
    const baseDetune = isFiniteNumber(voice.detune) ? voice.detune : 0;

    // Each unison copy is scaled by 1/count so a stack cannot multiply the
    // recipe's declared peak.
    const mix = ctx.createGain();
    mix.gain.value = 1 / unison.count;

    const sources = [];
    const nodes = [mix];
    const oscillators = [];

    for (let i = 0; i < unison.count; i++) {
      const oscillator = ctx.createOscillator();
      oscillator.type = wave;
      oscillator.frequency.setValueAtTime(from, when);
      if (to !== null) oscillator.frequency.exponentialRampToValueAtTime(to, endAt);
      oscillator.detune.setValueAtTime(baseDetune + detuneOffsets[i], when);
      oscillator.connect(mix);
      sources.push(oscillator);
      oscillators.push(oscillator);
      nodes.push(oscillator);
    }

    let subGain = null;
    if (voice.sub === true) {
      const sub = ctx.createOscillator();
      sub.type = "sine";
      sub.frequency.setValueAtTime(pitchHz((fromBase * rate) / 2), when);
      if (toBase !== null) sub.frequency.exponentialRampToValueAtTime(pitchHz((toBase * rate) / 2), endAt);
      if (baseDetune !== 0) sub.detune.setValueAtTime(baseDetune, when);

      subGain = ctx.createGain();
      subGain.gain.value = SUB_GAIN;
      sub.connect(subGain);

      sources.push(sub);
      nodes.push(sub, subGain);
    }

    const vibrato = normalizeVibrato(voice.vibrato);
    if (vibrato) {
      const lfo = ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.setValueAtTime(vibrato.rate, when);

      const depth = ctx.createGain();
      depth.gain.setValueAtTime(vibrato.depth, when);
      lfo.connect(depth);
      for (const oscillator of oscillators) depth.connect(oscillator.detune);

      sources.push(lfo);
      nodes.push(lfo, depth);
    }

    const filter = makeVoiceFilter(voice, when);
    const envelope = makeEnvelope(peak, when, endAt, normalizeCurve(voice.curve), voice.attack);

    if (filter) {
      mix.connect(filter);
      if (subGain) subGain.connect(filter);
      filter.connect(envelope);
      nodes.push(filter);
    } else {
      mix.connect(envelope);
      if (subGain) subGain.connect(envelope);
    }
    nodes.push(envelope);

    const tail = connectTail(voice, when, envelope, nodes);
    connectOutputs(tail, voice, when, dest, nodes);

    return startVoice(sources, nodes, dest, when, endAt);
  }

  function normalizeCurve(curve) {
    return CURVES.has(curve) ? curve : "exp";
  }

  function spawnVoice(voice, when, dest, rate = 1) {
    if (!voice || typeof voice !== "object") return null;

    const dur = isFiniteNumber(voice.dur) ? voice.dur : 0;
    if (!(dur > 0)) return null;
    const peak = clampGain(voice.gain, DEFAULT_VOICE_GAIN);
    if (!(peak > 0)) return null;

    const start = when + (isFiniteNumber(voice.at) ? Math.max(0, voice.at) : 0);
    const endAt = start + dur;

    try {
      return voice.noise === true
        ? noiseVoice(voice, start, endAt, peak, dest)
        : toneVoice(voice, start, endAt, peak, dest, rate);
    } catch {
      // Malformed data (or a mocked node) skips this voice, not the whole loop.
      return null;
    }
  }

  // ---- scheduling --------------------------------------------------------

  /**
   * Schedule one pass of a recipe at an absolute AudioContext time.
   * Voices are placed relative to `cycleAt`, so every loop is sample-accurate
   * even when the timer fires early or late.
   */
  function scheduleCycle(recipe, cycleAt) {
    if (!group || !Array.isArray(recipe.voices)) return;
    for (const voice of recipe.voices) spawnVoice(voice, cycleAt, group.bus);
  }

  /**
   * Lookahead loop. Cycles live on a fixed grid (`origin + cycle * period`), so
   * the timer only decides when we push the next window onto the audio graph;
   * timer jitter changes *when we schedule*, never when the sound plays. Late
   * ticks skip missed cycles instead of firing a burst of overlapping voices.
   */
  function scheduler() {
    if (!ctx || !group || mutedNow || destroyed) return;

    const now = ctx.currentTime;
    const { origin, period, recipe } = group;

    // If the tab was throttled we may have missed cycles. Move the cursor to
    // the first cycle that is still in the future.
    const firstFuture = Math.ceil((now + 0.005 - origin) / period);
    if (firstFuture > group.cycle) group.cycle = Math.max(0, firstFuture);

    const horizon = now + LOOKAHEAD;
    let guard = 0;
    while (origin + group.cycle * period <= horizon && guard++ < 8) {
      scheduleCycle(recipe, origin + group.cycle * period);
      group.cycle++;
    }
  }

  /**
   * Play a one-shot cue from sounds.js's CUE_SOUNDS. `options.rate` (0.9..1.2,
   * default 1) transposes every oscillator in the cue; noise stays put.
   * Returns false when there is nothing to play (no context yet, muted, hidden
   * tab, unknown cue) so callers never need guards.
   */
  function cue(name, options) {
    if (destroyed || mutedNow || !ctx || documentHidden()) return false;

    const cues = readCueSounds();
    if (!cues || !hasOwn(cues, name)) return false;
    const recipe = cues[name];
    if (!recipe || typeof recipe !== "object" || !Array.isArray(recipe.voices)) return false;

    const rawRate =
      isFiniteNumber(options) ? options : options && typeof options === "object" ? options.rate : undefined;
    const rate = isFiniteNumber(rawRate) ? clamp(rawRate, MIN_CUE_RATE, MAX_CUE_RATE) : 1;

    const bus = ctx.createGain();
    bus.gain.value = clampGain(recipe.gain, 1) * recipeTrim(recipe);
    bus.connect(master);
    buses.add(bus);

    const at = ctx.currentTime + START_DELAY;
    for (const voice of recipe.voices) spawnVoice(voice, at, bus, rate);

    const life = recipe.voices.reduce(
      (max, voice) => Math.max(max, (voice.at || 0) + (voice.dur || 0)),
      0.2
    );
    const handle = setTimeout(() => {
      cleanupTimers.delete(handle);
      for (const record of [...liveVoices]) {
        if (record.bus === bus) removeVoice(record, true);
      }
      try {
        bus.disconnect();
      } catch {
        // already gone
      }
      buses.delete(bus);
    }, (life + 0.25) * 1000);
    cleanupTimers.add(handle);
    return true;
  }

  /**
   * Play a gesture's sound exactly once: no loop. This is what the app uses:
   * the phrase fires when the meme appears and is allowed to finish, nothing
   * is rescheduled. `delay` lets the UI cue land first.
   */
  function playOnce(gesture, options) {
    if (destroyed || mutedNow || !ctx || documentHidden()) return false;
    const sounds = readSounds();
    if (!gesture || !hasOwn(sounds, gesture)) return false;
    const recipe = sounds[gesture];
    if (!recipe || typeof recipe !== "object" || !Array.isArray(recipe.voices)) return false;

    const requested = options && typeof options === "object" ? options.delay : undefined;
    const delay = isFiniteNumber(requested) ? clamp(requested, 0, 2) : 0;

    const bus = ctx.createGain();
    bus.gain.value = clampGain(recipe.gain, 1) * recipeTrim(recipe);
    bus.connect(master);
    buses.add(bus);

    const at = ctx.currentTime + START_DELAY + delay;
    for (const voice of recipe.voices) spawnVoice(voice, at, bus);

    const life = recipe.voices.reduce(
      (max, voice) => Math.max(max, (voice.at || 0) + (voice.dur || 0)),
      0.2,
    );
    const handle = setTimeout(() => {
      cleanupTimers.delete(handle);
      for (const record of [...liveVoices]) {
        if (record.bus === bus) removeVoice(record, true);
      }
      try {
        bus.disconnect();
      } catch {
        // already gone
      }
      buses.delete(bus);
    }, (life + delay + 0.3) * 1000);
    cleanupTimers.add(handle);
    return true;
  }

  function stopTimer() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  function startTimer() {
    stopTimer();
    scheduler(); // schedule the first window immediately
    timer = setInterval(scheduler, TICK_MS);
  }

  // ---- gain / lifecycle helpers -----------------------------------------

  /**
   * Worst-case simultaneous peak of one voice after sub and drive. Drive is
   * tanh(x * (1 + 8*drive)), so a small input can be boosted up to 9x before
   * the shaper saturates; using the shaped peak keeps the trim honest.
   */
  function voicePeak(voice) {
    const peak = clampGain(voice.gain, DEFAULT_VOICE_GAIN);
    const sub = voice && voice.sub === true ? SUB_GAIN : 0;
    const drive = voice && isFiniteNumber(voice.drive) ? clamp(voice.drive, 0, 1) : 0;
    const input = peak * (1 + sub);
    const dry = drive > 0 ? Math.tanh(input * (1 + 8 * drive)) : input;
    const wet = dry * reverbAmount(voice && voice.reverb) * REVERB_RETURN;
    return dry + wet;
  }

  /** Worst-case peak of a recipe, including master gain. */
  function recipeTrim(recipe) {
    let sum = 0;
    for (const voice of Array.isArray(recipe.voices) ? recipe.voices : []) {
      if (voice && typeof voice === "object" && !(isFiniteNumber(voice.dur) && voice.dur <= 0)) {
        sum += voicePeak(voice);
      }
    }
    const peak = sum * clampGain(recipe.gain, 1) * MASTER_GAIN;
    return peak > PEAK_CEILING ? PEAK_CEILING / peak : 1;
  }

  function clearScheduled(bus, fade) {
    if (!ctx) return;
    const stopAt = ctx.currentTime + Math.max(0, fade) + 0.005;
    for (const record of [...liveVoices]) {
      if (bus && record.bus !== bus) continue;
      for (const source of record.sources) {
        try {
          source.stop(stopAt);
        } catch {
          // Node already ended; the cleanup below still disconnects it.
        }
      }
    }
  }

  function scheduleGroupCleanup(bus, fade) {
    const delay = (Math.max(0, fade) + 0.08) * 1000;
    const handle = setTimeout(() => {
      cleanupTimers.delete(handle);
      for (const record of [...liveVoices]) {
        if (record.bus === bus) removeVoice(record, true);
      }
      try {
        bus.disconnect();
      } catch {
        // already gone
      }
      buses.delete(bus);
    }, delay);
    cleanupTimers.add(handle);
  }

  /** Fade a bus to silence and stop everything that feeds it. */
  function retireBus(bus, fade) {
    if (!bus || !ctx) return;

    const now = ctx.currentTime;
    const end = now + Math.max(0, fade);
    const gain = bus.gain;
    try {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      if (fade > 0) gain.linearRampToValueAtTime(0, end);
      else gain.setValueAtTime(0, now);
    } catch {
      // Bus already disconnected (destroy race); stopping the voices is enough.
    }

    clearScheduled(bus, fade);
    scheduleGroupCleanup(bus, fade);
  }

  /** Silence the active gesture, optionally keeping it selected for resuming. */
  function silence(fade) {
    stopTimer();
    const old = group;
    group = null;
    if (old) retireBus(old.bus, fade);
  }

  function begin(gesture) {
    if (destroyed || !ctx || mutedNow || documentHidden()) return;
    const recipe = recipes[gesture];
    if (!recipe || typeof recipe !== "object" || !Array.isArray(recipe.voices)) return;
    if (group && group.gesture === gesture) return; // already looping

    // Cleanly hand over from whatever was playing (40 ms fade on the old bus).
    silence(group ? SWITCH_FADE : 0);

    const bus = ctx.createGain();
    const recipeGain = clampGain(recipe.gain, 1);
    bus.gain.value = recipeGain * recipeTrim(recipe);
    bus.connect(master);
    buses.add(bus);

    const period = isFiniteNumber(recipe.period) && recipe.period > 0 ? recipe.period : MAX_PERIOD;
    const origin = ctx.currentTime + START_DELAY;
    group = { gesture, recipe, bus, period, origin, cycle: 0 };
    startTimer();
  }

  // ---- visibility --------------------------------------------------------

  function onVisibilityChange() {
    if (documentHidden()) {
      // Pause, but remember `current` so returning to the tab resumes it.
      clearScheduled(null, STOP_FADE);
      silence(STOP_FADE);
      disposeReverb();
    } else if (current && !mutedNow) {
      begin(current);
    }
  }

  const hasDocument =
    typeof document !== "undefined" && typeof document.addEventListener === "function";
  if (hasDocument) document.addEventListener("visibilitychange", onVisibilityChange);

  // ---- public controller -------------------------------------------------

  function unlock() {
    if (destroyed) return false;
    if (!ensureContext()) return false;

    if (ctx.state !== "running" && typeof ctx.resume === "function") {
      const resumed = ctx.resume();
      if (resumed && typeof resumed.catch === "function") resumed.catch(() => {});
    }

    // A play() before unlock() was remembered in `current`; start it now.
    if (current && !mutedNow && !documentHidden() && !group) begin(current);
    return true;
  }

  function play(gesture) {
    if (destroyed || !gesture) return;
    // While muted, play() is a complete no-op (including state changes).
    if (mutedNow) return;

    if (gesture === "default" || !hasOwn(recipes, gesture)) {
      // The waiting cat is silent; an unknown key is treated the same way so a
      // stale recipe never loops forever.
      if (gesture !== current) {
        current = null;
        silence(STOP_FADE);
        disposeReverb();
      } else if (!group) {
        current = null;
      }
      return;
    }

    // Repeats are ignored; showGesture() may fire on every debounce hiccup.
    if (gesture === current && group) return;
    if (gesture === current && !ctx) return; // remembered, starts on unlock()
    if (gesture === current && documentHidden()) return; // resumes when visible

    current = gesture;

    // Before unlock there is no context: remember and wait. begin() also
    // refuses while hidden.
    if (!ctx || documentHidden()) return;
    begin(gesture);
  }

  function stop() {
    if (destroyed) return;
    current = null;
    // Hard cut: cancel the voices already scheduled inside the lookahead window
    // so switching back to the waiting cat leaves no tail behind it.
    clearScheduled(null, 0);
    silence(0);
    // A ConvolverNode cannot be flushed; drop it so its tail cannot outlive the
    // hard stop (this is what keeps the waiting cat truly silent).
    disposeReverb();
  }

  function setMuted(next) {
    const value = !!next;
    if (destroyed || value === mutedNow) return;
    mutedNow = value;

    if (mutedNow) {
      // Immediate silence; `current` is kept so unmuting can resume the meme.
      clearScheduled(null, STOP_FADE);
      silence(STOP_FADE);
      disposeReverb();
    } else if (current && !documentHidden()) {
      begin(current);
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;

    stopTimer();
    silence(0);

    for (const handle of cleanupTimers) clearTimeout(handle);
    cleanupTimers.clear();

    // Hard-stop anything still ringing (silence(0) only retired the active bus).
    for (const record of [...liveVoices]) removeVoice(record, true);
    liveVoices.clear();

    // Pending fade timers were just cancelled, so release every bus directly.
    for (const bus of buses) {
      try {
        bus.disconnect();
      } catch {
        // already disconnected
      }
    }
    buses.clear();

    disposeReverb();

    if (hasDocument) document.removeEventListener("visibilitychange", onVisibilityChange);

    current = null;
    group = null;
    noiseBuffer = null;

    for (const node of masterChain) {
      try {
        node.disconnect();
      } catch {
        // already disconnected
      }
    }
    masterChain = [];
    master = null;

    if (ctx) {
      const closing = ctx;
      ctx = null;
      if (typeof closing.close === "function") {
        try {
          const closed = closing.close();
          if (closed && typeof closed.catch === "function") closed.catch(() => {});
        } catch {
          // context already closed / unsupported
        }
      }
    }
  }

  return {
    unlock,
    play,
    playOnce,
    cue,
    stop,
    setMuted,
    destroy,
    get muted() {
      return mutedNow;
    },
    get playing() {
      // The gesture the controller is currently committed to. Muting reports
      // null because nothing is audible (and play() is ignored while muted).
      return mutedNow ? null : current;
    },
  };
}
