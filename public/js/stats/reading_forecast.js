// When will you finish the books you are reading right now?
//
// ── The idea ────────────────────────────────────────────────────────────────────────────────
//
// 1. Books and audiobooks separately
//    You listen to an audiobook at other times (on the way, while cooking) than you read a book.
//    So each kind has its own pace, and audiobooks take no time away from books.
//    What you have not sorted yet (book or audiobook?) counts as a book.
//
// 2. Your "solo pace"
//    For every finished book the app knows from when to when you read it (exactly with the
//    data copy, otherwise from adding to finishing, at most 90 days). For EVERY day it counts
//    how many books of the same kind were open: on a day with two books
//    each gets half a reading day. If the other book was finished after a week, it also counts
//    only for that week. Only books with a real start date count for this (once there are enough).
//    Your solo pace = all pages of your last 20 books of this kind ÷ all their reading days
//    (counted this way). Deliberately no median over the books: with it a thin book you read
//    in two evenings counts as much as a thick one over three weeks, and the pace
//    would come out far too high (more pages a day than you really manage).
//    The range comes from the single books: how fast the slower and the faster
//    quarter was (25 % and 75 % value), weighted by reading days (see weightedQuantile).

// 3. Calculating ahead, day by day
//    Today all open books of a kind share your solo pace. When one is finished, the
//    others get more from the next day on. That gives every book a day on which it is
//    probably finished. The range: the same calculation with the pace of your slower
//    and faster books.
//
// 4. How far are you already?
//    With the same pace the app calculates roughly how much you have read since starting.
//    Your entered progress only counts as "at least": "on 3 Dec at least on page 120" (you often read
//    more than you enter). See 6. It is also compared with the expectation (expectedOn, see
//    "Gerade lese ich": expected against actually read).
//    The start day counts only half (you usually start a book some time during the day).
//    If a book would already be finished by this estimate, the app calculates again with the pace
//    of your slower books. Only if it would be finished with that too, it says "länger dran als üblich".
//    Without a known start date (the book only sits on the shelf) the whole book counts as still open.
//
// 5. The range from the engine (since 4.5)
//    Every night the engine draws the pace of "the next book" from your finished books 4000 times (Monte Carlo)
//    and checks on your past books how often the 80 % range really held (engine/python/reading_pace.py).
//    If that range beat the slow/fast quarter above, the app takes it: the slow pace (10 % value) gives the
//    late date, the fast one (90 % value) the early date, the 50 % value the middle (also for "erwartet").
//    The longer you read a book without finishing it, the narrower its range: the paces at which you would
//    already be done drop out of the engine's distribution (conditionalRange). If none are left, the book
//    takes "länger als üblich".
//
// 6. Your entered progress as "at least" (since 4.7)
//    An entry "page 120 on 3 Dec" says: by the end of that day you had read AT LEAST 120 pages (you may have
//    read on without entering it). So every pace too slow to get there drops out of the engine's distribution
//    (the counterpart to 5., which drops the paces that are too fast). Statistically: interval-censored data.
//    An old entry can never make you slower than you were, so you are not "behind the forecast" only
//    because you entered less often than you read. The pages read so far are never below your last entry.

import { isRead } from "../data/books.js";
import { addDays, dayNumber, daysBetween } from "../data/dates.js";
import { entriesFor, shareOf } from "./own_progress.js";
import { readingPeriod } from "./pace.js";

// ── Stellschrauben ──────────────────────────────────────────────────────────────────────────
export const SAMPLE_BOOKS = 20;     // this many most recently finished books per kind set the pace
export const MIN_SAMPLES = 3;       // fewer: pace of the other kind or the year average
export const SPREAD = [0.25, 0.75]; // range: 25 % and 75 % value of your books
export const MAX_DAYS = 3 * 365;    // no forecasting further than this
export const NEARLY_DONE = 0.05;    // "actually already finished": then we calculate with 5 % left
export const MC_MAX_AGE = 7;        // the engine's range is used up to this many days old

export const GROUP_LABELS = { book: "Bücher", audio: "Hörbücher" };

