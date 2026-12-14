# Unlock progress + celebration, and the landing gesture map

Two additions:

1. **Camera view** gets a slim progress bar across the top of the cam pane,
   counting the gestures the visitor has actually triggered. The waiting cat
   (`default` / `pokercat`) **does not count**. When all 15 others are found,
   a celebration screen takes over.
2. **Landing page** says, per image, which gesture is required to trigger it,
   plus a compact cheat-sheet section.

## Files and ownership

| File | Owner |
|---|---|
| `unlock.js` | agent A |
| `unlock.css` | agent B |
| `landing.js` | agent C |
| `landing.css` | agent D |
| `app.js` (wiring) | lead |

## 1. `unlock.js` (agent A)

```js
export function mountUnlock(host, {
  total,      // number of counted gestures, 15
  count,      // currently unlocked, 0..total
  items,      // [{ key, name, src }] — every counted gesture, in guide order
  unit,       // "gestures"
  onClose,    // optional: called by the celebration's close button
}) -> { setCount(n), celebrate(), destroy() }
```

Renders inside `host` (the camera pane), first child:

```html
<div class="unlock" role="group" aria-label="Gestures unlocked">
  <div class="unlock-track" role="progressbar" aria-valuemin="0" aria-valuemax="15" aria-valuenow="7" aria-valuetext="7 of 15 gestures found">
    <span class="unlock-fill"></span>
  </div>
  <p class="unlock-text"><span class="unlock-num">7</span> / 15 gestures</p>
</div>
```

- `setCount(n)` updates the fill width, `aria-valuenow`, `aria-valuetext` and
  the number, and is idempotent. Clamp to `0..total`.
- When `n` reaches `total` for the first time, call `celebrate()` automatically
  (once).
- `celebrate()` appends one overlay to `document.body`:

```html
<div class="unlock-screen" role="dialog" aria-modal="true" aria-labelledby="unlock-title">
  <div class="unlock-card">
    <p class="unlock-kicker">Completed</p>
    <h2 class="unlock-title" id="unlock-title">All 15 gestures found</h2>
    <p class="unlock-copy">…one short line…</p>
    <div class="unlock-mosaic">
      <figure class="unlock-tile"><img …><figcaption>Name</figcaption></figure> ×15
    </div>
    <div class="unlock-actions">
      <button class="btn unlock-close" type="button">Back to the cam</button>
    </div>
  </div>
</div>
```

- The overlay: focus moves to the close button on open, `Escape` and the close
  button both call `onClose` (if given) and remove the overlay; focus returns to
  what was focused before. The page behind is not scrollable while it is open
  (`document.documentElement.classList.add("is-celebrating")`; remove on close).
- `destroy()` removes the bar, any overlay, the key listener and the scroll
  class; safe twice.
- No globals, no network, no timers, no `innerHTML` with untrusted strings.
  The mosaic images come from `items[i].src` (already URL-encoded by the lead).
- Reduced motion: no entrance animation (CSS handles it); the overlay still
  appears.

## 2. `unlock.css` (agent B)

Scoped under `.unlock`, `.unlock-screen`. Bar: thin (≤ 6px) rounded track in
`var(--line)`, accent fill with a 400ms width transition, text 10–11px tracked
uppercase, sits over the camera with a translucent paper background and a
bottom hairline so it reads on video. Must not cover the video controls or the
gate: 34–40px tall, full width, `z-index` above the canvas but below the
`.hud`, `.panel`, and `.cam-overlay`.

Celebration: full-screen dim + blur, centred card, serif title, mosaic grid of
4:5 tiles (3–5 per row responsive), confetti-friendly accent border, large
primary button. Entrance: scale 0.96 → 1 + fade, 240ms. All animations off
under `prefers-reduced-motion`. Dark theme via tokens. `:focus-visible` rings.
At 390px the mosaic is 3-up and the card scrolls, never overflows the viewport.

## 3. `landing.js` (agent C)

Two changes, both derived from the pack, no hardcoded gesture names:

1. **Gallery tiles say what triggers them.** Inside every `.landing-shot`,
   after `.landing-shot-cap`, add:

```html
<p class="landing-shot-gesture"><span class="landing-shot-do">Do:</span> Huh</p>
```

where `Huh` is `cam.guide[gesture][0]` — i.e. the gesture name for the image.
The tile already has `.landing-shot-tag` (video/still); keep it.

2. **New cheat-sheet section after the gallery**, before the start band:

```html
<section class="landing-section landing-sheet">
  <div class="landing-section-head">
    <p class="landing-kicker">Cheat sheet</p>
    <h2 class="landing-h2">Every picture, and the face that gets it</h2>
    <p class="landing-section-lede">…one line…</p>
  </div>
  <ul class="landing-sheet-list">
    <li class="landing-sheet-row">
      <img class="landing-sheet-thumb" src="…" alt="" loading="lazy">
      <span class="landing-sheet-name">Huh</span>
      <span class="landing-sheet-how">Mouth open and eyes wide, no hands up.</span>
    </li>
    …
  </ul>
</section>
```

One row per counted gesture (`default` excluded), in `cam.guide` order,
numbered with a `.landing-sheet-num` at the start of each row (1–15), because
those numbers match the keyboard shortcuts. Skip `default` here and in the
mosaic; the waiting cat is not an unlock.

Keep everything else in `landing.js` intact (hero boop, steps, groups, gallery,
progress, back-to-nose band). No imports beyond what it already has.

## 4. `landing.css` (agent D)

Add rules for `.landing-sheet`, `.landing-sheet-list`, `.landing-sheet-row`,
`.landing-sheet-num`, `.landing-sheet-thumb`, `.landing-sheet-name`,
`.landing-sheet-how`, `.landing-shot-gesture`, `.landing-shot-do`.

The sheet is a two-column table on desktop (number+thumb+name left, how right),
one column on phones; hairline row separators; the thumb is a 44–56px rounded
square. `.landing-shot-gesture` sits under the caption over the image: small,
uppercase tracked, high contrast over the dark gradient. Do not change existing
`.landing-*` rules otherwise.

## Integration (lead)

- `app.js` counts `found` minus `defaultGesture`; mounts the bar into the cam
  pane; `setCount` on every `showGesture`; passes `items` from
  `pack.guide` + `pack.memes` thumbnails; remembers "celebrated" in
  `localStorage` so the screen appears once, not on every visit.
- The bar must not appear on the landing page.

## Acceptance

- Bar shows `n / 15`, never counts `pokercat`, fills proportionally, and is
  accurate after a reload with previously-found gestures.
- Finding the 15th gesture shows the celebration once; Escape closes it; the
  camera keeps running behind it.
- Landing gallery tiles state their trigger gesture; the cheat sheet lists
  exactly 15 rows in detector order with names and how-tos.
- No console errors; no horizontal overflow at 320px; reduced motion respected.
