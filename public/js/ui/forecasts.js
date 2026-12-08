// The two forecasts, computed once and then used by all pages:
//   yearForecast()     how many books by New Year's Eve (stats/forecast.js)
//   readingNow()       when you will finish the books you are reading (stats/reading_forecast.js)
// Recomputed only when the books or the day changed.

import { READING, isRead } from "../data/books.js";
import { today, yearOf } from "../data/dates.js";
import { median } from "../stats/common.js";
import { entriesFor } from "../stats/own_progress.js";
import { allProgress } from "./spotify.js";
import { forecast, withMonteCarlo } from "../stats/forecast.js";
import { yearNumbers } from "../stats/overview.js";
import { readingForecast } from "../stats/reading_forecast.js";
import { withFirstYear } from "../stats/series.js";
import { lanes } from "./engine_state.js";
import { merged } from "./live.js";
import { saveSettings, settings, state } from "./state.js";

const memo = { books: null, day: "", engine: null, goal: 0, year: null, reading: null, readingKey: "" };

export function yearForecast() {
  const day = today();
  const engine = lanes();   // arrives after the start: then compute again with the engine's range
  // the goal of this year (like currentGoal in pages/overview.js), for the chance to reach it
  const goal = Number(settings.goal_year) === yearOf(day) ? Number(settings.goal) || 0 : 0;
  if (memo.books !== state.books || memo.day !== day || memo.engine !== engine || memo.goal !== goal) {
    memo.books = state.books;
    memo.day = day;
    memo.engine = engine;
    memo.goal = goal;
    memo.reading = null;
    const fc = forecast(state.books, day, settings.forecast_method);
    // remember the chosen weighting, so it does not change next time without a reason
    if (fc && !fc.fallback && fc.method !== settings.forecast_method) {
      settings.forecast_method = fc.method;
      saveSettings();
    }
    // range and middle from the engine's Monte Carlo, when it is there and fresh (engine/python/forecast.py)
    memo.year = withMonteCarlo(fc, (engine || {}).forecast, day, goal);
  }
  return memo.year;
}

// What you are reading: live from Goodreads, otherwise according to the export
export function currentBooks() {
  const live = merged();
  // also for books that are only in the Goodreads widget: year of first publication
  return live ? live.reading.map(withFirstYear) : state.books.filter((b) => b.shelf === READING);
}

export function readingNow() {
  yearForecast();   // resets memo when something changed
  const current = currentBooks();
  const key = JSON.stringify([current.map((b) => [b.id, b.dateStarted, b.pages, b.progress, entriesFor(allProgress(), b)]), settings.formats]);
  if (!memo.reading || memo.readingKey !== key) {
    const day = today();
    const pages = state.books.filter((b) => isRead(b) && b.pages).map((b) => b.pages);
    const typical = pages.length ? Math.round(median(pages)) : null;
    const thisYear = yearNumbers(state.books, yearOf(day), day).pagesPerDay || null;
    // range from the engine's Monte Carlo when it is fresh and won its calibration (engine/python/reading_pace.py)
    memo.reading = readingForecast(state.books, current, settings.formats, day, typical, thisYear, (memo.engine || {}).reading || null,
      allProgress());
    memo.readingKey = key;
  }
  return memo.reading;
}
