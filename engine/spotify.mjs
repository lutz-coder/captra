// Engine step: audiobook progress from the Spotify playlists of everyone who connected Spotify
// (server/spotify.js). Writes the table spotify_playlists and merges the progress into the profile's entered
// progress for this run (stats/spotify_progress.js), so the forecasts use it.
//
// Per connected account:
//   1. New access token from the refresh token (PKCE: client id only; Spotify may hand out a new refresh token).
//   2. Your own (and collaborative) playlists. Only playlists whose snapshot changed are read again.
//   3. Which book? Matched by the playlist's and albums' names (or your own choice, settings.spotify_links).
//   4. For a book: full length of each album (remembered), and today's rest in the playlist → history.
// Logs only counts (the log is public).

import { API } from "../server/spotify.js";
import { explainMatch, matchBook, mergeProgress, percentOf, spotifyEntries, totalMs, AUDIOBOOK_ALBUMS } from "../public/js/stats/spotify_progress.js";

const ACCOUNTS_TOKEN = "https://accounts.spotify.com/api/token";
const HISTORY_DAYS = 400;

export async function accessToken(clientId, refreshToken, fetchFn) {
  const answer = await fetchFn(ACCOUNTS_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId }),
  });
  const data = await answer.json().catch(() => ({}));
  if (!answer.ok || !data.access_token) {
    const error = new Error(data.error === "invalid_grant" ? "expired" : `token ${data.error || answer.status}`);
    error.expired = data.error === "invalid_grant";
    throw error;
  }
  return { access: data.access_token, refresh: data.refresh_token || refreshToken };
}

function client(access, fetchFn) {
  async function get(url) {
    const answer = await fetchFn(url.startsWith("http") ? url : `${API}${url}`, { headers: { Authorization: `Bearer ${access}` } });
    if (!answer.ok) throw new Error(`Spotify ${answer.status}`);
    return answer.json();
  }
  // all pages of a paging object
  async function all(url, pick = (d) => d) {
    const items = [];
    for (let next = url, n = 0; next && n < 40; n++) {
      const page = pick(await get(next));
      items.push(...(page.items || []));
      next = page.next;
    }
    return items;
  }
  return { get, all };
}

// a playlist entry → its track (the field is "item" since February 2026, "track" before)
const trackOf = (entry) => (entry && (entry.item || entry.track)) || null;

// [{ albumId, ms, album: { id, name, artists, tracks } }] of the tracks in a playlist (tracks = the album's number
// of tracks: an audiobook has many, stats/spotify_progress.js isAudiobook)
async function playlistTracks(api, id) {
  const entries = await api.all(`/playlists/${encodeURIComponent(id)}/items?limit=50`);
  return entries.map(trackOf).filter((t) => t && t.album && t.album.id && t.type !== "episode")
    .map((t) => ({ albumId: t.album.id, ms: Number(t.duration_ms) || 0, album: { id: t.album.id, name: t.album.name || "",
      tracks: Number(t.album.total_tracks) || 0,
      // the album's and the track's artists: the author is often only at the tracks (album artist = narrator)
      artists: [...new Set([...(t.album.artists || []), ...(t.artists || [])].map((a) => a.name || "").filter(Boolean))] } }));
}

async function albumLength(api, id) {
  const album = await api.get(`/albums/${encodeURIComponent(id)}`);
  let ms = (album.tracks && album.tracks.items || []).reduce((sum, t) => sum + (Number(t.duration_ms) || 0), 0);
  if (album.tracks && album.tracks.next) {
    const rest = await api.all(album.tracks.next);
    ms += rest.reduce((sum, t) => sum + (Number(t.duration_ms) || 0), 0);
  }
  return ms;
}

// one entry per album, with the artists of all its tracks
function uniqueAlbums(tracks) {
  const byId = new Map();
  for (const t of tracks) {
    const old = byId.get(t.albumId);
    byId.set(t.albumId, old ? { ...old, artists: [...new Set([...old.artists, ...t.album.artists])] } : t.album);
  }
  return [...byId.values()];
}

