// Forecast: how many books you will probably manage by the end of the year (and of the month).
//
// ── The idea in three steps ──────────────────────────────────────────────────────────────
//
// 1. Weighted pace
//    Your pace is an average: books per day over your whole reading history. But
//    recent days count more than old ones. How much more is set by the "half-life": with 30 days
//    a day 30 days ago counts half as much as today, one 60 days ago a quarter …
//    Short half-life = the forecast quickly follows your current momentum.
//    Long half-life = it is calmer and trusts your long-term average more.
//    For comparison the simple calculation is included too: average since 1 January.
//
// 2. Which weighting? The one that would have worked best for YOU.
//    The app goes back into your past (one point per week, up to two years)
//    and pretends today is there. With every weighting it forecasts as many days
//    as there are now until New Year's Eve, and compares with what you really read
//    afterwards. The weighting with the smallest average error wins.
//    So the forecast does not jump with every import, the previous choice stays as long as
//    it is at most 10 % worse than the best.
//
// 3. An honest range
//    From the same tests: by how many books was the forecast off back then (read minus
//    forecast)? The range shows where 8 out of 10 tests were (10 % to 90 % value),
//    and puts it on today's forecast. Deliberately in books and not as a factor: after a
//    reading break the forecast was small (e.g. 5) and the result normal (14), factor 2.8. Times
//    today's forecast that would give a huge range, although the error was only 9 books.
//
// Everything here is pure calculation without a browser (tests: tests/app/forecast.test.mjs).
// The numbers the app shows under "Wie wird das berechnet?" come from forecast().

import { isRead } from "../data/books.js";
import { dayNumber, daysInMonth, makeDate, monthOf, yearOf } from "../data/dates.js";
import { mean, quantile } from "./common.js";

// ── Stellschrauben ──────────────────────────────────────────────────────────────────────────
export const HALF_LIVES = [7, 14, 30, 60, 90, 180, 365];   // getestete Halbwertszeiten in Tagen
export const YEAR_AVERAGE = "year";                         // the simple calculation (average since 1 January)
export const SHORT_HISTORY = "history";                     // too little data for tests: see historyAverage
export const STEP_DAYS = 7;          // one test point every this many days
export const MAX_TESTS = 104;        // at most this many test points (104 weeks = 2 years)
export const MIN_HISTORY = 60;       // a test point needs at least this many days of reading history
export const MIN_TESTS = 8;          // fewer tests: too little data, then SHORT_HISTORY
export const KEEP_MARGIN = 1.10;     // the previous choice stays as long as it is at most 10 % worse
export const MIN_HORIZON = 14;       // tested at least 14 …
export const MAX_HORIZON = 180;      // … and at most 180 days ahead
export const RANGE = [0.1, 0.9];     // range: 10 % to 90 % value of the tests

export function methodLabel(method) {
  if (method === SHORT_HISTORY) return "Schnitt seit deinem ersten Buch";
  if (method === YEAR_AVERAGE) return "Schnitt seit 1. Januar (bis 2.4)";
  return `Halbwertszeit ${method} Tage`;
}

// Books per day as a list: index 0 = first reading day. Returns { first (day number), counts }
export function dailyCounts(books, today) {
  const end = dayNumber(today);
  const days = books.filter((b) => isRead(b) && b.dateRead && b.dateRead <= today).map((b) => dayNumber(b.dateRead));
  if (!days.length) return null;
  const first = Math.min(...days);
  const counts = new Array(end - first + 1).fill(0);
  for (const d of days) counts[d - first]++;
  return { first, counts };
}

// Books per day on day t (day number, t included) by one method
export function rateAt(series, t, method) {
  const { first, counts } = series;
  const last = Math.min(t, first + counts.length - 1);
  if (last < first) return 0;
  if (method === YEAR_AVERAGE) {
    const date = fromNumber(t);
    const jan1 = dayNumber(makeDate(yearOf(date), 1, 1));
    const start = Math.max(jan1, first);
    let n = 0;
    for (let d = start; d <= last; d++) n += counts[d - first];
    return n / (t - jan1 + 1);
  }
  const decay = Math.pow(0.5, 1 / method);   // each day further back counts this much less
  let weighted = 0;
  let weights = 0;
  let w = 1;
  for (let d = last; d >= first; d--) {
    weighted += w * counts[d - first];
    weights += w;
    w *= decay;
    if (w < 1e-6) break;
  }
  return weights ? weighted / weights : 0;
}

