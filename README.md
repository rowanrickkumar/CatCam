# Meme Cam

A gesture-activated meme camera that runs entirely in the browser. MediaPipe
tracks your hands and face from the webcam; a small rule-based detector per
character maps poses to reaction memes. No backend, no build step, no uploads —
video never leaves the device.

**Live:** https://rowanrickkumar.github.io/memecam/

## Run it

```bash
python3 -m http.server 8080     # or: npm run serve
# open http://localhost:8080
```

The camera needs a secure context, so `localhost` or HTTPS — opening
`index.html` from the filesystem will not work.

No install step. The only network dependencies are the MediaPipe runtime
(jsDelivr, pinned to `0.10.14`) and Google Fonts; the three `.task` models ship
in `models/`.

## How it works

```
webcam ──► mirrored <canvas> ──► HandLandmarker / FaceLandmarker (+ Pose)
                                   │
                             frame ctx {hands, face, pose, flow}
                                   │
                        pack.createDetector().update(ctx) ──► "fist"
                                   │
                        debounce (streak or vote)
                                   │
                        meme + sticker + guide highlight
```

- **`core.js`** — pure geometry: finger states from bone angles, head yaw/pitch
  from the face transformation matrix, percentiles. DOM-free, tested under Node.
- **`mp.js`** — MediaPipe loader. GPU delegate with CPU fallback, memoised tasks.
- **`flow.js`** — optical flow via block matching at 160×90, used by the spin
  gesture (a browser stand-in for OpenCV's Farneback).
- **`packs/`** — one module per character. Each exports content tables plus a
  `createDetector()` that returns a gesture string. Everything is a ratio
  (palm length, face width), so it doesn't care about distance or hand size.
- **`app.js`** — router, camera engine, frame loop, debounce, all UI.

Adding a character is one pack file plus a line in `packs/registry.js`.

## Demo mode

`?demo=1`, or the **Demo** chip: no camera, cycles the character's gestures so
the site is watchable before anyone grants camera access.

## Tests

```bash
npm test        # node --test tests/
npm run check   # node --check every module
```

## Tuning

Every threshold is a named constant at the top of its pack, and the debug HUD
(**Debug** chip) prints the live value next to its threshold. The guide panel
lists gestures in detector check order — first match wins, so reorder checks
rather than stacking conditions.

## Deploy

Static files, no build. The repo is published from `main` via GitHub Pages and
all paths are relative, so it works from a subpath.

## Credit

Technique and structure inspired by
[catherinee.md](https://instagram.com/catherinee.md)'s Gesture Meme Cam. This is
an independent implementation: its own detectors, thresholds, UI and generated
artwork.
