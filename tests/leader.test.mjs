// Pure-logic + API-contract tests for the post-run flow (name page, avatar,
// global leaderboard ranked by seconds to finish). No browser needed: `fetch`
// and `localStorage` are stubbed per test.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_NAME,
  SCORE_TAG,
  sanitizeName,
  formatSeconds,
  secondsToFinish,
  isPlausibleScore,
  sortEntries,
  avatarIndex,
  AVATARS,
  localEntries,
  saveLocalEntry,
  fetchScores,
  submitScore,
} from "../leader.js";
import { readFile } from "node:fs/promises";

test("sanitizeName trims, collapses whitespace, strips control characters and caps length", () => {
  assert.equal(sanitizeName("  row an  "), "row an");
  assert.equal(sanitizeName("a\u0000b\u001f\u007fc"), "abc");
  assert.equal(sanitizeName("x".repeat(100)).length, MAX_NAME);
  assert.equal(sanitizeName(null), "");
  assert.equal(sanitizeName(42), "42");
});

test("seconds: formatting and completion time", () => {
  assert.equal(formatSeconds(12.34), "12.3s");
  assert.equal(formatSeconds(0), "0.0s");
  assert.equal(formatSeconds(NaN), "0.0s");
  assert.equal(secondsToFinish({ elapsedMs: 12450 }), 12.5);
  assert.equal(secondsToFinish({}), 0);
});

test("a score is plausible only inside the 60 second run", () => {
  assert.equal(isPlausibleScore(12.4), true);
  assert.equal(isPlausibleScore(1), true);
  assert.equal(isPlausibleScore(60.9), true);
  assert.equal(isPlausibleScore(0.2), false);
  assert.equal(isPlausibleScore(90), false);
  assert.equal(isPlausibleScore(NaN), false);
});

test("sortEntries ranks by seconds ascending, then earlier entry", () => {
  const sorted = sortEntries([
    { name: "c", seconds: 20, at: 1 },
    { name: "a", seconds: 10, at: 5 },
    { name: "b", seconds: 10, at: 2 },
  ]);
  assert.deepEqual(sorted.map((e) => e.name), ["b", "a", "c"]);
});

test("avatars: 8 faces, explicit index kept, otherwise derived deterministically from the name", () => {
  assert.equal(AVATARS.length, 8);
  assert.equal(avatarIndex(3), 3);
  assert.equal(avatarIndex(99, "rowan"), avatarIndex(undefined, "rowan"));
  assert.ok(avatarIndex(undefined, "rowan") >= 0 && avatarIndex(undefined, "rowan") < 8);
  assert.equal(avatarIndex(-1, "same"), avatarIndex(undefined, "same"));
});

test("local entries: save, read back with avatar, dedupe by id", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  try {
    saveLocalEntry({ id: "a", name: "rowan", seconds: 12.4, at: 1, avatar: 2 });
    saveLocalEntry({ id: "a", name: "rowan", seconds: 11.0, at: 2, avatar: 2 });
    saveLocalEntry({ id: "b", name: "cat", seconds: 30, at: 3 });
    const list = localEntries();
    assert.equal(list.length, 2);
    assert.equal(list.find((e) => e.id === "b").avatar, avatarIndex(undefined, "cat"));
    assert.equal(list.find((e) => e.id === "a").seconds, 11);
  } finally {
    delete globalThis.localStorage;
  }
});

test("fetchScores maps remote objects, drops junk and sorts by seconds", async () => {
  const remote = [
    { id: "1", name: SCORE_TAG, data: { n: "slow", s: 40, t: 3, i: "i1", a: 1 } },
    { id: "2", name: "something-else", data: { n: "no", s: 5 } },
    { id: "3", name: SCORE_TAG, data: { n: "fast", s: 9.8, t: 4, i: "i2" } },
    { id: "4", name: SCORE_TAG, data: { n: "cheat", s: 0.1 } },
    { id: "5", name: SCORE_TAG, data: { n: "  ", s: 10 } },
  ];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => remote });
  try {
    const { entries, remote: isRemote } = await fetchScores();
    assert.equal(isRemote, true);
    assert.deepEqual(entries.map((e) => e.name), ["fast", "slow"]);
    assert.equal(entries[0].avatar, avatarIndex(undefined, "fast"));
    assert.equal(entries[1].avatar, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("fetchScores falls back to local entries when the API fails", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  try {
    saveLocalEntry({ id: "l1", name: "local", seconds: 22.2, at: 1, avatar: 4 });
    const { entries, remote } = await fetchScores();
    assert.equal(remote, false);
    assert.equal(entries[0].name, "local");
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});

test("submitScore posts the tagged object with avatar and keeps a local copy", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, json: async () => ({ id: "remote-1" }) };
  };
  try {
    const { entry, remote } = await submitScore({ name: "  rowan ", seconds: 14.27, avatar: 5 });
    assert.equal(remote, true);
    assert.equal(entry.name, "rowan");
    assert.equal(entry.seconds, 14.3);
    assert.equal(entry.avatar, 5);
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.name, SCORE_TAG);
    assert.deepEqual(
      { n: body.data.n, s: body.data.s, i: body.data.i, a: body.data.a },
      { n: "rowan", s: 14.3, i: entry.id, a: 5 },
    );
    assert.equal(localEntries()[0].id, entry.id);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});

test("submitScore still saves locally when the API is unreachable, and rejects bad input", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  try {
    const { remote } = await submitScore({ name: "offline", seconds: 25, avatar: 0 });
    assert.equal(remote, false);
    assert.equal(localEntries().length, 1);
    await assert.rejects(() => submitScore({ name: "   ", seconds: 25 }), /name/i);
    await assert.rejects(() => submitScore({ name: "x", seconds: 99 }), /time/i);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});

test("app.js flow strings the completion route depends on", async () => {
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /All 15 found! Counting your seconds/);
  assert.match(app, /completed \? "#\/name" : "#\/results"/);
});
