// Audiobook progress from Spotify playlists (only for a profile whose person connected Spotify).
//
// How it works: you save an audiobook (one or more albums) as your own playlist and delete the chapters you
// have heard. Every night the engine (engine/spotify.mjs) looks at your playlists and stores per playlist
// the albums with their full length and, per day, how long the rest in the playlist still is:
//   { id, name, book_key, albums: [{ id, name, artists: [..], ms }], history: [["2026-12-08", leftMs], …] }
// Progress = 1 − rest / full length. It becomes percent entries like the ones you type in
// (stats/own_progress.js), so forecasts and "Gerade lese ich" use it without knowing about Spotify.
// Your own entries win on the same day.

import { READ, READING, TO_READ, titleKey } from "../data/books.js";
import { shareOf } from "./own_progress.js";
import { originalOf, seriesOf } from "./series.js";

// words that say nothing about which book it is (same list as engine/python/spotify.py)
const FILLER = new Set(["der", "die", "das", "the", "a", "an", "und", "and", "of", "ein", "eine", "hörbuch", "audiobook",
  "roman", "part", "volume", "folge", "ungekürzt", "gekürzt", "lesung", "unabridged", "teil", "cd", "band"]);

// keepSubtitle: for playlist and album names, where the real title often comes after the colon
// ("Die Chroniken von Narnia Band 06: Der silberne Sessel")
export function words(text, keepSubtitle = false) {
  let t = String(text || "").toLocaleLowerCase("de").replace(/\(.*?\)|\[.*?\]/g, " ");
  if (!keepSubtitle) t = t.split(/[:–—-]\s/)[0];   // drop the subtitle of the book's title
  return (t.match(/[a-zäöüß0-9]+/g) || []).filter((w) => !FILLER.has(w));
}

const lastName = (author) => (String(author || "").trim().split(/\s+/).pop() || "").toLocaleLowerCase("de");

// Does a playlist/album name belong to the book? All title words must be in the name; with artists the
// author's last name must be one of them. No artists (or an empty list) = only the title counts.
export function fits(title, author, name, artists) {
  const searched = words(title);
  if (!searched.length) return false;
  const found = new Set(words(name, true));
  if (!searched.every((w) => found.has(w))) return false;
  const last = lastName(author);
  if (!artists || !artists.length) return true;
  return !last || artists.some((a) => String(a).toLocaleLowerCase("de").includes(last));
}

// letters and digits only: "Die Chroniken von Narnia Band 06: Der silberne Sessel" → "diechronikenvonnarniaband06dersilbernesessel"
const compact = (text) => String(text || "").toLocaleLowerCase("de").normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
const MIN_CONTAINED = 8;   // "Momo" inside a name says too little

const SHELF_ORDER = [READING, TO_READ, READ];

// "Die Chroniken von Narnia Band 07: Der letzte Kampf" → { words: ["chroniken", "von", "narnia"], n: 7 }, else null
const VOLUME_IN_NAME = /^(.*?)\b(?:band|teil|folge|vol\.?|volume|buch|book)\s*0*(\d+)\b/i;
export function volumeOfName(name) {
  const m = VOLUME_IN_NAME.exec(String(name || ""));
  return m && Number(m[2]) >= 1 ? { words: words(m[1], true), n: Number(m[2]) } : null;
}

// Same series and volume: the book's series (Goodreads title, lookup) shares a word of at least 4 letters with
// the part before "Band N", and N is the volume. For translations with another title
// ("Der letzte Kampf" on Spotify, "Die letzte Schlacht" on the shelf, both Narnia volume 7).
function sameVolume(book, names) {
  const series = seriesOf(book);
  if (!series || !series.name || !series.n) return false;
  const seriesWords = words(series.name, true).filter((w) => w.length >= 4);
  return names.some((n) => {
    const v = volumeOfName(n);
    // at least half of the series' words: one common word ("Bücher") is not the same series
    return v && v.n === series.n && seriesWords.length > 0 && 2 * seriesWords.filter((w) => v.words.includes(w)).length >= seriesWords.length;
  });
}

