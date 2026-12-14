# AUDIO2 — make the meme sounds sound like short-form meme SFX

The current sounds are thin, clean oscillator beeps. Real reel/Shorts SFX are
loud, saturated, transient-heavy, stereo, and sit in a short reverb. This pass
upgrades the synth engine and rewrites the recipes to that standard.

Nothing here is sampled. The references are the *style* of the sounds that
dominate the format — vine boom, bruh, metal pipe, airhorn, record scratch,
level-up, Discord/iPhone notification — recreated with synthesis.

## Engine additions (`audio.js`, agent A)

Keep the existing API (`unlock`, `play`, `stop`, `cue`, `setMuted`, `destroy`,
`muted`, `playing`) and the existing recipe fields. Add:

### Voice fields (all optional, backward compatible)

| Field | Type | Meaning |
|---|---|---|
| `filter` | `{ type: "lowpass"\|"highpass"\|"bandpass", freq, q }` | Per-voice biquad between source and envelope |
| `drive` | `0..1` | Waveshaper saturation after the envelope (`tanh(x * (1 + 8*drive))`) |
| `unison` | `{ count: 1..3, detune: cents }` | Extra detuned copies of the oscillator (ignored for noise) |
| `vibrato` | `{ rate: Hz, depth: cents }` | LFO on oscillator detune |
| `attack` | seconds | Override the 6 ms default (0 allowed → click transient) |
| `sub` | `true` | Adds a sine one octave below at 0.55 gain |
| `reverb` | `0..1` | Send amount into the shared reverb |
| `pan` | `-1..1` | Already supported; keep working |

Noise voices may use `filter` too (it replaces/augments `band`/`q`).

### Master chain

`voice buses → master gain (0.55) → DynamicsCompressor (threshold −20 dB,
ratio 5, attack 3 ms, release 250 ms, knee 6) → soft-clip WaveShaper (tanh
curve, 2× oversample) → destination`. The existing per-recipe trim and peak
ceiling still apply, **before** the compressor; the clipper is a safety net,
not a loudness trick. Keep headroom: nothing should exceed −1 dBFS by
construction.

### Shared reverb

One `ConvolverNode` per context with a generated impulse (1.4 s, exponential
decay, slightly stereo-decorrelated). Return gain 0.24 into the master chain.
Voices with `reverb > 0` connect a send at that gain. Created lazily, disposed
in `destroy()`.

### Notes

- `cue()` must accept an optional third argument `{ rate: 0.9..1.2 }` to pitch a
  cue up/down; default 1. (Adds variety without new samples.)
- Scheduling, lookahead, hard-stop and node cleanup must keep working exactly
  as they do now, including the "no tail when returning to the waiting cat"
  behaviour added last pass.
- `validateSounds` must accept the new optional fields and reject nonsense:
  `drive`/`reverb` outside 0..1, `attack < 0`, `vibrato.depth` outside 0..1200
  cents, `unison.count` outside 1..3, unknown filter type, `filter.freq` outside
  20..16000.
- Node-importable, no DOM at import time, `node --check` clean.

## Recipes (`sounds.js`, agent B)

Rewrite all 15 gestures plus the two cues with the new fields. Target the
production character of the references: a sub-heavy 808 body with a fast pitch
drop and a short tail for impacts; band-limited noise for scratches/clanks;
detuned saw stacks for horn/chord stabs; wobble for boings; long reverb only on
the big moments.

Hard rules stay: 15 keys, no `default`, `period` 0.4–4, `at + dur <= period`,
1–8 voices, all numbers finite. Keep every recipe JSON-able.

Design brief, per gesture:

| key | reference | build |
|---|---|---|
| spinCat | chair-spin montage | noise whoosh with highpass sweep + rising saw glide, vibrato, medium reverb |
| huhCat | vine boom | sine 200→45 Hz with `sub`, 4 ms click, `drive` 0.5, reverb 0.45, silence before it |
| sideEyeCat | record scratch + bruh | scratch: band noise 700 Hz + falling square, then a low two-note "bruh" (saw 110→96 with lowpass 500, drive .4) |
| sideEyeDownCat | emotional-damage sting | minor-third descending vocal-ish saw, lowpass 900, vibrato 5.5 Hz, reverb .3 |
| mouthOpenCat | airhorn | three saw stabs, unison 3 detune 18, highpass 400, drive .6 |
| twoFingersTogether | yippee/sparkle | fast rising triangle glide + C7 sparkle, reverb .5 |
| twoHandsOnHead | sad trombone | three descending saws with wah lowpass sweep, vibrato 6 Hz, reverb .35 |
| crashOutCat | metal pipe + boom | inharmonic partials (sine 1870/2610/3480) with short decays + noise transient + sub boom |
| danceCat | four-on-the-floor | kicks every .4 s (sine 150→50 + click) + offbeat high blip |
| fist | punch | 180→60 sine with 2 ms attack + noise slap, drive .45 |
| rockstar | power-chord stab | root+fifth saws, unison 2, drive .55, short reverb |
| shhh | shhh + bell | highpassed noise swell 4–8 kHz into a soft bell with reverb .5 |
| oneFingerUp | doorbell | E5→C5 with octave partial, reverb .4 |
| handCoverFace | muffled boom + oof | lowpassed boom 300→80 + short low "oof" blip |
| handStretchedOut | cartoon boing + coins | 300→90 wobble with vibrato 11 Hz + coin sparkle |
| cue `register` | notification pop | two-note pop, short, dry |
| cue `unlock` | level-up | rising arpeggio + sparkle + sub, reverb .5 |

Cues live in `audio.js` today; agent B moves nothing — it writes `CUE_SOUNDS`
exported from `sounds.js` and agent A imports it (see below), so one agent owns
each file.

### Wiring between the two files

`sounds.js` exports `SOUNDS` **and** `CUE_SOUNDS`. `audio.js` imports
`CUE_SOUNDS` from `./sounds.js` and uses it for `cue()`. Do not hardcode cue
recipes in `audio.js`.

## Acceptance

- Every recipe uses at least two of: filter, drive, unison, sub, reverb.
- No clipping: peak audit still passes; `validateSounds(SOUNDS, keys)` and
  `validateSounds(CUE_SOUNDS, ["register","unlock"])` return `[]`.
- Returning to the default cat stays silent.
- Cues are distinguishable by ear and by data signature.
- `npm test` stays green.

## Files

| File | Owner |
|---|---|
| `audio.js` | agent A |
| `sounds.js` | agent B |
| `tests/audio.test.mjs` | agent C |

## Render check (agent C)

Add a Node test that **renders** the recipes offline with an `OfflineAudioContext`
mock? Node has no Web Audio. Instead: assert every recipe's declared peak
(sum of voice gains × drive headroom) stays ≤ 1, assert each recipe exercises
the new fields, and add a data-level "character" check: every gesture recipe
has a `filter` or `drive`, impacts have `reverb`, and cues are dry (< 0.2).
