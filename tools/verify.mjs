// Static integrity checks that don't need a browser: pack content completeness,
// asset existence, and relative-path hygiene. Run: node tools/verify.mjs
import { readFile, access } from "node:fs/promises";
import { CAMS } from "../packs/registry.js";

const root = new URL("../", import.meta.url);
const problems = [];
const note = (m) => problems.push(m);

const exists = async (p) => {
  try {
    await access(new URL(p, root));
    return true;
  } catch {
    return false;
  }
};

for (const pack of CAMS) {
  const keys = Object.keys(pack.memes);
  const guides = Object.keys(pack.guide);
  for (const field of ["memes", "stickers", "fx", "guide"]) {
    if (!pack[field]) note(`${pack.id}: missing ${field}`);
  }
  const gset = new Set(guides);
  const mset = new Set(keys);
  for (const g of mset) if (!gset.has(g)) note(`${pack.id}: gesture "${g}" has a meme but no guide entry`);
  for (const g of gset) if (!mset.has(g)) note(`${pack.id}: guide entry "${g}" has no meme`);
  if (!mset.has(pack.defaultGesture)) note(`${pack.id}: defaultGesture "${pack.defaultGesture}" has no meme`);
  if (guides.length !== keys.length) note(`${pack.id}: ${keys.length} memes vs ${guides.length} guide entries`);
  if (guides[0] !== undefined) {
    const ordered = Object.keys(pack.guide);
    if (!ordered.includes(pack.defaultGesture)) note(`${pack.id}: default gesture missing from guide`);
  }
  for (const [g, files] of Object.entries(pack.memes)) {
    for (const f of files) {
      if (!(await exists(`assets/${pack.id}/${f}`))) note(`${pack.id}/${g}: missing asset assets/${pack.id}/${f}`);
    }
  }
  for (const [g, s] of Object.entries(pack.stickers || {})) {
    if (typeof s !== "string" || !s.trim()) note(`${pack.id}/${g}: empty sticker`);
  }
  const fx = new Set(["zoom", "tilt", "shake", "none"]);
  for (const [g, v] of Object.entries(pack.fx || {})) {
    if (!fx.has(v)) note(`${pack.id}/${g}: unknown fx "${v}"`);
  }
  if (pack.debounce.mode === "streak" && !pack.debounce.stableFrames) note(`${pack.id}: streak without stableFrames`);
  if (pack.debounce.mode === "vote" && !(pack.debounce.window && pack.debounce.majority)) note(`${pack.id}: vote without window/majority`);
}

// relative-path hygiene in the shell files
for (const file of ["index.html", "app.js", "style.css"]) {
  let text = "";
  try {
    text = await readFile(new URL(file, root), "utf8");
  } catch {
    note(`${file}: missing`);
    continue;
  }
  for (const m of text.matchAll(/(?:src|href)\s*=\s*["'](\/[^/][^"']*)["']/g)) {
    note(`${file}: root-absolute path "${m[1]}" breaks a subpath deploy`);
  }
  for (const m of text.matchAll(/url\(["']?(\/[^/][^"')]*)/g)) {
    note(`${file}: root-absolute url(${m[1]}) in CSS`);
  }
}

for (const m of ["hand_landmarker.task", "face_landmarker.task", "pose_landmarker_lite.task"]) {
  if (!(await exists(`models/${m}`))) note(`models/${m}: missing`);
}

if (problems.length) {
  console.error(`${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`ok: ${CAMS.length} packs, every gesture has meme + guide + sticker, all assets present`);
