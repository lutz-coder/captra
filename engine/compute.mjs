// The engine: computes at night what the app would otherwise compute when it opens.
//
// Runs on GitHub Actions (.github/workflows/engine.yml), every night and on request. Steps:
//   0a. The catalog grows (server/works.js): books on two topics and what is popular on Hardcover.
//   0b. Book briefs (server/briefs.js): ONE AI request per new book with everything (series, original title,
//       book DNA, countries). The older single lookups (1a, 1b) only ask for what the brief could not settle,
//       and only once all briefs are there.
//   1. Look up until everything is there (or time is up): series/original title (book_facts), book DNA (book_dna),
//      reviews (review_notes), Hardcover (hardcover_books and your Hardcover library), series volumes
//      (series_volumes). The same server files as the app (server/*.js), the same tables.
//   2. Prepare each profile's books exactly like the app (export + data copy + Goodreads widget + settings).
//   2a. Audiobook progress from the Spotify playlists of connected accounts (engine/spotify.mjs). Audiobooks that
//       are no book of yours yet get briefs, book DNA and a star estimate (lanes "spotify").
//   3. Write one input file per profile for the Python engine (python_input.mjs), which computes the lanes,
//      the wish list, "Passt das zu dir?" and the reading profile.
//   4. Write Hardcover data, data for the app and a check report into the table engine_state.
//
// Usage: node engine/compute.mjs                  (environment variables: engine/README.md)
//        node engine/compute.mjs --compute-only   (without asking the AI or Hardcover)
//        node engine/compute.mjs --list <file>    (only the list of books for engine/python/lookup.py)

import { READ, DNF, READING, TO_READ, seriesTitleKey, shortTitle, withoutEdition } from "../public/js/data/books.js";
import { isReadLimit } from "./read_budget.mjs";
import { publicLine, writeFacts, writeReport } from "./report.mjs";
import { matchLibrary } from "../public/js/stats/hardcover_library.js";
import { candidateKey, knownWork, readByAuthor, setWorkLookup } from "../public/js/stats/recommend.js";
import { originalOf, seriesOf, setSeriesLookup } from "../public/js/stats/series.js";
import { seriesToSize } from "../public/js/stats/shelf_stats.js";
import { readAll } from "../server/books.js";
import { cachedDna } from "../server/dna.js";
import { cachedHardcover, hardcoverLibrary } from "../server/hardcover.js";
import { hasAi } from "../server/llm.js";
import { poolBooks } from "../server/pool.js";
import { saveData, saveEngineState } from "../server/engine_state.js";
import { cachedTone } from "../server/review_tone.js";
import { cachedSeries } from "../server/series_check.js";
import { cachedSizes, sizeKey } from "../server/series_sizes.js";
import { readEntries } from "../server/store.js";
import { cachedDetails } from "../server/blurb.js";
import { useGoogleKey } from "../server/cover_sources.js";
import { missingBriefs, readBriefs, unknownWithBlurb, briefRound, BRIEFS_PER_CALL, BRIEFS_PER_CALL_SMALL } from "../server/briefs.js";
import { readCatalog, readTrending, isTrending, seedCatalog } from "../server/works.js";
import { fetchWidget, readUpdates, refreshUpdates } from "../server/goodreads_updates.js";
import { readChecks, readWidget } from "../server/widget_books.js";
import { fillByWork, linkAccents, linkSameHardcover, linkSimilarTitles, linkSubtitles, linkTitlesWithoutAuthor, readWorks, sharedWorks, workGroups, workTitles } from "../server/work_groups.js";
import { bookKey } from "../server/places.js";
import { migrate } from "../server/migrations.js";
import { remoteD1 } from "./d1.mjs";
import { followedIds, thereBefore } from "../public/js/stats/follow.js";
import { spotifyStep } from "./spotify.mjs";
import { deviceLines } from "./devices.mjs";
import { profileLabel } from "./overview.mjs";
import { seriesPlan } from "./next_volumes.mjs";
import { addSeriesVolumes } from "../server/series_stock.js";
import { addGoodbooksStock, ownBooks, readersOf } from "../server/goodbooks.js";
import { hardcoverSeriesStep, readBookSeries } from "../server/hardcover_series.js";
import { knownBooks, poolId, pythonInput, starsOf } from "./python_input.mjs";
import { engineProfiles, profileSettings, liveData, prepareBooks, liveBooks, fillMissingAuthors, titlesWithoutAuthor } from "./profile_books.mjs";
import { reviewStamp, appData, dnaGood, briefRank, checkReport, lookupList, reportFacts, summary } from "./check_report.mjs";

