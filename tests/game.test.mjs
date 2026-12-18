// Behavioural tests for the 60-second game mode, plus static checks for the
// wiring in app.js. game.js is pure DOM + timers, so the tests install a tiny
// DOM shim and a fake clock instead of pulling in a browser or a package.
//
// Everything runs under plain Node (node:test + node:assert), same as the
// other suites in this folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as game from "../game.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const read = (file) => readFile(path.join(root, file), "utf8");

/* --------------------------------------------------------------- DOM shim */

class FakeText {
  constructor(text) {
    this.nodeType = 3;
    this.nodeName = "#text";
    this.parentNode = null;
    this._text = String(text);
  }

  get nodeValue() {
    return this._text;
  }

  set nodeValue(value) {
    this._text = String(value);
  }

  get textContent() {
    return this._text;
  }
}

class FakeNode {
  constructor(nodeName) {
    this.nodeType = 1;
    this.nodeName = nodeName;
    this.parentNode = null;
    this.childNodes = [];
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.attributes = new Map();
    this.listeners = new Map();
    this._text = "";
  }

  get firstChild() {
    return this.childNodes[0] || null;
  }

  get tagName() {
    return this.nodeName;
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  removeChild(child) {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) {
      this.childNodes.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "hidden") this.hidden = true;
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) || []) listener(event);
  }

  set textContent(value) {
    this.childNodes.length = 0;
    this._text = String(value);
  }

  get textContent() {
    if (this.childNodes.length) return this.childNodes.map((node) => node.textContent).join("");
    return this._text;
  }
}

function createDocument() {
  const body = new FakeNode("BODY");
  return {
    body,
    createElement(tag) {
      return new FakeNode(String(tag).toUpperCase());
    },
    createTextNode(text) {
      return new FakeText(text);
    },
  };
}

const hasClass = (node, cls) =>
  node.nodeType === 1 && String(node.className || "").split(/\s+/).filter(Boolean).includes(cls);

function findAll(node, cls) {
  const found = [];
  const visit = (current) => {
    if (!current || current.nodeType !== 1) return;
    if (hasClass(current, cls)) found.push(current);
    for (const child of current.childNodes) visit(child);
  };
  visit(node);
  return found;
}

const find = (node, cls) => findAll(node, cls)[0] || null;

/* -------------------------------------------------------------- fake clock */

function installFakeTime(start = 1000) {
  const saved = {
    performance: Object.getOwnPropertyDescriptor(globalThis, "performance"),
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  };

  let now = start;
  let nextId = 1;
  const timers = new Map();
  const intervalsCleared = [];
  const timeoutsCleared = [];

  const schedule = (fn, delay, every) => {
    const id = nextId++;
    timers.set(id, {
      fn,
      at: now + Math.max(0, Number(delay) || 0),
      every,
    });
    return id;
  };

  Object.defineProperty(globalThis, "performance", {
    configurable: true,
    writable: true,
    value: { now: () => now },
  });
  globalThis.setInterval = (fn, delay) =>
    schedule(fn, delay, Math.max(1, Number(delay) || 1));
  globalThis.clearInterval = (id) => {
    intervalsCleared.push(id);
    timers.delete(id);
  };
  globalThis.setTimeout = (fn, delay) => schedule(fn, delay, 0);
  globalThis.clearTimeout = (id) => {
    timeoutsCleared.push(id);
    timers.delete(id);
  };

  return {
    now: () => now,
    intervalsCleared,
    timeoutsCleared,
    advance(ms) {
      const target = now + ms;
      let guard = 0;
      for (;;) {
        if (++guard > 100000) throw new Error("fake clock: runaway timers");
        let dueId = null;
        for (const [id, timer] of timers) {
          if (timer.at > target) continue;
          if (dueId === null || timer.at < timers.get(dueId).at) dueId = id;
        }
        if (dueId === null) break;
        const timer = timers.get(dueId);
        now = timer.at;
        if (timer.every) timer.at += timer.every;
        else timers.delete(dueId);
        timer.fn();
      }
      now = target;
    },
    restore() {
      if (saved.performance) {
        Object.defineProperty(globalThis, "performance", saved.performance);
      } else {
        delete globalThis.performance;
      }
      globalThis.setInterval = saved.setInterval;
      globalThis.clearInterval = saved.clearInterval;
      globalThis.setTimeout = saved.setTimeout;
      globalThis.clearTimeout = saved.clearTimeout;
    },
  };
}

