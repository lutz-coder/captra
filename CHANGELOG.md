# Changelog

All notable changes to captra (called "Lesestatistik" before 4.0). Versions follow `MAJOR.MINOR.PATCH`;
each version is one commit with a matching tag.

## 4.14 (December 2026)
- Goodreads "Updates" widget: the server fetches it (it is an iframe the browser cannot read) for every profile with
  a Goodreads id, at most every 30 minutes ("Aktualisieren": 5), and remembers every entry, since Goodreads shows only
  the newest 10 (`server/goodreads_updates.js`, `/api/goodreads`). Your own entries go into your settings once each
  (`stats/goodreads_updates.js`): "is currently reading" → start day, "finished reading"/"rated a book" → read day of a
  book that is only on the live shelf so far, "is on page X of Y"/"X% done" → reading progress (`gr_progress`; your own
  entry of the same day wins). Settings → Goodreads shows when the server last read it, or why it could not.
- Goodreads likes between captra people become captra likes (once, when the server first sees them; a like you take
  back in captra stays gone).
- Live shelves "did-not-finish", "to-read" and "favorites" (custom widget, once a day): DNF and to-read books you do not
  have yet are added without a date, a book you did not finish becomes abgebrochen, favorites are a taste signal for
  the engine (without stars 5, with stars a quarter more; `starsOf` in `engine/python_input.mjs`).
- A profile with only the Goodreads link (no export yet): the newest 100 read books come from the widget, without a
  date at the first look; later ones get the day the app sees them (or the Goodreads update day).
- The app opens right away from the copy on this device, with a small loading sign at the top, instead of the dark
  "Lädt …" screen (`quickStart` in `main.js`).
- `ws` (a dev dependency of wrangler) at least 8.23.0 via `overrides` (Dependabot alert).

## 4.13.7 (December 2026)
- The demo is rebuilt once a week (Mondays) instead of every day: a run takes about 13 Actions minutes.

## 4.13.6 (December 2026)
- The engine no longer runs after every push (Deploy), only at night or by hand: a run takes about 20 of the
  2,000 Actions minutes a month of a private repository.

## 4.13.5 (December 2026)
- "Aktualisieren" reads only the Spotify playlists of the books you are reading (fits into one call: Cloudflare
  allows about 50 requests); everything else the engine reads at night, in the order "Lese ich", your other books,
  the rest (`readAccount` onlyReading in `server/spotify_read.js`). Album lengths count one request per 50 tracks.
- Playlist names like "Der Räuber Hotzenplotz 1: Der Räuber Hotzenplotz" give the title after the colon.
- Audiobooks on your Spotify playlists that are no book of yours yet get a brief and book DNA like your books, and
  the engine estimates your stars for them (lanes result `spotify`, origin "spotify" in the Python input; not in the
  other lanes). Vorschläge sorts the row "Auf deinen Spotify-Playlists" by that estimate (`shelflessBooks` in
  `stats/spotify_progress.js`, shared by app and engine).

## 4.13.4 (December 2026)
- Spotify audiobooks that are no book of yours yet already get their progress: the engine gives such a playlist
  (at most 3 albums, one with 30+ tracks) the key of its clean title (`keyOf` in `server/spotify_read.js`). Once you
  put the book on "Will ich lesen" or "Lese ich" (Vorschläge, "Auf deinen Spotify-Playlists"), the progress is there.
  Settings show them with "noch auf keinem Regal".
- "Aktualisieren" reads your Spotify playlists right away (`POST /api/spotify` action `refresh`, at most every 30 s
  and 40 requests to Spotify per call), not only at night. Reading an account moved from `engine/spotify.mjs` to
  `server/spotify_read.js`, used by both.
- Settings → Hörbuch-Playlists: "automatisch: …" (what the engine found) and "kein Hörbuch" (your choice, never
  matched again) are two separate entries. Choosing another playlist on a book page sets the old one back to
  automatic unless the engine would match it to that book again.
- Settings: playlists of books you have read are marked "gelesen ✓" and come last.
- The report also lists playlists you set to "kein Hörbuch" and audiobooks that are on none of your shelves yet.

