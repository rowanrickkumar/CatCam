# 60-second game mode

The cam becomes a game: after the nose boop opens the camera, a **Start** button
begins a **60 second** run to trigger all **15** counted gestures. When time
expires (or all 15 are found) the run ends, a cat-themed loading screen plays,
and the visitor lands on a results page where they enter a name and see a
leaderboard.

## Flow

```
landing (#/home) --boop--> cam (#/cat) --> [Start] --60s--> finish
   finish --> loading overlay (cat theme, ~1.6s) --> results (#/results)
   results --> name + score saved to leaderboard (localStorage) + table
```

- Nothing counts until **Start** is pressed. Before that the camera runs as
  now, the unlock bar is visible, but the clock is not.
- During a run: HUD shows `0:47` counting down and `3 / 15`.
- Finding the 15th gesture ends the run early with the remaining time recorded.
- The run can be abandoned with a **Stop** control; that also finishes it.
- After finishing, frame detection is frozen for the run (the app may keep the
  camera alive; the timer and counting are stopped).

## Files

| File | Owner |
|---|---|
| `game.js` | agent A |
| `game.css` | agent B |
| `app.js` (wiring) | lead |
| `tests/game.test.mjs` | agent C |

## `game.js` API

```js
export function mountGame(host, {
  total,          // 15
  seconds,        // 60
  onStart,        // () => void          run began
  onFinish,       // ({ reason, found, remainingMs, elapsedMs }) => void
  onTick,         // ({ remainingMs, found }) => void   optional
}) -> { start, stop, setFound, destroy, get running, get remainingMs }
```

- Mounts, inside `host`, a start card:

```html
<div class="game-start">
  <p class="game-start-kicker">60 second run</p>
  <h2 class="game-start-title">Find all 15 gestures</h2>
  <p class="game-start-copy">…one line…</p>
  <button class="game-start-btn" type="button">Start the run</button>
</div>
```

- `start()` hides the start card, reveals the HUD and begins the countdown.
  Idempotent; ignored if already running or finished.
- HUD (inside the same host, `.game-hud`):

```html
<div class="game-hud" hidden>
  <span class="game-clock">1:00</span>
  <span class="game-count">0 <span class="game-count-total">/ 15</span></span>
  <button class="game-stop" type="button">Stop</button>
</div>
```

- `setFound(n)` updates `.game-count`; if `n >= total` and running, finish with
  `reason: "all"`.
- Countdown ticks on `performance.now()`, not `setInterval` drift: one 200 ms
  interval, remaining = max(0, endsAt - now). At 0 finish with
  `reason: "time"`.
- `finish` runs exactly once; HUD freezes, the start card stays hidden, and the
  callback gets `found`, `remainingMs`, `elapsedMs`.
- `destroy()` clears the interval and removes everything it mounted; safe
  twice. No globals, no document-level listeners, no `innerHTML` with user data.
- Reduced motion: no pulsing/urgent animation (CSS handles it); the clock still
  runs.

### Loading screen

```js
export function showLoading(host, { message = "Counting your faces…", ms = 1600 } = {}) -> Promise
```

Full-screen cat-themed overlay appended to `document.body`:

```html
<div class="game-loading" role="status" aria-live="polite">
  <div class="game-loading-cat">🐈</div>
  <p class="game-loading-title">One moment…</p>
  <p class="game-loading-copy">…</p>
  <div class="game-loading-bar"><span></span></div>
</div>
```

Resolves after `ms`, then removes itself. It must not block the hash change
that follows it.

### Results page

```js
export function mountResults(host, {
  found, total, remainingMs, elapsedMs,
  storageKey = "mch.scores",
  now = Date.now(),
}) -> HTMLElement
```

Renders:

```html
<section class="game-results">
  <p class="game-results-kicker">Run complete</p>
  <h1 class="game-results-title">12 / 15 in 60s</h1>   <!-- or similar -->
  <p class="game-results-score">…time left / time taken…</p>
  <form class="game-name-form">
    <label class="game-name-label" for="game-name">Leaderboard name</label>
    <input class="game-name-input" id="game-name" maxlength="16" autocomplete="off" required>
    <button class="game-name-save" type="submit">Save score</button>
  </form>
  <ol class="game-board"></ol>
  <p class="game-board-empty" hidden>No scores yet: be the first.</p>
  <a class="game-again" href="#/cat">Play again</a>
</section>
```

- Leaderboard entries: `{ name, found, remainingMs, at }`, stored as a JSON
  array under `storageKey`; keep the best 20, sorted by `found` desc then
  `remainingMs` desc.
- Saving adds the entry, re-renders `.game-board` rows (rank, name, `found/15`,
  time left), persists, then disables the form and shows "Saved" state.
- Empty/invalid name is rejected by the form's `required` and trimming; no
  `innerHTML` with the name (textContent only).
- If `localStorage` throws (private mode), the page still renders and saving
  reports "Could not save locally" in `.game-results-note`.
- Board row markup: `<li class="game-board-row"><span class="game-board-rank">1</span><span class="game-board-name">…</span><span class="game-board-score">15/15</span><span class="game-board-time">0:23 left</span></li>` plus `.game-board-row.is-you` for the entry just saved.

## Wiring (lead, `app.js`)

- Mount the game inside the camera pane on `#/cat`; `onStart` marks the run
  active; `setFound` is called from `showGesture`; `onFinish` shows the loading
  screen and routes to `#/results` with the result kept in `sessionStorage`
  (`mch.lastRun`).
- `#/results` renders `mountResults`; a missing `mch.lastRun` redirects to
  `#/home`.
- During a run the old celebration screen is suppressed; the results page is
  the ending.
- The unlock bar keeps counting across runs (it is discovery, not the game).

## Acceptance

- Start card appears in the cam view; Start begins a 60.0s countdown shown as
  `m:ss`; at 0 the run ends automatically.
- 15/15 ends early and the result shows the remaining time.
- Loading overlay (cat theme) appears between the run and the results page.
- Name entry saves to the leaderboard, survives reload, and renders sorted.
- No console errors; mobile and reduced-motion respected.
