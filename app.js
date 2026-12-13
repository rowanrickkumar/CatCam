/* Meme Cam — application shell.
   Router, camera engine, debounce and UI. Owns no content: everything visual
   comes from the active pack. Imports are fixed by SPEC. */

import { CAMS, COMING_SOON } from "./packs/registry.js";
import { getTask, applyOptions } from "./mp.js";
import { FLOW_W, FLOW_H, toGray, flowSignal } from "./flow.js";

// --- constants ---

const K = {
  lastCam: "mc.lastCam",
  panel: "mc.panel",
  demo: "mc.demo",
  debug: "mc.debug",
  faceDots: "mc.faceDots",
  handColor: "mc.handColor",
  camAllowed: "mc.camAllowed",
  theme: "mc.theme",
};

const DEFAULT_HAND = "#8ef0c9";
const HAND_PRESETS = ["#8ef0c9", "#ffd166", "#ff8fab", "#9cc4ff", "#f4f1ea"];

/* MediaPipe's 21-point hand topology. Kept local so the shell does not depend
   on an extra export from mp.js. */
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

/* A sparse subset of the 468-point face mesh: enough dots to read as a face
   without turning the video into a point cloud. */
const FACE_DOT_INDICES = [
  10, 152, 168, 6, 197, 195, 5, 4, 1, 2, 98, 327,
  33, 133, 159, 145, 362, 263, 386, 374,
  70, 63, 105, 66, 107, 300, 293, 334, 296, 336,
  468, 473, 475, 61, 291, 13, 14, 78, 308, 82, 312, 87, 317, 178, 402,
  55, 285, 65, 295, 52, 282, 53, 283, 46, 276, 160, 144, 158, 153,
  387, 373, 385, 380,
];

// --- tiny helpers ---

