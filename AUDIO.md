# Meme audio contract

Every meme that appears on the camera view gets a signature sound, and the sound
plays for as long as that meme is on screen. The default waiting cat
(`pokercat`, gesture key `default`) is silent — it is the resting state, and
silence is what makes the next sound land.

There is no copyrighted audio in this repo. The sounds are **synthesised**
with the Web Audio API from original recipes: recognisable meme *types*
(boom, record scratch, airhorn, sad trombone, cartoon boing, sparkle, bass
drop, dial-up chirp…) built out of oscillators and noise. That keeps the site
dependency-free, offline-friendly and legally clean.

## Files

| File | Owner | Exports |
|---|---|---|
| `audio.js` | agent A | `createMemeAudio(opts) -> controller` |
| `sounds.js` | agent B | `export const SOUNDS` (data only) |
| `app.js` | lead | creates the controller, plays per gesture, mute chip |
| `tests/audio.test.mjs` | agent C | validates the data + the controller's pure helpers |

## Recipe schema (`sounds.js`)

```js
export const SOUNDS = {
  huhCat: {
    period: 2.2,              // seconds; the recipe repeats while displayed
    gain: 0.9,                // master scale for this gesture, 0..1
    voices: [
      { wave: "sine",   at: 0,    dur: 0.5, from: 180, to: 42, gain: 0.7, curve: "exp" },
      { noise: true,    at: 0,    dur: 0.08, gain: 0.25, band: 900, q: 1.1 },
    ],
  },
  // …
};
```

Voice fields, all optional unless stated:

- `at` (required): start offset in seconds from the start of the period.
- `dur` (required): seconds, > 0.
- `gain`: 0..1, default 0.5.
- `wave`: `"sine" | "square" | "sawtooth" | "triangle"` — oscillator voice.
- `from` (required for oscillator): start frequency in Hz, 20..12000.
- `to`: end frequency; if present the pitch glides exponentially.
- `curve`: `"exp" | "linear" | "hold"`, default `"exp"` (envelope shape).
- `noise: true` — noise voice instead of an oscillator (percussion, scratches,
  booms, air). Uses `band` (Hz centre, default 1200), `q` (default 1), and
  ignores `from`/`to`.
- `detune`: cents, optional.
- `pan`: -1..1, optional.

Hard rules for the data:

- `period` 0.4..4 s; every voice must satisfy `at + dur <= period + 0.001`.
- No more than 6 voices per recipe; total simultaneous gain is the engine's
  problem, but keep recipes musically sane.
- No `default` key. Every other gesture key in the pack must have a recipe,
  and `SOUNDS` must contain no key that is not a gesture.
- Recipes are plain JSON-able data: no functions, no imports, no AudioContext
  references. `period` and `voices` are required.

## Controller (`audio.js`)

```js
const audio = createMemeAudio({ sounds: SOUNDS, muted: false });
audio.unlock();              // call from a user gesture; safe to call repeatedly
audio.play("huhCat");        // starts (or switches to) that recipe, looping
audio.play("default");       // stops: the waiting cat is silent
audio.stop();                // immediate silence, cancels scheduled voices
audio.setMuted(true);        // stops now, ignores play() until unmuted
audio.setMuted(false);
audio.muted;                 // boolean getter
audio.playing;               // gesture key or null
audio.destroy();             // stop + close the context
```

Behaviour:

1. **Lazy context.** No `AudioContext` is constructed until `unlock()` is called
   from a gesture. `unlock()` resumes a suspended context and returns a boolean.
   On browsers without Web Audio, every method is a safe no-op and `unlock()`
   returns false.
2. **Looping.** While a gesture plays, schedule its recipe every `period`
   seconds using a 0.35 s lookahead timer (not one `setTimeout` per voice).
   Each voice becomes an `OscillatorNode` + `GainNode` (exponential or linear
   ramp envelope, 6 ms attack, release to 0.0001) or a `BufferSource` of
   band-passed noise. Voices are disconnected on `ended`.
3. **Switching.** `play(x)` while `x` is already playing is a no-op (do not
   restart on every frame — `showGesture` is not called per frame, but a
   debounce hiccup must not retrigger the loop). Switching stops the old recipe
   cleanly (short 40 ms fade) and starts the new one.
4. **Muting** stops immediately, remembers the mute, and suppresses scheduling.
5. **Tab hidden**: stop scheduling when `document.hidden`, resume on return if
   a gesture is active. Guard `document` access so the module is importable
   under Node (feature-detect `typeof document !== "undefined"`).
6. **Memory**: cancel and disconnect everything in `stop()`/`destroy()`; no
   orphan nodes, no leaked intervals. A single context for the page.
7. **Volume discipline**: master gain default 0.55, per-recipe `gain`
   multiplies it, and no voice may clip (clamp summed peak by scaling, not by
   `WaveShaper` distortion).

Node-importable requirement: `audio.js` must be importable in `node --test`
without a DOM. Feature-detect and export one pure helper for tests:

```js
export function validateSounds(sounds, gestureKeys) -> string[]  // problems
```

## Integration (lead)

- Created once at module load in `app.js`; `unlock()` inside `startExperience`
  (the boop is the gesture) and on the first camera start.
- `showGesture(gesture)` → `audio.play(gesture)`; the waiting cat maps to
  `"default"`, which the controller treats as silence.
- Route change / camera stop → `audio.stop()`.
- Panel gets a `Sound` chip (`aria-pressed`, persisted `mch.sound`), default on.
- `prefers-reduced-motion` does not gate audio (it is not motion), but the mute
  chip is always visible.
