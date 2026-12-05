// Fetch the tone of your reviews from the server (server/review_tone.js), like the book DNA in ui/dna.js:
// remember it on the device and keep asking until the server has read all of them.
//
// Result for stats/taste.js: { book id: -2 … 2 } (2 = the text sounds clearly more enthusiastic than the stars).
// Plus praise and criticism per review (themes) for the reading profile.

import { READ } from "../data/books.js";
import * as background from "./background.js";
import * as log from "./log.js";
import { loadGlobal, saveLocal } from "./storage.js";
import { request } from "./sync.js";

// Names of the themes (same list as THEMES in server/review_tone.js)
export const THEME_NAMES = {
  figuren: "Figuren", sprache: "Sprache", spannung: "Spannung", tiefgang: "Tiefgang", humor: "Humor",
  end: "Ende", tempo: "Tempo", atmosphaere: "Atmosphäre", idee: "Idee", gefuehl: "Gefühl", welt: "Welt",
};

const CACHE_KEY = "lesestatistik_review_notes";   // { "id|stars|text length": { t, p, k } }
const MAX_ROUNDS = 40;
const MIN_TEXT = 15;   // as on the server

let cache = null;
let running = null;
let asked = false;     // already asked in this session

// If stars or text change, the entry no longer fits and the review is read again
const stamp = (b) => `${b.id}|${b.rating}|${String(b.review || "").length}`;

function stored() {
  if (!cache) {
    try { cache = JSON.parse(loadGlobal(CACHE_KEY) || "{}") || {}; } catch { cache = {}; }
  }
  return cache;
}

const withReview = (books) => books.filter((b) => b.shelf === READ && b.rating && String(b.review || "").trim().length >= MIN_TEXT);

// { book id: value } for your books
export function tones(books) {
  const all = stored();
  const result = {};
  for (const b of withReview(books)) if (stamp(b) in all) result[b.id] = all[stamp(b)].t;
  return result;
}

// What you praise and criticise in reviews, counted: { praise: { theme: count }, critique: {…}, read }
export function themes(books) {
  const all = stored();
  const praise = {};
  const critique = {};
  let read = 0;
  for (const b of withReview(books)) {
    const n = all[stamp(b)];
    if (!n) continue;
    read += 1;
    for (const t of n.p || []) praise[t] = (praise[t] || 0) + 1;
    for (const t of n.k || []) critique[t] = (critique[t] || 0) + 1;
  }
  return { praise, critique, read };
}

// Take the reviews finished from the engine (ui/engine_state.js): { "id|stars|text length": { t, p, k } }
export function seed(map) {
  if (!map || !Object.keys(map).length) return;
  Object.assign(stored(), map);
  saveLocal(CACHE_KEY, JSON.stringify(stored()));
}

// Have missing reviews read. onUpdate after every round.
export function load(books, onUpdate) {
  if (running || asked) return running || Promise.resolve();
  const missing = withReview(books).filter((b) => !(stamp(b) in stored()));
  if (!missing.length) return Promise.resolve();
  running = (async () => {
    try {
      const reviews = missing.map((b) => ({ id: b.id, rating: b.rating, text: b.review }));
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const result = await request("POST", "api/review_tone", { reviews });
        const notes = result.notes || {};
        for (const b of missing) {
          if (b.id in (result.tone || {})) stored()[stamp(b)] = { t: result.tone[b.id], p: (notes[b.id] || {}).p || [], k: (notes[b.id] || {}).k || [] };
        }
        saveLocal(CACHE_KEY, JSON.stringify(stored()));
        background.report("reviews", "Rezensionen", missing.filter((b) => stamp(b) in stored()).length, missing.length);
        onUpdate();
        if (!result.pending) break;
      }
    } catch (error) {
      log.warning(`Rezensionen nicht gelesen: ${error.message}`);
    } finally {
      asked = true;
      running = null;
      background.finish("reviews");
    }
  })();
  return running;
}
