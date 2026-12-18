// Gesture Meme Cam: routing, camera, the per-frame detection loop, the
// meme-switching debounce, and all the UI. Detection logic lives in
// packs/*.js; MediaPipe loading in mp.js.
import { CAMS, COMING_SOON } from "./packs/registry.js";
import { getTask, applyOptions } from "./mp.js";
import { FLOW_W, FLOW_H, toGray, flowSignal } from "./flow.js";
import { startTestSource } from "./testsource.js";
import { renderLanding } from "./landing.js?v=9";
import { mountBoop } from "./boop.js?v=5";
import { createMemeAudio } from "./audio.js?v=7";
import { SOUNDS } from "./sounds.js?v=5";
import { mountUnlock } from "./unlock.js?v=3";
import { mountGame, showLoading } from "./game.js?v=3";
import { submitScore, fetchScores, mountNamePage, mountLeaderboardPage, mountMissPage, secondsToFinish } from "./leader.js?v=3";

const $ = (sel, root = document) => root.querySelector(sel);
const view = $("#view");
const nav = $("#nav");
const crumbs = $("#crumbs");
const root = document.documentElement;

// Credits shown at the bottom of the home page. Leave a value "" to hide that link.
const CREDITS = {
  github: "rowanrickkumar",
};

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

// ---------------------------------------------------------------- storage
const store = {
  get(k, d = null) {
    try {
      const v = localStorage.getItem(`mch.${k}`);
      return v === null ? d : v;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`mch.${k}`, v);
    } catch {}
  },
};

// ---------------------------------------------------------------- helpers
export function assetUrl(cam, file) {
  return `assets/${encodeURIComponent(cam)}/${encodeURIComponent(file)}`;
}

const isVideo = (file) => /\.mp4$/i.test(file);
const thumbFile = (file) => (isVideo(file) ? file.replace(/\.mp4$/i, ".poster.jpg") : file);

/* -------------------------------------------------- idle gesture popup
   If the visitor has not unlocked anything for a while, the gesture list
   surfaces itself in the middle of the screen, semi-transparent, so the next
   move is obvious without opening the panel. */
const IDLE_AFTER_MS = 20000;
const IDLE_VISIBLE_MS = 12000;
let idleTimer = 0;
let idleSince = 0;
let idleHideTimer = 0;

function buildGuidePop(pack) {
  const counted = Object.keys(pack.guide || {}).filter((k) => k !== pack.defaultGesture);
  const rows = counted.map((key, index) => {
    const name = pack.guide[key]?.[0] || key;
    const how = pack.guide[key]?.[1] || "";
    const thumb = pack.memes[key]?.[0] ? assetUrl(pack.id, thumbFile(pack.memes[key][0])) : "";
    const row = el(
      "li",
      { class: `gp-row${found.has(key) ? " is-found" : ""}` },
      el("span", { class: "gp-num", text: String(index + 1) }),
      thumb ? el("img", { class: "gp-thumb", src: thumb, alt: "", loading: "lazy" }) : el("span", { class: "gp-thumb is-empty" }),
      el("span", { class: "gp-body" },
        el("span", { class: "gp-name", text: name }),
        el("span", { class: "gp-how", text: how })),
      el("span", { class: "gp-tick", "aria-hidden": "true", text: found.has(key) ? "✓" : "" })
    );
    return row;
  });

  const close = el("button", { class: "gp-close", type: "button" }, "Keep going");
  const pop = el(
    "div",
    { class: "guide-pop", role: "dialog", "aria-modal": "false", "aria-label": "Gestures you can try" },
    el(
      "div",
      { class: "gp-card" },
      el("p", { class: "gp-kicker", text: "Nothing new for a while" }),
      el("h2", { class: "gp-title", text: pack.name }),
      el("p", { class: "gp-lede", text: "Try one of these. Hold it for a moment and the meme switches." }),
      el("ul", { class: "gp-list" }, rows),
      close
    )
  );
  close.addEventListener("click", hideGuidePop);
  pop.addEventListener("click", (event) => {
    if (event.target === pop) hideGuidePop();
  });
  return pop;
}

function showGuidePop() {
  if (!active || !active.ui.guidePop) return;
  idleSince = performance.now();
  active.ui.guidePop.classList.add("show");
  if (idleHideTimer) clearTimeout(idleHideTimer);
  idleHideTimer = window.setTimeout(hideGuidePop, IDLE_VISIBLE_MS);
}

function hideGuidePop() {
  if (idleHideTimer) {
    clearTimeout(idleHideTimer);
    idleHideTimer = 0;
  }
  const pop = active && active.ui.guidePop;
  if (pop) pop.classList.remove("show");
}

function startIdleWatch() {
  clearInterval(idleTimer);
  idleSince = performance.now();
  idleTimer = window.setInterval(() => {
    if (!active || !engine.running) return;
    if (document.querySelector(".unlock-screen")) return;
    if (active.ui.guidePop?.classList.contains("show")) return;
    if (performance.now() - idleSince < IDLE_AFTER_MS) return;
    showGuidePop();
  }, 1000);
}

function stopIdleWatch() {
  clearInterval(idleTimer);
  idleTimer = 0;
  if (idleHideTimer) clearTimeout(idleHideTimer);
  idleHideTimer = 0;
}

/* ---------------------------------------------------- discovery (gamified)
   Every gesture the visitor has actually seen is remembered, so the landing
   page can show progress and the camera can celebrate a first sighting. */
