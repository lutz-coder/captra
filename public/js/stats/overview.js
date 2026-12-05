// Overview: shelves, metrics of your library, your reading year.
// What you are reading and when you will finish is in reading_forecast.js.

import { DNF, READING, TO_READ, isRead } from "../data/books.js";
import { dayOfYear, daysInYear, makeDate, monthOf, today as todayDate, yearOf } from "../data/dates.js";
import { mean, round, sum } from "./common.js";

// How many books are on which shelf
export function shelfCounts(books) {
  const read = books.filter(isRead);
  return {
    read: read.length,
    reading: books.filter((b) => b.shelf === READING).length,
    toRead: books.filter((b) => b.shelf === TO_READ).length,
    dnf: books.filter((b) => b.shelf === DNF).length,
    total: books.length,
    readWithoutDate: read.filter((b) => !b.dateRead).length,
  };
}

// More metrics over all read books
export function libraryFacts(books) {
  const read = books.filter(isRead);
  const withPages = read.filter((b) => b.pages);
  const ratings = read.map((b) => b.rating).filter(Boolean);
  const pages = withPages.map((b) => b.pages);
  return {
    pagesTotal: sum(pages),
    pagesAvg: pages.length ? Math.round(mean(pages)) : null,
    ratingAvg: ratings.length ? round(mean(ratings), 2) : null,
    rereads: read.filter((b) => b.readCount > 1).length,
    reviews: read.filter((b) => b.review).length,
    longest: withPages.reduce((best, b) => (!best || b.pages > best.pages ? b : best), null),
    shortest: withPages.reduce((best, b) => (!best || b.pages < best.pages ? b : best), null),
  };
}

// The most recently finished books, newest first
export function recentlyRead(books, limit = 12) {
  return books.filter((b) => isRead(b) && b.dateRead)
    .sort((a, b) => (a.dateRead < b.dateRead ? 1 : a.dateRead > b.dateRead ? -1 : 0))
    .slice(0, limit);
}

// The big numbers for the top of the overview: your reading year until today
export function yearNumbers(books, year, today = todayDate()) {
  const finished = books.filter((b) => isRead(b) && b.dateRead && yearOf(b.dateRead) === year);
  const pages = sum(finished.map((b) => b.pages || 0));
  const ratings = finished.map((b) => b.rating).filter(Boolean);
  // until today in the current year, otherwise the whole year
  const days = yearOf(today) === year ? dayOfYear(today) : daysInYear(year);
  return {
    books: finished.length,
    pages,
    pagesPerDay: days > 0 ? pages / days : 0,
    ratingAvg: ratings.length ? round(mean(ratings), 2) : null,
    authors: new Set(finished.map((b) => b.author).filter(Boolean)).size,
  };
}

// For every month of the year the finished books (list of 12 lists)
export function booksPerMonth(books, year) {
  const months = Array.from({ length: 12 }, () => []);
  for (const b of books) {
    if (isRead(b) && b.dateRead && yearOf(b.dateRead) === year) months[monthOf(b.dateRead) - 1].push(b);
  }
  return months;
}

// The latest date in the export (added or read): the best hint how current it is
export function newestEntry(books) {
  const days = books.flatMap((b) => [b.dateAdded, b.dateRead]).filter(Boolean);
  return days.length ? days.reduce((a, b) => (a > b ? a : b)) : null;
}

export const firstOfYear = (year) => makeDate(year, 1, 1);
