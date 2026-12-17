// A profile's books for the engine: prepared like in the app (public/js/stats/profile_books.js), plus books
// from the live shelf that are not in the export yet.

import { goodreadsSeries, seriesTitleKey, titleKey } from "../public/js/data/books.js";
import { lookedUpAuthor } from "../public/js/stats/live_shelf.js";
import { candidateKey } from "../public/js/stats/recommend.js";
import { PROFILES_KEY } from "../server/permissions.js";   // the profile list the app syncs (rows {id, name, …})

export { liveData, prepareBooks, profileSettings } from "../public/js/stats/profile_books.js";

// Profiles to compute: those with an uploaded file (table book_updates) plus every profile in the app's list, so a
// new profile without any import gets suggestions from the next run on. entries: readEntries() of server/store.js
export function engineProfiles(uploaded, entries) {
  let rows = [];
  try { rows = JSON.parse((entries[PROFILES_KEY] && entries[PROFILES_KEY].v) || "[]"); } catch { rows = []; }
  const listed = (Array.isArray(rows) ? rows : []).map((r) => String((r && r.id) || "")).filter((id) => /^[a-z0-9-]{1,60}$/.test(id));
  return [...new Set([...uploaded, ...listed])];
}

// Books on the live shelf (Goodreads widget) that are not in the export yet. The widget knows no author: it comes
// from the page count lookup of the app (settings.live_info). Without an author they wait for the next run.
// byTitle: {seriesTitleKey: author} found by the lookup for titles without an author (table title_authors)
export function liveBooks(raw, byTitle = {}) {
  const books = [];
  for (const r of raw) {
    if (!r.live || !Array.isArray(r.live.items)) continue;
    const known = new Set(r.data.books.map((b) => titleKey(b.title)));
    const info = r.settings.live_info || {};
    for (const item of r.live.items) {
      const title = item.shortTitle || item.title;
      const author = item.author || lookedUpAuthor(info[titleKey(item.title)]) || titleAuthor(byTitle, item) || "";
      if (title && author && !known.has(titleKey(title)) && !known.has(titleKey(item.title))) books.push({ title, author });
    }
  }
  return books;
}

// The author the lookup found for this live item: by its full title; a title naming its Goodreads series only so,
// one without by its short title too
function titleAuthor(byTitle, item) {
  const full = byTitle[seriesTitleKey(item.title)];
  if (full || goodreadsSeries(item.title)) return full || "";
  return byTitle[seriesTitleKey(item.shortTitle || item.title)] || "";
}

// Author for books without one, from other entries with the same title (only if unambiguous). A title naming its
// Goodreads series ("Himmel und Hölle (Noughts & Crosses, #1)") only from entries naming the same series.
export function fillMissingAuthors(books, sources) {
  const byTitle = new Map();
  const add = (t, b) => {
    if (t.length < 3) return;
    if (!byTitle.has(t)) byTitle.set(t, new Map());
    byTitle.get(t).set(candidateKey("x", b.author).split("|")[1], b.author);
  };
  for (const b of sources) {
    if (!b || !b.title || !String(b.author || "").trim()) continue;
    add(titleKey(b.title), b);
    if (goodreadsSeries(b.title)) add(`#${seriesTitleKey(b.title)}`, b);
  }
  let filled = 0;
  for (const b of books) {
    if (!b || !b.title || String(b.author || "").trim()) continue;
    const found = byTitle.get(goodreadsSeries(b.title) ? `#${seriesTitleKey(b.title)}` : titleKey(b.title));
    if (!found || found.size !== 1) continue;
    b.author = [...found.values()][0];
    filled += 1;
  }
  return filled;
}

// Titles that still have no author (e.g. a friend's live shelf: the widget gives none, and only the friend's own app
// looks it up). The Python lookup asks Hardcover by title (table title_authors). Your read/reading books first.
export function titlesWithoutAuthor(raw, books, byTitle = {}, max = 30) {
  const seen = new Set();
  const out = [];
  const add = (title) => {
    const t = String(title || "").trim();
    const k = seriesTitleKey(t);
    if (titleKey(t).length < 3 || seen.has(k) || byTitle[k]) return;
    seen.add(k);
    out.push({ title: t });
  };
  for (const b of books) if (!String(b.author || "").trim()) add(b.title);
  for (const r of raw) {
    if (!r.live || !Array.isArray(r.live.items)) continue;
    const info = r.settings.live_info || {};
    // the full title: its Goodreads series tells the lookup whose book it is
    for (const item of r.live.items) if (!item.author && !lookedUpAuthor(info[titleKey(item.title)])) add(item.title || item.shortTitle);
  }
  return out.slice(0, max);
}
