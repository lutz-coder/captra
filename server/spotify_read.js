// Reading the Spotify playlists of one connected account (server/spotify.js) into the table spotify_playlists.
// Used by the engine every night (engine/spotify.mjs) and by "Aktualisieren" in the app (/api/spotify/refresh).
//
//   1. New access token from the refresh token (PKCE: client id only; Spotify may hand out a new refresh token).
//   2. Your own (and collaborative) playlists. Only playlists whose snapshot changed are read again.
//   3. Which book? Your own choice (settings.spotify_links), a book of yours by name (stats/spotify_progress.js),
//      or an audiobook that is no book of yours yet (keyOf).
//   4. For a book: full length of each album (remembered), and today's rest in the playlist → history.

import { API } from "./spotify.js";
import { READING, titleKey } from "../public/js/data/books.js";
import { AUDIOBOOK_ALBUMS, bookTitleOf, isAudiobook, matchBook, stillMatches } from "../public/js/stats/spotify_progress.js";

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

export function client(access, fetchFn) {
  let used = 0;
  async function get(url) {
    used += 1;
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
  return { get, all, used: () => used };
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

// one entry per album, with the artists of all its tracks and the average length of its tracks in the playlist
// (trackMs: audiobook chapters are long, songs short; stats/spotify_progress.js isAudiobook)
function uniqueAlbums(tracks) {
  const byId = new Map();
  const lengths = new Map();
  for (const t of tracks) {
    const old = byId.get(t.albumId);
    byId.set(t.albumId, old ? { ...old, artists: [...new Set([...old.artists, ...t.album.artists])] } : t.album);
    lengths.set(t.albumId, [...(lengths.get(t.albumId) || []), t.ms]);
  }
  return [...byId.values()].map((a) => {
    const list = lengths.get(a.id) || [];
    return { ...a, trackMs: list.length ? Math.round(list.reduce((sum, ms) => sum + ms, 0) / list.length) : 0 };
  });
}

// Which book is this playlist? Your own choice wins ("" = none). Then a book of yours: kept once found
// (stable), else the best match. No book of yours but it looks like an audiobook: the book it is
// (titleKey of the clean title), not on any shelf yet. Its progress is counted from now on, so it is there when
// you put the book on "Will ich lesen" or "Lese ich" (Vorschläge shows it until then).
export function keyOf({ name, albums, linked = null, before = "", books, own = null }) {
  if (linked !== null) return linked;
  own = own || new Set(books.filter((b) => b && b.title).map((b) => titleKey(b.title)));
  if (before && own.has(before)) {
    const book = books.find((b) => b && b.title && titleKey(b.title) === before);
    if (stillMatches({ name, albums }, book)) return before;   // otherwise it was matched by an older, looser rule
  }
  const found = matchBook({ name, albums }, books);
  if (found) return found;
  if (!isAudiobook(albums)) return "";
  const title = bookTitleOf(name) || bookTitleOf((albums[0] || {}).name);
  return title ? titleKey(title) : "";
}

// One account. old: stored rows of this profile. budget: at most this many requests to Spotify (Cloudflare allows
// about 50 per call of a function); a playlist that would need more keeps its stored row and is read next time.
// → rows to store (all playlists still there)
// Order: playlists of books you are reading first (their state matters most), then your other books, then the rest.
// onlyReading ("Aktualisieren"): only playlists of books you are reading are read, by the stored match or by their
// name; plus at most NEW_PER_REFRESH new ones whose name says nothing. The others keep their stored rows, the
// engine matches them against all your books at night.
const NEW_PER_REFRESH = 5;
export async function readAccount({ api, books, links = {}, old = [], today, now = Date.now(), budget = Infinity, onlyReading = false }) {
  const used = api.used || (() => 0);
  const me = await api.get("/me");
  const lists = (await api.all("/me/playlists?limit=50")).filter((p) => p && p.id && ((p.owner && p.owner.id === me.id) || p.collaborative));
  const oldById = new Map(old.map((r) => [r.id, r]));
  const reading = new Set(books.filter((b) => b && b.title && b.shelf === READING).map((b) => titleKey(b.title)));
  const own = new Set(books.filter((b) => b && b.title).map((b) => titleKey(b.title)));
  const readingBooks = books.filter((b) => b && b.title && b.shelf === READING);
  const groups = new Map();
  // The stored match from the last run is enough to sort. "Aktualisieren" (onlyReading) matches only against the few
  // books you are reading (against all of them it takes too much time on Cloudflare).
  const readingKey = (name, albums) => matchBook({ name, albums }, readingBooks) || "";
  const groupKey = (p, before) => {
    if (before && own.has(before.book_key)) return before.book_key;
    if (onlyReading) return readingKey(p.name, before ? before.albums : []);
    return keyOf({ name: p.name, albums: before ? before.albums : [], books, own });
  };
  const groupOf = (p) => {
    if (groups.has(p.id)) return groups.get(p.id);
    const before = oldById.get(p.id);
    const key = p.id in links ? links[p.id] : groupKey(p, before);
    const group = reading.has(key) ? 0 : own.has(key) ? 1 : 2;
    groups.set(p.id, group);
    return group;
  };
  // which book a playlist is: like keyOf, on "Aktualisieren" only among the books you are reading
  const bookOf = (p, albums, linked, before) => {
    if (!onlyReading) return keyOf({ name: p.name, albums, linked, before, books, own });
    return linked ?? (before && own.has(before) ? before : readingKey(p.name, albums) || before || "");
  };
  const byId = new Map();
  let newOnes = 0;
  for (const p of [...lists].sort((a, b) => groupOf(a) - groupOf(b))) {
    const before = oldById.get(p.id);
    if (onlyReading && groupOf(p) > 0) {
      const tryNew = !before && !(p.id in links) && newOnes < NEW_PER_REFRESH;
      if (!tryNew) {
        if (before) byId.set(p.id, before);
        continue;
      }
      newOnes += 1;
    }
    byId.set(p.id, await readOne(p, before));
  }
  return lists.map((p) => byId.get(p.id)).filter(Boolean);   // in Spotify's order

  // → the row to store for one playlist, or null (none stored and no requests left)
  async function readOne(p, before) {
    const linked = p.id in links ? links[p.id] : null;
    if (before && before.snapshot === p.snapshot_id) {
      // unchanged: read again only if a book needs the albums' lengths, or it may be an audiobook stored without
      // track counts or lengths (before 4.17.1); otherwise a book gets today's (same) rest
      const key = bookOf(p, before.albums, linked, before.book_key);
      const lengthsMissing = !before.albums.length || before.albums.some((a) => !a.ms);
      const oldRow = !key && linked === null && before.albums.length <= AUDIOBOOK_ALBUMS && before.albums.some((a) => !("tracks" in a) || !("trackMs" in a));
      if (!(key && lengthsMissing) && !oldRow) {
        const row = { ...before, name: p.name || before.name, book_key: key };
        if (row.book_key && row.history.length) row.history = withDay(row.history, today, row.history[row.history.length - 1][1]);
        return row;
      }
    }
    if (used() >= budget) {   // no requests left: keep what is stored, read next time
      return before || null;
    }
    const tracks = await playlistTracks(api, p.id);
    const albumsNow = uniqueAlbums(tracks);
    const key = bookOf(p, albumsNow, linked, before && (onlyReading || before.albums.length) ? before.book_key : "");
    if (!key) {   // not a book: names only, to match again later or to choose by hand in the settings
      return { id: p.id, name: p.name || "", snapshot: p.snapshot_id || "", book_key: "", albums: albumsNow.slice(0, 20).map((a) => ({ ...a, ms: 0 })),
        history: [], updated: now };
    }
    // albums once seen stay (you may delete a whole album you have heard)
    const known = new Map((before ? before.albums : []).map((a) => [a.id, a]));
    const missing = albumsNow.filter((a) => !(known.get(a.id) || {}).ms);
    const cost = missing.reduce((n, a) => n + Math.max(1, Math.ceil((a.tracks || 1) / 50)), 0);   // 50 tracks per page
    if (used() + cost > budget) {
      return before || null;
    }
    for (const a of missing) known.set(a.id, { ...a, ms: await albumLength(api, a.id) });
    for (const a of albumsNow) known.set(a.id, { ...known.get(a.id), ...a, ms: known.get(a.id).ms });   // newest names, artists, tracks
    for (const [id, a] of known) if (!a.ms) known.delete(id);   // only names from before, no longer in the playlist
    const albumIds = new Set(known.keys());
    const left = tracks.filter((t) => albumIds.has(t.albumId)).reduce((sum, t) => sum + t.ms, 0);
    return { id: p.id, name: p.name || "", snapshot: p.snapshot_id || "", book_key: key, albums: [...known.values()],
      history: withDay(before ? before.history : [], today, left), updated: now };
  }
}


function withDay(history, day, left) {
  const list = (history || []).filter(([d]) => d !== day);
  list.push([day, left]);
  return list.slice(-HISTORY_DAYS);
}

export async function readRows(db, profile) {
  const { results } = await db.prepare("SELECT * FROM spotify_playlists WHERE profile = ?1").bind(profile).all();
  return (results || []).map((r) => ({ ...r, albums: JSON.parse(r.albums || "[]"), history: JSON.parse(r.history || "[]") }));
}

export async function writeRows(db, profile, rows) {
  const statements = [db.prepare("DELETE FROM spotify_playlists WHERE profile = ?1").bind(profile)];
  for (const r of rows) {
    statements.push(db.prepare(`INSERT INTO spotify_playlists (profile, id, name, snapshot, book_key, albums, history, updated)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`).bind(profile, r.id, r.name, r.snapshot, r.book_key, JSON.stringify(r.albums), JSON.stringify(r.history), r.updated));
  }
  await db.batch(statements);
}


// Read one connected account now and store its playlists (engine every night, "Aktualisieren" in the app).
// link: row of spotify_links. → rows. Throws { expired } when the sign-in is gone; the error is stored.
export async function refreshAccount(db, link, { clientId, books, links = {}, today, now = Date.now(), fetchFn = fetch, budget = Infinity, onlyReading = false }) {
  const old = await readRows(db, link.profile).catch(() => []);
  try {
    const token = await accessToken(clientId, link.refresh_token, fetchFn);
    const rows = await readAccount({ api: client(token.access, fetchFn), books, links, old, today, now, budget: budget - 1, onlyReading });
    await writeRows(db, link.profile, rows);
    await db.prepare("UPDATE spotify_links SET refresh_token = ?2, checked = ?3, error = '' WHERE user_id = ?1").bind(link.user_id, token.refresh, now).run();
    return rows;
  } catch (error) {
    await db.prepare("UPDATE spotify_links SET error = ?2 WHERE user_id = ?1").bind(link.user_id, error.expired ? "expired" : String(error.message).slice(0, 120)).run().catch(() => {});
    throw error;
  }
}

const REFRESH_BUDGET = 40;          // requests to Spotify per "Aktualisieren" (Cloudflare: about 50 per call)
const REFRESH_PAUSE = 30 * 1000;    // at most every 30 s per account

// "Aktualisieren" in the app: read the playlists of the books you are reading now, new ones too (the rest: engine at night). The app sends your books ([title, author, shelf]),
// your choices (settings.spotify_links) and its today. → { ok, playlists } or { error }
export async function refreshMine(db, user, env, body, { fetchFn = fetch, now = Date.now() } = {}) {
  const link = await db.prepare("SELECT * FROM spotify_links WHERE user_id = ?1").bind(user.id).first().catch(() => null);
  if (!link || link.state !== "connected" || !link.refresh_token) return { error: "Spotify ist nicht verbunden." };
  if (!env.SPOTIFY_CLIENT_ID) return { error: "Spotify ist auf dem Server nicht eingerichtet." };
  if (link.checked && now - link.checked < REFRESH_PAUSE) return { ok: true, playlists: 0, waited: true };
  const books = (Array.isArray(body.books) ? body.books : []).slice(0, 6000)
    .filter((b) => Array.isArray(b) && typeof b[0] === "string")
    .map(([title, author, shelf]) => ({ title: title.slice(0, 300), author: String(author || "").slice(0, 200), shelf: String(shelf || "") }));
  const links = {};
  for (const [id, key] of Object.entries(body.links && typeof body.links === "object" ? body.links : {})) {
    if (typeof key === "string") links[String(id).slice(0, 100)] = key.slice(0, 300);
  }
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body.today || "") ? body.today : new Date(now).toISOString().slice(0, 10);
  try {
    const rows = await refreshAccount(db, link, { clientId: env.SPOTIFY_CLIENT_ID, books, links, today, now, fetchFn, budget: REFRESH_BUDGET, onlyReading: true });
    return { ok: true, playlists: rows.length };
  } catch (error) {
    return { error: error.expired ? "Die Spotify-Anmeldung ist abgelaufen. Bitte neu verbinden." : `Spotify: ${error.message}` };
  }
}
