// Spotify sign-in per account (server/spotify.js, functions/api/spotify/*, functions/api/admin/spotify.js)
// and the engine step that reads the playlists (engine/spotify.mjs)
import assert from "node:assert/strict";
import { test } from "node:test";

import * as middleware from "../../functions/api/_middleware.js";
import * as spotifyApi from "../../functions/api/spotify/index.js";
import * as callbackApi from "../../functions/api/spotify/callback.js";
import * as playlistsApi from "../../functions/api/spotify/playlists.js";
import * as adminApi from "../../functions/api/admin/spotify.js";
import { challengeOf } from "../../server/spotify.js";
import { readAccount, reportLines, spotifyStep } from "../../engine/spotify.mjs";
import { keyOf } from "../../server/spotify_read.js";
import { titleKey } from "../../public/js/data/books.js";
import { matchBook } from "../../public/js/stats/spotify_progress.js";
import { account, ORIGIN, setup } from "./login_helpers.mjs";

const MIN = 60_000;

async function call(env, client, handler, method, path, body) {
  const headers = { Origin: ORIGIN };
  if (client) headers.Cookie = client.cookie();
  if (body) headers["Content-Type"] = "application/json";
  const request = new Request(`${ORIGIN}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const context = { request, env, data: {}, params: {}, waitUntil: () => {} };
  context.next = async () => handler[`onRequest${method[0]}${method.slice(1).toLowerCase()}`](context);
  const response = await middleware.onRequest(context);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* HTML */ }
  return { status: response.status, json, text };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

test("access: a member asks, the admin allows, then sign-in with PKCE; the token never reaches the app", async (t) => {
  const env = setup({ SPOTIFY_CLIENT_ID: "client123" });
  const person1 = await account(env, { role: "admin", profile: "person-1" });
  const person2 = await account(env, { role: "member", profile: "person-2" });

  assert.equal((await call(env, person1, spotifyApi, "GET", "/api/spotify")).json.state, "allowed", "the admin needs no access");
  assert.equal((await call(env, person2, spotifyApi, "GET", "/api/spotify")).json.state, "");
  assert.equal((await call(env, person2, spotifyApi, "POST", "/api/spotify", { action: "start" })).status, 400, "not allowed yet");
  assert.equal((await call(env, person2, spotifyApi, "POST", "/api/spotify", { action: "request" })).json.state, "requested");
  assert.equal((await call(env, person2, adminApi, "GET", "/api/admin/spotify")).status, 403, "only the admin sees the list");
  const { links } = (await call(env, person1, adminApi, "GET", "/api/admin/spotify")).json;
  assert.deepEqual(links.map((l) => l.state), ["requested"]);
  assert.equal((await call(env, person1, adminApi, "POST", "/api/admin/spotify", { userId: links[0].id, allowed: true })).status, 200);

  const start = await call(env, person2, spotifyApi, "POST", "/api/spotify", { action: "start" });
  const url = new URL(start.json.url);
  assert.equal(url.origin, "https://accounts.spotify.com");
  assert.equal(url.searchParams.get("redirect_uri"), `${ORIGIN}/api/spotify/callback`);
  assert.equal(url.searchParams.get("scope"), "playlist-read-private playlist-read-collaborative");
  const verifier = (await env.DB.prepare("SELECT verifier FROM spotify_links").all()).results.find((r) => r.verifier).verifier;
  assert.equal(url.searchParams.get("code_challenge"), await challengeOf(verifier));

  // Spotify sends the browser back, without a captra session (e.g. outside the home-screen app)
  const calls = [];
  t.mock.method(globalThis, "fetch", async (address, options) => {
    calls.push([String(address), options && options.body ? String(options.body) : ""]);
    if (String(address).endsWith("/api/token")) return jsonResponse({ access_token: "acc", refresh_token: "ref1" });
    return jsonResponse({ id: "ben_sp", display_name: "Person 2 S." });
  });
  const back = await call(env, null, callbackApi, "GET", `/api/spotify/callback?code=abc&state=${url.searchParams.get("state")}`);
  assert.equal(back.status, 200);
  assert.match(back.text, /Spotify ist verbunden/);
  assert.match(calls[0][1], new RegExp(`code_verifier=${verifier}`));
  const again = await call(env, null, callbackApi, "GET", `/api/spotify/callback?code=abc&state=${url.searchParams.get("state")}`);
  assert.match(again.text, /unbekannt oder schon benutzt/, "a sign-in works once");

  const state = (await call(env, person2, spotifyApi, "GET", "/api/spotify")).json;
  assert.deepEqual([state.state, state.name], ["connected", "Person 2 S."]);
  assert.ok(!JSON.stringify(state).includes("ref1"));
  assert.equal((await call(env, person2, spotifyApi, "DELETE", "/api/spotify")).json.ok, true);
  assert.equal((await call(env, person2, spotifyApi, "GET", "/api/spotify")).json.state, "allowed");
});

// a small fake of the Spotify Web API
function fakeSpotify({ playlists, items, albums, refresh = "ref2" }) {
  const asked = [];
  async function fetchFn(address, options = {}) {
    const url = new URL(String(address));
    asked.push(url.pathname);
    if (url.host === "accounts.spotify.com") {
      return new URLSearchParams(options.body).get("refresh_token") === "dead" ? jsonResponse({ error: "invalid_grant" }, 400)
        : jsonResponse({ access_token: "acc", refresh_token: refresh });
    }
    if (url.pathname === "/v1/me") return jsonResponse({ id: "me" });
    if (url.pathname === "/v1/me/playlists") return jsonResponse({ items: playlists, next: null });
    const list = /^\/v1\/playlists\/([^/]+)\/items$/.exec(url.pathname);
    if (list) return jsonResponse({ items: (items[list[1]] || []).map((t) => ({ item: t })), next: null });
    const album = /^\/v1\/albums\/([^/]+)$/.exec(url.pathname);
    if (album) return jsonResponse({ id: album[1], tracks: { items: albums[album[1]].map((ms) => ({ duration_ms: ms })), next: null } });
    return jsonResponse({}, 404);
  }
  return { fetchFn, asked };
}

const track = (album, ms, name = "Der Schwarm") => ({ type: "track", duration_ms: ms, album: { id: album, name, artists: [{ name: "Frank Schätzing" }] } });

test("engine: playlist of a book → full length once, rest per day; unchanged playlists are not read again", async () => {
  const books = [{ title: "Der Schwarm", author: "Frank Schätzing", shelf: "currently-reading" }];
  const playlists = [
    { id: "p1", name: "Schwarm", snapshot_id: "s1", owner: { id: "me" } },
    { id: "p2", name: "Lieblingssongs", snapshot_id: "x", owner: { id: "me" } },
    { id: "p3", name: "Von jemand anderem", snapshot_id: "y", owner: { id: "other" } },
  ];
  // two albums of 30 min each; chapters of album a1 already deleted except the last 10 min
  const albums = { a1: [10 * MIN, 10 * MIN, 10 * MIN], a2: [15 * MIN, 15 * MIN] };
  const items = { p1: [track("a1", 10 * MIN), track("a2", 15 * MIN), track("a2", 15 * MIN)], p2: ["z1", "z2", "z3", "z4"].map((id) => track(id, 3 * MIN, "Abbey Road")) };   // music: many albums
  const fake = fakeSpotify({ playlists, items, albums });
  const api = { get: async (path) => (await fake.fetchFn(`https://api.spotify.com/v1${path}`)).json(), all: async (path) => (await (await fake.fetchFn(path.startsWith("http") ? path : `https://api.spotify.com/v1${path}`)).json()).items };
  const rows = await readAccount({ api, books, today: "2026-12-07", now: 1 });
  assert.deepEqual(rows.map((r) => [r.id, r.book_key]), [["p1", "derschwarm"], ["p2", ""]]);
  assert.deepEqual(rows[0].history, [["2026-12-07", 40 * MIN]]);
  assert.equal(rows[0].albums.reduce((s, a) => s + a.ms, 0), 60 * MIN);

  // next night: one more chapter deleted (new snapshot); p2 unchanged → not read again
  fake.asked.length = 0;
  playlists[0].snapshot_id = "s2";
  items.p1 = [track("a2", 15 * MIN)];
  const next = await readAccount({ api, books, old: rows, today: "2026-12-08", now: 2 });
  assert.deepEqual(next[0].history, [["2026-12-07", 40 * MIN], ["2026-12-08", 15 * MIN]]);
  assert.ok(!fake.asked.some((p) => p.includes("/p2/")), "unchanged playlist not read");
  assert.ok(!fake.asked.some((p) => p.startsWith("/v1/albums/")), "album lengths are remembered");
});