const $ = (sel, root = document) => root.querySelector(sel);

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props && typeof props === "object" && !(props instanceof Node)) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = String(value);
      else if (key === "style") node.style.cssText = value;
      else if (key === "dataset") {
        for (const [dk, dv] of Object.entries(value)) node.dataset[dk] = String(dv);
      } else if (key === "on" && typeof value === "object") {
        for (const [ev, fn] of Object.entries(value)) node.addEventListener(ev, fn);
      } else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else {
        node.setAttribute(key, value === true ? "" : String(value));
      }
    }
  } else if (props) {
    children.unshift(props);
  }
  for (const child of children.flat(4)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const store = {
  get(key, fallback = null) {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      /* private mode: persistence is a nicety, not a requirement */
    }
  },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const titleCase = (s) =>
  String(s || "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/* Creator art shipped as .svg while a pack still points at .png: retry once
   before showing the fallback card, so a naming drift does not blank the app. */
function retrySvg(image) {
  const src = image.getAttribute("src") || "";
  if (!/\.png$/i.test(src) || image.dataset.retried) return false;
  image.dataset.retried = "1";
  image.src = src.replace(/\.png$/i, ".svg");
  return true;
}

/* Keeps every asset URL relative; the site is served from a subpath. */
function memePath(pack, file) {
  if (!file) return "";
  const clean = String(file).replace(/^\/+/, "");
  if (clean.startsWith("assets/") || /^(blob:|data:)/.test(clean)) return clean;
  return `assets/${pack.id}/${clean}`;
}

function gestureFiles(pack, gesture) {
  const files = pack.memes && pack.memes[gesture];
  return Array.isArray(files) ? files : [];
}

function gestureCount(pack) {
  return Object.keys(pack.memes || {}).length || Object.keys(pack.guide || {}).length;
}

function coverFile(pack) {
  const pref = gestureFiles(pack, pack.defaultGesture)[0];
  if (pref) return pref;
  for (const files of Object.values(pack.memes || {})) {
    if (Array.isArray(files) && files[0]) return files[0];
  }
  return "";
}

function guideEntries(pack) {
  return Object.entries(pack.guide || {}).map(([key, entry]) => {
    const label = Array.isArray(entry) ? entry[0] : String(entry || key);
    const how = Array.isArray(entry) ? entry[1] : "";
    return { key, label: label || key, how: how || "" };
  });
}

// --- registry normalisation (tolerant of array or keyed object) ---

const CAMS_LIST = (Array.isArray(CAMS) ? CAMS : Object.values(CAMS || {})).filter(
  (p) => p && typeof p === "object" && p.id && p.memes,
);
const CAM_BY_ID = new Map(CAMS_LIST.map((p) => [p.id, p]));

const SOON_LIST = (Array.isArray(COMING_SOON) ? COMING_SOON : Object.values(COMING_SOON || {}))
  .map((entry) => {
    if (typeof entry === "string") return { id: entry, name: titleCase(entry) };
    return entry && entry.id ? entry : null;
  })
  .filter(Boolean);
const SOON_BY_ID = new Map(SOON_LIST.map((p) => [p.id, p]));

// --- app state ---

const params = new URLSearchParams(location.search);

const state = {
  route: "home",
  pack: null,
  gesture: null,
  raw: null,
  demo: params.get("demo") === "1" || store.get(K.demo) === "1",
  debug: store.get(K.debug) === "1",
  faceDots: store.get(K.faceDots) !== "0",
  handColor: store.get(K.handColor) || DEFAULT_HAND,
  panelOpen: false,
  sidebarOpen: false,
  viewToken: 0,
};

if (params.get("demo") === "1") store.set(K.demo, "1");

state.panelOpen = store.get(K.panel) === "1";

/* DOM nodes that belong to the current cam view; reset on every render. */
const ui = {
  camPane: null,
  canvas: null,
  memePane: null,
  sticker: null,
  hud: null,
  panel: null,
  guide: null,
  panelTab: null,
  demoStage: null,
  demoBadge: null,
  demoEmoji: null,
  demoLabel: null,
  gate: null,
};

const engine = {
  video: null,
  canvas: null,
  ctx: null,
  flowCanvas: null,
  flowCtx: null,
  flowPrev: null,
  flowBuffers: null,
  flowFlip: 0,
  handTask: null,
  faceTask: null,
  poseTask: null,
  detector: null,
  stream: null,
  raf: 0,
  running: false,
  starting: false,
  lastTs: 0,
  frameTs: 0,
  lastVideoTime: -1,
  fps: 0,
};

// --- toast / theme / share / sidebar ---

let toastTimer = 0;

function toast(message) {
  const node = $("#toast");
  if (!node) return;
  node.setAttribute("aria-live", "polite");
  node.setAttribute("role", "status");
  node.textContent = message;
  node.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => node.classList.remove("show"), 2800);
}

function currentTheme() {
  const attr = document.documentElement.dataset.theme;
  if (attr === "dark" || attr === "light") return attr;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function syncThemeButton() {
  const btn = $("#themeBtn");
  if (!btn) return;
  const next = currentTheme() === "dark" ? "light" : "dark";
  btn.setAttribute("aria-label", `Switch to ${next} theme`);
  btn.setAttribute("title", `Switch to ${next} theme`);
}

function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  store.set(K.theme, next);
  syncThemeButton();
}

async function share() {
  const url = location.href;
  try {
    if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
    await navigator.clipboard.writeText(url);
    toast("Link copied");
  } catch {
    toast(url);
  }
}

function syncSidebar() {
  const scrim = $("#scrim");
  const toggle = $("#sidebarToggle");
  const open = state.sidebarOpen;
  const narrow = window.innerWidth <= 900;
  /* index.html and style.css drive the drawer from <html data-sidebar>. */
  document.documentElement.dataset.sidebar = open ? "open" : "closed";
  if (scrim) {
    scrim.classList.toggle("show", open && narrow);
    scrim.dataset.open = String(open && narrow);
    scrim.setAttribute("aria-hidden", String(!(open && narrow)));
  }
  if (toggle) toggle.setAttribute("aria-expanded", String(open));
}

function setSidebar(open, { focusToggle = false, persist = true } = {}) {
  state.sidebarOpen = !!open;
  if (persist) store.set("mc.sidebar", open ? "open" : "closed");
  syncSidebar();
  if (!open && focusToggle) $("#sidebarToggle")?.focus();
}

// --- chrome: nav, breadcrumbs, title ---

function buildNav() {
  const nav = $("#nav");
  if (!nav) return;
  nav.replaceChildren();

  const group = el("div", { class: "nav-group" },
    el("div", { class: "nav-label", text: "Characters" }),
    el("a", { class: "nav-item", href: "#/home", dataset: { id: "home" } },
      el("span", { class: "nav-emoji", "aria-hidden": "true", text: "◆" }),
      el("span", { class: "nav-title", text: "Home" }),
    ),
    ...CAMS_LIST.map((pack) =>
      el("a", { class: "nav-item", href: `#/${pack.id}`, dataset: { id: pack.id } },
        el("span", { class: "nav-emoji", "aria-hidden": "true", text: pack.emoji || "•" }),
        el("span", { class: "nav-title", text: pack.name || titleCase(pack.id) }),
        el("span", { class: "count", text: String(gestureCount(pack)) }),
      ),
    ),
  );
  nav.append(group);
}

function syncNav() {
  const nav = $("#nav");
  if (!nav) return;
  for (const item of nav.querySelectorAll(".nav-item")) {
    if (item.dataset.id === state.route) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
}

function renderCrumbs(parts) {
  const crumbs = $("#crumbs");
  if (!crumbs) return;
  const nodes = [];
  parts.forEach((part, index) => {
    if (index) nodes.push(document.createTextNode(" / "));
    nodes.push(
      part.href
        ? el("a", { href: part.href, text: part.label })
        : el("span", { "aria-current": "page", text: part.label }),
    );
  });
  crumbs.replaceChildren(...nodes);
}

function setTitle(text) {
  document.title = text;
}

// --- home view ---

function homeView() {
  const tiles = el("div", { class: "tiles" });
  for (const pack of CAMS_LIST) tiles.append(camTile(pack));
  for (const entry of SOON_LIST) tiles.append(soonTile(entry));

  return el("div", { class: "home" },
    el("header", { class: "home-hero" },
      el("p", { class: "eyebrow", text: "Gesture camera" }),
      el("h1", { class: "home-title", text: "Meme Cam" }),
      el("p", {
        class: "home-sub",
        text: "Make a face, hold a pose, and your pet reacts. Everything happens in this tab.",
      }),
    ),
    tiles,
    el("p", {
      class: "credits-float",
      text: "No uploads · no accounts · camera stays local",
    }),
  );
}

function camTile(pack) {
  const accent = pack.accent || "#e0803a";
  const cover = coverFile(pack);
  const img = el("img", {
    class: "tile-img",
    src: memePath(pack, cover),
    alt: "",
    loading: "lazy",
    decoding: "async",
    draggable: "false",
  });
  img.addEventListener("error", () => {
    if (!img.isConnected) return;
    if (retrySvg(img)) return;
    img.replaceWith(
      el("div", {
        class: "tile-img",
        "aria-hidden": "true",
        style: `display:grid;place-items:center;font-size:64px;background:linear-gradient(155deg,${accent}55,${accent});`,
        text: pack.emoji || "🐾",
      }),
    );
  });

  return el("a", {
    class: "tile",
    href: `#/${pack.id}`,
    style: `--accent:${accent}`,
    "aria-label": `${pack.name}: ${gestureCount(pack)} gestures`,
  },
    img,
    el("div", { class: "tile-cap" },
      el("span", { class: "tile-avatar", "aria-hidden": "true", text: pack.emoji || "🐾" }),
      el("span", { class: "tile-name", text: pack.name || titleCase(pack.id) }),
      el("span", { class: "tile-tag", text: pack.tagline || "" }),
      el("span", { class: "count", text: String(gestureCount(pack)) }),
    ),
  );
}

function soonTile(entry) {
  const accent = entry.accent || "#8c8378";
  return el("a", {
    class: "tile tile-soon",
    href: `#/${entry.id}`,
    style: `--accent:${accent}`,
    "aria-label": `${entry.name || titleCase(entry.id)} — coming soon`,
  },
    el("div", {
      class: "tile-img",
      "aria-hidden": "true",
      style: `display:grid;place-items:center;font-size:64px;background:linear-gradient(155deg,${accent}33,${accent}88);`,
      text: entry.emoji || "🐾",
    }),
    el("div", { class: "tile-cap" },
      el("span", { class: "tile-avatar", "aria-hidden": "true", text: entry.emoji || "🐾" }),
      el("span", { class: "tile-name", text: entry.name || titleCase(entry.id) }),
      el("span", { class: "tile-tag", text: entry.tagline || "Not in this litter yet" }),
      el("span", { class: "count", text: "Soon" }),
    ),
  );
}

function soonView(entry) {
  return el("div", { class: "home" },
    el("header", { class: "home-hero" },
      el("p", { class: "eyebrow", text: "Coming soon" }),
      el("h1", { class: "home-title", text: entry.name || titleCase(entry.id) }),
      el("p", {
        class: "home-sub",
        text: entry.tagline || "This pet is still in hair and makeup.",
      }),
      el("p", { class: "lede", text: "Not in this litter yet — check the other cameras." }),
      el("p", {}, el("a", { class: "btn", href: "#/home", text: "Back to the cams" })),
    ),
  );
}

// --- cam view ---

function camView(pack) {
  /* A cam switch replaces the whole view: drop references to nodes that just
     left the DOM so showDemoUI/showGate create fresh ones. */
  ui.demoStage = null;
  ui.demoBadge = null;
  ui.demoEmoji = null;
  ui.demoLabel = null;
  ui.gate = null;

  const accent = pack.accent || "#e0803a";
  const stage = el("div", {
    class: "stage",
    style: `--accent:${accent};--hand-line:${state.handColor};--hand-joint:${state.handColor}`,
  });

  const camPane = el("section", {
    class: "pane cam-pane",
    "aria-label": `${pack.name} camera`,
  });
  if (getComputedStyle(camPane).position === "static") camPane.style.position = "relative";

  const canvas = el("canvas", {
    class: "cam-view",
    width: "640",
    height: "480",
    "aria-label": "Mirrored camera feed with hand tracking",
    style: "position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover;background:#0b0a09",
  });
  camPane.append(canvas);

  const memePane = el("section", {
    class: "pane meme-pane loading",
    "aria-label": `${pack.name} reaction`,
    dataset: { fx: "none" },
  });
  const sticker = el("div", { class: "meme-sticker", "aria-hidden": "true" });
  memePane.append(sticker);

  const hud = el("pre", {
    class: "hud",
    "aria-live": "off",
    hidden: !state.debug,
  });
  hud.textContent = "waiting for camera";
  camPane.append(hud);

  stage.append(camPane, memePane);

  const panelTab = el("button", {
    class: "icon-btn panel-tab",
    type: "button",
    "aria-label": "Show character panel",
    "aria-controls": "pack-panel",
    "aria-expanded": "false",
    text: "☰",
    /* .panel-tab has no positioning of its own; float it over the stage so it
       does not become a third flex child. */
    style: "position:absolute;top:14px;right:14px;z-index:4;",
  });
  stage.append(panelTab);
  const panel = buildPanel(pack);
  stage.append(panel);

  ui.camPane = camPane;
  ui.canvas = canvas;
  ui.memePane = memePane;
  ui.sticker = sticker;
  ui.hud = hud;
  ui.panel = panel;
  ui.panelTab = panelTab;
  ui.guide = panel.querySelector(".guide-list");

  panelTab.addEventListener("click", () => setPanel(!state.panelOpen, { focusTab: false }));
  setPanel(state.panelOpen, { persist: false });

  const node = el("div", { class: "cam-view-wrap" },
    stage,
    el("p", {
      class: "credits-float",
      text: "Tracking runs locally · nothing is uploaded",
    }),
  );

  return { node, canvas };
}

function buildPanel(pack) {
  const accent = pack.accent || "#e0803a";
  const count = gestureCount(pack);

  const chips = el("div", { class: "chips" },
    chip("Demo", state.demo, "demo", () => setDemo(!state.demo)),
    chip("Debug", state.debug, "debug", () => setDebug(!state.debug)),
    chip("Face dots", state.faceDots, "face", () => setFaceDots(!state.faceDots)),
  );

  const swatches = el("div", { class: "swatches" });
  for (const color of HAND_PRESETS) {
    swatches.append(
      el("button", {
        class: "swatch",
        type: "button",
        style: `background:${color};`,
        "aria-label": `Hand colour ${color}`,
        "aria-pressed": String(color.toLowerCase() === state.handColor.toLowerCase()),
        onclick: () => setHandColor(color),
      }),
    );
  }
  swatches.append(
    el("input", {
      type: "color",
      class: "swatch-custom",
      value: state.handColor,
      "aria-label": "Custom hand colour",
      style: "width:26px;height:26px;padding:0;border:1px solid rgba(128,128,128,.45);border-radius:50%;background:transparent;cursor:pointer;",
      oninput: (event) => setHandColor(event.target.value),
    }),
  );

  const guide = el("div", { class: "guide-list" });
  for (const entry of guideEntries(pack)) {
    const files = gestureFiles(pack, entry.key);
    const thumb = el("img", {
      class: "guide-thumb",
      src: memePath(pack, files[0] || ""),
      alt: "",
      loading: "lazy",
      decoding: "async",
      draggable: "false",
    });
    thumb.addEventListener("error", () => {
      if (!thumb.isConnected) return;
      if (retrySvg(thumb)) return;
      thumb.replaceWith(
        el("span", {
          class: "guide-thumb",
          "aria-hidden": "true",
          style: `display:grid;place-items:center;background:${accent}33;font-size:18px;`,
          text: pack.emoji || "🐾",
        }),
      );
    });

    const item = el("button", {
      class: "guide-item",
      type: "button",
      dataset: { key: entry.key },
      title: entry.how,
    },
      thumb,
      el("span", { class: "guide-copy" },
        el("span", { class: "guide-name", text: entry.label }),
        el("span", { class: "guide-how", text: entry.how }),
      ),
    );
    item.addEventListener("click", () => forceGesture(entry.key));
    guide.append(item);
  }

  return el("aside", {
    class: "panel",
    id: "pack-panel",
    "aria-label": `${pack.name} panel`,
    dataset: { open: "false" },
    inert: "",
  },
    el("div", { class: "panel-head" },
      el("div", { style: "flex:1;min-width:0;" },
        el("p", { class: "eyebrow", text: "Character" }),
        el("h2", { class: "title", text: pack.name || titleCase(pack.id) }),
        el("p", { class: "lede", text: pack.tagline || "" }),
      ),
      el("button", {
        class: "panel-close icon-btn",
        type: "button",
        "aria-label": "Close character panel",
        text: "✕",
        onclick: () => setPanel(false, { focusTab: true }),
      }),
    ),
    el("div", { class: "panel-controls" },
      el("div", {},
        el("span", { class: "panel-label", text: "View" }),
        chips,
      ),
      el("div", {},
        el("span", { class: "panel-label", text: "Hand skeleton" }),
        swatches,
      ),
    ),
    el("p", {
      class: "guide-note",
      text: `${count} gestures · press 1–9 to force one`,
    }),
    guide,
  );
}

function chip(label, pressed, kind, onToggle) {
  const node = el("button", {
    class: "chip",
    type: "button",
    "aria-pressed": String(!!pressed),
    dataset: { chip: kind },
    text: label,
  });
  node.addEventListener("click", onToggle);
  return node;
}

function syncChips() {
  const values = { demo: state.demo, debug: state.debug, face: state.faceDots };
  for (const node of document.querySelectorAll(".panel .chip[data-chip]")) {
    node.setAttribute("aria-pressed", String(!!values[node.dataset.chip]));
  }
  if (ui.hud) ui.hud.hidden = !state.debug;
  if (ui.demoBadge) ui.demoBadge.hidden = !state.demo;
}

function setPanel(open, { persist = true, focusTab = false } = {}) {
  state.panelOpen = !!open;
  if (persist) store.set(K.panel, open ? "1" : "0");
  const panel = ui.panel;
  if (panel) {
    panel.classList.toggle("open", !!open);
    panel.dataset.open = open ? "true" : "false";
    if (open) panel.removeAttribute("inert");
    else panel.setAttribute("inert", "");
  }
  if (ui.panelTab) ui.panelTab.setAttribute("aria-expanded", String(!!open));
  if (!open && focusTab && panel?.contains(document.activeElement)) ui.panelTab?.focus();
}

// --- meme pane ---

function preloadPack(pack) {
  for (const files of Object.values(pack.memes || {})) {
    if (!Array.isArray(files)) continue;
    for (const file of files) {
      const img = new Image();
      img.decoding = "async";
      img.src = memePath(pack, file);
    }
  }
}

function memeLabel(pack, gesture) {
  const entry = pack.guide?.[gesture];
  if (Array.isArray(entry) && entry[0]) return entry[0];
  return gesture;
}

function fallbackMedia(pack, gesture, label) {
  const accent = pack.accent || "#e0803a";
  return el("div", {
    class: "meme-media meme-fallback",
    role: "img",
    "aria-label": `${label} meme (image unavailable)`,
    dataset: { gesture },
    style: `display:grid;place-items:center;align-content:center;gap:14px;text-align:center;padding:24px;color:#fff;background:linear-gradient(150deg,${accent},${accent}aa 55%,#16130f);`,
  },
    el("span", { "aria-hidden": "true", style: "font-size:86px;line-height:1;", text: pack.stickers?.[gesture] || pack.emoji || "🐾" }),
    el("span", { style: "font-size:12px;letter-spacing:.12em;text-transform:uppercase;opacity:.9;", text: label }),
  );
}

function renderMeme(gesture, { force = false } = {}) {
  const pack = state.pack;
  if (!pack || !ui.memePane || !gesture) return;
  if (!force && ui.memePane.dataset.gesture === gesture) return;

  const pane = ui.memePane;
  const label = memeLabel(pack, gesture);
  const files = gestureFiles(pack, gesture);
  const file = files.length ? files[Math.floor(Math.random() * files.length)] : "";
  const fx = pack.fx?.[gesture] || "none";

  pane.dataset.fx = fx;
  pane.dataset.gesture = gesture;
  pane.classList.add("loading");

  for (const old of pane.querySelectorAll(".meme-media")) old.remove();

  let media;
  if (file) {
    media = el("img", {
      class: "meme-media swap",
      src: memePath(pack, file),
      alt: `${label} meme`,
      draggable: "false",
      decoding: "async",
    });
    media.addEventListener("load", () => {
      if (media.isConnected && pane.querySelector(".meme-media") === media) {
        pane.classList.remove("loading");
      }
    });
    media.addEventListener("error", () => {
      if (!media.isConnected) return;
      if (retrySvg(media)) return;
      const card = fallbackMedia(pack, gesture, label);
      if (pane.querySelector(".meme-media") === media) pane.classList.remove("loading");
      media.replaceWith(card);
    });
  } else {
    media = fallbackMedia(pack, gesture, label);
    pane.classList.remove("loading");
  }

  pane.insertBefore(media, ui.sticker);
  if (media.tagName === "IMG" && media.complete && media.naturalWidth > 0) {
    pane.classList.remove("loading");
  }
  if (ui.sticker) ui.sticker.textContent = pack.stickers?.[gesture] || "";
  syncGuide(gesture);
  updateHud();
}

function syncGuide(gesture) {
  if (!ui.guide) return;
  for (const item of ui.guide.querySelectorAll(".guide-item")) {
    const active = item.dataset.key === gesture;
    item.classList.toggle("active", active);
    if (active) item.setAttribute("aria-current", "true");
    else item.removeAttribute("aria-current");
  }
}

// --- demo mode ---

let demoTimer = 0;
let demoIndex = 0;

function showDemoUI(pack) {
  if (!ui.camPane) return;
  setCanvasVisible(false);
  if (ui.gate) {
    ui.gate.remove();
    ui.gate = null;
  }
  if (!ui.demoStage) {
    ui.demoEmoji = el("div", {
      class: "demo-emoji",
      "aria-hidden": "true",
      style: "font-size:clamp(72px,16vw,132px);line-height:1;filter:drop-shadow(0 14px 28px rgba(0,0,0,.28));",
      text: pack.emoji || "🐾",
    });
    ui.demoLabel = el("p", {
      class: "lede",
      style: "margin:0;font-size:clamp(16px,2.4vw,22px);color:inherit;",
      text: "warming up",
    });
    ui.demoStage = el("div", {
      class: "demo-stage",
      style: `position:absolute;inset:0;z-index:2;display:grid;place-items:center;align-content:center;gap:14px;padding:28px;text-align:center;color:#f7f4ed;background:radial-gradient(120% 90% at 50% 0%,${pack.accent || "#e0803a"}cc,rgba(18,16,14,.96) 62%);`,
    },
      el("p", { class: "eyebrow", style: "margin:0;color:inherit;opacity:.75;", text: "Demo · camera off" }),
      ui.demoEmoji,
      ui.demoLabel,
      el("p", {
        class: "lede",
        style: "margin:0;max-width:36ch;font-size:13px;line-height:1.5;color:inherit;opacity:.72;",
        text: "A canned tour of the pack. Allow the camera whenever you want to play for real.",
      }),
      el("button", {
        class: "btn",
        type: "button",
        text: "Use camera",
        onclick: () => setDemo(false),
      }),
    );
    ui.camPane.append(ui.demoStage);
  }
  if (!ui.demoBadge) {
    ui.demoBadge = el("div", { class: "demo-badge", text: "Demo" });
    ui.camPane.append(ui.demoBadge);
  }
  updateDemoUI(state.gesture);
}

function hideDemoUI() {
  if (ui.demoStage) ui.demoStage.remove();
  if (ui.demoBadge) ui.demoBadge.remove();
  ui.demoStage = null;
  ui.demoBadge = null;
  ui.demoEmoji = null;
  ui.demoLabel = null;
  setCanvasVisible(true);
}

function updateDemoUI(gesture) {
  if (!ui.demoStage) return;
  const pack = state.pack;
  if (!pack) return;
  if (ui.demoEmoji) {
    ui.demoEmoji.textContent = pack.stickers?.[gesture] || pack.emoji || "🐾";
  }
  if (ui.demoLabel) {
    ui.demoLabel.textContent = gesture ? memeLabel(pack, gesture) : "warming up";
  }
}

function stopDemoCycle() {
  if (demoTimer) window.clearInterval(demoTimer);
  demoTimer = 0;
}

function startDemoCycle() {
  stopDemoCycle();
  const pack = state.pack;
  if (!pack) return;
  const keys = Object.keys(pack.guide || {});
  if (!keys.length) {
    showGesture(pack.defaultGesture, { force: true });
    return;
  }
  const found = keys.indexOf(state.gesture || pack.defaultGesture);
  demoIndex = found >= 0 ? found : 0;
  showGesture(keys[demoIndex], { force: true });
  demoTimer = window.setInterval(() => {
    if (!state.demo || !state.pack || !ui.demoStage) {
      stopDemoCycle();
      return;
    }
    const live = Object.keys(state.pack.guide || {});
    if (!live.length) return;
    demoIndex = (demoIndex + 1) % live.length;
    showGesture(live[demoIndex], { force: true });
  }, 2800);
}

function setDemo(on) {
  const enable = !!on;
  if (enable) {
    state.demo = true;
    store.set(K.demo, "1");
    stopCamera();
    if (isCamRoute() && state.pack) {
      showDemoUI(state.pack);
      startDemoCycle();
    }
  } else {
    state.demo = false;
    store.set(K.demo, "0");
    stopDemoCycle();
    hideDemoUI();
    if (isCamRoute()) ensureCamera();
  }
  syncChips();
}

// --- gesture / options ---

function setDebug(on) {
  state.debug = !!on;
  store.set(K.debug, on ? "1" : "0");
  syncChips();
  updateHud();
}

function setFaceDots(on) {
  state.faceDots = !!on;
  store.set(K.faceDots, on ? "1" : "0");
  syncChips();
}

function setHandColor(color) {
  if (!/^#[0-9a-f]{3,8}$/i.test(color || "")) return;
  state.handColor = color;
  store.set(K.handColor, color);
  const stage = $(".stage");
  if (stage) {
    stage.style.setProperty("--hand-line", color);
    stage.style.setProperty("--hand-joint", color);
  }
  for (const node of document.querySelectorAll(".panel .swatches .swatch")) {
    const label = (node.getAttribute("aria-label") || "").toLowerCase();
    node.setAttribute("aria-pressed", String(label.endsWith(color.toLowerCase())));
  }
  const custom = $(".panel .swatch-custom");
  if (custom && custom.value !== color) custom.value = color;
}

function showGesture(gesture, { force = false } = {}) {
  if (!gesture) return;
  if (!force && gesture === state.gesture) return;
  state.gesture = gesture;
  deb.current = gesture;
  renderMeme(gesture, { force });
  updateDemoUI(gesture);
  updateHud();
}

function forceGesture(key) {
  const pack = state.pack;
  if (!pack || !(key in (pack.guide || {}))) return;
  deb.pending = null;
  deb.streak = 0;
  deb.defaultSince = 0;
  deb.window.length = 0;
  showGesture(key, { force: true });
}

// --- debounce ---

const deb = {
  mode: "streak",
  stableFrames: 5,
  fallbackMs: 600,
  voteSize: 9,
  majority: 5,
  current: null,
  pending: null,
  streak: 0,
  defaultSince: 0,
  window: [],
};

function resetDebounce(pack) {
  const cfg = pack.debounce || {};
  deb.mode = cfg.mode === "vote" ? "vote" : "streak";
  deb.stableFrames = Math.max(1, cfg.stableFrames ?? 5);
  deb.fallbackMs = Math.max(0, cfg.fallbackMs ?? 600);
  deb.voteSize = Math.max(3, cfg.window ?? cfg.voteWindow ?? 9);
  deb.majority = clamp(cfg.majority ?? Math.floor(deb.voteSize / 2) + 1, 1, deb.voteSize);
  deb.current = state.gesture ?? pack.defaultGesture ?? null;
  deb.pending = null;
  deb.streak = 0;
  deb.defaultSince = 0;
  deb.window.length = 0;
}

function commitGesture(gesture) {
  deb.current = gesture;
  return gesture;
}

/* raw -> shown. Returns the gesture that should be on screen; commits only
   when the switch rule is satisfied. */
function debounceStep(raw, now) {
  const pack = state.pack;
  if (!pack) return null;
  const def = pack.defaultGesture;
  if (!raw) return deb.current;
  if (raw === deb.current) {
    deb.pending = null;
    deb.streak = 0;
    deb.defaultSince = 0;
    if (deb.mode === "vote") deb.window.length = 0;
    return deb.current;
  }

  if (deb.mode === "vote") {
    deb.window.push(raw);
    while (deb.window.length > deb.voteSize) deb.window.shift();

    if (raw === def) {
      if (!deb.defaultSince) deb.defaultSince = now;
      if (now - deb.defaultSince >= deb.fallbackMs) {
        deb.window.length = 0;
        deb.defaultSince = 0;
        return commitGesture(def);
      }
    } else {
      deb.defaultSince = 0;
    }

    const counts = new Map();
    let best = null;
    let bestCount = 0;
    for (const g of deb.window) {
      if (g === def) continue;
      const n = (counts.get(g) || 0) + 1;
      counts.set(g, n);
      if (n > bestCount) {
        bestCount = n;
        best = g;
      }
    }
    const total = deb.window.length;
    if (best && total >= deb.majority && bestCount >= deb.majority) {
      deb.window.length = 0;
      deb.defaultSince = 0;
      return commitGesture(best);
    }
    return deb.current;
  }

  // streak
  if (raw === def) {
    if (!deb.defaultSince) deb.defaultSince = now;
    deb.pending = null;
    deb.streak = 0;
    if (now - deb.defaultSince >= deb.fallbackMs) {
      deb.defaultSince = 0;
      return commitGesture(def);
    }
    return deb.current;
  }

  deb.defaultSince = 0;
  if (deb.pending === raw) deb.streak += 1;
  else {
    deb.pending = raw;
    deb.streak = 1;
  }
  if (deb.streak >= deb.stableFrames) {
    deb.pending = null;
    deb.streak = 0;
    return commitGesture(raw);
  }
  return deb.current;
}

// --- HUD + canvas overlay ---

function updateHud() {
  if (!ui.hud || !state.debug) return;
  const fps = engine.fps ? Math.round(engine.fps) : 0;
  const lines = [
    `showing ${state.gesture ?? "—"}   raw ${state.raw ?? "—"}   ${fps} fps`,
  ];
  if (engine.detector && typeof engine.detector.debug === "function") {
    try {
      const out = engine.detector.debug();
      if (Array.isArray(out)) lines.push(...out.map(String));
      else if (out) lines.push(String(out));
    } catch {
      lines.push("debug() unavailable");
    }
  }
  ui.hud.textContent = lines.join("\n");
}

function drawOverlay(canvas, hands, face) {
  const ctx = engine.ctx;
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const scale = clamp(Math.min(w, h) / 480, 0.6, 2.5);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (Array.isArray(hands) && hands.length) {
    ctx.strokeStyle = state.handColor;
    ctx.fillStyle = state.handColor;
    ctx.lineWidth = clamp(3 * scale, 1.5, 5);
    ctx.globalAlpha = 0.92;
    for (const landmarks of hands) {
      if (!landmarks || landmarks.length < 21) continue;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        const p = landmarks[a];
        const q = landmarks[b];
        if (!p || !q) continue;
        ctx.moveTo(p.x * w, p.y * h);
        ctx.lineTo(q.x * w, q.y * h);
      }
      ctx.stroke();
      for (let i = 0; i < landmarks.length; i += 1) {
        const p = landmarks[i];
        if (!p) continue;
        const r = (i % 4 === 0 ? 4.6 : 3.4) * scale;
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (state.faceDots && face?.landmarks?.length) {
    ctx.fillStyle = "rgba(255,255,255,.72)";
    const r = clamp(1.6 * scale, 1, 3);
    for (const index of FACE_DOT_INDICES) {
      const p = face.landmarks[index];
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

// --- camera engine: media, gate, lifecycle ---

function isCamRoute() {
  return CAM_BY_ID.has(state.route);
}

function ensureVideo() {
  if (engine.video) return engine.video;
  const video = el("video", {
    class: "cam-video-src",
    playsinline: "",
    autoplay: "",
    muted: "",
    "aria-hidden": "true",
    tabindex: "-1",
    /* Attached and technically visible: iOS stops decoding detached video. */
    style: "position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:.001;pointer-events:none;border:0;z-index:-1;",
  });
  video.muted = true;
  video.setAttribute("playsinline", "");
  (document.getElementById("app") || document.body).append(video);
  engine.video = video;
  return video;
}

function stopStream(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      /* already ended */
    }
  }
}

function stopCamera() {
  engine.running = false;
  if (engine.raf) cancelAnimationFrame(engine.raf);
  engine.raf = 0;
  stopStream(engine.stream);
  engine.stream = null;
  if (engine.video) {
    try {
      engine.video.pause();
    } catch {
      /* ignore */
    }
    engine.video.srcObject = null;
  }
  engine.detector = null;
  engine.detectorPack = null;
  engine.flowPrev = null;
  engine.lastVideoTime = -1;
  engine.lastTs = 0;
  engine.frameTs = 0;
  engine.fps = 0;
  setCanvasVisible(!state.demo);
}

function waitMetadata(video) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener("loadedmetadata", done);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, 2500);
    video.addEventListener("loadedmetadata", done);
  });
}

function cameraErrorCopy(err) {
  if (!window.isSecureContext) {
    return "The camera needs a secure page. Open this site over https (or localhost), then try again.";
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return "This browser does not expose a camera API. Try a current Chrome, Safari or Edge.";
  }
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera access is blocked. Allow this site in the browser's address-bar settings, then try again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No usable camera was found on this device.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "The camera is busy in another app. Close that app and try again.";
  }
  return "The camera could not start. Check the browser settings and try again.";
}

function showGate({ message = "", busy = false, error = false } = {}) {
  if (!ui.camPane) return;
  if (ui.demoStage) hideDemoUI();

  let gate = ui.gate;
  if (!gate) {
    gate = el("div", {
      class: "cam-overlay",
      role: "group",
      "aria-label": "Camera",
    });
    ui.camPane.append(gate);
    ui.gate = gate;
    if (getComputedStyle(gate).position === "static") {
      gate.style.position = "absolute";
      gate.style.inset = "0";
      gate.style.zIndex = "3";
      gate.style.display = "flex";
      gate.style.flexDirection = "column";
      gate.style.alignItems = "center";
      gate.style.justifyContent = "center";
      gate.style.gap = "16px";
      gate.style.padding = "28px";
      gate.style.textAlign = "center";
      gate.style.color = "#f7f4ed";
      gate.style.background = "linear-gradient(180deg, rgba(18,16,14,.2), rgba(18,16,14,.78))";
    }
  }

  gate.replaceChildren(
    el("p", { class: "eyebrow", text: "Camera" }),
    busy
      ? el("div", { class: "status", role: "status", "aria-live": "polite" },
        el("span", { class: "spinner", "aria-hidden": "true" }),
        el("span", { text: message }),
      )
      : el("p", { role: "status", text: message }),
    el("div", { style: "display:flex;flex-wrap:wrap;gap:10px;justify-content:center;" },
      el("button", {
        class: "btn",
        type: "button",
        text: busy ? "Starting…" : error ? "Try again" : "Allow camera",
        disabled: busy ? true : null,
        onclick: () => ensureCamera({ force: true }),
      }),
      el("button", {
        class: "btn-ghost",
        type: "button",
        text: "Watch demo",
        onclick: () => setDemo(true),
      }),
    ),
  );
}

async function ensureCamera({ force = false } = {}) {
  if (!isCamRoute() || state.demo || !state.pack) return;
  if (engine.stream || engine.starting) return;
  const pack = state.pack;

  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    showGate({ message: cameraErrorCopy(), error: true });
    return;
  }

  let granted = false;
  let denied = false;
  if (navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({ name: "camera" });
      granted = status.state === "granted";
      denied = status.state === "denied";
    } catch {
      granted = store.get(K.camAllowed) === "1";
    }
  } else {
    granted = store.get(K.camAllowed) === "1";
  }

  if (state.pack !== pack || state.demo || !isCamRoute()) return;
  if (denied && !force) {
    showGate({ message: cameraErrorCopy({ name: "NotAllowedError" }), error: true });
    return;
  }
  if (granted || force) {
    await startCamera();
    return;
  }
  showGate({
    message: "Turn on the camera to play for real. Nothing is recorded or uploaded.",
  });
}