export function groupOf(book, formats) {
  return (formats || {})[book.id] === "audio" ? "audio" : "book";
}

// For every day: how many books of each kind were open. Returns: Map day number → { book, audio }
export function dailyLoad(periods) {
  const load = new Map();
  for (const { first, last, group } of periods) {
    for (let d = dayNumber(first); d <= dayNumber(last); d++) {
      const entry = load.get(d) || { book: 0, audio: 0 };
      entry[group]++;
      load.set(d, entry);
    }
  }
  return load;
}

// Reading period for the pace calculation: real start, otherwise from adding (pace.readingPeriod)
function finishedPeriod(b) {
  const period = readingPeriod(b);
  return period ? { first: period[0], last: period[1], realStart: Boolean(b.dateStarted) } : null;
}

// Finished books with their reading period
function finishedBooks(books, today) {
  return books.filter((b) => isRead(b) && b.dateRead && b.pages && b.dateRead <= today)
    .map((b) => ({ b, period: finishedPeriod(b) })).filter((x) => x.period);
}

// How many books were open on each day (dailyLoad). Only books with a real start date
// count, once there are enough of them: "from adding to finishing" can span weeks
// in which a book only sat on the shelf, and would greatly exaggerate the number of parallel books.
export function openBooksPerDay(books, current, formats, today) {
  const finished = finishedBooks(books, today);
  const onlyReal = finished.filter((x) => x.period.realStart).length >= MIN_SAMPLES;
  const periods = finished.filter((x) => !onlyReal || x.period.realStart)
    .map(({ b, period }) => ({ first: period.first, last: period.last, group: groupOf(b, formats) }));
  for (const c of current) {
    if (c.dateStarted && c.dateStarted <= today) periods.push({ first: c.dateStarted, last: today, group: groupOf(c, formats) });
  }
  return dailyLoad(periods);
}

// Solo pace of every finished book:
//   [{ book, group, days, pagesPerDay, load, effDays, solo, realStart }]
//   effDays: reading days on which the book was shared count partly (2 books open = ½ day each)
//   solo:    pages ÷ effDays = this fast you would have been with only this book
export function soloPaces(books, current, formats, today) {
  const load = openBooksPerDay(books, current, formats, today);
  return finishedBooks(books, today).map(({ b, period }) => {
    const group = groupOf(b, formats);
    const days = daysBetween(period.first, period.last) + 1;
    let effDays = 0;
    for (let d = dayNumber(period.first); d <= dayNumber(period.last); d++) effDays += 1 / Math.max(1, (load.get(d) || {})[group] || 1);
    return { book: b, group, days, pagesPerDay: b.pages / days, load: days / effDays, effDays, solo: b.pages / effDays, realStart: period.realStart };
  }).sort((x, y) => (x.book.dateRead < y.book.dateRead ? 1 : -1));
}

// How fast the slower or faster quarter was, weighted by reading days: a book you read
// for three weeks counts as three weeks and not as a single book. Otherwise almost all
// thin, fast books would be above your pace and the range would not fit.
function weightedQuantile(samples, q) {
  const sorted = [...samples].sort((a, b) => a.solo - b.solo);
  const total = sorted.reduce((n, s) => n + s.effDays, 0);
  let seen = 0;
  for (const s of sorted) {
    seen += s.effDays;
    if (seen >= q * total) return s.solo;
  }
  return sorted.length ? sorted[sorted.length - 1].solo : 0;
}

