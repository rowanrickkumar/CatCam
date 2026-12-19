/* Post-run flow for the 60-second game:
     finish -> themed loading animation -> (all 15 found) name page -> global leaderboard
                                        -> (time up / stopped) retry page

   The leaderboard is global, ranked by SECONDS TO FINISH (lower is better).
   There is no server of our own, so the whole board lives in ONE object on
   restful-api.dev's public object store: read it with GET, append the new
   entry and PUT it back. (Its list endpoint does not include user-created
   objects, which is why a single shared object is used rather than one per
   score.) If the service is unreachable the page falls back to scores kept on
   this device and says so. To move to your own backend (e.g. a Cloudflare
   Worker), keep `fetchScores` / `submitScore` signatures and change `boardUrl`. */

export const API = "https://api.restful-api.dev/objects";
export const BOARD_ID = "ff808181a2289a8e01a28a5b7a125ed9"; // memecam-board
export const SCORE_TAG = "memecam-board"; // tag kept (shared board predates the CatCam rename)
export const LOCAL_KEY = "mch.localScores";
export const MAX_NAME = 16;
export const TOP_N = 50;
const API_TIMEOUT_MS = 7000;

/* ------------------------------------------------------------------ avatars */

export const AVATARS = ["🐱", "😺", "😸", "😻", "😼", "😽", "🐈", "🐾"];

export function avatarIndex(value, name = "") {
  if (Number.isInteger(value) && value >= 0 && value < AVATARS.length) return value;
  let hash = 0;
  const text = String(name || "");
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return hash % AVATARS.length;
}

function avatarNode(index, className = "avatar") {
  const i = avatarIndex(index);
  const node = el("span", `${className} avatar-${i}`, AVATARS[i]);
  node.setAttribute("aria-hidden", "true");
  return node;
}

/* ------------------------------------------------------------------ helpers */

export function sanitizeName(raw) {
  const cleaned = String(raw == null ? "" : raw)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME);
  return cleaned;
}

export function formatSeconds(value) {
  const s = Number.isFinite(value) ? Math.max(0, value) : 0;
  return `${s.toFixed(1)}s`;
}

export function secondsToFinish(run) {
  const ms = run && Number.isFinite(run.elapsedMs) ? run.elapsedMs : 0;
  return Math.round(Math.max(0, ms) / 100) / 10;
}

function uid() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Accept a score only if it looks like a real 15/15 finish inside the 60s run. */
export function isPlausibleScore(seconds) {
  return Number.isFinite(seconds) && seconds >= 0.1 && seconds <= 61;
}

export function sortEntries(entries) {
  return [...entries].sort((a, b) => a.seconds - b.seconds || a.at - b.at || a.name.localeCompare(b.name));
}

export function localEntries() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e) =>
          e &&
          typeof e.id === "string" &&
          typeof e.name === "string" &&
          e.name.length > 0 &&
          isPlausibleScore(e.seconds),
      )
      .map((e) => ({ ...e, avatar: avatarIndex(e.avatar, e.name) }));
  } catch {
    return [];
  }
}

export function saveLocalEntry(entry) {
  const list = [entry, ...localEntries().filter((e) => e.id !== entry.id)];
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, TOP_N * 2)));
  } catch {
    /* private mode: keep going online-only */
  }
}

/* ---------------------------------------------------------------------- API */

const controllerTimeout = () => (typeof AbortController === "function" ? new AbortController() : null);

async function request(url, init) {
  const ctl = controllerTimeout();
  const timer = ctl ? setTimeout(() => ctl.abort(), API_TIMEOUT_MS) : null;
  try {
    const res = await fetch(url, {
      ...init,
      ...(ctl ? { signal: ctl.signal } : {}),
      headers: { Accept: "application/json", ...(init && init.headers) },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function boardUrl() {
  return `${API}/${BOARD_ID}`;
}

/** Validate one stored entry from the shared board (or a local copy). */
function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = sanitizeName(raw.name ?? raw.n);
  const seconds = typeof raw.seconds === "number" ? raw.seconds : raw.s;
  if (!name || !isPlausibleScore(seconds)) return null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `legacy-${name}-${seconds}`,
    name,
    seconds: Math.round(seconds * 10) / 10,
    at: Number.isFinite(raw.at) ? raw.at : 0,
    avatar: avatarIndex(raw.avatar, name),
  };
}

function readBoard(payload) {
  const raw = payload && payload.data && Array.isArray(payload.data.entries) ? payload.data.entries : null;
  if (!raw) throw new Error("unexpected payload");
  return raw.map(normalizeEntry).filter(Boolean);
}

function byFastest(a, b) {
  return a.seconds - b.seconds || a.at - b.at || a.name.localeCompare(b.name);
}

/** GET the shared board. Never throws: `{ entries, remote }`. */
export async function fetchScores() {
  try {
    const payload = await request(boardUrl(), { method: "GET" });
    const remoteEntries = readBoard(payload).sort(byFastest);
    const merged = dedupe([...remoteEntries, ...localEntries()]).sort(byFastest).slice(0, TOP_N);
    return { entries: merged, remote: true };
  } catch {
    return { entries: dedupe(localEntries()).sort(byFastest).slice(0, TOP_N), remote: false };
  }
}

function dedupe(entries) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.push(entry);
  }
  return out;
}