test("engine step: progress goes into the profile's entries for this run, the new refresh token is kept; expired sign-in is reported", async () => {
  const env = setup();
  const db = env.DB;
  await db.prepare(`INSERT INTO spotify_links (user_id, profile, state, refresh_token) VALUES ('u1', 'person-1', 'connected', 'ref1'), ('u2', 'person-2', 'connected', 'dead')`).run();
  const fake = fakeSpotify({
    playlists: [{ id: "p1", name: "Der Schwarm", snapshot_id: "s1", owner: { id: "me" } }],
    items: { p1: [track("a1", 15 * MIN)] }, albums: { a1: [15 * MIN, 15 * MIN] },
  });
  const prepared = [
    { profile: "person-1", books: [{ title: "Der Schwarm", author: "Frank Schätzing", shelf: "currently-reading" }], current: [], settings: { own_progress: {} } },
    { profile: "person-2", books: [], current: [], settings: {} },
  ];
  const logs = [];
  const report = await spotifyStep(db, prepared, { clientId: "client123", today: "2026-12-08", fetchFn: fake.fetchFn, log: (l) => logs.push(l), now: 5 });
  assert.deepEqual({ ...report, lines: undefined }, { accounts: 2, books: 1, errors: 1, expired: 1, lines: undefined });
  assert.match(report.lines.join("\n"), /„Der Schwarm“ → derschwarm \(Titel und Autor:in\), 50 %/);
  assert.deepEqual(prepared[0].settings.own_progress, { derschwarm: [["2026-12-08", 50, "percent", "spotify"]] });
  const links = (await db.prepare("SELECT user_id, refresh_token, error FROM spotify_links ORDER BY user_id").all()).results;
  assert.deepEqual(links.map((l) => [l.refresh_token, l.error]), [["ref2", ""], ["dead", "expired"]]);
  assert.ok(logs.every((l) => !/Schwarm|person1|person2/i.test(l)), "the public log has no titles or names");

  // the app reads the playlists (no token in them)
  const reader = await account(env, { role: "member", profile: "person-3" });
  const { json } = await call(env, reader, playlistsApi, "GET", "/api/spotify/playlists?profile=person-1");
  assert.equal(json.playlists[0].book_key, "derschwarm");
  assert.ok(!JSON.stringify(json).includes("ref2"));
});

