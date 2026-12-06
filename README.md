# captra

Reading statistics and book suggestions from a Goodreads library: a web app for phone and desktop, a small
serverless API, and a nightly engine that looks books up and computes suggestions. German and English interface.

**Live:** <https://captra.pages.dev> (sign-in by invitation; a password-protected demo with an invented library
sits behind "Demo ansehen" on the sign-in page).

<p>
  <img src="docs/overview.png" alt="captra on a computer: reading goal, pages, pace, books per month and currently reading (demo profile)" width="74%">
  <img src="docs/phone.png" alt="captra on a phone: the same overview (demo profile)" width="23%">
</p>

## At a glance

- **What it does:** turns a Goodreads export into a reading overview (goal, pace, forecasts, charts, world map of
  authors and settings, series) and suggests what to read next, each suggestion with a reason ("because you liked …"). Friends' profiles show up as a short feed and a side-by-side comparison.
- **How it is built:** plain JavaScript in the browser (no build step), Cloudflare Pages Functions + D1 (SQLite) as
  API and database, and a nightly engine on GitHub Actions in Node and Python (scikit-learn).
- **How it is checked:** about 300 JavaScript tests and 70 Python tests run on every push; the deploy only happens
  when all of them pass. Suggestion methods are kept only if a time-travel test on real reading histories shows that
  they find books people really read afterwards.

### Data flow

```mermaid
flowchart LR
  GR[Goodreads<br/>CSV export, widget] -->|import in the app| APP[App<br/>public/]
  APP <-->|/api| API[API<br/>functions/ + server/]
  API <--> D1[(D1 database)]
  ENG[Engine, nightly<br/>engine/] <-->|D1 API| D1
  ENG -->|lookups| EXT[Hardcover, Gemini / Groq,<br/>Open Library]
  ENG -->|report, errors| DC[Discord]
```