/** Add one score to the shared board (read, append, write). Always keeps a
    local copy; `remote` says whether the shared board accepted it. */
export async function submitScore({ name, seconds, avatar }) {
  const clean = sanitizeName(name);
  if (!clean) throw new Error("Please enter a name.");
  if (!isPlausibleScore(seconds)) throw new Error("That finish time looks off.");

  const entry = {
    id: uid(),
    name: clean,
    seconds: Math.round(seconds * 10) / 10,
    at: Date.now(),
    avatar: avatarIndex(avatar, clean),
  };
  saveLocalEntry(entry);

  let remote = false;
  try {
    const current = readBoard(await request(boardUrl(), { method: "GET" }));
    const next = dedupe([entry, ...current]).sort(byFastest).slice(0, TOP_N);
    await request(boardUrl(), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: SCORE_TAG, data: { entries: next } }),
    });
    remote = true;
  } catch {
    /* offline / rate-limited: the local copy still stands */
  }
  return { entry, remote };
}

/* ---------------------------------------------------------------- DOM bits */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

/** The animated cat that sits beside the name box. Pure CSS art (see player.css). */
function buildCat() {
  const cat = el("div", "cat");
  cat.setAttribute("aria-hidden", "true");
  const tail = el("div", "cat-tail");
  const body = el("div", "cat-body");
  const head = el("div", "cat-head");
  head.append(el("div", "cat-ear cat-ear-l"), el("div", "cat-ear cat-ear-r"));
  const face = el("div", "cat-face");
  face.append(
    el("div", "cat-eye cat-eye-l"),
    el("div", "cat-eye cat-eye-r"),
    el("div", "cat-nose"),
    el("div", "cat-mouth"),
    el("div", "cat-whisker cat-whisker-l1"),
    el("div", "cat-whisker cat-whisker-l2"),
    el("div", "cat-whisker cat-whisker-r1"),
    el("div", "cat-whisker cat-whisker-r2"),
  );
  head.append(face);
  cat.append(tail, body, el("div", "cat-paw cat-paw-l"), el("div", "cat-paw cat-paw-r"), head);
  const shadow = el("div", "cat-shadow");
  const stage = el("div", "cat-stage");
  stage.append(cat, shadow);
  return stage;
}

/* ----------------------------------------------------------- name entry page */

