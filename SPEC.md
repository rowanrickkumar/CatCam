# MEMECAM — build spec (read fully before writing code)

A gesture-activated meme camera. MediaPipe tracks your hands + face in the
browser; a per-character "pack" maps poses to reaction memes. No backend, no
build step, no npm dependencies in shipped code. Static ES modules.

## Hard constraints

- **Vanilla ES modules, no bundler, no framework, no npm imports.** Only
  external network deps allowed: MediaPipe tasks-vision (jsDelivr) and Google
  Fonts.
- **Every URL is relative** (`./app.js`, `assets/cat/x.png`). The site is served
  from a subpath (`https://<user>.github.io/memecam/`), so a leading `/` breaks
  production. Never emit root-absolute paths.
- Camera requires a secure context; that is the host's job, not ours.
- Target: Chrome/Safari/Edge desktop, plus a usable narrow/mobile layout.
- No `alert()`. No console spam. Comments explain *why*, not *what*.

## Files and ownership (do not edit files you do not own)

| File | Owner | Purpose |
|---|---|---|
| `core.js` | A | pure math + hand/face features, DOM-free, Node-testable |
| `tests/core.test.mjs` | A | `node --test` coverage of core |
| `mp.js` | B | MediaPipe loader (GPU→CPU fallback) |
| `flow.js` | B | optical flow (block matching) for the spin gesture |
| `tests/flow.test.mjs` | B | `node --test` coverage of flow |
| `packs/registry.js`, `packs/{cat,dog,hamster}.js` | C | detectors + content tables |
| `index.html`, `style.css` | D | markup + design system |
| `app.js` | E | router, camera engine, loop, debounce, UI |
| `assets/**` | F | meme images + manifest |
| `package.json`, `README.md`, deploy | lead | — |

## Module contracts (exact)

### `core.js` (A)

```js
export function pt(lm)                      // {x,y,z}
export function add(a,b) / sub(a,b) / scale(a,k) / mid(a,b)
export function dist(a,b)                   // 3D
export function dist2(a,b)                  // xy only
export function angleDeg(v1,v2)             // 0..180, handles zero vectors
export function fingerExtended(pts,mcp,pip,tip)  // angle at pip < 45°
export function handPoints(landmarks)       // landmarks -> [{x,y,z}]
export function fingerStates(pts)           // {indexUp,middleUp,ringUp,pinkyUp,curledCount}
export function indexOnly(h)                // index up, other three down
export function rot(matrix,row,col)         // column-major 4x4 access
export function yawFromMatrix(m)            // deg, atan2(-r20, hypot(r00,r10))
export function pitchFromMatrix(m)          // deg, atan2(r21, r22)
export function rollFromMatrix(m)           // deg, atan2(r10, r00)
export function pitchYawFromMatrix(m)       // {pitch,yaw}, gimbal-safe
export function asinYawFromMatrix(m)        // deg, asin(clamp(r02))
export function percentile(values,q)        // numpy-linear
export function median(values) / medianOf(values)
export function clamp(v,lo,hi)
export function fmt(v,digits=2) / signed(v,digits=1)
```

Notes: `fingerExtended` must use the bone-angle test, not tip distance —
distance breaks when the palm rotates. `rot` reads MediaPipe's packed
column-major matrix: `data[col*rows+row]`.

### `mp.js` (B)

```js
export async function getTask(kind)        // "hand" | "face" | "pose", memoized
export async function applyOptions(opts)   // {hand?,face?} confidence overrides
```

`@mediapipe/tasks-vision@0.10.14` from jsDelivr; WASM from the same version.
Models are local: `models/hand_landmarker.task`, `models/face_landmarker.task`,
`models/pose_landmarker_lite.task`. runningMode `"VIDEO"`. Hand: `numHands: 2`.
Face: `numFaces: 1`, `outputFaceBlendshapes: true`,
`outputFacialTransformationMatrixes: true`. Pose: `numPoses: 1`. Try delegate
`"GPU"`, retry `"CPU"` on throw. Memoize the FilesetResolver and each task.

### `flow.js` (B)

```js
export const FLOW_W=160, FLOW_H=90
export function toGray(rgba, n=FLOW_W*FLOW_H)      // OpenCV BGR2GRAY weights
export function flowSignal(prev,cur,w,h)           // -> {magnitude,coherence}
```

8px blocks, ±10 x / ±2 y search, SAD, subpixel parabola, skip low-gradient
blocks and fill from neighbours, 3×3 median. `magnitude` = mean |flow_x|,
`coherence` = share of moving blocks (|v|>0.4) agreeing on direction when
≥15% are moving. Keep it allocation-light; called every frame.

### Pack shape (C)

