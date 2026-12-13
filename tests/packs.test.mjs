// Integration smoke tests: every pack's content tables agree, and its detector
// returns a real gesture key even with an empty or malformed frame context.
// Run: node --test tests/packs.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAMS, COMING_SOON } from "../packs/registry.js";

const EMPTY_FACE = () => {
  const pts = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  pts[13] = { x: 0.5, y: 0.55, z: 0 };
  pts[14] = { x: 0.5, y: 0.55, z: 0 };
  pts[234] = { x: 0.4, y: 0.5, z: 0 };
  pts[454] = { x: 0.6, y: 0.5, z: 0 };
  return {
    landmarks: pts,
    blendshapes: [
      { categoryName: "jawOpen", score: 0 },
      { categoryName: "eyeWideLeft", score: 0 },
      { categoryName: "eyeWideRight", score: 0 },
    ],
    matrix: { rows: 4, columns: 4, data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
  };
};

const baseCtx = (pack, over = {}) => ({
  now: 1000,
  hands: [],
  face: null,
  pose: null,
  flow: pack.needs?.flow ? { magnitude: 0, coherence: 0, moving: 0 } : null,
  frameW: 1,
  frameH: 1,
  ...over,
});

test("registry exposes usable packs and no duplicate ids", () => {
  assert.ok(CAMS.length >= 1);
  const ids = CAMS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(Array.isArray(COMING_SOON));
});

for (const pack of CAMS) {
  test(`${pack.id}: content tables cover the same gestures`, () => {
    for (const field of ["memes", "stickers", "fx", "guide"]) {
      assert.ok(pack[field] && typeof pack[field] === "object", `${field} missing`);
    }
    const memes = Object.keys(pack.memes);
    const guides = Object.keys(pack.guide);
    assert.deepEqual([...guides].sort(), [...memes].sort());
    assert.deepEqual(Object.keys(pack.stickers).sort(), [...memes].sort());
    assert.deepEqual(Object.keys(pack.fx).sort(), [...memes].sort());
    assert.ok(memes.includes(pack.defaultGesture), "default gesture has content");
    assert.ok(pack.defaultGesture in pack.guide);
    for (const files of Object.values(pack.memes)) {
      assert.ok(Array.isArray(files) && files.length > 0);
      for (const file of files) assert.match(file, /\.(svg|png|jpe?g|webp)$/);
    }
  });

  test(`${pack.id}: guide is ordered and describes every gesture`, () => {
    // Guide entries are [name, how-to] tuples in detector check order.
    for (const [key, entry] of Object.entries(pack.guide)) {
      assert.ok(Array.isArray(entry), `${key}: guide entry is a tuple`);
      const [name, how] = entry;
      assert.equal(typeof name, "string");
      assert.equal(typeof how, "string");
      assert.ok(name.length > 0 && how.length > 0, `${key}: needs a name and a how-to`);
    }
  });

  test(`${pack.id}: detector returns a known gesture on an empty frame`, () => {
    const detector = pack.createDetector();
    assert.ok(detector && typeof detector.update === "function");
    for (let i = 0; i < 30; i += 1) {
      const gesture = detector.update(baseCtx(pack, { now: 1000 + i * 33 }));
      assert.equal(typeof gesture, "string");
      assert.ok(gesture in pack.memes, `${gesture} has no meme`);
    }
  });

  test(`${pack.id}: detector survives a malformed context`, () => {
    const detector = pack.createDetector();
    const gesture = detector.update({});
    assert.equal(typeof gesture, "string");
    assert.ok(gesture in pack.memes);
  });

  test(`${pack.id}: face-only frame stays inside the pack's gestures`, () => {
    const detector = pack.createDetector();
    const gesture = detector.update(baseCtx(pack, { face: EMPTY_FACE() }));
    assert.ok(gesture in pack.memes, `${gesture} has no meme`);
  });

  test(`${pack.id}: debug() reports live numbers`, () => {
    const detector = pack.createDetector();
    detector.update(baseCtx(pack, { face: EMPTY_FACE() }));
    const lines = detector.debug();
    assert.ok(Array.isArray(lines));
    assert.ok(lines.length >= 2 && lines.length <= 6);
    for (const line of lines) assert.equal(typeof line, "string");
  });
}
