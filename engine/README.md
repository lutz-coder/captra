# The engine

The engine runs every night on GitHub Actions and does all the work the app and the API are too small for:
it looks books up, asks the AI only for what no database knows, computes the suggestions and saves the results
to D1. The app loads them in one request (`/api/engine_state`) and only displays them.

Why GitHub Actions: Cloudflare's free Workers plan allows ~10 ms of CPU per request, a run takes minutes.
Actions are free (2,000 minutes a month for private repositories).

## A run, step by step

`.github/workflows/engine.yml`:

1. **Tests** (`npm test`, Python `unittest`). If one fails, nothing is computed or saved.
2. **List** (`node engine/compute.mjs --list engine/list.json`): which books still need a book brief and which
   Hardcover should know. Same server code as the website (`server/*.js`), talking to D1 through the Cloudflare API
   (`engine/d1.mjs`).
3. **Lookups** (`engine/python/lookup.py`), databases first, AI last:
   - `sources.py`: Hardcover (rating, number of ratings, readers, moods, description, series and volume, year)
   - `ai.py`: one **book brief** per work for what no database has: book DNA (eight 1–5 axes and tags), original
     title, titles in other languages, whether a series builds on itself, countries. Gemini with a fixed JSON
     schema, then Groq; answers that do not echo the asked title are dropped and asked again
   - saved in `book_briefs`, `works`, `book_dna`, `book_facts`, `book_places`, `hardcover_books`
   - `editions.py`: your editions by ISBN, before everything else: DNB (original title, language), then Hardcover;
     table `book_editions`. A book the AI took for another one is forgotten and looked up again in the same run
   - `dnb.py`: the AI's German titles checked at the German National Library (SRU, ~120 works per night, at most 4
     minutes); table `dnb_titles`. A title the DNB does not know is not shown (`server/work_groups.js workTitles`)
   - time budget `ENGINE_LOOKUP_MINUTES` (default 25); what is left comes the next night
4. **Prepare** (`node engine/compute.mjs`): per profile, the books exactly as the app sees them, plus book DNA,
   Hardcover data, reviews and candidates (`engine/python_input.mjs`). Data the app used to look up itself (pool,
   series, volumes, review notes) goes to `engine_state` and `engine_data`. `compute.mjs` runs the steps;
   `profile_books.mjs` prepares a profile's books, `check_report.mjs` writes the first part of the check report. The stock also gets
   the goodbooks-10k neighbours of liked books (`server/goodbooks.js`, 40 + 20 most rated per night), once the table
   `goodbooks` is loaded (workflow "goodbooks", once by hand, `engine/python/goodbooks.py`).
5. **Compute** (`engine/python/compute.py`, scikit-learn): per profile
   - `lanes.py`: **lanes to new books** (continue a series, friends love, more by favourite authors, readers also
     liked (goodbooks-10k, `readers.py`), fits you,
     fits your current phase, new releases, classics for you), each book with its reason; the buttons in the app
     (save, later, not for me, already read) feed back into it. Table `rec_lanes`. Built from `candidates.py`
     (what can be suggested, series checks) and `reasons.py` (estimate, buttons, the reason per book)
   - `wishlist.py`: the wishlist check, "Passt das zu dir?" and the reading profile
   - `spotify.py`: is a suggestion a free audiobook album on Spotify (optional, cached 30 days)
6. **Report** (`engine/discord.mjs`): the detailed check report goes to the Discord report channel, a failed run
   to the error channel.

What the report contains comes from the analysis modules, which measure on real data whether a method works
before the app uses it:

| File | What |
|---|---|
| `features.py`, `models.py` | features per book and star-estimate models with an honest time-split backtest |
| `analysis.py` | tiers, order, which features matter, rating strictness over time |
| `time_travel.py` | which method suggests the books that were actually read and liked afterwards |
| `lane_mix.py` | each lane's time-travel value with a 90 % range, weighed against the other profiles (and a check whether that orders the lanes better) |
| `patterns.py` | mood and variety, pace against stars, use of the buttons |
| `content.py` | content embeddings per book (from the brief or Hardcover), table `book_content` |
| `weather.py` | weather, daylight, travel days and home network against pages per day, each day against its own month (places from `day_places`, weather from Open-Meteo, table `weather_months`) |
| `people.py` | "Leute wie du": ratings of similar readers on Hardcover, held in memory only (`ENGINE_PEOPLE=1`) |