## 4.13.3 (December 2026)
- Spotify matching is more robust (`explainMatch` in `stats/spotify_progress.js`): the author also comes from the
  artists of the tracks (the album artist is often only the narrator), and a playlist is tried against "Gerade lese
  ich" first, then "Will ich lesen", then read books: title and author, the whole title in the name (not for read
  books), or for books you are reading the title words alone. Playlists with up to 3 albums that have no book yet
  are read again every night.
- The engine report lists every playlist with its book and the rule that matched, or why it has none (the closest
  book and the missing words or artists).
- Vorschläge: a new row "Auf deinen Spotify-Playlists" with the audiobook playlists that are no book of yours yet;
  "Will ich lesen" in the book window adds the book, and from the next run the playlist counts for it.

## 4.13.2 (December 2026)
- Spotify: the title after the colon of a playlist or album counts too ("Die Chroniken von Narnia Band 06: Der
  silberne Sessel" was not matched); playlists not matched yet are matched again in the next run.
- The app loads the Spotify progress again when you come back to it and on "Aktualisieren", not only at start.
- Book page, under "Lesestand": which Spotify playlist belongs to the book and how much is heard; choose another
  playlist right there (`bookSpotifyHtml` in `ui/spotify_page.js`).

## 4.13.1 (December 2026)
- Sync between devices no longer loses entries: every device remembers which server state its value is based on
  (`base`). The server takes a change only while the entry is still at that state, otherwise it sends its newer
  state back (`conflicts`) and the device merges both field by field, inside objects like `own_progress` entry by
  entry (`data/sync_merge.js` merge3): what the device changed wins, the rest comes from the server. Before, a
  device that started with an old state (start fetch slower than 6 s, e.g. during an engine run) sent its whole
  settings with a newer time and overwrote progress entered on another device.
- Person 5's light logo everywhere, as a tile with rounded corners (tab favicon, favicon.ico, the logo in the header);
  the dark version and the gloss outside the circle on dark tabs are gone.

## 4.13 (December 2026)
- Audiobook progress from Spotify: save an audiobook as your own playlist and delete the chapters you have heard.
  Every night the engine (`engine/spotify.mjs`) reads your playlists, matches them to your books (name of the
  playlist or its albums, `stats/spotify_progress.js`), remembers each album's full length and stores the rest per
  day (table `spotify_playlists`). Progress = 1 − rest / full length, as percent entries next to the ones you type
  in (your own entry wins on the same day); forecasts, "Gerade lese ich" and the book window use them.
- Settings → Spotify-Hörbücher: connect (Authorization Code with PKCE, `server/spotify.js`; the refresh token stays
  on the server), see the playlists and choose another book by hand (`settings.spotify_links`).
- Access: members ask for Spotify, the admin allows them in Settings → Zugänge (Spotify's development mode allows
  5 accounts). Report line "Spotify-Hörbücher". Deploy copies `SPOTIFY_CLIENT_ID` to the website.

## 4.12.3 (December 2026)
- New logo from Person 5 (VectorCraft, with shadows and a gloss), reproduced 1:1 (`app-icon/captra/v3/set3.py` in the
  project files): app icons, favicon, apple-touch-icon (with `?v=` so phones fetch it again).
- Person 5's dark logo (VectorCraft Untitled-3) for dark mode: the tab favicon (`icons/favicon.svg`) switches by itself
  with the browser's light/dark mode (not in Safari), the logo in the header follows the app's mode
  (`favicon-light.svg`, `favicon-dark.svg`). The home-screen icon stays light: web apps can't have a dark one on iOS.
  The C2PA metadata of the VectorCraft export is removed (it made the SVG invalid).

## 4.12.2 (December 2026)
- Book window of a suggestion: one choice instead of two. The shelves in "Bei dir" ("Will ich lesen", "Lese ich",
  "Gelesen", "Abgebrochen") replace the suggestion's "Will ich lesen" and "Schon gelesen"; "Später" and "Nicht für
  mich" sit right under them (`setPopupShelfActions` in `ui/book_popup.js`). "Will ich lesen" there still teaches the
  suggestions (feedback "saved"). The suggestion cards on the page keep their buttons.
- Series: a series only the AI names is dropped when Hardcover knows every one of its books and names no series for
  any ("The Midnight Train" / "The Midnight Library": same author, no series). Report: "Reihe der KI verworfen".
- "Gerade lese ich": the engine also measures a factor for your pace after an entry (×1 … ×1,5, `FACTORS` in
  `entry_progress.py`; the 4.12 report showed the forecast 13 % too short: you read faster later in a book). The
  app (`entry.factor`, `ENTRY_FACTOR`) and the year forecast use it; ×1 changes nothing.
- Entdecken: tiles that looked alike got their own icons: Strenge-Meter a scale, Autor:innen a quill, Alle Bücher
  a stack of books.

## 4.12.1 (December 2026)
- Series: an omnibus counts as all its volumes ("Die New-York-Trilogie" = 3 of 3): Goodreads "#1-3", a title (or
  original title) that is the series' name, or words like "Trilogie", "Sammelband", "Box Set" (`omnibusOf` in
  `stats/series.js`, used by `seriesProgress`).
