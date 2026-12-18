// 60-second game mode: start card, countdown HUD, loading screen and the
// results leaderboard.
//
// GAME.md is the contract: game.css owns every size, colour and animation; this
// module owns structure, state and the clock. It imports nothing, writes no
// globals, and touches the document only inside its exported functions, so it
// can be imported in Node (and node --check'd).
//
// The countdown is deadline-based: one 200 ms interval compares
// performance.now() with endsAt, so a slow frame or a backgrounded tab can never
// make the clock drift. finish() is the single exit door and runs once.

const TICK_MS = 200;
const DEFAULT_TOTAL = 15;
const DEFAULT_SECONDS = 60;
const MAX_SCORES = 20;
const MAX_NAME = 16;
const DEFAULT_STORAGE_KEY = "mch.scores";
const DEFAULT_LOADING = "Counting your faces…";
const DEFAULT_LOADING_MS = 1600;
const LOADING_TITLE = "One moment…";
const START_COPY = "Every gesture in the pack before the clock runs out.";
const EMPTY_BOARD = "No scores yet: be the first.";

// The overlay currently on screen (showLoading owns at most one at a time).
let loading = null;

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function finite(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// "1:00", "0:47", "0:07". Ceiling keeps the first shown second at 1:00 and
// means the clock only reads 0:00 when the run is really over.
function formatClock(ms) {
  const seconds = Math.max(0, Math.ceil(finite(ms, 0) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ game */

/**
 * Mount the start card + HUD inside the camera pane.
 *
 * @param {HTMLElement} host
 * @param {object} options
 * @param {number} [options.total=15]
 * @param {number} [options.seconds=60]
 * @param {() => void} [options.onStart]
 * @param {(result: {reason: "time"|"all"|"stopped", found: number, remainingMs: number, elapsedMs: number}) => void} [options.onFinish]
 * @param {(state: {remainingMs: number, found: number}) => void} [options.onTick]
 * @returns {{ start: () => void, stop: () => void, setFound: (n: number) => void, destroy: () => void, readonly running: boolean, readonly remainingMs: number }}
 */
export function mountGame(host, options) {
  if (!host || typeof host.appendChild !== "function") {
    throw new TypeError("mountGame(host, options): host must be a DOM element");
  }

  const opts = options && typeof options === "object" ? options : {};
  const total =
    Number.isFinite(opts.total) && opts.total > 0
      ? Math.floor(opts.total)
      : DEFAULT_TOTAL;
  const seconds =
    Number.isFinite(opts.seconds) && opts.seconds > 0
      ? opts.seconds
      : DEFAULT_SECONDS;
  const totalMs = seconds * 1000;
  const onStart = typeof opts.onStart === "function" ? opts.onStart : null;
  const onFinish = typeof opts.onFinish === "function" ? opts.onFinish : null;
  const onTick = typeof opts.onTick === "function" ? opts.onTick : null;

  let found = 0;
  let running = false;
  let finished = false;
  let destroyed = false;
  let endsAt = 0;
  let remaining = totalMs; // final/frozen value while stopped
  let timer = 0;

  // ---------------------------------------------------------- start card

  const startCard = make("div", "game-start");
  startCard.appendChild(make("p", "game-start-kicker", `${seconds} second run`));
  startCard.appendChild(
    make("h2", "game-start-title", `Find all ${total} gestures`)
  );
  startCard.appendChild(make("p", "game-start-copy", START_COPY));

  const startBtn = make("button", "game-start-btn", "Start the run");
  startBtn.setAttribute("type", "button");
  startBtn.addEventListener("click", () => start());
  startCard.appendChild(startBtn);

  // ------------------------------------------------------------------ HUD

  const hud = make("div", "game-hud");
  hud.hidden = true;

  const clock = make("span", "game-clock", formatClock(totalMs));
  const count = make("span", "game-count");
  const countNum = document.createTextNode(`0 `);
  count.appendChild(countNum);
  count.appendChild(make("span", "game-count-total", `/ ${total}`));

  const stopBtn = make("button", "game-stop", "Stop");
  stopBtn.setAttribute("type", "button");
  stopBtn.addEventListener("click", () => stop());

  hud.appendChild(clock);
  hud.appendChild(count);
  hud.appendChild(stopBtn);

  host.appendChild(startCard);
  host.appendChild(hud);

  // -------------------------------------------------------------- painting

  function paintClock(ms) {
    clock.textContent = formatClock(ms);
  }

  function paintFound() {
    countNum.nodeValue = `${found} `;
  }

  function currentRemaining() {
    return running ? Math.max(0, endsAt - performance.now()) : remaining;
  }

  function emitTick() {
    if (!onTick) return;
    onTick({ remainingMs: currentRemaining(), found });
  }

  // ---------------------------------------------------------------- clock

  function start() {
    if (destroyed || running || finished) return;
    running = true;
    endsAt = performance.now() + totalMs;
    remaining = totalMs;

    startCard.hidden = true;
    hud.hidden = false;
    paintClock(remaining);
    paintFound();

    if (onStart) onStart();
    emitTick();
    timer = setInterval(tick, TICK_MS);
  }

  function tick() {
    if (!running) return;
    remaining = Math.max(0, endsAt - performance.now());
    paintClock(remaining);
    emitTick();
    if (remaining <= 0) finish("time");
  }

  // The one place a run ends. Later calls (a second setFound, an interval that
  // was already queued, stop()) are ignored.
  function finish(reason) {
    if (finished) return;

    // Freeze the clock at the exact moment the run ended, not at the last
    // 200 ms tick.
    if (running && reason !== "time") {
      remaining = Math.max(0, endsAt - performance.now());
    }
    remaining = clamp(remaining, 0, totalMs);

    finished = true;
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = 0;
    }

    paintClock(remaining);
    if (onFinish) {
      onFinish({
        reason,
        found,
        remainingMs: remaining,
        elapsedMs: Math.max(0, totalMs - remaining),
      });
    }
  }

  function stop() {
    if (destroyed || !running || finished) return;
    finish("stopped");
  }

  function setFound(next) {
    if (destroyed || finished) return; // the HUD freezes with the run
    const value = Number(next);
    if (!Number.isFinite(value)) return;

    found = clamp(Math.round(value), 0, total);
    paintFound();

    // Before Start the HUD is hidden and nothing ends; the app is expected to
    // only feed finds during a run, but updating the number is harmless.
    if (!running) return;

    emitTick();
    if (found >= total) finish("all");
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = 0;
    }
    if (startCard.parentNode) startCard.parentNode.removeChild(startCard);
    if (hud.parentNode) hud.parentNode.removeChild(hud);
  }

  return {
    start,
    stop,
    setFound,
    destroy,
    get running() {
      return running;
    },
    get remainingMs() {
      return currentRemaining();
    },
  };
}

/* --------------------------------------------------------------- loading */

function dismissLoading() {
  if (!loading) return;
  const current = loading;
  loading = null;
  if (current.timer) clearTimeout(current.timer);
  if (current.node.parentNode) current.node.parentNode.removeChild(current.node);
  current.resolve();
}

/**
 * Full-screen cat-themed loading overlay. `host` is accepted for parity with
 * the other mount functions but the overlay always lives on document.body.
 * Must not (and does not) block the hash change that follows it.
 *
 * @param {HTMLElement} [host] unused
 * @param {{ message?: string, ms?: number }} [options]
 * @returns {Promise<void>} resolves once the overlay has been removed
 */
export function showLoading(host, options) {
  void host;
  const opts = options && typeof options === "object" ? options : {};
  const message =
    typeof opts.message === "string" && opts.message.trim()
      ? opts.message
      : DEFAULT_LOADING;
  const ms = finite(opts.ms, DEFAULT_LOADING_MS);

  if (typeof document === "undefined" || !document.body) return Promise.resolve();

  // Latest wins: an older overlay is removed and its promise released so a
  // caller awaiting it is never stranded.
  dismissLoading();

  const overlay = make("div", "game-loading");
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");

  const cat = make("div", "game-loading-cat", "🐈");
  cat.setAttribute("aria-hidden", "true"); // decorative, not announced
  overlay.appendChild(cat);
  overlay.appendChild(make("p", "game-loading-title", LOADING_TITLE));
  overlay.appendChild(make("p", "game-loading-copy", message));

  const bar = make("div", "game-loading-bar");
  bar.appendChild(make("span"));
  overlay.appendChild(bar);

  document.body.appendChild(overlay);

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!loading || loading.node !== overlay) return;
      loading = null;
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      resolve();
    }, Math.max(0, ms));

    loading = { node: overlay, timer, resolve };
  });
}