### The check report

Written every night in German, the same tables in the same order, one row or column per profile. `overview.mjs` puts
the short part on top (`## Kurz`, `## Fehler`, `## Zahlen`) and compares with the last report: every step writes its
numbers as JSON lines to `<report>.facts`, last night's are kept in D1 (`engine_gate`, key `facts`). The suggestions
are written out for the admin's profile only. A table that fails is left out and named under `## Fehler`. What the tables mean:

| Table | How to read it |
|---|---|
| Lesetyp | average of every axis (1–5) per profile, to set the scale of the radar (`TYPE_AXES` in `profile_page.js`) |
| Wege | books per lane · factor against chance; `*` = value of the other profiles |
| Sterne-Schätzung | chosen model, its order (Spearman, 1 = perfect) and mean error on the newest 20 % of the books |
| Reihenfolge ohne eine Merkmalsgruppe | change of the order without the group; minus = the group helps |
| Treffer oder Reinfall | AUC for "at least 4.5 ★" and "at most 3 ★"; 0.5 = chance |
| Zeitreise | liked books found by each method against chance, with the 90 % range |
| Gemessene Gewichte | hits with the new weights : with today's; only used when clearly better |
| Tempo, Jahresprognose | the 80 % range should be right in 80 % of the tests; smaller score = better |
| Eingetragener Lesestand | how well the pace after an entry predicts the end of the book |
| Muster | next book like the last three: above 0 = momentum, below 0 = change; `!` = clear |
| Wetter und freie Tage | change in pages per day with the 90 % range; an effect is real only with the 99 % range and 30 days on each side |

**Privacy of the logs:** the Actions log only gets short, anonymous lines (`engine/report.mjs`,
`engine/python/report.py`). Titles, profiles and suggestions only go into the report file, which is sent to Discord.

## When it runs

| What | When |
|---|---|
| nightly run | 1:17 UTC; every scheduled run is skipped when one succeeded since midnight UTC (`engine/gate.mjs`) |
| safety net | 4:07 UTC, in case GitHub skips the nightly run |
| wake-up worker (`wakeup/`, Cloudflare cron) | 2:37 UTC, starts the engine if GitHub skipped the schedule |
| after every successful deploy (push to `main`) | right away, but only when the push changed the engine's code or the last run is more than 3 hours old (`engine/gate.mjs`) |
| "Jetzt neu berechnen" in the app | on request (`/api/engine`, needs the GitHub secret `ENGINE_TOKEN`) |
| demo (`.github/workflows/demo.yml`) | Mondays 8:37 UTC, against the demo database |

Manually: **Actions → Engine → Run workflow**; tick "Only compute" to skip all lookups.

Every run reads at most up to 90 % of the free D1 day limit (5 million rows, account-wide, reset at midnight UTC),
so the app keeps working: it does not start beyond that and stops cleanly when its own reads reach the line
(`engine/read_budget.mjs`). The report says how much was read.

## Secrets

The engine uses `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `D1_DATABASE_ID`, `GEMINI_API_KEY`,
`GROQ_API_KEY`, `HARDCOVER_TOKEN`, `GOOGLE_BOOKS_KEY`, `DISCORD_WEBHOOK_BERICHT`, `DISCORD_WEBHOOK_FEHLER` and
optionally `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`. All of them are GitHub secrets, see [SETUP.md](../SETUP.md).
A missing key only switches that part off.

## Running it locally

```bash
python3 -m venv .venv && .venv/bin/pip install -r engine/python/requirements.txt
export CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… D1_DATABASE_ID=…
ENGINE_OUTPUT=engine/output node engine/compute.mjs --compute-only
.venv/bin/python engine/python/compute.py engine/output
```

`--compute-only` asks neither the AI nor Hardcover. Without `ENGINE_REPORT_FILE` the report is printed.
`engine/output/` and `engine/list.json` are not in git.

## Looking at what is stored

```bash
npx wrangler d1 execute lesestatistik --remote --command "SELECT profile, datetime(computed / 1000, 'unixepoch') FROM engine_state;"
```