// Which book is this playlist, and why (for the report)? Looks at the playlist's name and its albums' names.
// Order: books you are reading, then "Will ich lesen", then read books; among several the longest title.
//   1. all title words in a name and the author among the album artists (or no artists given)
//   2. reading / Will ich lesen: the whole title (at least 8 letters) inside a name, author not needed
//      (album artist is often only the narrator)
//   3. reading: all title words of a title with at least two words, author not needed
//   4. reading / Will ich lesen: the original title (lookup) like rule 1
//   5. reading / Will ich lesen: same series and volume number (sameVolume)
// → { key, rule, book } or { key: "", reason }
export function explainMatch(playlist, books) {
  const names = [playlist.name, ...(playlist.albums || []).map((a) => a.name)].filter(Boolean);
  const artists = [...new Set((playlist.albums || []).flatMap((a) => a.artists || []))];
  const longest = (list) => list.sort((a, b) => words(b.title).length - words(a.title).length)[0];
  for (const shelf of SHELF_ORDER) {
    const onShelf = books.filter((b) => b && b.title && b.shelf === shelf);
    const rules = [
      ["Titel und Autor:in", (b) => names.some((n) => fits(b.title, b.author, n, artists))],
      ["ganzer Titel im Namen", (b) => shelf !== READ && titleKey(b.title).length >= MIN_CONTAINED && names.some((n) => compact(n).includes(titleKey(b.title)))],
      ["Titelwörter", (b) => shelf === READING && words(b.title).length >= 2 && names.some((n) => fits(b.title, b.author, n, null))],
      ["Originaltitel", (b) => shelf !== READ && Boolean(originalOf(b)) && names.some((n) => fits(originalOf(b), b.author, n, artists))],
      ["Reihe und Band", (b) => shelf !== READ && sameVolume(b, names)],
    ];
    for (const [rule, test] of rules) {
      const hit = longest(onShelf.filter(test));
      if (hit) return { key: titleKey(hit.title), rule, book: hit };
    }
  }
  // not matched: the closest book you are reading or want to read, by shared title words
  const nameWords = new Set(names.flatMap((n) => words(n, true)));
  const near = books.filter((b) => b && b.title && (b.shelf === READING || b.shelf === TO_READ))
    .map((b) => [b, words(b.title).filter((w) => nameWords.has(w)).length / Math.max(1, words(b.title).length)])
    .filter(([, share]) => share > 0).sort((a, b) => b[1] - a[1])[0];
  let reason = "kein Buch mit diesen Titelwörtern bei „Lese ich“ oder „Will ich lesen“";
  if (near) {
    const missing = words(near[0].title).filter((w) => !nameWords.has(w));
    reason = `am nächsten: „${near[0].title}“ – ${near[0].author || "?"}`
      + (missing.length ? ` (fehlt im Namen: ${missing.join(", ")})` : ` (Autor:in nicht unter den Künstler:innen: ${artists.slice(0, 3).join(", ") || "keine"})`);
  }
  return { key: "", reason };
}

// Does a match from before still hold? Asked for this one book, as if you were reading it (a read book has stricter rules).
export const stillMatches = (playlist, book) => explainMatch(playlist, [{ ...book, shelf: READING }]).key !== "";

export const matchBook = (playlist, books) => explainMatch(playlist, books).key;

// A clean book title from an audiobook playlist or album name, for "Merken":
// "Die Säulen der Erde (Ungekürzt)" → "Die Säulen der Erde", "… Band 06: Der silberne Sessel" → "Der silberne Sessel"
export function bookTitleOf(name) {
  let t = String(name || "").replace(/\(.*?\)|\[.*?\]/g, " ").replace(/\b(ungekürzt|gekürzt|hörbuch|audiobook|unabridged)\b/gi, " ");
  const series = /^(.*\b(band|teil|folge|vol\.?|volume|buch)\s*\d+)\s*[:–—-]\s*(.+)$/i.exec(t.trim());
  const numbered = /^(.*\D)\s+\d+\s*:\s*(.+)$/.exec(t.trim());   // "Der Räuber Hotzenplotz 1: Der Räuber Hotzenplotz"
  if (series) t = series[3];
  else if (numbered) t = numbered[2];
  return t.replace(/\s+/g, " ").replace(/^[\s:–—-]+|[\s:–—-]+$/g, "").trim();
}

