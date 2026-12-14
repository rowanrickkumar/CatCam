// Synthesised meme sound recipes: data only, no imports, no functions.
//
// These are not clean beeps. Each recipe is a small arrangement aimed at the
// production character of short-form video SFX: sub-heavy impacts with a fast
// pitch drop and a short reverb tail, band-limited noise for scratches and
// clanks, detuned saw stacks for horns and chord stabs, and dry two-note pops
// for UI. Everything is original synthesis; the references below are style
// notes (vine boom, bruh, metal pipe, airhorn, record scratch, level-up,
// notification blip), never sampled audio.
//
// Texture fields in use: filter (per-voice biquad), drive (tanh saturation),
// unison (detuned copies), vibrato, attack, sub (octave-below sine), reverb
// (shared send), pan. Each gesture uses at least two of
// filter/drive/unison/sub/reverb: percussion leans on filter+drive+sub,
// musical stabs add unison and reverb.
//
// Discipline: periods stay on the loop grid, every voice ends inside its
// period, sub tails stop at ~20 Hz, voice counts stay at 6 or below so the
// engine's per-recipe trim never has to fight the arrangement, and no voice is
// louder than the transient it is supporting.
//
// `default` (pokercat) is intentionally absent: the waiting cat is silent.

export const SOUNDS = {
  // spinCat: chair-spin montage. A high-passed noise whoosh sweeps through the
  // stereo field while a detuned saw glides up underneath it; the "wheee" lands
  // on a sine with a slow vibrato and a little reverb, so the motion reads as
  // air moving past the mic rather than a beep.
  spinCat: {
    period: 1.6,
    gain: 0.88,
    voices: [
      {
        noise: true, at: 0, dur: 0.7, band: 900, q: 0.8,
        filter: { type: "highpass", freq: 900, q: 0.8 },
        gain: 0.26, pan: -0.25,
      },
      {
        wave: "sawtooth", at: 0.1, dur: 1.0, from: 160, to: 720,
        gain: 0.22, curve: "exp", drive: 0.2,
        filter: { type: "lowpass", freq: 4200, q: 1 },
        unison: { count: 2, detune: 14 },
        vibrato: { rate: 6, depth: 40 },
        reverb: 0.3,
      },
      {
        wave: "sine", at: 0.38, dur: 1.1, from: 420, to: 1150,
        gain: 0.3, curve: "exp",
        vibrato: { rate: 5.2, depth: 55 },
        reverb: 0.35,
      },
      {
        wave: "sine", at: 0.38, dur: 1.1, from: 840, to: 2300,
        gain: 0.12, curve: "exp", pan: 0.3,
        reverb: 0.35,
      },
    ],
  },

  // huhCat: vine boom. A beat of silence is the setup, then a saturated sine
  // drops 200 -> 45 Hz in 4 ms with an octave-below sub, a high-passed noise
  // tick for the transient, and a triangle body. Drive keeps it from sounding
  // like a test tone; the 0.45 reverb send is the room the boom happens in.
  huhCat: {
    period: 2.2,
    gain: 0.92,
    voices: [
      {
        noise: true, at: 0.55, dur: 0.06, band: 2000, q: 0.9,
        filter: { type: "highpass", freq: 2000, q: 0.9 },
        gain: 0.18,
      },
      {
        wave: "sine", at: 0.55, dur: 0.7, from: 200, to: 45,
        gain: 0.78, curve: "exp", attack: 0.004,
        drive: 0.5, sub: true,
        filter: { type: "lowpass", freq: 900, q: 0.7 },
        reverb: 0.45,
      },
      {
        wave: "triangle", at: 0.58, dur: 0.65, from: 92, to: 44,
        gain: 0.12, curve: "exp", reverb: 0.4,
      },
    ],
  },

  // sideEyeCat: record scratch into a deadpan "bruh". The scratch is a narrow
  // 700 Hz band of noise with a fast falling saw chirp; then two short saw
  // syllables (115->100, 104->92) sit behind a 500 Hz lowpass with drive so they
  // read as a clipped, unimpressed voice instead of a synth note.
  sideEyeCat: {
    period: 2.0,
    gain: 0.85,
    voices: [
      {
        noise: true, at: 0, dur: 0.26, band: 700, q: 3.2,
        filter: { type: "bandpass", freq: 700, q: 3.2 },
        gain: 0.28, pan: 0.15,
      },
      {
        wave: "sawtooth", at: 0.02, dur: 0.3, from: 1200, to: 220,
        gain: 0.16, curve: "exp", drive: 0.3,
        filter: { type: "lowpass", freq: 3000, q: 1.1 },
      },
      {
        wave: "sawtooth", at: 0.62, dur: 0.16, from: 115, to: 100,
        gain: 0.3, curve: "exp", drive: 0.4,
        filter: { type: "lowpass", freq: 500, q: 2.2 },
      },
      {
        wave: "sawtooth", at: 0.84, dur: 0.22, from: 104, to: 92,
        gain: 0.3, curve: "exp", drive: 0.4,
        filter: { type: "lowpass", freq: 480, q: 2.2 },
      },
    ],
  },

  // sideEyeDownCat: emotional-damage sting. A minor third sags downward on a
  // unison saw pair with a 5.5 Hz vocal wobble; the lowpass at 900 Hz takes the
  // buzz off, and a breath of mid noise plus a quiet octave-down sine give it a
  // throat. Reverb 0.3 places it in a small room, not a cathedral.
  sideEyeDownCat: {
    period: 2.4,
    gain: 0.88,
    voices: [
      {
        noise: true, at: 0, dur: 0.12, band: 1200, q: 1.2,
        filter: { type: "bandpass", freq: 1200, q: 1.2 },
        gain: 0.1,
      },
      {
        wave: "sawtooth", at: 0, dur: 1.1, from: 392, to: 311,
        gain: 0.28, curve: "exp",
        filter: { type: "lowpass", freq: 900, q: 4 },
        unison: { count: 2, detune: 8 },
        vibrato: { rate: 5.5, depth: 90 },
        drive: 0.25, reverb: 0.3,
      },
      {
        wave: "sawtooth", at: 0, dur: 1.1, from: 392, to: 311,
        gain: 0.2, curve: "exp", pan: -0.2,
        filter: { type: "lowpass", freq: 850, q: 4 },
        vibrato: { rate: 5.5, depth: 70 },
        drive: 0.25, reverb: 0.3,
      },
      {
        wave: "sine", at: 0.02, dur: 1.15, from: 196, to: 156,
        gain: 0.2, curve: "exp", sub: true, reverb: 0.25,
      },
    ],
  },

  // mouthOpenCat: airhorn. Three stabs of a unison-3 saw stack (18 cents of
  // spread) through a 400 Hz highpass and heavy drive; the last blast holds
  // longer and bends down a whole tone, which is what makes it read as a horn
  // rather than three beeps. A short band noise puff is the valve attack.
  mouthOpenCat: {
    period: 1.4,
    gain: 0.9,
    voices: [
      {
        wave: "sawtooth", at: 0, dur: 0.2, from: 466, to: 440,
        gain: 0.22, curve: "exp", attack: 0.003,
        filter: { type: "highpass", freq: 400, q: 0.7 },
        unison: { count: 3, detune: 18 },
        drive: 0.55, reverb: 0.18,
      },
      {
        wave: "sawtooth", at: 0.22, dur: 0.18, from: 466, to: 440,
        gain: 0.2, curve: "exp", attack: 0.003,
        filter: { type: "highpass", freq: 450, q: 0.7 },
        unison: { count: 3, detune: 18 },
        drive: 0.55, reverb: 0.18,
      },
      {
        wave: "sawtooth", at: 0.42, dur: 0.88, from: 466, to: 392,
        gain: 0.26, curve: "exp", attack: 0.004,
        filter: { type: "highpass", freq: 420, q: 0.7 },
        unison: { count: 3, detune: 18 },
        drive: 0.6, reverb: 0.2,
      },
      {
        noise: true, at: 0, dur: 0.09, band: 1800, q: 1,
        filter: { type: "bandpass", freq: 1800, q: 1 },
        gain: 0.1, pan: -0.2,
      },
    ],
  },

  // twoFingersTogether: yippee/sparkle. A triangle glides up fast into a C7
  // sparkle with two panned sines and a high noise shimmer, all sitting in the
  // big 0.5 reverb send. It is the "good thing happened" cue of the set.
  twoFingersTogether: {
    period: 1.8,
    gain: 0.8,
    voices: [
      {
        wave: "triangle", at: 0, dur: 0.3, from: 700, to: 2100,
        gain: 0.26, curve: "exp", drive: 0.15,
        filter: { type: "lowpass", freq: 6000, q: 1 },
        reverb: 0.5,
      },
      {
        wave: "sine", at: 0.05, dur: 0.25, from: 2093,
        gain: 0.22, curve: "exp", pan: 0.2, reverb: 0.5,
      },
      {
        wave: "sine", at: 0.18, dur: 0.28, from: 3136,
        gain: 0.2, curve: "exp", pan: -0.15, reverb: 0.5,
      },
      {
        noise: true, at: 0.02, dur: 0.4, band: 7000, q: 0.9,
        filter: { type: "highpass", freq: 6000, q: 0.9 },
        gain: 0.1, pan: 0.35, reverb: 0.5,
      },
      {
        wave: "sine", at: 0.3, dur: 1.0, from: 1568,
        gain: 0.12, curve: "exp", reverb: 0.5,
      },
    ],
  },

  // twoHandsOnHead: sad trombone. Three descending saw sighs, each with a
  // tighter lowpass and a slower vibrato than the last (a crude wah), then a
  // sub-octave sine on the final note. The 0.35 send glues the three notes into
  // one performance instead of three separate honks.
  twoHandsOnHead: {
    period: 2.4,
    gain: 0.85,
    voices: [
      {
        noise: true, at: 0, dur: 0.09, band: 650, q: 0.8,
        filter: { type: "bandpass", freq: 650, q: 0.8 },
        gain: 0.08,
      },
      {
        wave: "sawtooth", at: 0.02, dur: 0.55, from: 262, to: 196,
        gain: 0.3, curve: "exp",
        filter: { type: "lowpass", freq: 1100, q: 6 },
        vibrato: { rate: 6.5, depth: 60 },
        drive: 0.2, reverb: 0.35,
      },
      {
        wave: "sawtooth", at: 0.62, dur: 0.55, from: 196, to: 156,
        gain: 0.3, curve: "exp",
        filter: { type: "lowpass", freq: 800, q: 5 },
        vibrato: { rate: 5.5, depth: 80 },
        drive: 0.22, reverb: 0.35,
      },
      {
        wave: "sawtooth", at: 1.2, dur: 1.0, from: 156, to: 116,
        gain: 0.32, curve: "exp",
        filter: { type: "lowpass", freq: 520, q: 4 },
        vibrato: { rate: 4.8, depth: 110 },
        drive: 0.25, sub: true, reverb: 0.35,
      },
    ],
  },

  // crashOutCat: metal pipe plus boom. A low noise bed and a driven 190->55 Hz
  // sine are the rumble; at 0.65 s a hard noise transient hits three inharmonic
  // sines (1870/2610/3480 Hz) with staggered decays, which is the clang. Short
  // reverb on every layer gives it a room without turning it into a gong.
  crashOutCat: {
    period: 2.0,
    gain: 0.8,
    voices: [
      {
        noise: true, at: 0, dur: 0.5, band: 180, q: 0.7,
        filter: { type: "lowpass", freq: 400, q: 0.7 },
        gain: 0.22, pan: -0.15, reverb: 0.3,
      },
      {
        wave: "sine", at: 0, dur: 0.5, from: 190, to: 55,
        gain: 0.62, curve: "exp", attack: 0.003,
        drive: 0.45, sub: true, reverb: 0.4,
      },
      {
        noise: true, at: 0.65, dur: 0.05, band: 3500, q: 2,
        filter: { type: "bandpass", freq: 3500, q: 2 },
        gain: 0.22, reverb: 0.3,
      },
      {
        wave: "sine", at: 0.65, dur: 0.55, from: 1870,
        gain: 0.16, curve: "exp", pan: 0.2, reverb: 0.3,
      },
      {
        wave: "sine", at: 0.65, dur: 0.45, from: 2610,
        gain: 0.13, curve: "exp", pan: -0.2, reverb: 0.3,
      },
      {
        wave: "sine", at: 0.65, dur: 0.35, from: 3480,
        gain: 0.11, curve: "exp", reverb: 0.3,
      },
    ],
  },

  // danceCat: four-on-the-floor. Kicks every 0.4 s with a sub octave and a
  // touch of drive so they knock; two high-passed square blips on the off-beats
  // answer each other left/right. Kept dry (0.12) so the loop pumps instead of
  // washing together.
  danceCat: {
    period: 1.6,
    gain: 0.72,
    voices: [
      {
        wave: "sine", at: 0, dur: 0.24, from: 150, to: 48,
        gain: 0.38, curve: "exp", attack: 0.002,
        drive: 0.25, sub: true, reverb: 0.1,
      },
      {
        wave: "sine", at: 0.4, dur: 0.24, from: 150, to: 48,
        gain: 0.38, curve: "exp", attack: 0.002,
        drive: 0.25, sub: true, reverb: 0.1,
      },
      {
        wave: "sine", at: 0.8, dur: 0.24, from: 150, to: 48,
        gain: 0.38, curve: "exp", attack: 0.002,
        drive: 0.25, sub: true, reverb: 0.1,
      },
      {
        wave: "sine", at: 1.2, dur: 0.24, from: 150, to: 48,
        gain: 0.38, curve: "exp", attack: 0.002,
        drive: 0.25, sub: true, reverb: 0.1,
      },
      {
        wave: "square", at: 0.2, dur: 0.09, from: 880, to: 1320,
        gain: 0.16, curve: "exp", pan: -0.3,
        filter: { type: "highpass", freq: 800, q: 1 },
        drive: 0.3,
      },
      {
        wave: "square", at: 1.0, dur: 0.09, from: 880, to: 1320,
        gain: 0.16, curve: "exp", pan: 0.3,
        filter: { type: "highpass", freq: 800, q: 1 },
        drive: 0.3,
      },
    ],
  },

  // fist: punch. A 2 ms-attack sine drops 180 -> 55 Hz with a sub octave and
  // drive for the chest hit, plus a high-passed noise slap and a lowpassed noise
  // body. 0.3 reverb is the small room; the punch stays short and dry enough to
  // land as an impact, not a boom.
  fist: {
    period: 1.2,
    gain: 0.9,
    voices: [
      {
        wave: "sine", at: 0, dur: 0.2, from: 180, to: 55,
        gain: 0.62, curve: "exp", attack: 0.002,
        drive: 0.55, sub: true,
        filter: { type: "lowpass", freq: 1200, q: 0.8 },
        reverb: 0.3,
      },
      {
        noise: true, at: 0, dur: 0.05, band: 1800, q: 0.9,
        filter: { type: "highpass", freq: 1800, q: 0.9 },
        gain: 0.26, pan: 0.1,
      },
      {
        noise: true, at: 0.005, dur: 0.12, band: 400, q: 0.8,
        filter: { type: "lowpass", freq: 400, q: 0.8 },
        gain: 0.18, reverb: 0.25,
      },
      {
        wave: "triangle", at: 0.01, dur: 0.25, from: 90, to: 48,
        gain: 0.12, curve: "exp", reverb: 0.25,
      },
    ],
  },

  // rockstar: power-chord stab. Root/fifth/octave saws with unison-2 spread
  // and 0.55 drive through a 2.4 kHz lowpass, plus a pick-attack noise tick.
  // Reverb 0.22 is short and bright: a stage, not a hall.
  rockstar: {
    period: 1.6,
    gain: 0.9,
    voices: [
      {
        wave: "sawtooth", at: 0, dur: 0.5, from: 82.4,
        gain: 0.24, curve: "exp", drive: 0.55,
        filter: { type: "lowpass", freq: 2600, q: 1.2 },
        unison: { count: 2, detune: 14 },
        reverb: 0.22,
      },
      {
        wave: "sawtooth", at: 0, dur: 0.5, from: 123.5,
        gain: 0.22, curve: "exp", drive: 0.55,
        filter: { type: "lowpass", freq: 2400, q: 1.2 },
        unison: { count: 2, detune: 14 },
        reverb: 0.22,
      },
      {
        wave: "sawtooth", at: 0, dur: 0.46, from: 164.8,
        gain: 0.18, curve: "exp", drive: 0.5,
        filter: { type: "lowpass", freq: 3200, q: 1.2 },
        reverb: 0.22,
      },
      {
        noise: true, at: 0, dur: 0.05, band: 3000, q: 1,
        filter: { type: "bandpass", freq: 3000, q: 1 },
        gain: 0.14, drive: 0.3, reverb: 0.15,
      },
    ],
  },

  // shhh: shhh plus bell. Two narrow high noise bands swell in across the first
  // second (18 ms attack so it breathes rather than clicks), then a soft G6 bell
  // with fifth and octave rings into the 0.5 reverb send.
  shhh: {
    period: 2.6,
    gain: 0.78,
    voices: [
      {
        noise: true, at: 0, dur: 1.05, band: 5000, q: 0.9,
        filter: { type: "highpass", freq: 4200, q: 0.9 },
        gain: 0.3, attack: 0.18, reverb: 0.2,
      },
      {
        noise: true, at: 0.12, dur: 0.85, band: 7000, q: 1.1,
        filter: { type: "bandpass", freq: 7000, q: 1.1 },
        gain: 0.12, attack: 0.15, pan: -0.25, reverb: 0.2,
      },
      {
        wave: "sine", at: 1.2, dur: 1.3, from: 1568,
        gain: 0.28, curve: "exp", pan: 0.1,
        filter: { type: "lowpass", freq: 6000, q: 0.8 },
        reverb: 0.5,
      },
      {
        wave: "sine", at: 1.2, dur: 1.0, from: 2349,
        gain: 0.14, curve: "exp", reverb: 0.5,
      },
      {
        wave: "sine", at: 1.2, dur: 1.3, from: 784,
        gain: 0.12, curve: "exp", reverb: 0.5,
      },
    ],
  },

  // oneFingerUp: doorbell. E5 then C5 (a major third down) with octave
  // partials; a lowpassed triangle adds the body of a real chime and the second
  // tone rings longer than the first. Reverb 0.4 gives the front-porch tail.
  oneFingerUp: {
    period: 2.4,
    gain: 0.8,
    voices: [
      {
        wave: "sine", at: 0, dur: 0.55, from: 659.3,
        gain: 0.42, curve: "exp", drive: 0.1,
        filter: { type: "lowpass", freq: 5000, q: 0.8 },
        reverb: 0.4,
      },
      {
        wave: "sine", at: 0, dur: 0.4, from: 1318.5,
        gain: 0.14, curve: "exp", pan: 0.15, reverb: 0.4,
      },
      {
        wave: "sine", at: 0.6, dur: 1.3, from: 523.3,
        gain: 0.42, curve: "exp", drive: 0.1,
        filter: { type: "lowpass", freq: 4500, q: 0.8 },
        reverb: 0.4,
      },
      {
        wave: "sine", at: 0.6, dur: 0.9, from: 1046.5,
        gain: 0.14, curve: "exp", pan: -0.15, reverb: 0.4,
      },
      {
        wave: "triangle", at: 0.6, dur: 1.3, from: 261.6,
        gain: 0.12, curve: "exp",
        filter: { type: "lowpass", freq: 1200, q: 0.8 },
        reverb: 0.35,
      },
    ],
  },

  // handCoverFace: muffled boom plus a short "oof". The boom is a 300->80 Hz
  // sine behind a 500 Hz lowpass with a sub octave and 10 ms attack (no click -
  // it is muffled); two tiny saw syllables at 0.42 and 0.62 s are the voice
  // trying to complain through a hand.
  handCoverFace: {
    period: 1.8,
    gain: 0.85,
    voices: [
      {
        wave: "sine", at: 0, dur: 0.5, from: 300, to: 80,
        gain: 0.58, curve: "exp", attack: 0.01,
        drive: 0.3, sub: true,
        filter: { type: "lowpass", freq: 500, q: 1.3 },
        reverb: 0.35,
      },
      {
        noise: true, at: 0, dur: 0.3, band: 250, q: 0.8,
        filter: { type: "lowpass", freq: 300, q: 0.8 },
        gain: 0.22, reverb: 0.3,
      },
      {
        wave: "sawtooth", at: 0.42, dur: 0.18, from: 150, to: 120,
        gain: 0.24, curve: "exp", drive: 0.3,
        filter: { type: "lowpass", freq: 450, q: 2.5 },
        reverb: 0.25,
      },
      {
        wave: "sawtooth", at: 0.62, dur: 0.14, from: 140, to: 110,
        gain: 0.2, curve: "exp", drive: 0.3,
        filter: { type: "lowpass", freq: 420, q: 2.5 },
        reverb: 0.25,
      },
    ],
  },

  // handStretchedOut: cartoon boing plus coins. The boing is a sine 300->90 Hz
  // with an 11 Hz vibrato (wobble) and a lowpassed triangle an octave up; three
  // short sines at 0.7 s are the coin tinkle, panned apart with a little reverb.
  handStretchedOut: {
    period: 1.8,
    gain: 0.82,
    voices: [
      {
        wave: "sine", at: 0, dur: 0.6, from: 300, to: 90,
        gain: 0.4, curve: "exp",
        vibrato: { rate: 11, depth: 140 },
        drive: 0.2, reverb: 0.2,
      },
      {
        wave: "triangle", at: 0, dur: 0.55, from: 600, to: 180,
        gain: 0.16, curve: "exp",
        filter: { type: "lowpass", freq: 2500, q: 1.2 },
        vibrato: { rate: 11, depth: 90 },
        reverb: 0.2,
      },
      {
        wave: "sine", at: 0.7, dur: 0.22, from: 2093,
        gain: 0.18, curve: "exp", pan: -0.25, reverb: 0.25,
      },
      {
        wave: "sine", at: 0.76, dur: 0.3, from: 2637,
        gain: 0.16, curve: "exp", reverb: 0.25,
      },
      {
        wave: "sine", at: 0.82, dur: 0.25, from: 3136,
        gain: 0.14, curve: "exp", pan: 0.25, reverb: 0.25,
      },
    ],
  },
};

