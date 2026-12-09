// Engine step: audiobook progress from the Spotify playlists of everyone who connected Spotify
// (server/spotify.js). Writes the table spotify_playlists and merges the progress into the profile's entered
// progress for this run (stats/spotify_progress.js), so the forecasts use it.
//
// Reading an account: server/spotify_read.js (the same as "Aktualisieren" in the app).
// Logs only counts (the log is public).

import { readAccount, readRows, refreshAccount } from "../server/spotify_read.js";
import { explainMatch, shelflessBooks, mergeSpotify, percentOf, spotifyEntries, totalMs, AUDIOBOOK_ALBUMS } from "../public/js/stats/spotify_progress.js";
import { titleKey } from "../public/js/data/books.js";

export { readAccount };

// Lines for the Discord report (private, so with names): every playlist that is a book or looks like an audiobook
// (at most 3 albums), with the book and the rule, or why it has none. Plus what the engine counts as "Gerade lese ich".
export function reportLines(rows, books, links = {}, current = []) {
  const lines = [];
  const own = new Set(books.filter((b) => b && b.title).map((b) => titleKey(b.title)));
  for (const r of rows) {
    const byHand = r.id in links;
    const key = byHand ? links[r.id] : r.book_key;
    const few = r.albums.length && r.albums.length <= AUDIOBOOK_ALBUMS;
    if (!key) {
      if (byHand && few) lines.push(`„${r.name}“ → kein Hörbuch (von Hand, in den Einstellungen änderbar)`);
      else if (few) lines.push(`„${r.name}“ → nicht zugeordnet: ${explainMatch({ name: r.name, albums: r.albums }, books).reason}`);
      continue;   // more albums: music
    }
    const why = explainMatch({ name: r.name, albums: r.albums }, books);
    const last = (r.history || [])[r.history.length - 1];
    const pct = last ? percentOf(totalMs(r), last[1]) : null;
    const how = byHand ? "von Hand" : !own.has(key) ? "Hörbuch, noch auf keinem Regal" : why.key === key ? why.rule : "bisher zugeordnet";
    lines.push(`„${r.name}“ → ${key} (${how})${pct === null ? "" : `, ${pct} %`}`);
  }
  if (lines.length) lines.push(`Gerade lese ich (Engine): ${current.map((b) => `„${b.title}“ – ${b.author || "?"}`).join(", ") || "nichts"}`);
  return lines;
}

// The whole step. prepared: [{ profile, books, current, settings }] (compute.mjs). Changes each prepared
// profile's settings.own_progress for this run (Spotify entries added) and sets p.spotifyBooks. → report { accounts, books, errors, expired }
export async function spotifyStep(db, prepared, { clientId = process.env.SPOTIFY_CLIENT_ID, today, fetchFn = fetch, log = console.log, now = Date.now() } = {}) {
  const report = { accounts: 0, books: 0, errors: 0, expired: 0, lines: [] };
  let links = [];
  try {
    links = (await db.prepare("SELECT * FROM spotify_links WHERE state = 'connected' AND refresh_token != ''").all()).results || [];
  } catch {
    return report;   // table not there yet (before the first deploy with it)
  }
  for (const p of prepared) {
    const link = links.find((l) => l.profile === p.profile);
    let rows = await readRows(db, p.profile).catch(() => []);
    if (link && clientId) {
      report.accounts += 1;
      try {
        rows = await refreshAccount(db, link, { clientId, books: [...(p.current || []), ...(p.books || [])],
          links: (p.settings || {}).spotify_links || {}, today, now, fetchFn });
      } catch (error) {
        report.errors += 1;
        if (error.expired) report.expired += 1;
        log(`Spotify: one account not read (${error.expired ? "sign-in expired" : error.message})`);
      }
    }
    // audiobooks that are no book of yours yet: the engine looks them up and estimates your stars (compute.mjs)
    p.spotifyBooks = link ? shelflessBooks(rows, (p.settings || {}).spotify_links || {}, [...(p.current || []), ...(p.books || [])]) : [];
    if (link) report.lines.push(...reportLines(rows, [...(p.current || []), ...(p.books || [])], (p.settings || {}).spotify_links || {}, p.current || []));
    const entries = spotifyEntries(rows, (p.settings || {}).spotify_links || {}, (p.settings || {}).spotify_best || {});
    report.books += Object.keys(entries).length;
    if (Object.keys(entries).length) {
      const pages = new Map([...(p.current || []), ...(p.books || [])].filter((b) => b && b.pages).map((b) => [titleKey(b.title), b.pages]));
      p.settings = { ...p.settings, own_progress: mergeSpotify((p.settings || {}).own_progress, entries, (k) => pages.get(k) || null) };
    }
  }
  return report;
}
