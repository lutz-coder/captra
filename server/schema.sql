-- captra's database (Cloudflare D1, a small SQLite database).
-- Applied on every deploy (.github/workflows/deploy.yml, after server/migrations.js);
-- running it again does no harm (IF NOT EXISTS).

-- Everything the app stores in the browser (profiles, settings, book/audiobook …),
-- as key and value. So all devices see the same data.
-- Big values are split into pieces ("part"), because a row may be at most 2 MB.
-- data = NULL means "deleted" (so the other device deletes it too).
CREATE TABLE IF NOT EXISTS entries (
  key     TEXT    NOT NULL,
  part    INTEGER NOT NULL,
  data    TEXT,
  t       INTEGER NOT NULL,   -- when the device changed it (milliseconds): newer wins
  changed INTEGER NOT NULL,   -- when the server got it: so devices fetch only what is new
  PRIMARY KEY (key, part)
);
CREATE INDEX IF NOT EXISTS entries_changed ON entries (changed);

-- Found book covers: only the address of the image. url = '' means "no source has one".
CREATE TABLE IF NOT EXISTS covers (
  id      TEXT    PRIMARY KEY,
  url     TEXT    NOT NULL,
  checked INTEGER NOT NULL    -- wann zuletzt gesucht (Millisekunden)
);

-- Page count for books not yet in the export (old table, server/book_info.js).
-- pages = 0 means "nothing found" (then do not search again for 30 days).
CREATE TABLE IF NOT EXISTS bookinfo (
  key     TEXT    PRIMARY KEY,   -- Titel ohne Untertitel | Nachname, klein
  pages   INTEGER NOT NULL,
  author  TEXT    NOT NULL,
  checked INTEGER NOT NULL
);

-- Successor of bookinfo (no longer used): plus the year of first publication, and the
-- author is chosen better. year = 0 means unknown.
CREATE TABLE IF NOT EXISTS book_lookup (
  key     TEXT    PRIMARY KEY,   -- Titel ohne Untertitel | Nachname, klein
  pages   INTEGER NOT NULL,
  author  TEXT    NOT NULL,
  year    INTEGER NOT NULL,
  checked INTEGER NOT NULL
);

-- Blurb, publication year and pages for the book window (server/blurb.js).
-- text = '' means "no text found" (then search again after a few days), year/pages 0 = unknown.
CREATE TABLE IF NOT EXISTS book_texts (
  key     TEXT    PRIMARY KEY,   -- ISBN | Titel ohne Untertitel | Nachname (vereinfacht)
  text    TEXT    NOT NULL,
  year    INTEGER NOT NULL,
  pages   INTEGER NOT NULL,
  checked INTEGER NOT NULL
);
-- An old table blurbs had partly wrong texts (first search result): drop it.
DROP TABLE IF EXISTS blurbs;

-- ============================================================
-- Your books as real tables (server/books.js, /api/books)
-- Every book is a row of its own. You can query them yourself in the Cloudflare dashboard
-- (D1 → your database → Console), e.g.:
--   SELECT title, author, date_read FROM books WHERE shelf = 'read' ORDER BY date_read DESC;
-- ============================================================

-- One book per profile, as in the last Goodreads export.
-- Every new export is matched: new books are added, changed ones updated,
-- books no longer in the export (deleted on Goodreads) are dropped.
CREATE TABLE IF NOT EXISTS books (
  profile      TEXT    NOT NULL,   -- which profile the book belongs to (e.g. "person-1-a1b2")
  id           TEXT    NOT NULL,   -- Book Id von Goodreads
  pos          INTEGER NOT NULL,   -- order in the export (needed by the estimate for rereads)
  title        TEXT    NOT NULL,
  author       TEXT    NOT NULL,
  rating       REAL,               -- your stars, NULL = not rated
  avg_rating   REAL,               -- Durchschnitt auf Goodreads
  pages        INTEGER,
  year         INTEGER,            -- first publication (negative = BC)
  date_read    TEXT,               -- "2026-11-23"
  date_added   TEXT,
  shelf        TEXT    NOT NULL,   -- read, currently-reading, to-read, did-not-finish
  isbn         TEXT    NOT NULL,
  binding      TEXT    NOT NULL,
  review       TEXT    NOT NULL,
  read_count   INTEGER NOT NULL,
  first_import TEXT    NOT NULL,   -- on which day the book first appeared in an export
  PRIMARY KEY (profile, id)
);