const FOUND_KEY = "found";
const runFound = new Set(); // gestures triggered inside the current 60s run
const found = new Set(
  String(store.get(FOUND_KEY, "") || "")
    .split(",")
    .filter(Boolean)
);

/* The waiting cat is not an unlock: progress counts the other gestures only. */
const countedGestures = (pack) => Object.keys(pack.guide || {}).filter((k) => k !== pack.defaultGesture);
const foundCount = (pack) => countedGestures(pack).filter((k) => found.has(k)).length;

function rememberGesture(gesture) {
  if (!gesture || found.has(gesture)) return false;
  found.add(gesture);
  store.set(FOUND_KEY, [...found].join(","));
  return true;
}

/* canvas-confetti is the one third-party UI library on the page: it does the
   celebration when a new face is unlocked and when the camera first starts.
   It is loaded lazily from the CDN so a blocked network can never break the
   app - every call site is a no-op if the import fails. */
let confettiPromise = null;
function confetti(opts) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (!confettiPromise) {
    confettiPromise = import("https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.3/dist/confetti.module.mjs")
      .then((m) => m.default || m)
      .catch(() => null);
  }
  confettiPromise.then((fn) => fn && fn(opts));
}

function celebrate() {
  confetti({
    particleCount: 90,
    spread: 74,
    startVelocity: 38,
    decay: 0.9,
    scalar: 0.9,
    origin: { x: 0.5, y: 0.62 },
    colors: ["#e0803a", "#f7f4ed", "#16130f", "#ffd166"],
  });
}

/* One audio engine for the page. Every visible meme gets its own synthesised
   sting, played once; the waiting cat is silent. Sound defaults on but only
   starts after a real gesture (the nose boop), which is what browsers require
   before audio may play. */
const audio = createMemeAudio({
  sounds: SOUNDS,
  muted: store.get("sound", "1") === "0",
});

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined) node.append(c);
  return node;
}

function svg(markup, cls = "") {
  const t = document.createElement("template");
  t.innerHTML = `<svg viewBox="0 0 20 20" class="${cls}" aria-hidden="true">${markup}</svg>`;
  return t.content.firstChild;
}

function toast(text) {
  const t = $("#toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 1600);
}

const pad = (n) => String(n).padStart(2, "0");

// ---------------------------------------------------------------- chrome
function buildNav() {
  const groups = [
    { label: "Cams", items: CAMS.map((c) => ({ id: c.id, name: c.name, count: Object.keys(c.memes).length })) },
    { label: "Coming soon", items: COMING_SOON.map((c) => ({ id: c.id, name: c.name, count: "soon", soon: true })) },
  ];
  nav.replaceChildren(
    ...groups.map((g) =>
      el(
        "div",
        { class: "nav-group" },
        el("div", { class: "nav-label", text: g.label }),
        ...g.items.map((it) =>
          el(
            it.soon ? "div" : "a",
            it.soon
              ? { class: "nav-item soon", "data-id": it.id, "aria-disabled": "true" }
              : { class: "nav-item", href: `#/${it.id}`, "data-id": it.id },
            el("span", { text: it.name }),
            it.soon ? null : el("span", { class: "count", text: String(it.count) })
          )
        )
      )
    )
  );
}

function setActive(id, trail) {
  for (const a of nav.querySelectorAll(".nav-item")) {
    if (a.dataset.id === id) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  crumbs.replaceChildren(
    ...trail.map(([label, href]) => el("li", {}, href ? el("a", { href, text: label }) : label))
  );
  document.title = trail.length > 1 ? `${trail[trail.length - 1][0]} · Gesture Meme Cam` : "Gesture Meme Cam";
}

function isNarrow() {
  return matchMedia("(max-width: 860px)").matches;
}

function closeMobileSidebar() {
  delete root.dataset.sidebarMobile;
  $("#scrim").hidden = true;
}

// on cam pages the sidebar floats over the stage instead of taking width
const sidebarFloats = () => isNarrow() || root.dataset.view === "cam" || root.dataset.view === "home";

$("#sidebarToggle").addEventListener("click", () => {
  if (sidebarFloats()) {
    const open = root.dataset.sidebarMobile === "open";
    if (open) closeMobileSidebar();
    else {
      root.dataset.sidebarMobile = "open";
      $("#scrim").hidden = false;
    }
    return;
  }
  const closed = root.dataset.sidebar === "closed";
  if (closed) delete root.dataset.sidebar;
  else root.dataset.sidebar = "closed";
  store.set("sidebar", closed ? "open" : "closed");
});
$("#scrim").addEventListener("click", closeMobileSidebar);
nav.addEventListener("click", (e) => {
  if (e.target.closest("a") && sidebarFloats()) closeMobileSidebar();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  hideGuidePop();
  closeMobileSidebar();
  if (root.dataset.panel === "open") $(".panel-tab")?.click();
});

$("#themeBtn").addEventListener("click", () => {
  const dark = root.dataset.theme === "dark";
  root.dataset.theme = dark ? "light" : "dark";
  store.set("theme", root.dataset.theme);
});

$("#shareBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    toast("Link copied");
  } catch {
    toast(location.href);
  }
});

// ---------------------------------------------------------------- camera + engine
// One stream and one set of landmarkers for the whole session; switching
// cams only swaps the detector + meme set.
const engine = {
  video: null,
  stream: null,
  frame: document.createElement("canvas"), // mirrored frame: what MediaPipe sees and what we show
  fctx: null,
  small: document.createElement("canvas"), // 160x90 for spin flow
  sctx: null,
  starting: null,
  running: false,
  lastVideoTime: -1,
  lastTs: 0,
  failures: 0,
  prevGray: null,
  prevFlowT: 0,
  fps: 0,
  fpsT: 0,
  fpsN: 0,
};
engine.fctx = engine.frame.getContext("2d", { willReadFrequently: true });
engine.small.width = FLOW_W;
engine.small.height = FLOW_H;
engine.sctx = engine.small.getContext("2d", { willReadFrequently: true });

