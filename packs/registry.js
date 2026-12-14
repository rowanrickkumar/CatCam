// The cam this site ships. One detector, one set of memes.
//
// To add a second cam later:
//   1. copy its images into assets/<id>/ and add them to assets/manifest.json
//   2. write packs/<id>.js exporting { id, name, needs, memes, guide, createDetector }
//   3. import it here and add it to CAMS
import cat from "./cat.js?v=2";

export const CAMS = [cat];

// Pics that exist without a detector yet. Section stays empty so the home page
// only ever offers cams that actually work.
export const COMING_SOON = [];
