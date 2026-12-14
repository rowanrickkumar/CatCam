// Unlock progress bar + completion celebration for the camera pane.
//
// UNLOCK.md is the contract: unlock.css owns every size, colour and animation;
// this module owns structure, state and focus. It must not import anything, read
// globals, start timers or fetch. The only document access happens inside
// mountUnlock(), so the module can be imported in Node (and node --check'd).
//
// Wiring (app.js) mounts this once per camera view, calls setCount() from
// showGesture (never counting the default/pokercat pose), and remembers
// "celebrated" itself. We only fire the automatic celebration on the transition
// into `total`, never merely from the count passed at mount time, so a returning
// visitor who already has 15/15 does not get the screen again.

const SCROLL_CLASS = "is-celebrating";
const DEFAULT_UNIT = "gestures";

// The one line of copy under the title. Static, so it is safe to set as text.
const COPY = "Every face in the pack, found. The cam is still running behind this.";

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

/**
 * Mount the unlock bar into `host` (the camera pane) and return its controls.
 *
 * @param {HTMLElement} host  camera pane; the bar becomes its first child
 * @param {object} options
 * @param {number} options.total  number of counted gestures
 * @param {number} [options.count]  already unlocked, 0..total
 * @param {Array<{key?: string, name?: string, src?: string}>} [options.items]
 * @param {string} [options.unit]  noun used in the bar and title ("gestures")
 * @param {() => void} [options.onClose]  called when the celebration is closed
 * @returns {{ setCount: (n: number) => void, celebrate: () => void, destroy: () => void }}
 */
export function mountUnlock(host, options) {
  if (!host || typeof host.insertBefore !== "function") {
    throw new TypeError("mountUnlock(host, options): host must be a DOM element");
  }

  const opts = options && typeof options === "object" ? options : {};
  const total =
    Number.isFinite(opts.total) && opts.total > 0 ? Math.floor(opts.total) : 0;
  const unit =
    typeof opts.unit === "string" && opts.unit.trim() ? opts.unit.trim() : DEFAULT_UNIT;
  const items = Array.isArray(opts.items) ? opts.items : [];
  const onClose = typeof opts.onClose === "function" ? opts.onClose : null;

  const clamp = (value) => Math.max(0, Math.min(total, Math.round(value)));
  const normalize = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? clamp(n) : null;
  };

  let count = normalize(opts.count);
  if (count === null) count = 0;

  let destroyed = false;
  let overlay = null; // the open .unlock-screen, or null
  let opener = null; // element to return focus to when the overlay closes
  let autoCelebrated = false; // the automatic "reached total" celebration has run

  // ---------------------------------------------------------------- the bar

  const bar = make("div", "unlock");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Gestures unlocked");

  const track = make("div", "unlock-track");
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", String(total));

  const fill = make("span", "unlock-fill");
  track.appendChild(fill);

  const text = make("p", "unlock-text");
  const num = make("span", "unlock-num");
  text.appendChild(num);
  text.appendChild(document.createTextNode(` / ${total} ${unit}`));

  bar.appendChild(track);
  bar.appendChild(text);

  host.insertBefore(bar, host.firstChild || null);

  function paint(value) {
    const percent = total > 0 ? (value / total) * 100 : 0;
    fill.style.width = `${percent}%`;
    track.setAttribute("aria-valuenow", String(value));
    track.setAttribute("aria-valuetext", `${value} of ${total} ${unit} found`);
    num.textContent = String(value);
  }

  paint(count); // initial state, never celebrates (see module comment)

  // ---------------------------------------------------------- the overlay

  function buildOverlay() {
    const screen = make("div", "unlock-screen");
    screen.setAttribute("role", "dialog");
    screen.setAttribute("aria-modal", "true");
    screen.setAttribute("aria-labelledby", "unlock-title");

    const card = make("div", "unlock-card");
    card.appendChild(make("p", "unlock-kicker", "Completed"));

    const title = make("h2", "unlock-title", `All ${total} ${unit} found`);
    title.id = "unlock-title";
    card.appendChild(title);
    card.appendChild(make("p", "unlock-copy", COPY));

    // An empty/missing item list still gets a complete dialog.
    if (items.length > 0) {
      const mosaic = make("div", "unlock-mosaic");
      for (const item of items) {
        const entry = item && typeof item === "object" ? item : {};
        const name =
          typeof entry.name === "string" && entry.name
            ? entry.name
            : typeof entry.key === "string"
              ? entry.key
              : "";
        const tile = make("figure", "unlock-tile");
        const img = document.createElement("img");
        img.setAttribute("loading", "lazy");
        img.setAttribute("alt", name);
        if (typeof entry.src === "string" && entry.src) img.setAttribute("src", entry.src);
        tile.appendChild(img);
        tile.appendChild(make("figcaption", "", name));
        mosaic.appendChild(tile);
      }
      card.appendChild(mosaic);
    }

    const actions = make("div", "unlock-actions");
    const closeBtn = make("button", "btn unlock-close", "Back to the cam");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => closeOverlay());
    actions.appendChild(closeBtn);
    card.appendChild(actions);

    screen.appendChild(card);
    return { screen, closeBtn };
  }

  function celebrate() {
    if (destroyed || overlay || !document.body) return;

    opener =
      document.activeElement && typeof document.activeElement.focus === "function"
        ? document.activeElement
        : null;

    const built = buildOverlay();
    overlay = built.screen;
    document.body.appendChild(overlay);
    document.documentElement.classList.add(SCROLL_CLASS);
    // Focus without letting the browser scroll the card past its heading.
    const card = overlay.querySelector(".unlock-card");
    if (card) card.scrollTop = 0;
    built.closeBtn.focus({ preventScroll: true });
  }

  function closeOverlay() {
    if (!overlay) return;
    const screen = overlay;
    overlay = null;

    if (screen.parentNode) screen.parentNode.removeChild(screen);
    document.documentElement.classList.remove(SCROLL_CLASS);

    // The opener can legitimately be gone (e.g. the "Allow camera" button hides
    // once the camera starts), in which case focus is simply left where it is.
    if (opener && typeof opener.focus === "function" && opener.isConnected !== false) {
      opener.focus();
    }
    opener = null;

    if (onClose) onClose();
  }

  // Escape works while the overlay is open; the listener lives for the mount so
  // destroy() has exactly one listener to remove.
  function onKeydown(event) {
    if (!overlay) return;
    if (event.key === "Escape" || event.key === "Esc") {
      if (typeof event.preventDefault === "function") event.preventDefault();
      closeOverlay();
    }
  }
  document.addEventListener("keydown", onKeydown);

  // ------------------------------------------------------------- public API

  function setCount(next) {
    if (destroyed) return;
    const value = normalize(next);
    if (value === null) return;

    const wasBelowTotal = count < total;
    count = value;
    paint(count);

    // Fire only on the transition into total, and only once. Calling setCount
    // with the same value (or mounting at 15/15) does nothing on its own.
    if (total > 0 && count >= total && wasBelowTotal && !autoCelebrated) {
      autoCelebrated = true;
      celebrate();
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    closeOverlay();
    if (bar.parentNode) bar.parentNode.removeChild(bar);
    document.removeEventListener("keydown", onKeydown);
    document.documentElement.classList.remove(SCROLL_CLASS);
    opener = null;
  }

  return { setCount, celebrate, destroy };
}