async function startCamera() {
  const pack = state.pack;
  if (!pack || engine.starting || engine.stream || !isCamRoute() || state.demo) return;
  const token = state.viewToken;
  engine.starting = true;
  showGate({ message: "Waiting for camera…", busy: true });

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    if (token !== state.viewToken || state.pack !== pack || state.demo) {
      stopStream(stream);
      return;
    }
    engine.stream = stream;

    const video = ensureVideo();
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      /* Safari occasionally resolves playback after metadata; metadata wait covers it */
    }
    if (!video.videoWidth) await waitMetadata(video);
    if (token !== state.viewToken || state.pack !== pack || state.demo) {
      stopCamera();
      return;
    }
    if (!video.videoWidth) throw Object.assign(new Error("no frames"), { name: "NotReadableError" });

    store.set(K.camAllowed, "1");
    state.demo = false;
    store.set(K.demo, "0");
    stopDemoCycle();
    hideDemoUI();
    showGate({ message: "Loading hand tracking…", busy: true });

    const canvas = ui.canvas;
    if (!canvas) {
      stopCamera();
      return;
    }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    setCanvasVisible(true);
    engine.canvas = canvas;
    engine.ctx = canvas.getContext("2d", { alpha: false });

    await applyOptions(pack.landmarkerOptions || {});
    let tasks;
    try {
      const poseTask = pack.needs?.pose ? getTask("pose") : Promise.resolve(null);
      tasks = await Promise.all([getTask("hand"), getTask("face"), poseTask]);
    } catch {
      if (token === state.viewToken) {
        showGate({
          message: "The vision models could not load. Check the connection, then try again.",
          error: true,
        });
      }
      stopCamera();
      return;
    }
    if (token !== state.viewToken || state.pack !== pack || state.demo) {
      stopCamera();
      return;
    }
    engine.handTask = tasks[0] || null;
    engine.faceTask = tasks[1] || null;
    engine.poseTask = tasks[2] || null;

    resetDebounce(pack);
    await loadDetector(pack, token);
    if (token !== state.viewToken || state.pack !== pack || state.demo) {
      stopCamera();
      return;
    }
    if (ui.gate) {
      ui.gate.remove();
      ui.gate = null;
    }

    engine.lastVideoTime = -1;
    engine.lastTs = 0;
    engine.frameTs = 0;
    engine.flowPrev = null;
    engine.fps = 0;
    engine.running = true;
    cancelAnimationFrame(engine.raf);
    engine.raf = requestAnimationFrame(tick);
    syncChips();
    updateHud();
  } catch (err) {
    stopStream(stream);
    if (engine.stream === stream) {
      engine.stream = null;
      if (engine.video) engine.video.srcObject = null;
    }
    if (token === state.viewToken && !state.demo) {
      showGate({ message: cameraErrorCopy(err), error: true });
    }
  } finally {
    engine.starting = false;
    if (token === state.viewToken) {
      syncChips();
    } else if (isCamRoute() && !state.demo && !engine.stream) {
      /* The view changed mid-request; re-evaluate for the view that is up now. */
      ensureCamera();
    }
  }
}