let active = null; // { pack, detector, ui, debounce state }
const params = new URLSearchParams(location.search);

function cameraErrorMessage(err) {
  if (!window.isSecureContext) return "The camera only works over https or on localhost. Serve this folder with `python3 -m http.server` and open http://localhost:8000.";
  switch (err && err.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera access was blocked. Allow the camera for this site in your browser's settings, then reload.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No camera found. Plug one in and reload.";
    case "NotReadableError":
      return "Your camera is busy in another app (Zoom, FaceTime, one of the Python cams…). Close it and try again.";
    default:
      return `Couldn't start the camera: ${(err && err.message) || err}`;
  }
}

/** True when the browser already has camera permission for this site, so a
 * return visit can start without the "Allow camera" click. */
async function cameraAlreadyAllowed() {
  if (params.get("source") === "test") return false;
  try {
    const status = await navigator.permissions.query({ name: "camera" });
    return status.state === "granted";
  } catch {
    // browsers without the camera permission query: trust our own note
    // that it worked last time (worst case the browser just asks again)
    return store.get("camAllowed") === "1";
  }
}

async function ensureCamera(onStatus) {
  if (engine.stream) return;
  if (engine.starting) return engine.starting;
  engine.starting = (async () => {
    onStatus("Starting camera…");
    let stream;
    if (params.get("source") === "test") stream = startTestSource();
    else {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw Object.assign(new Error("This browser can't access cameras."), { name: "NotSupported" });
      }
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
    }
    const video = el("video", { playsinline: true, muted: true, autoplay: true, class: "cam-source", "aria-hidden": "true" });
    video.muted = true;
    // iOS Safari can stop decoding a camera <video> that isn't in the page,
    // so keep it attached (invisible) - we show the mirrored canvas instead
    document.body.append(video);
    video.srcObject = stream;
    await video.play();
    if (!video.videoWidth) await new Promise((r) => video.addEventListener("loadedmetadata", r, { once: true }));
    engine.video = video;
    engine.stream = stream;
    if (params.get("source") !== "test") store.set("camAllowed", "1");
    engine.frame.width = video.videoWidth;
    engine.frame.height = video.videoHeight;
  })();
  try {
    await engine.starting;
  } finally {
    engine.starting = null;
  }
}

async function ensureModels(pack, onStatus) {
  onStatus("Loading hand model…");
  await getTask("hand");
  onStatus("Loading face model…");
  await getTask("face");
  if (pack.needs.pose) {
    onStatus("Loading body pose model…");
    await getTask("pose");
  }
  await applyOptions(pack.landmarkerOptions);
}

function blendshapeMap(faceRes) {
  if (!faceRes.faceBlendshapes || !faceRes.faceBlendshapes.length) return null;
  const m = {};
  for (const c of faceRes.faceBlendshapes[0].categories) m[c.categoryName] = c.score;
  return m;
}

async function tick() {
  if (!engine.running) return;
  requestAnimationFrame(tick);
  const { video, frame, fctx } = engine;
  if (!active || !video || video.readyState < 2 || video.currentTime === engine.lastVideoTime) return;
  engine.lastVideoTime = video.currentTime;

  const w = frame.width;
  const h = frame.height;
  fctx.save();
  fctx.translate(w, 0);
  fctx.scale(-1, 1); // mirror like a selfie cam, same as cv2.flip(frame, 1)
  fctx.drawImage(video, 0, 0, w, h);
  fctx.restore();

  const now = performance.now();
  // MediaPipe rejects any timestamp that isn't strictly later than the
  // last one a task saw, so never hand it a repeat
  const ts = Math.max(now, engine.lastTs + 1);
  engine.lastTs = ts;
  const { pack, detector } = active;
  let handRes;
  let faceRes;
  let poseRes = null;
  try {
    handRes = (await getTask("hand")).detectForVideo(frame, ts);
    faceRes = (await getTask("face")).detectForVideo(frame, ts);
    if (pack.needs.pose) poseRes = (await getTask("pose")).detectForVideo(frame, ts);
    engine.failures = 0;
  } catch (err) {
    if (++engine.failures === 1) console.error(err);
    if (engine.failures === 30) toast("Detection keeps failing. Try reloading the page.");
    return;
  }
  if (!active || active.pack !== pack) return; // switched cams mid-frame

  let flow = null;
  if (pack.needs.flow) {
    engine.sctx.drawImage(frame, 0, 0, FLOW_W, FLOW_H);
    const gray = toGray(engine.sctx.getImageData(0, 0, FLOW_W, FLOW_H).data);
    if (engine.prevGray) {
      flow = flowSignal(engine.prevGray, gray);
      // Python measured per frame at ~30fps; scale to that so a slower
      // browser frame rate doesn't inflate the per-frame motion
      const dt = Math.min(100, Math.max(16, now - engine.prevFlowT));
      flow.magnitude *= 33.3 / dt;
    }
    engine.prevGray = gray;
    engine.prevFlowT = now;
  }

  const face =
    faceRes.faceLandmarks && faceRes.faceLandmarks.length
      ? {
          landmarks: faceRes.faceLandmarks[0],
          blendshapes: blendshapeMap(faceRes),
          matrix: (faceRes.facialTransformationMatrixes || [])[0] || null,
        }
      : null;

  const ctx = {
    now,
    hands: handRes.landmarks || [],
    face,
    pose: poseRes && poseRes.landmarks && poseRes.landmarks.length ? poseRes.landmarks[0] : null,
    flow,
    frameW: w,
    frameH: h,
    readPixels: pack.needs.pixels ? (x, y, rw, rh) => fctx.getImageData(x, y, rw, rh) : null,
  };

  const raw = detector.update(ctx);
  debounce(raw, now);
  drawOverlays(ctx);
  updateHud(raw);

  engine.fpsN++;
  if (now - engine.fpsT > 1000) {
    engine.fps = (engine.fpsN * 1000) / (now - engine.fpsT);
    engine.fpsN = 0;
    engine.fpsT = now;
  }
}

