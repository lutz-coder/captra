// Ask the server for series, original title and year of first publication (server/series_check.js),
// remember them on the device and keep asking until the server knows all.
//
// A queue instead of a single round per session:
//   - main.js queues your own books when the app opens (what you are reading first),
//   - the page Vorschläge adds wish list and pool, the suggestions shown right now at the very front.
//
// Once per session the app syncs the shown suggestions with the server (refresh), even if it
// already has an answer on the device. Reason: a corrected answer in the database must reach every device.
// That costs no AI request; the server answers from the table.
//
// Result for stats/series.js (install() → setSeriesLookup): { key: { name, n, original, year } },
// n 0 = no series, year 0 = year unknown.

import * as background from "./background.js";
import * as log from "./log.js";
import { candidateKey } from "../stats/recommend.js";
import { seriesSizeKey, setSeriesLookup } from "../stats/series.js";
import { loadGlobal, saveLocal } from "./storage.js";
import { request } from "./sync.js";

const CACHE_KEY = "lesestatistik_facts";   // storage name (the older one had shifted answers)
const PER_REQUEST = 200;   // this many books per request; the server knows many already and asks the AI about at most 20
const MAX_ROUNDS = 60;     // safety limit so nothing runs forever (60 × 40 = 2400 new books per session)

let cache = null;
let queue = [];            // [{ key, title, author, refresh }], vorne = zuerst
const refreshed = new Set();   // already synced with the server in this session
const listeners = new Set();
let running = null;
let aiDown = false;        // AI not reachable in this session: only sync, ask nothing new

export function known() {
  if (!cache) {
    try { cache = JSON.parse(loadGlobal(CACHE_KEY) || "{}") || {}; } catch { cache = {}; }
  }
  return cache;
}

// Once at start: stats/series.js looks things up here (series, original title, first publication)
export function install() {
  setSeriesLookup((b) => (b && b.title && b.author ? known()[candidateKey(b.title, b.author)] || null : null));
}

// Have books looked up. books: [{ key, title, author }]. onUpdate after every round in which something arrived.
// first: put these books before all others (e.g. the suggestions shown).
// refresh: also look up known books on the server once per session.
export function load(books, onUpdate, { first = false, refresh = false } = {}) {
  if (onUpdate) listeners.add(onUpdate);
  const seen = new Set();
  const fresh = books.filter((b) => b && b.key && b.title && !seen.has(b.key) && wanted({ ...b, refresh }) && seen.add(b.key))
    .map((b) => ({ key: b.key, title: b.title, author: b.author, refresh }));
  if (fresh.length) {
    if (first) {
      queue = [...fresh, ...queue.filter((b) => !seen.has(b.key))];
    } else {
      const queued = new Set(queue.map((b) => b.key));
      queue = [...queue, ...fresh.filter((b) => !queued.has(b.key))];
    }
    if (!running) running = work().finally(() => { running = null; });
  }
  return running || Promise.resolve();
}

export const isLoading = () => Boolean(running);

// Take series, original titles and volumes finished from the engine (ui/engine_state.js)
export function seed(facts, volumes) {
  if (facts && Object.keys(facts).length) {
    Object.assign(known(), facts);
    saveLocal(CACHE_KEY, JSON.stringify(known()));
  }
  if (volumes && Object.keys(volumes).length) {
    Object.assign(knownSizes(), volumes);
    saveLocal(SIZES_KEY, JSON.stringify(knownSizes()));
  }
}

// Must the book be asked about (still)? If the AI is used up, only sync (the server answers from the table).
const wanted = (b) => (b.refresh && !refreshed.has(b.key)) || (!aiDown && !(b.key in known()));

async function work() {
  try {
    await workRounds();
  } finally {
    background.finish("facts");
    peak = 0;
  }
}

let peak = 0;   // for the status line: at most this many were in the queue
async function workRounds() {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    queue = queue.filter(wanted);
    if (!queue.length) return;
    peak = Math.max(peak, queue.length);
    background.report("facts", "Erscheinungsjahre und Reihen", peak - queue.length, peak);
    const part = queue.slice(0, PER_REQUEST);
    const hadRefresh = part.some((b) => b.refresh);
    let result;
    try {
      result = await request("POST", "api/series", { books: part.map(({ key, title, author }) => ({ key, title, author: author || "" })) });
    } catch (error) {
      log.warning(`Reihen und Erstausgaben nicht nachgefragt: ${error.message}`);
      return;
    }
    // new or different from what is on the device?
    const answers = result.series || {};
    const learned = Object.keys(answers).filter((key) => JSON.stringify(known()[key]) !== JSON.stringify(answers[key])).length;
    Object.assign(known(), answers);
    for (const b of part) if (b.refresh) refreshed.add(b.key);
    if (learned) {
      saveLocal(CACHE_KEY, JSON.stringify(known()));
      for (const fn of listeners) {
        try { fn(); } catch (error) { log.warning(`Nach der Nachfrage: ${error.message}`); }
      }
    }
    if (result.unavailable && !aiDown) {
      aiDown = true;   // from now on only sync (wanted), new books at the next opening
      log.warning("Reihen und Erstausgaben: KI gerade nicht erreichbar, beim nächsten Öffnen nochmal");
    }
    if (!learned && !hadRefresh) return;   // nothing understood: do not keep asking forever
  }
}

// ============================================================
// How many volumes does a series have? (server/series_sizes.js), for the view "Reihen"
// ============================================================
const SIZES_KEY = "lesestatistik_series_volumes";   // with the titles of the volumes
let sizes = null;
let sizesRunning = null;
export function knownSizes() {
  if (!sizes) {
    try { sizes = JSON.parse(loadGlobal(SIZES_KEY) || "{}") || {}; } catch { sizes = {}; }
  }
  return sizes;
}
export const sizeOf = (name, author) => knownSizes()[seriesSizeKey(name, author)] || null;

// series: [{ name, author }]. Sync with the server once per session, then only unknown ones.
// Ask about each series at most once per session (otherwise every redraw asks the AI again)
const sizesAsked = new Set();
export function loadSizes(series, onUpdate) {
  if (sizesRunning) return sizesRunning;
  const missing = series.filter((s) => s.name && !sizesAsked.has(seriesSizeKey(s.name, s.author)));
  for (const s of missing) sizesAsked.add(seriesSizeKey(s.name, s.author));
  if (!missing.length) return Promise.resolve();
  sizesRunning = (async () => {
    try {
      for (let round = 0; round < 60; round++) {
        const result = await request("POST", "api/series_sizes", { series: missing.slice(0, 300) });
        const answers = result.sizes || {};
        const changed = Object.keys(answers).some((k) => JSON.stringify(knownSizes()[k]) !== JSON.stringify(answers[k]));
        Object.assign(knownSizes(), answers);
        if (changed) {
          saveLocal(SIZES_KEY, JSON.stringify(knownSizes()));
          if (onUpdate) onUpdate();
        }
        background.report("sizes", "Bände der Reihen", Object.keys(knownSizes()).length, Object.keys(knownSizes()).length + (result.pending || 0));
        if (!result.pending || result.unavailable) break;
      }
    } catch (error) {
      log.warning(`Zahl der Bände nicht nachgefragt: ${error.message}`);
    } finally {
      background.finish("sizes");
      sizesRunning = null;
    }
  })();
  return sizesRunning;
}
