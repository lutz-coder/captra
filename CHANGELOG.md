# Changelog

All notable changes to Captra (called "Lesestatistik" before 4.0). Versions follow `MAJOR.MINOR.PATCH`;
each version is one commit with a matching tag.

## 4.1 (December 2026)
- English interface alongside German, chosen by the browser or in the menu (`public/js/i18n.js`).
- Shorter texts throughout; series names are no longer suggested as books.

## 4.0 (December 2026)
- Renamed to **Captra**, with new icon.
- Sign-in with passkeys (Better Auth), invite-only accounts, roles checked on the server.
- Password-protected demo with its own database, reset nightly.
- Deployment and nightly engine through GitHub Actions; reports and errors go to Discord.
- Code, comments and documentation in English.
- 4.0.1–4.0.6: workflow fixes, Discord error details, invites for new profiles, tests on Node 22.13+.

## 3.x (November–December 2026)
- **3.21** The Python engine computes everything on the Suggestions page; the app only displays. Works link all
  editions and languages of a book; wake-up worker; Spotify availability.
- **3.18–3.20** One AI "book brief" per work, a growing book stock, suggestion lanes per profile, lookups in
  Python (Hardcover first), book search, adding and rating books in the app, CSV export back to Goodreads.
- **3.15–3.17** Frontend and backend split: a nightly engine on GitHub Actions writes results to D1. Python with
  scikit-learn measures what the estimates can really do (time-travel test).
- **3.11–3.14** Apple-style redesign (three tabs, Explore tiles, goal ring, highlights), series pages,
  Hardcover moods and content warnings.
- **3.5–3.10** Own reading progress vs. forecast, "People like you", stack check, star estimator, hit tracking,
  Gemini with Groq and Workers AI as fallbacks.
- **3.2–3.4** Book DNA and suggestions, world map of authors and settings, German/English detection, iOS-style design.
- **3.0** Rewrite in plain JavaScript (no Pyodide, no build step); books stored in D1.

## 2.x (November 2026)
- Website on Cloudflare Pages with sync between devices, GDPR data copy import, book window with blurb,
  profile pictures, app icon, dark mode.

## 1.x (October–November 2026)
- Local app reading the Goodreads CSV export: statistics, reading goal, forecasts, profiles, books vs. audiobooks.