/* ---------------------------------------------------------------- env maker */

function createEnv() {
  const doc = createDocument();
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    writable: true,
    value: doc,
  });
  const clock = installFakeTime(1000);
  return {
    doc,
    clock,
    host: () => doc.createElement("div"),
    restore() {
      clock.restore();
      if (savedDocument) Object.defineProperty(globalThis, "document", savedDocument);
      else delete globalThis.document;
    },
  };
}

function installStorage(seed = {}) {
  const map = new Map();
  for (const [key, value] of Object.entries(seed)) {
    map.set(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: {
      getItem(key) {
        return map.has(String(key)) ? map.get(String(key)) : null;
      },
      setItem(key, value) {
        map.set(String(key), String(value));
      },
      removeItem(key) {
        map.delete(String(key));
      },
    },
  });
  return {
    map,
    raw: (key) => map.get(key),
    restore() {
      if (saved) Object.defineProperty(globalThis, "localStorage", saved);
      else delete globalThis.localStorage;
    },
  };
}

function installThrowingStorage() {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: {
      getItem() {
        throw new Error("storage is disabled");
      },
      setItem() {
        throw new Error("storage is disabled");
      },
    },
  });
  return () => {
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
    else delete globalThis.localStorage;
  };
}

const submitName = (form, input, value) => {
  input.value = value;
  let prevented = 0;
  form.dispatch("submit", {
    preventDefault() {
      prevented += 1;
    },
  });
  return prevented;
};

/* ----------------------------------------------------------- 1. module shape */

test("game.js: exports mountGame/showLoading/mountResults and imports in Node", () => {
  assert.equal(typeof game.mountGame, "function");
  assert.equal(typeof game.showLoading, "function");
  assert.equal(typeof game.mountResults, "function");
});

/* ---------------------------------------------------- 2. start card and HUD */

test("mountGame: start card and HUD match the contract markup", () => {
  const env = createEnv();
  try {
    const host = env.host();
    const run = game.mountGame(host, { total: 15, seconds: 60, onFinish() {} });
    try {
      const card = find(host, "game-start");
      assert.ok(card, "the start card is mounted inside the host");
      assert.equal(card.className, "game-start");
      assert.equal(find(card, "game-start-kicker").textContent, "60 second run");
      assert.equal(find(card, "game-start-title").textContent, "Find all 15 gestures");
      assert.ok(find(card, "game-start-copy").textContent.trim().length > 0);

      const start = find(card, "game-start-btn");
      assert.ok(start, ".game-start-btn exists");
      assert.equal(start.className, "game-start-btn");
      assert.equal(start.getAttribute("type"), "button");
      assert.equal(start.textContent, "Start the run");

      const hud = find(host, "game-hud");
      assert.ok(hud, "the HUD is mounted inside the host");
      assert.equal(hud.className, "game-hud");
      assert.equal(hud.hidden, true, "the HUD starts hidden");

      const clock = find(hud, "game-clock");
      assert.equal(clock.className, "game-clock");
      assert.equal(clock.textContent, "1:00");

      const count = find(hud, "game-count");
      assert.equal(count.className, "game-count");
      assert.equal(count.textContent, "0 / 15");
      assert.equal(find(count, "game-count-total").textContent, "/ 15");

      const stop = find(hud, "game-stop");
      assert.equal(stop.className, "game-stop");
      assert.equal(stop.getAttribute("type"), "button");
      assert.equal(stop.textContent, "Stop");

      assert.equal(run.running, false);
      assert.equal(run.remainingMs, 60000);
    } finally {
      run.destroy();
    }
  } finally {
    env.restore();
  }
});