- Series: Hardcover's volume number wins over the AI's when both name the same series ("Tom Sawyer" was volume 3
  of "Adventures of Tom and Huck", it is volume 1). The engine now also asks Hardcover about books that already have
  a series from the AI (`fetch_series` in `engine/python/lookup.py`); report: "Bandnummer von Hardcover statt KI".
- "Wie alt waren deine Bücher beim Lesen?": the 5-star ring is white (it looked like an era colour), the legend says
  "Ring: von dir mit 5 ★ bewertet"; the first month label ("Jan 2026") has the same colour as the others.
- "Wie wird das berechnet?" (Monte Carlo, calibration, per book): shorter, as formulas.

## 4.12 (December 2026)
- "Gerade lese ich": your entered progress is where you are, and it shows whether this book is going fast or slow.
  4.7 counted an entry only as "at least" (it dropped the slow paces), so the forecast always ran ahead of you and
  every entry pushed it further. Now the last entry is the state of that evening, plus pace × reading days after
  it; the entry's pace weights the engine's pace distribution with a log-normal bell that narrows with more reading
  days (`entryRange`, `lastEntry` in `stats/reading_forecast.js`). "erwartet" is the forecast without your entries,
  so reading faster than usual puts you ahead of it.
- The year forecast with open books (`forecast_open.py`) uses the same: entry as state, its pace weights the draws.
- New engine test `engine/python/entry_progress.py`: from an earlier entry it predicts the later one (or the
  finishing day), only with the books finished before; it chooses the bell's width for the app and compares with
  the 4.7 way and with "without entry". Report: "Was dein eingetragener Lesestand sagt" (with "Tendenz": + = forecast
  too far).

## 4.11 (December 2026)
- Translations are recognised as one book between people: "In 80 Tagen um die Welt" (you) = "Reise um die Welt in
  80 Tagen" (Person 6), "Himmel und Hölle (Noughts & Crosses, #1)" = "Noughts and Crosses". The engine sends which
  spellings of all profiles are one work (`sharedWorks` in `server/work_groups.js`, app data `works`,
  `ui/works.js`); `findWork` compares that work number first, so "Du und …", the book page ("Freund:innen") and
  the search find the other edition. Titles are also compared with number words as digits (eighty = achtzig =
  quatre-vingts = 80, "20.000" = "Zwanzigtausend") and without "&"/"and"/"und" (`matchKey`); the engine joins
  works by these spellings too. Report: "Übersetzungen zwischen Profilen erkannt".
- Covers: the original title goes along for books with an ISBN too, so the Hardcover fallback finds "The
  Physician" for "Der Medicus". "No cover" is searched again after 7 days (was 30), and right away for every
  "no cover" from before this version.
- A tap outside a window closes it: the card in the time line "Erschienen", the picture crop window.

## 4.10 (December 2026)
- The Goodreads widgets are a source of each person's book data on the server, next to the export and the GDPR
  copy (`server/widget_books.js`, tables `widget_books` + `widget_shelves`, created on first use; `/api/widget`).
  Every device that loads someone's widget (their own in `ui/live.js`, a friend's in `ui/friends.js`) reports the
  shelf; the server decides what is new (`seenShelf`), so all devices agree and a new phone does not start from
  zero. Each device keeps a copy (`captra_friends_live`) and fetches what the others reported.
