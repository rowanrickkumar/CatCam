# Gesture Meme Cam

One gesture camera. It watches your hand and face, works out which pose you are
holding, and puts up the meme that goes with it. Everything runs in the browser:
the video never leaves the device and there is no backend, no account, no upload.

**Live:** https://rowanrickkumar.github.io/memecam/

## The page

One page, top to bottom: a hero where a cartoon hand flies in and boops the
cat's nose: that is the start button: then how it works, a reserved frame for
a short tutorial video, a tutorial that shows every gesture the cam knows
(grouped by face-only, two hands, one hand, motion), the full set of images it
can produce, a cheat sheet, then a pointer back to the nose.

Bopping the nose (click, tap, Enter or Space on the focusable hotspot) wipes the
screen in the accent colour and drops you straight into the camera with capture
already running: no second click, no "Allow camera" press.

Gestures you have triggered are remembered, so the tutorial ticks off what you
have found and the counter climbs out of 16. A first sighting gets a small
confetti pop, a toast and an unlock sting that steps up a semitone each time,
with a bigger victory cue on the fifteenth; progress is remembered in
`localStorage` (`mch.found`).

### The 60-second run

The camera view opens with a **Start the run** card. Start it and you have 60
seconds to trigger all 15 counted gestures. The HUD shows the clock and the
count. Scores are per run, not lifetime: every run starts at 0/15.

Finishing takes you through a short cat-themed loading animation, then:

- **All 15 found** -> `#/name`: your time in seconds, an animated SVG/CSS
  ginger cat with a swishing tail, blinking eyes and breathing body beside the
  name box, and a row of eight cat-face avatars to pick from (defaults from
  your name). Submit and you land on `#/leaderboard`.
- **Time ran out or you pressed Stop** -> `#/results`: a retry screen showing
  `n / 15`. Only a 15/15 finish inside 60 seconds makes the leaderboard.

The **global leaderboard** (`#/leaderboard`) is ranked by **seconds to finish**
(lower is better) and shows every entry's avatar, name, time and `15/15`.
There is no server of our own: scores are posted to restful-api.dev's public
object store under the tag `memecam-score` via `leader.js` (one constant `API`
to swap for your own endpoint). If that service cannot be reached the page
falls back to the device's own scores (`localStorage`) and says so, and every
submit is also kept locally.

The discovery counter and the 15/15 celebration still exist outside a run; the
celebration is suppressed while a run is finishing so it cannot cover the
results. The nose coordinate is measured from
`assets/cat/pokercat.jpg` (49.8% / 45.8%) and lives in `boop.js` as one
constant, so the hand and the hotspot can never drift apart.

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

`packs/cat.js`: "Meowmeowcatcam", 16 gestures. Detector order (first match
wins): spin, then no-hand face poses (huh, side eye, side eye down), mouth open,
two-hand poses (fingers together, hands on head, crash out, dance), and one-hand
poses (fist, rockstar, shhh, one finger up, hand over face, hand stretched out),
falling back to the poker cat.

Every threshold is a dimensionless ratio: palm length or face width: so it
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

## Sound

Every meme carries its own sound and plays it once when the meme appears; the
waiting cat stays silent, which is what makes the next hit land.
The sounds are synthesised in the browser with the Web Audio API from original
recipes in `sounds.js`: a vine-boom sub thump for *huh*, a record scratch for
*side eye*, a sad trombone for *hands on head*, a doorbell for *one finger up*,
a cartoon boing for *hand stretched out*. Nothing is sampled, downloaded or
licensed, so there is no third-party audio and no copyright exposure. The
**Sound** chip in the gestures panel mutes it; the choice is remembered.

Audio needs a user gesture, which the nose boop supplies, so the first sound
arrives exactly with the first meme.

## Unlock progress

The camera view carries a thin progress bar across the top of the cam pane:
how many of the **15** counted gestures you have triggered. The waiting cat
(`pokercat`, the `default` gesture) never counts: it is the rest state, not an
unlock. The count persists in `mch.found`, so the bar is accurate after a
reload.

Finding the 15th gesture opens a celebration screen: a mosaic of the 15 counted
gestures (one still each, waiting cat excluded), the title, and a single
"Back to the cam" button. It opens once, on
the transition to complete; Escape closes it, and the camera keeps running
behind it.

The landing page also maps every picture to the gesture that triggers it: each
gallery tile carries a `Do: …` line, and a cheat sheet after the gallery lists
all 15 in detector order with thumbnails, names and how-tos, numbered in the
same order the detector checks them.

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

Built by [rowanrickkumar](https://github.com/rowanrickkumar).
