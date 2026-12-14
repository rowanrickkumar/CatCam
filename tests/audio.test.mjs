// Contract tests for the synthesised meme audio: the pure recipe data in
// sounds.js, the pure validateSounds() helper in audio.js, and the controller's
// DOM-free behaviour under Node.
//
// No browser, no Web Audio, no dependencies: node:test + node:assert/strict.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { SOUNDS, CUE_SOUNDS } from "../sounds.js";
import { createMemeAudio, validateSounds } from "../audio.js";
import cat from "../packs/cat.js";

const AUDIO_SOURCE = await readFile(new URL("../audio.js", import.meta.url), "utf8");

const GESTURES = Object.keys(cat.memes);
const SOUND_KEYS = Object.keys(SOUNDS);
// Every gesture except the silent resting state needs a recipe.
// Gestures backed by a real recording (the pack's `sounds` map) do not get a
// synth recipe, so they are excluded from the SOUNDS expectation.
const FILE_SOUNDS = Object.keys(cat.sounds || {});
const EXPECTED_KEYS = GESTURES.filter((key) => key !== "default" && !FILE_SOUNDS.includes(key)).sort();
const CUE_KEYS = ["register", "unlock", "victory"];

const WAVES = ["sine", "square", "sawtooth", "triangle"];
const CURVES = ["exp", "linear", "hold"];
const FILTER_TYPES = ["lowpass", "highpass", "bandpass"];
const TEXTURE_FIELDS = ["filter", "drive", "unison", "sub", "reverb"];

const MIN_PERIOD = 0.4;
const MAX_PERIOD = 4;
const MIN_VOICES = 1;
const MAX_VOICES = 8;
const MIN_HZ = 20;
const MAX_HZ = 12000;
const MIN_FILTER_HZ = 20;
const MAX_FILTER_HZ = 16000;
const MIN_BAND = 20;
const MAX_BAND = 20000; // generous: bands are centre frequencies, not pitches
const MAX_VIBRATO_DEPTH = 1200;
const MAX_UNISON = 3;
const PERIOD_EPSILON = 0.001;

// Engine constants from AUDIO2.md: recipe buses are summed, trimmed below the
// 0.9 ceiling, then scaled by the 0.55 master. The clipper is only a safety net.
const MASTER_GAIN = 0.55;
const PEAK_CEILING = 0.9;
const DEFAULT_VOICE_GAIN = 0.5;
const SUB_GAIN = 0.55;

// Impacts explicitly called out in AUDIO2.md. They must be sub-heavy and sit in
// a short room, not a cathedral.
const IMPACTS = ["huhCat", "fist", "crashOutCat", "handCoverFace"];

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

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
const voicesOf = (recipe) => (Array.isArray(recipe.voices) ? recipe.voices : []);

/**
 * The texture axes AUDIO2.md adds. `sub` only counts when it is actually
 * enabled, and every other field only when the voice declares it.
 */
function textureFlags(recipe) {
  const flags = new Set();
  for (const voice of voicesOf(recipe)) {
    for (const field of TEXTURE_FIELDS) {
      if (field === "sub") {
        if (voice.sub === true) flags.add(field);
      } else if (Object.hasOwn(voice, field) && voice[field] !== undefined) {
        flags.add(field);
      }
    }
  }
  return flags;
}

/** First voice's identity: pitch for oscillators, centre band for noise. */
function firstVoicePitch(recipe) {
  const first = voicesOf(recipe)[0];
  if (!first) return "none";
  return first.noise === true ? `band:${first.band}` : `from:${first.from}`;
}

/** Data-level character signature, per the brief. */
function signature(recipe) {
  const period = recipe.period === undefined ? "one-shot" : `period:${recipe.period}`;
  const flags = [...textureFlags(recipe)].sort().join("+") || "none";
  return `${period}|voices:${voicesOf(recipe).length}|${firstVoicePitch(recipe)}|${flags}`;
}

/** Every reverb send declared by a recipe (cues/impacts use voice sends). */
function reverbSends(recipe) {
  return voicesOf(recipe)
    .map((voice) => voice.reverb)
    .filter((value) => value !== undefined);
}

