// Contract tests for the synthesised meme audio: the pure recipe data in
// sounds.js, the pure validateSounds() helper in audio.js, and the controller's
// DOM-free behaviour under Node.
//
// No browser, no Web Audio, no dependencies — node:test + node:assert/strict.
import { test } from "node:test";
import assert from "node:assert/strict";

import { SOUNDS } from "../sounds.js";
import { createMemeAudio, validateSounds } from "../audio.js";
import cat from "../packs/cat.js";

const GESTURES = Object.keys(cat.memes);
const SOUND_KEYS = Object.keys(SOUNDS);
// Every gesture except the silent resting state needs a recipe.
const EXPECTED_KEYS = GESTURES.filter((key) => key !== "default").sort();

const WAVES = ["sine", "square", "sawtooth", "triangle"];
const CURVES = ["exp", "linear", "hold"];
const MIN_PERIOD = 0.4;
const MAX_PERIOD = 4;
const MIN_VOICES = 1;
const MAX_VOICES = 6;
const MIN_HZ = 20;
const MAX_HZ = 12000;
const MIN_BAND = 20;
const MAX_BAND = 20000; // generous: bands are centre frequencies, not pitches
const PERIOD_EPSILON = 0.001;

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);

/** Walk every scalar leaf, yielding [path, value]. */
function* leaves(value, path = "SOUNDS") {
  if (value !== null && typeof value === "object") {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) yield* leaves(value[i], `${path}[${i}]`);
    } else {
      for (const [key, child] of Object.entries(value)) yield* leaves(child, `${path}.${key}`);
    }
    return;
  }
  yield [path, value];
}

/** Minimal valid recipe map + matching gesture keys, for mutation tests. */
function fixture() {
  return {
    gestureKeys: ["ok"],
    sounds: {
      ok: {
        period: 1,
        gain: 0.5,
        voices: [{ wave: "sine", at: 0, dur: 0.3, from: 440 }],
      },
    },
  };
}

const clone = (value) => JSON.parse(JSON.stringify(value));

// ---------------------------------------------------------------------------
// 1. data shape
// ---------------------------------------------------------------------------
test("sounds: keys are exactly the pack's non-default gestures", () => {
  assert.equal(GESTURES.length, 16, "cat pack should still expose 16 gestures");
  assert.equal(EXPECTED_KEYS.length, 15, "15 gestures need a sound recipe");
  assert.deepEqual([...SOUND_KEYS].sort(), EXPECTED_KEYS, "SOUNDS keys must match the pack minus default");

  assert.ok(!Object.hasOwn(SOUNDS, "default"), "SOUNDS must not define a recipe for the silent waiting cat");
  for (const key of SOUND_KEYS) {
    assert.ok(GESTURES.includes(key), `SOUNDS has a recipe for unknown gesture "${key}"`);
  }
});

test("sounds: every recipe has a sane period and 1-6 voices", () => {
  for (const [gesture, recipe] of Object.entries(SOUNDS)) {
    assert.ok(recipe && typeof recipe === "object" && !Array.isArray(recipe), `${gesture}: recipe must be an object`);

    assert.ok(isFiniteNumber(recipe.period), `${gesture}.period must be a finite number`);
    assert.ok(
      recipe.period >= MIN_PERIOD && recipe.period <= MAX_PERIOD,
      `${gesture}.period is ${recipe.period}s, expected ${MIN_PERIOD}-${MAX_PERIOD}s`,
    );

    if (recipe.gain !== undefined) {
      assert.ok(isFiniteNumber(recipe.gain), `${gesture}.gain must be a finite number`);
      assert.ok(recipe.gain >= 0 && recipe.gain <= 1, `${gesture}.gain is ${recipe.gain}, expected 0..1`);
    }

    assert.ok(Array.isArray(recipe.voices), `${gesture}.voices must be an array`);
    assert.ok(
      recipe.voices.length >= MIN_VOICES && recipe.voices.length <= MAX_VOICES,
      `${gesture} has ${recipe.voices.length} voices, expected ${MIN_VOICES}-${MAX_VOICES}`,
    );
  }
});

// ---------------------------------------------------------------------------
// 2. timing and voice fields
// ---------------------------------------------------------------------------
test("sounds: every voice fits inside its recipe period", () => {
  for (const [gesture, recipe] of Object.entries(SOUNDS)) {
    recipe.voices.forEach((voice, index) => {
      const label = `${gesture}.voices[${index}]`;
      assert.ok(isFiniteNumber(voice.at), `${label}.at must be a finite number`);
      assert.ok(voice.at >= 0, `${label}.at is ${voice.at}, must not be negative`);

      assert.ok(isFiniteNumber(voice.dur), `${label}.dur must be a finite number`);
      assert.ok(voice.dur > 0, `${label}.dur is ${voice.dur}, must be > 0`);

      const end = voice.at + voice.dur;
      assert.ok(
        end <= recipe.period + PERIOD_EPSILON,
        `${label} ends at ${end}s, past the ${recipe.period}s period`,
      );
    });
  }
});

