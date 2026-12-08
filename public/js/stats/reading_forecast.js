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
// 6. Your entered progress: where you are, and fast or slow (since 4.12)
//    Your last entry "page 120 on 3 Dec" is where you were that evening. From there the app adds what you probably
//    read since (pace × reading days after the entry). Your entry also says how fast THIS book is going: pages ÷
//    reading days until the entry. That pace picks the part of the engine's distribution the book runs on: paces
//    near yours get more weight (a log-normal bell around your pace), the others less. After one or two reading
//    days the bell is wide (one evening says little), with more days it gets narrow (entryRange). How wide exactly
//    the engine measures on your own entries (engine/python/entry_progress.py: from an earlier entry it predicts the
//    later one or the finishing day) and sends it as `entry.sigma`. It also measures whether you read faster after an
//    entry than before it (later in the book): the pace after the entry × `entry.factor` (×1 = no change).
//    4.7 counted an entry only as "at least": it only dropped the slow paces, so the forecast always ran ahead of you
//    and every entry pushed it further. "erwartet" is now the forecast WITHOUT your entries: if you read faster than
//    usual you are ahead of it, if slower behind.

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
export const ENTRY_SIGMA = 0.8;     // spread of one reading day's log pace (6.), until the engine has measured it
export const ENTRY_FACTOR = 1;      // pace after your entry × this (6.), until the engine has measured it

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
    const info = usable ? { ...g, engineDay: mc.today, keepApp: Boolean(g.keep_app_range),
      entrySigma: (mc.entry || {}).sigma || ENTRY_SIGMA, entryFactor: (mc.entry || {}).factor || ENTRY_FACTOR } : null;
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
export function conditionalRange(grid, cap) {
  return entryRange(grid, cap, 0, 0);
}

// Like conditionalRange, and your entry's pace picks the part of the distribution (see 6.): every value gets the
// weight of a log-normal bell around `pace` whose width shrinks with the reading days `days` until the entry
// (sigma ÷ √days). Without an entry (days 0) all values count the same. Weighted 10/50/90 % values.
export function entryRange(grid, cap, pace, days, sigma = ENTRY_SIGMA) {
  if (!Array.isArray(grid) || grid.length < MIN_KEPT) return null;
  const kept = grid.filter((v) => v > 0 && v < cap);
  if (kept.length < MIN_KEPT) return null;
  const width = pace > 0 && days > 0 && sigma > 0 ? sigma / Math.sqrt(days) : 0;
  const logs = kept.map((v) => (width ? -((Math.log(v) - Math.log(pace)) ** 2) / (2 * width * width) : 0));
  const top = Math.max(...logs);
  const weights = logs.map((l) => Math.exp(l - top));   // relative, so a pace far outside does not round to 0
  const total = weights.reduce((n, w) => n + w, 0);
  const at = (q) => {
    let seen = 0;
    for (let i = 0; i < kept.length; i++) {
      seen += weights[i];
      if (seen >= q * total - 1e-12) return kept[i];
    }
    return kept[kept.length - 1];
  };
  const mid = width ? at(0.5) : plainAt(kept, 0.5);
  return width ? { low: at(0.1), mid, high: at(0.9), kept: kept.length / grid.length }
    : { low: plainAt(kept, 0.1), mid, high: plainAt(kept, 0.9), kept: kept.length / grid.length };
}

// q-value of sorted values, linearly between neighbours (as before 4.12, so a range without entry stays the same)
function plainAt(kept, q) {
  const x = q * (kept.length - 1);
  const i = Math.floor(x);
  const next = kept[Math.min(i + 1, kept.length - 1)];
  return kept[i] + (next - kept[i]) * (x - i);
}

