// Synthesised meme audio engine.
//
// Every gesture gets an original recipe (see sounds.js / AUDIO.md) that loops for
// as long as the gesture is on screen. Nothing here touches the DOM or Web Audio
// at import time: the context is lazy, and every browser API is feature-detected
// so `node --test` can import this file.
//
// The short version of the scheduler:
//   * cycles start at exact AudioContext times (cycle N = start + N * period),
//   * a timer only wakes us up to schedule the *next* 0.35 s of audio,
//   * oscillators/noise are scheduled ahead of time, so timer jitter never
//     becomes audible drift.
//
// All voices of one gesture feed a per-gesture gain node ("bus"). Switching fades
// the bus out over 40 ms while the new bus fades in from silence.

const MASTER_GAIN = 0.55; // contract default; recipe gain multiplies this
const PEAK_CEILING = 0.9; // headroom below 0 dBFS after summing every voice
const LOOKAHEAD = 0.35; // seconds of audio scheduled in advance
const TICK_MS = 350; // scheduler interval; equals the lookahead so no gaps
const START_DELAY = 0.06; // first cycle starts just after "now"
const ATTACK = 0.006; // 6 ms attack, as specified
const STOP_FADE = 0.015; // de-click for stop()/mute(); not a musical fade
const SWITCH_FADE = 0.04; // 40 ms cross-fade when play() changes gesture
const HOLD_RELEASE = 0.02; // release tail for curve: "hold"
const FLOOR = 0.0001; // exponential ramps cannot reach 0
const DEFAULT_VOICE_GAIN = 0.5;
const DEFAULT_NOISE_BAND = 1200;
const MIN_PERIOD = 0.4;
const MAX_PERIOD = 4;
const MAX_VOICES = 6;
const NOISE_SECONDS = 1.5;

const WAVES = new Set(["sine", "square", "sawtooth", "triangle"]);
const CURVES = new Set(["exp", "linear", "hold"]);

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
 * Check a sounds.js-style recipe map against the pack's gesture keys.
 * Pure: only reads its arguments. Returns human-readable problems, [] if valid.
 *
 * @param {Record<string, object>} sounds
 * @param {Iterable<string>|Record<string, unknown>|null} [gestureKeys]
 * @returns {string[]}
 */