// Without tests (less than about ten months of history): books per day since your first book, over at most a year, also
// across New Year's Eve. At least MIN_HISTORY days count, or the first books would promise far too much. Measured on
// real histories: closer than the average since 1 January, most of all in January.
function historyAverage({ counts }) {
  const recent = counts.slice(-365);
  const books = recent.reduce((a, b) => a + b, 0);
  const days = Math.max(MIN_HISTORY, recent.length);
  return { books, days, rate: books / days };
}

function fromNumber(n) {
  const d = new Date(n * 86400000);
  return makeDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function countBetween(series, from, to) {   // books on the days from+1 … to
  let n = 0;
  for (let d = from + 1; d <= to; d++) {
    const i = d - series.first;
    if (i >= 0 && i < series.counts.length) n += series.counts[i];
  }
  return n;
}

// Tests all methods at points in your past.
// Returns: { tests: count, horizon, results: [{ method, label, error, misses }] } or null (too little data)
//   misses: per test read minus forecast, in books
export function backtest(series, todayNumber, horizon) {
  const cutoffs = [];
  for (let t = todayNumber - horizon; t - series.first >= MIN_HISTORY && cutoffs.length < MAX_TESTS; t -= STEP_DAYS) cutoffs.push(t);
  if (cutoffs.length < MIN_TESTS) return null;
  const methods = [...HALF_LIVES, YEAR_AVERAGE];
  const results = methods.map((method) => {
    const errors = [];
    const misses = [];
    for (const t of cutoffs) {
      const predicted = rateAt(series, t, method) * horizon;
      const actual = countBetween(series, t, t + horizon);
      errors.push(Math.abs(predicted - actual));
      misses.push(actual - predicted);
    }
    return { method, label: methodLabel(method), error: mean(errors), misses };
  });
  return { tests: cutoffs.length, horizon, results };
}

// The best method, but the previous one stays as long as it is not clearly worse
export function chooseMethod(results, previous) {
  const best = results.reduce((a, b) => (b.error < a.error ? b : a));
  const kept = results.find((r) => r.method === previous);
  return kept && kept.error <= best.error * KEEP_MARGIN ? kept : best;
}

// The whole forecast for the current year.
//   previous: the method from last time (settings.forecast_method), so nothing jumps
export function forecast(books, today, previous = null) {
  const year = yearOf(today);
  const t = dayNumber(today);
  const yearEnd = dayNumber(makeDate(year, 12, 31));
  const daysLeft = yearEnd - t;
  const done = books.filter((b) => isRead(b) && b.dateRead && yearOf(b.dateRead) === year && b.dateRead <= today).length;
  const series = dailyCounts(books, today);
  if (!series) return null;
  const horizon = Math.min(MAX_HORIZON, Math.max(MIN_HORIZON, daysLeft));
  const test = backtest(series, t, horizon);

  let chosen;
  let fallback = false;
  if (test) {
    chosen = chooseMethod(test.results, previous);
  } else {
    fallback = true;
    chosen = { method: SHORT_HISTORY, label: methodLabel(SHORT_HISTORY), error: null, misses: [] };
  }
  const history = historyAverage(series);
  const rate = fallback ? history.rate : rateAt(series, t, chosen.method);
  const remaining = rate * daysLeft;
  // Deviations of the tests, converted from the test length (horizon) to the days until New Year's Eve
  const scale = horizon ? daysLeft / horizon : 0;
  const enough = chosen.misses.length >= MIN_TESTS;
  const lowOffset = enough ? quantile(chosen.misses, RANGE[0]) * scale : null;
  const highOffset = enough ? quantile(chosen.misses, RANGE[1]) * scale : null;
  return {
    year,
    done,
    daysLeft,
    method: chosen.method,
    label: chosen.label,
    halfLife: typeof chosen.method === "number" ? chosen.method : null,
    rate,                                  // books per day
    perWeek: rate * 7,
    remaining,                             // books until New Year's Eve (fraction)
    total: Math.round(done + remaining),   // forecast for the whole year
    // less than what is already read is impossible
    low: lowOffset === null ? null : Math.round(Math.max(done, done + remaining + lowOffset)),
    high: highOffset === null ? null : Math.round(Math.max(done, done + remaining + highOffset)),
    missLow: enough ? quantile(chosen.misses, RANGE[0]) : null,    // as in the tests (horizon days)
    missHigh: enough ? quantile(chosen.misses, RANGE[1]) : null,
    fallback,
    tests: test ? test.tests : 0,
    horizon,
    error: chosen.error,
    results: test ? test.results.map(({ method, label, error }) => ({ method, label, error }))
      .sort((a, b) => a.error - b.error) : [],
    historyBooks: history.books,           // for the calculation without tests
    historyDays: history.days,
  };
}

// The current month: how many books so far, and where you will probably end up at the end of the month
export function monthForecast(books, today, rate) {
  const year = yearOf(today);
  const month = monthOf(today);
  const end = makeDate(year, month, daysInMonth(year, month));
  const done = books.filter((b) => isRead(b) && b.dateRead && b.dateRead.slice(0, 7) === today.slice(0, 7) && b.dateRead <= today).length;
  const daysLeft = dayNumber(end) - dayNumber(today);
  return { done, forecast: Math.round(done + rate * daysLeft), daysLeft };
}

// How many of the open books will be finished in each month of the year (twelve numbers). finishes: forecast days
// (stats/reading_forecast.js, null = unknown)
export function finishesPerMonth(finishes, year) {
  const counts = new Array(12).fill(0);
  for (const day of finishes) if (day && yearOf(day) === year) counts[monthOf(day) - 1] += 1;
  return counts;
}

// Books per month, as the bars show it (twelve numbers, 0 for past months): all bars of the year add up to the year
// forecast. Open books count in the month in which they will probably be finished (open: finishesPerMonth), what is left
// of the year forecast is spread evenly over the days. counts: books per month, month: monthForecast.
// The current month keeps your pace: on past months that was closer than an even share of the year forecast.
export function monthsAhead(total, year, counts, currentMonth, month, open) {
  const ahead = new Array(12).fill(0);
  ahead[currentMonth - 1] = Math.max(month.forecast, month.done + open[currentMonth - 1]);
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const opened = open.slice(currentMonth);
  const days = opened.map((_, i) => daysInMonth(year, currentMonth + 1 + i));
  const rest = Math.max(0, total - sum(counts.slice(0, currentMonth - 1)) - ahead[currentMonth - 1] - sum(opened));
  opened.forEach((n, i) => { ahead[currentMonth + i] = n + rest * days[i] / sum(days); });
  return ahead;
}

// ── Monte Carlo from the engine (engine/python/forecast.py) ─────────────────────────────────
// At night the engine plays the rest of the year through 4000 times with stretches of your real reading days and
// checks on your past how often its 80 % range was right (calibration). Here only today's numbers go in:
// books read by now, and the engine's distribution scaled to the days left (the engine ran on mc.today).
export const MC_MAX_AGE = 3;   // days; an older engine result is not used

export function withMonteCarlo(fc, mc, today, goal = 0) {
  if (!fc || !mc || mc.note || mc.error || !mc.today || !Array.isArray(mc.histogram)) return fc;
  const age = dayNumber(today) - dayNumber(mc.today);
  if (age < 0 || age > MC_MAX_AGE || yearOf(mc.today) !== fc.year || !mc.days_left || fc.daysLeft <= 0) return fc;
  const scale = Math.min(1, fc.daysLeft / mc.days_left);
  const low = Math.round(fc.done + mc.p10 * scale);
  const mid = Math.round(fc.done + mc.p50 * scale);
  const high = Math.round(fc.done + mc.p90 * scale);
  let chance = null;
  if (goal) {
    chance = 0;
    mc.histogram.forEach((p, k) => { if (fc.done + k * scale >= goal - 0.5) chance += p; });
  }
  const rows = Array.isArray(mc.calibration) ? mc.calibration : [];
  // in the test the app's own range was better: it stays, the Monte Carlo only gives the chance for the goal
  const range = mc.keep_app_range ? {} : { total: mid, low, high };
  return {
    ...fc,
    ...range,
    mc: {
      keepApp: Boolean(mc.keep_app_range),
      method: mc.method, coverage: mc.coverage ?? null, tests: mc.tests || 0, nominal: mc.nominal || 0.8,
      horizon: mc.horizon, chance, scaled: scale < 1, engineDay: mc.today, paceTotal: Math.round(fc.done + fc.remaining),
      withOpen: Boolean(mc.with_open), openNow: mc.open_now || 0,   // with the books you are reading (forecast_open.py)
      p10: mc.p10 * scale, p50: mc.p50 * scale, p90: mc.p90 * scale,
      // the chosen variant, the app's old range and the best of the rest, for "Wie wird das berechnet?"
      calibration: rows.filter((r, i) => i < 3 || r.name === mc.method || !r.block || r.open),
    },
  };
}