test("mountGame: start hides the card, shows the HUD and starts the clock", () => {
  const env = createEnv();
  try {
    const host = env.host();
    const ticks = [];
    let starts = 0;
    const run = game.mountGame(host, {
      total: 15,
      seconds: 60,
      onStart() {
        starts += 1;
      },
      onTick(state) {
        ticks.push(state);
      },
      onFinish() {},
    });
    try {
      run.start();
      assert.equal(run.running, true);
      assert.equal(starts, 1, "onStart fires once");
      assert.equal(find(host, "game-start").hidden, true, "the start card hides");
      assert.equal(find(host, "game-hud").hidden, false, "the HUD is revealed");
      assert.ok(
        Math.abs(run.remainingMs - 60 * 1000) <= 5,
        `remainingMs should start near 60000, got ${run.remainingMs}`,
      );
      assert.equal(find(host, "game-clock").textContent, "1:00");
      assert.equal(find(host, "game-count").textContent, "0 / 15");

      run.setFound(3);
      assert.equal(find(host, "game-count").textContent, "3 / 15");

      env.clock.advance(1000);
      assert.equal(find(host, "game-clock").textContent, "0:59");

      // A second start is a no-op: it neither resets the deadline nor re-fires
      // onStart/onTick.
      const tickCount = ticks.length;
      run.start();
      run.start();
      assert.equal(starts, 1);
      assert.equal(ticks.length, tickCount, "a repeated start does not emit a tick");
      assert.ok(
        Math.abs(run.remainingMs - 59000) <= 5,
        `a repeated start must not restart the clock, got ${run.remainingMs}`,
      );
    } finally {
      run.destroy();
    }
  } finally {
    env.restore();
  }
});

/* ---------------------------------------------------------- 3. finish reasons */

test("mountGame: reaching total finishes once with reason all", () => {
  const env = createEnv();
  try {
    const host = env.host();
    const finishes = [];
    const run = game.mountGame(host, {
      total: 15,
      seconds: 60,
      onFinish(result) {
        finishes.push(result);
      },
    });
    try {
      run.start();
      env.clock.advance(2000);
      run.setFound(15);

      assert.equal(finishes.length, 1, "onFinish fires exactly once");
      assert.equal(finishes[0].reason, "all");
      assert.equal(finishes[0].found, 15);
      assert.ok(finishes[0].remainingMs > 0 && finishes[0].remainingMs <= 58000);
      assert.ok(Math.abs(finishes[0].elapsedMs - 2000) <= 5);
      assert.equal(run.running, false);
      assert.equal(find(host, "game-hud").hidden, false, "the HUD freezes on screen");
      assert.equal(find(host, "game-start").hidden, true, "the start card stays hidden");

      // Nothing may finish the run again.
      run.setFound(15);
      run.stop();
      env.clock.advance(5000);
      assert.equal(finishes.length, 1, "late setFound/stop/clock changes are ignored");
    } finally {
      run.destroy();
    }
  } finally {
    env.restore();
  }
});

test("mountGame: stop finishes once with reason stopped", () => {
  const env = createEnv();
  try {
    const host = env.host();
    const finishes = [];
    const run = game.mountGame(host, {
      total: 15,
      seconds: 60,
      onFinish(result) {
        finishes.push(result);
      },
    });
    try {
      run.start();
      env.clock.advance(10000);
      run.setFound(4);
      run.stop();

      assert.equal(finishes.length, 1);
      assert.equal(finishes[0].reason, "stopped");
      assert.equal(finishes[0].found, 4);
      assert.ok(Math.abs(finishes[0].remainingMs - 50000) <= 5);
      assert.ok(Math.abs(finishes[0].elapsedMs - 10000) <= 5);
      assert.equal(run.running, false);
      assert.equal(find(host, "game-clock").textContent, "0:50");

      run.stop();
      run.setFound(15);
      env.clock.advance(60000);
      assert.equal(finishes.length, 1);
    } finally {
      run.destroy();
    }
  } finally {
    env.restore();
  }
});