-- Every reading session from your Goodreads data copy (GDPR): start and end, rereads too.
-- Goodreads names only the title here; the app matches it to the books (js/stats/gdpr.js).
CREATE TABLE IF NOT EXISTS reading_sessions (
  profile  TEXT NOT NULL,
  title    TEXT NOT NULL,
  started  TEXT NOT NULL,   -- "2026-11-01", '' = unbekannt
  finished TEXT NOT NULL,   -- '' = not finished yet
  state    TEXT NOT NULL    -- COMPLETED, READING …
);
CREATE INDEX IF NOT EXISTS reading_sessions_profile ON reading_sessions (profile);

-- Progress updates from the data copy ("Reading Progress - 53%" or "- page 44").
CREATE TABLE IF NOT EXISTS reading_progress (
  profile TEXT NOT NULL,
  title   TEXT NOT NULL,
  at      TEXT NOT NULL,   -- Zeitpunkt in UTC, "2026-06-23T06:47:27"
  percent REAL,            -- entweder Prozent …
  page    INTEGER          -- … or page
);
CREATE INDEX IF NOT EXISTS reading_progress_profile ON reading_progress (profile);

-- State per profile: devices compare "updated" to notice that there are new books.
CREATE TABLE IF NOT EXISTS book_updates (
  profile     TEXT    PRIMARY KEY,
  updated       INTEGER NOT NULL,   -- when something last changed (milliseconds)
  export_file TEXT    NOT NULL,   -- name of the last imported CSV
  export_at   INTEGER NOT NULL,   -- wann sie eingelesen wurde
  gdpr_until  TEXT    NOT NULL    -- until when the data copy reaches, '' = none
);

-- Backup: the last two exports, as they came from Goodreads.
CREATE TABLE IF NOT EXISTS exports (
  profile  TEXT    NOT NULL,
  imported INTEGER NOT NULL,   -- wann eingelesen (Millisekunden)
  file     TEXT    NOT NULL,
  csv      TEXT    NOT NULL,
  PRIMARY KEY (profile, imported)
);

-- ============================================================
-- Countries for the map on the page "Erschienen" (server/places.js, /api/places)
-- ============================================================

-- Origin of an author according to Wikidata (country of birth, otherwise citizenship).
-- country = '' means "not found" (then search again after a few days).
CREATE TABLE IF NOT EXISTS author_countries (
  key     TEXT    PRIMARY KEY,   -- Name, vereinfacht
  country TEXT    NOT NULL,      -- "DE", "US" … (ISO 3166)
  checked INTEGER NOT NULL
);

-- Gender of an author according to Wikidata (server/author_genders.js, /api/genders).
-- gender: 'w', 'm', 'd' (other than woman/man), 'x' (group with members of different genders), '' = not found.
CREATE TABLE IF NOT EXISTS author_genders (
  key     TEXT    PRIMARY KEY,   -- Name, vereinfacht
  gender  TEXT    NOT NULL,
  checked INTEGER NOT NULL
);

-- Per book: origin (Wikidata, otherwise AI) and setting (AI).
-- setting: countries with commas ("IE,GB"), '' = no real place, '?' = AI was not reachable.
CREATE TABLE IF NOT EXISTS book_places (
  key            TEXT    PRIMARY KEY,   -- Titel ohne Untertitel | Nachname (vereinfacht)
  author_country TEXT    NOT NULL,
  setting        TEXT    NOT NULL,
  checked        INTEGER NOT NULL
);

-- ============================================================
-- Suggestions (server/dna.js, server/pool.js)
-- ============================================================