// Allein-Tempo pro Art: { book: { pace, low, high, samples, realStarts }, audio: {…} }
export function groupPaces(samples, fallbackPace) {
  const result = {};
  for (const group of ["book", "audio"]) {
    // preferably books with a real start date (data copy or seen on the shelf by the app),
    // because "from adding to finishing" is often far too short or too long
    const all = samples.filter((s) => s.group === group);
    const real = all.filter((s) => s.realStart);
    const own = (real.length >= MIN_SAMPLES ? real : all).slice(0, SAMPLE_BOOKS);
    if (own.length < MIN_SAMPLES) { result[group] = null; continue; }
    // all pages ÷ all (partial) reading days, see 2. above
    const pages = own.reduce((n, s) => n + s.book.pages, 0);
    const effDays = own.reduce((n, s) => n + s.effDays, 0);
    const pace = pages / effDays;
    result[group] = {
      pace,
      low: Math.min(pace, weightedQuantile(own, SPREAD[0])),
      high: Math.max(pace, weightedQuantile(own, SPREAD[1])),
      pages,
      effDays,
      samples: own.length,
      realStarts: own.filter((s) => s.realStart).length,
      source: "own",
    };
  }
  // too few books of a kind: the pace of the other kind, otherwise your page average this year
  for (const [group, other] of [["book", "audio"], ["audio", "book"]]) {
    if (!result[group]) {
      result[group] = result[other] ? { ...result[other], samples: 0, source: other }
        : fallbackPace ? { pace: fallbackPace, low: fallbackPace * 0.7, high: fallbackPace * 1.3, samples: 0, realStarts: 0, source: "year" }
          : null;
    }
  }
  return result;
}

// The range for calculating ahead: the engine's Monte Carlo (see 5.) when it is fresh and won its test,
// otherwise the slow and fast quarter. mc: lanes().reading from the engine. Adds rangeLow, rangeHigh, mc.
export function withPaceRange(paces, mc, today) {
  const out = {};
  const fresh = mc && mc.today && mc.groups && daysBetween(mc.today, today) <= MC_MAX_AGE;
  for (const [group, p] of Object.entries(paces)) {
    if (!p) { out[group] = p; continue; }
    const g = fresh && p.source === "own" ? mc.groups[group] : null;
    const usable = g && !g.note && g.p10 > 0 && g.p90 > 0;
    const info = usable ? { ...g, engineDay: mc.today, keepApp: Boolean(g.keep_app_range) } : null;
    out[group] = info && !info.keepApp
      ? { ...p, rangeLow: Math.min(p.pace, g.p10), rangeHigh: Math.max(p.pace, g.p90), mc: info }
      : { ...p, rangeLow: p.low, rangeHigh: p.high, mc: info };
  }
  return out;
}

// The engine's range for ONE book, narrowed by what you already know about it: you have been reading it for
// `units` reading days (counted like alreadyRead with a pace of 1) and are not finished, so every pace above
// pages ÷ units is impossible. grid: the engine's 1 % … 99 % values of the pace (reading_pace.py).
// Returns { low, mid, high, kept } or null (too few draws left: then the book takes longer than usual).
export const MIN_KEPT = 10;   // at least this many of the 99 values must remain
export function conditionalRange(grid, cap, floor = 0) {
  if (!Array.isArray(grid) || grid.length < MIN_KEPT) return null;
  const kept = grid.filter((v) => v < cap && v >= floor);
  if (kept.length < MIN_KEPT) {
    // faster than almost all your books (your entry says so): then your entry's pace is the best guess
    if (floor > 0 && floor < cap) return { low: floor, mid: floor, high: floor, kept: kept.length / grid.length, fromEntry: true };
    return null;
  }
  const at = (q) => {
    const x = q * (kept.length - 1);
    const i = Math.floor(x);
    const next = kept[Math.min(i + 1, kept.length - 1)];
    return kept[i] + (next - kept[i]) * (x - i);
  };
  return { low: at(0.1), mid: at(0.5), high: at(0.9), kept: kept.length / grid.length };
}

// Your entries for one book as "at least" (see 6.): entries: [[day, value, unit], …] (stats/own_progress.js).
// → { pages: most pages entered, floor: slowest pace that still reaches every entry (pages per reading unit) }
export function entryBounds(c, pages, entries, load, group, today) {
  let most = 0;
  let floor = 0;
  for (const [day, value, unit] of entries || []) {
    if (!day || day > today || (c.dateStarted && day < c.dateStarted)) continue;
    const share = shareOf(Number(value), unit, pages);
    if (share === null || share <= 0) continue;
    const read = share * pages;
    most = Math.max(most, read);
    // reading units from the start until the end of that day (as alreadyRead counts them)
    const units = c.dateStarted ? alreadyRead(c, pages, 1, load, group, addDays(day, 1)).read : 0;
    if (units > 0) floor = Math.max(floor, read / units);
  }
  return { pages: Math.min(most, pages), floor };
}