// One account. old: stored rows of this profile. → rows to store (all playlists still there)
export async function readAccount({ api, books, links = {}, old = [], today, now = Date.now() }) {
  const me = await api.get("/me");
  const lists = (await api.all("/me/playlists?limit=50")).filter((p) => p && p.id && ((p.owner && p.owner.id === me.id) || p.collaborative));
  const oldById = new Map(old.map((r) => [r.id, r]));
  const rows = [];
  for (const p of lists) {
    const before = oldById.get(p.id);
    const linked = p.id in links ? links[p.id] : null;
    // unchanged and nothing new to learn: keep it, a book gets today's (same) rest
    const lengthsMissing = before && before.albums.some((a) => !a.ms);
    const newMatch = before && !before.book_key && linked === null && matchBook({ name: p.name, albums: before.albums }, books);
    // a playlist that looks like an audiobook (few albums) but has no book yet is read again every night:
    // you may have started the book since, and older runs stored less (e.g. no track artists before 4.13.3)
    const retry = before && !before.book_key && linked === null && before.albums.length <= AUDIOBOOK_ALBUMS;
    if (before && before.snapshot === p.snapshot_id && !retry && !((linked || newMatch) && lengthsMissing) && !(linked && !before.albums.length)) {
      const row = { ...before, name: p.name || before.name, book_key: linked ?? (before.book_key || newMatch || "") };
      if (row.book_key && row.albums.length && row.history.length) row.history = withDay(row.history, today, row.history[row.history.length - 1][1]);
      rows.push(row);
      continue;
    }
    const tracks = await playlistTracks(api, p.id);
    const albumsNow = uniqueAlbums(tracks);
    const key = linked ?? (before && before.book_key && before.albums.length ? before.book_key : matchBook({ name: p.name, albums: albumsNow }, books));
    if (!key) {   // not a book (yet): names only, to match again later or to choose by hand in the settings
      rows.push({ id: p.id, name: p.name || "", snapshot: p.snapshot_id || "", book_key: "", albums: albumsNow.slice(0, 20).map((a) => ({ ...a, ms: 0 })),
        history: [], updated: now });
      continue;
    }
    // albums once seen stay (you may delete a whole album you have heard)
    const known = new Map((before ? before.albums : []).map((a) => [a.id, a]));
    for (const a of albumsNow) if (!(known.get(a.id) || {}).ms) known.set(a.id, { ...a, ms: await albumLength(api, a.id) });
    for (const [id, a] of known) if (!a.ms) known.delete(id);   // only names from before, no longer in the playlist
    const albumIds = new Set(known.keys());
    const left = tracks.filter((t) => albumIds.has(t.albumId)).reduce((sum, t) => sum + t.ms, 0);
    rows.push({ id: p.id, name: p.name || "", snapshot: p.snapshot_id || "", book_key: key, albums: [...known.values()],
      history: withDay(before ? before.history : [], today, left), updated: now });
  }
  return rows;
}

function withDay(history, day, left) {
  const list = (history || []).filter(([d]) => d !== day);
  list.push([day, left]);
  return list.slice(-HISTORY_DAYS);
}

async function readRows(db, profile) {
  const { results } = await db.prepare("SELECT * FROM spotify_playlists WHERE profile = ?1").bind(profile).all();
  return (results || []).map((r) => ({ ...r, albums: JSON.parse(r.albums || "[]"), history: JSON.parse(r.history || "[]") }));
}

async function writeRows(db, profile, rows) {
  const statements = [db.prepare("DELETE FROM spotify_playlists WHERE profile = ?1").bind(profile)];
  for (const r of rows) {
    statements.push(db.prepare(`INSERT INTO spotify_playlists (profile, id, name, snapshot, book_key, albums, history, updated)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`).bind(profile, r.id, r.name, r.snapshot, r.book_key, JSON.stringify(r.albums), JSON.stringify(r.history), r.updated));
  }
  await db.batch(statements);
}

// Lines for the Discord report (private, so with names): every playlist that is a book or looks like an audiobook
// (at most 3 albums), with the book and the rule, or why it found none. Plus what the engine counts as "Gerade lese ich".
export function reportLines(rows, books, links = {}, current = []) {
  const lines = [];
  for (const r of rows) {
    const key = r.id in links ? links[r.id] : r.book_key;
    if (r.id in links && !links[r.id]) continue;   // "kein Hörbuch" chosen by hand
    if (!key && !(r.albums.length && r.albums.length <= AUDIOBOOK_ALBUMS)) continue;   // music
    const why = explainMatch({ name: r.name, albums: r.albums }, books);
    const last = (r.history || [])[r.history.length - 1];
    const pct = last ? percentOf(totalMs(r), last[1]) : null;
    if (key) {
      const how = r.id in links ? "von Hand" : why.key === key ? why.rule : "bisher zugeordnet";
      lines.push(`„${r.name}“ → ${key} (${how})${pct === null ? "" : `, ${pct} %`}`);
    } else {
      lines.push(`„${r.name}“ → nicht zugeordnet: ${why.reason}`);
    }
  }
  if (lines.length) lines.push(`Gerade lese ich (Engine): ${current.map((b) => `„${b.title}“ – ${b.author || "?"}`).join(", ") || "nichts"}`);
  return lines;
}

// The whole step. prepared: [{ profile, books, current, settings }] (compute.mjs). Changes each prepared
// profile's settings.own_progress for this run (Spotify entries added). → report { accounts, books, errors, expired }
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
        const token = await accessToken(clientId, link.refresh_token, fetchFn);
        rows = await readAccount({ api: client(token.access, fetchFn), books: [...(p.current || []), ...(p.books || [])],
          links: (p.settings || {}).spotify_links || {}, old: rows, today, now });
        await writeRows(db, p.profile, rows);
        await db.prepare("UPDATE spotify_links SET refresh_token = ?2, checked = ?3, error = '' WHERE user_id = ?1").bind(link.user_id, token.refresh, now).run();
      } catch (error) {
        report.errors += 1;
        if (error.expired) report.expired += 1;
        log(`Spotify: one account not read (${error.expired ? "sign-in expired" : error.message})`);
        await db.prepare("UPDATE spotify_links SET error = ?2 WHERE user_id = ?1").bind(link.user_id, error.expired ? "expired" : String(error.message).slice(0, 120)).run().catch(() => {});
      }
    }
    if (link) report.lines.push(...reportLines(rows, [...(p.current || []), ...(p.books || [])], (p.settings || {}).spotify_links || {}, p.current || []));
    const entries = spotifyEntries(rows, (p.settings || {}).spotify_links || {});
    report.books += Object.keys(entries).length;
    if (Object.keys(entries).length) p.settings = { ...p.settings, own_progress: mergeProgress((p.settings || {}).own_progress, entries) };
  }
  return report;
}