async function loadDetector(pack, token) {
  if (engine.detector && engine.detectorPack === pack) return;
  engine.detector = null;
  engine.detectorPack = null;
  try {
    const detector = await Promise.resolve(pack.createDetector());
    if (token !== state.viewToken || state.pack !== pack) return;
    engine.detector = detector || null;
    engine.detectorPack = pack;
    resetDebounce(pack);
    showGesture(pack.defaultGesture || null, { force: true });
  } catch {
    if (token === state.viewToken) toast("Tracking could not start for this pack.");
  }
}

// --- frame loop ---

function readFlow(canvas, dt) {
  if (!engine.flowCanvas) {
    engine.flowCanvas = document.createElement("canvas");
    engine.flowCanvas.width = FLOW_W;
    engine.flowCanvas.height = FLOW_H;
    engine.flowCtx = engine.flowCanvas.getContext("2d", { willReadFrequently: true });
  }
  const flowCtx = engine.flowCtx;
  if (!flowCtx) return null;
  flowCtx.drawImage(canvas, 0, 0, FLOW_W, FLOW_H);
  const pixels = flowCtx.getImageData(0, 0, FLOW_W, FLOW_H).data;
  const count = FLOW_W * FLOW_H;
  if (!engine.flowBuffers) {
    engine.flowBuffers = [new Float32Array(count), new Float32Array(count)];
  }
  engine.flowFlip = 1 - engine.flowFlip;
  const gray = toGray(pixels, count, engine.flowBuffers[engine.flowFlip]);
  let flow = null;
  if (engine.flowPrev) {
    flow = flowSignal(engine.flowPrev, gray, FLOW_W, FLOW_H);
    if (flow) {
      const scaled = flow.magnitude * (33.3 / dt);
      flow.magnitude = Number.isFinite(scaled) ? scaled : 0;
    }
  }
  engine.flowPrev = gray;
  return flow;
}