- The widget has no read date: a book counts as read from the day a device first saw it on "read", until an export
  knows it. Books that were already there at the first look, or stand below books seen earlier, count as read
  without a date ("früher gelesen"). The app (friends) and the engine use these books like the own live shelf
  (`prepareBooks({ widget })`, `widgetRead`), so friends' books from the widget are part of their data everywhere.
- "Über die App" names the widget and the book stock sources; "Gespeicherte Buchdaten" shows `widget_books`.

## 4.9 (December 2026)
- "Erschienen": the scatter chart (publication year against read date) became a time line "Wie alt waren deine
  Bücher beim Lesen?" (`ui/charts/age_timeline.js`, SVG). On the phone the read date runs down (newest at the top),
  the age of the book when read runs across on a compressed axis (0, 1, 5, 10, 25, 50, 100, 250+ years); on wide
  screens the same lies on its side. One point per book, coloured by era, a ring for 5 stars; points that would
  cover each other move a little along the time axis. A band per month shows the middle half of the ages and their
  median. Tapping a point shows a card (cover → book page, published, read, age, stars). Chips: median age, share
  read in the first year, oldest book. Every book is shown, very old ones too (the outlier option only affects the
  bars). `stats/publication.js`: `ageTimeline`, `agePosition`, `eraOf`, `spread`; `charts/scatter.js` removed.
- Friends card: books a friend finished months ago no longer come back as "freshly finished". The widget has no
  read date, so freshness comes from the order of the newest-first lists: a book below one this device saw earlier
  is not fresh, and wrong dates of that kind are repaired. Books that drop out of a list (or a widget that does not
  load) are only marked, not forgotten, so they are not new when they come back (`stats/friends.js` `seenShelf`,
  `markGone`).

## 4.8.3 (December 2026)
- "Neu erschienen": "gerade viel gelesen" (and the trending bonus) now means named by Hardcover or Open Library in
  the last 30 days. Every night all books of both trending lists are remembered (table `catalog_trending`, by key and
  by Hardcover id), not only the new ones; before, a book kept the label forever once it came in through a trending
  list, and a trending book that came in through another topic never got it.
- New stock source "Neu und beliebt (Hardcover)": the most read books of this and last year (official API, one
  request per night, at most 40 new books), so the lane has well-known new books, not mostly the friends' new books.
- Report: Hardcover now says how many books it named ("N genannt, M neu"), plus a line for the new source.

## 4.8.2 (December 2026)
- Friends card: books a friend finished months ago no longer show as "freshly finished". Since 4.6 the "read" widget
  lists 30 books (for the stars) instead of 10; the 20 older ones were new to this device and got today as date. Now
  only the newest 10 can be fresh (older dates are repaired on the next look), and a live book counts as known when
  the export has it by simplified title or as the same work ("Dune (Dune, #1)" = "Dune").
- "Neuigkeiten" and the dot always show your own news, also while you look at another profile. When you last
  looked is kept per person on the device (`captra_news_seen:<profile>`), no longer in the profile settings.

## 4.8.1 (December 2026)
- Friends card: heart on the far right of each book (speech bubble next to it, counts beside the icons), a double tap on
  the row likes it with a big heart over the cover (only likes, never takes a like back). The speech bubble opens the
  input field right away; the newest two comments always show under the book, the rest behind "alle N Kommentare".
  Input font 16 px so iOS does not zoom in.

## 4.8 (December 2026)
- Likes and comments on what the others read: heart and speech bubble under each book on the friends card (expanded
  row), comments as a small thread with your own answers. One like per person; you can answer on your own books but
  not like them. Delete your own comments with ×. Server: table `reactions` (created on first use), `/api/reactions`;
  you write only as your own profile (`canEditProfile`).
- "Neuigkeiten" in the profile menu, with a red dot on the profile picture: likes and comments on your books and
  answers in threads you wrote in, as far back as they go (not only 14 days). Opening it counts as seen
  (`settings.news_seen`).

## 4.7 (December 2026)
- Year forecast with the books you are reading: a new variant in the engine's calibration (`forecast_open.py`). Each
  open book draws its own pace (as in "Gerade lese ich", without paces at which it would already be done), plus only
  the books started and finished within a past stretch, so started books are not counted twice. It competes with the
  other variants at the same past test points (interval score) and is only used when it wins.