test("engine: the author at the tracks counts (album artist is only the narrator)", async () => {
  const books = [{ title: "Momo", author: "Michael Ende", shelf: "to-read" }];
  const playlists = [{ id: "m", name: "Momo", snapshot_id: "1", owner: { id: "me" } }];
  const t = { type: "track", duration_ms: 5 * MIN, artists: [{ name: "Michael Ende" }], album: { id: "am", name: "Momo", total_tracks: 48, artists: [{ name: "Gert Westphal" }] } };
  const fake = fakeSpotify({ playlists, items: { m: [t] }, albums: { am: [5 * MIN, 5 * MIN] } });
  const api = { get: async (path) => (await fake.fetchFn(`https://api.spotify.com/v1${path}`)).json(), all: async (path) => (await (await fake.fetchFn(path.startsWith("http") ? path : `https://api.spotify.com/v1${path}`)).json()).items };
  const rows = await readAccount({ api, books, today: "2026-12-08", now: 1 });
  assert.equal(rows[0].book_key, "momo");
  assert.deepEqual(rows[0].albums[0].artists, ["Gert Westphal", "Michael Ende"]);
  assert.equal(rows[0].albums[0].tracks, 48, "the album's number of tracks (isAudiobook)");
  assert.equal(rows[0].albums[0].trackMs, 5 * MIN, "the average length of its tracks in the playlist (isAudiobook)");
});

