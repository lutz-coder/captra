// The two forecasts, computed once and then used by all pages:
//   yearForecast()     how many books by New Year's Eve (stats/forecast.js)
//   readingNow()       when you will finish the books you are reading (stats/reading_forecast.js)
// Recomputed only when the books or the day changed.

import { READING, isRead } from "../data/books.js";
import { today, yearOf } from "../data/dates.js";
import { median } from "../stats/common.js";
import { forecast } from "../stats/forecast.js";
import { yearNumbers } from "../stats/overview.js";
import { readingForecast } from "../stats/reading_forecast.js";
import { withFirstYear } from "../stats/series.js";
import { merged } from "./live.js";
import { saveSettings, settings, state } from "./state.js";

const memo = { books: null, day: "", year: null, reading: null, readingKey: "" };

export function yearForecast() {
  const day = today();
  if (memo.books !== state.books || memo.day !== day) {
    memo.books = state.books;
    memo.day = day;
    memo.reading = null;
    memo.year = forecast(state.books, day, settings.forecast_method);
    // remember the chosen weighting, so it does not change next time without a reason
    if (memo.year && !memo.year.fallback && memo.year.method !== settings.forecast_method) {
      settings.forecast_method = memo.year.method;
      saveSettings();
    }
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
  const key = JSON.stringify([current.map((b) => [b.id, b.dateStarted, b.pages, b.progress]), settings.formats]);
  if (!memo.reading || memo.readingKey !== key) {
    const day = today();
    const pages = state.books.filter((b) => isRead(b) && b.pages).map((b) => b.pages);
    const typical = pages.length ? Math.round(median(pages)) : null;
    const thisYear = yearNumbers(state.books, yearOf(day), day).pagesPerDay || null;
    memo.reading = readingForecast(state.books, current, settings.formats, day, typical, thisYear);
    memo.readingKey = key;
  }
  return memo.reading;
}
