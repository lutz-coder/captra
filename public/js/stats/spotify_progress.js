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
// author's last name must be one of them.
export function fits(title, author, name, artists) {
  const searched = words(title);
  if (!searched.length) return false;
  const found = new Set(words(name, true));
  if (!searched.every((w) => found.has(w))) return false;
  const last = lastName(author);
  if (!artists) return true;
  return !last || artists.some((a) => String(a).toLocaleLowerCase("de").includes(last));
}

const SHELF_ORDER = [READING, TO_READ, READ];

// Which book is this playlist? → titleKey or "". Looks at the playlist's name and the names of its albums.
// Books you are reading come first, then "Will ich lesen", then read books; among several the longest title.
// Without a matching author (album artist is only the narrator) only a book you are reading with a title of
// at least two words counts.
export function matchBook(playlist, books) {
  const names = [playlist.name, ...(playlist.albums || []).map((a) => a.name)].filter(Boolean);
  const artists = (playlist.albums || []).flatMap((a) => a.artists || []);
  for (const shelf of SHELF_ORDER) {
    const onShelf = books.filter((b) => b && b.title && b.shelf === shelf);
    const hit = (strict) => onShelf
      .filter((b) => names.some((n) => fits(b.title, b.author, n, strict ? artists : null)))
      .sort((a, b) => words(b.title).length - words(a.title).length)[0];
    const strict = hit(true);
    if (strict) return titleKey(strict.title);
    if (shelf === READING) {
      const loose = hit(false);
      if (loose && words(loose.title).length >= 2) return titleKey(loose.title);
    }
  }
  return "";
}

export const totalMs = (playlist) => (playlist.albums || []).reduce((sum, a) => sum + (Number(a.ms) || 0), 0);

export function percentOf(total, left) {
  if (!total) return null;
  return Math.min(100, Math.max(0, Math.round(100 * (1 - left / total))));
}

// Playlists → { titleKey: [[day, percent, "percent"], …] }. links: your own choice in the settings
// (settings.spotify_links { playlistId: titleKey }, "" = not a book) wins over the automatic match.
// Only days on which the value changed, plus the last day (says "still there on that day").
export function spotifyEntries(playlists, links = {}) {
  const result = {};
  for (const p of playlists || []) {
    const key = p.id in (links || {}) ? links[p.id] : p.book_key;
    const total = totalMs(p);
    if (!key || !total) continue;
    const points = (p.history || []).map(([day, left]) => [day, percentOf(total, left)]).filter(([, pct]) => pct > 0);
    const out = points.filter(([, pct], i) => i === 0 || i === points.length - 1 || pct !== points[i - 1][1])
      .map(([day, pct]) => [day, pct, "percent", "spotify"]);
    result[key] = (result[key] || []).concat(out);
  }
  return result;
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
