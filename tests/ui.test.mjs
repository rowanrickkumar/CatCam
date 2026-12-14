// Static checks for the landing page, the nose boop and the audio wiring.
// These are structural, not pixel tests - the browser QA covers rendering.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = (f) => readFile(new URL(f, root), "utf8");
const exists = (f) => access(new URL(f, root)).then(() => true, () => false);

test("shell links every stylesheet and module it needs", async () => {
  const html = await read("index.html");
  for (const css of ["style.css", "landing.css", "boop.css"]) {
    assert.match(html, new RegExp(`<link rel="stylesheet" href="${css.replace(".", "\\.")}`), `${css} is linked`);
  }
  assert.match(html, /<script type="module" src="app\.js/);
});

test("the landing page has no start button", async () => {
  const js = await read("landing.js");
  assert.doesNotMatch(js, /start the cam/i, "no Start-the-cam affordance may remain");
  // The only bottom-band control must be the pointer back to the nose.
  assert.match(js, /landing-start-btn/);
  assert.doesNotMatch(js, /makeStartButton/);
});

test("the boop owns one nose coordinate pair", async () => {
  const js = await read("boop.js");
  const match = js.match(/const NOSE = \{ x: ([\d.]+), y: ([\d.]+) \}/);
  assert.ok(match, "NOSE constant is present");
  assert.equal(match[1], "49.8");
  assert.equal(match[2], "45.8");
  // Written to CSS as percentages, never as pixels.
  assert.match(js, /--boop-x", `\$\{NOSE\.x\}%`/);
  assert.match(js, /--boop-y", `\$\{NOSE\.y\}%`/);
  assert.doesNotMatch(js, /hand\.style\.(transform|rotate)/, "boop.css owns the motion and the tilt");
  // left/top may only be pinned for the parked, reduced-motion hand.
  const pinned = [...js.matchAll(/hand\.style\.(left|top)/g)].length;
  assert.ok(pinned <= 2, "the flying hand must not be positioned inline");
});

test("boop.css flies the fingertip onto the nose", async () => {
  const css = await read("boop.css");
  assert.match(css, /--boop-from-x: 118%/);
  assert.match(css, /--boop-from-y: 132%/);
  assert.match(css, /@keyframes boop-fly/);
  // The arrival keyframe resolves to the nose pair, whatever mechanism it uses.
  const fly = css.slice(css.indexOf("@keyframes boop-fly"));
  assert.match(fly, /var\(--boop-x\)/, "flight uses --boop-x");
  assert.match(fly, /var\(--boop-y\)/, "flight uses --boop-y");
  // The tip has to be pinned to the animated point, by either mechanism.
  const hand = css.slice(css.indexOf(".boop .boop-hand {"), css.indexOf(".boop-hand-svg"));
  assert.match(hand, /transform(-origin)?:/, "the hand defines its transform origin");
  assert.match(css, /prefers-reduced-motion[\s\S]*animation: none/);
});

test("audio is wired to gestures and skipped for the waiting cat", async () => {
  const js = await read("app.js");
  assert.match(js, /createMemeAudio\(\{\s*sounds: SOUNDS/);
  assert.match(js, /audio\.playOnce\(gesture/);
  assert.match(js, /audio\.unlock\(\)/);
  assert.match(js, /audio\.stop\(\)/);
  assert.match(js, /soundBtn/);
});

test("every module the app imports exists", async () => {
  const js = await read("app.js");
  const imports = [...js.matchAll(/from "\.\/([^"]+)"/g)].map((m) => m[1].split("?")[0]);
  for (const file of imports) {
    assert.ok(await exists(file), `${file} exists`);
  }
  assert.ok(imports.includes("landing.js"));
  assert.ok(imports.includes("boop.js"));
  assert.ok(imports.includes("audio.js"));
  assert.ok(imports.includes("sounds.js"));
});

test("unlock progress excludes the waiting cat and only lives on the cam view", async () => {
  const js = await read("app.js");
  // counted gestures must ignore the pack's default gesture
  assert.match(js, /countedGestures[^\n]*filter\(\(k\) => k !== pack\.defaultGesture\)/);
  // mounted inside the camera pane, not on the landing markup
  assert.match(js, /mountUnlock\(camPane/);
  assert.match(js, /ui: \{[^}]*unlock/);
  assert.doesNotMatch(await read("landing.js"), /mountUnlock|unlock-track/);
});

test("landing maps every picture to its gesture", async () => {
  const js = await read("landing.js");
  assert.match(js, /landing-shot-gesture/);
  assert.match(js, /landing-shot-do/);
  assert.match(js, /landing-sheet-list/);
  assert.match(js, /landing-sheet-row/);
  // the cheat sheet must skip the waiting cat, derived from the pack
  assert.match(js, /pack\.defaultGesture/);
  assert.match(js, /filter\(\(key\) => key !== resting\)/);
});

test("the hero boops itself after five idle seconds", async () => {
  const js = await read("boop.js");
  assert.match(js, /const AUTO_BOOP_AT = 5000/);
  assert.match(js, /const IDLE_FLIGHT_AT = 3760/);
  // the idle tap must start the camera through the same callback as a click
  const auto = js.slice(js.indexOf("autoBoopTimer = setTimeout"));
  assert.match(auto, /fire\(\)/);
});

test("the camera surfaces the gesture list after 20 idle seconds", async () => {
  const js = await read("app.js");
  assert.match(js, /const IDLE_AFTER_MS = 20000/);
  assert.match(js, /guide-pop/);
  assert.match(js, /gp-row/);
  // a new find resets the idle clock and dismisses the card
  assert.match(js, /if \(fresh\) \{\s*idleSince = performance\.now\(\);\s*hideGuidePop\(\);/);
  // it must not count or include the waiting cat
  assert.match(js, /buildGuidePop[\s\S]{0,220}pack\.defaultGesture/);
});

test("sound: silent waiting cat, blip on register, fanfare on first find", async () => {
  const app = await read("app.js");
  assert.match(app, /if \(gesture === a\.pack\.defaultGesture\) \{\s*audio\.stop\(\);/);
  assert.match(app, /audio\.cue\("victory"\)/);
  assert.match(app, /audio\.cue\("unlock", \{ rate:/);
  assert.match(app, /audio\.cue\("register"\)/);

  const engine = await read("audio.js");
  const data = await read("sounds.js");
  // cue recipes live with the rest of the sound design now
  assert.match(data, /export const CUE_SOUNDS = \{[\s\S]*?register:[\s\S]*?unlock:/);
  assert.match(engine, /CUE_SOUNDS/);
  assert.match(engine, /function cue\(name/);
  // returning to the default must cancel already-scheduled lookahead voices
  assert.match(engine, /function stop\(\) \{[\s\S]*clearScheduled\(null, 0\);/);
});

test("each gesture sound plays once, never loops", async () => {
  const app = await read("app.js");
  assert.match(app, /audio\.playOnce\(gesture, \{ delay:/);
  assert.doesNotMatch(app, /audio\.play\(gesture\)/);

  const engine = await read("audio.js");
  assert.match(engine, /function playOnce\(gesture, options\)/);
  assert.match(engine, /playOnce,/);
  // no scheduler inside the one-shot path
  const body = engine.slice(engine.indexOf("function playOnce(gesture, options)"));
  const end = body.indexOf("function stopTimer()");
  assert.ok(end > 0, "playOnce body found");
  assert.doesNotMatch(body.slice(0, end), /startTimer\(\)|scheduleCycle\(/);
});
