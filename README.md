# Gesture Meme Cam

One gesture camera. It watches your hand and face, works out which pose you are
holding, and puts up the meme that goes with it. Everything runs in the browser:
the video never leaves the device and there is no backend, no account, no upload.

**Live:** https://rowanrickkumar.github.io/memecam/

## Run it

```bash
python3 -m http.server 8080      # or: npm run serve
# open http://localhost:8080
```

The camera needs a secure context, so `localhost` or HTTPS. Opening
`index.html` from the file system will not get camera access.

No install step, no build step.

## Try it without a webcam

Add `?source=test` to the URL. The app then feeds itself a synthetic "room"
that sits still for three seconds, pans sideways for three seconds, and repeats,
which drives the whole pipeline (camera → landmarks → optical flow → detector →
debounce → meme). On this cam the panning triggers the spin meme and the still
period returns to the poker cat.

## The cam

`packs/cat.js` — "Meowmeowcatcam", 16 gestures. Detector order (first match
wins): spin, then no-hand face poses (huh, side eye, side eye down), mouth open,
two-hand poses (fingers together, hands on head, crash out, dance), and one-hand
poses (fist, rockstar, shhh, one finger up, hand over face, hand stretched out),
falling back to the poker cat.

Every threshold is a dimensionless ratio — palm length or face width — so it
does not care how far you sit from the camera or how big your hands are.
Meme files live in `assets/cat/`; the mapping from gesture to file is the
`memes` table at the bottom of the pack, and the on-screen wording is `guide`.

## How it is built

```
webcam ──► mirrored <canvas> ──► HandLandmarker + FaceLandmarker
                                   │
                     frame ctx {hands, face, flow}
                                   │
                  packs/cat.js update(ctx) ──► "fist"
                                   │
                     debounce (5 stable frames)
                                   │
                        meme pane + sticker
```

| File | Role |
|---|---|
| `index.html`, `style.css` | shell, sidebar, router view, toast |
| `app.js` | router, camera loop, debounce, panel, HUD, meme pane |
| `core.js` | pure geometry: finger states, head yaw/pitch, percentiles |
| `flow.js` | block-matching optical flow at 160×90, used by the spin gesture |
| `mp.js` | MediaPipe loader: GPU delegate with CPU fallback, models are local |
| `packs/cat.js` | the detector and all of its content |
| `testsource.js` | the `?source=test` fake camera |

MediaPipe's runtime and WASM come from jsDelivr, pinned to `0.10.14`; the two
`.task` models ship in `models/`, so the only network dependencies are the CDN
and the display font.

## Tests

```bash
npm test        # node --test tests/*.test.mjs
npm run check   # node --check every module
```

The suite covers the registry, the pack's shape, the gesture↔file↔guide↔manifest
agreement, the existence and size of every asset and model, the detector on
empty, malformed and face-only frames, the spin path, the debug lines, and
relative-path hygiene.

## Adding another cam

1. put its images in `assets/<id>/` and list them in `assets/manifest.json`
2. copy `packs/cat.js` to `packs/<id>.js` and edit `memes` / `guide` / the checks
3. import it in `packs/registry.js` and add it to `CAMS`

The home page, nav, panel and guide all render from `CAMS`, so no other file
needs to change.

## Credit

Original concept and art: [catherinee.md](https://instagram.com/catherinee.md) —
Gesture Meme Cam. This deployment is that cam, trimmed to a single character.