test("sounds: voice sounds, gains and curves are well formed", () => {
  for (const [gesture, recipe] of Object.entries(SOUNDS)) {
    recipe.voices.forEach((voice, index) => {
      const label = `${gesture}.voices[${index}]`;

      if (voice.gain !== undefined) {
        assert.ok(isFiniteNumber(voice.gain), `${label}.gain must be a finite number`);
        assert.ok(voice.gain >= 0 && voice.gain <= 1, `${label}.gain is ${voice.gain}, expected 0..1`);
      }

      if (voice.curve !== undefined) {
        assert.ok(CURVES.includes(voice.curve), `${label}.curve is ${JSON.stringify(voice.curve)}, expected ${CURVES.join("|")}`);
      }

      if (voice.pan !== undefined) {
        assert.ok(isFiniteNumber(voice.pan), `${label}.pan must be a finite number`);
        assert.ok(voice.pan >= -1 && voice.pan <= 1, `${label}.pan is ${voice.pan}, expected -1..1`);
      }

      if (voice.detune !== undefined) {
        assert.ok(isFiniteNumber(voice.detune), `${label}.detune must be a finite number (cents)`);
      }

      if (voice.noise === true) {
        // Noise voices are percussion/air: band + q, no pitch required.
        if (voice.band !== undefined) {
          assert.ok(isFiniteNumber(voice.band), `${label}.band must be a finite number (Hz)`);
          assert.ok(
            voice.band >= MIN_BAND && voice.band <= MAX_BAND,
            `${label}.band is ${voice.band}Hz, expected ${MIN_BAND}-${MAX_BAND}Hz`,
          );
        }
        if (voice.q !== undefined) {
          assert.ok(isFiniteNumber(voice.q), `${label}.q must be a finite number`);
          assert.ok(voice.q > 0, `${label}.q is ${voice.q}, must be > 0`);
        }
      } else {
        // Oscillator voice: a pitch is mandatory.
        assert.ok(voice.from !== undefined, `${label}.from is required for an oscillator voice`);
        assert.ok(isFiniteNumber(voice.from), `${label}.from must be a finite number (Hz)`);
        assert.ok(
          voice.from >= MIN_HZ && voice.from <= MAX_HZ,
          `${label}.from is ${voice.from}Hz, expected ${MIN_HZ}-${MAX_HZ}Hz`,
        );

        if (voice.to !== undefined) {
          assert.ok(isFiniteNumber(voice.to), `${label}.to must be a finite number (Hz)`);
          assert.ok(voice.to > 0, `${label}.to is ${voice.to}Hz, must be > 0`);
        }

        if (voice.wave !== undefined) {
          assert.ok(WAVES.includes(voice.wave), `${label}.wave is ${JSON.stringify(voice.wave)}, expected ${WAVES.join("|")}`);
        }
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 3. JSON-ability
// ---------------------------------------------------------------------------
test("sounds: recipes are plain JSON data with finite numeric leaves", () => {
  const roundTrip = JSON.parse(JSON.stringify(SOUNDS));
  assert.deepEqual(roundTrip, SOUNDS, "SOUNDS must survive a JSON round trip unchanged");

  for (const [path, value] of leaves(SOUNDS)) {
    const type = typeof value;
    assert.ok(
      type === "number" || type === "string" || type === "boolean",
      `${path} is a ${type}; recipes may only contain JSON scalars`,
    );
    if (type === "number") {
      assert.ok(Number.isFinite(value), `${path} is ${value}; expected a finite number`);
    }
  }
});

// ---------------------------------------------------------------------------
// 4. validateSounds
// ---------------------------------------------------------------------------
test("validateSounds: the real (SOUNDS, gestureKeys) pair is clean", () => {
  assert.equal(typeof validateSounds, "function", "audio.js must export validateSounds");
  assert.deepEqual(validateSounds(SOUNDS, GESTURES), []);
  // The pack's gesture list minus default is an equally valid input shape.
  assert.deepEqual(validateSounds(SOUNDS, GESTURES.filter((key) => key !== "default")), []);
});

test("validateSounds: flags a missing period", () => {
  const { sounds, gestureKeys } = fixture();
  delete sounds.ok.period;
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for a missing period");
  assert.ok(problems.some((p) => /period/i.test(p)), `problems did not mention period: ${problems.join(" | ")}`);
});

test("validateSounds: flags out-of-range periods on both sides", () => {
  for (const period of [0.2, 5, 0]) {
    const { sounds, gestureKeys } = fixture();
    sounds.ok.period = period;
    const problems = validateSounds(sounds, gestureKeys);
    assert.ok(problems.length > 0, `expected a problem for period ${period}`);
    assert.ok(problems.some((p) => /period/i.test(p)), `period ${period}: ${problems.join(" | ")}`);
  }
});

test("validateSounds: flags an empty voices array", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ok.voices = [];
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for an empty voices array");
  assert.ok(problems.some((p) => /voices/i.test(p)), `problems did not mention voices: ${problems.join(" | ")}`);
});

test("validateSounds: flags a voice missing dur", () => {
  const { sounds, gestureKeys } = fixture();
  delete sounds.ok.voices[0].dur;
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for a voice without dur");
  assert.ok(problems.some((p) => /dur/i.test(p)), `problems did not mention dur: ${problems.join(" | ")}`);
});

test("validateSounds: flags a voice that overflows the period", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ok.voices[0].at = 0.8;
  sounds.ok.voices[0].dur = 0.5; // 1.3s inside a 1s period
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for a voice past the period");
  assert.ok(problems.some((p) => /period/i.test(p)), `problems did not mention the period: ${problems.join(" | ")}`);
});

test("validateSounds: flags an oscillator voice without from", () => {
  const { sounds, gestureKeys } = fixture();
  delete sounds.ok.voices[0].from;
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for an oscillator without from");
  assert.ok(problems.some((p) => /from/i.test(p)), `problems did not mention from: ${problems.join(" | ")}`);
});

test("validateSounds: flags a default recipe", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.default = { period: 1, voices: [{ wave: "sine", at: 0, dur: 0.3, from: 440 }] };
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for defining default");
  assert.ok(problems.some((p) => /default/i.test(p)), `problems did not mention default: ${problems.join(" | ")}`);
});

test("validateSounds: flags a gesture with no recipe", () => {
  const { sounds } = fixture();
  const problems = validateSounds(sounds, ["ok", "silentCat"]);
  assert.ok(problems.length > 0, "expected a problem for a gesture with no recipe");
  assert.ok(problems.some((p) => p.includes("silentCat")), `problems did not mention silentCat: ${problems.join(" | ")}`);
});

test("validateSounds: flags a recipe for an unknown gesture", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ghostCat = { period: 1, voices: [{ wave: "sine", at: 0, dur: 0.3, from: 440 }] };
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for an unknown recipe key");
  assert.ok(problems.some((p) => p.includes("ghostCat")), `problems did not mention ghostCat: ${problems.join(" | ")}`);
});

test("validateSounds: does not mutate its arguments", () => {
  const { sounds, gestureKeys } = fixture();
  const before = clone(sounds);
  validateSounds(sounds, gestureKeys);
  assert.deepEqual(sounds, before);
  assert.deepEqual(gestureKeys, ["ok"]);
});

// ---------------------------------------------------------------------------
// 5. controller under Node (no DOM, no AudioContext)
// ---------------------------------------------------------------------------
test("controller: constructs without a DOM and starts silent", () => {
  assert.equal(typeof createMemeAudio, "function", "audio.js must export createMemeAudio");
  const audio = createMemeAudio({ sounds: SOUNDS });
  try {
    assert.equal(audio.muted, false);
    assert.equal(audio.playing, null, "a fresh controller must not be playing anything");
    assert.equal(typeof audio.unlock, "function");
    assert.equal(typeof audio.play, "function");
    assert.equal(typeof audio.stop, "function");
    assert.equal(typeof audio.setMuted, "function");
    assert.equal(typeof audio.destroy, "function");
  } finally {
    audio.destroy();
  }

  // Also safe with no options at all.
  const bare = createMemeAudio();
  bare.destroy();
});

test("controller: unlock() returns false in Node instead of throwing", () => {
  const audio = createMemeAudio({ sounds: SOUNDS });
  try {
    assert.equal(typeof globalThis.AudioContext, "undefined", "this test assumes Node has no AudioContext");
    assert.equal(audio.unlock(), false, "unlock() must report failure when Web Audio is unavailable");
    assert.equal(audio.unlock(), false, "unlock() is idempotent and safe to call repeatedly");
    assert.equal(audio.playing, null);
  } finally {
    audio.destroy();
  }
});

test("controller: every method is a safe no-op without Web Audio", () => {
  const audio = createMemeAudio({ sounds: SOUNDS });
  try {
    assert.doesNotThrow(() => audio.play());
    assert.doesNotThrow(() => audio.play("default"));
    assert.doesNotThrow(() => audio.play("notAGesture"));
    assert.doesNotThrow(() => audio.setMuted(true));
    assert.doesNotThrow(() => audio.setMuted(false));
    assert.doesNotThrow(() => audio.stop());
  } finally {
    audio.destroy();
  }
});

test("controller: play() before unlock is remembered and starts on unlock", () => {
  // Documented in audio.js play(): "Before unlock there is no context: remember
  // and wait." So `playing` reports the pending gesture; unlock() returns false
  // here because Node has no AudioContext, and the gesture simply never starts.
  const audio = createMemeAudio({ sounds: SOUNDS });
  try {
    assert.equal(audio.playing, null);
    audio.play("huhCat");
    assert.equal(audio.playing, "huhCat", "a requested gesture is kept pending until unlock()");

    audio.play("default"); // the waiting cat cancels the pending sound
    assert.equal(audio.playing, null);

    audio.play("huhCat");
    audio.stop();
    assert.equal(audio.playing, null, "stop() clears the pending/active gesture");
  } finally {
    audio.destroy();
  }
});

test("controller: muted reflects setMuted and suppresses play()", () => {
  const audio = createMemeAudio({ sounds: SOUNDS });
  try {
    assert.equal(audio.muted, false);

    audio.setMuted(true);
    assert.equal(audio.muted, true);
    assert.equal(audio.playing, null, "muting reports silence");

    audio.play("huhCat");
    assert.equal(audio.playing, null, "play() is ignored while muted");

    audio.setMuted(true); // idempotent
    assert.equal(audio.muted, true);

    audio.setMuted(false);
    assert.equal(audio.muted, false);

    audio.setMuted(false); // idempotent
    assert.equal(audio.muted, false);
  } finally {
    audio.destroy();
  }
});

test("controller: unmuting resumes the remembered gesture", () => {
  // audio.js setMuted(false): "`current` is kept so unmuting can resume the meme."
  const audio = createMemeAudio({ sounds: SOUNDS });
  try {
    audio.play("danceCat");
    assert.equal(audio.playing, "danceCat");

    audio.setMuted(true);
    assert.equal(audio.playing, null);

    audio.setMuted(false);
    assert.equal(audio.playing, "danceCat", "the pre-mute gesture is restored on unmute");
  } finally {
    audio.destroy();
  }
});

test("controller: stop() and destroy() are idempotent and safe", () => {
  const audio = createMemeAudio({ sounds: SOUNDS });

  audio.play("fist");
  audio.stop();
  assert.equal(audio.playing, null);
  audio.stop();
  assert.equal(audio.playing, null);

  assert.doesNotThrow(() => audio.destroy());
  assert.doesNotThrow(() => audio.destroy(), "destroy() must be safe twice");
  assert.doesNotThrow(() => audio.stop(), "stop() after destroy must be safe");
  assert.doesNotThrow(() => audio.play("fist"), "play() after destroy must be safe");
  assert.equal(audio.unlock(), false, "unlock() after destroy must report false");
  assert.equal(audio.playing, null);
});

// ---------------------------------------------------------------------------
// 6. coverage: no two gestures share a recipe signature
// ---------------------------------------------------------------------------
test("sounds: every recipe has a distinct signature", () => {
  const signatures = new Map();

  for (const [gesture, recipe] of Object.entries(SOUNDS)) {
    const first = recipe.voices[0];
    const pitch = first && first.noise === true ? `band:${first.band}` : `from:${first.from}`;
    const signature = `${recipe.period}|${recipe.voices.length}|${pitch}`;
    const previous = signatures.get(signature);
    assert.equal(
      previous,
      undefined,
      `"${gesture}" and "${previous}" share the signature ${signature}`,
    );
    signatures.set(signature, gesture);
  }

  assert.equal(signatures.size, EXPECTED_KEYS.length, "every non-default gesture must own one signature");
});

// ---------------------------------------------------------------------------
// 7. regression guard: the waiting cat stays the silent default
// ---------------------------------------------------------------------------
test("pack: still 16 gestures with default as the silent resting state", () => {
  assert.equal(GESTURES.length, 16, `expected 16 gestures, found ${GESTURES.length}: ${GESTURES.join(", ")}`);
  assert.equal(cat.defaultGesture, "default", "the pack's default gesture must remain \"default\"");
  assert.ok(Object.hasOwn(cat.memes, "default"), "default must exist in memes");
  assert.ok(Object.hasOwn(cat.guide, "default"), "default must exist in guide");
  assert.ok(!Object.hasOwn(SOUNDS, "default"), "the default gesture must never get a sound recipe");
});
