// Reads the Goodreads export (CSV) and turns it into a list of books (see data/books.js).
// All quirks of the Goodreads format live here, so the rest of the app need not care.

import { makeBook } from "./books.js";

// These columns must be in the export, otherwise it is not a Goodreads file.
const REQUIRED_COLUMNS = ["Book Id", "Title", "Author", "My Rating", "Exclusive Shelf"];

export function parseGoodreadsCsv(text) {
  const rows = parseCsv(text.replace(/^﻿/, ""));   // some exports start with an invisible BOM character
  const header = rows.shift() || [];
  const missing = REQUIRED_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) {
    throw new Error(`Das sieht nicht nach einem Goodreads-Export aus. Es fehlen die Spalten: ${missing.sort().join(", ")}`);
  }
  const books = [];
  for (const cells of rows) {
    if (cells.length === 1 && cells[0] === "") continue;   // empty line at the end
    const row = Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ""]));
    books.push(makeBook({
      id: row["Book Id"].trim(),
      title: row["Title"].trim(),
      author: row["Author"].trim(),
      rating: rating(row["My Rating"]),
      avgRating: number(row["Average Rating"]),
      pages: integer(row["Number of Pages"]),
      year: integer(row["Original Publication Year"]) ?? integer(row["Year Published"]),
      dateRead: date(row["Date Read"]),
      dateAdded: date(row["Date Added"]),
      shelf: row["Exclusive Shelf"].trim(),
      isbn: cleanIsbn(row["ISBN13"]),
      binding: (row["Binding"] || "").trim(),
      review: cleanReview(row["My Review"]),
      readCount: integer(row["Read Count"]) || 0,
      pos: books.length,
    }));
  }
  return books;
}

// Split CSV into rows and cells. Minds quotes: inside "…" commas,
// line breaks and doubled "" (= one quote) may appear, e.g. in reviews.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell); cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------- kleine Helfer ----------

// Goodreads stores line breaks in reviews as <br/>.
function cleanReview(value) {
  return (value || "").replaceAll("<br/>", "\n").replaceAll("<br />", "\n").trim();
}

// Goodreads writes ISBNs as ="9783..." – we remove that.
function cleanIsbn(value) {
  return (value || "").trim().replace(/^=/, "").replaceAll('"', "");
}

function integer(value) {
  const text = (value || "").trim();
  return /^-?\d+$/.test(text) ? Number(text) : null;
}

function number(value) {
  const text = (value || "").trim();
  return text && Number.isFinite(Number(text)) ? Number(text) : null;
}

// 0 stars means "not rated" on Goodreads. Newer exports allow values in between like 3.5.
function rating(value) {
  return number(value) || null;
}

// Goodreads-Datumsformat: 2023/05/14 → "2023-05-14"
function date(value) {
  const m = (value || "").trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : null;
}
