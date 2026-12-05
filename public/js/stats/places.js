// Where your books come from: counts per country, for the map on the page "Erschienen".
//
// places: { Book Id: { author: "IE", setting: ["IE", "GB"] } }, from the server (/api/places, server/places.js)
// own:    { Book Id: { author: "DE" } or { setting: ["IE"] } }, what you set yourself
//         (settings.places). Your choice always wins. setting: [] means "no real place".
// kind:   "author"  origin of the author (one country per book)
//         "setting" setting (up to two countries per book, the book then counts in both)

import { shortTitle } from "../data/books.js";

export const KINDS = { author: "Herkunft", setting: "Handlungsort" };

const countriesOf = (place, kind) => {
  if (!place) return [];
  if (kind === "setting") return place.setting || [];
  return place.author ? [place.author] : [];
};

// Found automatically and set yourself together, for one book.
// Returns: { author, setting, authorOwn, settingOwn } or null (not looked up yet, nothing set)
export function placeOf(id, places, own = {}) {
  const found = places[id];
  const mine = own[id] || {};
  if (!found && !("author" in mine) && !("setting" in mine)) return null;
  const authorOwn = typeof mine.author === "string";
  const settingOwn = Array.isArray(mine.setting);
  return {
    author: authorOwn ? mine.author : (found && found.author) || "",
    setting: settingOwn ? mine.setting : (found && found.setting) || [],
    authorOwn,
    settingOwn,
  };
}

// Returns: { countries: [{ code, count, titles }], withPlace, withoutPlace, notYet, missing }
//   countries: most first; withoutPlace: looked up, but no country; notYet: not looked up yet
//   missing: the books without a country (to fill in)
export function countryCounts(books, places, kind = "author", own = {}) {
  const byCode = new Map();
  let withPlace = 0;
  let withoutPlace = 0;
  let notYet = 0;
  const missing = [];
  for (const b of books) {
    const place = placeOf(b.id, places, own);
    if (!place) { notYet++; continue; }
    const codes = countriesOf(place, kind);
    if (!codes.length) {
      withoutPlace++;
      // "no real place" that you set yourself is not missing
      if (!(kind === "setting" ? place.settingOwn : place.authorOwn)) missing.push(b);
      continue;
    }
    withPlace++;
    for (const code of codes) {
      if (!byCode.has(code)) byCode.set(code, []);
      byCode.get(code).push(shortTitle(b));
    }
  }
  const countries = [...byCode.entries()].map(([code, titles]) => ({ code, count: titles.length, titles }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  return { countries, withPlace, withoutPlace, notYet, missing };
}

// Colour level 0–4 for the map: 0 = no book, otherwise by share of the country with the most books
// (square root, so countries with 1–2 books are still visible next to a country with 200)
export function shade(count, max) {
  if (!count || !max) return 0;
  return Math.max(1, Math.min(4, Math.ceil(4 * Math.sqrt(count / max))));
}