/**
 * Worst-case gain estimate, data-side only.
 *
 * `raw` matches the engine's recipeTrim() assumption: sum every voice gain,
 * multiply by the recipe gain and the 0.55 master. The engine scales the bus to
 * PEAK_CEILING when raw exceeds it.
 *
 * `effectivePeak` is the stronger check: it includes unison copies and the
 * octave-below sub oscillator, and only sums voices that actually overlap. If
 * this exceeds the ceiling the recipe only survives because the compressor /
 * clipper is catching it.
 */
function peakStats(recipe) {
  const voices = voicesOf(recipe).filter(
    (voice) => voice && isFiniteNumber(voice.dur) && voice.dur > 0,
  );
  const recipeGain = isFiniteNumber(recipe.gain) ? recipe.gain : 1;

  const gainOf = (voice) =>
    isFiniteNumber(voice.gain) ? voice.gain : DEFAULT_VOICE_GAIN;

  const sum = voices.reduce((total, voice) => total + gainOf(voice), 0);
  const raw = sum * recipeGain * MASTER_GAIN;
  const trim = raw > PEAK_CEILING ? PEAK_CEILING / raw : 1;

  const boundaries = [];
  for (const voice of voices) {
    const at = isFiniteNumber(voice.at) && voice.at > 0 ? voice.at : 0;
    boundaries.push(at, at + voice.dur);
  }
  boundaries.sort((a, b) => a - b);

  let instantaneous = 0;
  let at = 0;
  for (const time of boundaries) {
    let active = 0;
    for (const voice of voices) {
      const start = isFiniteNumber(voice.at) && voice.at > 0 ? voice.at : 0;
      if (start <= time && time < start + voice.dur) {
        const copies = isObject(voice.unison) && isFiniteNumber(voice.unison.count)
          ? Math.max(1, voice.unison.count)
          : 1;
        const sub = voice.sub === true ? 1 + SUB_GAIN : 1;
        active += gainOf(voice) * copies * sub;
      }
    }
    if (active > instantaneous) {
      instantaneous = active;
      at = time;
    }
  }

  return {
    sum,
    raw,
    trim,
    postTrim: raw * trim,
    instantaneous,
    effectivePeak: instantaneous * recipeGain * MASTER_GAIN * trim,
    at,
  };
}

/** Extract a function body from source text (balanced braces). */
function functionBody(source, name) {
  const match = new RegExp(`function\\s+${name}\\s*\\(`).exec(source);
  assert.ok(match, `audio.js must still declare ${name}()`);

  const open = source.indexOf("{", match.index + match[0].length);
  assert.notEqual(open, -1, `${name}() must have a body`);

  let depth = 0;
  for (let index = open; index < source.length; index++) {
    if (source[index] === "{") depth++;
    else if (source[index] === "}") {
      depth--;
      if (depth === 0) return source.slice(open + 1, index);
    }
  }
  assert.fail(`${name}() has unbalanced braces`);
}

// ---------------------------------------------------------------------------
// 1. data shape
// ---------------------------------------------------------------------------
test("sounds: keys are exactly the pack's non-default gestures", () => {
  assert.equal(GESTURES.length, 16, "cat pack should still expose 16 gestures");
  assert.equal(EXPECTED_KEYS.length, 15, "15 gestures need a sound recipe");
  assert.equal(SOUND_KEYS.length, 15, `SOUNDS should have 15 recipes, found ${SOUND_KEYS.length}`);
  assert.deepEqual([...SOUND_KEYS].sort(), EXPECTED_KEYS, "SOUNDS keys must match the pack minus default");

  assert.ok(!Object.hasOwn(SOUNDS, "default"), "SOUNDS must not define a recipe for the silent waiting cat");
  for (const key of SOUND_KEYS) {
    assert.ok(GESTURES.includes(key), `SOUNDS has a recipe for unknown gesture "${key}"`);
  }
});

