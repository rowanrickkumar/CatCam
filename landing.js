// Landing page for the single-cam meme site.
//
// Everything on this page is derived from the pack (cam.memes / cam.guide), so
// adding a gesture or a meme file needs no edits here. The module has no state:
// renderLanding() builds one detached node and returns it. app.js mounts the
// boop control into `.landing-boop` and owns the wipe into the camera; CSS owns
// all motion (including reduced motion).

const SVG_NS = "http://www.w3.org/2000/svg";
const UP_PATH = "M10 16.5v-12M5.5 9.5 10 5l4.5 4.5";

// Display order of the tutorial groups. "Everything else" is always last.
const GROUP_TITLES = ["Face only", "Two hands", "One hand", "Motion", "Everything else"];

// Keyword rules for grouping a gesture by its how-to line (cam.guide[key][1]).
// A hand part ("thumb", "pinky", "fist", "palm") counts as a hand even when the
// word "hand" itself is missing.
const MOTION_RE = /\b(?:spin(?:s|ning)?|pan(?:s|ning)?|mov(?:e|es|ing)|motion)\b/i;
const NO_HAND_RE = /\b(?:no|without|zero)\s+(?:hands?|arms?|fingers?)\b/i;
const HAND_RE = /\b(?:hands?|palms?|fists?|fingers?|thumbs?|pink(?:y|ies)|index|knuckles?|wrists?)\b/i;
const TWO_RE = /\b(?:both|two|pair)\b/i;
const FACE_RE = /\b(?:face|head|mouth|lips?|eyes?|jaw|brows?|chin|cheeks?|smile|wink|nose|expression)\b/i;

const isVideo = (file) => /\.(?:mp4|webm|mov|m4v)$/i.test(file);

/** One display bucket per how-to line. Motion wins over hands, explicit
 *  "no hands" wins over the generic hand words, and anything with no positive
 *  keyword at all lands in the final fallback group. */
function classifyHow(how) {
  const text = typeof how === "string" ? how : "";
  if (!text.trim()) return "Everything else";
  if (MOTION_RE.test(text)) return "Motion";
  if (NO_HAND_RE.test(text)) return "Face only";

  const mentionsHand = HAND_RE.test(text);
  if (mentionsHand && TWO_RE.test(text)) return "Two hands";
  if (mentionsHand) return "One hand";
  if (FACE_RE.test(text)) return "Face only";
  return "Everything else";
}

/** cam.guide values are [label, how-to]; tolerate a missing tuple or a bare
 *  string so a half-written pack still renders instead of throwing. */
function guideEntry(cam, key) {
  const entry = cam && cam.guide ? cam.guide[key] : undefined;
  if (Array.isArray(entry)) {
    return {
      label: typeof entry[0] === "string" && entry[0] ? entry[0] : humanizeKey(key),
      how: typeof entry[1] === "string" ? entry[1] : "",
    };
  }
  if (typeof entry === "string" && entry.trim()) {
    return { label: humanizeKey(key), how: entry };
  }
  return { label: humanizeKey(key), how: "" };
}

/** Last-resort label from the key itself (camelCase → Title case). */
function humanizeKey(key) {
  const spaced = String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!spaced) return "Gesture";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

/** Small line-drawn icon in the app's existing stroke style (style.css paints
 *  every svg with currentColor). */
function icon(className, pathData) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

/** Files for one gesture, defensively normalised to a string array. */
function filesOf(memes, key) {
  const value = memes ? memes[key] : undefined;
  if (Array.isArray(value)) return value.filter((file) => typeof file === "string" && file);
  if (typeof value === "string" && value) return [value];
  return [];
}

/**
 * Build the home page.
 *
 * @param {object} ctx
 * @param {object} ctx.cam       pack: { id, name, memes, guide, defaultGesture }
 * @param {(camId: string, file: string) => string} ctx.assetUrl
 * @param {(file: string) => string} ctx.posterOf
 * @param {(camId: string, file: string) => string} ctx.thumbOf
 * @param {Set<string>} ctx.found
 * @param {() => void} ctx.onStart  kept for the app's call signature; in the
 *                                  boop design the hero's nose is the start
 *                                  control, so the page itself does not call it
 * @param {() => void} [ctx.onDemo]
 * @returns {HTMLElement} one detached `.landing` node
 */