// also from here, as before the split
export { profileSettings, liveData, prepareBooks, liveBooks, fillMissingAuthors, reviewStamp, appData, dnaGood, briefRank, checkReport, lookupList, summary };

// Hardcover allows 60 requests per minute and one round makes up to 10: pause 12 s between rounds
// (1.2 s gave ~120 requests per minute and error 429).
const HARDCOVER_PAUSE_MS = 12_000;
const TITLE_AUTHORS_SINCE = 1797465600000;   // 2026-12-17, as engine/python/lookup.py
const HARDCOVER_429_WAIT_MS = 60_000;        // on 429 wait a minute and carry on
const HARDCOVER_429_MAX = 5;                 // this many per run, the rest in the next run
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const BRIEF_CALLS = 100;               // at most this many brief requests per run (12 books each)
const BRIEF_MINUTES = 15;              // time budget for the briefs per run
const BRIEF_PAUSE_MS = 25_000;         // pause after every Groq request (Groq counts tokens per minute)
export const catalogId = (key) => `v:${key}`;
export const spotifyId = (key) => `s:${key}`;   // audiobook on a Spotify playlist, no book of yours yet
export const nextVolumeId = (key) => `r:${key}`;   // next volume of one of your series (engine/next_volumes.mjs)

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
// A whole run
// ============================================================

