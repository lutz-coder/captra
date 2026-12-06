// The engine: computes at night what the app would otherwise compute when it opens.
//
// Runs on GitHub Actions (.github/workflows/engine.yml), every night and on request. Steps:
//   0. Safety net: the second nightly start (ENGINE_ONLY_IF_NEEDED=1) only computes if no run succeeded in the
//      last hours (GitHub sometimes skips scheduled runs).
//   0a. The catalog grows (server/works.js): books on two topics and what is popular on Hardcover.
//   0b. Book briefs (server/briefs.js): ONE AI request per new book with everything (series, original title,
//       book DNA, countries). The older single lookups (1a, 1b) only ask for what the brief could not settle,
//       and only once all briefs are there.
//   1. Look up until everything is there (or time is up): series/original title (book_facts), book DNA (book_dna),
//      reviews (review_notes), Hardcover (hardcover_books and your Hardcover library), series volumes
//      (series_volumes). The same server files as the app (server/*.js), the same tables.
//   2. Prepare each profile's books exactly like the app (export + data copy + Goodreads widget + settings).
//   3. Write one input file per profile for the Python engine (python_input.mjs), which computes the lanes,
//      the wish list, "Passt das zu dir?" and the reading profile.
//   4. Write Hardcover data, data for the app and a check report into the table engine_state.
//
// Usage: node engine/compute.mjs                  (environment variables: engine/README.md)
//        node engine/compute.mjs --compute-only   (without asking the AI or Hardcover)
//        node engine/compute.mjs --list <file>    (only the list of books for engine/python/lookup.py)

import { READ, DNF, READING, TO_READ, shortTitle, titleKey, withoutEdition } from "../public/js/data/books.js";
import { applyAppBooks } from "../public/js/stats/app_books.js";
import { publicLine, writeReport } from "./report.mjs";
import { applyReadDates } from "../public/js/stats/corrections.js";
import { apply as applyGdpr } from "../public/js/stats/gdpr.js";
import * as liveShelf from "../public/js/stats/live_shelf.js";
import { matchLibrary } from "../public/js/stats/hardcover_library.js";
import { candidateKey } from "../public/js/stats/recommend.js";
import { originalOf, setSeriesLookup, withFirstYear } from "../public/js/stats/series.js";
import { seriesToSize } from "../public/js/stats/shelf_stats.js";
import { DEFAULTS } from "../public/js/ui/state.js";
import { readAll } from "../server/books.js";
import { AXES, cachedDna, MAX_TAGS, TAGS } from "../server/dna.js";
import { cachedHardcover, hardcoverLibrary } from "../server/hardcover.js";
import { hasAi } from "../server/llm.js";
import { poolBooks } from "../server/pool.js";
import { saveData, saveEngineState } from "../server/engine_state.js";
import { cachedTone } from "../server/review_tone.js";
import { cachedSeries } from "../server/series_check.js";
import { cachedSizes } from "../server/series_sizes.js";
import { readEntries } from "../server/store.js";
import { missingBriefs, readBriefs, briefRound, BRIEFS_PER_CALL, BRIEFS_PER_CALL_SMALL } from "../server/briefs.js";
import { readCatalog, seedCatalog } from "../server/works.js";
import { fillByWork, linkSameHardcover, linkSimilarTitles, linkSubtitles, readWorks, workGroups } from "../server/work_groups.js";
import { bookKey } from "../server/places.js";
import { migrate } from "../server/migrations.js";
import { remoteD1 } from "./d1.mjs";
import { knownBooks, poolId, pythonInput } from "./python_input.mjs";

const SETTINGS_KEY = "goodreads_settings";   // as in public/js/ui/storage.js
const LIVE_KEY = "goodreads_live";
// Hardcover allows 60 requests per minute and one round makes up to 10: pause 12 s between rounds
// (1.2 s gave ~120 requests per minute and error 429).
const HARDCOVER_PAUSE_MS = 12_000;
const HARDCOVER_429_WAIT_MS = 60_000;        // on 429 wait a minute and carry on
const HARDCOVER_429_MAX = 5;                 // this many per run, the rest in the next run
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const BRIEF_CALLS = 100;               // at most this many brief requests per run (12 books each)
const BRIEF_MINUTES = 15;              // time budget for the briefs per run
const BRIEF_PAUSE_MS = 25_000;         // pause after every Groq request (Groq counts tokens per minute)
const ALREADY_COMPUTED_HOURS = 6;          // the safety net does not compute if a run succeeded this recently
export const catalogId = (key) => `v:${key}`;