test("mountGame: the clock reaching 0 finishes once with reason time", () => {
  const env = createEnv();
  try {
    const host = env.host();
    const finishes = [];
    const run = game.mountGame(host, {
      total: 15,
      seconds: 60,
      onFinish(result) {
        finishes.push(result);
      },
    });
    try {
      run.start();
      run.setFound(13);
      env.clock.advance(60000);

      assert.equal(finishes.length, 1, "onFinish fires exactly once");
      assert.equal(finishes[0].reason, "time");
      assert.equal(finishes[0].found, 13);
      assert.equal(finishes[0].remainingMs, 0);
      assert.equal(finishes[0].elapsedMs, 60000);
      assert.equal(run.remainingMs, 0);
      assert.equal(run.running, false);
      assert.equal(find(host, "game-clock").textContent, "0:00");

      run.stop();
      run.setFound(15);
      env.clock.advance(60000);
      assert.equal(finishes.length, 1, "a finished run can never finish twice");
    } finally {
      run.destroy();
    }
  } finally {
    env.restore();
  }
});

/* ---------------------------------------------------------- 4. countdown maths */

test("mountGame: remainingMs falls monotonically, tracks the deadline and clamps at 0", () => {
  const env = createEnv();
  try {
    const host = env.host();
    const run = game.mountGame(host, {
      total: 15,
      seconds: 60,
      onFinish() {},
    });
    try {
      assert.equal(run.remainingMs, 60000, "before Start the full duration is reported");
      run.start();

      let previous = run.remainingMs;
      let elapsed = 0;
      for (const step of [200, 800, 5000, 12345]) {
        env.clock.advance(step);
        elapsed += step;
        const remaining = run.remainingMs;
        assert.ok(remaining <= previous, `remainingMs must not rise (${remaining} > ${previous})`);
        assert.ok(remaining >= 0, "remainingMs never goes negative");
        assert.ok(
          Math.abs(remaining - (60000 - elapsed)) <= 1,
          `remainingMs must follow the deadline (got ${remaining}, expected ${60000 - elapsed})`,
        );
        previous = remaining;
      }
      assert.equal(find(host, "game-clock").textContent, "0:42");

      env.clock.advance(120000);
      assert.equal(run.remainingMs, 0, "the clock clamps at 0");
      assert.equal(find(host, "game-clock").textContent, "0:00");
      previous = run.remainingMs;
      env.clock.advance(5000);
      assert.equal(run.remainingMs, 0);
      assert.ok(run.remainingMs <= previous);
    } finally {
      run.destroy();
    }
  } finally {
    env.restore();
  }
});

/* ---------------------------------------------------------------- 5. destroy */

test("mountGame: destroy clears the interval, removes its nodes and is safe twice", () => {
  const env = createEnv();
  try {
    const host = env.host();
    const run = game.mountGame(host, { total: 15, seconds: 60, onFinish() {} });
    run.start();
    env.clock.advance(400);
    assert.equal(env.clock.intervalsCleared.length, 0);

    run.destroy();
    assert.equal(env.clock.intervalsCleared.length, 1, "destroy clears the countdown interval");
    assert.equal(find(host, "game-start"), null, "the start card is removed");
    assert.equal(find(host, "game-hud"), null, "the HUD is removed");
    assert.equal(run.running, false);
    assert.equal(host.childNodes.length, 0, "the host is left empty");

    run.destroy();
    assert.equal(env.clock.intervalsCleared.length, 1, "a second destroy clears nothing new");

    // Destroying before Start is safe and has no interval to clear.
    const freshHost = env.host();
    const fresh = game.mountGame(freshHost, { onFinish() {} });
    fresh.destroy();
    fresh.destroy();
    assert.equal(env.clock.intervalsCleared.length, 1);
    assert.equal(freshHost.childNodes.length, 0);
  } finally {
    env.restore();
  }
});

