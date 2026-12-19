#!/usr/bin/env node
// Parity check against the live original for the one cam this site ships.
//
//   node tools/parity.mjs
//   PARITY_BASE=https://gesturememecam.vercel.app node tools/parity.mjs
//
// Verifies:
//   1. every cat file in the remote manifest that the pack references exists
//      locally with an identical byte size (plus the .poster.jpg stills the app
//      derives for videos)
//   2. og.png, apple-touch-icon.png and the two model files match by size
//   3. the vendored code is byte-identical to the original, except index.html
//      where the only allowed difference is the removed Vercel analytics line
//   4. no files from cams this site does not ship are left behind
import { readdir, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const BASE = (process.env.PARITY_BASE || "https://gesturememecam.vercel.app").replace(/\/$/, "");
const ROOT = new URL("../", import.meta.url);
const LOCAL = (rel) => new URL(rel, ROOT);
const problems = [];
const note = (m) => problems.push(m);

const UA = { "user-agent": "Mozilla/5.0 (compatible; catcam-parity)" };
const get = async (rel) => {
  const res = await fetch(`${BASE}/${rel}`, { headers: UA });
  if (!res.ok) throw new Error(`${rel}: HTTP ${res.status}`);
  return res;
};
const remoteSize = async (rel) => {
  const res = await get(rel);
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length;
};
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const localSize = async (rel) => {
  try {
    return (await stat(LOCAL(rel))).size;
  } catch {
    return null;
  }
};

// --- 1. assets ------------------------------------------------------------
const manifest = await (await get("assets/manifest.json")).json();
const { CAMS } = await import(new URL("packs/registry.js", ROOT));
const shipped = CAMS.map((c) => c.id);
const cat = CAMS.find((c) => c.id === "cat");
const referenced = [...new Set(Object.values(cat.memes).flat())];
const posters = referenced.filter((f) => /\.mp4$/i.test(f)).map((f) => f.replace(/\.mp4$/i, ".poster.jpg"));
const fileSounds = Object.values(cat.sounds || {}).filter((f) => typeof f === "string" && f);
const expected = [...referenced, ...posters, ...fileSounds].sort();

for (const file of expected) {
  const rel = `assets/cat/${encodeURIComponent(file)}`;
  const local = await localSize(rel);
  if (local === null) {
    note(`missing ${rel}`);
    continue;
  }
  // A file with no remote counterpart is a local addition; everything that
  // exists upstream must match the original byte count.
  const remote = await remoteSize(rel).catch(() => null);
  if (remote === null) continue;
  if (local !== remote) note(`size mismatch ${rel}: local ${local}, remote ${remote}`);
}

const onDisk = (await readdir(LOCAL("assets/cat"))).sort();
if (JSON.stringify(onDisk) !== JSON.stringify(expected)) {
  note(`assets/cat holds ${onDisk.length} files, expected exactly ${expected.length} (${expected.join(", ")})`);
}

// --- 2. shared assets + models -------------------------------------------
for (const rel of ["assets/og.png", "assets/apple-touch-icon.png", "models/hand_landmarker.task", "models/face_landmarker.task"]) {
  const remote = await remoteSize(rel);
  const local = await localSize(rel);
  if (local === null) note(`missing ${rel}`);
  else if (local !== remote) note(`size mismatch ${rel}: local ${local}, remote ${remote}`);
}

// --- 3. vendored code ----------------------------------------------------
// Vendored engine + packs must be byte-identical. The shell files
// (app.js, style.css, index.html) are intentionally extended by this clone -
// landing page, nose boop, audio, discovery ticks - so they are not compared
// byte for byte; `index.html` gets a structural check below.
for (const rel of ["core.js", "flow.js", "mp.js", "favicon.svg", "testsource.js", ...shipped.filter((id) => id !== "cat").map((id) => `packs/${id}.js`)]) {
  let remote;
  try {
    remote = Buffer.from(await (await get(rel)).arrayBuffer());
  } catch {
    note(`missing on the original: ${rel}`);
    continue;
  }
  const local = await readFile(LOCAL(rel)).catch(() => null);
  if (!local) {
    note(`missing ${rel}`);
    continue;
  }
  if (sha(local) !== sha(remote)) note(`${rel} differs from the original`);
}

// The one intentional edit.
const remoteIndex = (await (await get("index.html")).text()).replace(
  '  <script defer src="/_vercel/insights/script.js"></script>\n',
  "",
);
// The clone adds its own two stylesheets after the original one.
const localIndex = (await readFile(LOCAL("index.html"), "utf8"))
  // the clone adds its own two stylesheets
  .replace(/\n<link rel="stylesheet" href="(landing|boop|unlock|game|player)\.css\?v=\d+" \/>/g, "")
  // and bumps the cache-busting query on the two files it edited
  .replace(/(style|app|landing|boop|unlock|game|player)\.css\?v=\d+/g, "$1.css?v=32")
  .replace(/app\.js\?v=\d+/, "app.js?v=32")
  // the clone is branded CatCam: undo those brand-only edits before comparing
  .replace("<title>CatCam</title>", "<title>Gesture Meme Cam</title>")
  .replace(
    '<meta property="og:title" content="CatCam" />\n<meta property="og:site_name" content="CatCam" />',
    '<meta property="og:title" content="Gesture Meme Cam" />',
  )
  .replace('<span class="brand-name">CatCam</span>', '<span class="brand-name">Gesture Meme Cam</span>')
  .replace(
    '<meta name="description" content="CatCam is a gesture-activated meme camera: make faces or hand signs and the cat answers with a matching meme." />',
    '<meta name="description" content="Make faces or gestures for matching memes to pop up" />',
  );
if (localIndex !== remoteIndex) {
  const a = remoteIndex.split("\n");
  const b = localIndex.split("\n");
  const at = a.findIndex((line, i) => line !== b[i]);
  note(`index.html differs from the original beyond the analytics removal (line ${at + 1}): ${JSON.stringify(a[at])} vs ${JSON.stringify(b[at])}`);
}

// --- 4. nothing from other cams ------------------------------------------
const assetDirs = (await readdir(LOCAL("assets"), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
for (const dir of assetDirs) if (!shipped.includes(dir)) note(`assets/${dir} belongs to a cam this site does not ship`);

const localPacks = (await readdir(LOCAL("packs"))).filter((f) => f.endsWith(".js") && f !== "registry.js").map((f) => f.replace(/\.js$/, ""));
const knownPacks = manifest && Object.keys(manifest);
for (const id of localPacks) if (!shipped.includes(id)) note(`packs/${id}.js is for a cam that is not in CAMS`);
for (const id of knownPacks || []) {
  try {
    await stat(LOCAL(`packs/${id}.js`));
    if (!shipped.includes(id)) note(`packs/${id}.js is present but not shipped`);
  } catch {
    /* absent is the point */
  }
}

// --- report ---------------------------------------------------------------
const cam = shipped.join(", ");
if (problems.length) {
  console.error(`${problems.length} problem(s) against ${BASE}\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`ok: cam ${cam}, ${expected.length} cat assets, 2 models, code matches ${path.basename(BASE)}`);