// Your last entry for one book (see 6.): entries: [[day, value, unit], …] (stats/own_progress.js).
// → { pages: pages read by the end of that day, units: reading days from the start until then, day } or null
export function lastEntry(c, pages, entries, load, group, today) {
  for (let i = (entries || []).length - 1; i >= 0; i--) {
    const [day, value, unit] = entries[i];
    if (!day || day > today || (c.dateStarted && day < c.dateStarted)) continue;
    const share = shareOf(Number(value), unit, pages);
    if (share === null) continue;
    const units = c.dateStarted ? alreadyRead(c, pages, 1, load, group, addDays(day, 1)).read : 0;
    return { pages: Math.min(share * pages, pages), units, day };
  }
  return null;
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
// pages, start, reading units so far (alreadyRead with a pace of 1, until yesterday) and your last entry (see 6.):
// pages read by then (entered) and reading units until then (entry_units).
export function openBooks(books, current, formats, today, typicalPages, progress = null) {
  const load = openBooksPerDay(books, current, formats, today);
  return current.map((c) => {
    const group = groupOf(c, formats);
    const pages = c.pages || typicalPages || 0;
    if (!pages) return null;
    const entry = lastEntry(c, pages, entriesFor(progress, c), load, group, today);
    return { group, pages, start: c.dateStarted || "", units: alreadyRead(c, pages, 1, load, group, today).read,
      entered: entry ? entry.pages : 0, entry_units: entry ? entry.units : 0 };
  }).filter(Boolean);
}

// Your entries on books with a known start, for the engine's test of how much an entry tells
// (engine/python/entry_progress.py): per book its kind, pages, start and points [reading days until the end of the
// entry's day, pages read]. For a finished book the last point is its finishing day with all pages. No titles.
export function progressCheckpoints(books, current, formats, today, progress) {
  if (!progress) return [];
  const load = openBooksPerDay(books, current, formats, today);
  const finished = books.filter((b) => isRead(b) && b.dateRead && b.dateRead <= today);
  const seen = new Set();
  const out = [];
  for (const c of [...current, ...finished]) {
    if (!c.dateStarted || !c.pages || seen.has(c.id)) continue;
    seen.add(c.id);
    const group = groupOf(c, formats);
    const done = isRead(c) && c.dateRead && c.dateRead <= today;
    const units = (day) => alreadyRead(c, c.pages, 1, load, group, addDays(day, 1)).read;
    const points = [];
    for (const [day, value, unit] of entriesFor(progress, c)) {
      if (!day || day < c.dateStarted || day > today || (done && day >= c.dateRead)) continue;
      const share = shareOf(Number(value), unit, c.pages);
      if (share !== null) points.push([units(day), share * c.pages]);
    }
    if (!points.length) continue;
    if (done) points.push([units(c.dateRead), c.pages]);
    out.push({ group, pages: c.pages, start: c.dateStarted, points });
  }
  return out;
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
//   progress: your entries (settings.own_progress, stats/own_progress.js): where you are, fast or slow (see 6.)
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
    const units = alreadyRead(c, pages, 1, load, group, today).read;   // reading days so far (pace 1)
    const entry = lastEntry(c, pages, entriesFor(progress, c), load, group, today);
    // what is known for sure (your last entry, see 6.) and the reading days after it
    const anchor = entry ? { pages: entry.pages, units: Math.max(0, units - entry.units) } : { pages: 0, units };
    const readAt = (p) => anchor.pages + p * anchor.units;
    const nearlyDone = pages * (1 - NEARLY_DONE);
    const almostThrough = Boolean(entry) && entry.pages >= nearlyDone;   // your entry: (almost) at the end
    // "erwartet": the forecast without your entries (so reading faster than usual puts you ahead of it)
    const prior = engine ? conditionalRange(pace.mc.grid, units > 0 ? nearlyDone / units : Infinity) : null;
    let cond = prior;
    if (engine && entry) {
      const cap = almostThrough || anchor.units <= 0 ? Infinity : (nearlyDone - anchor.pages) / anchor.units;
      // the pace after the entry: the engine's measured factor (you may read faster later in a book, see 6.)
      const factor = pace.mc.entryFactor || ENTRY_FACTOR;
      const r = entryRange(pace.mc.grid, cap / factor, entry.units > 0 ? entry.pages / entry.units : 0, entry.units, pace.mc.entrySigma);
      cond = r && { ...r, low: r.low * factor, mid: r.mid * factor, high: r.high * factor };
    }
    let slowEstimate = false;
    let usedPace;
    let overdue;
    let range = null;
    if (cond) {
      usedPace = cond.mid;
      overdue = false;
      range = { low: cond.low, mid: cond.mid, high: cond.high, kept: cond.kept, days: units,
        entryPace: entry && entry.units > 0 ? entry.pages / entry.units : null, entryDays: entry ? entry.units : 0 };
    } else {
      usedPace = pace.pace;
      if (!almostThrough && readAt(pace.pace) >= nearlyDone && pace.low < pace.pace && readAt(pace.low) < nearlyDone) {
        // would already be finished: then it is a slower book, once more with the slower pace
        usedPace = pace.low;
        slowEstimate = true;
      }
      // with the engine: not even its slowest paces fit → longer than usual
      overdue = !almostThrough && (engine || readAt(usedPace) >= nearlyDone);
    }
    const read = Math.min(readAt(usedPace), pages);
    // the pace of "erwartet": without your entries
    const expectedPace = prior ? prior.mid : engine ? usedPace
      : (alreadyRead(c, pages, pace.pace, load, group, today).read >= nearlyDone && pace.low < pace.pace ? pace.low : pace.pace);
    return {
      ...base,
      range,
      read,
      entered: entry ? entry.pages : 0,
      anchor,
      // expected share (0–1) at the end of a day without your entries, to compare with your entry
      expectedOn: (day) => Math.min(1, alreadyRead(c, pages, expectedPace, load, group, addDays(day, 1)).read / pages),
      slowEstimate,
      overdue,
      // reading longer than your pace suggests: by roughly how many days
      daysOver: overdue ? Math.round((read - nearlyDone) / (pace.pace / Math.max(1, current.filter((x) => groupOf(x, formats) === group).length))) : 0,
      remaining: overdue || almostThrough ? pages * NEARLY_DONE : Math.max(pages * NEARLY_DONE, pages - read),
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
      ? Math.max(i.pages * NEARLY_DONE, i.pages - i.anchor.pages - p * i.anchor.units) : i.remaining);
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
