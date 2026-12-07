// What the engine computed at night, loaded once per session.
//
// "The engine thinks, the app displays". On opening the app loads exactly one answer
// (/api/engine_state) and takes pool, book DNA, series and original titles, reviews and volumes of
// series into its stores (ui/dna.js, ui/series.js, ui/review_tone.js). If it is fresh (at most 2 days old),
// the app asks the server nothing itself. If there is nothing yet (before the first run), the app looks things up itself.

import * as log from "./log.js";
import * as dnaStore from "./dna.js";
import * as seriesStore from "./series.js";
import * as toneStore from "./review_tone.js";
import * as titleStore from "./titles.js";
import * as workStore from "./works.js";
import { currentProfile } from "./storage.js";
import { request } from "./sync.js";
import { candidateKey } from "../stats/recommend.js";

const FRESH_DAYS = 2;

let updated = null;     // { computed, hardcover, report, data, wege } (training is empty)
let loading = null;
let loadedFor = "";

// Once per session and profile. Returns the state (or null).
export function load({ again = false } = {}) {
  const profile = currentProfile();
  if (!again && loadedFor === profile) return loading || Promise.resolve(updated);
  loadedFor = profile;
  loading = (async () => {
    try {
      const result = await request("GET", `api/engine_state?profile=${encodeURIComponent(profile)}`);
      updated = result && result.computed ? result : null;
      if (updated && updated.data) {
        dnaStore.seed(updated.data.dna);
        seriesStore.seed(updated.data.facts, updated.data.sizes);
        toneStore.seed(updated.data.notes);
        titleStore.seed(updated.data.titles);   // titles in your language (ui/titles.js)
        workStore.seed(updated.data.works);     // one work in several spellings, all profiles (ui/works.js)
      }
    } catch (error) {
      log.warning(`Stand vom Rechenwerk nicht geladen: ${error.message}`);
    } finally {
      loading = null;
    }
    return updated;
  })();
  return loading;
}

export const current = () => updated;

// The lanes to new books, plus stapel (wish list), passt ("Passt das zu dir?") and profil
// (reading profile), all computed by Python. null as long as the engine has not computed any of it.
export const lanes = () => {
  const w = updated && updated.lanes;
  if (!w || w.error) return null;
  const has = (Array.isArray(w.lanes) && w.lanes.length) || w.stack || w.fits || w.profile;
  return has ? w : null;
};

// Has the engine delivered everything and is it at most 2 days old? Then the app looks nothing up itself.
export const fresh = () => Boolean(updated && updated.data && updated.computed && Date.now() - updated.computed < FRESH_DAYS * 86_400_000);

// Hardcover data (rating, count, moods …) for a book, as the engine delivers it.
export function hardcoverOf(book) {
  const all = (updated && updated.hardcover) || {};
  return (book && all[candidateKey(book.title, book.author)]) || null;
}