1. You import your Goodreads export in the app; the API stores the books in D1.
2. Every night the engine reads all profiles from D1, looks up what it does not know yet (Hardcover, one AI "book
   brief" per work), computes the suggestion lanes and writes them back to D1.
3. The app loads the finished results in one request and only displays and filters them.

### Decisions and why

| Decision | Why |
|---|---|
| No build step, plain ES modules | What is in the repository is exactly what runs; nothing to set up to change a line |
| Cloudflare Pages + D1 | Free tier, real SQL, API and website in one deploy |
| Heavy work in a nightly engine, not in the API | Workers on the free plan get ~10 ms CPU per request; lookups and models take minutes |
| Python for the engine's models, Node for the rest | scikit-learn for measuring and ranking; Node shares the statistics modules with the app (`public/js/stats/`) |
| Measure before building | Ideas such as a personal star estimate were tested on real data first and dropped when they did not help |
| Forecast ranges are calibrated, not assumed | An "80 % range" is checked on the reader's past: how often did the real result fall inside? The variant with the best interval score is used, even if it is the old, simple one |
| Passkeys, invite-only accounts, roles checked on the server | No passwords to leak, no open sign-up, nobody edits another person's profile |
| Logs without personal data | GitHub Actions logs show only counts; the detailed report goes to a private Discord channel |

## Architecture

```
 Browser (phone / desktop)          Cloudflare (free tier)                     GitHub Actions (nightly)
┌──────────────────────────┐       ┌─────────────────────────────────┐        ┌──────────────────────────────┐
│ public/                   │ /api  │ Pages: serves public/           │        │ engine/  (Node + Python)     │
│  index.html, css/, js/    │ ────▶ │ functions/api/ + server/:       │        │  looks books up (Hardcover,  │
│  sw.js (offline, fast     │       │  login, roles, books, sync,     │ ◀────▶ │  AI), computes suggestions,  │
│  start), Chart.js         │       │  covers, small lookups          │   D1   │  writes results to D1,       │
│ displays and filters      │       │ D1: database (+ demo database)  │  API   │  report to Discord           │
└──────────────────────────┘       └─────────────────────────────────┘        └──────────────────────────────┘
```

| Part | Where | What |
|---|---|---|
| **App** | `public/` | plain JavaScript modules, no build step: what is in `public/js/` is what the browser runs. Statistics, charts, forecasts; suggestions are only displayed and filtered |
| **API** | `functions/api/` + `server/` (Cloudflare Pages Functions) | login, permissions, storing books, syncing settings between devices, covers, blurbs, search |
| **Engine** | `engine/` (GitHub Actions, every night) | all lookups at Hardcover and the AI, all suggestion lanes, the wishlist, "Passt das zu dir?" and the reading profile (Python, scikit-learn). The app loads the result in one request (`/api/engine_state`) |
| **Wake-up worker** | `wakeup/` (Cloudflare cron) | starts the engine when GitHub skipped the scheduled run |

The rule in the code: **computing and displaying are separate.** Everything that produces a number lives in
`public/js/stats/` and `public/js/data/` and knows nothing about the browser, so it is tested with `npm test`.
Everything that puts something on the screen lives in `public/js/ui/`. The heavy work (lookups, models) runs in
the engine, not in the browser and not in the API (the free Workers plan allows ~10 ms of CPU per request).

### Where the data comes from

1. **Goodreads CSV export** (imported in Settings): books, ratings, pages, reviews. A new export is merged into the
   `books` table (new, changed and removed books), not replaced.
2. **Goodreads data copy** (GDPR ZIP): start dates, progress, rereads.
3. **Goodreads grid widget** (official, public): what is being read right now, covers.
4. **Books added in the app** (`settings.app_books`): win over Goodreads.
5. **Engine**: Hardcover (ratings, moods, series, descriptions), an AI "book brief" per work (Gemini, then Groq,
   then Cloudflare Workers AI), Open Library trending (what is in demand right now), Spotify (free audiobooks, optional).

### Where the data lives

| What | Where |
|---|---|
| Books, reading sessions, progress, the last two exports | D1 tables `books`, `reading_sessions`, `reading_progress`, `exports` |
| Profiles, settings, own progress, goal | browser (`localStorage`), synced between devices through `/api/sync` (table `entries`) |
| Lookups: briefs, works, book DNA, places, Hardcover, series | D1 tables `book_briefs`, `works`, `book_dna`, `book_places`, `author_countries`, `hardcover_books`, `book_facts`, `series_volumes` … |
| Engine results | D1 tables `engine_state`, `engine_data`, `rec_lanes`, `engine_python` |
| Accounts | D1 tables `user`, `session`, `account`, `passkey`, `verification`, `rateLimit` (Better Auth) and `invites` |

All tables: `server/schema.sql`. `server/migrations.js` renames the tables and columns of older versions (which
had German names) and runs before every deploy, at the start of every engine run and in the preview.

## Languages

The interface is German or English (profile menu, or the links on the sign-in page; the default follows the
browser). German is the source: the code and the HTML are written in German, and `public/js/i18n.js` translates
what appears on screen with the word list `public/js/i18n_en.js` (German text → English). A part in between
(`{n1}`, `{t1}`: numbers, names, dates) is translated too, `{=t1}` keeps it as it is. Text that never reaches
the page (chart labels, `confirm()`) goes through `t("…")`. Numbers and dates follow the language (`LOCALE`).
New German text without a line in the word list simply stays German in the English version; elements with
`translate="no"` (book titles) are never translated.

## Login and roles

Login uses [Better Auth](https://better-auth.com) with **passkeys** (Face ID, Touch ID, security keys) and long
sessions (365 days, renewed while the app is used). There is no sign-up and no password login.

- **Invite only** (`server/invites.js`): an invite link (`invite.html#<token>`, valid 7 days, single use, only its
  hash is stored) lets a person create a passkey. The admin creates invites in the app (Einstellungen → Zugänge); the very
  first admin invite comes from the GitHub workflow "Invite" and is sent to Discord.
- **Roles** (`server/permissions.js`, checked on the server for every request in `functions/api/_middleware.js`):

  | Role | May |
  |---|---|
  | `admin` | read and change everything, invite people, see accounts |
  | `member` | read every profile, change only their own (books, settings, their own row in the list of profiles) |
  | `demo` | work in a separate database, no AI and no engine runs |

- **Demo** (`demo/`): a shared password (secret `DEMO_PASSWORD`) opens the demo account. It works in its own D1
  database (`DEMO_DB`, `server/scope.js` switches the database per request) with about 160 sample books
  (`demo/books.tsv`). The workflow "Demo" rebuilds it every night and lets the engine compute its suggestions.
- Only the auth paths the app needs are open (`OPEN_PATHS` in `server/auth.js`); requests from other sites are
  refused (Origin check in the middleware). Sign-in endpoints are rate limited.

## Folder layout

```
captra/
├── public/                 the website
│   ├── index.html            all pages as <section id="page-…">, tab bar, top bar
│   ├── login.html, invite.html   login with passkey or demo password, accepting an invite
│   ├── css/                  colors.css (all colors, light and dark), layout, components, one file per area
│   ├── js/main.js            entry point: loads data, sync, profile, router
│   ├── js/data/              file formats and the shape of a book (csv, zip, gdpr, books, dates)
│   ├── js/stats/             all computing in the app, one file per topic, no browser code
│   ├── js/ui/                everything in the browser: state, sync, router, book window, sheets …
│   ├── js/ui/pages/          one file per page (overview, timeline, published, authors, recap, recs, lists, data)
│   ├── js/ui/charts/         charts (Chart.js) and the world map (SVG)
│   ├── js/login/             login and invite pages
│   ├── sw.js                 service worker: offline and fast start (lists every app file)
│   └── vendor/               Chart.js
├── functions/api/          one file per address (functions/api/books/import.js → /api/books/import)
│   ├── _middleware.js        login, roles, Origin check, demo database
│   ├── auth/[[path]].js      Better Auth (/api/auth/…)
│   ├── admin/                invites and accounts (admin only)
│   ├── books/                import, data copy, clear, exports, change marker
│   └── …                     sync, cover, blurb, search, engine (start a run), engine_state, ai …
├── server/                 shared server code: auth, permissions, invites, migrations, schema.sql, store,
│                           books, covers, lookups (Hardcover, AI with fallbacks in llm.js), works and briefs
├── engine/                 the nightly engine (see engine/README.md)
│   └── python/               lookups, suggestion lanes, models, report
├── demo/                   sample books and the nightly demo reset
├── wakeup/                 Cloudflare worker that starts a skipped engine run
├── scripts/                preview server, deploy helpers (Pages project, D1 id, wrangler.toml, secrets, migrations), invite
├── tests/app/              tests for js/data and js/stats, plus project structure checks
├── tests/server/           API, login, permissions and engine tests against an in-memory D1 (fake_d1.mjs)
├── .github/workflows/      deploy.yml, engine.yml, demo.yml, invite.yml
└── wrangler.template.toml  Cloudflare settings; deploy.yml fills in the ids (wrangler.toml is not in git)
```

### Pages and views

The tab bar has three tabs: **Übersicht**, **Vorschläge**, **Entdecken**. Entdecken shows tiles; each opens a page
or a **view** of a page (the same page with some cards hidden). A card with `data-views="main formats"` appears only in
those views. View titles and the back target are at the top of `ui/router.js` (`VIEWS`, `BACK_TO`). Hidden cards are
not drawn; every card is drawn through `safely(…)`, so an error in one chart only affects that card and is logged.

### Charts

All charts are in `public/js/ui/charts/`: `common.js` (axes, tooltip, sheet on click, phone orientation),
`bars.js`, `lines.js`, `scatter.js`, `months.js` (SVG month bars), `scroll.js` (wide charts scroll, the axis stays),
`world_map.js`. Colors per measure are CSS variables in `css/colors.css` (`--c-books`, `--c-pages`, `--c-pace`,
`--c-stars`, `--c-map`).

### Forecasts

Both are explained in words at the top of their file, and the app shows the explanation with the real numbers.

- `stats/forecast.js`: books until the end of the year. Pace with a half-life chosen by backtesting on the
  reader's own history; the range comes from the same backtest.
- `engine/python/forecast.py`: the same as a distribution. Monte Carlo with blocks of real reading days (single
  days, weeks, four weeks; reading days are autocorrelated, so drawing single days makes the range too narrow),
  4000 draws, p10/p50/p90 and the chance to reach the goal. Calibration on up to 52 weekly points in the past, each
  using only the days before it: coverage of the 80 % range and the interval score (Gneiting & Raftery 2007) for
  every variant and for the app's old range. The winner goes to the app (`withMonteCarlo` in `stats/forecast.js`).
- `stats/reading_forecast.js`: when the books being read now will be finished. Books and audiobooks separately,
  parallel books counted day by day, range from the per-book pace.
- `engine/python/reading_pace.py`: the range for those books as a distribution. Draws the pace of "the next book"
  from finished books (window of 10/20/40 books × recency weighting × optional kernel smoothing), calibrated on up to
  40 past books, each using only the books finished before it started (coverage and interval score on log pace).
  The app takes the winning range (`withPaceRange`) and, per book, drops the paces at which an open book would
  already be finished (`conditionalRange`): range and middle narrow the longer a book is open.

## Running it locally

Needs Node.js 22 or newer.

```bash
npm ci
npm start            # → http://localhost:8787
```

`scripts/preview.mjs` behaves like Cloudflare Pages: it serves `public/`, runs the same files in `functions/` and
uses SQLite files in `.preview/` as the databases (one for the app, one for the demo). Login works as online
(passkeys work on localhost); the first start prints an invite link for an admin account, and the demo password
in the preview is `demo`. `PREVIEW_NO_LOGIN=1 npm start` skips the login (you are admin).

For AI, covers and Hardcover in the preview, copy `.dev.vars.example` to `.dev.vars` and fill in the keys you want.
`.dev.vars` is never committed.

## Tests

```bash
npm test                                   # JavaScript: app, API, login, permissions, engine
python -m unittest discover -s engine/python -p "test_*.py"   # Python engine (after pip install -r engine/python/requirements.txt)
```

Test files are named by topic (`forecast`, `series`, `works`, `briefs`, `permissions` …), so the tests for one part
of the app are in one place. The structure tests also check that every JS and CSS file is listed in `sw.js`, that every `import` points to a
real file and that there are no empty or duplicate folders.

## Making a change

1. Change it and look at it with `npm start` (desktop and phone width).
2. New JS or CSS file? Add it to `APP_FILES` in `public/sw.js` (CSS also to `index.html`).
3. `npm test`
4. Raise `VERSION` in `public/sw.js` and `public/js/main.js`, so installed apps fetch the new files.
5. Note it in `CHANGELOG.md`.
6. Commit and push to `main`.

## Deploy

**A push to `main` deploys.** `.github/workflows/deploy.yml` runs the tests, creates the Pages project and the demo
database if they are missing, writes `wrangler.toml` from the template, migrates both databases, copies the secrets
from GitHub to Cloudflare, deploys the website and the wake-up worker. If anything fails, a note with the run link goes
to Discord. Nothing is deployed by hand, and no secret is ever in the code or in a log.

Logs of the live website: `npm run log`.