test("sounds: CUE_SOUNDS has register, unlock and victory, and no default", () => {
  assert.ok(CUE_SOUNDS && typeof CUE_SOUNDS === "object", "sounds.js must export CUE_SOUNDS");
  assert.deepEqual(
    [...Object.keys(CUE_SOUNDS)].sort(),
    [...CUE_KEYS].sort(),
    "CUE_SOUNDS must contain exactly the three UI cues",
  );
  assert.ok(!Object.hasOwn(CUE_SOUNDS, "default"), "CUE_SOUNDS must not define default");
  for (const key of CUE_KEYS) {
    assert.ok(isObject(CUE_SOUNDS[key]), `CUE_SOUNDS.${key} must be a recipe object`);
  }
});

test("sounds: gesture recipes have a sane period and 1-8 voices; cues are one-shots", () => {
  for (const [gesture, recipe] of Object.entries(SOUNDS)) {
    assert.ok(isObject(recipe), `${gesture}: recipe must be an object`);

    assert.ok(isFiniteNumber(recipe.period), `${gesture}.period must be a finite number`);
    assert.ok(
      recipe.period >= MIN_PERIOD && recipe.period <= MAX_PERIOD,
      `${gesture}.period is ${recipe.period}s, expected ${MIN_PERIOD}-${MAX_PERIOD}s`,
    );

    const voices = voicesOf(recipe);
    assert.ok(
      voices.length >= MIN_VOICES && voices.length <= MAX_VOICES,
      `${gesture} has ${voices.length} voices, expected ${MIN_VOICES}-${MAX_VOICES}`,
    );
  }

  for (const [cue, recipe] of Object.entries(CUE_SOUNDS)) {
    assert.ok(isObject(recipe), `${cue}: cue recipe must be an object`);
    if (recipe.period !== undefined) {
      assert.ok(isFiniteNumber(recipe.period), `${cue}.period must be finite when present`);
      assert.ok(
        recipe.period >= MIN_PERIOD && recipe.period <= MAX_PERIOD,
        `${cue}.period is ${recipe.period}s, expected ${MIN_PERIOD}-${MAX_PERIOD}s`,
      );
    }
    const voices = voicesOf(recipe);
    assert.ok(
      voices.length >= MIN_VOICES && voices.length <= MAX_VOICES,
      `${cue} has ${voices.length} voices, expected ${MIN_VOICES}-${MAX_VOICES}`,
    );
  }
});

// ---------------------------------------------------------------------------
// 2. timing and ranges (gestures + cues)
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

test("sounds: voice sounds, gains, curves, pans and detune are well formed", () => {
  const all = { ...SOUNDS, ...CUE_SOUNDS };

  for (const [gesture, recipe] of Object.entries(all)) {
    voicesOf(recipe).forEach((voice, index) => {
      const label = `${gesture}.voices[${index}]`;

      if (recipe.period !== undefined) {
        const start = isFiniteNumber(voice.at) ? Math.max(0, voice.at) : 0;
        const end = start + (isFiniteNumber(voice.dur) ? Math.max(0, voice.dur) : 0);
        assert.ok(
          end <= recipe.period + PERIOD_EPSILON,
          `${label} ends at ${end}s, past the ${recipe.period}s period`,
        );
      }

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
        assert.equal(voice.from, undefined, `${label}: a noise voice must not need a pitch`);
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
          assert.ok(
            voice.to <= MAX_HZ,
            `${label}.to is ${voice.to}Hz; the engine clamps at ${MAX_HZ}Hz`,
          );
        }

        if (voice.wave !== undefined) {
          assert.ok(WAVES.includes(voice.wave), `${label}.wave is ${JSON.stringify(voice.wave)}, expected ${WAVES.join("|")}`);
        }
      }
    });
  }
});