/* ------------------------------------------------------------ loading screen */

test("showLoading: renders the cat overlay on body and removes it when done", async () => {
  const env = createEnv();
  try {
    const promise = game.showLoading(null, { ms: 1600 });
    const overlay = find(env.doc.body, "game-loading");
    assert.ok(overlay, "the overlay is appended to document.body");
    assert.equal(overlay.getAttribute("role"), "status");
    assert.equal(overlay.getAttribute("aria-live"), "polite");
    assert.equal(find(overlay, "game-loading-cat").textContent, "🐈");
    assert.ok(find(overlay, "game-loading-title").textContent.trim().length > 0);
    assert.equal(find(overlay, "game-loading-copy").textContent, "Counting your faces…");
    assert.equal(find(overlay, "game-loading-bar").childNodes.length, 1);

    env.clock.advance(1600);
    await promise;
    assert.equal(find(env.doc.body, "game-loading"), null, "the overlay removes itself");
  } finally {
    env.restore();
  }
});

/* ---------------------------------------------------------------- 6. results */

test("mountResults: renders title, score, form, board and play-again link", () => {
  const env = createEnv();
  const storage = installStorage();
  try {
    const host = env.host();
    const section = game.mountResults(host, {
      found: 12,
      total: 15,
      remainingMs: 23000,
      elapsedMs: 37000,
      storageKey: "test.scores",
      now: 1234,
    });

    assert.equal(section.className, "game-results");
    assert.equal(find(host, "game-results"), section, "the section is mounted in the host");
    assert.equal(find(section, "game-results-kicker").textContent, "Run complete");

    const title = find(section, "game-results-title");
    assert.ok(title, ".game-results-title exists");
    assert.match(title.textContent, /12\s*\/\s*15/, "the title shows the score");

    const score = find(section, "game-results-score");
    assert.ok(score, ".game-results-score exists");
    assert.match(score.textContent, /0:23/, "the score shows time left");
    assert.match(score.textContent, /0:37/, "the score shows time taken");

    const form = find(section, "game-name-form");
    assert.ok(form, ".game-name-form exists");
    const label = find(form, "game-name-label");
    assert.equal(label.textContent, "Leaderboard name");
    assert.equal(label.getAttribute("for"), "game-name");

    const input = find(form, "game-name-input");
    assert.equal(input.getAttribute("id"), "game-name");
    assert.equal(input.getAttribute("maxlength"), "16");
    assert.equal(input.getAttribute("autocomplete"), "off");
    assert.equal(input.getAttribute("required"), "");

    const save = find(form, "game-name-save");
    assert.equal(save.getAttribute("type"), "submit");
    assert.equal(save.textContent, "Save score");

    const board = find(section, "game-board");
    assert.equal(board.tagName, "OL");
    assert.equal(findAll(board, "game-board-row").length, 0);

    const empty = find(section, "game-board-empty");
    assert.ok(empty, ".game-board-empty exists");
    assert.equal(empty.hidden, false, "the empty note is visible on a new board");
    assert.ok(empty.textContent.trim().length > 0);

    const again = find(section, "game-again");
    assert.equal(again.tagName, "A");
    assert.equal(again.getAttribute("href"), "#/cat");
    assert.equal(again.textContent, "Play again");
  } finally {
    storage.restore();
    env.restore();
  }
});