export const totalMs = (playlist) => (playlist.albums || []).reduce((sum, a) => sum + (Number(a.ms) || 0), 0);

export function percentOf(total, left) {
  if (!total) return null;
  return Math.min(100, Math.max(0, Math.round(100 * (1 - left / total))));
}

// An audiobook, not music: at most 3 albums, and one of them looks like a book: many tracks (chapters of a few minutes;
// music albums rarely have 30), long tracks (on average at least 8 minutes, songs rarely are), or a name that says so
// ("Ungekürzte Lesung", "Hörbuch", "Audiobook"). A radio play ("Hörspiel") is not the book.
// Rows stored before 4.13.3 have no track count and before 4.17.1 no track length: only the name counts then.
export const AUDIOBOOK_ALBUMS = 3;
export const AUDIOBOOK_TRACKS = 30;
export const AUDIOBOOK_TRACK_MS = 8 * 60 * 1000;
const BOOK_WORDS = /\b(lesung|hörbuch|audiobook|ungekürzt|ungekürzte|gekürzt|gekürzte|unabridged)\b/i;
export const isRadioPlay = (name) => /hörspiel/i.test(String(name || ""));
const looksLikeBook = (a) => (a.tracks || 0) >= AUDIOBOOK_TRACKS || (a.trackMs || 0) >= AUDIOBOOK_TRACK_MS || BOOK_WORDS.test(a.name || "");
export function isAudiobook(albums) {
  return Boolean(albums && albums.length && albums.length <= AUDIOBOOK_ALBUMS
    && !albums.some((a) => isRadioPlay(a.name)) && albums.some(looksLikeBook));
}

// Playlists → { titleKey: [[day, percent, "percent"], …] }. links: your own choice in the settings
// (settings.spotify_links { playlistId: titleKey }, "" = not a book) wins over the automatic match.
// best: the saved highest values (updateBest). Only days on which the value rose, plus the last day
// (says "still there on that day").
export function spotifyEntries(playlists, links = {}, best = {}) {
  const result = {};
  const add = (key, entries) => { result[key] = (result[key] || []).concat(entries); };
  const present = new Set();
  for (const p of playlists || []) {
    present.add(p.id);
    const key = keyFor(p, links);
    const total = totalMs(p);
    if (!key || !total) continue;
    // the percentage only rises: a lower value (chapters added again, a longer part) keeps the highest one so far
    const saved = best[p.id] && best[p.id].key === key ? best[p.id] : null;
    let high = saved ? saved.pct : 0;
    const out = saved ? [[saved.day, saved.pct]] : [];
    const history = p.history || [];
    history.forEach(([day, left], i) => {
      const pct = percentOf(total, left);
      if (pct > high) {
        high = pct;
        out.push([day, pct]);
      } else if (i === history.length - 1 && high > 0 && (!out.length || out[out.length - 1][0] < day)) {
        out.push([day, high]);   // the last day: "still at least this far"
      }
    });
    add(key, out.map(([day, pct]) => [day, pct, "percent", "spotify"]));
  }
  // playlists that are gone (deleted after listening): their saved highest value stays
  for (const [id, b] of Object.entries(best || {})) {
    if (!present.has(id) && b && b.key && b.pct > 0) add(b.key, [[b.day, b.pct, "percent", "spotify"]]);
  }
  return result;
}

const keyFor = (p, links) => (p.id in (links || {}) ? links[p.id] : p.book_key);