// One-shot UI cues. No `period`: these never loop. Both are deliberately dry
// (reverb < 0.2) and short: a notification blip when a gesture registers, and a
// rising arpeggio when a gesture is found for the first time. They must stay
// distinguishable by data as well as by ear: register is two quick rising
// notes; unlock is a five-note fanfare with a sub and a sparkle.

export const CUE_SOUNDS = {
  // Notification pop: triangle 988 -> 1319 then a sine at 1568. 50–100 ms, one
  // soft lowpass, a touch of drive so it has body on laptop speakers.
  register: {
    gain: 0.6,
    voices: [
      {
        wave: "triangle", at: 0, dur: 0.05, from: 988, to: 1319,
        gain: 0.55, curve: "linear", attack: 0.002,
        filter: { type: "lowpass", freq: 6000, q: 0.8 },
        drive: 0.15, reverb: 0.08,
      },
      {
        wave: "sine", at: 0.055, dur: 0.1, from: 1568,
        gain: 0.35, curve: "exp",
        filter: { type: "lowpass", freq: 8000, q: 0.7 },
        drive: 0.1, reverb: 0.08,
      },
    ],
  },

  // Level-up: G5–B5–D6 triangles up a major arpeggio, a C7 sparkle noise, and a
  // sine at G6 with a sub octave underneath. Reverb is held to 0.12 so it stays
  // a UI cue rather than a musical moment (the brief's "reverb .5" loses to the
  // hard rule that cues are dry).
  unlock: {
    gain: 0.55,
    voices: [
      {
        wave: "triangle", at: 0, dur: 0.1, from: 784,
        gain: 0.4, curve: "linear", attack: 0.002,
        filter: { type: "lowpass", freq: 6000, q: 0.8 },
        drive: 0.15, reverb: 0.1,
      },
      {
        wave: "triangle", at: 0.09, dur: 0.1, from: 988,
        gain: 0.4, curve: "linear", attack: 0.002,
        filter: { type: "lowpass", freq: 6000, q: 0.8 },
        drive: 0.15, reverb: 0.1,
      },
      {
        wave: "triangle", at: 0.18, dur: 0.1, from: 1175,
        gain: 0.4, curve: "linear", attack: 0.002,
        filter: { type: "lowpass", freq: 6000, q: 0.8 },
        drive: 0.15, reverb: 0.1,
      },
      {
        wave: "sine", at: 0.27, dur: 0.35, from: 1568,
        gain: 0.45, curve: "exp", sub: true,
        reverb: 0.12,
      },
      {
        noise: true, at: 0.24, dur: 0.2, band: 6500, q: 0.9,
        filter: { type: "highpass", freq: 6000, q: 0.9 },
        gain: 0.12, reverb: 0.12,
      },
    ],
  },
  // Full-clear celebration: a longer, wider version of the unlock fanfare.
  // G5-B5-D6-G6 arpeggio, sub under the last note, airy sparkle on top.
  victory: {
    gain: 0.7,
    voices: [
      { wave: "triangle", at: 0, dur: 0.1, from: 784, gain: 0.45, curve: "linear", attack: 0.002,
        filter: { type: "lowpass", freq: 7000, q: 0.8 }, drive: 0.18, reverb: 0.12 },
      { wave: "triangle", at: 0.1, dur: 0.1, from: 988, gain: 0.45, curve: "linear", attack: 0.002,
        filter: { type: "lowpass", freq: 7000, q: 0.8 }, drive: 0.18, reverb: 0.12 },
      { wave: "triangle", at: 0.2, dur: 0.1, from: 1175, gain: 0.45, curve: "linear", attack: 0.002,
        filter: { type: "lowpass", freq: 7000, q: 0.8 }, drive: 0.18, reverb: 0.14 },
      { wave: "sawtooth", at: 0.3, dur: 0.45, from: 1568, to: 1568, gain: 0.34, curve: "hold",
        unison: { count: 2, detune: 12 }, filter: { type: "lowpass", freq: 4200, q: 1.1 },
        drive: 0.3, reverb: 0.16, sub: true },
      { wave: "sine", at: 0.3, dur: 0.5, from: 392, gain: 0.4, curve: "exp", reverb: 0.14 },
      { noise: true, at: 0.28, dur: 0.5, band: 7000, q: 0.8,
        filter: { type: "highpass", freq: 6000, q: 0.8 }, gain: 0.14, reverb: 0.16 },
    ],
  },
};