// Pages you have probably read already (until yesterday): only from start date and pace
function alreadyRead(c, pages, pace, load, group, today) {
  const from = c.dateStarted;
  if (!from) return { read: 0, started: false };
  let read = 0;
  for (let d = dayNumber(from); d < dayNumber(today); d++) {
    const part = d === dayNumber(from) ? 0.5 : 1;   // start day only half
    read += (part * pace) / Math.max(1, (load.get(d) || {})[group] || 1);
  }
  return { read, started: true };
}

// The books you are reading, for the engine's year forecast (engine/python/forecast_open.py): per book its kind,
// pages, start, reading units so far (alreadyRead with a pace of 1, until yesterday) and your entries as "at least".
export function openBooks(books, current, formats, today, typicalPages, progress = null) {
  const load = openBooksPerDay(books, current, formats, today);
  return current.map((c) => {
    const group = groupOf(c, formats);
    const pages = c.pages || typicalPages || 0;
    if (!pages) return null;
    const entered = entryBounds(c, pages, entriesFor(progress, c), load, group, today);
    return { group, pages, start: c.dateStarted || "", units: alreadyRead(c, pages, 1, load, group, today).read,
      floor: entered.floor, entered: entered.pages };
  }).filter(Boolean);
}

// Calculate ahead day by day: when is each book finished? remaining: { id: pages }
// Returns: { id: days from today (1 = finished tomorrow, 0 = today) }
export function simulate(items, pace) {
  const left = new Map(items.map((i) => [i.id, i.remaining]));
  const done = {};
  for (let day = 0; day <= MAX_DAYS && left.size; day++) {
    const share = pace / left.size;
    for (const [id, rest] of [...left]) {
      const after = rest - share;
      if (after <= 1e-9) { done[id] = day; left.delete(id); }
      else left.set(id, after);
    }
  }
  for (const id of left.keys()) done[id] = null;   // longer than three years
  return done;
}

