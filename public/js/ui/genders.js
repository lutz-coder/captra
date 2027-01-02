// Gender of authors: fetched from the server (/api/genders, Wikidata) and remembered on the device.
//
// The server looks up only a few new people per request. load() keeps asking until everything is there
// and calls onUpdate after every round, so the page already shows what there is.

import * as log from "./log.js";
import { loadGlobal, saveLocal } from "./storage.js";
import { request } from "./sync.js";
import { authorsToAsk } from "../stats/genders.js";

export const CACHE_KEY = "captra_author_genders";   // for all profiles: a person is the same everywhere
const MAX_ROUNDS = 60;

let genders = null;
let running = null;

export function known() {
  if (!genders) {
    try { genders = JSON.parse(loadGlobal(CACHE_KEY) || "{}") || {}; } catch { genders = {}; }
  }
  return genders;
}

export function remember(found) {
  Object.assign(known(), found);
  saveLocal(CACHE_KEY, JSON.stringify(known()));
}

// Asks only for authors not known yet. Done when everything is looked up (or the server was not reachable).
export function load(books, onUpdate) {
  if (running) return running;
  let missing = authorsToAsk(books, known());
  if (!missing.length) return Promise.resolve();
  running = (async () => {
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const result = await request("POST", "api/genders", { authors: missing });
        remember(result.genders || {});
        onUpdate();
        if (!result.pending) break;
        missing = missing.filter((name) => !(name in known()));   // the server need not read the found ones again
      }
    } catch (error) {
      log.warning(`Geschlecht der Autor:innen nicht geladen: ${error.message}`);
    } finally {
      running = null;
    }
  })();
  return running;
}

export const isLoading = () => Boolean(running);