```js
export default {
  id: "cat", name: "Meowmeow", tagline: "one line for the home card",
  emoji: "🐱", accent: "#e0803a",
  defaultGesture: "pokerCat",
  needs: { flow: true, pose: false },
  landmarkerOptions: { hand: {...}, face: {...} },   // optional
  debounce: { mode: "streak", stableFrames: 5, fallbackMs: 600 },
  memes:   { gesture: ["cat-poker.png"] },           // 1+ files, random pick
  stickers:{ gesture: "🐱" },                         // big emoji overlay
  fx:      { gesture: "zoom" },                      // "zoom"|"tilt"|"shake"|"none"
  guide:   { gesture: ["Label", "How to trigger it."] }, // check order
  createDetector() { return { update(ctx), debug() } }
}
```

`update(ctx)` returns a gesture **string**, synchronously. `ctx`:

```js
{ now,                        // performance.now()
  hands,                      // Landmark[][], 0..2, each 21 normalized points
  face,                       // {landmarks, blendshapes, matrix} | null
  pose,                       // Landmark[] | null (33 points, visibility)
  flow,                       // {magnitude,coherence} | null
  frameW, frameH }
```

**Every pack must return `defaultGesture` when nothing matches.** Check order
matters and must match `guide` key order (first match wins). Express everything
as ratios (divide by palm length / face width) so it survives distance and
hand size. Face data may be stale-on-purpose: keep the last face for 1200ms so
"hand over face" still works when the palm blocks the detector.

`debug()` returns `string[]`, one line per signal family, always including the
live numbers and their thresholds, e.g.
`jawOpen 0.62 (>0.50)  eyeWide 0.11 (>0.10)`.

### Content tables (C) — exact gesture keys

- **cat** (`pokerCat`): `spinCat, huhCat, sideEyeCat, sideEyeDownCat,
  mouthOpenCat, twoFingersTogether, twoHandsOnHead, crashOutCat, danceCat,
  fist, rockstar, shhh, oneFingerUp, handCoverFace, handStretchedOut, pokerCat`
- **dog** (`pokerDog`): `fist, thumbsUp, peace, pointUp, openPalm, shhh,
  sideEye, twoHands, tongueOut, pokerDog`
- **hamster** (`pokerHam`): `glasses, thumbsUp, thumbsDown, fingerMouth, nerd,
  crossArms, bicep, twoHands, sideEye, pokerHam`

Meme files are fixed (F generates them):
`assets/cat/cat-{poker,shock,smug,happy,sad}.png`,
`assets/dog/dog-{...}.png`, `assets/hamster/ham-{poker,shock,smug,happy,sad}.png`.
Map every gesture to one of those five per pack. Sticker emoji carries the
gesture's meaning: fist→✊, oneFingerUp→☝️, shhh→🤫, openPalm→🖐️, peace→✌️,
rockstar→🤘, thumbsUp→👍, thumbsDown→👎, spinCat→🌀, danceCat→💃, sad→😢,
huhCat→😳, laugh→😂, sideEye→👀, glasses→🤓, bicep→💪, crossArms→🙅, etc.

### `index.html` (D)

Required IDs, no more no less: `app, sidebar, nav, scrim, view, crumbs,
toast, themeBtn, shareBtn, sidebarToggle`. Sidebar holds brand + `#nav`.
Topbar: sidebar toggle, breadcrumbs, then actions (share, theme). Main is
`#view` — E fills it. Include `<script type="module" src="./app.js">`,
favicon `./favicon.svg`, `og:` tags pointing at `assets/cat/cat-shock.png`,
theme applied pre-paint from `localStorage["mc.theme"]`, and
`<meta name="color-scheme">` handling.

### `style.css` (D)

Design language: **editorial, warm, quiet** — not neon, not "AI purple".

- Light: paper `#f7f4ed`, ink `#16130f`, muted `#6f675c`, hairline
  `rgba(0,0,0,.10)`. Dark: `#12100e` / `#f2ede4`.
- Display type: `Instrument Serif` (Google Fonts). UI text: system sans. Labels:
  uppercase 11px, `letter-spacing: .12em`, muted.
- Per-pack accent via `--accent` (cat `#e0803a`, dog `#4c7bd9`, hamster `#d9628b`).
- Viewport app: sidebar 240px (collapsible), stage fills remaining height.
  Stage = 2 rounded panes on a subtle paper texture/gradient; camera pane grows,
  meme pane is a fixed-ish 4:5 column (~min 320px). Panel slides in from the
  right over the stage, 360px, with backdrop blur.
