// Synthesised meme sound recipes — data only, no imports, no functions.
// Every sound is an original recipe built from oscillators + band-passed noise.
// `default` (pokercat) is intentionally absent: the waiting cat is silent.
//
// Pitch discipline: musical voices stay between 60 Hz and 6 kHz, sub tails stop
// at 60 Hz, and hits are placed on the loop grid so a recipe reads as a groove
// rather than a random sprinkle of beeps.

export const SOUNDS = {
  // Whoosh + rising "wheee" — chair-spin cartoon glide.
  // Noise gives the air sweep; a saw glide bends upward while a sine (plus its
  // octave) lands the wheee on the second half. Tail stops just before the loop
  // point so the re-entry whoosh feels seamless.
  spinCat: {
    period: 1.6,
    gain: 0.8,
    voices: [
      { noise: true, at: 0, dur: 0.65, band: 1400, q: 0.7, gain: 0.3 },
      { wave: "sawtooth", at: 0.12, dur: 0.95, from: 180, to: 720, gain: 0.2, curve: "exp" },
      { wave: "sine", at: 0.4, dur: 1.15, from: 420, to: 1040, gain: 0.36, curve: "exp" },
      { wave: "sine", at: 0.4, dur: 1.15, from: 840, to: 2080, gain: 0.15, curve: "exp" },
    ],
  },

  // Vine-boom sub thump after a beat of silence.
  // Silence from 0 to 0.55 s is the setup; the hit is a sine 190→62 Hz exp drop
  // under an 8 ms noise transient plus a triangle sub for body.
  huhCat: {
    period: 2.2,
    gain: 0.9,
    voices: [
      { noise: true, at: 0.55, dur: 0.08, band: 900, q: 1.1, gain: 0.22 },
      { wave: "sine", at: 0.55, dur: 0.6, from: 190, to: 62, gain: 0.72, curve: "exp" },
      { wave: "triangle", at: 0.58, dur: 0.7, from: 95, to: 60, gain: 0.15, curve: "exp" },
    ],
  },

  // Record scratch + a dry two-note "hmph".
  // Scratch = short high-band noise burst with a falling saw chirp on top.
  // The hmph is square 196→175 Hz then 147→131 Hz (minor third down), held
  // briefly so it reads as a clipped, unimpressed syllable rather than a tone.
  sideEyeCat: {
    period: 2.0,
    gain: 0.8,
    voices: [
      { noise: true, at: 0, dur: 0.22, band: 2700, q: 2.2, gain: 0.3 },
      { wave: "sawtooth", at: 0.02, dur: 0.28, from: 1300, to: 240, gain: 0.18, curve: "exp" },
      { wave: "square", at: 0.55, dur: 0.16, from: 196, to: 175, gain: 0.3, curve: "hold" },
      { wave: "square", at: 0.78, dur: 0.22, from: 147, to: 131, gain: 0.3, curve: "hold" },
    ],
  },

  // Judgy descending trombone slide, "wah wah".
  // Two detuned sawtooths (±7 cents) make the brass chorus; a second, lower
  // slide answers at 1.25 s. A tiny mid-band noise puff is the breath attack.
  sideEyeDownCat: {
    period: 2.4,
    gain: 0.8,
    voices: [
      { noise: true, at: 0.08, dur: 0.1, band: 650, q: 0.9, gain: 0.15 },
      { wave: "sawtooth", at: 0.08, dur: 1.0, from: 165, to: 84, gain: 0.4, curve: "exp", detune: -7 },
      { wave: "sawtooth", at: 0.08, dur: 1.0, from: 165, to: 84, gain: 0.34, curve: "exp", detune: 7 },
      { wave: "sawtooth", at: 1.25, dur: 0.8, from: 130, to: 66, gain: 0.26, curve: "exp" },
    ],
  },

  // Brassy staccato laugh, "ha-ha-ha".
  // Three short saw glides (440→392, 415→370, 349→294 Hz) step down a
  // major-scale figure; a square sub doubles the last one and a noise puff
  // gives the first syllable a breath onset.
  mouthOpenCat: {
    period: 1.8,
    gain: 0.85,
    voices: [
      { noise: true, at: 0, dur: 0.08, band: 1500, q: 0.9, gain: 0.15 },
      { wave: "sawtooth", at: 0, dur: 0.14, from: 440, to: 392, gain: 0.38, curve: "exp" },
      { wave: "sawtooth", at: 0.22, dur: 0.13, from: 415, to: 370, gain: 0.34, curve: "exp" },
      { wave: "sawtooth", at: 0.44, dur: 0.2, from: 349, to: 294, gain: 0.36, curve: "exp" },
      { wave: "square", at: 0.44, dur: 0.22, from: 196, to: 165, gain: 0.18, curve: "exp" },
    ],
  },

  // Sparkle arpeggio + tiny ding — "muehehe" magic.
  // C6–E6–G6–C7 sines at 100 ms spacing (root, third, fifth, octave), panned
  // gently left/right, then a triangle G6 ding with a sine octave underneath.
  twoFingersTogether: {
    period: 2.0,
    gain: 0.75,
    voices: [
      { wave: "sine", at: 0, dur: 0.18, from: 1046.5, gain: 0.3, pan: -0.2 },
      { wave: "sine", at: 0.1, dur: 0.18, from: 1318.5, gain: 0.28 },
      { wave: "sine", at: 0.2, dur: 0.18, from: 1568, gain: 0.26, pan: 0.25 },
      { wave: "sine", at: 0.3, dur: 0.2, from: 2093, gain: 0.24 },
      { wave: "triangle", at: 0.55, dur: 0.6, from: 3136, gain: 0.22 },
      { wave: "sine", at: 0.55, dur: 0.9, from: 1568, gain: 0.16 },
    ],
  },

  // Sad trombone "wah-wah-wah" — three descending sighs.
  // Sawtooths gliding down a fourth, a third, then a minor third (262→196,
  // 196→156, 156→116 Hz), each with an exp envelope; a triangle sub and a
  // breath noise sit under the final, longest wah.
  twoHandsOnHead: {
    period: 2.8,
    gain: 0.8,
    voices: [
      { noise: true, at: 0.05, dur: 0.08, band: 800, q: 0.8, gain: 0.15 },
      { wave: "sawtooth", at: 0.05, dur: 0.5, from: 262, to: 196, gain: 0.32, curve: "exp" },
      { wave: "sawtooth", at: 0.62, dur: 0.5, from: 196, to: 155.6, gain: 0.36, curve: "exp" },
      { wave: "sawtooth", at: 1.25, dur: 0.85, from: 155.6, to: 116.5, gain: 0.4, curve: "exp" },
      { wave: "triangle", at: 1.25, dur: 0.85, from: 78, to: 62, gain: 0.16, curve: "exp" },
    ],
  },

  // Crash-out rumble + two sharp hits.
  // Distortion-free: a sine 110→60 Hz exp drop and a low-band noise bed make
  // the rumble, then two clipped square/noise hits at 0.85 s and 1.2 s answer
  // each other in opposite pans.
  crashOutCat: {
    period: 2.0,
    gain: 0.85,
    voices: [
      { wave: "sine", at: 0, dur: 0.5, from: 110, to: 60, gain: 0.45, curve: "exp" },
      { noise: true, at: 0.05, dur: 0.8, band: 200, q: 0.6, gain: 0.3 },
      { wave: "square", at: 0.85, dur: 0.14, from: 170, to: 85, gain: 0.28, curve: "exp" },
      { noise: true, at: 0.85, dur: 0.06, band: 2400, q: 1.2, gain: 0.3 },
      { wave: "square", at: 1.2, dur: 0.14, from: 150, to: 75, gain: 0.26, curve: "exp", pan: 0.2 },
      { noise: true, at: 1.2, dur: 0.06, band: 2000, q: 1.2, gain: 0.28, pan: -0.2 },
    ],
  },

  // Four-on-the-floor house beat with off-beat chirps.
  // Kicks every 0.4 s (sine 150→60 Hz, 220 ms exp) at 150 BPM; square 880→1320
  // blips on the 2 and 4 off-beats keep it bouncy without exceeding six voices.
  danceCat: {
    period: 1.6,
    gain: 0.8,
    voices: [
      { wave: "sine", at: 0, dur: 0.22, from: 150, to: 60, gain: 0.5, curve: "exp" },
      { wave: "sine", at: 0.4, dur: 0.22, from: 150, to: 60, gain: 0.5, curve: "exp" },
      { wave: "sine", at: 0.8, dur: 0.22, from: 150, to: 60, gain: 0.5, curve: "exp" },
      { wave: "sine", at: 1.2, dur: 0.22, from: 150, to: 60, gain: 0.5, curve: "exp" },
      { wave: "square", at: 0.2, dur: 0.09, from: 880, to: 1320, gain: 0.24, curve: "exp" },
      { wave: "square", at: 1.0, dur: 0.09, from: 880, to: 1320, gain: 0.24, curve: "exp", pan: 0.2 },
    ],
  },

  // Punchy short thud + click.
  // Sine 160→62 Hz (180 ms) is the impact, a 30 ms 3.2 kHz noise burst is the
  // knuckle click, and a 480 Hz noise puff plus triangle sub add body.
  fist: {
    period: 1.4,
    gain: 0.85,
    voices: [
      { wave: "sine", at: 0, dur: 0.18, from: 160, to: 62, gain: 0.54, curve: "exp" },
      { noise: true, at: 0, dur: 0.03, band: 3200, q: 1.4, gain: 0.28 },
      { noise: true, at: 0.01, dur: 0.09, band: 480, q: 0.8, gain: 0.2 },
      { wave: "triangle", at: 0.02, dur: 0.22, from: 92, to: 60, gain: 0.15, curve: "exp" },
    ],
  },

  // Power-chord stab, root + fifth + octave (E2/B2/E3).
  // Two detuned saws (±6 cents) give width without any overdrive, square adds
  // bite, sine reinforces the root, and a 45 ms noise burst is the pick attack.
  rockstar: {
    period: 1.8,
    gain: 0.8,
    voices: [
      { wave: "sawtooth", at: 0, dur: 0.45, from: 82.4, gain: 0.28, curve: "exp", detune: -6 },
      { wave: "sawtooth", at: 0, dur: 0.45, from: 123.5, gain: 0.26, curve: "exp", detune: 6 },
      { wave: "square", at: 0, dur: 0.4, from: 164.8, gain: 0.2, curve: "exp" },
      { wave: "sine", at: 0, dur: 0.35, from: 82.4, gain: 0.18, curve: "exp" },
      { noise: true, at: 0, dur: 0.045, band: 2600, q: 1.0, gain: 0.16 },
    ],
  },

  // "Shhh" — airy swell into one soft bell.
  // High bands (4.8 kHz and 5.2 kHz) stand in for a high-passed hiss, swelling
  // across the first second; a G6 bell with fifth and octave rings from 1.35 s.
  shhh: {
    period: 2.6,
    gain: 0.7,
    voices: [
      { noise: true, at: 0, dur: 1.0, band: 4800, q: 0.9, gain: 0.36 },
      { noise: true, at: 0.12, dur: 0.8, band: 5200, q: 1.1, gain: 0.15 },
      { wave: "sine", at: 1.35, dur: 1.2, from: 1568, gain: 0.26, curve: "exp" },
      { wave: "sine", at: 1.35, dur: 0.9, from: 2349, gain: 0.15, curve: "exp" },
      { wave: "sine", at: 1.35, dur: 1.2, from: 784, gain: 0.15, curve: "exp" },
    ],
  },

  // Two-tone doorbell "ding-dong" (E5 then C5, a major third down).
  // Sines with their octaves as partials; the second tone rings longer, so the
  // pair fills the period without a second strike.
  oneFingerUp: {
    period: 2.4,
    gain: 0.75,
    voices: [
      { wave: "sine", at: 0, dur: 0.6, from: 659.3, gain: 0.45, curve: "exp" },
      { wave: "sine", at: 0, dur: 0.45, from: 1318.5, gain: 0.15, curve: "exp" },
      { wave: "sine", at: 0.65, dur: 1.3, from: 523.3, gain: 0.45, curve: "exp" },
      { wave: "sine", at: 0.65, dur: 0.9, from: 1046.5, gain: 0.15, curve: "exp" },
      { wave: "triangle", at: 0.65, dur: 1.3, from: 261.6, gain: 0.15, curve: "exp" },
    ],
  },

  // Muffled boom + tiny squeak — hand clamped over the face.
  // Low-band noise (240 Hz) and a sine 120→60 Hz drop fake the lowpass boom;
  // a pair of fast rising sines at 0.5 s and 0.72 s are the startled squeaks.
  handCoverFace: {
    period: 2.2,
    gain: 0.8,
    voices: [
      { wave: "sine", at: 0, dur: 0.45, from: 120, to: 60, gain: 0.55, curve: "exp" },
      { noise: true, at: 0, dur: 0.28, band: 240, q: 0.6, gain: 0.28 },
      { wave: "triangle", at: 0.03, dur: 0.5, from: 72, to: 60, gain: 0.15, curve: "exp" },
      { wave: "sine", at: 0.5, dur: 0.14, from: 1500, to: 2400, gain: 0.18, curve: "exp" },
      { wave: "sine", at: 0.72, dur: 0.1, from: 2600, to: 2200, gain: 0.15, curve: "exp" },
    ],
  },

  // Cartoon boing + coin tinkle — "no monies".
  // The boing is a sine 280→110 Hz drop with a detuned twin (+30 cents) that
  // beats against it for the wobble; a triangle adds spring. Three high sines
  // (C7/E7/G7) at 50 ms spacing are the coin tinkle.
  handStretchedOut: {
    period: 2.0,
    gain: 0.8,
    voices: [
      { wave: "sine", at: 0, dur: 0.55, from: 280, to: 110, gain: 0.45, curve: "exp" },
      { wave: "sine", at: 0, dur: 0.55, from: 300, to: 100, gain: 0.22, curve: "exp", detune: 30 },
      { wave: "triangle", at: 0, dur: 0.4, from: 560, to: 220, gain: 0.15, curve: "exp" },
      { wave: "sine", at: 0.75, dur: 0.3, from: 2093, gain: 0.2, curve: "exp" },
      { wave: "sine", at: 0.8, dur: 0.35, from: 2637, gain: 0.18, curve: "exp" },
      { wave: "sine", at: 0.85, dur: 0.28, from: 3136, gain: 0.15, curve: "exp" },
    ],
  },
};