// hand skeleton colours - "classic" is the green lines + orange joints the
// desktop Python cams drew
export const HAND_STYLES = {
  classic: { label: "Classic green", line: "#78dc50", joint: "#ff8c3c" },
  white: { label: "White", line: "#ffffff", joint: "#1b1a17" },
  pink: { label: "Pink", line: "#ff6ec7", joint: "#ffffff" },
  cyan: { label: "Cyan", line: "#4fe3ff", joint: "#ffffff" },
  yellow: { label: "Yellow", line: "#ffe14f", joint: "#1b1a17" },
};

function handStyle() {
  const key = store.get("handColor", "classic");
  if (HAND_STYLES[key]) return HAND_STYLES[key];
  if (/^#[0-9a-f]{6}$/i.test(key)) return { line: key, joint: "#ffffff" }; // custom pick
  return HAND_STYLES.classic;
}

function drawOverlays(ctx) {
  const { fctx } = engine;
  const w = ctx.frameW;
  const h = ctx.frameH;
  const s = Math.max(1, w / 640);
  const style = handStyle();
  if (ctx.face && store.get("faceDots", "1") === "1") {
    fctx.globalAlpha = 0.5;
    fctx.fillStyle = style.line;
    for (const p of ctx.face.landmarks) fctx.fillRect(p.x * w - 0.75 * s, p.y * h - 0.75 * s, 1.5 * s, 1.5 * s);
    fctx.globalAlpha = 1;
  }
  for (const lm of ctx.hands) {
    // thin like the desktop cams' cv2 lines (they drew on a bigger frame)
    fctx.lineWidth = 1.2 * s;
    fctx.strokeStyle = style.line;
    fctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      fctx.moveTo(lm[a].x * w, lm[a].y * h);
      fctx.lineTo(lm[b].x * w, lm[b].y * h);
    }
    fctx.stroke();
    fctx.fillStyle = style.joint;
    for (const p of lm) {
      fctx.beginPath();
      fctx.arc(p.x * w, p.y * h, 2.2 * s, 0, Math.PI * 2);
      fctx.fill();
    }
  }
}

// ---------------------------------------------------------------- debounce
// streak mode = the Python cams' STABLE_FRAMES_REQUIRED + DEFAULT_FALLBACK_MS;
// vote mode = hamster's majority vote over a sliding window.
function debounce(gesture, now) {
  const a = active;
  const cfg = a.pack.debounce;
  const def = a.pack.defaultGesture;
  if (cfg.mode === "vote") {
    a.votes.push(gesture);
    if (a.votes.length > cfg.window) a.votes.shift();
    const counts = new Map();
    for (const g of a.votes) counts.set(g, (counts.get(g) || 0) + 1);
    let top = null;
    let topN = 0;
    for (const [g, n] of counts) if (n > topN) [top, topN] = [g, n];
    if (topN >= cfg.majority && top !== a.current) showGesture(top);
    return;
  }
  if (gesture === a.candidate) a.streak++;
  else {
    a.candidate = gesture;
    a.streak = 1;
  }
  const need = (cfg.perGesture && cfg.perGesture[gesture]) || cfg.stableFrames;
  if (a.streak >= need && gesture !== a.current) showGesture(gesture);
  if (gesture !== def) a.lastNonDefaultAt = now;
  else if (now - a.lastNonDefaultAt > cfg.fallbackMs && a.current !== def) showGesture(def);
}

// ---------------------------------------------------------------- meme pane
const imageCache = new Map();
const videoCache = new Map();

function preloadPack(pack) {
  for (const files of Object.values(pack.memes)) {
    for (const f of files) {
      const url = assetUrl(pack.id, f);
      if (isVideo(f)) {
        if (!videoCache.has(url)) {
          const v = el("video", { src: url, muted: true, loop: true, playsinline: true, preload: "auto" });
          v.muted = true;
          videoCache.set(url, v);
        }
      } else if (!imageCache.has(url)) {
        const img = new Image();
        img.decoding = "async";
        img.src = url;
        imageCache.set(url, img);
      }
    }
  }
}

