// Countries for the map: fetches them from the server (/api/places) and remembers them on the device.
//
// The server looks up only a few new books per request (Wikidata and the AI take a while).
// So load() keeps asking until everything is there, and calls onUpdate after every round,
// so the map already shows what there is.

import * as log from "./log.js";
import { loadGlobal, saveLocal } from "./storage.js";
import { request } from "./sync.js";

const CACHE_KEY = "lesestatistik_places";   // applies to all profiles (a book is set in the same place everywhere)
const MAX_ROUNDS = 60;

let places = null;
let running = null;

export function known() {
  if (!places) {
    try { places = JSON.parse(loadGlobal(CACHE_KEY) || "{}") || {}; } catch { places = {}; }
  }
  return places;
}

function remember(found) {
  Object.assign(known(), found);
  saveLocal(CACHE_KEY, JSON.stringify(known()));
}

// A new origin for books already looked up (their author was corrected on Wikidata)
export function rememberOrigin(ids, country) {
  remember(Object.fromEntries(ids.filter((id) => known()[id]).map((id) => [id, { ...known()[id], author: country }])));
}

// Only books not known yet are asked about. Returns a promise that is done
// when everything is looked up (or the server was not reachable).
export function load(books, onUpdate) {
  if (running) return running;
  const missing = books.filter((b) => !(b.id in known()));
  if (!missing.length) return Promise.resolve();
  running = (async () => {
    const ask = missing.map((b) => ({ id: b.id, title: b.title, author: b.author }));
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const result = await request("POST", "api/places", { books: ask });
        remember(result.places || {});
        onUpdate();
        if (!result.pending) break;
      }
    } catch (error) {
      log.warning(`Länder nicht geladen: ${error.message}`);
    } finally {
      running = null;
    }
  })();
  return running;
}

export const isLoading = () => Boolean(running);
