// Generates the 15 reaction portraits as SVG. No image model required, fully
// deterministic, ~2KB each: same face algorithm, three species, five moods.
// Run: node tools/make_assets.mjs
import { mkdir, writeFile } from "node:fs/promises";

const W = 800;
const H = 1000;

const SPECIES = {
  cat: {
    fur: "#b89a76",
    furDark: "#a08258",
    furLight: "#e8d9c2",
    ear: "cat",
    nose: "#c07a6a",
    stripes: true,
    whiskers: 3,
    bg: ["#e0d4c4", "#b3a493"],
    cloth: "#3d3a36",
    pupil: "#2b2318",
  },
  dog: {
    fur: "#cdb08c",
    furDark: "#b2926d",
    furLight: "#efe2cd",
    ear: "dog",
    nose: "#2f2a26",
    stripes: false,
    whiskers: 2,
    bg: ["#dcd3c7", "#a89d90"],
    cloth: "#4a4238",
    pupil: "#241d16",
  },
  hamster: {
    fur: "#d9b183",
    furDark: "#c09466",
    furLight: "#f4e6d2",
    ear: "hamster",
    nose: "#b8726b",
    stripes: false,
    whiskers: 2,
    bg: ["#e3d7c8", "#b7a795"],
    cloth: "#443d37",
    pupil: "#2a2118",
  },
};

const MOODS = {
  poker: { tilt: 0, ear: 0, brow: "flat", eye: "deadpan", mouth: "flat", blush: 0, tear: false },
  shock: { tilt: -1.5, ear: 10, brow: "high", eye: "wide", mouth: "open", blush: 0.25, tear: false },
  smug: { tilt: -4, ear: 4, brow: "one", eye: "half", mouth: "smirk", blush: 0.15, tear: false },
  happy: { tilt: 3, ear: -3, brow: "up", eye: "closed", mouth: "smile", blush: 0.55, tear: false },
  sad: { tilt: -2, ear: -12, brow: "worried", eye: "pleading", mouth: "frown", blush: 0.1, tear: true },
};

const eyes = (mood, sp) => {
  const L = 318;
  const R = 482;
  const y = 448;
  const p = sp.pupil;
  const hi = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" opacity=".85"/>`;
  switch (MOODS[mood].eye) {
    case "deadpan":
      return `
    <ellipse cx="${L}" cy="${y}" rx="46" ry="34" fill="${p}"/>
    <ellipse cx="${R}" cy="${y}" rx="46" ry="34" fill="${p}"/>
    ${hi(L - 14, y - 12, 11)}${hi(R - 14, y - 12, 11)}
    <rect x="${L - 52}" y="${y - 44}" width="104" height="34" fill="${sp.fur}"/>
    <rect x="${R - 52}" y="${y - 44}" width="104" height="34" fill="${sp.fur}"/>`;
    case "wide":
      return `
    <circle cx="${L}" cy="${y}" r="58" fill="#fdfaf4"/>
    <circle cx="${R}" cy="${y}" r="58" fill="#fdfaf4"/>
    <circle cx="${L}" cy="${y}" r="26" fill="${p}"/>
    <circle cx="${R}" cy="${y}" r="26" fill="${p}"/>
    ${hi(L - 8, y - 9, 9)}${hi(R - 8, y - 9, 9)}
    <circle cx="${L}" cy="${y}" r="58" fill="none" stroke="${sp.furDark}" stroke-width="4" opacity=".5"/>
    <circle cx="${R}" cy="${y}" r="58" fill="none" stroke="${sp.furDark}" stroke-width="4" opacity=".5"/>`;
    case "half":
      return `
    <ellipse cx="${L}" cy="${y}" rx="44" ry="30" fill="${p}"/>
    <ellipse cx="${R}" cy="${y}" rx="44" ry="30" fill="${p}"/>
    <circle cx="${L + 16}" cy="${y - 4}" r="12" fill="#fff" opacity=".8"/>
    <circle cx="${R + 16}" cy="${y - 4}" r="12" fill="#fff" opacity=".8"/>
    <rect x="${L - 54}" y="${y - 40}" width="108" height="38" fill="${sp.fur}"/>
    <rect x="${R - 54}" y="${y - 40}" width="108" height="38" fill="${sp.fur}"/>`;
    case "closed":
      return `
    <path d="M${L - 38} ${y} q38 -34 76 0" fill="none" stroke="${p}" stroke-width="12" stroke-linecap="round"/>
    <path d="M${R - 38} ${y} q38 -34 76 0" fill="none" stroke="${p}" stroke-width="12" stroke-linecap="round"/>`;
    case "pleading":
      return `
    <ellipse cx="${L}" cy="${y + 4}" rx="50" ry="44" fill="#fdfaf4"/>
    <ellipse cx="${R}" cy="${y + 4}" rx="50" ry="44" fill="#fdfaf4"/>
    <ellipse cx="${L}" cy="${y - 4}" rx="24" ry="26" fill="${p}"/>
    <ellipse cx="${R}" cy="${y - 4}" rx="24" ry="26" fill="${p}"/>
    ${hi(L - 9, y - 16, 10)}${hi(R - 9, y - 16, 10)}`;
    default:
      return "";
  }
};