function showGesture(gesture) {
  const a = active;
  if (!a) return;
  const previous = a.current;
  a.current = gesture;
  const fresh = rememberGesture(gesture);
  if (fresh && a.ui.unlock) a.ui.unlock.setCount(foundCount(a.pack));
  if (a.ui.game && a.ui.game.running) {
    if (gesture !== a.pack.defaultGesture) runFound.add(gesture);
    a.ui.game.setFound(runFound.size);
  }
  if (fresh) {
    idleSince = performance.now();
    hideGuidePop();
  }
  const files = a.pack.memes[gesture] || a.pack.memes[a.pack.defaultGesture];
  const file = files[Math.floor(Math.random() * files.length)];
  const url = assetUrl(a.pack.id, file);
  const pane = a.ui.memePane;

  let media;
  if (isVideo(file)) {
    media = videoCache.get(url);
    media.currentTime = 0; // restart from frame 0, like the Python video caps
    media.play().catch(() => {});
  } else {
    media = el("img", { src: url, alt: a.pack.guide[gesture] ? a.pack.guide[gesture][0] : gesture });
    media.onload = () => pane.classList.remove("loading");
    if (media.complete) pane.classList.remove("loading");
  }
  for (const old of [...pane.querySelectorAll("img, video")]) {
    if (old !== media) {
      if (old.tagName === "VIDEO") old.pause();
      old.remove();
    }
  }
  media.classList.remove("swap");
  void media.offsetWidth;
  media.classList.add("swap");
  if (!media.isConnected) pane.prepend(media);
  if (media.tagName === "VIDEO") pane.classList.remove("loading");

  for (const li of a.ui.guideList.children) li.classList.toggle("active", li.dataset.gesture === gesture);

  /* Sound rules:
     - the waiting cat is completely silent, and returning to it hard-cuts any
       tail still scheduled inside the lookahead window;
     - a newly registered gesture gets a short notification blip;
     - a gesture found for the first time gets the distinct level-up cue. */
  if (gesture === a.pack.defaultGesture) {
    audio.stop();
  } else {
    if (gesture !== previous) {
      /* Cue design: every first-time unlock plays the fanfare one step higher
         (the "ace" ladder), and the final gesture switches to the celebration
         sting instead. The meme's own phrase follows a beat later. */
      if (fresh) {
        const total = countedGestures(a.pack).length;
        const n = foundCount(a.pack);
        if (n >= total) audio.cue("victory");
        else audio.cue("unlock", { rate: Math.min(1.55, 1 + Math.max(0, n - 1) * 0.04) });
      } else {
        audio.cue("register");
      }
      audio.playOnce(gesture, { delay: fresh ? 0.28 : 0.16 });
    }
  }

  if (fresh && gesture !== a.pack.defaultGesture) {
    const label = a.pack.guide[gesture]?.[0] || gesture;
    toast(`Unlocked ${label} · ${foundCount(a.pack)}/${countedGestures(a.pack).length}`);
    celebrate();
    const li = [...a.ui.guideList.children].find((n) => n.dataset.gesture === gesture);
    if (li) {
      li.dataset.found = "true";
      li.classList.add("just-found");
      window.setTimeout(() => li.classList.remove("just-found"), 900);
    }
  }
}

// ---------------------------------------------------------------- HUD
let debugOn = store.get("debug") === "1";

function updateHud(raw) {
  const a = active;
  if (!a || !a.ui.hud) return;
  a.ui.hud.hidden = !debugOn;
  if (!debugOn) return;
  a.ui.hud.textContent = [
    `showing ${a.current}   raw ${raw}   ${engine.fps.toFixed(0)} fps`,
    ...a.detector.debug(),
  ].join("\n");
}

// ---------------------------------------------------------------- views
function camIcon() {
  return svg('<rect x="2.5" y="5.5" width="11" height="9" rx="2"/><path d="m13.5 9 4-2.5v7l-4-2.5"/>');
}

function githubUrl() {
  return `https://github.com/${encodeURIComponent(CREDITS.github)}`;
}

function requestNote() {
  return el(
    "p",
    { class: "request-note" },
    "Have a request? Open an issue on ",
    el("a", { href: githubUrl(), target: "_blank", rel: "noopener", text: "GitHub" }),
    "."
  );
}

// credits: one line of plain links, centred in the top bar on every page
function mountCredits() {
  const ext = { target: "_blank", rel: "noopener" };
  const parts = [el("span", {}, "Made by ", el("a", { href: githubUrl(), ...ext, text: CREDITS.github }))];
  const credits = el("aside", { class: "credits-float", "aria-label": "Credits" });
  parts.forEach((part, i) => {
    if (i) credits.append(el("span", { "aria-hidden": "true", text: "·" }));
    credits.append(part);
  });
  // centred in the top bar, above the line
  $(".topbar").append(credits);
}

function renderHome() {
  stopLoop();
  teardownBoop();
  root.dataset.view = "home";
  closeMobileSidebar();
  setActive("home", [["Cams", "#/home"]]);

  const cam = CAMS[0];
  if (!cam) {
    view.replaceChildren(el("p", { class: "lede" }, "No cams configured."));
    return;
  }

  const landing = renderLanding({
    cam,
    assetUrl,
    posterOf: thumbFile,
    thumbOf: (id, file) => assetUrl(id, thumbFile(file)),
    found,
    onStart: () => startExperience(cam),
    onDemo: () => startExperience(cam, { test: true }),
  });
  view.replaceChildren(landing);

  // The hero portrait is not decoration: its nose is the start control.
  const host = landing.querySelector(".landing-boop");
  if (host) {
    const cover = cam.memes[cam.defaultGesture][0];
    boopHandle = mountBoop(host, {
      src: assetUrl(cam.id, cover),
      alt: cam.guide[cam.defaultGesture]?.[0] || "The cat",
      label: "Boop the nose to start the camera",
      hint: "Tap the nose",
      reduce: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      onBoop: () => startExperience(cam),
    });
  }
}

let boopHandle = null;
function teardownBoop() {
  if (boopHandle) {
    boopHandle.destroy();
    boopHandle = null;
  }
}