test("engine: an audiobook that is no book of yours yet gets its progress already; your book takes it over later", async () => {
  const saeulen = (ms) => ({ type: "track", duration_ms: ms, artists: [{ name: "Ken Follett" }],
    album: { id: "s1", name: "Die Säulen der Erde (Ungekürzt)", total_tracks: 80, artists: [{ name: "Ken Follett" }] } });
  const playlists = [{ id: "p", name: "Die Säulen der Erde (Ungekürzt)", snapshot_id: "1", owner: { id: "me" } }];
  const items = { p: [saeulen(20 * MIN), saeulen(20 * MIN)] };
  const fake = fakeSpotify({ playlists, items, albums: { s1: [20 * MIN, 20 * MIN, 20 * MIN, 20 * MIN] } });
  const api = { get: async (path) => (await fake.fetchFn(`https://api.spotify.com/v1${path}`)).json(), all: async (path) => (await (await fake.fetchFn(path.startsWith("http") ? path : `https://api.spotify.com/v1${path}`)).json()).items };
  const rows = await readAccount({ api, books: [], today: "2026-12-08", now: 1 });
  assert.equal(rows[0].book_key, "diesäulendererde");
  assert.deepEqual(rows[0].history, [["2026-12-08", 40 * MIN]], "half heard");
  const lines = reportLines(rows, [], {}, []);
  assert.match(lines[0], /→ diesäulendererde \(Hörbuch, noch auf keinem Regal\), 50 %/);

  // you put it on "Will ich lesen": same key, kept; chosen "kein Hörbuch" by hand: none, and the report says so
  const books = [{ title: "Die Säulen der Erde", author: "Ken Follett", shelf: "to-read" }];
  const next = await readAccount({ api, books, old: rows, today: "2026-12-09", now: 2 });
  assert.equal(next[0].book_key, "diesäulendererde");
  const none = await readAccount({ api, books, links: { p: "" }, old: rows, today: "2026-12-09", now: 2 });
  assert.equal(none[0].book_key, "");
  assert.match(reportLines(none, books, { p: "" }, [])[0], /kein Hörbuch \(von Hand/);
});

test("engine: with a request budget a playlist that needs more requests keeps its stored row", async () => {
  const playlists = [{ id: "p1", name: "Der Schwarm", snapshot_id: "s1", owner: { id: "me" } }];
  const fake = fakeSpotify({ playlists, items: { p1: [track("a1", 15 * MIN), track("a2", 15 * MIN)] }, albums: { a1: [15 * MIN], a2: [15 * MIN] } });
  const books = [{ title: "Der Schwarm", author: "Frank Schätzing", shelf: "currently-reading" }];
  const { client } = await import("../../server/spotify_read.js");
  const rows = await readAccount({ api: client("acc", fake.fetchFn), books, today: "2026-12-08", now: 1, budget: 3 });
  assert.deepEqual(rows, [], "/me, playlists, items = 3; two album lengths would be too many");
  assert.ok(!fake.asked.some((p) => p.startsWith("/v1/albums/")));
});

test("Aktualisieren: reads your own account now, at most every 30 s", async () => {
  const env = setup();
  const db = env.DB;
  await db.prepare(`INSERT INTO spotify_links (user_id, profile, state, refresh_token) VALUES ('u1', 'person-1', 'connected', 'ref1')`).run();
  const fake = fakeSpotify({
    playlists: [{ id: "p1", name: "Der Schwarm", snapshot_id: "s1", owner: { id: "me" } }],
    items: { p1: [track("a1", 15 * MIN)] }, albums: { a1: [15 * MIN, 15 * MIN] },
  });
  const { refreshMine, writeRows } = await import("../../server/spotify_read.js");
  const body = { books: [["Der Schwarm", "Frank Schätzing", "currently-reading"]], links: {}, today: "2026-12-08" };
  // a new playlist of a book you are reading: read at once, not only after the engine ran
  assert.deepEqual(await refreshMine(db, { id: "u1" }, { SPOTIFY_CLIENT_ID: "c" }, body, { fetchFn: fake.fetchFn, now: 10_000 }), { ok: true, playlists: 1 });
  assert.equal((await db.prepare("SELECT book_key FROM spotify_playlists WHERE profile = 'person-1'").first()).book_key, "derschwarm");
  await writeRows(db, "person-1", [{ id: "p1", name: "Der Schwarm", snapshot: "s0", book_key: "derschwarm", albums: [{ id: "a1", ms: 30 * MIN, tracks: 2 }], history: [["2026-12-07", 30 * MIN]], updated: 0 }]);
  const first = await refreshMine(db, { id: "u1" }, { SPOTIFY_CLIENT_ID: "c" }, body, { fetchFn: fake.fetchFn, now: 100_000 });
  assert.deepEqual(first, { ok: true, playlists: 1 });
  const row = await db.prepare("SELECT book_key, history FROM spotify_playlists WHERE profile = 'person-1'").first();
  assert.deepEqual([row.book_key, JSON.parse(row.history)], ["derschwarm", [["2026-12-07", 30 * MIN], ["2026-12-08", 15 * MIN]]]);
  fake.asked.length = 0;
  const again = await refreshMine(db, { id: "u1" }, { SPOTIFY_CLIENT_ID: "c" }, body, { fetchFn: fake.fetchFn, now: 110_000 });
  assert.equal(again.waited, true);
  assert.equal(fake.asked.length, 0);
  assert.match((await refreshMine(db, { id: "u2" }, { SPOTIFY_CLIENT_ID: "c" }, body, { fetchFn: fake.fetchFn })).error, /nicht verbunden/);
});

test("Aktualisieren reads only the playlists of books you are reading; the engine reads them first", async () => {
  const playlists = [
    { id: "other", name: "Der Schwarm", snapshot_id: "2", owner: { id: "me" } },
    { id: "now", name: "Momo", snapshot_id: "2", owner: { id: "me" } },
  ];
  const momo = { type: "track", duration_ms: 5 * MIN, artists: [{ name: "Michael Ende" }], album: { id: "am", name: "Momo", total_tracks: 40, artists: [] } };
  const fake = fakeSpotify({ playlists, items: { other: [track("a1", 15 * MIN)], now: [momo] }, albums: { a1: [15 * MIN], am: [5 * MIN, 5 * MIN] } });
  const { client } = await import("../../server/spotify_read.js");
  const books = [{ title: "Momo", author: "Michael Ende", shelf: "currently-reading" }, { title: "Der Schwarm", author: "Frank Schätzing", shelf: "to-read" }];
  const old = [{ id: "other", name: "Der Schwarm", snapshot: "1", book_key: "derschwarm", albums: [{ id: "a1", ms: 15 * MIN }], history: [["2026-12-07", 15 * MIN]] },
    { id: "now", name: "Momo", snapshot: "1", book_key: "momo", albums: [{ id: "am", ms: 10 * MIN, tracks: 40 }], history: [] }];
  const rows = await readAccount({ api: client("acc", fake.fetchFn), books, old, today: "2026-12-08", now: 1, onlyReading: true });
  assert.deepEqual(rows.map((r) => r.id), ["other", "now"], "Spotify's order");
  assert.deepEqual(rows[0], old[0], "not a book you are reading: stored row kept");
  assert.deepEqual(rows[1].history, [["2026-12-08", 5 * MIN]]);
  assert.ok(!fake.asked.some((p) => p.includes("/other/")));

  fake.asked.length = 0;
  await readAccount({ api: client("acc", fake.fetchFn), books, old, today: "2026-12-08", now: 1 });
  const lists = fake.asked.filter((p) => p.startsWith("/v1/playlists/"));
  assert.deepEqual(lists, ["/v1/playlists/now/items", "/v1/playlists/other/items"], "reading first");
});

test("Aktualisieren sorts by the stored match (matching against all books took too long on Cloudflare)", async () => {
  // a playlist whose name says nothing, matched last night to a book you are reading: read again now
  const playlists = [{ id: "x", name: "Hörbuch für unterwegs", snapshot_id: "2", owner: { id: "me" } }];
  const fake = fakeSpotify({ playlists, items: { x: [track("a1", 10 * MIN)] }, albums: { a1: [15 * MIN] } });
  const { client } = await import("../../server/spotify_read.js");
  const books = [{ title: "Der Schwarm", author: "Frank Schätzing", shelf: "currently-reading" }];
  const old = [{ id: "x", name: "Hörbuch für unterwegs", snapshot: "1", book_key: "derschwarm", albums: [{ id: "a1", ms: 15 * MIN }], history: [["2026-12-07", 15 * MIN]] }];
  const rows = await readAccount({ api: client("acc", fake.fetchFn), books, old, today: "2026-12-08", now: 1, onlyReading: true });
  assert.ok(fake.asked.includes("/v1/playlists/x/items"));
  assert.deepEqual(rows[0].history, [["2026-12-07", 15 * MIN], ["2026-12-08", 10 * MIN]]);
});

test("Aktualisieren finds new playlists of books you are reading; a book put on the shelf later matches the stored playlist", async () => {
  const playlists = [
    { id: "odd", name: "Für unterwegs", snapshot_id: "1", owner: { id: "me" } },
    { id: "songs", name: "Sommer", snapshot_id: "1", owner: { id: "me" } },
    { id: "stored", name: "Momo", snapshot_id: "1", owner: { id: "me" } },
  ];
  const chapter = { type: "track", duration_ms: 5 * MIN, artists: [{ name: "Frank Schätzing" }], album: { id: "a1", name: "Der Schwarm", total_tracks: 40, artists: [] } };
  const song = { type: "track", duration_ms: 3 * MIN, artists: [{ name: "Band" }], album: { id: "s1", name: "Hits", total_tracks: 12, artists: [] } };
  const momo = { type: "track", duration_ms: 5 * MIN, artists: [{ name: "Michael Ende" }], album: { id: "am", name: "Momo", total_tracks: 40, artists: [] } };
  const fake = fakeSpotify({ playlists, items: { odd: [chapter], songs: [song], stored: [momo] }, albums: { a1: [5 * MIN, 5 * MIN], am: [5 * MIN, 5 * MIN] } });
  const { client } = await import("../../server/spotify_read.js");
  const books = [{ title: "Der Schwarm", author: "Frank Schätzing", shelf: "currently-reading" }, { title: "Momo", author: "Michael Ende", shelf: "currently-reading" }];
  // read last night while Momo was on no shelf of yours
  const old = [{ id: "stored", name: "Momo", snapshot: "1", book_key: "", albums: [{ id: "am", name: "Momo", artists: ["Michael Ende"], ms: 0, tracks: 40, trackMs: 5 * MIN }], history: [], updated: 0 }];
  const rows = await readAccount({ api: client("acc", fake.fetchFn), books, old, today: "2026-12-31", now: 1, onlyReading: true });
  assert.deepEqual(rows.map((r) => [r.id, r.book_key, r.history.length]), [["odd", "derschwarm", 1], ["songs", "", 0], ["stored", "momo", 1]]);
});

test("series and volume: one common word is not the same series, and an old wrong match is let go", () => {
  const books = [{ title: "Der Schatten des Windes (Der Friedhof der Vergessenen Bücher, #1)", author: "Carlos Ruiz Zafón", shelf: "to-read" },
    { title: "Der letzte Kampf (Die Chroniken von Narnia, #7)", author: "C.S. Lewis", shelf: "to-read" }];
  const other = { name: "Die Bücher, der Junge und die Nacht [Die Geheimnisse des Graphischen Viertels, Band 1, Roman (Ungekürzte Lesung)]", albums: [{ name: "Die Bücher, der Junge und die Nacht", tracks: 80, artists: ["Kai Meyer"] }] };
  assert.equal(matchBook(other, books), "");
  assert.equal(matchBook({ name: "Die Chroniken von Narnia Band 07: Die letzte Schlacht", albums: [] }, books), titleKey(books[1].title));
  const read = books.map((b) => ({ ...b, shelf: "read" }));
  assert.equal(keyOf({ ...other, before: titleKey(books[0].title), books: read }), "diebücherderjungeunddienacht");
  assert.equal(keyOf({ name: "Der Schatten des Windes", albums: [], before: titleKey(books[0].title), books: read }), titleKey(books[0].title), "a right one stays");
});
