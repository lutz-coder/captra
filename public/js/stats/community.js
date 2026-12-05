// Hardcover moods in the book DNA.
//
// On Hardcover readers enter moods ("dark", "funny", "reflective" …). The AI DNA (stats/dna.js) is
// the AI's judgement; the moods are what many real readers felt. Both are mixed:
//   - How much the readers count depends on how well known the book is and how many moods there are.
//     Few readers or only one mood: the AI DNA stays almost unchanged.
//     At most MAX_SHARE (half), so the AI DNA always counts at least as much.
//   - Whether the mix is used at all is decided by the look-back test (pages/recs.js, train):
//     only if the star estimate gets closer to your real stars with it.

import { AXES } from "./dna.js";

export const MAX_SHARE = 0.5;
const HALF_AT = 200;      // at 200 readers the moods count half as much as possible
const FULL_MOODS = 3;     // from 3 moods on full certainty

// Hardcover mood → direction on our axes (value 1 to 5 as in the DNA) and matching tags
export const MOOD_MAP = {
  dark: { axes: { mood: 1.5, weight: 4 } },
  sad: { axes: { mood: 2, weight: 4 } },
  tense: { axes: { tempo: 4, mood: 2.5 }, tags: ["spannung"] },
  hopeful: { axes: { mood: 4.5 } },
  lighthearted: { axes: { weight: 1.5, mood: 4.5, humor: 4 } },
  funny: { axes: { humor: 4.5 }, tags: ["humor"] },
  relaxing: { axes: { tempo: 2, weight: 2 } },
  reflective: { axes: { tempo: 2 }, tags: ["nachdenklich"] },
  challenging: { axes: { style: 4.5, weight: 4 } },
  adventurous: { axes: { tempo: 4 }, tags: ["abenteuerlich"] },
  mysterious: { tags: ["geheimnisvoll"] },
  emotional: { tags: ["emotional"] },
  inspiring: { axes: { mood: 4 }, tags: ["inspirierend"] },
  informative: {},
  // pace terms
  fastpaced: { axes: { tempo: 4.5 } },
  slowpaced: { axes: { tempo: 1.5 } },
};
export const MOOD_NAMES = {
  dark: "düster", sad: "traurig", tense: "angespannt", hopeful: "hoffnungsvoll", lighthearted: "unbeschwert",
  funny: "witzig", relaxing: "entspannend", reflective: "nachdenklich", challenging: "herausfordernd",
  adventurous: "abenteuerlich", mysterious: "geheimnisvoll", emotional: "emotional", inspiring: "inspirierend",
  informative: "informativ", fastpaced: "rasant", slowpaced: "langsam",
};

// Other spellings readers enter (seen in a real Hardcover library)
const ALIASES = { depressing: "sad", thoughtprovoking: "reflective", suspenseful: "tense", exciting: "adventurous",
  witty: "funny", humor: "funny", dryhumor: "funny", cozy: "relaxing", heartfelt: "emotional", moving: "emotional",
  inspirational: "inspiring", educational: "informative", darkambiance: "dark", gothic: "dark", mystery: "mysterious" };
// "Light-hearted" → "lighthearted", '"reflective"]' → "reflective"
export function moodKey(name) {
  const key = String(name || "").toLowerCase().replace(/[^a-z]/g, "");
  return ALIASES[key] || key;
}

// How much the Hardcover moods count for this book (0 … MAX_SHARE)
export function communityShare(hc) {
  if (!hc || !Array.isArray(hc.moods)) return 0;
  const moods = hc.moods.map(moodKey).filter((m) => m in MOOD_MAP);
  if (!moods.length) return 0;
  const readers = Math.max(0, Number(hc.readers) || 0);
  return MAX_SHARE * (readers / (readers + HALF_AT)) * Math.min(1, moods.length / FULL_MOODS);
}

// Mix a DNA with the Hardcover moods. Only for DNA the AI knows; otherwise unchanged.
export function blendDna(dna, hc) {
  if (!dna || !dna.known || !Array.isArray(dna.axes) || !dna.axes.length) return dna;
  const share = communityShare(hc);
  if (share <= 0) return dna;
  const moods = hc.moods.map(moodKey).filter((m) => m in MOOD_MAP);
  const targets = AXES.map(() => []);
  const tags = new Set();
  for (const mood of moods) {
    for (const [axis, value] of Object.entries(MOOD_MAP[mood].axes || {})) {
      const i = AXES.findIndex(([n]) => n === axis);
      if (i >= 0) targets[i].push(value);
    }
    for (const tag of MOOD_MAP[mood].tags || []) tags.add(tag);
  }
  const axes = dna.axes.map((v, i) => {
    if (!targets[i].length || !Number.isFinite(v) || v === 0) return v;   // 0 = Achse fehlt (alte DNA)
    const target = targets[i].reduce((a, b) => a + b, 0) / targets[i].length;
    return Math.round(((1 - share) * v + share * target) * 100) / 100;
  });
  // Add tags only when the readers count properly (well-known book with several moods)
  const newTags = share >= MAX_SHARE / 2 ? [...tags].filter((t) => !(dna.tags || []).includes(t)) : [];
  return { ...dna, axes, tags: [...(dna.tags || []), ...newTags], community: Math.round(share * 100) / 100 };
}

// Mix all DNA. hcFor(id) gives the Hardcover data for a DNA number (or null).
// → { dna: new mapping, mixed: number of mixed books }
export function blendAll(dnaById, hcFor) {
  const dna = {};
  let mixed = 0;
  for (const [id, d] of Object.entries(dnaById)) {
    const next = blendDna(d, hcFor(id));
    if (next !== d) mixed += 1;
    dna[id] = next;
  }
  return { dna, mixed };
}

// For the statistics "Genres & Stimmungen": count the moods of your read books
export function moodCounts(infos) {
  const counts = {};
  for (const hc of infos) {
    for (const m of new Set(((hc && hc.moods) || []).map(moodKey))) if (m in MOOD_MAP) counts[m] = (counts[m] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1]);
}