// today as in the app (local time; TZ=Europe/Malta in the workflow)
export function localToday(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// Repeat a lookup until nothing is open (or rounds/time are used up).
// step() → { pending, unavailable?, error? }. Returns the last result.
async function untilDone(name, step, { rounds = 60, deadline, wait = 0, log }) {
  let last = null;
  for (let round = 0; round < rounds; round++) {
    if (Date.now() > deadline) { log(`${name}: out of time, the rest next run`); break; }
    last = await step();
    if (!last.pending || last.unavailable || last.error) break;
    if (wait) await pause(wait);
  }
  if (last && last.unavailable) log(`${name}: AI not reachable`);
  return last || {};
}

// ============================================================
// A profile's books, prepared as in the app (ui/book_data.js rebuild, ui/live.js, ui/forecasts.js)
// ============================================================

export function profileSettings(entries, profile) {
  const settings = structuredClone(DEFAULTS);
  const raw = entries[`p:${profile}:${SETTINGS_KEY}`];
  try {
    const data = JSON.parse((raw && raw.v) || "{}");
    if (data && typeof data === "object") for (const [key, value] of Object.entries(data)) if (key in DEFAULTS) settings[key] = value;
  } catch { /* kaputt: Grundeinstellungen */ }
  return settings;
}

function liveData(entries, profile) {
  try {
    const data = JSON.parse((entries[`p:${profile}:${LIVE_KEY}`] || {}).v || "null");
    return data && Array.isArray(data.items) ? data : null;
  } catch { return null; }
}

// → { books, current }
export function prepareBooks({ exportBooks, gdpr, settings, live, today }) {
  let books = applyGdpr(exportBooks, gdpr);
  // start dates the app has seen itself (ui/live.js applyStarts)
  const seen = settings.started_seen || {};
  if (Object.keys(seen).length) {
    books = books.map((b) => {
      if (b.dateStarted) return b;
      const start = seen[titleKey(b.title)];
      if (!start) return b;
      if (b.shelf === READING || (b.dateRead && start <= b.dateRead)) return { ...b, dateStarted: start };
      return b;
    });
  }
  books = applyReadDates(books, settings.read_dates);
  // finished on Goodreads but not in the export yet (ui/live.js applyFinished)
  if (books.length && settings.goodreads_id && live && (live.read || []).length) {
    books = liveShelf.finished(books, live.read, { ...(settings.live_read_seen || {}) }, today, settings.live_info).books;
  }
  books = applyAppBooks(books, settings.app_books);   // entries made in the app win over Goodreads (as in ui/book_data.js)
  books = books.map(withFirstYear).map(withoutEdition);
  // what you are reading now (ui/forecasts.js currentBooks)
  let current = books.filter((b) => b.shelf === READING);
  if (settings.goodreads_id && live) {
    const merged = liveShelf.merge(books, live.items, { ...(settings.live_seen || {}) }, today, settings.live_info);
    current = merged.reading.map(withFirstYear);
  }
  return { books, current };
}


// ============================================================
// A whole run
// ============================================================

// pythonLookups: briefs and Hardcover are looked up by the Python engine (engine/python/lookup.py, databases
// first, AI only for book DNA and gaps). items = path: only write the list of books for Python and stop.
export async function run(env, { now = Date.now(), today = localToday(), lookups = true, minutes = 40, log = console.log, chatFn, fetchFn = fetch,
  outputDir = "", onlyIfNeeded = false, pythonLookups = false, items = "" } = {}) {
  const db = env.DB;
  const deadline = now + minutes * 60_000;
  const opts = { fetchFn, ...(chatFn ? { chatFn } : {}) };
  const report = { started: new Date(now).toISOString(), today, ai: hasAi(env), hardcover: Boolean(env.HARDCOVER_TOKEN), profiles: {} };
  // 0. Safety net: computed recently? Then do nothing.
  if (onlyIfNeeded) {
    const last = await db.prepare("SELECT MAX(computed) AS t FROM engine_state").first().catch(() => null);
    if (last && last.t && now - last.t < ALREADY_COMPUTED_HOURS * 3600_000) {
      log(`Already computed (${new Date(last.t).toISOString()}), the safety net is not needed.`);
      return { ...report, skipped: true, lastRun: last.t };
    }
  }
  // without AI (for lookups that should only read the tables)
  const cacheOnly = { ...env, GEMINI_API_KEY: "", GROQ_API_KEY: "", AI: undefined };
  const { results: profileRows } = await db.prepare("SELECT profile FROM book_updates").all();
  const profiles = profileRows.map((r) => r.profile);
  const entries = await readEntries(db, 0);
  const pool = await poolBooks(db);
  report.pool = pool.length;
  // 0a. Catalog. With the Python lookup only in the list run (otherwise twice per night)
  if (lookups && (!pythonLookups || items)) {
    try { report.catalog = await seedCatalog(env, { ...opts, now: Date.now() }); } catch (error) { report.catalog = { error: error.message }; }
  }
  // for the list only extend the catalog, everything else is asked by Python or the second run
  if (items) lookups = false;
  const catalog = await readCatalog(db);
  report.catalogTotal = catalog.length;

  // raw data of all profiles (the lookups share them, the tables are for everyone)
  const raw = [];
  for (const profile of profiles) {
    const data = await readAll(db, profile);
    const settings = profileSettings(entries, profile);
    raw.push({ profile, data, settings, live: liveData(entries, profile) });
  }
  // If a book has no author, take it from the same title in another profile, the pool or the catalog, when
  // there is exactly one author for it. Only for the computation. Also for books entered only in the app (app_books).
  const appBooks = raw.flatMap((r) => Object.values(r.settings.app_books || {})).filter((e) => e && e.title);
  const allBooks = [...raw.flatMap((r) => r.data.books), ...appBooks];
  report.authorsFilled = fillMissingAuthors(allBooks, [...allBooks, ...pool, ...catalog]);
  const allExport = raw.flatMap((r) => r.data.books).map(withoutEdition);   // without "(German Edition)" as in the app
  const keyed = [
    ...allExport.map((b) => ({ key: candidateKey(b.title, b.author), title: shortTitle(b), author: b.author, year: b.year || 0, dnaKey: bookKey(b.title, b.author) })),
    // books entered only in the app also need a brief and Hardcover
    ...appBooks.map((e) => ({ key: candidateKey(e.title, e.author), title: shortTitle(e), author: e.author, year: e.year || 0, dnaKey: bookKey(e.title, e.author) })),
    // what the Goodreads widget shows before it is in the export: the brief gives it its other titles (works), with which
    // the app finds the page count (server/book_info.js workTitles)
    ...liveBooks(raw).map((e) => ({ key: candidateKey(e.title, e.author), title: e.title, author: e.author, year: 0, dnaKey: bookKey(e.title, e.author) })),
    ...pool.map((b) => ({ key: b.key, title: b.title, author: b.author, year: b.year || 0, dnaKey: bookKey(b.title, b.author) })),
    ...catalog.map((b) => ({ key: b.key, title: b.title, author: b.author, year: b.year || 0, dnaKey: bookKey(b.title, b.author) })),
  ].filter((b) => b.title && b.author);

  // all spellings and languages of a book = one work (server/work_groups.js)
  const knownBriefs = await readBriefs(db, keyed.map((b) => b.key));
  const groups = workGroups(knownBriefs, await readWorks(db));
  linkSubtitles(groups, keyed);
  // almost identical titles by the same author ("Der zerbrochne Krug" = "Der zerbrochene Krug")
  const similarLinked = linkSimilarTitles(groups, keyed);
  // the best brief per work (valid book DNA before "known" before "unknown to the AI")
  const briefByGroup = new Map();
  for (const [key, brief] of Object.entries(knownBriefs)) {
    const g = groups.of(key);
    const old = briefByGroup.get(g);
    if (!old || briefRank(brief) > briefRank(old)) briefByGroup.set(g, brief);
  }
  const briefOf = (b) => briefByGroup.get(groups.of(candidateKey(b.title, b.author))) || null;
  // works that need not be asked again: brief known AND with valid book DNA
  const listedKeys = new Set(keyed.map((b) => b.key));
  const briefOk = new Set([...briefByGroup.entries()].filter(([, v]) => briefRank(v) === 2).map(([g]) => g));
  report.work = { dna: 0, dnaFromBrief: 0, facts: 0, hardcover: 0, book_brief: 0, saved_requests: 0, similar: similarLinked };

  // 0b. Book briefs: your books first, then the pool, then the catalog.
  // Not again for another spelling of a work that already has a brief
  const briefTodo = (await missingBriefs(db, keyed, now)).filter((b) => {
    if (!briefOk.has(groups.of(b.key))) return true;
    report.work.saved_requests += 1;
    return false;
  });
  report.book_brief = pythonLookups ? undefined : { needed: briefTodo.length, asked: 0, saved: 0, calls: 0 };
  if (lookups && !pythonLookups) {
    // If Groq answers instead of Gemini (or a big request fails): small batches and pauses, because Groq counts
    // per minute. Only when small batches fail twice as well, it stops for today.
    let failures = 0;
    let size = BRIEFS_PER_CALL;
    report.book_brief.providers = {};
    // at most 15 minutes, so Hardcover and the lanes still have time afterwards
    const briefEnd = Math.min(deadline, Date.now() + BRIEF_MINUTES * 60_000);
    while (briefTodo.length && report.book_brief.calls < BRIEF_CALLS && Date.now() < briefEnd) {
      const r = await briefRound(env, briefTodo, { ...opts, now: Date.now(), size });
      report.book_brief.calls += 1;
      report.book_brief.asked += r.asked;
      report.book_brief.saved += r.saved;
      if (r.provider) report.book_brief.providers[r.provider] = (report.book_brief.providers[r.provider] || 0) + 1;
      if (r.error) report.book_brief.error = r.error;
      if (r.unavailable) {
        if (size > BRIEFS_PER_CALL_SMALL) { size = BRIEFS_PER_CALL_SMALL; await pause(BRIEF_PAUSE_MS); continue; }
        if (++failures >= 2) { log("Briefs: AI not reachable, the rest next run"); break; }
        await pause(60_000);   // Minuten-Limit abwarten
        continue;
      }
      failures = 0;
      if (r.provider && r.provider !== "gemini") { size = BRIEFS_PER_CALL_SMALL; await pause(BRIEF_PAUSE_MS); }
    }
  }
  if (report.book_brief) report.book_brief.open = briefTodo.length;
  // The older single lookups only when all briefs are there (otherwise they ask what the brief settles tomorrow).
  // Without lookups (--compute-only, --list) really only read the tables
  const singleEnv = briefTodo.length || !lookups ? cacheOnly : env;

  // 1a. Series, original title, first publication (the app needs them to prepare the books)
  let facts = {};
  const factsStep = async () => { const r = await cachedSeries(singleEnv, keyed, { ...opts, now: Date.now() }); facts = r.series || {}; return r; };
  const factsResult = lookups ? await untilDone("Series and original titles", factsStep, { deadline, log }) : await factsStep();
  report.factsOpen = factsResult.pending || 0;
  // the original title links spellings ("Ein wenig Leben" ↔ "A Little Life"), then fill gaps from the work
  for (const b of keyed) {
    const f = facts[b.key];
    if (f && f.original) groups.sameKeys(b.key, candidateKey(f.original, b.author));
  }
  const keyItems = [...new Map(keyed.map((b) => [b.key, { id: b.key, key: b.key }])).values()];
  report.work.facts = fillByWork(facts, keyItems, groups, (f) => Boolean(f && (f.original || f.name || f.year))).length;
  setSeriesLookup((b) => (b && b.title && b.author ? facts[candidateKey(b.title, b.author)] || null : null));

  // 2. Prepare the books (now with first publication)
  const prepared = raw.map((r) => ({ ...r, ...prepareBooks({ exportBooks: r.data.books, gdpr: r.data.gdpr, settings: r.settings, live: r.live, today }) }));
  // Books that only appear while preparing (e.g. only in the Goodreads widget, from the GDPR copy or with a
  // differently spelled title) were not on the list for briefs and never got book DNA
  const addition = [];
  for (const p of prepared) {
    for (const b of [...p.books, ...p.current]) {
      if (!b.title || !b.author) continue;
      const k = candidateKey(b.title, b.author);
      if (listedKeys.has(k)) continue;
      listedKeys.add(k);
      addition.push({ key: k, title: shortTitle(b), author: b.author, year: b.year || 0, dnaKey: bookKey(b.title, b.author) });
    }
  }
  if (addition.length) {
    const pending = (await missingBriefs(db, addition, now)).filter((b) => !briefOk.has(groups.of(b.key)));
    briefTodo.unshift(...pending);   // your books first
    report.work.filled = pending.length;
  }

  // 1b. Book DNA: your books, what you are reading, the pool (as in ui/pages/recs.js dnaRequests)
  const dnaBooks = [];
  const seenDna = new Set();
  for (const p of prepared) {
    const mine = p.books.filter((b) => [READ, DNF, TO_READ, READING].includes(b.shelf));
    const ids = new Set(mine.map((b) => b.id));
    for (const b of [...mine, ...p.current.filter((c) => !ids.has(c.id))]) {
      if (!seenDna.has(b.id)) { seenDna.add(b.id); dnaBooks.push({ id: b.id, title: b.title, author: b.author, year: b.year }); }
    }
  }
  for (const b of pool) dnaBooks.push({ id: poolId(b.key), title: b.title, author: b.author, year: b.year || null });
  for (const b of catalog) dnaBooks.push({ id: catalogId(b.key), title: b.title, author: b.author, year: b.year || null });
  let dna = {};
  const dnaStep = async () => { const r = await cachedDna(singleEnv, dnaBooks, { ...opts, now: Date.now() }); dna = r.dna || {}; return r; };
  const dnaResult = lookups ? await untilDone("Book DNA", dnaStep, { deadline, log }) : await dnaStep();
  report.dnaOpen = dnaResult.pending || 0;
  // The book DNA is also in the brief. Before, it only came through book_dna, and only for the spelling the
  // brief was asked with (100 books with a brief but without book DNA).
  const dnaFromBrief = [];
  for (const b of dnaBooks) {
    if (dnaGood(dna[b.id])) continue;
    const brief = briefOf(b);
    if (briefRank(brief) < 2) continue;
    dna[b.id] = { ...brief.dna, ...(brief.series ? { series: brief.series } : {}) };
    dnaFromBrief.push({ id: b.id, dnaKey: bookKey(b.title, b.author) });
  }
  report.work.dnaFromBrief = dnaFromBrief.length;
  // take the book DNA from the same work (other spelling, other language) and keep it in book_dna
  const dnaFilled = fillByWork(dna, dnaBooks.map((b) => ({ id: b.id, key: candidateKey(b.title, b.author), dnaKey: bookKey(b.title, b.author) })),
    groups, dnaGood);
  report.work.dna = dnaFilled.length;
  {
    for (const f of [...dnaFromBrief, ...dnaFilled]) {
      if (f.dnaKey === "|") continue;
      try {
        await db.prepare("INSERT OR REPLACE INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind(f.dnaKey, JSON.stringify(dna[f.id]), Date.now()).run();
      } catch { /* only a reminder, asked again in the next run */ }
    }
  }

  // 1c. Reviews (tone, praise and criticism)
  const reviewBooks = prepared.flatMap((p) => p.books).filter((b) => b.shelf === READ && b.rating && String(b.review || "").trim().length >= 15);
  let tone = {};
  let notes = {};
  const toneStep = async () => {
    const r = await cachedTone(lookups ? env : cacheOnly, reviewBooks.map((b) => ({ id: b.id, rating: b.rating, text: b.review })), { ...opts, now: Date.now() });
    tone = r.tone || {};
    notes = r.notes || {};
    return r;
  };
  const toneResult = lookups ? await untilDone("Reviews", toneStep, { deadline, log }) : await toneStep();
  report.reviewsOpen = toneResult.pending || 0;

  // 1d. Hardcover, with the original title (read books first, then the wish list, then the pool)
  const hcList = [];
  const seenHc = new Set();
  for (const shelf of [READ, DNF, TO_READ]) {
    for (const p of prepared) for (const b of p.books.filter((x) => x.shelf === shelf)) {
      const key = candidateKey(b.title, b.author);
      if (!seenHc.has(key)) { seenHc.add(key); hcList.push({ key, title: shortTitle(b), author: b.author, original: originalOf(b) }); }
    }
  }
  for (const b of pool) if (!seenHc.has(b.key)) { seenHc.add(b.key); hcList.push({ key: b.key, title: b.title, author: b.author, original: originalOf(b) }); }
  for (const b of catalog) if (!seenHc.has(b.key)) { seenHc.add(b.key); hcList.push({ key: b.key, title: b.title, author: b.author, original: originalOf(b) }); }
  // only write the list for the Python lookup, then stop (the second run computes)
  if (items) {
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(items.replace(/\/[^/]*$/, ""), { recursive: true });
    await writeFile(items, JSON.stringify({ ...lookupList({ now, briefTodo, hcList }), catalog: report.catalog || null, catalogTotal: catalog.length }));
    log(`List for Python: ${briefTodo.length} briefs, ${hcList.length} books for Hardcover`);
    return { ...report, items: true, briefTodo: briefTodo.length, hcList: hcList.length };
  }
  let hcInfo = {};
  let hcLimits = 0;
  // Hardcover is asked by Python, here only read what is in the table
  const hcEnv = pythonLookups ? { ...env, HARDCOVER_TOKEN: "" } : env;
  const hcStep = async () => {
    const r = await cachedHardcover(hcEnv, hcList, { ...opts, now: Date.now() });
    hcInfo = r.info || {};
    // limit reached → wait a minute and carry on instead of stopping for today
    if (lookups && r.error && /429/.test(r.error) && hcLimits < HARDCOVER_429_MAX && Date.now() + HARDCOVER_429_WAIT_MS < deadline) {
      hcLimits += 1;
      log(`Hardcover: Limit erreicht, warte eine Minute (${hcLimits}/${HARDCOVER_429_MAX})`);
      await pause(HARDCOVER_429_WAIT_MS);
      const { error, ...rest } = r;
      return rest;
    }
    return r;
  };
  const hcResult = !env.HARDCOVER_TOKEN ? {} : lookups && !pythonLookups
    ? await untilDone("Hardcover", hcStep, { rounds: 200, deadline, wait: HARDCOVER_PAUSE_MS, log }) : await hcStep();
  report.hardcoverOpen = pythonLookups ? "Python" : hcResult.pending || 0;
  // Titles for which Hardcover only finds volumes of a series of the same name ("… 3: Der hohe Lord") are the
  // name of the series, not a book. They are dropped from the suggestions.
  const seriesOnly = new Set(hcResult.seriesOnly || []);
  report.seriesNamesHardcover = seriesOnly.size;
  // Hardcover keeps a book in all languages under one number. Same number = same work
  // (server/work_groups.js linkSameHardcover; "The Collini Case" = "Der Fall Collini").
  report.work.hardcoverId = linkSameHardcover(groups, hcInfo);
  // Hardcover from the same work (Hardcover often only knows the English edition)
  report.work.hardcover = fillByWork(hcInfo, hcList.map((b) => ({ id: b.key, key: b.key })), groups, (h) => Boolean(h && (h.rating || h.id))).length;
  if (hcResult.error) report.hardcoverError = hcResult.error;
  // your Hardcover library (exact entries instead of a title search; as in ui/pages/recs.js loadLibrary)
  let library = [];
  if (env.HARDCOVER_TOKEN && lookups) {
    try { library = (await hardcoverLibrary(env, fetchFn)).books || []; } catch (error) { report.libraryError = error.message; }
  }
  report.library = library.length;

  // 1e. Volumes of the series (for the "Reihen" view): exactly the series the app asks for
  // (stats/shelf_stats.js seriesToSize), plus all series from the original-title lookup.
  const seenSeries = new Set();
  const seriesList = [];
  for (const p of prepared) {
    for (const s of seriesToSize(p.books, dna, today)) {
      const key = `${s.name}|${s.author}`;
      if (!seenSeries.has(key)) { seenSeries.add(key); seriesList.push(s); }
    }
    for (const b of p.books) {
      const f = facts[candidateKey(b.title, b.author)];
      if (!f || !(f.n > 0) || !f.name) continue;
      const key = `${f.name}|${b.author}`;
      if (!seenSeries.has(key)) { seenSeries.add(key); seriesList.push({ name: f.name, author: b.author }); }
    }
  }
  let sizes = {};
  // without lookups: only read the table (without an AI key cachedSizes asks nobody)
  const sizesEnv = lookups ? env : { ...env, GEMINI_API_KEY: "", GROQ_API_KEY: "", AI: undefined };
  const sizesStep = async () => { const r = await cachedSizes(sizesEnv, seriesList, { ...opts, now: Date.now() }); sizes = { ...sizes, ...(r.sizes || {}) }; return r; };
  const sizesResult = lookups ? await untilDone("Series volumes", sizesStep, { rounds: 80, deadline, log }) : await sizesStep();
  report.volumesOpen = lookups ? sizesResult.pending || 0 : 0;

  // works (all languages of a book) and catalog for the Python engine (the lanes)
  const briefs = outputDir ? await readBriefs(db, keyed.map((b) => b.key)) : {};
  // spellings without their own brief get the work of their group ("already read" across languages)
  if (outputDir) report.work.book_brief = fillByWork(briefs, keyItems, groups, (b) => Boolean(b && b.work)).length;
  const catalogCandidates = catalog.filter((b) => !seriesOnly.has(b.key)).map((b) => ({ key: b.key, title: b.title, author: b.author, year: b.year || null, pages: null, langs: [],
    source: "catalog", origin: b.source, dnaId: catalogId(b.key), hc: hcInfo[b.key] || null }));

  // 3. + 4. learn and save per profile
  for (const p of prepared) {
    const started = Date.now();
    const hcByKey = { ...hcInfo };
    if (library.length) {
      for (const [key, entry] of Object.entries(matchLibrary(p.books, library, originalOf))) {
        const old = hcByKey[key];
        if (old && !old.lib && (old.ratings || 0) >= (entry.ratings || 0)) continue;
        hcByKey[key] = { ...entry, lib: true };
      }
    }
    const themes = { praise: {}, critique: {}, read: 0 };
    const tones = {};
    for (const b of p.books) {
      if (!(b.id in tone)) continue;
      tones[b.id] = tone[b.id];
      if (b.shelf !== READ) continue;
      themes.read += 1;
      for (const t of (notes[b.id] || {}).p || []) themes.praise[t] = (themes.praise[t] || 0) + 1;
      for (const t of (notes[b.id] || {}).k || []) themes.critique[t] = (themes.critique[t] || 0) + 1;
    }
    const input = { books: p.books, current: p.current, settings: p.settings, dnaById: dna, hcByKey, pool: pool.filter((b) => !seriesOnly.has(b.key)), tones, themes, today };
    const profileReport = { books: p.books.length };
    try {
      Object.assign(profileReport, checkReport(input, { briefOf, listed: listedKeys }), { seconds: Math.round((Date.now() - started) / 100) / 10 });
      // only send the Hardcover data of your books and the pool
      const wanted = new Set([...knownBooks(p.books, p.current).map((b) => candidateKey(b.title, b.author)), ...pool.map((b) => b.key)]);
      const hardcover = Object.fromEntries(Object.entries(hcByKey).filter(([key, v]) => v && wanted.has(key)));
      const computed = Date.now();
      // nothing learned here (training): Python computes it, the app reads it from the table rec_lanes
      await saveEngineState(db, p.profile, { computed, training: null, hardcover, report: { ...report, profiles: undefined, ...profileReport } });
      // everything the app would otherwise look up itself, so it does not need to.
      // Plus the input for the Python engine (engine/python/), one file per profile
      if (outputDir) {
        const { mkdir, writeFile } = await import("node:fs/promises");
        await mkdir(outputDir, { recursive: true });
        await writeFile(`${outputDir}/${p.profile}.json`, JSON.stringify(pythonInput(p.profile, input, { extra: catalogCandidates, briefs, groups, seriesOnly })));
      }
      profileReport.data = await saveData(db, p.profile, { computed, data: appData(p, { pool, dna, facts, tone, notes, sizes }) });
      log(`Profile prepared (${profileReport.withDna} books with book DNA), ${profileReport.seconds} s`);   // no profile name: the log is public
    } catch (error) {
      profileReport.error = error.stack || error.message;
      log("Profile could not be prepared (details in the Discord report)");
    }
    report.profiles[p.profile] = profileReport;
  }
  report.minutes = Math.round((Date.now() - now) / 6000) / 10;
  return report;
}

// ============================================================
// What the app needs of a profile so it does not have to look anything up itself
// ============================================================

// the app keeps reviews under "id|stars|text length" (ui/review_tone.js stamp)
export const reviewStamp = (b) => `${b.id}|${b.rating}|${String(b.review || "").length}`;

export function appData(p, { pool, dna, facts, tone, notes, sizes }) {
  const ids = new Set([...p.books.map((b) => String(b.id)), ...p.current.map((b) => String(b.id)), ...pool.map((b) => poolId(b.key))]);
  const keys = new Set([...p.books, ...p.current].map((b) => candidateKey(b.title, b.author)));
  for (const b of pool) keys.add(b.key);
  const pick = (map, wanted) => Object.fromEntries(Object.entries(map || {}).filter(([key, v]) => v && wanted.has(key)));
  const reviewNotes = {};
  for (const b of p.books) {
    if (!(b.id in tone)) continue;
    const n = notes[b.id] || {};
    reviewNotes[reviewStamp(b)] = { t: tone[b.id], p: n.p || [], k: n.k || [] };
  }
  return { pool, dna: pick(dna, ids), facts: pick(facts, keys), notes: reviewNotes, sizes: sizes || {} };
}

// ============================================================
// Check report: what looks odd to the engine
// ============================================================

// Is a book DNA usable (known, all axes)? And how good is a brief: 2 = with valid DNA,
// 1 = known, but DNA missing or broken, 0 = unknown to the AI, -1 = none
export const dnaGood = (d) => Boolean(d && d.known && Array.isArray(d.axes) && d.axes.length === AXES.length);
export function briefRank(brief) {
  if (!brief) return -1;
  if (brief.known === false) return 0;
  return dnaGood(brief.dna) ? 2 : 1;
}

// briefOf: the brief of a book (also via its work), so the report says WHY the book DNA is missing.
// listed: keys on the list for brief requests. For "no brief yet" the report shows author and key, and
// whether the book is on the list at all
export function checkReport(input, { briefOf = null, listed = null } = {}) {
  const { books, dnaById, hcByKey } = input;
  const read = books.filter((b) => b.shelf === READ);
  const warnings = [];
  const noDna = read.filter((b) => !(dnaById[b.id] && dnaById[b.id].known));
  const examples = (list) => list.slice(0, 3).map((b) => b.title).join(", ");
  if (noDna.length && briefOf) {
    const none = noDna.filter((b) => !briefOf(b));
    const unknown = noDna.filter((b) => briefOf(b) && briefOf(b).known === false);
    const odd = noDna.filter((b) => briefOf(b) && briefOf(b).known !== false);
    const detail = (list) => list.slice(0, 3).map((b) => {
      const k = candidateKey(b.title, b.author);
      const where = listed ? (listed.has(k) ? "steht auf der Liste" : "steht NICHT auf der Liste") : "";
      return `${b.title} – ${b.author || "ohne Autor:in"} [${k}${where ? `, ${where}` : ""}]`;
    }).join(", ");
    // why is the book DNA missing despite a brief?
    const why = (list) => {
      const counts = {};
      for (const b of list) {
        const d = briefOf(b).dna;
        const reason = dnaGood(d) ? "DNA im Steckbrief gut, kam aber nicht an"
          : !d ? "Steckbrief ohne DNA-Feld"
            : d.known === false ? "KI unsicher (DNA „unbekannt“)"
              : `${Array.isArray(d.axes) ? d.axes.length : 0} statt ${AXES.length} Achsen`;
        counts[reason] = (counts[reason] || 0) + 1;
      }
      return `${examples(list)}; Grund: ${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n}× ${r}`).join(", ")}`;
    };
    const parts = [[none, "noch ohne Steckbrief", detail], [unknown, "kennt die KI nicht", examples], [odd, "mit Steckbrief, aber ohne Buch-DNA", why]]
      .filter(([list]) => list.length).map(([list, text, show]) => `${list.length} ${text} (${show(list)})`);
    warnings.push(`${noDna.length} gelesene Bücher ohne Buch-DNA: ${parts.join(", ")}`);
  } else if (noDna.length) warnings.push(`${noDna.length} gelesene Bücher ohne Buch-DNA (z. B. ${examples(noDna)})`);
  const noHc = read.filter((b) => !hcByKey[candidateKey(b.title, b.author)]);
  if (noHc.length > read.length / 3) warnings.push(`${noHc.length} von ${read.length} gelesenen Büchern ohne Hardcover-Daten`);
  const rated = books.filter((b) => (b.shelf === DNF || (b.shelf === READ && b.rating)) && dnaById[b.id] && dnaById[b.id].known);
  return { withDna: rated.length, warnings };
}

// Check report as text (Markdown), sent to Discord.
// What the Python lookup needs. Book DNA axes and tags come from here, so they are defined in one place (server/dna.js).
export function lookupList({ now, briefTodo, hcList }) {
  return {
    now, axes: AXES.map(([id, left, right]) => ({ id, left, right })), tags: TAGS, maxTags: MAX_TAGS,
    book_brief: briefTodo.map((b) => ({ key: b.key, title: b.title, author: b.author, year: b.year || 0, dnaKey: b.dnaKey || bookKey(b.title, b.author), tries: b.tries || 0 })),
    hardcover: hcList.map((b) => ({ key: b.key, title: b.title, author: b.author, original: b.original || "" })),
    // second book DNA round (engine/python/themes.py): same order, your books first
    dna_more: hcList.map((b) => ({ key: b.key, dnaKey: bookKey(b.title, b.author), title: b.title, author: b.author })),
  };
}

// which AI answered how often, e.g. " (Gemini 30, Groq 5)"
const PROVIDER_NAMES = { gemini: "Gemini", groq: "Groq", cloudflare: "Cloudflare-KI" };
const providerText = (p) => {
  const parts = Object.entries(p || {}).map(([k, n]) => `${PROVIDER_NAMES[k] || k} ${n}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
};

// briefs and catalog in the check report
export function catalogLines(report) {
  const lines = [];
  const s = report.book_brief;
  if (s) {
    lines.push(`**Buch-Steckbriefe** (eine KI-Anfrage für alles, je bis zu 12 Bücher): ${s.saved} neu, ${s.calls} Anfragen${providerText(s.providers)}, noch offen ${s.open}${s.error ? ` · Problem: ${s.error}` : ""}`, "");
  }
  const v = report.catalog;
  if (v || report.catalogTotal !== undefined) {
    const parts = [];
    for (const t of (v && v.themes) || []) parts.push(`${t.name}: ${t.named ?? 0} genannt, ${t.added} neu${t.provider ? ` (${PROVIDER_NAMES[t.provider] || t.provider})` : ""}${t.error ? ` (Fehler: ${t.error})` : ""}`);
    if (v && v.hardcover) parts.push(`Hardcover viel gelesen: ${v.hardcover.added} neu${v.hardcover.error ? ` (Fehler: ${v.hardcover.error})` : ""}`);
    if (v && v.openlibrary) parts.push(`Open Library gerade gefragt: ${v.openlibrary.named} genannt, ${v.openlibrary.added} neu${v.openlibrary.error ? ` (Fehler: ${v.openlibrary.error})` : ""}`);
    if (v && v.error) parts.push(`Fehler: ${v.error}`);
    lines.push(`**Bücher-Vorrat:** ${report.catalogTotal ?? "?"} Bücher${parts.length ? ` · heute: ${parts.join(" · ")}` : ""}`, "");
  }
  return lines;
}

export function summary(report) {
  if (report.skipped) return `## Rechenwerk ${report.today}\n\nSicherheitsnetz: schon gerechnet um ${new Date(report.lastRun).toISOString().slice(11, 16)} UTC, nichts zu tun.\n`;
  const lines = [`## Rechenwerk ${report.today}`, "",
    `Dauer: ${report.minutes} Minuten · KI: ${report.ai ? "ja" : "nein"} · Hardcover: ${report.hardcover ? "ja" : "nein"} · Pool: ${report.pool} Bücher`, "",
    "**Noch offen** (kommt beim nächsten Lauf dran): " + [["Reihen/Originaltitel", report.factsOpen], ["Buch-DNA", report.dnaOpen],
      ["Rezensionen", report.reviewsOpen], ["Hardcover", report.hardcoverOpen], ["Bände der Reihen", report.volumesOpen]]
      .map(([name, n]) => `${name} ${n || 0}`).join(" · "), ""];
  if (report.hardcoverError) lines.push(`Hardcover-Fehler: ${report.hardcoverError}`, "");
  // what was filled in from the work (other spelling or language), without AI
  const w = report.work;
  if (w && (w.dna || w.dnaFromBrief || w.facts || w.hardcover || w.book_brief || w.saved_requests || w.similar || w.hardcoverId)) {
    lines.push(`**Gleiches Werk, andere Schreibweise/Sprache:** Buch-DNA übernommen ${w.dna} · Buch-DNA aus dem Steckbrief ${w.dnaFromBrief || 0} · Reihe/Originaltitel ${w.facts} · `
      + `Hardcover ${w.hardcover} · Werk zugeordnet ${w.book_brief} · Steckbrief-Anfragen gespart ${w.saved_requests}` + (w.filled ? ` · Bücher für Steckbriefe nachgetragen ${w.filled}` : "")
      + (w.similar ? ` · fast gleiche Titel verbunden ${w.similar}` : "")
      + (w.hardcoverId ? ` · über die Hardcover-Nummer verbunden ${w.hardcoverId}` : ""), "");
  }
  if (report.authorsFilled) lines.push(`**Autor:in nachgetragen** (vom selben Titel in einem anderen Profil, Pool oder Vorrat): ${report.authorsFilled} Bücher`, "");
  lines.push(...catalogLines(report));
  for (const [profile, p] of Object.entries(report.profiles || {})) {
    lines.push(`### ${profile}`, "");
    if (p.error) { lines.push("**Fehler:**", "```", p.error, "```", ""); continue; }
    lines.push(`${p.books} Bücher, ${p.withDna ?? "–"} mit Buch-DNA und Sternen · für Python vorbereitet in ${p.seconds} s`, "");
    lines.push(p.warnings && p.warnings.length ? `**Komisch:**\n${p.warnings.map((w) => `- ${w}`).join("\n")}` : "Nichts Komisches gefunden.", "");
  }
  return `${lines.join("\n")}\n`;
}

// ============================================================
// Command line
// ============================================================

if (import.meta.url === `file://${process.argv[1]}`) {
  const env = {
    DB: remoteD1({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN, databaseId: process.env.D1_DATABASE_ID }),
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
    GROQ_API_KEY: process.env.GROQ_API_KEY || "",
    HARDCOVER_TOKEN: process.env.HARDCOVER_TOKEN || "",
    GOOGLE_BOOKS_KEY: process.env.GOOGLE_BOOKS_KEY || "",
  };
  const lookups = !process.argv.includes("--compute-only");
  // --list <file> only writes the list of books for the Python lookup (engine/python/lookup.py)
  const listAt = process.argv.indexOf("--list");
  // bring an older database up to the current table names first (server/migrations.js)
  migrate(env.DB).then((changes) => { if (changes.length) console.log(`Database migrated: ${changes.length} changes.`); })
    .then(() => run(env, { lookups, minutes: Number(process.env.ENGINE_MINUTES) || 40, outputDir: process.env.ENGINE_OUTPUT || "",
    onlyIfNeeded: process.env.ENGINE_ONLY_IF_NEEDED === "1",
    pythonLookups: process.env.ENGINE_LOOKUP === "python", items: listAt > 0 ? process.argv[listAt + 1] || "" : "" }))
    .then(async (report) => {
      // The log is public: only counts there. The detailed check report goes to Discord (engine/report.mjs).
      console.log(publicLine(report));
      if (listAt < 0) await writeReport(summary(report));
      const failed = Object.values(report.profiles || {}).some((p) => p.error);
      process.exitCode = failed ? 1 : 0;
    })
    .catch(async (error) => {
      console.error("Rechenwerk stopped with an error (details in the Discord report).");
      await writeReport(`### Error\n\n\`\`\`\n${error.stack || error.message}\n\`\`\`\n`);
      process.exitCode = 1;
    });
}

// Books on the live shelf (Goodreads widget) that are not in the export yet. The widget knows no author: it comes
// from the page count lookup of the app (settings.live_info). Without an author they wait for the next run.
export function liveBooks(raw) {
  const books = [];
  for (const r of raw) {
    if (!r.live || !Array.isArray(r.live.items)) continue;
    const known = new Set(r.data.books.map((b) => titleKey(b.title)));
    const info = r.settings.live_info || {};
    for (const item of r.live.items) {
      const title = item.shortTitle || item.title;
      const author = (info[titleKey(item.title)] || {}).author || "";
      if (title && author && !known.has(titleKey(title)) && !known.has(titleKey(item.title))) books.push({ title, author });
    }
  }
  return books;
}

// Author for books without one, from other entries with the same title (only if unambiguous)
export function fillMissingAuthors(books, sources) {
  const byTitle = new Map();
  for (const b of sources) {
    if (!b || !b.title || !String(b.author || "").trim()) continue;
    const t = titleKey(b.title);
    if (t.length < 3) continue;
    if (!byTitle.has(t)) byTitle.set(t, new Map());
    byTitle.get(t).set(candidateKey("x", b.author).split("|")[1], b.author);
  }
  let filled = 0;
  for (const b of books) {
    if (!b || !b.title || String(b.author || "").trim()) continue;
    const found = byTitle.get(titleKey(b.title));
    if (!found || found.size !== 1) continue;
    b.author = [...found.values()][0];
    filled += 1;
  }
  return filled;
}
