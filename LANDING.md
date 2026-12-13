# Landing page contract

The home route becomes a single scrollable page: tutorial, then every image the
cam can show, then a Start button that transitions into the camera. The camera
view itself (`#/cat`) must not change.

## Files

| File | Owner | Notes |
|---|---|---|
| `landing.js` | agent JS | `export function renderLanding(ctx)` returns one DOM node |
| `landing.css` | agent CSS | every rule scoped under `.landing` |
| `app.js` | lead | imports both, mounts the node, runs the Start transition |

`landing.js` must not import `app.js` (circular). It receives everything it
needs as arguments. It may import nothing else.

## `renderLanding(ctx)` signature

```js
renderLanding({
  cam,            // the pack: { id, name, memes, guide, defaultGesture }
  assetUrl,       // (camId, filename) => "assets/cat/<encoded>"
  posterOf,       // (filename) => poster path for .mp4, else the filename
  thumbOf,        // (camId, filename) => assetUrl(camId, posterOf(filename))
  found,          // Set<string> of gesture keys already discovered
  onStart,        // () => void   — the Start CTA(s) call this
  onDemo,         // () => void   — optional "try it with a test source"
})
```

Everything rendered is derived from `cam.memes` / `cam.guide` — no hardcoded
gesture names, no hardcoded filenames, no absolute URLs.

## Class inventory (CSS must style exactly these)

Root and sectioning:

- `.landing` — page wrapper, owns the scroll
- `.landing-hero`, `.landing-eyebrow`, `.landing-title`, `.landing-lede`,
  `.landing-cta-row`, `.landing-cta-note`, `.landing-scroll-cue`
- `.landing-section`, `.landing-section-head`, `.landing-kicker`,
  `.landing-h2`, `.landing-section-lede`
- `.landing-steps`, `.landing-step`, `.landing-step-num`, `.landing-step-body`,
  `.landing-step-title`, `.landing-step-copy`

Tutorial:

- `.landing-groups`, `.landing-group`, `.landing-group-head`,
  `.landing-group-title`, `.landing-group-count`
- `.landing-cards`, `.landing-card`, `.landing-card-media`,
  `.landing-card-badge`, `.landing-card-name`, `.landing-card-how`,
  `.landing-card.is-found`
- `.landing-card-badge` shows the gesture number; when the card is
  `.is-found` it shows a check mark instead (CSS can do this with
  `::after`/`content`, but prefer JS writing both spans and CSS hiding one).

Gallery:

- `.landing-gallery`, `.landing-shot`, `.landing-shot-media`,
  `.landing-shot-cap`, `.landing-shot-tag` (video vs image)

Progress + CTA:

- `.landing-progress`, `.landing-progress-bar`, `.landing-progress-fill`,
  `.landing-progress-text` (e.g. `4 / 16 discovered`)
- `.landing-start`, `.landing-start-inner`, `.landing-start-title`,
  `.landing-start-copy`, `.landing-start-btn`, `.landing-start-btn-icon`
- `.landing-foot` — small print / credit line

Primary buttons reuse the existing `.btn` class from `style.css` as well as
`.landing-start-btn`, so they inherit the app's look.

## Behaviour required from `landing.js`

1. Build sections in this order: hero → how it works (3 steps) → tutorial
   groups → gallery → start band → foot.
2. Group gestures by meaning, not by hardcoded key lists where avoidable:
   - "Face only" — `guide` entries whose how-to mentions no hands / head / mouth
     without a hand; "Two hands" — mentions both hands; "One hand" — one hand;
     "Motion" — mentions spin/pan/move.
   Classify by keyword on `cam.guide[key][1]`, keep the pack's own key order,
   and fall back to a final group named "Everything else" if a key matches
   nothing. Every gesture must appear exactly once.
3. Number the cards 1..N in `Object.keys(cam.guide)` order (that is detector
   order). The number is what the keyboard shortcut 1–9 refers to, so say so.
4. `found` marks cards: add `is-found`, show a check, and show the progress
   text `found.size / N discovered`.
5. Gallery: one tile per file in `cam.memes`, in gesture order, using
   `thumbOf` (videos get their `.poster.jpg`). Caption is the gesture name;
   tag is `video` or `still`.
6. Every Start button calls `onStart` on click (there are two: hero + bottom).
   The bottom one is the primary, larger one.
7. Accessibility: real `<button>`s, `alt` text from the gesture name,
   `loading="lazy"` on gallery images, headings in order (one `h1`, then `h2`).
8. Return a single detached element. No globals, no timers, no listeners on
   `document` or `window`.

## CSS requirements

- Scoped: every selector starts with `.landing` (or is nested under it).
- Uses the existing custom properties from `style.css` (`--ink`, `--paper`,
  `--accent`, `--hairline`, `--font-display`, `--r-*`, `--shadow-*`, …). Do not
  redeclare them.
- Editorial, warm, generous. Hero roughly 80vh. Cards 4:5 media, image
  `object-fit: cover`. Gallery is a dense responsive grid (auto-fill, min
  140px) with square-ish tiles.
- Motion: reveal-on-load for hero, subtle hover lift on cards, progress bar
  transition. All of it disabled under `prefers-reduced-motion: reduce`.
- Responsive: 3–4 cards per row on desktop, 2 on tablet, 1 column of wide cards
  on small phones. No horizontal overflow at 320px.
- `:focus-visible` rings on every interactive element.

## Transition (lead owns this in `app.js`)

`onStart` triggers `document.documentElement.dataset.boot = "wiping"`, which
CSS may style via `.landing` (do not style `[data-boot]` yourself — the lead
owns that). After ~420ms the router switches to `#/cat`.