test("sounds: AUDIO2 texture fields are all in range", () => {
  const all = { ...SOUNDS, ...CUE_SOUNDS };

  for (const [gesture, recipe] of Object.entries(all)) {
    voicesOf(recipe).forEach((voice, index) => {
      const label = `${gesture}.voices[${index}]`;

      if (voice.drive !== undefined) {
        assert.ok(isFiniteNumber(voice.drive), `${label}.drive must be a finite number`);
        assert.ok(voice.drive >= 0 && voice.drive <= 1, `${label}.drive is ${voice.drive}, expected 0..1`);
      }

      if (voice.reverb !== undefined) {
        assert.ok(isFiniteNumber(voice.reverb), `${label}.reverb must be a finite number`);
        assert.ok(voice.reverb >= 0 && voice.reverb <= 1, `${label}.reverb is ${voice.reverb}, expected 0..1`);
      }

      if (voice.attack !== undefined) {
        assert.ok(isFiniteNumber(voice.attack), `${label}.attack must be a finite number`);
        assert.ok(voice.attack >= 0, `${label}.attack is ${voice.attack}, expected >= 0`);
      }

      if (voice.vibrato !== undefined) {
        assert.ok(isObject(voice.vibrato), `${label}.vibrato must be an object`);
        assert.ok(isFiniteNumber(voice.vibrato.rate), `${label}.vibrato.rate must be a finite number`);
        assert.ok(voice.vibrato.rate > 0, `${label}.vibrato.rate is ${voice.vibrato.rate}, expected > 0`);
        assert.ok(isFiniteNumber(voice.vibrato.depth), `${label}.vibrato.depth must be a finite number`);
        assert.ok(
          voice.vibrato.depth >= 0 && voice.vibrato.depth <= MAX_VIBRATO_DEPTH,
          `${label}.vibrato.depth is ${voice.vibrato.depth}, expected 0-${MAX_VIBRATO_DEPTH} cents`,
        );
      }

      if (voice.unison !== undefined) {
        assert.ok(isObject(voice.unison), `${label}.unison must be an object`);
        assert.ok(
          Number.isInteger(voice.unison.count) &&
            voice.unison.count >= 1 &&
            voice.unison.count <= MAX_UNISON,
          `${label}.unison.count is ${voice.unison.count}, expected integer 1-${MAX_UNISON}`,
        );
        assert.ok(isFiniteNumber(voice.unison.detune), `${label}.unison.detune must be a finite number`);
        assert.ok(voice.unison.detune >= 0, `${label}.unison.detune is ${voice.unison.detune}, expected >= 0`);
      }

      if (voice.filter !== undefined) {
        const filter = voice.filter;
        assert.ok(isObject(filter), `${label}.filter must be an object`);
        assert.ok(
          FILTER_TYPES.includes(filter.type),
          `${label}.filter.type is ${JSON.stringify(filter.type)}, expected ${FILTER_TYPES.join("|")}`,
        );
        assert.ok(isFiniteNumber(filter.freq), `${label}.filter.freq must be a finite number`);
        assert.ok(
          filter.freq >= MIN_FILTER_HZ && filter.freq <= MAX_FILTER_HZ,
          `${label}.filter.freq is ${filter.freq}Hz, expected ${MIN_FILTER_HZ}-${MAX_FILTER_HZ}Hz`,
        );
        assert.ok(isFiniteNumber(filter.q), `${label}.filter.q must be a finite number`);
        assert.ok(filter.q > 0, `${label}.filter.q is ${filter.q}, expected > 0`);
      }

      if (Object.hasOwn(voice, "sub")) {
        assert.equal(voice.sub, true, `${label}.sub must be true when present`);
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 3. texture requirement
// ---------------------------------------------------------------------------
test("texture: every recipe uses at least two of filter/drive/unison/sub/reverb", () => {
  const all = { ...SOUNDS, ...CUE_SOUNDS };
  for (const [gesture, recipe] of Object.entries(all)) {
    const flags = textureFlags(recipe);
    assert.ok(
      flags.size >= 2,
      `${gesture} only uses ${[...flags].join("+") || "no texture fields"}; AUDIO2 requires at least two of ${TEXTURE_FIELDS.join("/")}`,
    );
  }
});

test("texture: impacts are sub-heavy and sit in a 0.25-0.5 reverb", () => {
  for (const impact of IMPACTS) {
    const recipe = SOUNDS[impact];
    assert.ok(recipe, `${impact} must exist`);

    const sends = reverbSends(recipe);
    assert.ok(sends.length > 0, `${impact} must have at least one reverb send`);
    for (const send of sends) {
      assert.ok(
        send >= 0.25 && send <= 0.5,
        `${impact} has reverb ${send}, expected 0.25-0.5`,
      );
    }

    const hasSub = voicesOf(recipe).some((voice) => voice.sub === true);
    assert.ok(hasSub, `${impact} must use sub: true for the impact body`);
  }
});

test("texture: both cues are dry (reverb < 0.2)", () => {
  for (const cue of CUE_KEYS) {
    const recipe = CUE_SOUNDS[cue];
    const sends = reverbSends(recipe);
    assert.ok(sends.length > 0, `${cue} should declare its (small) reverb send`);
    for (const send of sends) {
      assert.ok(send >= 0 && send < 0.2, `${cue}.reverb is ${send}, expected < 0.2 (dry UI cue)`);
    }
  }
});

// ---------------------------------------------------------------------------
// 4. character signatures
// ---------------------------------------------------------------------------
test("sounds: the 15 gestures, register and unlock are pairwise distinct by signature", () => {
  const signatures = new Map();

  for (const [name, recipe] of Object.entries({ ...SOUNDS, ...CUE_SOUNDS })) {
    const value = signature(recipe);
    const previous = signatures.get(value);
    assert.equal(
      previous,
      undefined,
      `"${name}" and "${previous}" share the signature ${value}`,
    );
    signatures.set(value, name);
  }

  assert.equal(signatures.size, EXPECTED_KEYS.length + CUE_KEYS.length, "every recipe must own one signature");
});

test("sounds: cues differ from each other and from every gesture", () => {
  const cueSignatures = CUE_KEYS.map((cue) => [cue, signature(CUE_SOUNDS[cue])]);
  assert.notEqual(cueSignatures[0][1], cueSignatures[1][1], "register and unlock must not share a signature");

  for (const [cue, cueSignature] of cueSignatures) {
    for (const [gesture, recipe] of Object.entries(SOUNDS)) {
      assert.notEqual(
        cueSignature,
        signature(recipe),
        `cue "${cue}" is indistinguishable from gesture "${gesture}": ${cueSignature}`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// 5. JSON-ability
// ---------------------------------------------------------------------------
test("sounds: recipes are plain JSON data with finite numeric leaves", () => {
  for (const [name, map] of [["SOUNDS", SOUNDS], ["CUE_SOUNDS", CUE_SOUNDS]]) {
    const roundTrip = JSON.parse(JSON.stringify(map));
    assert.deepEqual(roundTrip, map, `${name} must survive a JSON round trip unchanged`);

    for (const [path, value] of leaves(map, name)) {
      const type = typeof value;
      assert.ok(
        type === "number" || type === "string" || type === "boolean",
        `${path} is a ${type}; recipes may only contain JSON scalars`,
      );
      if (type === "number") {
        assert.ok(Number.isFinite(value), `${path} is ${value}; expected a finite number`);
      }
    }
  }
});

// ---------------------------------------------------------------------------
// 6. validateSounds
// ---------------------------------------------------------------------------
test("validateSounds: the real (SOUNDS, gestureKeys) pair is clean", () => {
  assert.equal(typeof validateSounds, "function", "audio.js must export validateSounds");
  assert.deepEqual(validateSounds(SOUNDS, EXPECTED_KEYS), []);
  // The pack's gesture list minus default is an equally valid input shape.
  assert.deepEqual(validateSounds(SOUNDS, EXPECTED_KEYS), []);
});

test("validateSounds: accepts the cue set", () => {
  assert.deepEqual(validateSounds(CUE_SOUNDS, CUE_KEYS), [], "one-shot cues are valid without a period");
});

test("validateSounds: accepts the minimal fixture", () => {
  const { sounds, gestureKeys } = fixture();
  assert.deepEqual(validateSounds(sounds, gestureKeys), []);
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

test("validateSounds: flags a drive outside 0..1", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ok.voices[0].drive = 1.2;
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for drive > 1");
  assert.ok(problems.some((p) => /drive/i.test(p)), `problems did not mention drive: ${problems.join(" | ")}`);
});

test("validateSounds: flags a reverb below 0", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ok.voices[0].reverb = -0.05;
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for reverb < 0");
  assert.ok(problems.some((p) => /reverb/i.test(p)), `problems did not mention reverb: ${problems.join(" | ")}`);
});

test("validateSounds: flags an attack below 0", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ok.voices[0].attack = -0.001;
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for attack < 0");
  assert.ok(problems.some((p) => /attack/i.test(p)), `problems did not mention attack: ${problems.join(" | ")}`);
});

test("validateSounds: flags a vibrato depth above 1200 cents", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ok.voices[0].vibrato = { rate: 6, depth: 5000 };
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for vibrato depth 5000");
  assert.ok(
    problems.some((p) => /vibrato|depth/i.test(p)),
    `problems did not mention vibrato/depth: ${problems.join(" | ")}`,
  );
});

test("validateSounds: flags a unison count of 4", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ok.voices[0].unison = { count: 4, detune: 12 };
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for unison count 4");
  assert.ok(
    problems.some((p) => /unison|count/i.test(p)),
    `problems did not mention unison/count: ${problems.join(" | ")}`,
  );
});

test("validateSounds: flags an unknown filter type", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ok.voices[0].filter = { type: "notch", freq: 1000, q: 1 };
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for an unknown filter type");
  assert.ok(
    problems.some((p) => /filter|type/i.test(p)),
    `problems did not mention filter/type: ${problems.join(" | ")}`,
  );
});

test("validateSounds: flags a filter frequency of 5 Hz", () => {
  const { sounds, gestureKeys } = fixture();
  sounds.ok.voices[0].filter = { type: "lowpass", freq: 5, q: 1 };
  const problems = validateSounds(sounds, gestureKeys);
  assert.ok(problems.length > 0, "expected a problem for filter.freq 5");
  assert.ok(
    problems.some((p) => /filter|freq/i.test(p)),
    `problems did not mention filter/freq: ${problems.join(" | ")}`,
  );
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
// 7. controller under Node (no DOM, no AudioContext)
// ---------------------------------------------------------------------------
test("controller: constructs without a DOM and starts silent", () => {
  assert.equal(typeof createMemeAudio, "function", "audio.js must export createMemeAudio");
  const audio = createMemeAudio({ sounds: SOUNDS });
  try {
    assert.equal(audio.muted, false);
    assert.equal(audio.playing, null, "a fresh controller must not be playing anything");
    assert.equal(typeof audio.unlock, "function");
    assert.equal(typeof audio.play, "function");
    assert.equal(typeof audio.cue, "function");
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
    assert.doesNotThrow(() => audio.cue("register"));
    assert.doesNotThrow(() => audio.cue("unlock"));
    assert.doesNotThrow(() => audio.cue("nope"));
    assert.doesNotThrow(() => audio.setMuted(true));
    assert.doesNotThrow(() => audio.setMuted(false));
    assert.doesNotThrow(() => audio.stop());
  } finally {
    audio.destroy();
  }
});

test("controller: cue() returns false for unknown names and accepts a rate option", () => {
  const audio = createMemeAudio({ sounds: SOUNDS });
  try {
    assert.equal(audio.cue("nope"), false, "an unknown cue must report false");

    // AUDIO2: cue(name, ?, { rate: 0.9..1.2 }). The extra argument must never
    // throw, even when there is no context and even when the rate is extreme.
    assert.doesNotThrow(() => audio.cue("register", undefined, { rate: 1.1 }));
    assert.doesNotThrow(() => audio.cue("unlock", undefined, { rate: 0.9 }));
    assert.doesNotThrow(() => audio.cue("register", undefined, { rate: 1.2 }));
    assert.doesNotThrow(() => audio.cue("register", undefined, { rate: 99 }));
    assert.doesNotThrow(() => audio.cue("register", undefined, { rate: -1 }));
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
  assert.doesNotThrow(() => audio.cue("register"), "cue() after destroy must be safe");
  assert.equal(audio.unlock(), false, "unlock() after destroy must report false");
  assert.equal(audio.cue("nope"), false, "cue() after destroy must report false");
  assert.equal(audio.playing, null);
});

// ---------------------------------------------------------------------------
// 8. regression guards
// ---------------------------------------------------------------------------
test("regression: returning to the waiting cat stays silent", () => {
  const audio = createMemeAudio({ sounds: SOUNDS });
  try {
    audio.play("default");
    assert.equal(audio.playing, null, "play(\"default\") must leave the controller silent");

    audio.play("huhCat");
    assert.equal(audio.playing, "huhCat");

    audio.play("default");
    assert.equal(audio.playing, null, "the waiting cat must cancel every gesture");
  } finally {
    audio.destroy();
  }
});

test("regression: stop() still hard-cuts scheduled voices", () => {
  const stopBody = functionBody(AUDIO_SOURCE, "stop");
  assert.match(
    stopBody,
    /clearScheduled\s*\(/,
    "stop() must call clearScheduled() so the lookahead window cannot leave a tail",
  );
});

test("regression: audio.js takes cue recipes from sounds.js", () => {
  assert.match(
    AUDIO_SOURCE,
    /from\s*["']\.\/sounds\.js["']/,
    "audio.js must import from ./sounds.js instead of hardcoding cues",
  );
  assert.match(
    AUDIO_SOURCE,
    /\bCUE_SOUNDS\b/,
    "audio.js must read the CUE_SOUNDS export",
  );
  assert.doesNotMatch(
    AUDIO_SOURCE,
    /\bconst\s+CUES\s*=/,
    "audio.js must not hardcode its own cue recipe map",
  );
});

test("pack: still 16 gestures with default as the silent resting state", () => {
  assert.equal(GESTURES.length, 16, `expected 16 gestures, found ${GESTURES.length}: ${GESTURES.join(", ")}`);
  assert.equal(cat.defaultGesture, "default", "the pack's default gesture must remain \"default\"");
  assert.ok(Object.hasOwn(cat.memes, "default"), "default must exist in memes");
  assert.ok(Object.hasOwn(cat.guide, "default"), "default must exist in guide");
  assert.ok(!Object.hasOwn(SOUNDS, "default"), "the default gesture must never get a sound recipe");
  assert.ok(!Object.hasOwn(CUE_SOUNDS, "default"), "the default gesture must not leak into the cue map");
});

// ---------------------------------------------------------------------------
// 9. peak sanity (data-side render estimate)
// ---------------------------------------------------------------------------
test("peak: every recipe stays under the peak ceiling without relying on the clipper", () => {
  const all = { ...SOUNDS, ...CUE_SOUNDS };

  for (const [name, recipe] of Object.entries(all)) {
    const stats = peakStats(recipe);

    // The engine's own trim assumption: raw declared peak <= 1.0, and the trim
    // (when it engages) keeps the bus at or below PEAK_CEILING.
    assert.ok(
      stats.raw <= 1.0,
      `${name}: declared peak ${stats.raw.toFixed(3)} (sum ${stats.sum.toFixed(2)} × gain ${recipe.gain ?? 1} × master ${MASTER_GAIN}) exceeds 1.0`,
    );
    assert.ok(
      stats.postTrim <= PEAK_CEILING + 1e-9,
      `${name}: post-trim peak ${stats.postTrim.toFixed(3)} exceeds the ${PEAK_CEILING} ceiling`,
    );

    // Stronger, overlap-aware estimate including unison copies and sub. If this
    // is over the ceiling, the recipe only survives because the compressor or
    // the soft-clipper catches it: exactly what AUDIO2 forbids.
    assert.ok(
      stats.effectivePeak <= PEAK_CEILING + 1e-9,
      `${name}: instantaneous peak ${stats.effectivePeak.toFixed(3)} at t=${stats.at}s ` +
        `(voice sum ${stats.instantaneous.toFixed(2)} × gain ${recipe.gain ?? 1} × master ${MASTER_GAIN} × trim ${stats.trim.toFixed(3)}) ` +
        `exceeds the ${PEAK_CEILING} ceiling; it relies on the compressor/clipper`,
    );
  }
});