const brows = (mood, sp) => {
  const s = `stroke="${sp.furDark}" stroke-width="11" stroke-linecap="round" fill="none" opacity=".85"`;
  switch (MOODS[mood].brow) {
    case "flat":
      return `<path d="M276 388 h84" ${s}/><path d="M440 388 h84" ${s}/>`;
    case "high":
      return `<path d="M276 366 q42 -26 84 -2" ${s}/><path d="M440 364 q42 -26 84 -2" ${s}/>`;
    case "one":
      return `<path d="M276 386 q42 -18 84 0" ${s}/><path d="M440 368 q42 -34 84 -12" ${s}/>`;
    case "up":
      return `<path d="M276 384 q42 -30 84 -4" ${s}/><path d="M440 380 q42 -30 84 -4" ${s}/>`;
    case "worried":
      return `<path d="M278 372 q44 26 82 26" ${s}/><path d="M440 398 q40 -26 82 -26" ${s}/>`;
    default:
      return "";
  }
};

const mouth = (mood, sp) => {
  const p = sp.pupil;
  switch (MOODS[mood].mouth) {
    case "flat":
      return `<path d="M372 606 q28 8 56 0" fill="none" stroke="${p}" stroke-width="8" stroke-linecap="round"/>`;
    case "open":
      return `<ellipse cx="400" cy="618" rx="40" ry="34" fill="#5a2b2b"/>
    <ellipse cx="400" cy="636" rx="22" ry="14" fill="#c96a6a"/>`;
    case "smirk":
      return `<path d="M360 604 q46 24 84 -6" fill="none" stroke="${p}" stroke-width="8" stroke-linecap="round"/>`;
    case "smile":
      return `<path d="M356 598 q44 56 88 0" fill="#5a2b2b"/>
    <path d="M356 598 q44 56 88 0" fill="none" stroke="${p}" stroke-width="6"/>
    <ellipse cx="400" cy="640" rx="26" ry="14" fill="#c96a6a"/>`;
    case "frown":
      return `<path d="M368 616 q32 -18 64 0" fill="none" stroke="${p}" stroke-width="8" stroke-linecap="round"/>`;
    default:
      return "";
  }
};

const ears = (sp, mood) => {
  const rot = MOODS[mood].ear;
  const f = sp.fur;
  const d = sp.furDark;
  if (sp.ear === "cat") {
    return `
    <g transform="rotate(${-rot} 250 330)">
      <path d="M196 356 L246 150 L352 300 Z" fill="${f}"/>
      <path d="M232 336 L252 208 L318 296 Z" fill="${sp.furLight}" opacity=".55"/>
    </g>
    <g transform="rotate(${rot} 550 330)">
      <path d="M604 356 L554 150 L448 300 Z" fill="${f}"/>
      <path d="M568 336 L548 208 L482 296 Z" fill="${sp.furLight}" opacity=".55"/>
    </g>`;
  }
  if (sp.ear === "dog") {
    return `
    <g transform="rotate(${30 + rot} 236 330)">
      <ellipse cx="188" cy="420" rx="60" ry="150" fill="${d}"/>
      <ellipse cx="188" cy="428" rx="38" ry="118" fill="${f}" opacity=".55"/>
    </g>
    <g transform="rotate(${-30 - rot} 564 330)">
      <ellipse cx="612" cy="420" rx="60" ry="150" fill="${d}"/>
      <ellipse cx="612" cy="428" rx="38" ry="118" fill="${f}" opacity=".55"/>
    </g>`;
  }
  return `
  <circle cx="252" cy="292" r="74" fill="${f}"/>
  <circle cx="252" cy="292" r="44" fill="${sp.furLight}" opacity=".6"/>
  <circle cx="548" cy="292" r="74" fill="${f}"/>
  <circle cx="548" cy="292" r="44" fill="${sp.furLight}" opacity=".6"/>`;
};