export function mountNamePage(host, { seconds, total, savedName, savedAvatar, onSubmit }) {
  const page = el("section", "player player-name");
  page.id = "name";

  const card = el("div", "player-card");
  card.append(buildCat());

  const panel = el("div", "player-panel");
  panel.append(
    el("p", "player-kicker", `All ${total} found`),
    el("h1", "player-title", `${formatSeconds(seconds)}`),
    el("p", "player-sub", "Put a name on that time and it goes on the leaderboard for everyone."),
  );

  const form = document.createElement("form");
  form.className = "name-form";
  form.noValidate = true;
  const label = el("label", "name-label", "Leaderboard name");
  label.htmlFor = "player-name-input";
  const input = document.createElement("input");
  input.className = "name-input";
  input.id = "player-name-input";
  input.name = "name";
  input.type = "text";
  input.maxLength = MAX_NAME;
  input.autocomplete = "nickname";
  input.placeholder = "e.g. rowan";
  input.spellcheck = false;
  if (savedName) input.value = savedName;
  const submit = el("button", "name-submit", "Join the leaderboard");
  submit.type = "submit";
  const error = el("p", "name-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const row = el("div", "name-row");
  row.append(input, submit);

  // Avatar picker: one row of cat faces; the chosen one is saved with the score.
  // Standard radiogroup keyboard behaviour: roving tabindex + arrow keys.
  let chosenAvatar = avatarIndex(savedAvatar, savedName);
  const pickLabel = el("span", "avatar-label", "Pick your cat");
  const picker = el("div", "avatar-picker");
  picker.setAttribute("role", "radiogroup");
  picker.setAttribute("aria-label", "Leaderboard avatar");
  const opts = [];
  const choose = (next, moveFocus = false) => {
    chosenAvatar = (next + AVATARS.length) % AVATARS.length;
    opts.forEach((o, j) => {
      o.setAttribute("aria-checked", String(j === chosenAvatar));
      o.tabIndex = j === chosenAvatar ? 0 : -1;
    });
    if (moveFocus) opts[chosenAvatar].focus();
  };
  AVATARS.forEach((face, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `avatar-opt avatar-${i}`;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(i === chosenAvatar));
    b.setAttribute("aria-label", `Avatar ${i + 1}: ${face}`);
    b.textContent = face;
    b.tabIndex = i === chosenAvatar ? 0 : -1;
    b.addEventListener("click", () => choose(i));
    b.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step && event.key !== "Home" && event.key !== "End") return;
      event.preventDefault();
      const next =
        event.key === "Home" ? 0 : event.key === "End" ? AVATARS.length - 1 : chosenAvatar + step;
      choose(next, true);
    });
    opts.push(b);
  });
  picker.append(...opts);
  // Error sits directly under the field, above the picker, so it is on screen
  // even on small phones.
  form.append(label, row, error, pickLabel, picker);

  let busy = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const name = sanitizeName(input.value);
    if (!name) {
      error.textContent = "Give the cat a name to shout first.";
      error.hidden = false;
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    busy = true;
    error.hidden = true;
    input.removeAttribute("aria-invalid");
    submit.disabled = true;
    submit.textContent = "Saving…";
    try {
      await onSubmit(name, chosenAvatar);
    } catch (err) {
      busy = false;
      submit.disabled = false;
      submit.textContent = "Join the leaderboard";
      error.textContent = (err && err.message) || "Could not save the score.";
      error.hidden = false;
      input.setAttribute("aria-invalid", "true");
    }
  });

  panel.append(form, el("p", "player-note", "Stored on the shared board. Nothing else is collected."));
  card.append(panel);
  page.append(card);
  return page;
}

/* ------------------------------------------------------ leaderboard page */

export function mountLeaderboardPage(host, { entries, remote, highlightId, total }) {
  const page = el("section", "leader-page");
  const head = el("div", "leader-head");
  head.append(
    el("p", "leader-kicker", "Global leaderboard"),
    el("h1", "leader-title", "Fastest to find all 15"),
    el("p", "leader-sub", "Seconds to finish the 60-second run. Lower is better."),
  );

  if (!remote) {
    head.append(el("p", "leader-note", "Can't reach the shared board right now, so this is what this device has saved."));
  }

  const board = el("ol", "leader-board");
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length) {
    board.hidden = true;
    head.append(el("p", "leader-empty", "No finished runs yet. Be the first name up here."));
  } else {
    list.forEach((entry, index) => {
      const row = el("li", `leader-row${entry.id === highlightId ? " is-you" : ""}`);
      row.append(
        el("span", "leader-rank", String(index + 1)),
        avatarNode(entry.avatar, "avatar leader-avatar"),
        el("span", "leader-name", entry.name),
        el("span", "leader-time", formatSeconds(entry.seconds)),
        el("span", "leader-total", `${total}/${total}`),
      );
      board.append(row);
    });
  }

  const actions = el("div", "leader-actions");
  const again = el("a", "leader-again", "Play again");
  again.href = "#/cat";
  const refresh = el("a", "leader-refresh", "Refresh");
  refresh.href = "#/leaderboard";
  actions.append(again, refresh);

  page.append(head, board, actions);
  return page;
}

/* ------------------------------------------------------------ miss / retry */

export function mountMissPage(host, { found, total, reason }) {
  const page = el("section", "leader-page leader-miss");
  const head = el("div", "leader-head");
  const topping = reason === "stopped" ? "Run stopped" : "Time's up";
  head.append(
    el("p", "leader-kicker", topping),
    el("h1", "leader-title", `${found} / ${total}`),
    el("p", "leader-sub", "You need all 15 inside 60 seconds to get on the leaderboard. Shake it off and go again."),
  );
  const actions = el("div", "leader-actions");
  const again = el("a", "leader-again", "Try again");
  again.href = "#/cat";
  const board = el("a", "leader-refresh", "See the leaderboard");
  board.href = "#/leaderboard";
  actions.append(again, board);
  page.append(head, actions);
  return page;
}