- "Gerade lese ich": your entered progress counts as "at least" (`entryBounds`). Paces too slow to reach an entry drop
  out of the engine's distribution, and the pages read so far are never below your last entry. An old entry never
  makes you slower, so you are not "behind" just because you entered less often than you read. Explain table: "mind.".
- Klassiker lane: well-known classics first (Hardcover ratings/readers 60 %, closeness to your favourites 40 %,
  `known_classic`). Neu erschienen: what many read (50 %) and what fits you (50 %), plus a bonus for books read a lot
  right now (Hardcover/Open Library trending, "Neu und gelobt"; `popular_new`). Both are in the time-travel test.
- Fix: the stock topic of a candidate ("Vorrat: Klassiker der Moderne") was overwritten by "catalog" (`origin`), so
  classic stock topics, the topic in the reason and "gerade gefragt" never applied.

## 4.6.4 (December 2026)
- Titles follow the language you set for a book on its page ("Details bearbeiten" → Deutsch/Englisch): the title and
  cover of the edition you read (`titleLanguage`). Books without that setting keep following the interface language.
- Book page on the phone: a long "Mehr von …" row (Narnia) made the whole page wider than the screen; now only that
  row scrolls (`.bp-body` grid column `minmax(0, 1fr)`).
- Wake-up worker: only a run of the same night (since 0:00 UTC) that is running or succeeded counts. A run the evening
  before (after a push) or a failed run no longer keeps it from starting the engine (GitHub skipped both nightly
  schedules on 2026-12-07).

## 4.6.3 (December 2026)
- Titles in your language now arrive: the app data got bigger than one D1 row (2 MB) with the titles and was not
  saved at all, so the app kept the old state. Bigger data is now saved in parts (`saveData`), the report says so.
- Series: a volume without a Goodreads number no longer lands on the number of another one; it takes a free place
  (Narnia: "Das Wunder von Narnia" is volume 1 again, `freeSlots`).
- Hardcover authors: the one-time repair checks all stock entries with a Hardcover book, whatever the source
  ("Tress of the Emerald Sea" by Brandon Sanderson, not the illustrator). The report shows how many were fixed.