export function validateSounds(sounds, gestureKeys) {
  const problems = [];

  if (!sounds || typeof sounds !== "object" || Array.isArray(sounds)) {
    return ["sounds must be an object mapping gesture keys to recipes"];
  }

  const keys = normalizeGestureKeys(gestureKeys);

  if (hasOwn(sounds, "default")) {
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
    if (!isFiniteNumber(period)) {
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
        const vlabel = `${label}.voices[${index}]`;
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
        }

        if (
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
      });
    }

    if (keys && key !== "default" && !keys.has(key)) {
      problems.push(`${label} has no matching gesture in this pack`);
    }
  }

  if (keys) {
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
  let master = null; // fixed 0.55 master gain -> destination
  let noiseBuffer = null; // one shared white-noise buffer per context
  let current = null; // gesture key we want on screen (survives mute/visibility)
  let group = null; // active playback: { gesture, recipe, bus, period, origin, cycle }
  let timer = null; // setInterval handle for the lookahead loop
  let mutedNow = !!muted;
  let destroyed = false;

  const liveVoices = new Set(); // { source, nodes, bus }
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
    try {
      ctx = new AudioContextCtor();
      master = ctx.createGain();
      master.gain.value = MASTER_GAIN;
      master.connect(ctx.destination);
    } catch {
      // Private mode / no output device / unsupported: stay a safe no-op.
      ctx = null;
      master = null;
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

  // ---- voice construction ------------------------------------------------

  /**
   * Envelope maths for one voice.
   *   0 -> peak over 6 ms (linear; an exponential ramp cannot start at 0)
   *   "exp"   : peak -> 0.0001 exponentially across the body
   *   "linear": peak -> 0 linearly across the body
   *   "hold"  : flat at peak, then a short exponential release at the tail
   * All times are absolute AudioContext times, which is what makes the loop
   * drift-free: they are derived from the cycle start, not from timer ticks.
   */
  function makeEnvelope(peak, when, endAt, curve) {
    const node = ctx.createGain();
    const body = Math.max(0.001, endAt - when);
    const attackEnd = when + Math.min(ATTACK, body * 0.5);
    const gain = node.gain;

    gain.setValueAtTime(0, when);
    gain.linearRampToValueAtTime(peak, attackEnd);

    if (curve === "linear") {
      gain.linearRampToValueAtTime(0, endAt);
    } else if (curve === "hold") {
      const releaseAt = Math.max(attackEnd, endAt - HOLD_RELEASE);
      gain.setValueAtTime(peak, releaseAt);
      gain.exponentialRampToValueAtTime(FLOOR, endAt);
    } else {
      gain.exponentialRampToValueAtTime(FLOOR, endAt);
    }

    return node;
  }

  function removeVoice(record, hard = false) {
    if (!liveVoices.has(record)) return;
    liveVoices.delete(record);
    if (hard) {
      try {
        record.source.stop();
      } catch {
        // already stopped / never started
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

  /** Band-passed burst from the shared white-noise buffer. */
  function noiseVoice(voice, when, endAt, peak, dest) {
    const buffer = getNoiseBuffer();
    if (!buffer) return null;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    const maxBand = Math.max(20, ctx.sampleRate / 2 - 100);
    const band = isFiniteNumber(voice.band) ? clamp(voice.band, 20, maxBand) : DEFAULT_NOISE_BAND;
    filter.frequency.setValueAtTime(Math.min(band, maxBand), when);
    filter.Q.setValueAtTime(isFiniteNumber(voice.q) ? Math.max(0.0001, voice.q) : 1, when);

    const envelope = makeEnvelope(peak, when, endAt, normalizeCurve(voice.curve));
    const panner = makePanner(voice.pan, when);

    source.connect(filter);
    filter.connect(envelope);

    const nodes = [source, filter, envelope];
    let tail = envelope;
    if (panner) {
      envelope.connect(panner);
      tail = panner;
      nodes.push(panner);
    }
    tail.connect(dest);

    return startVoice(source, nodes, dest, when, endAt);
  }

  /** Oscillator voice: optional exponential pitch glide, detune and pan. */
  function toneVoice(voice, when, endAt, peak, dest) {
    const source = ctx.createOscillator();
    source.type = WAVES.has(voice.wave) ? voice.wave : "sine";

    const from = isFiniteNumber(voice.from) ? clamp(voice.from, 20, 12000) : 440;
    source.frequency.setValueAtTime(from, when);
    if (isFiniteNumber(voice.to) && voice.to > 0) {
      const to = clamp(voice.to, 20, 12000);
      source.frequency.exponentialRampToValueAtTime(to, endAt);
    }
    if (isFiniteNumber(voice.detune)) source.detune.setValueAtTime(voice.detune, when);

    const envelope = makeEnvelope(peak, when, endAt, normalizeCurve(voice.curve));
    const panner = makePanner(voice.pan, when);

    source.connect(envelope);
    const nodes = [source, envelope];
    let tail = envelope;
    if (panner) {
      envelope.connect(panner);
      tail = panner;
      nodes.push(panner);
    }
    tail.connect(dest);

    return startVoice(source, nodes, dest, when, endAt);
  }

  function makePanner(pan, when) {
    if (!isFiniteNumber(pan) || typeof ctx.createStereoPanner !== "function") return null;
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(clamp(pan, -1, 1), when);
    return panner;
  }

  function startVoice(source, nodes, dest, when, endAt) {
    const record = { source, nodes, bus: dest, startAt: when };
    liveVoices.add(record);
    source.onended = () => removeVoice(record);
    try {
      source.start(when);
      source.stop(endAt + 0.02); // leave room for the release, then free nodes
    } catch {
      removeVoice(record, true);
      return null;
    }
    return record;
  }

  function normalizeCurve(curve) {
    return CURVES.has(curve) ? curve : "exp";
  }

  function spawnVoice(voice, when, dest) {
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
        : toneVoice(voice, start, endAt, peak, dest);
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

  /* One-shot UI cues. Short, never looping: a two-note notification blip when
     a gesture registers, and a rising "level up" arpeggio when one is found for
     the first time. Both are original synthesis; the reference points are the
     Discord/iPhone notification blip and the level-up fanfare used in meme
     edits, not any recorded clip. */
  const CUES = {
    register: {
      gain: 0.55,
      voices: [
        { wave: "triangle", at: 0, dur: 0.07, from: 988, to: 1319, gain: 0.5, curve: "linear" },
        { wave: "sine", at: 0.075, dur: 0.12, from: 1319, to: 1568, gain: 0.42, curve: "linear" },
      ],
    },
    unlock: {
      gain: 0.7,
      voices: [
        { wave: "triangle", at: 0, dur: 0.09, from: 784, gain: 0.45, curve: "linear" },
        { wave: "triangle", at: 0.09, dur: 0.09, from: 988, gain: 0.45, curve: "linear" },
        { wave: "triangle", at: 0.18, dur: 0.09, from: 1175, gain: 0.45, curve: "linear" },
        { wave: "sine", at: 0.27, dur: 0.34, from: 1568, to: 1568, gain: 0.5, curve: "exp" },
        { noise: true, at: 0.24, dur: 0.28, gain: 0.16, band: 5200, q: 0.9 },
      ],
    },
  };

  /**
   * Play a one-shot cue. Returns false when there is nothing to play (no
   * context yet, muted, hidden tab, unknown cue) so callers never need guards.
   */
  function cue(name) {
    if (destroyed || mutedNow || !ctx || documentHidden()) return false;
    const recipe = CUES[name];
    if (!recipe || !Array.isArray(recipe.voices)) return false;

    const bus = ctx.createGain();
    bus.gain.value = clampGain(recipe.gain, 1) * recipeTrim(recipe);
    bus.connect(master);
    buses.add(bus);

    const at = ctx.currentTime + START_DELAY;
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
    }, (life + 0.25) * 1000);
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

  /** Worst-case simultaneous peak of a recipe, including master gain. */
  function recipeTrim(recipe) {
    let sum = 0;
    for (const voice of Array.isArray(recipe.voices) ? recipe.voices : []) {
      if (voice && typeof voice === "object" && !(isFiniteNumber(voice.dur) && voice.dur <= 0)) {
        sum += clampGain(voice.gain, DEFAULT_VOICE_GAIN);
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
      try {
        record.source.stop(stopAt);
      } catch {
        // Node already ended; the cleanup below still disconnects it.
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
      silence(STOP_FADE);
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
  }

  function setMuted(next) {
    const value = !!next;
    if (destroyed || value === mutedNow) return;
    mutedNow = value;

    if (mutedNow) {
      // Immediate silence; `current` is kept so unmuting can resume the meme.
      silence(STOP_FADE);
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

    if (hasDocument) document.removeEventListener("visibilitychange", onVisibilityChange);

    current = null;
    group = null;
    noiseBuffer = null;

    if (master) {
      try {
        master.disconnect();
      } catch {
        // already disconnected
      }
      master = null;
    }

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