-- Book DNA: how a book feels (eight axes 1–5 and tags), estimated by the AI.
-- dna is JSON: {"known": true, "axes": [3,2,4,4,2,1,1,4], "tags": ["feministisch"]}
-- (for series also "series": {"name": "…", "n": 2})
-- known = false: the AI does not know the book for sure (ask again after a few days).
CREATE TABLE IF NOT EXISTS book_dna (
  key     TEXT    PRIMARY KEY,   -- title without subtitle | last name (simplified), as in book_places
  dna     TEXT    NOT NULL,
  checked INTEGER NOT NULL
);

-- Book pool: books that can be suggested (named by the AI, checked at Open Library).
CREATE TABLE IF NOT EXISTS rec_pool (
  key     TEXT    PRIMARY KEY,
  title   TEXT    NOT NULL,
  author  TEXT    NOT NULL,
  year    INTEGER NOT NULL,      -- 0 = unbekannt
  pages   INTEGER NOT NULL,      -- 0 = unbekannt
  isbn    TEXT    NOT NULL,
  langs   TEXT    NOT NULL,      -- available in: "ger,eng"
  source  TEXT    NOT NULL,      -- woher: "KI: leicht, feministisch"
  added   INTEGER NOT NULL
);

-- Book data from Hardcover for the pool (server/hardcover.js). Only averages, no user data.
-- data is JSON: {"rating": 4.12, "ratings": 2300, "readers": 9100, "year": 2018, "pages": 288, "isbn": "…", "slug": "…"}
-- or null (not found on Hardcover, anew after 14 days).
CREATE TABLE IF NOT EXISTS hardcover_books (
  key     TEXT    PRIMARY KEY,   -- like rec_pool.key
  data    TEXT    NOT NULL,
  checked INTEGER NOT NULL
);

-- Does a review sound more enthusiastic or more critical than the stars? (server/review_tone.js)
-- Without book and text: key is a checksum of stars and review. tone: -2 … 2.
DROP TABLE IF EXISTS review_tone;
-- Plus praise and criticism (keywords from server/review_tone.js THEMES, separated by commas).
-- A new table, so all reviews were read again once (with a check against shifted answers).
CREATE TABLE IF NOT EXISTS review_notes (
  key      TEXT    PRIMARY KEY,
  tone     INTEGER NOT NULL,
  praise   TEXT    NOT NULL,
  critique TEXT    NOT NULL,
  checked  INTEGER NOT NULL
);

-- Series, volume, original title and year of first publication of a book, asked of the AI
-- (server/series_check.js). key as for the suggestions (title|last name). n = 0: no series whose volumes
-- build on each other. year = 0: year unknown. (Older table, replaced by book_facts.)
DROP TABLE IF EXISTS book_series;
DROP TABLE IF EXISTS book_works;
DROP TABLE IF EXISTS book_origins;
-- Series, original title, year of first publication and birth year of the author (server/series_check.js).
-- A new table: an older one had shifted AI answers, so the app asked all books again once.
CREATE TABLE IF NOT EXISTS book_facts (
  key      TEXT    PRIMARY KEY,
  series   TEXT    NOT NULL,
  n        REAL    NOT NULL,
  original TEXT    NOT NULL,
  year     INTEGER NOT NULL,
  born     INTEGER NOT NULL,
  checked  INTEGER NOT NULL
);

-- How many main volumes does a series have, is it finished? (server/series_sizes.js)
-- key: series name (simplified) | last name. total = 0: not a real series or unknown.
CREATE TABLE IF NOT EXISTS series_sizes (
  key      TEXT    PRIMARY KEY,
  total    INTEGER NOT NULL,
  finished INTEGER NOT NULL,
  checked  INTEGER NOT NULL
);

-- Plus the titles of all volumes (JSON [[original, German], …]). Replaces series_sizes.
DROP TABLE IF EXISTS series_sizes;
CREATE TABLE IF NOT EXISTS series_volumes (
  key      TEXT    PRIMARY KEY,
  total    INTEGER NOT NULL,
  finished INTEGER NOT NULL,
  titles   TEXT    NOT NULL,
  checked  INTEGER NOT NULL
);