/* --------------------------------------------------------------- results */

const byScore = (a, b) =>
  b.found - a.found || b.remainingMs - a.remainingMs || a.at - b.at;

function cleanEntry(value, total) {
  if (!value || typeof value !== "object") return null;
  const name = typeof value.name === "string" ? value.name.trim().slice(0, MAX_NAME) : "";
  if (!name) return null;
  return {
    name,
    found: clamp(Math.round(finite(value.found, 0)), 0, total),
    remainingMs: Math.max(0, Math.round(finite(value.remainingMs, 0))),
    at: Math.max(0, finite(value.at, 0)),
  };
}

function readScores(storageKey, total) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { entries: [], ok: true };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { entries: [], ok: true };
    const entries = parsed
      .map((entry) => cleanEntry(entry, total))
      .filter(Boolean)
      .sort(byScore)
      .slice(0, MAX_SCORES);
    return { entries, ok: true };
  } catch {
    return { entries: [], ok: false };
  }
}

function writeScores(storageKey, entries) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

/**
 * Render the results page and its leaderboard.
 *
 * @param {HTMLElement} host
 * @param {object} options
 * @param {number} options.found
 * @param {number} options.total
 * @param {number} options.remainingMs
 * @param {number} options.elapsedMs
 * @param {string} [options.storageKey]
 * @param {number} [options.now]
 * @returns {HTMLElement} the `.game-results` section
 */
