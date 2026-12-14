// Nose-boop mount for the landing hero.
//
// BOOP.md is the contract. This module owns structure, state and timers only:
// boop.css owns every keyframe and all sizing, and the nose coordinate lives in
// one constant here so the hotspot and the hand can never drift apart.
//
// No globals, no document/window listeners, no network. The only timers are the
// idle-hint timeout/interval and the short delay before onBoop() runs; destroy()
// clears all of them.

// Nose centre as a percentage of the hero image box, measured from
// assets/cat/pokercat.jpg. The frame's aspect ratio matches the image, so
// these percentages are also the percentages of the visible photo.
const NOSE = { x: 49.8, y: 45.8 };

/* Idle demo: if nobody touches the page, the hand flies in and taps the nose
   at the five-second mark, and that tap starts the camera itself. The flight is
   two seconds with the contact at 62%, so it has to launch at ~3.76 s for the
   fingertip to land on the nose at 5 s. */
const IDLE_FLIGHT_AT = 3760; // ms after mount: launch the flight
const AUTO_BOOP_AT = 5000; // ms after mount: contact, and the camera opens
const HINT_FLIGHT_MS = 2000; // keep .is-hinting for one full flight
const BOOP_DELAY = 180; // let the tap land before the wipe starts

// Static art only (never user data). The fingertip is the point (0, 0) of the
// viewBox; boop.css makes the frame-sized .boop-hand box's top-left the tip, so
// the percentage translate lands the tip, not the box, on the nose.
const HAND_SVG = [
  '<svg viewBox="0 0 64 64" class="boop-hand-svg" aria-hidden="true" focusable="false" overflow="visible">',
  // A mitten-glove silhouette: outstretched index finger, thumb tucked under it,
  // rounded fist and a cuff line. The tip is the path's first point, (0, 0).
  '<path d="M0 0C8 3 15.5 7.5 22 11c4.5 2.5 5 9 4 14 6-3 13-1 16 3.5 4 4.5 6.5 11.5 4 21.5L32 60c-3-3-5.5-7-8-11.5-5-3.5-8-9.5-6.5-15 1-4.5 4-6 6-4 1.5 1.5 2 3.5 2 5.5 1-4 1.5-8 0-10-8.5-4-17.5-13-25.5-25Z"/>',
  '<path d="M42 45C37.5 48 32.5 51.5 28 55.5" fill="none"/>',
  "</svg>",
].join("");

function decorative(className) {
  const node = document.createElement("span");
  node.className = className;
  node.setAttribute("aria-hidden", "true");
  return node;
}

/**
 * Mount the nose-boop hero inside `host`.
 *
 * @param {HTMLElement} host  container the lead created (e.g. `.landing-boop`)
 * @param {object} [opts]
 * @param {string} [opts.src]   cat image URL
 * @param {string} [opts.alt]   accessible image name
 * @param {() => void} [opts.onBoop]  called once when the nose is activated
 * @param {string} [opts.label] hotspot accessible name
 * @param {string} [opts.hint]  visible instruction line
 * @param {boolean} [opts.reduce] prefers-reduced-motion
 * @returns {{ destroy: () => void, trigger: () => void }}
 */