## 4.6.2 (December 2026)
- Book page: a friend's book (or any other book) that you have too opens as your own copy, so "Bei dir" shows your
  shelf and stars ("Die schönste Version" from Person 6's list). Same work by `findWork` + `sameAuthor` (`ownCopy`).
- Friends card: someone who saves many books shows only the newest three "gemerkt" ones, plus "und N weitere gemerkt"
  (the count stays complete).

## 4.6.1 (December 2026)
- Titles in your language: the engine sends the German and English title of each work (your books, pool, lanes,
  "Will ich lesen"; `server/work_groups.js workTitles`), the app shows the one of the interface language
  (`public/js/ui/titles.js shownTitle`) and searches that edition's cover (own cover-table entry per language).
- Friends: one source for their stars. The overview card uses the newer of its own look at their shelf and the live
  shelf stored when their profile was opened (`newestRated`); "Aktualisieren" asks Goodreads for them right away.
- Covers: books saved from a suggestion keep the engine's Hardcover image as fallback (they had none since 4.5).
- Same work only once on "Will ich lesen" and in the report's "Freund:innen lieben" (by work, not by spelling).
- Hardcover: the writer is the author, not the illustrator or translator (`mainAuthor`); stock entries from Hardcover
  are checked once and repaired. Several spaces in author names are cleaned up.
- Star estimate: the model that sorts your books best is chosen (the estimate sorts suggestions), the smallest error
  only as fallback.
- Report: no "Hardcover Python" in "Noch offen".

## 4.6 (December 2026)
- Stars and reviews live from Goodreads: the shelf "read" now comes through the official Custom Widget, which has
  your stars (quarter stars too), your review and the author. Newer than the export, so they win over it (app entries
  still win). Friends' stars come the same way, also for "Du und …".
- Books being read now: the engine sends its whole pace distribution; for a book that has been open for a while the
  paces at which it would already be finished drop out, so range and middle fit that book. "Wie wird das berechnet?"
  lists it per book.
- Book page: "Angefangen am" to enter or correct the start date (books read, being read or dropped). It wins over the
  data copy and the live shelf and feeds pace and forecasts (`settings.start_dates`, `applyStartDates`).
- Report: "Will ich lesen" instead of "Gemerkt"/"Wunschliste und Gemerkt", "alle" instead of "all_items".

## 4.5 (December 2026)
- "Merken" and "Will ich lesen" are one list: saving a suggestion puts the book on "Will ich lesen" (an app entry,
  still a learning signal for the lanes); "Von „Will ich lesen“ nehmen" takes it off again. Books saved before move
  over once.
- Books being read now: the range of the finish date comes from a Monte Carlo of the per-book pace
  (`engine/python/reading_pace.py`) when it beats the slow/fast quarter in a calibration on past books; "Wie wird das
  berechnet?" shows the table. The overview redraws once the engine state has arrived.
- "Mehr von … bei dir" and similar author lists match the whole name, not only the last name (two different Carrolls).
- Series: one numbering per series. When two books carry the same volume number (story order vs. publication order,
  Narnia), the numbering of one source is used for all volumes.

## 4.4 (December 2026)
- Forecast until New Year's Eve as a distribution: the engine plays the remaining days through 4000 times with
  blocks of real reading days (Monte Carlo) and gives the range and the chance to reach the goal. A calibration on
  weekly points in the past checks how often each variant's 80 % range was right; the best one by interval score is
  used, the app's old range included. "Wie wird das berechnet?" shows the table.
- Book DNA, second round: Gemini rejected every request (400) because the answer format had an empty enum value;
  the report now names Gemini's reason for a 400.
- Content fingerprints: at most 300 per run, slower requests, one wait after a 429; shorter error in the report.
- Titles in other scripts (Cyrillic, Japanese …) pass the AI's title check and Hardcover matching.
- Books without an author (a friend's Goodreads live shelf) get their author from Hardcover by title (table
  `title_authors`) and then a brief and book DNA like all others.

## 4.3.1 (December 2026)
- "Du und …": audiobook share from the format chosen in the app (Buch/Hörbuch), not from the Goodreads edition.

## 4.3 (December 2026)
- Overview: new "Freund:innen" card under "Zuletzt gelesen": what the other profiles finished, started or saved in
  the last 14 days, one row per person (avatar, up to 3 covers, counts; tap to expand). Includes their live
  Goodreads shelves (official widget, checked at most hourly), not only the last export.
- Entdecken: "Du und …" compares you with each profile: shared books, taste match from both ratings, biggest
  disagreements, their favourites you haven't read, books you both want to read, figures side by side.
- Book window is now its own page (swipe/back to return): cover hero with chips, tappable stars (half stars on a
  second tap), shelf, date, who of your friends read it, your own reading, series, more by the author, book DNA;
  editing choices and places folded into "Details bearbeiten".
- First-publication year: a Goodreads year before 1950 or close to the AI year wins (Tom Sawyer 1876, not 1864);
  the engine takes the earliest year two sources agree on.
- Brand written in lowercase: captra.
- README: phone screenshot next to the desktop one.
- Demo: second profile "Anna" so the friends card and comparison can be tried.

## 4.2.5 (December 2026)
- Sync: the sync state of a browser belongs to one account. After switching accounts (e.g. own account → demo)
  the browser forgets the old entries and fetches everything again; before, it skipped the new account's entries
  (demo asked for name and Goodreads, no reading progress bars) and could send entries to the wrong account.

## 4.2.4 (December 2026)
- Refined app icon: light-grey C and open book on a blue circle, light-grey tile.

## 4.2.3 (December 2026)
- README: screenshot of the overview (demo profile) at the top.

## 4.2.2 (December 2026)
- Engine log: no more scikit-learn warnings for features without any value in a profile ("zeit_lesejahr").

## 4.2.1 (December 2026)
- Demo: start dates for the books being read and one entered reading state, so "Currently reading" shows since when
  and where you should be by now, like for a real profile.

## 4.2 (December 2026)
- Page counts of new books: the edition in the language of the title you read counts (German "Kafka am Strand":
  606 pages instead of the English 467), year and author still from the best-known edition.
- README opens with what captra is, the live demo, a data-flow diagram and the main decisions.
- Demo: has a reading goal (52), so the goal ring on the overview is filled.
- Tests are sorted by topic instead of by version (35 version files became topic files such as `works`, `series`,
  `briefs`, `engine`).
- Engine split into smaller modules: `engine/profile_books.mjs` and `engine/check_report.mjs` next to `compute.mjs`;
  `candidates.py`, `reasons.py` and `wishlist.py` next to `lanes.py`.

## 4.1.9 (December 2026)
- Book DNA: Gemini (gemini-3.8-flash) left the reading axes out of almost every answer ("a": null), so briefs were saved
  without book DNA and the demo had no suggestions. The axes and tags are now required in the answer format, and every
  brief with broken book DNA from before this fix is asked once more, however often it was asked already.
- Page counts under "Gerade lese ich" are looked up at every app start, not only when the Goodreads shelf is fetched, and
  also for books in the export without a page count (often audiobooks, e.g. "Kafka am Strand").

## 4.1.8 (December 2026)
- Page counts of new books: when the Hardcover entry has no author (German editions often have none), the author
  comes from another hit, Open Library or Google Books. A wrong author from an earlier lookup is no longer sent along
  (it made the search miss the book, so no page count showed under "Gerade lese ich").

## 4.1.7 (December 2026)
- Page counts of new books: summaries and study guides ("Kafka am Strand" by "der Querleser", 56 pages) are no longer
  taken for the book, neither their pages nor their author. Earlier results are looked up again.

## 4.1.6 (December 2026)
- Page counts of new books: among all Hardcover hits for the book (all its titles) the one with the most readers counts;
  "Kafka am Strand" had taken a German entry with 56 pages. Earlier results are looked up again.

## 4.1.5 (December 2026)
- Demo: runs at 8:37 UTC, after the free Gemini quota resets; Groq is asked for the book DNA axes with an example,
  and its answers are read in more formats. The log names which AI answered and shows a sample of unusable axes.

## 4.1.4 (December 2026)
- Books on the live shelf that are not in the export yet get a brief from the engine too, so they are stored with
  their original, English and German titles. Page counts for them are looked up with the original or English title
  first, then the German one; Hardcover hits under the English title count too (German title among the alternative
  titles, or the only hit by the author). The lookup also returns the author, and a search that finds nothing keeps
  the page count found before.

## 4.1.3 (December 2026)
- Everything in the GitHub Actions log is English: test names and engine messages (the Discord report stays German).

## 4.1.2 (December 2026)
- Tests no longer reach the internet: on GitHub, Open Library trending had added real books to the test data.

## 4.1.1 (December 2026)

### Added
- Settings: a single **Goodreads** entry (import, export back to Goodreads, live shelf, GDPR data copy),
  appearance (auto/light/dark) and language switches, and an **About** page with version and last engine run.
- Book DNA, second round (`engine/python/themes.py`): themes from a fixed list, when the story is set, narrative
  perspective and original language. Books the AI does not know are described from their Hardcover description,
  or looked up through Gemini with Google Search.
- Engine report: "What matters to you" ranks every feature by its correlation with your ratings.
- Open Library trending as a source for the book stock.

### Changed
- Overview: plan status as a pill on the goal ring, duplicate goal header and bar removed, shorter rows under
  "Currently reading" (no estimated page counts, short progress text).
- Page counts for new books come from Hardcover first, with the author sent along.
- Demo: reset every night, but computed only when the engine code changed (or weekly); no recompute button.

### Fixed
- Book DNA axes from Groq are read in every format it answers with (object, text, nested list); the engine report
  counts books that still come back without usable DNA.
- Demo: its report goes to Discord, its warnings into the run log, and the run fails when it ends without suggestions.

### Removed
- New York Times bestsellers (the NYT closed its developer APIs in December 2026).
- The "Book covers" settings entry (missing covers are searched again every 30 days anyway).

## 4.1 (December 2026)
- English interface alongside German, chosen by the browser or in the menu (`public/js/i18n.js`).
- Shorter texts throughout; series names are no longer suggested as books.

## 4.0 (December 2026)
- Renamed to **captra**, with new icon.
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