export function mountResults(host, options) {
  const opts = options && typeof options === "object" ? options : {};
  const total =
    Number.isFinite(opts.total) && opts.total > 0
      ? Math.floor(opts.total)
      : DEFAULT_TOTAL;
  const found = clamp(Math.round(finite(opts.found, 0)), 0, total);
  const remainingMs = Math.max(0, finite(opts.remainingMs, 0));
  const elapsedMs = Math.max(0, finite(opts.elapsedMs, 0));
  const storageKey =
    typeof opts.storageKey === "string" && opts.storageKey
      ? opts.storageKey
      : DEFAULT_STORAGE_KEY;
  const now = finite(opts.now, Date.now());
  const runSeconds = Math.max(0, Math.round((remainingMs + elapsedMs) / 1000));

  const section = make("section", "game-results");
  section.appendChild(make("p", "game-results-kicker", "Run complete"));
  section.appendChild(
    make("h1", "game-results-title", `${found} / ${total} in ${runSeconds}s`)
  );
  section.appendChild(
    make(
      "p",
      "game-results-score",
      `${formatClock(remainingMs)} left · ${formatClock(elapsedMs)} taken`
    )
  );

  // ----------------------------------------------------------- name form

  const form = make("form", "game-name-form");

  const label = make("label", "game-name-label", "Leaderboard name");
  label.setAttribute("for", "game-name");

  const input = make("input", "game-name-input");
  input.setAttribute("id", "game-name");
  input.setAttribute("maxlength", String(MAX_NAME));
  input.setAttribute("autocomplete", "off");
  input.setAttribute("required", "");

  const saveBtn = make("button", "game-name-save", "Save score");
  saveBtn.setAttribute("type", "submit");

  form.appendChild(label);
  form.appendChild(input);
  form.appendChild(saveBtn);
  section.appendChild(form);

  // Shown only when storage is unavailable or a save failed.
  const note = make("p", "game-results-note");
  note.hidden = true;
  section.appendChild(note);

  // -------------------------------------------------------------- board

  const board = make("ol", "game-board");
  const empty = make("p", "game-board-empty", EMPTY_BOARD);
  empty.hidden = true;
  section.appendChild(board);
  section.appendChild(empty);

  const again = make("a", "game-again", "Play again");
  again.setAttribute("href", "#/cat");
  section.appendChild(again);

  const loaded = readScores(storageKey, total);
  let entries = loaded.entries;
  let savedEntry = null;
  let saved = false;

  if (!loaded.ok) {
    note.textContent = "Scores can't be loaded in this browser.";
    note.hidden = false;
  } else {
    // A returning visitor sees the board; the current run is not on it until
    // they save a name, exactly like every other score.
    empty.hidden = entries.length > 0;
  }

  function renderBoard() {
    while (board.firstChild) board.removeChild(board.firstChild);
    entries.forEach((entry, index) => {
      const row = make(
        "li",
        entry === savedEntry ? "game-board-row is-you" : "game-board-row"
      );
      // Names are user data: textContent only.
      row.appendChild(make("span", "game-board-rank", String(index + 1)));
      row.appendChild(make("span", "game-board-name", entry.name));
      row.appendChild(
        make("span", "game-board-score", `${entry.found}/${total}`)
      );
      row.appendChild(
        make("span", "game-board-time", `${formatClock(entry.remainingMs)} left`)
      );
      board.appendChild(row);
    });
    empty.hidden = entries.length > 0;
  }

  function onSubmit(event) {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (saved) return;

    // `required` covers the normal path; trimming covers a submit dispatched
    // without browser validation.
    const name = input.value.trim().replace(/\s+/g, " ").slice(0, MAX_NAME);
    if (!name) {
      if (typeof input.focus === "function") input.focus();
      return;
    }

    const entry = { name, found, remainingMs, at: now };
    savedEntry = entry;
    entries = [...entries, entry].sort(byScore).slice(0, MAX_SCORES);
    saved = true;

    renderBoard();

    const stored = writeScores(storageKey, entries);
    if (!stored) {
      note.textContent = "Could not save locally";
      note.hidden = false;
    } else {
      note.hidden = true;
    }

    // The form is done either way: the run is saved in memory and on screen.
    input.disabled = true;
    saveBtn.disabled = true;
    saveBtn.textContent = "Saved";
  }

  form.addEventListener("submit", onSubmit);
  renderBoard();

  if (host && typeof host.appendChild === "function") host.appendChild(section);
  return section;
}