export function mountBoop(host, opts) {
  if (!host || typeof host.appendChild !== "function") {
    throw new TypeError("mountBoop(host, opts): host must be a DOM element");
  }

  const options = opts && typeof opts === "object" ? opts : {};
  const reduce = options.reduce === true;
  const alt = typeof options.alt === "string" && options.alt ? options.alt : "Pokercat";
  const label =
    typeof options.label === "string" && options.label ? options.label : "Boop the nose to start";
  const hintText =
    typeof options.hint === "string" && options.hint ? options.hint : "Tap the nose";
  const onBoop = typeof options.onBoop === "function" ? options.onBoop : null;

  let destroyed = false;
  let done = false; // the nose has been activated; onBoop is claimed
  let fired = false; // onBoop has actually run
  let idleFlightTimer = null;
  let autoBoopTimer = null;
  let hintOffTimer = null;
  let boopTimer = null;

  // ---------------------------------------------------------------- structure

  const root = document.createElement("div");
  root.className = "boop";

  // One source of truth for the geometry. CSS positions both the hotspot and
  // the hand from these percentages; the hand's idle origin is off the
  // lower-right corner of the frame.
  root.style.setProperty("--boop-x", `${NOSE.x}%`);
  root.style.setProperty("--boop-y", `${NOSE.y}%`);
  root.style.setProperty("--boop-from-x", "118%");
  root.style.setProperty("--boop-from-y", "132%");

  const frame = document.createElement("div");
  frame.className = "boop-frame";

  const img = document.createElement("img");
  img.className = "boop-img";
  img.alt = alt;
  img.draggable = false;
  if (typeof options.src === "string" && options.src) img.setAttribute("src", options.src);

  const halo = decorative("boop-halo");
  halo.style.pointerEvents = "none";

  const hand = decorative("boop-hand");
  hand.innerHTML = HAND_SVG; // static literal above, never user data
  /* boop.css owns the geometry: .boop-hand is a frame-sized, transparent box
     whose top-left corner is the fingertip (viewBox 0 0), so a percentage
     translate lands the tip exactly on --boop-x/--boop-y and the -18° tilt
     pivots around that corner. Position, rotation and size stay in CSS. */
  hand.style.pointerEvents = "none";

  const nose = document.createElement("button");
  nose.type = "button";
  nose.className = "boop-nose";
  nose.setAttribute("aria-label", label);
  nose.append(decorative("boop-nose-ring"));

  const puff = decorative("boop-puff");
  puff.style.pointerEvents = "none";

  const hintLine = document.createElement("p");
  hintLine.className = "boop-hint";
  hintLine.textContent = hintText;

  frame.append(img, halo, hand, nose, puff);
  root.append(frame, hintLine);

  // ------------------------------------------------------------ reduced motion

  if (reduce) {
    // No flight and no idle loop: park the hand on the nose from the start.
    // The frame-sized box's top-left is the fingertip, so left/top is enough;
    // animation: none keeps it parked even if the media query is missed.
    hand.style.left = "var(--boop-x)";
    hand.style.top = "var(--boop-y)";
    hand.style.animation = "none";
    hand.style.opacity = "1";
  }

  // -------------------------------------------------------------- animation

  // While .is-hinting / .is-booping is present boop.css runs one 2 s flight.
  // Removing the class, flushing style and re-adding it restarts that flight
  // from frame 0; reading offsetWidth flushes synchronously, with no frame
  // timers.
  function restartClass(className) {
    root.classList.remove(className);
    void root.offsetWidth;
    root.classList.add(className);
  }

  function clearTimers() {
    if (idleFlightTimer !== null) {
      clearTimeout(idleFlightTimer);
      idleFlightTimer = null;
    }
    if (autoBoopTimer !== null) {
      clearTimeout(autoBoopTimer);
      autoBoopTimer = null;
    }
    if (hintOffTimer !== null) {
      clearTimeout(hintOffTimer);
      hintOffTimer = null;
    }
  }

  function stopHint() {
    clearTimers();
    root.classList.remove("is-hinting");
  }

  /* One flight, one tap, then the camera. Any real interaction calls
     activate(), which cancels these timers first. */
  function startHint() {
    if (done || destroyed) return;

    if (!reduce) {
      idleFlightTimer = setTimeout(() => {
        idleFlightTimer = null;
        if (destroyed || done) return;
        restartClass("is-hinting");
        hintOffTimer = setTimeout(() => {
          hintOffTimer = null;
          root.classList.remove("is-hinting");
        }, HINT_FLIGHT_MS);
      }, IDLE_FLIGHT_AT);
    }

    autoBoopTimer = setTimeout(() => {
      autoBoopTimer = null;
      if (destroyed || done || fired) return;
      done = true;
      clearTimers();
      root.classList.remove("is-hinting");
      restartClass("is-booping");
      fire();
    }, AUTO_BOOP_AT);
  }

  // -------------------------------------------------------------- activation

  function fire() {
    if (destroyed || fired) return;
    fired = true;
    if (onBoop) onBoop();
  }

  function activate() {
    if (destroyed || done) return;
    done = true;
    stopHint();

    if (reduce) {
      root.classList.add("is-booping");
      fire();
      return;
    }

    root.classList.remove("is-hinting");
    restartClass("is-booping");
    boopTimer = setTimeout(() => {
      boopTimer = null;
      fire();
    }, BOOP_DELAY);
  }

  function onPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    activate();
  }

  function onClick() {
    activate();
  }

  function onKeyDown(event) {
    const key = event.key;
    if (key !== "Enter" && key !== " " && key !== "Space" && key !== "Spacebar") return;
    // Stop Space from scrolling and stop the native click from firing twice.
    event.preventDefault();
    activate();
  }

  nose.addEventListener("pointerdown", onPointerDown);
  nose.addEventListener("click", onClick);
  nose.addEventListener("keydown", onKeyDown);

  host.appendChild(root);
  startHint();

  // ------------------------------------------------------------------ public

  function trigger() {
    if (destroyed) return;
    if (!done) {
      activate();
      return;
    }
    // Already played: replay the visuals, never call onBoop a second time.
    stopHint();
    if (reduce) {
      root.classList.add("is-booping");
    } else {
      restartClass("is-booping");
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    stopHint();
    if (boopTimer !== null) {
      clearTimeout(boopTimer);
      boopTimer = null;
    }
    nose.removeEventListener("pointerdown", onPointerDown);
    nose.removeEventListener("click", onClick);
    nose.removeEventListener("keydown", onKeyDown);
    root.remove();
  }

  return { destroy, trigger };
}