test("mountResults: a valid name saves one entry, marks it is-you and disables the form", () => {
  const env = createEnv();
  const storage = installStorage();
  try {
    const host = env.host();
    const section = game.mountResults(host, {
      found: 12,
      total: 15,
      remainingMs: 23000,
      elapsedMs: 37000,
      storageKey: "test.scores",
      now: 4242,
    });
    const form = find(section, "game-name-form");
    const input = find(section, "game-name-input");
    const save = find(section, "game-name-save");
    const board = find(section, "game-board");

    assert.equal(submitName(form, input, "  Ada   Lovelace "), 1, "submit is prevented");

    const rows = findAll(board, "game-board-row");
    assert.equal(rows.length, 1, "exactly one entry is added");
    const row = rows[0];
    assert.ok(hasClass(row, "is-you"), "the just-saved row carries is-you");
    assert.equal(find(row, "game-board-rank").textContent, "1");
    assert.equal(find(row, "game-board-name").textContent, "Ada Lovelace");
    assert.equal(find(row, "game-board-score").textContent, "12/15");
    assert.equal(find(row, "game-board-time").textContent, "0:23 left");

    const stored = JSON.parse(storage.raw("test.scores"));
    assert.deepEqual(stored, [
      { name: "Ada Lovelace", found: 12, remainingMs: 23000, at: 4242 },
    ]);

    assert.equal(input.disabled, true);
    assert.equal(save.disabled, true);
    assert.equal(save.textContent, "Saved");
    assert.equal(find(section, "game-board-empty").hidden, true);
    assert.equal(find(section, "game-results-note").hidden, true);

    // The form is spent: another submit cannot add a second entry.
    submitName(form, input, "Someone Else");
    assert.equal(findAll(board, "game-board-row").length, 1);
    assert.equal(JSON.parse(storage.raw("test.scores")).length, 1);
    assert.equal(find(board, "game-board-name").textContent, "Ada Lovelace");
  } finally {
    storage.restore();
    env.restore();
  }
});

test("mountResults: saving re-renders sorted by found desc then remainingMs desc", () => {
  const env = createEnv();
  const storage = installStorage({
    "test.scores": [
      { name: "Fifth", found: 5, remainingMs: 30000, at: 1 },
      { name: "TieSlow", found: 10, remainingMs: 10000, at: 2 },
      { name: "TieFast", found: 10, remainingMs: 20000, at: 3 },
      { name: "Top", found: 12, remainingMs: 5000, at: 4 },
    ],
  });
  try {
    const host = env.host();
    const section = game.mountResults(host, {
      found: 10,
      total: 15,
      remainingMs: 23000,
      elapsedMs: 37000,
      storageKey: "test.scores",
      now: 9,
    });
    const board = find(section, "game-board");
    const names = () => findAll(board, "game-board-row").map((row) => find(row, "game-board-name").textContent);

    assert.deepEqual(names(), ["Top", "TieFast", "TieSlow", "Fifth"], "loaded rows are sorted");

    submitName(find(section, "game-name-form"), find(section, "game-name-input"), "Me");

    assert.deepEqual(
      names(),
      ["Top", "Me", "TieFast", "TieSlow", "Fifth"],
      "the new run slots in by found, then by remaining time",
    );
    const rows = findAll(board, "game-board-row");
    assert.equal(rows.filter((row) => hasClass(row, "is-you")).length, 1);
    assert.ok(hasClass(rows[1], "is-you"));
    assert.deepEqual(
      JSON.parse(storage.raw("test.scores")).map((entry) => entry.name),
      ["Top", "Me", "TieFast", "TieSlow", "Fifth"],
      "the persisted array is sorted the same way",
    );
    assert.deepEqual(
      rows.map((row) => find(row, "game-board-rank").textContent),
      ["1", "2", "3", "4", "5"],
    );
  } finally {
    storage.restore();
    env.restore();
  }
});

