// Pack registry. Add a pack by creating packs/<id>.js with the default export
// shape documented in SPEC.md ("Pack shape"), importing it below, then listing
// it in CAMS (or COMING_SOON while the content/assets are still missing).
// Keep every gesture key present in memes, stickers, fx and guide.

import cat from "./cat.js";
import dog from "./dog.js";
import hamster from "./hamster.js";

export const CAMS = [cat, dog, hamster];
export const COMING_SOON = [];