// The highest percentage per playlist, saved in your settings (settings.spotify_best { playlistId: { key, day, pct } })
// so it outlasts a lower reading and the playlist itself. A playlist now matched to another book starts again.
// → the new map, or null if nothing changed
export function updateBest(playlists, links = {}, best = {}) {
  const next = { ...(best || {}) };
  let changed = false;
  for (const p of playlists || []) {
    const key = keyFor(p, links);
    const total = totalMs(p);
    const before = next[p.id];
    if (!key) {
      if (before) { delete next[p.id]; changed = true; }
      continue;
    }
    let top = before && before.key === key ? before : null;
    for (const [day, left] of total ? p.history || [] : []) {
      const pct = percentOf(total, left);
      if (pct > 0 && (!top || pct > top.pct)) top = { key, day, pct };
    }
    if (before && before.key !== key && !top) { delete next[p.id]; changed = true; continue; }
    if (top && top !== before) { next[p.id] = top; changed = true; }
  }
  return changed ? next : null;
}

// Your entries plus the Spotify ones. On the same day your own entry wins. Sorted by day.
export function mergeProgress(own, extra) {
  if (!extra || !Object.keys(extra).length) return own || {};
  const result = { ...(own || {}) };
  for (const [key, entries] of Object.entries(extra)) {
    const mine = result[key] || [];
    const days = new Set(mine.map(([d]) => d));
    const byDay = new Map();
    for (const e of entries) if (!days.has(e[0])) byDay.set(e[0], e);
    result[key] = [...mine, ...byDay.values()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }
  return result;
}

// Spotify on top of your entries: a Spotify value only counts if it is higher than your last entry up to that day,
// then it takes over (also on the same day). Your lower entry after a higher Spotify one stays yours.
// pagesOf(key) → page count, for entries in pages (without it, your entry wins on its day, Spotify after it).
export function mergeSpotify(own, spotify, pagesOf = () => null) {
  if (!spotify || !Object.keys(spotify).length) return own || {};
  const result = { ...(own || {}) };
  for (const [key, entries] of Object.entries(spotify)) {
    let list = [...(result[key] || [])];
    const pages = pagesOf(key);
    for (const e of entries) {
      const before = list.filter((x) => x[0] <= e[0]).pop();   // the state up to that day (yours or Spotify's)
      if (before) {
        const share = shareOf(before[1], before[2], pages);
        if (share === null ? before[0] === e[0] : e[1] <= Math.round(100 * share)) continue;
      }
      list = list.filter((x) => x[0] !== e[0]);
      list.push(e);
      list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    }
    result[key] = list;
  }
  return result;
}

// the artist on every album of the playlist (the author; the narrator changes less often across parts), else the first
export function authorOf(albums) {
  const all = (albums || []).map((a) => a.artists || []);
  return (all[0] || []).find((name) => all.every((list) => list.includes(name))) || (all[0] || [])[0] || "";
}

// Audiobook playlists that are no book of yours yet (not chosen "kein Hörbuch"): [{ title, author, playlist, pct }].
// The app shows them on Vorschläge, the engine looks them up (brief, book DNA) and estimates your stars.
export function shelflessBooks(playlists, links = {}, books = []) {
  const own = new Set(books.filter((b) => b && b.title).map((b) => titleKey(b.title)));
  const out = [];
  const seen = new Set();
  for (const p of playlists || []) {
    const key = p.id in links ? links[p.id] : p.book_key;
    if ((p.id in links && !key) || (key && own.has(key)) || (!key && !isAudiobook(p.albums))) continue;
    const title = bookTitleOf(p.name) || bookTitleOf(((p.albums || [])[0] || {}).name);
    if (!title || own.has(titleKey(title)) || seen.has(titleKey(title))) continue;
    seen.add(titleKey(title));
    const last = (p.history || [])[(p.history || []).length - 1];
    out.push({ title, author: authorOf(p.albums), playlist: p.name, playlistId: p.id, pct: last ? percentOf(totalMs(p), last[1]) : null });
  }
  return out;
}

// The Spotify album of a suggestion (Vorschläge): in the chosen language ("de", "en"), or in any language ("").
// The engine searched with the German and the English title (engine/python/spotify.py); suggestions from before
// 4.17.1 have no languages yet and keep their album.
export function spotifyAlbumOf(b, lang = "") {
  if (lang && b.spotify_lang) return b.spotify_lang[lang] && b.spotify_lang[lang].link ? b.spotify_lang[lang] : null;
  return b.spotify && b.spotify.link ? b.spotify : null;
}