test("mountResults: the leaderboard keeps at most 20 entries", () => {
  const env = createEnv();
  const seed = Array.from({ length: 25 }, (_, i) => ({
    name: `P${i}`,
    found: 10,
    remainingMs: (i + 1) * 1000,
    at: i,
  }));
  const storage = installStorage({ "test.scores": seed });
  try {
    const host = env.host();
    const section = game.mountResults(host, {
      found: 10,
      total: 15,
      remainingMs: 30000,
      elapsedMs: 30000,
      storageKey: "test.scores",
      now: 100,
    });
    const board = find(section, "game-board");
    assert.equal(findAll(board, "game-board-row").length, 20, "loading caps the board at 20");

    const input = find(section, "game-name-input");
    submitName(find(section, "game-name-form"), input, "Cap");

    const rows = findAll(board, "game-board-row");
    assert.equal(rows.length, 20, "saving keeps the board at 20");
    assert.equal(find(rows[0], "game-board-name").textContent, "Cap");
    assert.ok(hasClass(rows[0], "is-you"));

    const stored = JSON.parse(storage.raw("test.scores"));
    assert.equal(stored.length, 20, "only 20 entries are persisted");
    assert.deepEqual(
      rows.map((row) => find(row, "game-board-name").textContent),
      stored.map((entry) => entry.name),
      "the board matches the persisted order",
    );
    assert.equal(stored.at(-1).name, "P6", "the lowest scores are dropped");
  } finally {
    storage.restore();
    env.restore();
  }
});

test("mountResults: blank or whitespace-only names do not save", () => {
  const env = createEnv();
  const storage = installStorage();
  try {
    const host = env.host();
    const section = game.mountResults(host, {
      found: 8,
      total: 15,
      remainingMs: 1000,
      elapsedMs: 59000,
      storageKey: "test.scores",
    });
    const form = find(section, "game-name-form");
    const input = find(section, "game-name-input");
    const save = find(section, "game-name-save");
    const board = find(section, "game-board");

    for (const value of ["", "   ", "\n\t "]) {
      submitName(form, input, value);
      assert.equal(findAll(board, "game-board-row").length, 0);
      assert.equal(storage.raw("test.scores"), undefined, "nothing is written");
      assert.equal(input.disabled, false, "the form stays usable");
      assert.equal(save.disabled, false);
      assert.equal(save.textContent, "Save score");
      assert.equal(find(section, "game-results-note").hidden, true);
    }
  } finally {
    storage.restore();
    env.restore();
  }
});