export function renderLanding({ cam, assetUrl, posterOf, thumbOf, found, onStart, onDemo } = {}) {
  const pack = cam || {};
  const memes = pack.memes && typeof pack.memes === "object" ? pack.memes : {};
  const guide = pack.guide && typeof pack.guide === "object" ? pack.guide : {};
  const keys = Object.keys(guide);
  const total = keys.length;
  const foundSet = found instanceof Set ? found : new Set();
  const camId = pack.id;

  // The pack's thumb helper is authoritative; the fallbacks keep the page
  // renderable if it is ever called without one.
  const thumbFor = (file) => {
    if (typeof thumbOf === "function") return thumbOf(camId, file);
    const poster = typeof posterOf === "function" ? posterOf(file) : file;
    return typeof assetUrl === "function" ? assetUrl(camId, poster) : poster;
  };

  // ---------------------------------------------------------------- hero
  // No Start button: the cat's nose is the control. The hero pairs the copy
  // with the portrait; app.js mounts the boop animation into `.landing-boop`.
  const boopHost = el("div", "landing-boop");
  boopHost.id = "nose";
  const copy = el("div", "landing-hero-copy");
  copy.append(
    el("p", "landing-eyebrow", typeof pack.name === "string" && pack.name ? pack.name : "Gesture Meme Cam"),
    el("h1", "landing-title", "Gesture Meme Cam"),
    el(
      "p",
      "landing-lede",
      `${plural(total, "gesture")}, each one wired to its own meme. Make a face or throw a hand sign and the cam answers, right here in your browser.`
    ),
    el("p", "landing-cta-note", "Boop the nose to start. One camera, no account, nothing leaves this device.")
  );

  if (typeof onDemo === "function") {
    const demo = el("button", "landing-demo-link");
    demo.type = "button";
    demo.textContent = "No camera handy? Try the test source";
    demo.addEventListener("click", () => onDemo());
    copy.append(demo);
  }

  // The stylesheet draws the cue's downward rule with ::after, and expects the
  // cue to be a direct child of the hero so it can sit at the hero's bottom edge.
  const scrollCue = el("div", "landing-scroll-cue", "Scroll for the whole pack");

  const hero = el("header", "landing-hero");
  hero.append(copy, boopHost, scrollCue);

  // ---------------------------------------------------------------- how it works
  const stepsData = [
    ["Let the cam see you", "Allow camera access once. Frames are read in this tab and never uploaded."],
    [
      "Hold a pose",
      `The detector checks ${plural(total, "gesture")} in a fixed order, several times a second, and shows the first one that fits.`,
    ],
    ["Meet your meme", "The matching image or clip takes over the screen. Hold the pose to keep it, move on when you are bored."],
  ];

  const steps = el("div", "landing-steps");
  stepsData.forEach(([title, copy], index) => {
    const step = el("article", "landing-step");
    const body = el("div", "landing-step-body");
    body.append(el("h3", "landing-step-title", title), el("p", "landing-step-copy", copy));
    step.append(el("span", "landing-step-num", String(index + 1).padStart(2, "0")), body);
    steps.append(step);
  });

  const how = el("section", "landing-section");
  const howHead = el("div", "landing-section-head");
  howHead.append(
    el("p", "landing-kicker", "How it works"),
    el("h2", "landing-h2", "From face to meme in a moment"),
    el("p", "landing-section-lede", "Allow the camera once, then it is all faces and hands. Nothing is recorded or sent anywhere.")
  );
  how.append(howHead, steps);

  // ---------------------------------------------------------------- demo
  // A short clip of the real thing, early enough to answer "what does this do?"
  // before the full gesture list. If the file is absent the browser fires
  // `error`; hiding the whole section avoids a dead player on the page.
  const demoSection = el("section", "landing-section landing-demo");
  demoSection.id = "demo";
  const demoHead = el("div", "landing-section-head");
  demoHead.append(
    el("p", "landing-kicker", "Watch it"),
    el("h2", "landing-h2", "A 15-second demo"),
    el("p", "landing-section-lede", "Watch a few gestures land in real time, with the camera and the meme side by side.")
  );

  const demoFigure = el("figure", "landing-demo-figure");
  const demoVideo = el("video", "landing-demo-video");
  demoVideo.setAttribute("src", "assets/tutorial.mp4");
  demoVideo.setAttribute("poster", "assets/tutorial.poster.jpg");
  demoVideo.setAttribute("controls", "");
  demoVideo.setAttribute("playsinline", "");
  demoVideo.setAttribute("preload", "metadata");
  demoVideo.setAttribute("width", "720");
  demoVideo.setAttribute("height", "1280");
  demoVideo.setAttribute("aria-label", "Short demo of the gesture camera");
  // The clip is made later: until assets/tutorial.mp4 exists, keep the frame
  // and show a reserved placeholder instead of a broken player or a gap.
  const demoPlaceholder = el("div", "landing-demo-placeholder");
  demoPlaceholder.append(
    el("span", "landing-demo-play", "▶"),
    el("p", "landing-demo-holder-title", "Tutorial video coming soon"),
    el("p", "landing-demo-holder-copy", "A 15-second walkthrough of the gestures will live here."),
  );

  demoVideo.hidden = true;
  demoVideo.addEventListener("error", () => {
    demoVideo.hidden = true;
    demoPlaceholder.hidden = false;
  });
  demoVideo.addEventListener("loadeddata", () => {
    demoVideo.hidden = false;
    demoPlaceholder.hidden = true;
  });

  demoFigure.append(demoVideo, demoPlaceholder, el("figcaption", "landing-demo-cap", "The same gestures you can try below."));
  demoSection.append(demoHead, demoFigure);

  // ---------------------------------------------------------------- tutorial
  // Each gesture is bucketed exactly once; the bucket preserves pack key order,
  // so the numbering below always matches Object.keys(cam.guide) order.
  const buckets = new Map(GROUP_TITLES.map((title) => [title, []]));
  keys.forEach((key, index) => {
    const { label, how: howTo } = guideEntry(pack, key);
    const item = {
      key,
      label,
      how: howTo,
      number: index + 1,
      files: filesOf(memes, key),
    };
    buckets.get(classifyHow(howTo)).push(item);
  });

  const groups = el("div", "landing-groups");
  GROUP_TITLES.forEach((title) => {
    const items = buckets.get(title);
    if (items.length === 0) return; // no empty headings on the page

    const group = el("section", "landing-group");
    const head = el("div", "landing-group-head");
    head.append(
      el("h3", "landing-group-title", title),
      el("span", "landing-group-count", `${items.length} ${items.length === 1 ? "gesture" : "gestures"}`)
    );

    const list = el("div", "landing-cards");
    items.forEach((item) => {
      const isFound = foundSet.has(item.key);
      const card = el("article", "landing-card");
      if (isFound) card.classList.add("is-found");

      const media = el("div", "landing-card-media");
      const file = item.files[0];
      if (file) {
        const img = el("img");
        img.src = thumbFor(file);
        img.alt = item.label;
        img.loading = "lazy";
        media.append(img);
      }

      // Both spans stay in the badge; CSS hides whichever the state needs.
      // Unfound cards read the number; found cards get the stylesheet's check.
      const badge = el("span", "landing-card-badge");
      badge.setAttribute("aria-hidden", "true");
      const check = el("span", null, "✓");
      check.hidden = !isFound;
      badge.append(el("span", null, String(item.number)), check);
      media.append(badge);

      card.append(media, el("h4", "landing-card-name", item.label));
      if (item.how) card.append(el("p", "landing-card-how", item.how));
      list.append(card);
    });

    group.append(head, list);
    groups.append(group);
  });

  const discovered = foundSet.size;
  const percent = total > 0 ? Math.round((discovered / total) * 100) : 0;
  const clampedPercent = Math.max(0, Math.min(100, percent));
  const progress = el("div", "landing-progress");
  const progressBar = el("div", "landing-progress-bar");
  progressBar.setAttribute("role", "progressbar");
  progressBar.setAttribute("aria-valuemin", "0");
  progressBar.setAttribute("aria-valuemax", String(total));
  progressBar.setAttribute("aria-valuenow", String(Math.min(discovered, total)));
  progressBar.setAttribute("aria-label", "Gestures discovered");
  const progressFill = el("div", "landing-progress-fill");
  progressFill.style.width = `${clampedPercent}%`;
  progressBar.append(progressFill);
  progress.append(progressBar, el("p", "landing-progress-text", `${discovered} / ${total} discovered`));

  const tutorial = el("section", "landing-section");
  const tutorialHead = el("div", "landing-section-head");
  tutorialHead.append(
    el("p", "landing-kicker", "The gestures"),
    el("h2", "landing-h2", total === 1 ? "The gesture" : `All ${total} gestures`),
    el(
      "p",
      "landing-section-lede",
      "Grouped by what you have to do. The number on each card is its place in the detector's order: keys 1–9 force the first nine gestures."
    )
  );
  tutorial.append(tutorialHead, groups, progress);

  // ---------------------------------------------------------------- gallery
  const gallery = el("div", "landing-gallery");
  let fileCount = 0;
  Object.keys(memes).forEach((key) => {
    const { label } = guideEntry(pack, key);
    filesOf(memes, key).forEach((file) => {
      fileCount += 1;
      const shot = el("figure", "landing-shot");
      const media = el("div", "landing-shot-media");
      const img = el("img");
      img.src = thumbFor(file);
      img.alt = label;
      img.loading = "lazy";
      media.append(img);

      const cap = el("figcaption", "landing-shot-cap");
      cap.append(el("span", null, label));
      const tag = el("span", "landing-shot-tag", isVideo(file) ? "video" : "still");

      // Which gesture gets this picture, so the reel reads as a key, not a wall.
      const gestureLine = el("p", "landing-shot-gesture");
      gestureLine.append(el("span", "landing-shot-do", "Do:"));
      gestureLine.append(document.createTextNode(` ${label}`));

      shot.append(media, tag, cap, gestureLine);
      gallery.append(shot);
    });
  });

  const gallerySection = el("section", "landing-section");
  const galleryHead = el("div", "landing-section-head");
  galleryHead.append(
    el("p", "landing-kicker", "The whole reel"),
    el("h2", "landing-h2", "Every meme in the pack"),
    el(
      "p",
      "landing-section-lede",
      `${fileCount} ${fileCount === 1 ? "file" : "files"}, in gesture order. Videos show their poster frame here and play in the cam.`
    )
  );
  gallerySection.append(galleryHead, gallery);

  // ---------------------------------------------------------------- cheat sheet
  // One row per counted gesture, in detector order. The waiting cat is not an
  // unlock, so it is skipped and the remaining rows number 1..N, matching the
  // keyboard shortcuts.
  const sheet = el("section", "landing-section landing-sheet");
  const sheetHead = el("div", "landing-section-head");
  const resting = typeof pack.defaultGesture === "string" && pack.defaultGesture ? pack.defaultGesture : "default";
  const counted = keys.filter((key) => key !== resting);
  sheetHead.append(
    el("p", "landing-kicker", "Cheat sheet"),
    el("h2", "landing-h2", "Every picture, and the face that gets it"),
    el(
      "p",
      "landing-section-lede",
      counted.length
        ? `Numbered 1–${counted.length} to match the keyboard shortcuts. The waiting cat is not a gesture.`
        : "No gestures in this pack yet."
    )
  );

  const sheetList = el("ul", "landing-sheet-list");
  counted.forEach((key, index) => {
    const { label, how: howTo } = guideEntry(pack, key);
    const file = filesOf(memes, key)[0];
    const row = el("li", "landing-sheet-row");

    row.append(el("span", "landing-sheet-num", String(index + 1)));

    const thumb = el("img", "landing-sheet-thumb");
    if (file) thumb.src = thumbFor(file);
    thumb.alt = "";
    thumb.loading = "lazy";
    row.append(thumb);

    row.append(el("span", "landing-sheet-name", label));
    row.append(el("span", "landing-sheet-how", howTo));
    sheetList.append(row);
  });

  sheet.append(sheetHead, sheetList);

  // ---------------------------------------------------------------- start band
  // The band points back at the nose instead of duplicating it. A real button
  // (not an anchor) keeps the in-page jump out of the hash router's hands.
  const start = el("section", "landing-start");
  const startInner = el("div", "landing-start-inner");
  const toNose = el("button", "btn landing-start-btn");
  toNose.type = "button";
  const toNoseIcon = el("span", "landing-start-btn-icon");
  toNoseIcon.setAttribute("aria-hidden", "true");
  toNoseIcon.append(icon("", UP_PATH));
  toNose.append(toNoseIcon, document.createTextNode("Back to the nose"));
  toNose.addEventListener("click", () => {
    // No smooth option: a plain jump also behaves under reduced motion.
    boopHost.scrollIntoView({ block: "center" });
    const nose = boopHost.querySelector(".boop-nose");
    if (nose && typeof nose.focus === "function") nose.focus({ preventScroll: true });
  });
  startInner.append(
    el("h2", "landing-start-title", "Go on, boop it."),
    el(
      "p",
      "landing-start-copy",
      "That nose up top is the only button on the page. Boop it and the camera opens; hold a pose for a moment and the matching meme takes over."
    ),
    toNose
  );
  start.append(startInner);

  // ---------------------------------------------------------------- foot
  const foot = el("footer", "landing-foot");
  foot.append(
    document.createTextNode("Built by "),
    (() => {
      const a = el("a", "landing-foot-link", "rowanrickkumar");
      a.href = "https://github.com/rowanrickkumar";
      a.target = "_blank";
      a.rel = "noopener";
      return a;
    })(),
    document.createTextNode(". Camera video is processed on this device and never uploaded.")
  );

  // ---------------------------------------------------------------- assemble
  const root = el("div", "landing");
  root.append(hero, how, demoSection, tutorial, gallerySection, sheet, start, foot);
  return root;
}
