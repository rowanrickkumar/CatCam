# Nose-boop contract

There is no Start button. The landing page's hero shows the poker cat, a
cartoon pointing hand drifts in and taps the cat's **nose**, and tapping that
nose starts the camera. The hand animation must terminate exactly on the nose.

## Coordinates

`assets/cat/pokercat.jpg` is 736 × 1015. Measured on the untouched image:

- nose centre: **x 49.8 %, y 45.8 %** of the image box
- nose radius: about 4.2 % of the image width

The hero renders the image in a box with `aspect-ratio: 736 / 1015` and
`object-fit: cover`, so there is **no crop** and those percentages map 1:1 onto
the box. Never hardcode pixel values: position with
`left: var(--boop-x); top: var(--boop-y);` and let JS set the two custom
properties from one shared constant.

## Files

| File | Owner | Exports |
|---|---|---|
| `boop.js` | agent A | `export function mountBoop(host, opts) -> { destroy, trigger }` |
| `boop.css` | agent B | styles only |
| `landing.js` | lead | creates `<div class="landing-boop">` in the hero |
| `app.js` | lead | passes `onBoop`, runs the wipe |

## `mountBoop(host, opts)`

```js
mountBoop(host, {
  src,        // image URL for the cat
  alt,        // accessible name, e.g. "Pokercat"
  onBoop,     // () => void  — called once when the nose is activated
  label,      // e.g. "Boop the nose to start"
  hint,       // e.g. "Tap the nose"
  reduce,     // boolean: prefers-reduced-motion
})
```

Returns `{ destroy(), trigger() }`. `destroy()` removes listeners and any
animation frame/timer it owns. `trigger()` plays the boop sequence once (used by
tests and by a keyboard shortcut).

Behaviour:

1. Render, inside `host`, this exact structure (class inventory is law):

```html
<div class="boop">
  <div class="boop-frame">
    <img class="boop-img" src=... alt=... draggable="false">
    <span class="boop-halo" aria-hidden="true"></span>
    <span class="boop-hand" aria-hidden="true">
      <svg viewBox="0 0 64 64" class="boop-hand-svg">…pointing hand…</svg>
    </span>
    <button class="boop-nose" type="button" aria-label="…">
      <span class="boop-nose-ring" aria-hidden="true"></span>
    </button>
    <span class="boop-puff" aria-hidden="true"></span>
  </div>
  <p class="boop-hint">…</p>
</div>
```

2. Set `--boop-x: 49.8%; --boop-y: 45.8%;` on `.boop` from a single constant
   pair `const NOSE = { x: 49.8, y: 45.8 }` — style values, not inline pixel
   maths, so CSS owns the animation.
3. The new hand starts at `--boop-from-x: 118%`, `--boop-from-y: 132%` (off the
   lower-right corner of the frame), rotated ~-18°, and the CSS animation moves
   it to the nose with `translate(-50%, -50%)` at the end so the *fingertip*,
   not the SVG box, is what lands. Put the fingertip at the top-left of the SVG
   viewBox and let the tip carry a `transform-origin` so the rotation does not
   drift the target.
4. Hint loop: while idle, play the boop animation every 3.6 s (`animation`
   restart via a class toggle, not a timer per frame). First boop fires about
   900 ms after mount. Stop looping after the user boops or after 4 loops.
5. Activation: `.boop-nose` is a real `<button>` sized to the nose hit area
   (min 44 × 44 CSS px, centred on the nose, `border-radius: 50%`, transparent
   background, visible focus ring). Click, `Enter`, `Space`, and `pointerdown`
   on the nose all call `onBoop` exactly once (guard with a `done` flag).
   Clicking elsewhere on the image does not start anything.
6. On activation: add `.is-booping` to `.boop`, set `.boop-puff` to animate a
   small shockwave, let the cat squish (`.boop-img` scale 1.04 → 1), call
   `onBoop()` after ~180 ms, and stop the hint loop. `destroy()` must be safe to
   call at any time, including twice.
7. Reduced motion: no loop, no hand flight — the hand sits parked next to the
   nose and the hint reads as static. Activation still works and still calls
   `onBoop()` immediately (no 180 ms delay).
8. No `innerHTML` with untrusted strings (the SVG markup is a static literal,
   which is fine). No globals, no `document`-level listeners, no network calls,
   no timers other than the animation-restart interval, cleared by `destroy()`.

## `boop.css`

- Scoped under `.boop`.
- `.boop-frame` is the aspect box (`aspect-ratio: 736 / 1015`), `position:
  relative`, `overflow: hidden`, rounded corners, hairline border, subtle
  shadow; the image fills it with `object-fit: cover`.
- `.boop-nose` is absolutely positioned at `var(--boop-x) / var(--boop-y)`,
  `translate(-50%, -50%)`, transparent, cursor pointer, 44px min target, and a
  soft pulsing ring (`.boop-nose-ring`) so the target is discoverable.
- `.boop-hand-svg` points up-left; the SVG's fingertip sits at the viewBox
  origin. Use the app's ink/accent colours, not emoji.
- Keyframes: `boop-fly` (idle → nose → tap down → retreat), `boop-puff`
  (expanding ring, fades), `boop-squish` (the cat), `boop-ring` (halo pulse).
  One loop of the hint must be ≤ 2.2 s with the tap at ~62 %.
- Reduced motion: `animation: none` everywhere, hand parked at the nose, ring
  static.
- Dark theme parity through the existing tokens; no hardcoded light-only fills.
- The hint line is small, tracked, muted; make it look like an instruction, not
  a caption.

## Acceptance

- Visually, the hand's fingertip lands on the pink nose at every viewport size
  (it is percentage-based, so this must hold at 320px and 1440px).
- Tapping the nose starts the camera; tapping the cat's ear does not.
- With `prefers-reduced-motion: reduce`, the page is static but the nose still
  starts the camera.
- No console errors, no layout shift when the animation runs.