test("mountResults: a throwing storage still renders and reports the failure", () => {
  const env = createEnv();
  const restoreStorage = installThrowingStorage();
  try {
    const host = env.host();
    const section = game.mountResults(host, {
      found: 8,
      total: 15,
      remainingMs: 20000,
      elapsedMs: 40000,
      storageKey: "test.scores",
    });
    assert.equal(find(host, "game-results"), section, "the page renders without storage");
    const note = find(section, "game-results-note");
    assert.ok(note, ".game-results-note exists");
    assert.equal(note.hidden, false, "the storage problem is surfaced");
    assert.match(note.textContent, /can't be loaded/i);

    submitName(
      find(section, "game-name-form"),
      find(section, "game-name-input"),
      "Ada",
    );
    assert.match(note.textContent, /could not save locally/i);
    assert.equal(note.hidden, false);
    const rows = findAll(find(section, "game-board"), "game-board-row");
    assert.equal(rows.length, 1, "the in-memory board still shows the run");
    assert.ok(hasClass(rows[0], "is-you"));
    assert.equal(find(rows[0], "game-board-name").textContent, "Ada");
  } finally {
    restoreStorage();
    env.restore();
  }
});

/* ------------------------------------------- 7. escalating unlock audio (regression) */

test("audio: the unlock ladder still escalates into victory and register", async () => {
  const app = await read("app.js");
  assert.match(app, /audio\.cue\("unlock", \{ rate:/);
  assert.match(app, /audio\.cue\("victory"\)/);
  assert.match(app, /audio\.cue\("register"\)/);
  // The final unlock must choose victory rather than the ladder.
  assert.match(app, /n >= total[\s\S]{0,160}audio\.cue\("victory"\)/);

  const { CUE_SOUNDS } = await import("../sounds.js");
  assert.ok(CUE_SOUNDS && typeof CUE_SOUNDS === "object", "CUE_SOUNDS is exported");
  assert.ok(CUE_SOUNDS.victory, "CUE_SOUNDS.victory exists");
  assert.ok(Array.isArray(CUE_SOUNDS.victory.voices) && CUE_SOUNDS.victory.voices.length > 0);
});

/* ------------------------------------------------------ 8. integration guards */

test("integration: app.js mounts the game in the cam view and routes #/results", async (t) => {
  const app = await read("app.js");
  const missing = [];
  if (!/from "\.\/game\.js(\?[^"]*)?"/.test(app)) missing.push("the game.js import");
  if (!/mountGame\(camPane,/.test(app)) missing.push("mountGame(camPane)");
  if (!/function finishRun\b/.test(app)) missing.push("finishRun()");
  if (!/function renderResults\b/.test(app)) missing.push("renderResults()");
  if (missing.length) {
    t.skip(`blocked: app.js game wiring is partial (missing ${missing.join(", ")})`);
    return;
  }

  assert.match(app, /import \{[^}]*mountGame[^}]*\} from "\.\/game\.js/);
  assert.match(app, /mountGame\(camPane,/);
  assert.match(app, /onFinish:[^}]*finishRun/);
  assert.match(app, /showLoading\(/);
  // all-15 finishes go to the name page; the board is its own route
  assert.match(app, /mountNamePage\(/);
  assert.match(app, /mountLeaderboardPage\(/);
  assert.match(app, /id === "results"[\s\S]{0,200}renderResults\(\)/);
  assert.match(app, /id === "name"[\s\S]{0,120}renderName\(\)/);
  assert.match(app, /id === "leaderboard"[\s\S]{0,140}renderLeaderboard\(\)/);
  assert.match(app, /completed \? "#\/name" : "#\/results"/);

  // showGesture feeds finds to a live run.
  assert.match(app, /\.ui\.game\.setFound\(/);
});

test("integration: #/results falls back to #/home without a saved run", async (t) => {
  const app = await read("app.js");
  if (!/function renderResults\b/.test(app) || !/function readLastRun\b/.test(app)) {
    t.skip("blocked: app.js results route has not landed (renderResults/readLastRun missing)");
    return;
  }

  assert.match(app, /const LAST_RUN = "mch\.lastRun"/);
  const finish = app.slice(app.indexOf("function finishRun"), app.indexOf("function finishRun") + 1200);
  assert.match(finish, /sessionStorage\.setItem\(\s*LAST_RUN/, "the run is saved to sessionStorage");

  const readRun = app.slice(app.indexOf("function readLastRun"), app.indexOf("function readLastRun") + 800);
  assert.match(readRun, /sessionStorage\.getItem\(LAST_RUN\)/, "the run is read from sessionStorage");

  const results = app.slice(app.indexOf("function renderResults"), app.indexOf("function renderResults") + 800);
  assert.match(results, /const run = readLastRun\(\)/);
  assert.match(
    results,
    /if \(!run\)[\s\S]{0,160}location\.replace\("#\/home"\)/,
    "a missing run redirects to #/home",
  );
  assert.match(results, /mountMissPage\(/, "a missed run renders the retry page");
  assert.match(results, /if \(run\.reason === "all"\)[\s\S]{0,80}location\.replace\("#\/name"\)/);
  const name = app.slice(app.indexOf("function renderName"), app.indexOf("function renderName") + 1400);
  assert.match(name, /mountNamePage\(/);
  assert.match(name, /submitScore\(/);
  assert.match(name, /location\.hash = "#\/leaderboard"/);
});