// pythonLookups: briefs and Hardcover are looked up by the Python engine (engine/python/lookup.py, databases
// first, AI only for book DNA and gaps). items = path: only write the list of books for Python and stop.
export async function run(env, { now = Date.now(), today = localToday(), lookups = true, minutes = 40, log = console.log, chatFn, fetchFn = fetch,
  outputDir = "", pythonLookups = false, items = "" } = {}) {
  const db = env.DB;
  const deadline = now + minutes * 60_000;
  const opts = { fetchFn, ...(chatFn ? { chatFn } : {}) };
  const report = { started: new Date(now).toISOString(), today, ai: hasAi(env), hardcover: Boolean(env.HARDCOVER_TOKEN), profiles: {} };
  // without AI (for lookups that should only read the tables)
  const cacheOnly = { ...env, GEMINI_API_KEY: "", GROQ_API_KEY: "", AI: undefined };
  const { results: profileRows } = await db.prepare("SELECT profile FROM book_updates").all();
  const entries = await readEntries(db, 0);
  // also profiles that never uploaded a file (no books yet, or only entered in the app): they get suggestions too
  const profiles = engineProfiles(profileRows.map((r) => r.profile), entries);
  const pool = await poolBooks(db);
  report.pool = pool.length;
  // 0a. Catalog. With the Python lookup only in the list run (otherwise twice per night)
  const growStock = lookups && (!pythonLookups || items);
  if (growStock) {
    try { report.catalog = await seedCatalog(env, { ...opts, now: Date.now() }); } catch (error) { report.catalog = { error: error.message }; }
  }
  // for the list only extend the catalog, everything else is asked by Python or the second run
  if (items) lookups = false;
  const catalog = await readCatalog(db);
  const trending = isTrending(await readTrending(db));   // named as read a lot in the last 30 days
  report.catalogTotal = catalog.length;

  // raw data of all profiles (the lookups share them, the tables are for everyone)
  const raw = [];
  const widget = await readWidget(db);   // books from the Goodreads widgets (server/widget_books.js)
  const widgetChecks = await readChecks(db);
  // everyone's Goodreads updates, also when nobody opened captra since (not in the demo or a run without lookups)
  if (lookups) {
    report.goodreads = await refreshUpdates(db, { fetchHtml: (url) => fetchWidget(url, fetchFn), today, quiet: true })
      .catch((error) => ({ error: error.message }));
    if (report.goodreads.fetched) log(`Goodreads updates: ${report.goodreads.fetched} profiles asked, ${report.goodreads.errors} without an answer, ${report.goodreads.added} new entries`);
  }
  const { updates } = await readUpdates(db);
  for (const profile of profiles) {
    const data = await readAll(db, profile);
    const settings = profileSettings(entries, profile);
    raw.push({ profile, data, settings, live: liveData(entries, profile), widget: widget[profile] || null,
      checked: widgetChecks[profile] || {}, updates: updates[profile] || [] });
  }
  // If a book has no author, take it from the same title in another profile, the pool or the catalog, when
  // there is exactly one author for it. Only for the computation. Also for books entered only in the app (app_books).
  const appBooks = raw.flatMap((r) => Object.values(r.settings.app_books || {})).filter((e) => e && e.title);
  const allBooks = [...raw.flatMap((r) => r.data.books), ...appBooks];
  // authors the lookup found by title alone (Hardcover; for live shelves without an author)
  const titleAuthors = await readTitleAuthors(db);
  const byTitle = Object.fromEntries(titleAuthors.map((r) => [seriesTitleKey(r.title), r.author]));
  report.authorsFilled = fillMissingAuthors(allBooks, [...allBooks, ...pool, ...catalog, ...titleAuthors]);
  const noAuthor = titlesWithoutAuthor(raw, allBooks, byTitle);
  const allExport = raw.flatMap((r) => r.data.books).map(withoutEdition);   // without "(German Edition)" as in the app
  const keyed = [
    ...allExport.map((b) => ({ key: candidateKey(b.title, b.author), title: shortTitle(b), author: b.author, year: b.year || 0, dnaKey: bookKey(b.title, b.author) })),
    // books entered only in the app also need a brief and Hardcover
    ...appBooks.map((e) => ({ key: candidateKey(e.title, e.author), title: shortTitle(e), author: e.author, year: e.year || 0, dnaKey: bookKey(e.title, e.author) })),
    // what the Goodreads widget shows before it is in the export: the brief gives it its other titles (works), with which
    // the app finds the page count (server/book_info.js workTitles)
    ...liveBooks(raw, byTitle).map((e) => ({ key: candidateKey(e.title, e.author), title: e.title, author: e.author, year: 0, dnaKey: bookKey(e.title, e.author) })),
    ...[...pool, ...catalog].map((b) => ({ key: b.key, title: b.title, author: b.author, year: b.year || 0, dnaKey: bookKey(b.title, b.author), stock: true })),
  ].filter((b) => b.title && b.author);

  // all spellings and languages of a book = one work (server/work_groups.js)
  const knownBriefs = await readBriefs(db, keyed.map((b) => b.key));
  const worksRows = await readWorks(db);
  const groups = workGroups(knownBriefs, worksRows);
  linkSubtitles(groups, keyed);
  // a title that names the author ("Das Tagebuch der Anne Frank" = "Tagebuch")
  linkTitlesWithoutAuthor(groups, keyed);
  // almost identical titles by the same author ("Der zerbrochne Krug" = "Der zerbrochene Krug")
  const similarLinked = linkSimilarTitles(groups, keyed);
  // the same key except for accents or Unicode form ("Brontë" = "Bronte")
  for (const b of keyed) groups.of(b.key);   // every key of your books and the stock takes part
  const accentsLinked = linkAccents(groups);
  // the best brief per work (valid book DNA before "known" before "unknown to the AI")
  const briefByGroup = new Map();
  const rememberBrief = (key, brief) => {
    const g = groups.of(key);
    const old = briefByGroup.get(g);
    if (!old || briefRank(brief) > briefRank(old)) briefByGroup.set(g, brief);
  };
  for (const [key, brief] of Object.entries(knownBriefs)) rememberBrief(key, brief);
  const briefOf = (b) => briefByGroup.get(groups.of(candidateKey(b.title, b.author))) || null;
  // works that need not be asked again: brief known AND with valid book DNA
  const listedKeys = new Set(keyed.map((b) => b.key));
  const briefOk = new Set([...briefByGroup.entries()].filter(([, v]) => briefRank(v) === 2).map(([g]) => g));
  report.work = { dna: 0, dnaFromBrief: 0, facts: 0, hardcover: 0, book_brief: 0, saved_requests: 0, similar: similarLinked, accents: accentsLinked };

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
        await pause(60_000);   // wait out the per-minute limit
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
  const prepared = raw.map((r) => ({ ...r, ...prepareBooks({ exportBooks: r.data.books, gdpr: r.data.gdpr, settings: r.settings, live: r.live, widget: r.widget, checked: r.checked, updates: r.updates, today }) }));
  // 2a. Audiobook progress from Spotify playlists (engine/spotify.mjs): added to the entered progress of this run
  report.spotify = await spotifyStep(db, prepared, { clientId: env.SPOTIFY_CLIENT_ID || "", today, fetchFn, log, now })
    .catch((error) => ({ error: error.message }));
  report.devices = await deviceLines(db, profileLabel, now).catch(() => []);   // for the report (engine/devices.mjs)
  // 2b. The next volume of your series (engine/next_volumes.mjs), from the volume lists asked earlier (only read here,
  // step 1e asks for new series). Before the lookups, so they get a brief, book DNA and Hardcover like your books.
  // With the book DNA known so far (only read): series that only the book DNA names (no "#2" in the Goodreads title)
  // were missing before, so their volume count was never read and no next volume came
  const readOnly = { ...env, GEMINI_API_KEY: "", GROQ_API_KEY: "", AI: undefined };
  const ownForDna = new Map();
  for (const p of prepared) for (const b of p.books) if (b.title && b.author) ownForDna.set(b.id, { id: b.id, title: b.title, author: b.author });
  const knownDna = (await cachedDna(readOnly, [...ownForDna.values()], { ...opts, now }).catch(() => ({}))).dna || {};
  const seriesKnown = [];
  for (const p of prepared) {
    for (const s of seriesToSize(p.books, knownDna, today)) seriesKnown.push(s);
    for (const b of p.books) {
      const f = facts[candidateKey(b.title, b.author)];
      if (f && f.n > 0 && f.name) seriesKnown.push({ name: f.name, author: b.author });
    }
  }
  const knownSizes = (await cachedSizes(readOnly, seriesKnown, { ...opts, now }).catch(() => ({}))).sizes || {};
  const sizeOfKnown = (name, author) => knownSizes[sizeKey(name, author)] || null;
  const stockVolumes = [];
  for (const p of prepared) {
    const plan = seriesPlan(p.books, knownDna, today, sizeOfKnown);
    p.nextVolumes = plan.next;
    p.seriesSkipped = plan.skipped;
    stockVolumes.push(...plan.volumes);
  }
  report.nextVolumes = prepared.reduce((n, p) => n + p.nextVolumes.length, 0);
  // all volumes of your series into the stock (a few dozen per night): then they get a brief, book DNA and Hardcover
  // like every stock book, and the next volume is known before you get there
  if (growStock) {
    const series = await addSeriesVolumes(db, stockVolumes, { now }).catch((error) => ({ named: 0, added: 0, error: error.message }));
    report.catalog = { ...(report.catalog || {}), series };
  }
  // 2c. "Leser:innen mochten auch" (server/goodbooks.js): what the readers of your liked books liked too, by all titles
  // of a book (the data set knows "The Little Prince", you maybe "Der kleine Prinz")
  // German titles the German National Library does not know (engine/python/dnb.py): made up by the AI, not shown
  const noGerman = new Set(((await db.prepare("SELECT work FROM dnb_titles WHERE found = 0").all().catch(() => ({}))).results || []).map((r) => r.work));
  report.work = { ...(report.work || {}), noGerman: noGerman.size };
  const titlesSoFar = workTitles(groups, worksRows, knownBriefs, noGerman);
  const otherTitles = (b) => {
    const key = candidateKey(b.title, b.author);
    const t = titlesSoFar(key) || {};
    return [t.en, t.de, knownBriefs[key] && knownBriefs[key].original];
  };
  for (const p of prepared) {
    const own = ownBooks([...p.books, ...p.current].map((b) => ({ title: b.title, author: b.author, stars: starsOf(b) })), otherTitles);
    p.goodbooks = await readersOf(db, own);
  }
  if (growStock) {
    const goodbooks = await addGoodbooksStock(db, prepared.map((p) => p.goodbooks.readers), { now }).catch((error) => ({ added: 0, error: error.message }));
    report.catalog = { ...(report.catalog || {}), goodbooks };
  }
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
  // audiobooks on your Spotify playlists that are no book of yours yet, and the next volumes of your series:
  // briefs and book DNA like your books
  for (const p of prepared) {
    for (const b of [...(p.spotifyBooks || []), ...p.nextVolumes]) {
      if (!b.title || !b.author) continue;
      const k = candidateKey(b.title, b.author);
      if (listedKeys.has(k)) continue;
      listedKeys.add(k);
      addition.push({ key: k, title: b.title, author: b.author, year: 0, dnaKey: bookKey(b.title, b.author) });
    }
  }
  if (addition.length) {
    const pending = (await missingBriefs(db, addition, now)).filter((b) => !briefOk.has(groups.of(b.key)));
    briefTodo.unshift(...pending);   // your books first
    report.work.filled = pending.length;
    // their briefs count too (also "the AI does not know it"); otherwise the report called them never asked
    for (const [key, brief] of Object.entries(await readBriefs(db, addition.map((b) => b.key)))) rememberBrief(key, brief);
  }
  // your books the AI did not know: once more with their blurb (only the list for Python, which asks the AI)
  if (items) {
    const waiting = new Set(briefTodo.map((b) => b.key));
    const own = [...keyed.filter((b) => !b.stock), ...addition].filter((b) => !waiting.has(b.key) && !briefOk.has(groups.of(b.key)));
    const again = await unknownWithBlurb(db, own, (title, author) => cachedDetails(db, "", title, author, now, fetchFn), now);
    briefTodo.unshift(...again);
    if (again.length) log(`Unknown books asked again with a blurb: ${again.length}`);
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
  for (const p of prepared) {
    for (const b of p.spotifyBooks || []) {
      const id = spotifyId(candidateKey(b.title, b.author));
      if (b.author && !seenDna.has(id)) { seenDna.add(id); dnaBooks.push({ id, title: b.title, author: b.author, year: null }); }
    }
  }
  for (const p of prepared) {
    for (const b of p.nextVolumes) {
      const id = nextVolumeId(b.key);
      if (!seenDna.has(id)) { seenDna.add(id); dnaBooks.push({ id, title: b.title, author: b.author, year: null }); }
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
  const editions = [];   // the same books by their ISBN, with the year Goodreads names
  const seenHc = new Set();
  // the admin's books first: each night asks and corrects only so many editions
  // who follows whom (stats/follow.js): the friends of each profile
  const followable = prepared.map((p) => p.profile);
  const before = thereBefore(prepared.map((p) => ({ id: p.profile, following: p.settings.following })));
  const admins = new Set(((await db.prepare(`SELECT profile FROM "user" WHERE role = 'admin'`).all().catch(() => ({}))).results || []).map((r) => r.profile));
  const ownerFirst = [...prepared].sort((a, b) => admins.has(b.profile) - admins.has(a.profile));
  for (const shelf of [READ, DNF, TO_READ]) {
    for (const p of ownerFirst) for (const b of p.books.filter((x) => x.shelf === shelf)) {
      const key = candidateKey(b.title, b.author);
      if (!seenHc.has(key)) { seenHc.add(key); hcList.push({ key, title: shortTitle(b), author: b.author, original: originalOf(b) }); }
      if (b.isbn && !editions.some((e) => e.key === key)) editions.push({ key, title: shortTitle(b), author: b.author, year: b.year, isbn: b.isbn });
    }
  }
  for (const p of prepared) for (const b of p.nextVolumes) if (!seenHc.has(b.key)) { seenHc.add(b.key); hcList.push({ key: b.key, title: b.title, author: b.author, original: b.title }); }
  for (const b of pool) if (!seenHc.has(b.key)) { seenHc.add(b.key); hcList.push({ key: b.key, title: b.title, author: b.author, original: originalOf(b) }); }
  for (const b of catalog) if (!seenHc.has(b.key)) { seenHc.add(b.key); hcList.push({ key: b.key, title: b.title, author: b.author, original: originalOf(b) }); }
  // only write the list for the Python lookup, then stop (the second run computes)
  if (items) {
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(items.replace(/\/[^/]*$/, ""), { recursive: true });
    await writeFile(items, JSON.stringify({ ...lookupList({ now, briefTodo, hcList, noAuthor, editions }), catalog: report.catalog || null, catalogTotal: catalog.length }));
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
  // German and English title per work (the app shows titles in the language you chose). After all linking above.
  const titlesOf = workTitles(groups, worksRows, knownBriefs, noGerman);
  // which books of all profiles are one work, for the app ("Du und …", who read a book) and findWork here
  setWorkLookup((key) => groups.of(key));
  const shared = sharedWorks(groups, Object.fromEntries(prepared.map((p) => [p.profile,
    [...p.books, ...p.current].map((b) => candidateKey(b.title, b.author))])));
  report.work.acrossProfiles = shared.acrossProfiles;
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
  // plus series Hardcover names for a single book of yours that has none from the AI ("Charlie and the Chocolate
  // Factory"): once their volume list confirms a real series, the Python lookup takes them over (lookup.py)
  const withoutSeries = [...new Set(prepared.flatMap((p) => p.books.filter((b) => b.title && b.author)
    .map((b) => candidateKey(b.title, b.author)).filter((k) => !(facts[k] && facts[k].name))))];
  const hcBookSeries = lookups ? await readBookSeries(db, withoutSeries).catch(() => ({})) : {};
  for (const p of prepared) {
    for (const b of p.books) {
      const h = hcBookSeries[candidateKey(b.title, b.author)];
      if (!h || !(h.n >= 1)) continue;
      const key = `${h.name}|${b.author}`;
      if (!seenSeries.has(key)) { seenSeries.add(key); seriesList.push({ name: h.name, author: b.author }); }
    }
  }
  // the volumes from Hardcover first (a few series per run), with your books' titles as hints for the right series
  if (lookups) {
    const hints = {};
    for (const p of prepared) {
      for (const b of p.books) {
        const f = facts[candidateKey(b.title, b.author)];
        if (!f || !f.name) continue;
        const k = sizeKey(f.name, b.author);
        hints[k] = [...new Set([...(hints[k] || []), f.original || "", b.title.replace(/\s*\([^)]*\)\s*$/, "")].filter(Boolean))].slice(0, 12);
      }
    }
    report.seriesHardcover = await hardcoverSeriesStep(env, seriesList.map((s) => ({ ...s, hints: hints[sizeKey(s.name, s.author)] || [] })), { now: Date.now(), fetchFn })
      .catch((error) => ({ asked: 0, found: 0, pending: 0, error: error.message }));
  }
  let sizes = {};
  // without lookups: only read the table (without an AI key cachedSizes asks nobody)
  const sizesEnv = lookups ? env : { ...env, GEMINI_API_KEY: "", GROQ_API_KEY: "", AI: undefined };
  const sizesStep = async () => { const r = await cachedSizes(sizesEnv, seriesList, { ...opts, now: Date.now() }); sizes = { ...sizes, ...(r.sizes || {}) }; return r; };
  const sizesResult = lookups ? await untilDone("Series volumes", sizesStep, { rounds: 80, deadline, log }) : await sizesStep();
  report.volumesOpen = lookups ? sizesResult.pending || 0 : 0;
  // where Hardcover and the AI disagree about a series' volumes (server/hardcover_series.js mergeVolumes)
  report.seriesDisagree = seriesList.map((s) => [s.name, sizes[sizeKey(s.name, s.author)]])
    .filter(([, v]) => v && v.disagree).map(([name, v]) => `${name}: ${v.disagree}`);

  // works (all languages of a book) and catalog for the Python engine (the lanes)
  const briefs = outputDir ? await readBriefs(db, keyed.map((b) => b.key)) : {};
  // spellings without their own brief get the work of their group ("already read" across languages)
  if (outputDir) report.work.book_brief = fillByWork(briefs, keyItems, groups, (b) => Boolean(b && b.work)).length;
  const catalogCandidates = catalog.filter((b) => !seriesOnly.has(b.key)).map((b) => ({ key: b.key, title: b.title, author: b.author, year: b.year || null, pages: null, langs: [],
    source: "catalog", origin: b.source, dnaId: catalogId(b.key), hc: hcInfo[b.key] || null }));

  // your Spotify audiobooks (origin "spotify": Python only estimates them, in their own row on Vorschläge)
  const spotifyCandidates = (p) => (p.spotifyBooks || []).filter((b) => b.author).map((b) => {
    const key = candidateKey(b.title, b.author);
    return { key, title: b.title, author: b.author, year: null, pages: null, langs: [], source: "spotify", origin: "spotify",
      dnaId: spotifyId(key), hc: hcInfo[key] || null };
  });

  // the next volumes of your series (origin "series": only the lane "Reihe weiterlesen" takes later volumes)
  const nextVolumeCandidates = (p) => p.nextVolumes.map((b) => ({ key: b.key, title: b.title, author: b.author, year: null, pages: null,
    // separate from year: findWork takes two books of one author and year for the same work, two volumes can share a year
    first_year: briefOf(b)?.year || null,
    langs: [], source: "series", origin: "series", dnaId: nextVolumeId(b.key), hc: hcInfo[b.key] || null,
    // the series name as Python sees the volume before (with its book DNA, as python_input.mjs seriesFields):
    // before, the name came from the title alone and differed from the AI's name, so the volume before was not found
    series_name: seriesOf(b.from, dna[b.from.id])?.name || b.series_name, series_number: b.series_number }));

  // the admin's lanes are written out in the check report, the others' only counted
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
    const input = { books: p.books, current: p.current, settings: p.settings, dnaById: dna, hcByKey, pool: pool.filter((b) => !seriesOnly.has(b.key)), tones, themes, notes, today };
    const profileReport = { admin: admins.has(p.profile), books: p.books.length, goodbooks: { liked: p.goodbooks.liked, found: p.goodbooks.matched } };
    try {
      Object.assign(profileReport, checkReport(input, { briefOf, listed: listedKeys }), { seconds: Math.round((Date.now() - started) / 100) / 10 });
      // only send the Hardcover data of your books and the pool
      const wanted = new Set([...knownBooks(p.books, p.current).map((b) => candidateKey(b.title, b.author)), ...pool.map((b) => b.key)]);
      const hardcover = Object.fromEntries(Object.entries(hcByKey).filter(([key, v]) => v && wanted.has(key)));
      const computed = Date.now();
      // nothing learned here (training): Python computes it, the app reads it from the table rec_lanes
      await saveEngineState(db, p.profile, { computed, training: null, hardcover, report: profileReport });   // only what concerns this profile: its members may read it
      // everything the app would otherwise look up itself, so it does not need to.
      // Plus the input for the Python engine (engine/python/), one file per profile
      if (outputDir) {
        const { mkdir, writeFile } = await import("node:fs/promises");
        await mkdir(outputDir, { recursive: true });
        await writeFile(`${outputDir}/${p.profile}.json`, JSON.stringify(pythonInput(p.profile, input, { extra: [...spotifyCandidates(p), ...nextVolumeCandidates(p), ...catalogCandidates], briefs, groups, seriesOnly, titlesOf, trending,
          following: followedIds(p.settings.following, followable, p.profile, before), fullReport: admins.has(p.profile), seriesSkipped: p.seriesSkipped || [], goodbooks: p.goodbooks.books, knownElsewhere: knownElsewhere(p, prepared), seriesConfirmed: seriesPlan(p.books, dna, today, (name, author) => sizes[sizeKey(name, author)] || sizeOfKnown(name, author)).confirmed })));
      }
      const saved = await saveData(db, p.profile, { computed, data: appData(p, { pool, dna, facts, tone, notes, sizes, titlesOf, works: shared.works }) });
      profileReport.data = true;
      profileReport.dataParts = saved.parts;   // more than 1: bigger than one D1 row, saved in parts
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

// Friends' read books that the app counts as one of yours under another title or edition ("Die Sache mit Rachel"
// when you read "The Rachel Incident"): the book page's check (findWork), which Python cannot do itself.
// → their keys (Python's friends lane drops them)
export function knownElsewhere(p, profiles) {
  const mine = readByAuthor(knownBooks(p.books, p.current));
  const keys = new Set();
  for (const other of profiles) {
    if (other === p) continue;
    for (const b of other.books || []) {
      if (b.shelf === READ && b.title && b.author && knownWork(b, mine)) keys.add(candidateKey(b.title, b.author));
    }
  }
  return [...keys];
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
    SPOTIFY_CLIENT_ID: process.env.SPOTIFY_CLIENT_ID || "",
  };
  useGoogleKey(env.GOOGLE_BOOKS_KEY);
  const lookups = !process.argv.includes("--compute-only");
  // --list <file> only writes the list of books for the Python lookup (engine/python/lookup.py)
  const listAt = process.argv.indexOf("--list");
  // bring an older database up to the current table names first (server/migrations.js)
  migrate(env.DB).then((changes) => { for (const change of changes) console.log(`Database migration: ${change}`); })
    .then(() => run(env, { lookups, minutes: Number(process.env.ENGINE_MINUTES) || 40, outputDir: process.env.ENGINE_OUTPUT || "",
    pythonLookups: process.env.ENGINE_LOOKUP === "python", items: listAt > 0 ? process.argv[listAt + 1] || "" : "" }))
    .then(async (report) => {
      // The log is public: only counts there. The detailed check report goes to Discord (engine/report.mjs).
      console.log(publicLine(report));
      if (listAt < 0) { await writeReport(summary(report)); await writeFacts(reportFacts(report)); }
      // profiles stopped by the engine's share of the D1 day limit are no error: the next run does them
      const failed = Object.values(report.profiles || {}).some((p) => p.error && !isReadLimit(p.error));
      process.exitCode = failed ? 1 : 0;
    })
    .catch(async (error) => {
      if (isReadLimit(error)) {   // engine/read_budget.mjs: stop cleanly, the app keeps the rest of the day
        console.log(`Stopped: ${error.message}. The rest follows in the next run.`);
        await writeReport(`### Angehalten\n\nDie Engine hat ihren Anteil am D1-Tageslimit (90 %) erreicht und aufgehört, damit die App weiterläuft. Was fertig war, ist gespeichert; der Rest kommt im nächsten Lauf.\n`);
        return;
      }
      console.error("Rechenwerk stopped with an error (details in the Discord report).");
      await writeReport(`### Error\n\n\`\`\`\n${error.stack || error.message}\n\`\`\`\n`);
      process.exitCode = 1;
    });
}

// Authors the Python lookup found by title alone (table title_authors; missing before its first run)
async function readTitleAuthors(db) {
  try {
    // rows from before 4.24 may name a same-title book's author (lookup.py TITLE_AUTHORS_SINCE)
    const { results } = await db.prepare("SELECT title, author FROM title_authors WHERE author != '' AND checked >= ?").bind(TITLE_AUTHORS_SINCE).all();
    return results;
  } catch {
    return [];
  }
}