-- The volumes of a series according to Hardcover (server/hardcover_series.js); they count before the AI's list.
-- data: JSON { total, finished, titles: [[title, ""], …], name } or { none: true }
CREATE TABLE IF NOT EXISTS series_hardcover (
  key     TEXT    PRIMARY KEY,
  data    TEXT    NOT NULL,
  checked INTEGER NOT NULL
);

-- What the engine (engine/compute.mjs, at night via GitHub Actions) learned, per profile.
-- training: what was learned for the suggestions, hardcover: Hardcover data of your books
-- (with your Hardcover library), report: check report (what looked odd to the engine). All JSON.
--   SELECT profile, datetime(computed / 1000, 'unixepoch'), report FROM engine_state;
CREATE TABLE IF NOT EXISTS engine_state (
  profile  TEXT    PRIMARY KEY,
  computed INTEGER NOT NULL,
  training TEXT    NOT NULL,
  hardcover TEXT   NOT NULL,
  report   TEXT    NOT NULL
);

-- Everything the app would otherwise look up on the server itself, ready from the engine, per profile.
-- data (JSON): { pool, dna, facts, notes, sizes } (see server/engine_state.js). The app loads it in one go
-- and then looks nothing up itself.
CREATE TABLE IF NOT EXISTS engine_data (
  profile  TEXT    PRIMARY KEY,
  computed INTEGER NOT NULL,
  data     TEXT    NOT NULL
);

-- ============================================================
-- Book brief, works, book stock and lanes (the engine creates them too)
-- ============================================================

-- One brief per book (server/briefs.js): everything the AI knows about a book, from ONE request.
-- data (JSON): { known, original, en, de, year, born, series, dna, authorCountry, setting, summary }
CREATE TABLE IF NOT EXISTS book_briefs (
  key     TEXT    PRIMARY KEY,   -- title|last name as for the suggestions
  work    TEXT    NOT NULL,      -- Originaltitel|Nachname
  data    TEXT    NOT NULL,
  tries   INTEGER NOT NULL,      -- how often asked (the AI did not know it: at most twice)
  checked INTEGER NOT NULL
);
-- the engine reads briefs by work (engine/python/content.py); without it every such query read the whole table
CREATE INDEX IF NOT EXISTS book_briefs_work ON book_briefs (work);

-- A work = a book in all languages (server/works.js).
CREATE TABLE IF NOT EXISTS works (
  work     TEXT    PRIMARY KEY,
  original TEXT    NOT NULL,
  title_en TEXT    NOT NULL,
  title_de TEXT    NOT NULL,
  author    TEXT    NOT NULL,
  year     INTEGER NOT NULL,
  created INTEGER NOT NULL
);