// The forecast for all books you are reading right now.
//   books: all books (with data copy), current: what you are reading (live shelf or export)
//   typicalPages: page count when it is missing; fallbackPace: pages per day this year
//   mc: the engine's pace range (lanes().reading, engine/python/reading_pace.py) or null
//   progress: your entries (settings.own_progress, stats/own_progress.js), as "at least" (see 6.)
export function readingForecast(books, current, formats, today, typicalPages, fallbackPace, mc = null, progress = null) {
  const samples = soloPaces(books, current, formats, today);
  const paces = withPaceRange(groupPaces(samples, fallbackPace), mc, today);
  const load = openBooksPerDay(books, current, formats, today);

  const items = current.map((c) => {
    const group = groupOf(c, formats);
    const pages = c.pages || typicalPages || null;
    const pace = paces[group];
    const base = {
      book: c, group, pages, pagesEstimated: !c.pages && Boolean(typicalPages),
      started: Boolean(c.dateStarted), since: c.dateStarted || c.dateAdded || null,
    };
    if (!pages || !pace) return { ...base, read: 0, remaining: null };
    // the engine's distribution for exactly this book (see 5.): without the paces at which it would already be
    // finished. Then its middle and range come from there.
    const engine = pace.mc && !pace.mc.keepApp && Array.isArray(pace.mc.grid);
    const units = engine ? alreadyRead(c, pages, 1, load, group, today).read : 0;
    const entered = entryBounds(c, pages, entriesFor(progress, c), load, group, today);
    const cond = engine ? conditionalRange(pace.mc.grid, units > 0 ? (pages * (1 - NEARLY_DONE)) / units : Infinity, entered.floor) : null;
    // never less than you entered (see 6.)
    const atLeast = (r) => ({ ...r, read: Math.max(r.read, entered.pages) });
    let sofar;
    let slowEstimate = false;
    let usedPace;
    let overdue;
    let range = null;
    if (cond) {
      usedPace = cond.mid;
      sofar = atLeast(alreadyRead(c, pages, usedPace, load, group, today));
      overdue = false;
      range = { low: cond.low, mid: cond.mid, high: cond.high, kept: cond.kept, days: units, floor: entered.floor, fromEntry: Boolean(cond.fromEntry) };
    } else {
      sofar = alreadyRead(c, pages, pace.pace, load, group, today);
      if (sofar.read >= pages * (1 - NEARLY_DONE) && pace.low < pace.pace) {
        // would already be finished: then it is a slower book, once more with the slower pace
        const slow = alreadyRead(c, pages, pace.low, load, group, today);
        if (slow.read < pages * (1 - NEARLY_DONE)) { sofar = slow; slowEstimate = true; }
      }
      // with the engine: even its slowest paces would have finished it → longer than usual
      overdue = engine || sofar.read >= pages * (1 - NEARLY_DONE);   // engine: not even its slowest paces fit
      usedPace = slowEstimate ? pace.low : pace.pace;
      sofar = atLeast(sofar);
    }
    return {
      ...base,
      range,
      read: Math.min(sofar.read, pages),
      entered: entered.pages,
      // expected share (0–1) at the end of a day, to compare with your entry
      expectedOn: (day) => Math.min(1, alreadyRead(c, pages, usedPace, load, group, addDays(day, 1)).read / pages),
      slowEstimate,
      overdue,
      // reading longer than your pace suggests: by roughly how many days
      daysOver: overdue ? Math.round((sofar.read - pages * (1 - NEARLY_DONE)) / (pace.pace / Math.max(1, current.filter((x) => groupOf(x, formats) === group).length))) : 0,
      remaining: overdue ? pages * NEARLY_DONE : Math.max(pages * NEARLY_DONE, pages - sofar.read),
    };
  });

  for (const group of ["book", "audio"]) {
    const pace = paces[group];
    const mine = items.filter((i) => i.group === group && i.remaining !== null);
    if (!pace || !mine.length) continue;
    const run = (p) => simulate(mine.map((i) => ({ id: i.book.id, remaining: i.remaining })), p);
    const mid = run(pace.pace);
    const fast = run(pace.rangeHigh);   // faster pace → finished earlier
    const slow = run(pace.rangeLow);
    // a book with its own range: everything once more with that pace, also what is read so far
    const left = (i, p) => (i.started && !i.overdue
      ? Math.max(i.pages * NEARLY_DONE, i.pages - Math.max(i.entered, alreadyRead(i.book, i.pages, p, load, group, today).read)) : i.remaining);
    const runAt = (p) => simulate(mine.map((i) => ({ id: i.book.id, remaining: left(i, p) })), p);
    for (const i of mine) {
      i.daysLeft = i.range ? runAt(i.range.mid)[i.book.id] : mid[i.book.id];
      i.daysLeftLow = i.range ? runAt(i.range.high)[i.book.id] : fast[i.book.id];
      i.daysLeftHigh = i.range ? runAt(i.range.low)[i.book.id] : slow[i.book.id];
      i.finish = i.daysLeft === null ? null : addDays(today, i.daysLeft);
    }
  }

  const open = (group) => current.filter((c) => groupOf(c, formats) === group).length;
  const summary = {};
  for (const group of ["book", "audio"]) {
    if (!paces[group]) continue;
    const n = open(group);
    summary[group] = { ...paces[group], open: n, perBook: n ? paces[group].pace / n : paces[group].pace };
  }
  const finishes = items.map((i) => i.daysLeft).filter((d) => d !== null && d !== undefined);
  return {
    items,
    paces: summary,
    stackPages: items.reduce((n, i) => n + (i.pages || 0), 0),
    remainingPages: items.reduce((n, i) => n + (i.remaining || 0), 0),
    allDone: finishes.length ? Math.max(...finishes) : null,
    samples: samples.length,
  };
}