/* The Start button is the hand-off from the story to the camera: a wipe, then
   the real camera view, and the capture starts without a second click. */
const BOOT_MS = 460;
let startRequested = false;

function startExperience(cam, { test = false } = {}) {
  if (root.dataset.boot === "wiping") return;
  if (test) {
    params.set("source", "test");
    const url = new URL(location.href);
    url.searchParams.set("source", "test");
    history.replaceState(null, "", url);
  }
  audio.unlock();
  startRequested = true;
  root.dataset.boot = "wiping";
  document.body.classList.add("is-booting");
  celebrate();
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.setTimeout(
    () => {
      if (location.hash === `#/${cam.id}`) {
        route();
        return;
      }
      location.hash = `#/${cam.id}`;
    },
    reduce ? 0 : BOOT_MS
  );
}

let manifestPromise = null;
function loadManifest() {
  if (!manifestPromise) manifestPromise = fetch("assets/manifest.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  return manifestPromise;
}

function renderGallery(item) {
  stopLoop();
  root.dataset.view = "page";
  setActive(item.id, [["Cams", "#/home"], ["Coming soon"], [item.name]]);
  const grid = el("div", { class: "gallery" });
  view.replaceChildren(
    el("div", { class: "eyebrow", text: "Coming soon" }),
    el("h1", { class: "title", text: item.name }),
    el("p", { class: "lede", text: "The pics are ready but there's no gesture detector for this one yet." }),
    grid
  );
  loadManifest().then((m) => {
    const files = m[item.id] || [];
    grid.replaceChildren(...files.map((f) => el("img", { src: assetUrl(item.id, f), alt: f, loading: "lazy", title: f })));
    if (!files.length) grid.append(el("p", { class: "lede", text: "No pics found. Run tools/sync_assets.py." }));
  });
}

function faceDotsBtn() {
  const on = () => store.get("faceDots", "1") === "1";
  const b = el("button", { class: "chip", "aria-pressed": String(on()), title: "Show the face-tracking dots on your face" }, "Face dots");  b.addEventListener("click", () => {
    store.set("faceDots", on() ? "0" : "1");
    b.setAttribute("aria-pressed", String(on()));
  });
  return b;
}

function soundBtn() {
  const b = el("button", {
    class: "chip",
    "aria-pressed": String(!audio.muted),
    title: "Play a sound with every meme (the waiting cat stays quiet)",
  }, "Sound");
  b.addEventListener("click", () => {
    audio.setMuted(!audio.muted);
    store.set("sound", audio.muted ? "0" : "1");
    b.setAttribute("aria-pressed", String(!audio.muted));
    // Unmuting mid-meme should sound the meme that is on screen right now.
    if (!audio.muted && active && active.current) audio.play(active.current);
  });
  return b;
}

function colorPicker() {
  const current = store.get("handColor", "classic");
  const wrap = el("div", { class: "swatches", role: "radiogroup", "aria-label": "Hand skeleton colour" });
  const select = (key) => {
    store.set("handColor", key);
    for (const b of wrap.querySelectorAll("[role=radio]")) b.setAttribute("aria-checked", String(b.dataset.key === key));
    custom.parentElement.setAttribute("aria-checked", String(!HAND_STYLES[key]));
  };
  for (const [key, st] of Object.entries(HAND_STYLES)) {
    const b = el("button", {
      class: "swatch",
      role: "radio",
      "data-key": key,
      "aria-checked": String(current === key),
      "aria-label": st.label,
      title: st.label,
      style: `--line:${st.line};--joint:${st.joint}`,
    });
    b.addEventListener("click", () => select(key));
    wrap.append(b);
  }
  const custom = el("input", { type: "color", value: HAND_STYLES[current] ? "#ff6ec7" : current, "aria-label": "Custom colour" });
  custom.addEventListener("input", () => select(custom.value));
  wrap.append(el("label", { class: "swatch custom", title: "Custom colour", "aria-checked": String(!HAND_STYLES[current]) }, custom));
  return wrap;
}

function renderCam(pack) {
  teardownBoop();
  if (active && active.ui) {
    if (active.ui.game) active.ui.game.destroy();
    if (active.ui.unlock) active.ui.unlock.destroy();
  }
  root.dataset.view = "cam";
  closeMobileSidebar();
  store.set("lastCam", pack.id);
  setActive(pack.id, [["Cams", "#/home"], [pack.name]]);
  preloadPack(pack);

  const order = Object.keys(pack.guide);
  const count = Object.keys(pack.memes).length;

  const debugBtn = el("button", { class: "chip", "aria-pressed": String(debugOn), title: "Show the numbers the detector is using" }, "Debug");
  debugBtn.addEventListener("click", () => {
    debugOn = !debugOn;
    store.set("debug", debugOn ? "1" : "0");
    debugBtn.setAttribute("aria-pressed", String(debugOn));
    if (active && active.ui.hud) active.ui.hud.hidden = !debugOn;
  });

  const hud = el("pre", { class: "hud", hidden: true });
  const status = el("div", { class: "status" });
  const startBtn = el("button", { class: "btn" }, camIcon(), "Allow camera");
  const overlay = el(
    "div",
    { class: "cam-overlay" },
    svg('<circle cx="10" cy="10.5" r="4"/><rect x="2.5" y="5" width="15" height="11" rx="2.5"/><path d="M7 5 8 3.5h4L13 5"/>', "lens"),
    el("p", { text: "Allow your camera to start. Video stays on this device." }),
    startBtn,
    status
  );
  const camPane = el(
    "div",
    { class: "pane cam-pane" },
    overlay,
    hud
  );
  camPane.classList.add("is-gated");
  const memePane = el("div", { class: "pane meme-pane loading" });

  const guideList = el(
    "ul",
    { class: "guide-list" },
    order.map((g, i) =>
      el(
        "li",
        { class: "guide-item", "data-gesture": g, "data-found": String(found.has(g)) },
        (pack.guideAllPics || []).includes(g) && pack.memes[g].length > 1
          ? el(
              "div",
              { class: "guide-thumbs" },
              pack.memes[g].slice(0, 2).map((f) => el("img", { src: assetUrl(pack.id, thumbFile(f)), alt: "", loading: "lazy" }))
            )
          : el("img", { class: "guide-thumb", src: assetUrl(pack.id, thumbFile(pack.memes[g][0])), alt: "", loading: "lazy" }),
        el(
          "div",
          {},
          el("div", { class: "guide-name", text: pack.guide[g][0] }),
          el("div", { class: "guide-how", text: pack.guide[g][1] })
        )
      )
    )
  );
  // options live in a pull-out panel on the right so the meme + camera can
  // fill the whole window
  const closeBtn = el("button", { class: "icon-btn panel-close", "aria-label": "Close panel", title: "Close" }, svg('<path d="M5 5l10 10M15 5 5 15"/>'));
  const panel = el(
    "aside",
    { class: "panel", id: "panel", "aria-label": `${pack.name} options` },
    el(
      "div",
      { class: "panel-head" },
      el("div", {}, el("div", { class: "eyebrow", text: `${count} gestures` }), el("h1", { class: "title", text: pack.name })),
      closeBtn
    ),
    el("div", { class: "panel-controls" }, debugBtn, faceDotsBtn(), soundBtn()),
    el("div", { class: "eyebrow panel-label", text: "Hand colour" }),
    colorPicker(),
    el("div", { class: "eyebrow panel-label", text: "Gestures" }),
    guideList,
    el("p", {
      class: "guide-note",
      text: "Listed in the order they're checked: when a pose fits two gestures, the earlier one wins. Hold a pose for a moment and the meme switches.",
    }),
    requestNote()
  );
  const tab = el("button", { class: "panel-tab", "aria-controls": "panel", title: "Gestures and options" }, svg('<path d="M12.5 5 7.5 10l5 5"/>'), el("span", { text: "Gestures" }));
  const setPanel = (open) => {
    root.dataset.panel = open ? "open" : "closed";
    tab.setAttribute("aria-expanded", String(open));
    store.set("panel", open ? "open" : "closed");
  };
  tab.addEventListener("click", () => setPanel(root.dataset.panel !== "open"));
  closeBtn.addEventListener("click", () => setPanel(false));
  setPanel(store.get("panel", "closed") === "open");

  const counted = countedGestures(pack);
  const guidePop = buildGuidePop(pack);

  view.replaceChildren(el("div", { class: "stage" }, camPane, memePane), tab, panel, guidePop);

  const game = camPane ? mountGame(camPane, {
    total: counted.length,
    seconds: 60,
    onStart: () => {
      // A run scores what you do inside it, not what you found last week.
      runFound.clear();
      audio.unlock();
      hideGuidePop();
      game.setFound(0);
    },
    onFinish: (result) => finishRun(pack, result),
  }) : null;

  const unlock = camPane ? mountUnlock(camPane, {
    total: counted.length,
    count: foundCount(pack),
    unit: "gestures",
    items: counted.map((key) => ({
      key,
      name: pack.guide[key]?.[0] || key,
      src: assetUrl(pack.id, thumbFile(pack.memes[key]?.[0] || "")),
    })),
  }) : null;

  active = {
    pack,
    detector: pack.createDetector(),
    ui: { camPane, memePane, guideList, hud, overlay, status, unlock, guidePop, game },
    current: null,
    candidate: pack.defaultGesture,
    streak: 0,
    lastNonDefaultAt: performance.now(),
    votes: [],
  };
  engine.prevGray = null;
  showGesture(pack.defaultGesture);

  const setStatus = (t) => (status.textContent = t);
  const go = async () => {
    audio.unlock();
    startBtn.hidden = true;
    overlay.classList.remove("error");
    const label = el("span");
    status.replaceChildren(el("div", { class: "spinner", style: "margin: 0 auto 6px" }), label);
    const say = (t) => (label.textContent = t);
    try {
      await ensureCamera(say);
      await ensureModels(pack, say);
    } catch (err) {
      console.error(err);
      overlay.classList.add("error");
      overlay.querySelector("p").textContent = err && err.name === "NotSupported" ? err.message : cameraErrorMessage(err);
      startBtn.hidden = false;
      startBtn.lastChild.textContent = "Try again";
      setStatus("");
      return;
    }
    if (!active || active.pack !== pack) return;
    overlay.remove();
    camPane.classList.remove("is-gated");
    camPane.prepend(engine.frame);
    startLoop();
  };
  startBtn.addEventListener("click", go);
  // once the camera is on, switching cams doesn't need another click
  if (engine.stream) go();
  else if (startRequested) {
    // the landing page's Start button already counted as the user gesture
    startRequested = false;
    go();
  } else
    cameraAlreadyAllowed().then((ok) => {
      if (ok && active && active.pack === pack && !engine.stream) go();
    });
}

function startLoop() {
  if (engine.running) return;
  engine.running = true;
  startIdleWatch();
  engine.lastVideoTime = -1;
  requestAnimationFrame(tick);
}

function stopLoop() {
  engine.running = false;
  // The hero boop runs a 5 s auto-start timer; leaving the landing any other
  // way (results, name, leaderboard) must cancel it.
  teardownBoop();
  stopIdleWatch();
  if (active && active.ui.game) active.ui.game.destroy();
  if (active && active.ui.unlock) active.ui.unlock.destroy();
  active = null;
  audio.stop();
}

// ---------------------------------------------------------------- game

const LAST_RUN = "mch.lastRun";

function finishRun(pack, result) {
  audio.stop();
  hideGuidePop();
  // The discovery celebration would cover the results flow.
  const celebrating = document.querySelector(".unlock-screen");
  if (celebrating) celebrating.remove();
  document.documentElement.classList.remove("is-celebrating");

  try {
    sessionStorage.setItem(
      LAST_RUN,
      JSON.stringify({
        found: result.found,
        total: countedGestures(pack).length,
        remainingMs: result.remainingMs,
        elapsedMs: result.elapsedMs,
        reason: result.reason,
      }),
    );
  } catch {
    /* private mode: results still render from the routing below */
  }

  const completed = result.reason === "all";
  showLoading(document.body, {
    message: completed ? "All 15 found! Counting your seconds…" : "Time's up! Tallying your faces…",
    ms: 1700,
  }).then(() => {
    const target = completed ? "#/name" : "#/results";
    if (location.hash === target) route();
    else location.hash = target;
  });
}

function readLastRun() {
  try {
    const raw = sessionStorage.getItem(LAST_RUN);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.found === "number" ? parsed : null;
  } catch {
    return null;
  }
}

function renderResults() {
  stopLoop();
  const run = readLastRun();
  if (!run) {
    location.replace("#/home");
    return;
  }
  if (run.reason === "all") {
    location.replace("#/name");
    return;
  }
  root.dataset.view = "page";
  setActive("results", [["Cams", "#/home"], ["Time up"]]);
  view.replaceChildren();
  const node = mountMissPage(view, {
    found: run.found,
    total: run.total || 15,
    reason: run.reason,
  });
  view.replaceChildren(node);
}

function renderName() {
  stopLoop();
  const run = readLastRun();
  if (!run) {
    location.replace("#/home");
    return;
  }
  if (run.reason !== "all") {
    location.replace("#/results");
    return;
  }
  root.dataset.view = "page";
  setActive("name", [["Cams", "#/home"], ["Name"]]);
  const seconds = secondsToFinish(run);
  const node = mountNamePage(view, {
    seconds,
    total: run.total || 15,
    savedName: store.get("playerName", ""),
    savedAvatar: Number(store.get("playerAvatar", "-1")),
    onSubmit: async (name, avatar) => {
      const { entry } = await submitScore({ name, seconds, avatar });
      store.set("playerName", name);
      store.set("playerAvatar", String(avatar));
      try {
        localStorage.setItem("mch.lastEntry", JSON.stringify(entry));
      } catch {
        /* highlight is best-effort */
      }
      location.hash = "#/leaderboard";
    },
  });
  view.replaceChildren(node);
}

let leaderToken = 0;

async function renderLeaderboard() {
  stopLoop();
  root.dataset.view = "page";
  setActive("leaderboard", [["Cams", "#/home"], ["Leaderboard"]]);
  const token = ++leaderToken;

  let lastEntry = null;
  try {
    lastEntry = JSON.parse(localStorage.getItem("mch.lastEntry") || "null");
  } catch {
    lastEntry = null;
  }

  view.replaceChildren(el("p", { class: "leader-sub", style: "padding: 40px 24px" }, "Loading the leaderboard…"));
  const { entries, remote } = await fetchScores();
  if (token !== leaderToken || location.hash !== "#/leaderboard") return;
  const node = mountLeaderboardPage(view, {
    entries,
    remote,
    highlightId: lastEntry && lastEntry.id,
    total: CAMS[0] ? Object.keys(CAMS[0].guide).filter((k) => k !== CAMS[0].defaultGesture).length : 15,
  });
  view.replaceChildren(node);
}

// ---------------------------------------------------------------- router
function route() {
  const id = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
  if (!id) {
    const last = store.get("lastCam");
    location.replace(last && CAMS.some((c) => c.id === last) ? `#/${last}` : "#/home");
    return;
  }
  if (id === "results") {
    renderResults();
    return;
  }
  if (id === "name") {
    renderName();
    return;
  }
  if (id === "leaderboard") {
    renderLeaderboard();
    return;
  }
  const pack = CAMS.find((c) => c.id === id);
  if (pack) {
    if (active && active.pack !== pack) engine.running = false;
    renderCam(pack);
    if (root.dataset.boot === "wiping") finishBoot();
    return;
  }
  const soon = COMING_SOON.find((c) => c.id === id);
  if (soon) return renderGallery(soon);
  renderHome();
  root.removeAttribute("data-boot");
  document.body.classList.remove("is-booting");
}

function finishBoot() {
  root.dataset.boot = "arrived";
  window.setTimeout(() => {
    root.removeAttribute("data-boot");
    document.body.classList.remove("is-booting");
  }, 640);
}

buildNav();
mountCredits();

/* Handy in the console / for tests: __mch.force("spinCat") shows a meme.
   Published before the first route so a render error can never hide it. */
window.__mch = {
  engine,
  audio,
  get active() {
    return active;
  },
  force: (gesture) => showGesture(gesture),
};

function safeRoute() {
  try {
    route();
  } catch (err) {
    console.error(err);
  }
}

window.addEventListener("hashchange", safeRoute);
safeRoute();