-- Authors for titles that came without one (a friend's Goodreads live shelf), found by the Python lookup on
-- Hardcover by title alone (engine/python/lookup.py authors_by_title). author '' = not found, asked again in 14 days.
CREATE TABLE IF NOT EXISTS title_authors (
  title   TEXT    PRIMARY KEY,
  author  TEXT    NOT NULL,
  checked INTEGER NOT NULL
);

-- Book stock: books that can be suggested (grows every night, server/works.js).
--   SELECT source, COUNT(*) FROM catalog GROUP BY source;
CREATE TABLE IF NOT EXISTS catalog (
  key      TEXT    PRIMARY KEY,
  title    TEXT    NOT NULL,
  author   TEXT    NOT NULL,
  year     INTEGER NOT NULL,
  source   TEXT    NOT NULL,     -- "Vorrat: Booker Prize", "Vorrat: Neu und viel gelesen (Hardcover)" …
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS catalog_topics (
  topic   TEXT    PRIMARY KEY,
  asked INTEGER NOT NULL
);

-- goodbooks-10k (engine/python/goodbooks.py, loaded by hand with the workflow "goodbooks"): the 10,000 most rated
-- books on Goodreads until 2017, one row each, with the 20 books its readers liked most often too.
-- key: English title|last name, alt: original title|last name ('' = same). similar: JSON [[key, score], …].
-- stocked = 1: already offered to the book stock (server/goodbooks.js).
CREATE TABLE IF NOT EXISTS goodbooks (
  key     TEXT    PRIMARY KEY,
  alt     TEXT    NOT NULL,
  title   TEXT    NOT NULL,
  author  TEXT    NOT NULL,
  year    INTEGER NOT NULL,
  ratings INTEGER NOT NULL,
  similar TEXT    NOT NULL,
  stocked INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS goodbooks_alt ON goodbooks (alt);
CREATE INDEX IF NOT EXISTS goodbooks_stock ON goodbooks (stocked, ratings);

-- German titles checked at the German National Library (engine/python/dnb.py). found = 0: no German edition with
-- this title, the AI made it up; the app then shows the original or English title (server/work_groups.js workTitles).
CREATE TABLE IF NOT EXISTS dnb_titles (
  work      TEXT    PRIMARY KEY,   -- as works.work
  title_de  TEXT    NOT NULL,      -- the title checked
  found     INTEGER NOT NULL,
  isbn      TEXT    NOT NULL,      -- of the German edition
  publisher TEXT    NOT NULL,
  year      INTEGER NOT NULL,
  checked   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS dnb_titles_found ON dnb_titles (found);

-- Your editions, looked up by ISBN (engine/python/editions.py): German National Library first, then Hardcover.
-- Shows whether the AI took a book for another one.
CREATE TABLE IF NOT EXISTS book_editions (
  key      TEXT    PRIMARY KEY,   -- as book_briefs.key
  isbn     TEXT    NOT NULL,
  dnb      INTEGER NOT NULL,      -- 1 = the National Library knows the edition
  original TEXT    NOT NULL,      -- original title there ('' = not named)
  language TEXT    NOT NULL,      -- of the original, "en"
  title_de TEXT    NOT NULL,
  author   TEXT    NOT NULL,
  hc       INTEGER NOT NULL,      -- Hardcover book id, 0 = not found, -1 = not asked yet
  hc_title TEXT    NOT NULL,
  hc_year  INTEGER NOT NULL,
  truth    TEXT    NOT NULL,      -- the original title that replaced a wrong one
  judged   INTEGER NOT NULL,
  checked  INTEGER NOT NULL
);

-- Where you opened the app, per day (server/day_places.js): the city from Cloudflare, never the IP address.
-- Coordinates rounded to 0.1°, asn = the network's number (home Wi-Fi vs. mobile data). For engine/python/weather.py.
CREATE TABLE IF NOT EXISTS day_places (
  profile TEXT    NOT NULL,
  day     TEXT    NOT NULL,
  city    TEXT    NOT NULL,
  country TEXT    NOT NULL,
  region  TEXT    NOT NULL DEFAULT '',   -- federal state, for its public holidays (engine/python/days_off.py)
  lat     REAL    NOT NULL,
  lon     REAL    NOT NULL,
  asn     INTEGER NOT NULL,
  PRIMARY KEY (profile, day, city, asn)
);

-- Weather of a place, one row per month (engine/python/weather.py, from Open-Meteo, free, no key).
-- place: "lat,lon" rounded to 0.1°. data: JSON { "2026-12-01": [max °C, min °C, rain mm, sun h, daylight h, clouds %], … }
CREATE TABLE IF NOT EXISTS weather_months (
  place   TEXT    NOT NULL,
  month   TEXT    NOT NULL,      -- "2026-12"
  data    TEXT    NOT NULL,
  checked INTEGER NOT NULL,
  PRIMARY KEY (place, month)
);

-- The lanes to new books per profile (engine/python/wege.py), JSON.
CREATE TABLE IF NOT EXISTS rec_lanes (
  profile  TEXT    PRIMARY KEY,
  computed INTEGER NOT NULL,
  data     TEXT    NOT NULL
);

-- Is the book free as an audiobook album on Spotify? (engine/python/spotify.py), remembered for 30 days.
CREATE TABLE IF NOT EXISTS spotify_albums (
  key     TEXT    PRIMARY KEY,
  data    TEXT    NOT NULL,
  checked INTEGER NOT NULL
);

-- Audiobook progress from your own Spotify playlists (server/spotify.js, engine/spotify.mjs).
-- One row per captra account. state: requested (asked the admin) → allowed → connected.
-- refresh_token never leaves the server; oauth_state/verifier only during the sign-in (PKCE).
CREATE TABLE IF NOT EXISTS spotify_links (
  user_id       TEXT    PRIMARY KEY,
  profile       TEXT    NOT NULL,
  state         TEXT    NOT NULL,
  refresh_token TEXT    NOT NULL DEFAULT '',
  spotify_name  TEXT    NOT NULL DEFAULT '',
  oauth_state   TEXT    NOT NULL DEFAULT '',
  verifier      TEXT    NOT NULL DEFAULT '',
  started       INTEGER NOT NULL DEFAULT 0,
  checked       INTEGER NOT NULL DEFAULT 0,   -- last engine run that read the playlists (milliseconds)
  error         TEXT    NOT NULL DEFAULT ''
);

-- Your playlists as the engine last saw them. albums: [{ id, name, artists, ms }] (ms = full length of the
-- album), history: [["2026-12-08", msLeftInPlaylist], …], book_key: titleKey of the matched book ('' = none).
CREATE TABLE IF NOT EXISTS spotify_playlists (
  profile  TEXT    NOT NULL,
  id       TEXT    NOT NULL,
  name     TEXT    NOT NULL,
  snapshot TEXT    NOT NULL,
  book_key TEXT    NOT NULL,
  albums   TEXT    NOT NULL,
  history  TEXT    NOT NULL,
  updated  INTEGER NOT NULL,
  PRIMARY KEY (profile, id)
);

-- ============================================================
-- Login (server/auth.js, Better Auth). Column names as Better Auth expects them.
-- ============================================================

CREATE TABLE IF NOT EXISTS "user" ("id" text not null primary key, "name" text not null, "email" text not null unique,
  "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null,
  "role" text not null, "profile" text not null);
CREATE TABLE IF NOT EXISTS "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique,
  "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text,
  "userId" text not null references "user" ("id") on delete cascade);
CREATE TABLE IF NOT EXISTS "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null,
  "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text,
  "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text,
  "createdAt" date not null, "updatedAt" date not null);
CREATE TABLE IF NOT EXISTS "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null,
  "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);
CREATE TABLE IF NOT EXISTS "passkey" ("id" text not null primary key, "name" text, "publicKey" text not null,
  "userId" text not null references "user" ("id") on delete cascade, "credentialID" text not null, "counter" integer not null,
  "deviceType" text not null, "backedUp" integer not null, "transports" text, "createdAt" date, "aaguid" text);
CREATE TABLE IF NOT EXISTS "rateLimit" ("id" text not null primary key, "key" text not null unique, "count" integer not null,
  "lastRequest" bigint not null);
CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session" ("userId");
CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "account" ("userId");
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification" ("identifier");
CREATE INDEX IF NOT EXISTS "passkey_userId_idx" ON "passkey" ("userId");
CREATE INDEX IF NOT EXISTS "passkey_credentialID_idx" ON "passkey" ("credentialID");

-- Invites (server/invites.js): only the hash of the token is stored. used_at 0 = not used yet.
CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL DEFAULT '',   -- '' = creates a new user, otherwise adds a passkey to this user
  name       TEXT NOT NULL DEFAULT '',
  email      TEXT NOT NULL DEFAULT '',
  profile    TEXT NOT NULL DEFAULT '',
  role       TEXT NOT NULL DEFAULT 'member',
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER NOT NULL DEFAULT 0
);

-- Likes and comments on the others' books (server/reactions.js creates it on first use too)
CREATE TABLE IF NOT EXISTS reactions (
  id       TEXT    PRIMARY KEY,
  owner    TEXT    NOT NULL,              -- profile whose event it is
  target   TEXT    NOT NULL,              -- "finished|<title key>", "started|…", "added|…", "tip|…" (stats/reactions.js)
  title    TEXT    NOT NULL DEFAULT '',   -- book title, for "Neuigkeiten"
  author   TEXT    NOT NULL,              -- profile that liked or commented
  kind     TEXT    NOT NULL,              -- "like" or "comment"
  text     TEXT    NOT NULL DEFAULT '',
  created  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS reactions_created ON reactions (created);
CREATE UNIQUE INDEX IF NOT EXISTS reactions_one_like ON reactions (owner, target, author) WHERE kind = 'like';

-- Books recommended to a person (server/tips.js creates it on first use too)
CREATE TABLE IF NOT EXISTS book_tips (
  id       TEXT    PRIMARY KEY,
  sender   TEXT    NOT NULL,              -- profile that recommends
  receiver TEXT    NOT NULL,              -- profile that gets it (follows the sender)
  book     TEXT    NOT NULL,              -- "title key|last name" (stats/app_books.js appKey)
  title    TEXT    NOT NULL,
  author   TEXT    NOT NULL DEFAULT '',
  year     INTEGER NOT NULL DEFAULT 0,
  pages    INTEGER NOT NULL DEFAULT 0,
  isbn     TEXT    NOT NULL DEFAULT '',
  image    TEXT    NOT NULL DEFAULT '',
  note     TEXT    NOT NULL DEFAULT '',   -- the sentence with it
  answer   TEXT    NOT NULL DEFAULT '',   -- '' open, 'saved' or 'no' (never shown to the sender)
  created  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS book_tips_receiver ON book_tips (receiver, created);
CREATE INDEX IF NOT EXISTS book_tips_sender ON book_tips (sender, created);
CREATE UNIQUE INDEX IF NOT EXISTS book_tips_once ON book_tips (sender, receiver, book);

-- Change wishes from the app (server/wishes.js creates it on first use too)
CREATE TABLE IF NOT EXISTS wishes (
  id       TEXT    PRIMARY KEY,
  user_id  TEXT    NOT NULL,              -- account that sent it
  name     TEXT    NOT NULL DEFAULT '',   -- account name at the time
  profile  TEXT    NOT NULL DEFAULT '',   -- profile open at the time
  text     TEXT    NOT NULL,
  page     TEXT    NOT NULL DEFAULT '',   -- page of the app it was sent from
  version  TEXT    NOT NULL DEFAULT '',
  created  INTEGER NOT NULL,
  done     INTEGER NOT NULL DEFAULT 0     -- ticked off by the admin
);
CREATE INDEX IF NOT EXISTS wishes_user ON wishes (user_id, created);

-- Books from the Goodreads widgets, a source of each person's book data (server/widget_books.js creates them on first use too)
CREATE TABLE IF NOT EXISTS widget_books (
  profile    TEXT    NOT NULL,
  kind       TEXT    NOT NULL,              -- started (currently-reading), finished (read), added (to-read)
  review_id  TEXT    NOT NULL,
  data       TEXT    NOT NULL,              -- JSON: title, author, cover, rating, review, date (first seen, "" = not fresh), position, gone
  updated    INTEGER NOT NULL,
  PRIMARY KEY (profile, kind, review_id)
);
CREATE TABLE IF NOT EXISTS widget_shelves (
  profile    TEXT    NOT NULL,
  kind       TEXT    NOT NULL,
  checked    INTEGER NOT NULL,              -- last report (no row yet = the next report is the first look)
  PRIMARY KEY (profile, kind)
);

-- How often parts of the app are used, totals only, nothing about who (server/usage.js creates it on first use too)
CREATE TABLE IF NOT EXISTS feature_counts (
  day      TEXT    NOT NULL,
  feature  TEXT    NOT NULL,
  count    INTEGER NOT NULL,
  PRIMARY KEY (day, feature)
);
