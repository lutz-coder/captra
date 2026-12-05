// Fetch the book DNA from the server, like the countries in ui/places.js: remembers it on the device
// and keeps asking until the server has estimated everything (only a few books per round).

import * as background from "./background.js";
import * as log from "./log.js";
import { loadGlobal, saveLocal } from "./storage.js";
import { request } from "./sync.js";

// applies to all profiles (a book feels the same everywhere). The storage name changed once: old values
// estimated by the AI on the device were dropped and fetched fresh from the server.
const CACHE_KEY = "lesestatistik_dna_v2";
const FETCHED_KEY = "lesestatistik_dna_v2_at";
const REFRESH_MS = 24 * 3600 * 1000;   // once a day everything fresh from the server (in case something was improved there)
const MAX_ROUNDS = 80;

let dna = null;
let running = null;
let lastError = "";
const asked = new Set();   // already asked in this session (do not keep asking about books the AI does not know)

// { id: { known, axes, tags } }
export function known() {
  if (!dna) {
    try { localStorage.removeItem("lesestatistik_dna"); } catch { /* old storage, does not matter */ }
    try { dna = JSON.parse(loadGlobal(CACHE_KEY) || "{}") || {}; } catch { dna = {}; }
  }
  return dna;
}

// books: [{ id, title, author, year }]. onUpdate is called after every round.
// Returns a promise that is done when everything is there (or the server gives up).
export function load(books, onUpdate) {
  if (running) return running;
  const stale = Date.now() - Number(loadGlobal(FETCHED_KEY) || 0) > REFRESH_MS;
  const missing = books.filter((b) => (stale || !(b.id in known())) && !asked.has(b.id));
  if (!missing.length) return Promise.resolve();
  running = (async () => {
    const ask = missing.map((b) => ({ id: b.id, title: b.title, author: b.author, year: b.year || null }));
    lastError = "";
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const result = await request("POST", "api/dna", { books: ask });
        Object.assign(known(), result.dna || {});
        saveLocal(CACHE_KEY, JSON.stringify(known()));
        background.report("dna", "Buch-DNA", ask.filter((b) => b.id in known()).length, ask.length);
        if (result.unavailable) lastError = "Die KI ist gerade nicht erreichbar, die Buch-DNA kommt später.";
        onUpdate();
        if (!result.pending) {
          for (const b of ask) asked.add(b.id);
          if (stale) saveLocal(FETCHED_KEY, String(Date.now()));
          break;
        }
      }
    } catch (error) {
      lastError = `Buch-DNA nicht geladen: ${error.message}`;
      log.warning(lastError);
    } finally {
      running = null;
      background.finish("dna");
    }
  })();
  return running;
}

export const isLoading = () => Boolean(running);

// Take the book DNA finished from the engine (ui/engine_state.js), without asking the server
export function seed(map) {
  if (!map || !Object.keys(map).length) return;
  Object.assign(known(), map);
  saveLocal(CACHE_KEY, JSON.stringify(known()));
  saveLocal(FETCHED_KEY, String(Date.now()));
}
export const problem = () => lastError;