const portrait = (species, mood) => {
  const sp = SPECIES[species];
  const m = MOODS[mood];
  const [bg1, bg2] = sp.bg;
  const stripes = sp.stripes
    ? `<g stroke="${sp.furDark}" stroke-width="9" stroke-linecap="round" opacity=".45" fill="none">
        <path d="M330 300 l-16 44"/><path d="M370 288 l-10 46"/><path d="M430 288 l10 46"/><path d="M470 300 l16 44"/>
      </g>`
    : "";
  const whisk = Array.from({ length: sp.whiskers }, (_, i) => {
    const dy = (i - (sp.whiskers - 1) / 2) * 26;
    return `<path d="M292 ${566 + dy} H196" stroke="${sp.furDark}" stroke-width="4" opacity=".5"/>
            <path d="M508 ${566 + dy} H604" stroke="${sp.furDark}" stroke-width="4" opacity=".5"/>`;
  }).join("");
  const blush =
    m.blush > 0
      ? `<g opacity="${m.blush}"><ellipse cx="256" cy="556" rx="42" ry="26" fill="#e08a86"/>
         <ellipse cx="544" cy="556" rx="42" ry="26" fill="#e08a86"/></g>`
      : "";
  const tear = m.tear
    ? `<path d="M486 512 q18 40 0 58 q-18 -18 0 -58" fill="#9fc7d8" opacity=".9"/>
       <path d="M470 540 q14 26 0 40 q-14 -14 0 -40" fill="#9fc7d8" opacity=".7"/>`
    : "";
  const tongue =
    mood === "happy"
      ? `<ellipse cx="400" cy="656" rx="20" ry="18" fill="#d98c8c"/>`
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/>
    </linearGradient>
    <radialGradient id="flash" cx="0.18" cy="0.08" r="0.9">
      <stop offset="0" stop-color="#fff" stop-opacity=".38"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="vig" cx="0.5" cy="0.45" r="0.75">
      <stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".34"/>
    </radialGradient>
    <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch"/>
      <feColorMatrix type="saturate" values="0"/></filter>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="14"/>
    </filter>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <ellipse cx="400" cy="1040" rx="470" ry="270" fill="${sp.cloth}"/>
  <ellipse cx="400" cy="1010" rx="300" ry="150" fill="#000" opacity=".14" filter="url(#soft)"/>
  <g transform="translate(400 540) rotate(${m.tilt}) scale(1.1) translate(-400 -540)">
    ${ears(sp, mood)}
    <ellipse cx="400" cy="486" rx="${species === "hamster" ? 258 : 244}" ry="${species === "hamster" ? 224 : 216}" fill="${sp.fur}"/>
    <ellipse cx="400" cy="512" rx="196" ry="176" fill="${sp.furLight}" opacity=".28"/>
    ${stripes}
    <ellipse cx="342" cy="572" rx="74" ry="60" fill="${sp.furLight}"/>
    <ellipse cx="458" cy="572" rx="74" ry="60" fill="${sp.furLight}"/>
    <path d="M400 528 l26 22 q-26 22 -52 0 z" fill="${sp.nose}"/>
    <path d="M400 566 v16" stroke="${sp.pupil}" stroke-width="7" opacity=".7"/>
    ${whisk}
    ${blush}
    ${brows(mood, sp)}
    ${eyes(mood, sp)}
    ${mouth(mood, sp)}
    ${tongue}
    ${tear}
  </g>
  <rect width="${W}" height="${H}" filter="url(#grain)" opacity=".13"/>
  <rect width="${W}" height="${H}" fill="url(#flash)"/>
  <rect width="${W}" height="${H}" fill="url(#vig)"/>
</svg>
`;
};

const subjects = { cat: "cat", dog: "dog", hamster: "ham" };
const manifest = {};
for (const [species, dir] of Object.entries(subjects)) {
  await mkdir(new URL(`../assets/${species}/`, import.meta.url), { recursive: true });
  manifest[species] = [];
  for (const mood of Object.keys(MOODS)) {
    const file = `${dir}-${mood}.svg`;
    await writeFile(new URL(`../assets/${species}/${file}`, import.meta.url), portrait(species, mood), "utf8");
    manifest[species].push(file);
  }
}
await writeFile(new URL("../assets/manifest.json", import.meta.url), JSON.stringify(manifest, null, 2) + "\n", "utf8");
console.log(`wrote ${Object.values(manifest).flat().length} portraits`);
