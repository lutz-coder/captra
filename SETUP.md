# Setting up captra

Everything that is needed rarely: a new installation, secrets, the first login, the iPhone, costs.
For working on the code: [README.md](README.md).

Everything is deployed by GitHub Actions on a push to `main`. You never run wrangler by hand to deploy, and
no key is ever written into the code or a chat: keys only go into GitHub secrets.

## 1. Accounts

- **Cloudflare** (free): hosts the website (Pages), the database (D1) and the wake-up worker.
- **GitHub**: the repository; Actions run the deploy, the nightly engine and the demo reset.
- **Discord** (optional but recommended): two channel webhooks, one for engine reports, one for errors.
  Reports and invite links go there instead of into the Actions logs (which may be public).

## 2. Cloudflare API token

<https://dash.cloudflare.com/profile/api-tokens> → **Create Token** → **Create Custom Token**, permissions
(all **Account** level, **Edit**):

- **D1**
- **Cloudflare Pages**
- **Workers Scripts**

Plus **Account Analytics: Read**: the engine checks how much of the free D1 day limit is used before it starts
(`engine/gate.mjs`). Without it the engine only counts its own reads.

The Account ID is on the right side of the Cloudflare dashboard (or `npx wrangler whoami`).

## 3. GitHub secrets

Repository → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | What | Needed |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | token from step 2 | yes |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account id | yes |
| `D1_DATABASE_ID` | id of the main D1 database (`npx wrangler d1 create lesestatistik` once; the id is in its output) | yes |
| `BETTER_AUTH_SECRET` | at least 32 random characters, signs the session cookies (e.g. `openssl rand -hex 32`). Changing it logs everyone out | yes |
| `DEMO_PASSWORD` | password of the demo account. Without it the demo is off | for the demo |
| `ENGINE_TOKEN` | fine-grained GitHub token, only this repository, permission **Actions: read and write**. Lets the button "Jetzt neu berechnen" and the wake-up worker start the engine. The deploy passes it on to Cloudflare as `GITHUB_ENGINE_TOKEN` (GitHub does not allow secret names starting with `GITHUB_`) | recommended |
| `GEMINI_API_KEY` | Google AI Studio key (<https://aistudio.google.com/apikey>), asked first | for AI |
| `GROQ_API_KEY` | Groq key (<https://console.groq.com/keys>), used when Gemini's limit is reached | for AI |
| `HARDCOVER_TOKEN` | hardcover.app → Settings → API (read-only) | for suggestions |
| `GOOGLE_BOOKS_KEY` | Google Cloud → Books API key (blurbs, covers); without it the shared daily limit is often used up | optional |
| `DISCORD_WEBHOOK_BERICHT` | Discord webhook for engine reports and invite links | recommended |
| `DISCORD_WEBHOOK_FEHLER` | Discord webhook for failed runs | recommended |
| `DISCORD_WEBHOOK_WUENSCHE` | Discord webhook for wishes sent from the app (profile menu → "Wunsch senden"); without it they are only stored | optional |
| `APP_CREDIT` | who made the app, shown under the version and in "Über captra" (e.g. `von Vorname Nachname`); kept out of the code | optional |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Spotify developer app, to find free audiobook albums. The client id also enables audiobook progress from your playlists (see below) | optional |

The third AI fallback, Cloudflare Workers AI, needs no key (the `[ai]` block in `wrangler.template.toml`).

**Variable** (optional, tab *Variables*): `APP_URL`, e.g. `https://captra.pages.dev` or your own domain. Passkeys are
bound to this address. Without it the deploy uses the Pages project's address.

**Audiobook progress from Spotify playlists** (optional): in the Spotify developer dashboard add the redirect URI
`https://<your address>/api/spotify/callback` to the app (the app's owner needs Spotify Premium). In development mode
at most 5 Spotify accounts may use it: add each person's Spotify e-mail under *User Management*, then allow them in
captra under **Einstellungen → Zugänge → Spotify** (the admin is always allowed). Everyone connects in
**Einstellungen → Spotify-Hörbücher**; the engine reads the playlists every night.

## 4. First deploy

Push to `main`. The workflow **Deploy** (`.github/workflows/deploy.yml`):

1. runs all tests (JavaScript and Python)
2. creates the Pages project `captra` and the demo database `captra-demo` if they do not exist yet
3. writes `wrangler.toml` from `wrangler.template.toml`
4. migrates both databases (`server/migrations.js`, then `server/schema.sql`)
5. copies the secrets to the website
6. deploys the website and the wake-up worker (`captra-wakeup`)

At the end the log says where the site is online. If a step fails, a note goes to the error channel in Discord.

## 5. First login (admin)

Repository → **Actions → Invite → Run workflow**: name, profile id (the existing profile's id if there already
are data, otherwise any short id like `person-1`), role `admin`. The invite link arrives in the Discord report channel.
Open it on the phone, create a passkey, done. The link works once and for 7 days.

Afterwards invite other people in the app: **Einstellungen → Zugänge** (Settings → Access). There you also see accounts and can add a
passkey for a new device ("Neues Gerät": a one-time link that adds a passkey to an existing account).

## 6. On the iPhone

Open the address in **Safari**, log in with the passkey, then **Share → Add to Home Screen**. The app then starts
like a native app; after the first start it also works offline.

## 7. The engine and the demo

- **Engine** (`.github/workflows/engine.yml`): every night at 1:17 UTC, safety net at 4:07 UTC (computes only if
  no run succeeded in the last 6 hours), and after every successful deploy. Manually: **Actions → Engine →
  Run workflow** (tick "Only compute" to skip lookups). Details: [engine/README.md](engine/README.md).
- **Demo** (`.github/workflows/demo.yml`): every Monday at 8:37 UTC (just after the free Gemini quota resets) the demo
  database is rebuilt from `demo/books.tsv`; the engine computes the demo profile only when its code changed or once a week.
- **Wake-up worker** (`wakeup/`): Cloudflare cron at 2:37 UTC; starts the engine if GitHub skipped it.

## Everyday use

- **New data from Goodreads:** Einstellungen → Daten & Import → *Neuen Export holen*, export on Goodreads, then pick the
  CSV file. On the iPhone it is in the Files app under *Downloads*.
- **Data copy (GDPR ZIP) from Goodreads:** Einstellungen → Daten & Import → *Datenkopie von Goodreads*. It adds start
  dates, progress and missing read dates; a newer copy replaces the old one.
- **Backup:** Einstellungen → Daten & Import → *Sicherung herunterladen*.

## Costs

Everything fits the free tiers: Cloudflare Pages, Functions (100,000 requests a day), D1 (5 GB), Workers AI
(10,000 neurons a day) and GitHub Actions (2,000 minutes a month for private repositories, unlimited for public
ones). On the free tiers nothing is billed automatically: when a limit is reached, that part stops until the next day.