function tick() {
  if (!engine.running) return;
  engine.raf = requestAnimationFrame(tick);

  const video = engine.video;
  const canvas = engine.canvas;
  const pack = state.pack;
  if (!video || !canvas || !pack) return;
  if (video.readyState < 2 || !video.videoWidth) return;
  if (video.currentTime === engine.lastVideoTime) return;
  engine.lastVideoTime = video.currentTime;

  const now = performance.now();
  const previous = engine.frameTs;
  const dt = previous ? Math.max(1, now - previous) : 33.3;
  engine.frameTs = now;
  const ts = Math.max(now, engine.lastTs + 1);
  engine.lastTs = ts;
  engine.fps = previous
    ? (engine.fps ? engine.fps * 0.85 + (1000 / dt) * 0.15 : 1000 / dt)
    : 30;

  if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    engine.ctx = null;
  }
  if (!engine.ctx) engine.ctx = canvas.getContext("2d", { alpha: false });
  const draw = engine.ctx;
  if (!draw) return;

  const token = state.viewToken;
  const w = canvas.width;
  const h = canvas.height;

  /* Mirror in the draw transform, never with CSS: MediaPipe reads this same
     canvas, so landmarks and overlay share one coordinate space. */
  draw.setTransform(-1, 0, 0, 1, w, 0);
  draw.drawImage(video, 0, 0, w, h);
  draw.setTransform(1, 0, 0, 1, 0, 0);

  /* Read flow before the overlay is painted so the skeleton does not count
     as motion. */
  const flow = pack.needs?.flow ? readFlow(canvas, dt) : null;

  let hands = [];
  let face = null;
  let pose = null;
  try {
    if (pack.needs?.pose && engine.poseTask) {
      const result = engine.poseTask.detectForVideo(canvas, ts);
      pose = result?.landmarks?.[0] || result?.poseLandmarks?.[0] || null;
    }
    if (engine.handTask) {
      const result = engine.handTask.detectForVideo(canvas, ts);
      hands = result?.landmarks || [];
    }
    if (engine.faceTask) {
      const result = engine.faceTask.detectForVideo(canvas, ts);
      if (result?.faceLandmarks?.length) {
        face = {
          landmarks: result.faceLandmarks[0],
          blendshapes: result.faceBlendshapes?.[0]?.categories || [],
          matrix: result.facialTransformationMatrixes?.[0] || null,
        };
      }
    }
  } catch {
    /* one dropped frame is not fatal; the next one usually recovers */
  }

  if (token !== state.viewToken || engine.canvas !== canvas || state.pack !== pack) return;

  const ctx = { now: ts, hands, face, pose, flow, frameW: w, frameH: h };
  let raw = null;
  if (engine.detector) {
    try {
      raw = engine.detector.update(ctx);
    } catch {
      raw = null;
    }
  }
  if (typeof raw !== "string" || !raw) raw = state.gesture || pack.defaultGesture || null;
  state.raw = raw;

  const next = debounceStep(raw, ts);
  if (next && next !== state.gesture) showGesture(next);

  drawOverlay(canvas, hands, face);
  updateHud();
}