- Components E emits (style these, don't invent markup): `.home-hero`,
  `.home-title`, `.home-sub`, `.tiles`, `.tile`, `.tile-img`, `.tile-cap`,
  `.tile-avatar`, `.tile-name`, `.tile-tag`, `.stage`, `.pane`, `.cam-pane`,
  `.meme-pane`, `.meme-media`, `.meme-sticker`, `.cam-overlay`, `.spinner`,
  `.status`, `.btn`, `.btn-ghost`, `.chip`, `.swatches`, `.swatch`, `.panel`,
  `.panel-head`, `.panel-controls`, `.panel-label`, `.guide-list`,
  `.guide-item`, `.guide-thumb`, `.guide-name`, `.guide-how`, `.guide-note`,
  `.panel-tab`, `.panel-close`, `.hud`, `.toast`, `.credits-float`,
  `.icon-btn`, `.crumbs`, `.nav-group`, `.nav-label`, `.nav-item`, `.count`,
  `.eyebrow`, `.title`, `.lede`, `.demo-badge`.
- Meme pane states: `data-fx="zoom|tilt|shake|none"`, `.swap` entrance
  animation, `.loading` skeleton shimmer. Sticker is a big emoji (72–96px)
  bottom-left, drop-shadow, slight rotate, `pointer-events:none`.
- Skeleton overlay is drawn on canvas by E; expose CSS vars
  `--hand-line` / `--hand-joint` on `.cam-pane` if useful.
- Responsive: ≤900px stack panes vertically (meme pane 60vh), sidebar becomes
  overlay + scrim, panel becomes full-height sheet.
- Respect `prefers-reduced-motion` (kill transforms/animations).
- Dark mode via `:root[data-theme="dark"]`.

### `app.js` (E)

- Hash router: `#/home`, `#/cat`, `#/dog`, `#/hamster`; unknown → home; bare
  hash → `localStorage["mc.lastCam"]` or home.
- Sidebar nav from `CAMS` (name + gesture count). Breadcrumbs. `aria-current`.
- Theme toggle persists; share button copies `location.href` + toast.
- **One** camera stream and one landmarker set per session; switching cams only
  swaps detector + content.
- Engine: hidden `<video>` (attached to DOM — iOS stops decoding detached camera
  video), a mirrored `<canvas>` that MediaPipe sees *and* the UI shows, overlay
  drawn on that same canvas (never CSS-mirror the canvas separately).
- Loop: `requestAnimationFrame`, skip when `video.currentTime` is unchanged,
  `ts = Math.max(now, lastTs + 1)` (MediaPipe rejects non-monotonic timestamps),
  detect hand + face (+ pose if the pack needs it), flow at 160×90 scaled by
  `33.3/dt` when the pack needs it, then `detector.update(ctx)` → `debounce`.
- Debounce: `streak` (N consecutive frames before switching, fallback to
  `defaultGesture` after `fallbackMs` of default output) and `vote` (majority in
  a sliding window). Re-fire only when the gesture *differs from current*, so
  repeats need a return to default first.
- Meme pane: preloaded per pack, random file per fire, `<img>` with an
  `onerror` fallback card (gradient + emoji + label) so a missing asset never
  shows a broken image. Videos not required.
- Camera gate: overlay with "Allow camera" button; distinct copy for
  not-secure-context / NotAllowedError / NotFoundError / NotReadableError;
  auto-start if `navigator.permissions.query({name:"camera"})` is granted;
  `localStorage["mc.camAllowed"]="1"` fallback where the query is unsupported.
- **Demo mode** (`?demo=1` or the "Demo" chip): no camera, cycles through the
  pack's guide keys every 2.8s, draws a stylized placeholder in the cam pane,
  shows `.demo-badge`. This is what most visitors on the shared link will see
  before granting camera — make it charming.
- Debug chip: HUD `<pre>` showing `showing X   raw Y   fps` + `debug()` lines.
- Keys: `1..9` force a gesture (dev/demo), `Escape` closes panel/sidebar.
- Expose `window.__mc = { force, get active(), engine }`.
- Perf: `willReadFrequently` on the read-back canvas; don't allocate in the loop.
- A11y: focus-visible rings, `aria-pressed` on chips, `aria-live` toast.

## Assets (F)

15 images, 4:5 portrait, consistent style: **flash-lit, slightly grainy,
deadpan pet reaction photos that look like webcam screenshots** — not polished
stock. No text, no watermarks, no emoji baked in (the app adds the emoji).

`assets/cat/cat-poker.png` deadpan tabby staring into camera ·
`cat-shock.png` wide-eyed alarmed ·
`cat-smug.png` smug side-eye ·
`cat-happy.png` delighted, mouth open ·
`cat-sad.png` devastated, ears down
`assets/dog/dog-{poker,shock,smug,happy,sad}.png` same five moods, scruffy dog
`assets/hamster/ham-{poker,shock,smug,happy,sad}.png` same five moods, hamster

Also write `assets/manifest.json`: `{ "cat": ["cat-poker.png", ...], ... }`.

## Acceptance

1. `node --check` passes on every `.js`.
2. `node --test tests/` passes.
3. Served from a subpath with no 404s (except none), no console errors.
4. `?demo=1` cycles memes, stickers and guide highlighting; skeleton overlay
   absent but layout correct.
5. Pressing Allow camera starts detection; HUD shows live numbers; holding a
   pose for ~5 frames switches the meme; returning to default restores the
   waiting meme after ~600ms.
6. Lighthouse-worthy basics: title, meta description, og tags, favicon, alt
   text, keyboard focus, reduced motion.
