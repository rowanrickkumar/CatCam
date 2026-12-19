# CatCam

One gesture camera. It watches your hand and face, works out which pose you are
holding, and puts up the meme that goes with it. Detection, art and audio all
run in the browser: the video never leaves the device, there is no account and
no upload. The only shared piece is the optional global leaderboard (a small
public JSON object, see below).

**Live:** https://rowanrickkumar.github.io/CatCam/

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
confetti pop, a toast and an unlock sting that steps up in pitch on each
unlock (about 4% faster per step, capped), with a bigger victory cue on the
fifteenth; progress is remembered in
`localStorage` (`mch.found`).

### The 60-second run

The camera view opens with a **Start the run** card. Start it and you have 60
seconds to trigger all 15 counted gestures. The HUD shows the clock and the
count. Scores are per run, not lifetime: every run starts at 0/15.

Finishing takes you through a short cat-themed loading animation, then:

- **All 15 found** -> `#/name`: your time in seconds, an animated CSS ginger
  cat (swishing tail, blinking eyes, ear flick, breathing body, bobbing head)
  beside the name box, and a row of eight avatars to pick from (seven cat
  faces and a paw print; the default is derived from your saved pick or your
  name). Submit and you land on `#/leaderboard`.
- **Time ran out or you pressed Stop** -> `#/results`: a retry screen showing
  `n / 15`. Only a 15/15 finish inside 60 seconds makes the leaderboard.

The **global leaderboard** (`#/leaderboard`) is ranked by **seconds to finish**
(lower is better), keeps the fastest 50, and shows each entry's avatar, name,
time and `15/15`.

There is no server of our own. The whole board lives in **one object** on
restful-api.dev's public store (`BOARD_ID` in `leader.js`, tagged
`memecam-board` (tag kept from before the rename)): submitting reads the object, appends the validated entry and
writes it back (GET then PUT). Entries are checked on read (name 1-16 chars,
time 1-61s, avatar 0-7). If that service cannot be reached the page says so
and falls back to the device's own scores (`mch.localScores`), and every
submit is kept locally too. (A single object is used because the API's list
endpoint does not return user-created objects.)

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
| `game.js`, `game.css` | 60-second run: start card, HUD, loading overlay |
| `leader.js`, `player.css` | post-run pages: name entry + animated cat + avatars, global leaderboard, retry screen |
| `landing.js`, `landing.css` | landing page, tutorial, gallery, cheat sheet |
| `boop.js`, `boop.css` | the nose boop and its hand animation |
| `unlock.js`, `unlock.css` | spawn unlock bar and 15/15 celebration |
| `audio.js`, `sounds.js` | synth engine and recipes |

Network dependencies: MediaPipe's runtime and WASM from jsDelivr (pinned to
`0.10.14`), Google Fonts (Instrument Serif), the global leaderboard object on
restful-api.dev, and canvas-confetti lazily imported from jsDelivr on a first
unlock. The two `.task` models and all images/audio ship in the repo.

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