// --- router ---

function readHashId() {
  return location.hash.replace(/^#/, "").replace(/^\/+|\/+$/g, "").toLowerCase();
}

function route() {
  let id = readHashId();
  if (!id) {
    const last = store.get(K.lastCam);
    id = CAM_BY_ID.has(last) ? last : "home";
  } else if (id !== "home" && !CAM_BY_ID.has(id) && !SOON_BY_ID.has(id)) {
    id = "home";
  }
  const canonical = `#/${id}`;
  if (location.hash !== canonical) history.replaceState(null, "", canonical);
  if (CAM_BY_ID.has(id)) store.set(K.lastCam, id);
  renderRoute(id);
}

let hasRendered = false;

function setCanvasVisible(visible) {
  if (!ui.canvas) return;
  ui.canvas.hidden = !visible;
  /* .cam-pane canvas sets display:block, which would beat UA [hidden]. */
  ui.canvas.style.display = visible ? "block" : "none";
}

function resetCamRefs() {
  ui.camPane = null;
  ui.canvas = null;
  ui.memePane = null;
  ui.sticker = null;
  ui.hud = null;
  ui.panel = null;
  ui.guide = null;
  ui.panelTab = null;
  ui.demoStage = null;
  ui.demoBadge = null;
  ui.demoEmoji = null;
  ui.demoLabel = null;
  ui.gate = null;
}

function renderRoute(id) {
  const view = $("#view");
  if (!view) return;

  const cam = CAM_BY_ID.get(id) || null;
  const soon = SOON_BY_ID.get(id) || null;
  const wasCam = !!CAM_BY_ID.get(state.route);

  state.viewToken += 1;
  const token = state.viewToken;

  if (wasCam && !cam) {
    stopDemoCycle();
    stopCamera();
    resetCamRefs();
  }

  state.route = id;

  if (cam) {
    const changed = state.pack !== cam;
    if (changed) {
      state.gesture = null;
      state.raw = null;
      deb.pending = null;
      deb.streak = 0;
      deb.defaultSince = 0;
      deb.window.length = 0;
    }
    state.pack = cam;
    document.documentElement.style.setProperty("--accent", cam.accent || "#e0803a");

    const built = camView(cam);
    view.replaceChildren(built.node);
    engine.canvas = built.canvas;
    engine.ctx = null;
    if (engine.video?.videoWidth) {
      built.canvas.width = engine.video.videoWidth;
      built.canvas.height = engine.video.videoHeight;
    }
    engine.lastVideoTime = -1;
    engine.flowPrev = null;

    preloadPack(cam);
    state.gesture = null;
    resetDebounce(cam);
    showGesture(cam.defaultGesture, { force: true });

    if (state.demo) {
      showDemoUI(cam);
      startDemoCycle();
    } else if (engine.stream) {
      loadDetector(cam, token);
    } else {
      showGate({ message: "Checking the camera…", busy: true });
      ensureCamera();
    }

    setTitle(`${cam.name || titleCase(cam.id)} — Meme Cam`);
    renderCrumbs([
      { label: "Home", href: "#/home" },
      { label: cam.name || titleCase(cam.id) },
    ]);
  } else {
    state.pack = null;
    state.gesture = null;
    state.raw = null;
    engine.canvas = null;
    engine.ctx = null;
    document.documentElement.style.removeProperty("--accent");
    view.replaceChildren(soon ? soonView(soon) : homeView());
    setTitle(soon ? `${soon.name || titleCase(soon.id)} — Meme Cam` : "Meme Cam");
    renderCrumbs(
      soon
        ? [{ label: "Home", href: "#/home" }, { label: soon.name || titleCase(soon.id) }]
        : [{ label: "Home" }],
    );
  }

  syncNav();
  syncChips();
  if (hasRendered && window.matchMedia?.("(max-width: 900px)").matches) setSidebar(false);
  hasRendered = true;
}

// --- keyboard + boot ---

function onKeydown(event) {
  if (event.defaultPrevented) return;
  if (event.key === "Escape") {
    if (state.panelOpen) {
      setPanel(false, { focusTab: true });
      event.preventDefault();
      return;
    }
    if (state.sidebarOpen) {
      setSidebar(false, { focusToggle: true });
      event.preventDefault();
      return;
    }
  }
  if (!isCamRoute() || !state.pack) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (!/^[1-9]$/.test(event.key)) return;
  const target = event.target;
  const tag = target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
  const keys = Object.keys(state.pack.guide || {});
  const key = keys[Number(event.key) - 1];
  if (!key) return;
  event.preventDefault();
  forceGesture(key);
}

function wireChrome() {
  $("#themeBtn")?.addEventListener("click", toggleTheme);
  $("#shareBtn")?.addEventListener("click", share);
  $("#sidebarToggle")?.addEventListener("click", () => setSidebar(!state.sidebarOpen));
  $("#scrim")?.addEventListener("click", () => setSidebar(false));
  window.addEventListener("hashchange", route);
  document.addEventListener("keydown", onKeydown);
  window.addEventListener("pagehide", () => {
    stopDemoCycle();
    stopCamera();
  });
}

function boot() {
  ensureVideo();
  buildNav();
  syncThemeButton();
  state.sidebarOpen = document.documentElement.dataset.sidebar !== "closed";
  syncSidebar();
  wireChrome();

  const toastNode = $("#toast");
  if (toastNode) {
    toastNode.setAttribute("aria-live", "polite");
    toastNode.setAttribute("role", "status");
  }

  route();
  window.__mc = {
    force: forceGesture,
    get active() {
      return state.gesture;
    },
    engine,
  };
}

boot();
