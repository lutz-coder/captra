# Changelog

All notable changes to captra (called "Lesestatistik" before 4.0). Versions follow `MAJOR.MINOR.PATCH`;
each version is one commit with a matching tag. Patch versions are folded into their minor version here.

## 4.25 (December 2026)
- New report-only test "Leser:innen wie du" (`engine/python/reader_stars.py`): readers in goodbooks-10k who rated your
  earlier books like you (at least 5 shared, centred on each reader's own average) predict the stars of the next
  book, compared with the online rating and with the mean of both, in reading order. The six million ratings stay in
  GitHub's cache (downloaded once at the pinned commit), never in D1.
- The criteria test and its red flags are gone: on 229 books neither the six criteria nor the yes/no flags beat the
  online rating (0.73 stars off), the AI judges a book's reputation rather than your reading.
- Hardcover series: a series named like your only book of it ("2666", "David Copperfield", "Watchmen") needs the AI's
  volume list, since Hardcover's count may be the parts or issues the book first came out in; such series taken by
  4.24 are dropped again.

## 4.24 (December 2026)
- Red flags in the criteria test (report only): a 1–5 scale averages a dealbreaker away, so the AI also answers three
  yes/no questions per rated book (unreflected sexual violence, women shown as objects, unreflected racism; key
  `flag:`, about 30 requests). The test treats a flag as a penalty, learned from the books before (how far flagged
  books fell below the online estimate), not as one more number in a sum, and checks the flags against your
  reviews (critical tone or criticism in flagged vs other books). The report lists flagged books to read against.
- Measured weights: a variant replaces today's only with at least 3 more hits in the check half, and favourites and
  classic fame are counted on the first 100 suggestions instead of 30 (one hit was noise).
- Series from Hardcover: a book whose series you own only one volume of counts as a series when Hardcover lists at
  least two main volumes (`primary_books_count`, table `hc_series_size`); single novels with a series entry stay out.
- Two translations with the same number and a shared word are one work ("In 80 Tagen um die Welt" and "Reise um
  die Erde in 80 Tagen"), so a friend's copy is found as yours.
- No author guessed from a title alone: a Goodreads title naming its series ("Himmel und Hölle (Noughts & Crosses,
  #1)") takes the series' author from Hardcover, same-title books by different people give none, and the author
  Goodreads names beats any lookup. Older lookups (app results, `title_authors`, `book_lookup`) are asked again.

## 4.23 (December 2026)
- New report-only test "Deine Kriterien" (`engine/python/criteria.py`): what decides between 3.5 and 5 stars is rarely
  in the book DNA, so the AI rates each book on six reading criteria, from bad (1) to good (5): pull ("Sog"),
  characters with depth and development, substance beyond suspense, whether it takes you further, its stance, and
  whether it has a voice of its own. First the rated books of the largest profile, 200 a night, Gemini only; the
  answers belong to the book (table `choice_test`, key `crit:`), so other profiles can use them later.
- The test predicts the stars in reading order, each time learned only from the books before: from the online rating
  alone (today's estimate), from the online rating plus the criteria and from the criteria alone. The report shows
  the error, the rank correlation, the weight of each criterion and a few books to check the ratings against. Only if
  the criteria clearly win will the stock get them and the suggestions use them.
- 4.23.1: README: current test counts, a section on how the app was built (Claude Code as coding agent), and
  descriptive commit messages from now on ("captra X.Y.Z: what changed").

## 4.22 (December 2026)
- The order of the lanes no longer rests on your own time-travel test alone. Every lane gets three numbers
  (`engine/python/lane_mix.py`): your own value with a 90 % range from its number of hits, the value of the other
  profiles (each counts the same, you never count in your own group) and a weighted value: the surer your own test
  (many hits, a narrow range), the more it counts. A lane with one or two hits no longer jumps between 0× and 10×,
  and profiles without their own test get a sensible order from the others instead of "noch nicht gemessen".
- Half a hit in front of every count: 0 of 30 means "seen too little", not "useless".
- All time-travel tests run first, then the lanes of every profile; no extra database queries.
- The report shows the three numbers per lane and a check: the first half of the cut-off dates orders the lanes
  (own, others, weighted), the second half shows which order was right (rank correlation). If the weighted order
  does not win, the group part goes out again.
- "Wie wird das berechnet?" shows your own value with its range, the others' value and how much yours counts.
- 4.22.1: how different profiles really are is measured over all lanes and profiles together instead of being
  assumed (at least ±35 %). The first real run showed profiles differ about twice as much: the others pulled a lane
  that never worked for one profile (0 of its suggestions liked) up to 6×, and the weighted order was clearly worse
  than the profile's own (check 0.40 against 0.74). The report shows the measured difference.
- 4.22.2: the lanes are ordered by the profile's own time-travel test again; the other profiles' value orders them
  only for profiles without a test of their own. On three real profiles the weighted order was no better than the own
  one (0.75 against 0.74, 0.50 against 0.48) and clearly worse for one (0.58 against 0.74): people read too
  differently. The 90 % ranges stay, and the report keeps the check, should the group help one day with more profiles.
- 4.22.2: work keys that differ only in accents or Unicode form are one work ("Wuthering Heights" by "Brontë" and
  by "Bronte"): a book you had read was suggested again, even with the same title. The keys themselves stay (book
  DNA, briefs and buttons hang on them); the report counts the new connections.
- 4.22.3: friends' books are kept in the browser's IndexedDB instead of localStorage (`ui/device_db.js`). The
  localStorage space (about 5 MB) filled up, and the largest copy, a friend with over 1,000 books, was cleared first:
  that friend kept vanishing from the friends card and "Lesevergleich". Old copies move over once.
- 4.22.3: two Goodreads editions of the same book count as one book in the app (`data/editions.js`): read with date
  and stars next to read without anything, or read next to "Want to Read". The read one with a date stays, stars or a
  review missing there come from the other edition. Two read editions with two read dates stay two readings.
- 4.22.3: no suggestion for another edition of a book you read: the same volume of the same series in another
  language ("Alla vi barn i Bullerbyn" after "Wir Kinder aus Bullerbü"), or the same German or English title by the
  same author.
- 4.22.4: measured weights per profile (`engine/python/weights.py`), all chosen the same way: the first half of the
  time-travel cut-off dates picks a variant, the second half checks it against today's rule, and it is used only if it
  finds more books you later read and liked. Measured are how much a 5-star favourite counts against a 4-star one
  (1, 1.5, 2 or 3 times), whether saved books count as favourites (not, half, fully; a book already saved on the
  cut-off date is no hit, it stands on "Will ich lesen"), how much fame counts for classics (40, 60 or 80 %), and the
  order inside a lane: by the lane's own rule or by the star estimate (liked books among the first six). The report
  and "Wie wird das berechnet?" show the result.
- 4.22.4: "Klassiker für dich" only suggests books first published at least 20 years ago, also from the classic stock
  topics ("Moderne Klassiker seit 1990" brought books from 2018).
- 4.22.4: "Seiten pro Tag" works again (a renamed title helper was still called by its old name). A new structure test
  runs ESLint's `no-undef` over the app, the server and the engine, so a name that is used but never defined or
  imported fails the tests instead of showing an error card.

## 4.21 (December 2026)
- New lane "Leser:innen mochten auch" from goodbooks-10k (six million ratings of the 10,000 most rated Goodreads
  books until 2017, CC BY-SA 4.0): books that the readers of your 4- and 5-star books also gave 4 or 5 stars, five
  stars counting double, with the reason "Wer „…“ mochte, mochte es oft auch". The neighbours are computed once by
  hand (Actions → "goodbooks", `engine/python/goodbooks.py`): 20 per book, at least 15 shared readers, very popular
  books damped (otherwise Harry Potter was next to everything), books by the same author and in other languages left
  out. One row per book in the table `goodbooks`; the ratings themselves never reach D1. Your books are found by every
  title they have (shelved, original, English), so "Der kleine Prinz" finds "The Little Prince".
- The lane has its own time-travel test (`time_travel.py`, only books read before the cut-off day count), so it is
  ordered among the other lanes by how well it actually hit.
- The stock grows from it: every night up to 40 neighbours of liked books and 20 of the most rated books of the data
  set (`server/goodbooks.js`, sources "Vorrat: Leser:innen mochten auch (goodbooks)" and "Vorrat: Viel gelesen
  (goodbooks)"); they get brief, book DNA and Hardcover like every stock book.
- German titles are checked at the German National Library (DNB, SRU catalogue, `engine/python/dnb.py`, about 120
  works per night): a German title the AI named is shown only when the DNB has a German edition with that title
  and author; otherwise the app shows the original or English title. Found editions keep ISBN, publisher and year
  (table `dnb_titles`); titles not found are checked again after 60 days.
- Weather, daylight and places, as a measurement in the report only: when the app opens, the city of the request is
  saved per profile and day (`server/day_places.js`; city, country, coordinates rounded to 0.1° and the network's
  number, never the IP address; deleted with the profile). The engine fetches the weather of every reading day from
  Open-Meteo's archive (table `weather_months`, one row per place and month) and compares pages per day on rainy,
  sunny and warmer days, on travel days (more than 50 km from home) and in the home network, each day against its
  own month, with a 90 % range from resampled weeks (`engine/python/weather.py`). Days before places were recorded
  count at home. Nothing is shown in the app until an effect is real.
- "Wie wird das berechnet?" explains the new lane and the series rule of 4.20; "So funktioniert captra" says what
  is stored about places.
- 4.21.1: the DNB search leaves out the characters its search language reads as wildcards or syntax (`?`, `*`,
  quotes, brackets …). "Ist das ein Mensch?" was not found because the question mark stood for any one letter;
  German titles not found before this fix are checked again once.
- 4.21.2: the DNB search asks for every title word and the author's last name instead of the exact phrase. The
  catalogue's phrase search found nothing for titles such as "Mein Name ist Rot", although the edition is there;
  word by word it is found. The cover search at the DNB works the same way. German titles not found before this fix
  are checked again once.
- 4.21.3: the time-travel test also runs for profiles whose books have no online rating. Until now every book needed
  at least 10 ratings at Hardcover, which kept profiles with many German or small-press books out entirely; now only
  the online methods skip such books. When the test cannot run yet, the report says how many read books with a read
  date and book DNA are there and how many it needs (80).
- 4.21.3: "Inhalt ähnlich" is compared with chance among the books it can judge. Content fingerprints exist for all
  your own books but only for part of the stock, so the method mostly saw books you read later and looked far better
  than it is (12.5× chance); the report marks that column.
- 4.21.3: one edition per series volume in the lanes: "Reihe weiterlesen" showed Bullerbü twice, in German and as the
  Swedish original "Mera om oss barn i Bullerbyn". The edition in the language of the volume you read wins.
- 4.21.4: the weather measurement starts on the first day with a place; days before it are left out instead of
  counting as at home. A day without a record after that keeps the last known place. Home is decided by real records
  only, so days entered by hand (without a network number, e.g. a stay abroad added afterwards) never become home and
  never count for the home network.

## 4.20 (December 2026)
- "Reihe weiterlesen" finds the series the book DNA names. The next volumes were looked for before the book DNA was
  read, so only series with a volume number in the Goodreads title counted; series like Pippi Långstrump or A Court
  of Thorns and Roses never got a next volume. The engine now reads the stored book DNA first (read only, no AI).
- New rule for "Reihe weiterlesen": the volumes read and rated in the series average at least 3.5 stars (one weak
  volume in between no longer ends a series), the last volume read has more than 2 stars, and it was read within
  the last year (was half a year). Liked series come first, among equal ones the ones read more recently. Only real
  series count, i.e. those with a known number of volumes: a book DNA guess that puts two books of one author into a
  series ("The Midnight Train" as volume 2 of "The Midnight Library") is no longer suggested.
- All volumes of every real series a person reads go into the stock (`server/series_stock.js`, source "Vorrat:
  Reihen", 40 new volumes per night, original titles first). They get a brief, book DNA and Hardcover data like
  every stock book, so the next volume is ready before a person gets there.
- The report says why a series gets no next volume (number of volumes unknown, title of the volume unknown, already
  on "Will ich lesen", loose collection) and why a found next volume is not suggested (average, last volume, too
  long ago, not a confirmed series).
- "Will ich lesen": the arrow and "Mehr" open a page of rows like Vorschläge, "Alle" first, then one row per reason;
  each row's arrow or "Mehr" opens all of its books, and back returns to the rows. Replaces the group buttons.
- Spotify: a playlist the engine could not match yet (the book was put on "Lese ich" after the last run) is matched
  in the app right away, with the engine's rules, so its progress counts at once instead of the next morning.
- Goodreads edition with another title ("Tagebuch" on the shelf, "Das Tagebuch der Anne Frank" in the export): the
  page count of the shelved edition counts while reading and once finished, and the stars from the Goodreads widget
  reach the book (they only matched by title before, so the finished book stayed without stars).
- 4.20.1: the Spotify match in the app runs only when the playlists or the books change (it ran on every progress
  lookup), and the search for stars under another title only looks at widget items no book has by title.
- 4.20.2: fix for 4.20, where the app stopped at the loading screen (a name declared twice in `ui/pages/lists.js`).
  A new test checks the syntax of every JavaScript file, also the browser-only ones no other test imports.
- 4.20.3: the cover search checks the author in answers from Google Books and Apple (a title-only match had
  given a Narnia volume the cover of a history book); covers from those sources found before are searched again
  once. Spotify playlists also match a book by series and volume number (another translation of the same volume)
  or by its original title. A series named after its first volume ("Pippi Långstrump", "Fourth Wing") no longer
  counts that volume as an omnibus of all volumes (it had marked such series as finished after the first book).
- 4.20.4: the volumes of a series (number and titles) come from Hardcover first (`server/hardcover_series.js`,
  searched with the series' original name and author, a few series per run); the AI's list stays as the fallback and
  still decides whether something is a real series. The AI's German title of a volume is kept only where it belongs
  to the same book; the report names where Hardcover and the AI disagree. A series Hardcover names for a single book
  of yours counts once a volume list confirms it. The stock also takes the most read Hardcover books of all time, a
  page per night.

## 4.19 (December 2026)
- "Will ich lesen" on Vorschläge is split into groups by reason, the same reasons as the lanes: continue a series,
  friends love, more by authors you like, new releases, classics, fits you, more. Each group keeps the order by
  estimated stars; the groups follow the order in which the lanes hit best for the person. Vorschläge keeps a single
  row of 10 covers; its "Mehr" opens the whole list with the groups as buttons on top ("Alle" first), so the page
  stays short. The engine assigns the groups (`engine/python/wishlist.py` `stack_group`); the app only splits the
  list (`public/js/stats/stack_groups.js`).
- "Wie wird das berechnet?" at the bottom of Vorschläge, collapsed like the other explanations: the rule of every
  lane, the star estimate, the buttons, the time-travel order and the wish-list groups as short formulas, followed by
  the person's own numbers from the last engine run (deviation from the online rating, average, candidates, factor
  per lane; `engine/python/reasons.py` `estimator`, `public/js/stats/rec_formulas.js`).
- "Auf deinen Spotify-Playlists" gets the arrow and "Mehr" like every lane: a page with all of them, in the same
  order (estimated stars), each linked to its playlist.
- "Reihe weiterlesen" finds the next volume itself (`engine/next_volumes.mjs`): every series a person has read a
  volume of gets its next volume as a candidate, taken from the volume lists of the series view (`series_volumes`),
  with a brief, book DNA and Hardcover like the person's own books. Before, only later volumes that happened to be
  in the pool or the stock could be suggested. The rules stay: only when the volume before was liked and read in
  the last half year, or the new volume is recent. Finished series, volumes already on "Will ich lesen" and names
  that bundle an author's books without an order of volumes ("…verse", "universe") are left out.
- Choice test (report only): runs for every profile with at least 40 dated, rated books instead of only the largest,
  over the last 150 books (fine themes for at most 300 books per night). New: stars from similar books (the 8 closest
  earlier books by fine themes, by book DNA axes and both, against the plain average), to see whether fine themes
  help the estimate. "5★ against 1★" and the review comparison collect up to 250 books.
- Hardening after a review of login, permissions and migrations: `server/migrations.js` can now add columns to
  existing tables (`COLUMN_ADDS`; `schema.sql` only creates missing tables) and reports old and new table both holding
  data as a warning on the deploy run instead of skipping silently; `DEV_NO_LOGIN` only works on localhost
  (`devNoLogin` in `server/permissions.js`), so it does nothing should it ever reach Cloudflare; members wait 30
  minutes between "Jetzt neu berechnen" runs and cannot start one while a run is going (`memberPause` in
  `server/engine_start.js`), the admin always can.
- "Reihe weiterlesen" now keeps next volumes the engine found: the book DNA gives every volume of a series the same
  axes, so the check against works already read (`sameWorkByDna`) mistook the next volume for the one before; the
  volume number from the series list now counts as well. The engine report lists every next volume with the reason
  it is shown or left out (already read, on the wish list, volume before read over half a year ago, liked less, …).
- Pull to refresh on the phone shows one loading circle (next to the profile picture) instead of two.
- On the computer the whole page scrolls instead of an inner area, with the top bar kept in place, so full-page
  screenshots of the browser work. The phone layout is unchanged.
- The engine keeps the free D1 day limit (5 million rows read, for the app and the engine together) from running
  out: it uses the account only up to 90 %. Before a run, `engine/gate.mjs` asks Cloudflare's analytics how many rows
  were read today and does not start at 90 %; during the run every D1 query of the engine (JavaScript and Python)
  adds the rows it read to one counter, and the run stops cleanly at the line, keeping what it finished
  (`engine/read_budget.mjs`, `engine/python/connection.py`). The report says how much was read. The demo workflow
  checks the same limit.
- After a deploy the engine only computes when the push changed the code it runs (engine, server, stats and data
  modules) or the last run is more than 3 hours old; a push that only changes the app's look no longer starts a
  full run.
- Migrations: a JSON rename that finds nothing left is marked done (`migrations_done`) and skipped from then on,
  instead of reading every row of its table on every deploy and engine run.
- Fewer rows read, found with Cloudflare's query statistics: an index on `book_briefs.work` (the engine looks up
  briefs by work; each such query read the whole table), and the catalog counts what an insert added from the
  insert itself instead of counting the whole catalog before and after.
- A Python test that should run without a database no longer reaches the real one when the workflow has its
  credentials set (it failed the deploy while the day limit was used up).
- More tests found with a mutation test (Stryker, not part of the repo): routes for admin, demo and members, editing
  profiles, the shared list of profiles, invites, the demo password, closed login paths, the secret length and
  renamed JSON fields in migrations.

## 4.18 (December 2026)
- New profiles without any import are usable right away: Vorschläge works without books (search to add the first
  ones, lanes), and Übersicht and Vorschläge show a "Willkommen bei captra" card with the three ways in (search and
  add, Goodreads export, Reado file). An empty profile opens on Vorschläge.
- Start suggestions: every engine run also stores lanes for a profile without books (`rec_lanes` row `_start`):
  the other profiles' 4–5 star books, new and popular books, and well-known classics, ranked by fame. A profile the
  engine has not computed yet gets them from `/api/engine_state` until its own first run.
- The engine also computes profiles that never uploaded a file (taken from the profile list), so empty and app-only
  profiles get their own lanes. Without own books only the friends, new and classics lanes run.
- A classic's reason no longer ends in a stray comma when no favourite is similar.
- The note "Titel und Spotify auf Deutsch/Englisch (Filter)" under the lanes is gone.
- On Vorschläge the search stays at the very top, the welcome card sits below it (4.18.1).
- Fix: a book finished on Goodreads left "Gerade lese ich" but did not appear under "Gelesen" (4.18.2). Goodreads
  caches the Custom Widget of the shelf "read" per `widget_id`, so the app kept getting an outdated list; every load
  now uses its own `widget_id`. As a safety net, a book the Goodreads updates report as finished (or reviewed/rated
  once it left "currently-reading") counts as read from that day (`settings.gr_finished`), in the app and in the
  engine, until the widget or the export lists it. Stars and review follow as soon as the widget shows them.
- README: "Where the data comes from" describes the safety net for finished books (4.18.3).
- `npm run bump X.Y.Z` (`scripts/version.mjs`) sets the version in `sw.js`, `version.js`, `package.json` and
  `package-lock.json` and writes the service worker's JS/CSS list from the files, so neither is kept by hand.
  `package.json` had stayed at 4.0.0; a test now checks that all versions agree and that the list is complete (4.18.4).
- Fix: an edition whose title leaves out the author's name was not recognised as the same book ("Tagebuch" vs.
  "Das Tagebuch der Anne Frank"), so it showed up twice (4.18.5). For books by the same author, titles are now also
  compared without the author's name and articles, when one of them contains the name (`recommend.js`
  `titleWithoutAuthor`). Used by the live shelf (currently reading and finished), known-book checks (suggestions,
  wish list, friends) and the engine's work groups (`linkTitlesWithoutAuthor`). Checked on all stored books: no
  false matches.

## 4.17 (December 2026)
- Wishes: "Wunsch senden" in the profile menu opens a small window for change wishes and bug reports. Each wish is
  stored with the page it came from and the app version (`wishes` table, `/api/wishes`) and posted to a Discord
  channel when `DISCORD_WEBHOOK_WUENSCHE` is set (mentions disabled). Settings → Wünsche lists them: the admin sees
  all and ticks them off, everyone else sees their own. At most 10 per person and day; not in the demo.
- "So funktioniert captra" is more visual: one card with an icon per area, and on top "captra als App" with the
  home-screen steps for iPhone/iPad, Android and computers (the current device first). Where the browser offers its
  own install dialog, a button opens it. "captra als App" sits below the cards (4.17.1).
- Spotify audiobooks (4.17.1): a playlist counts as an audiobook also with few long chapters (8+ minutes on average,
  stored per album as `trackMs`) or when its album name says so ("Ungekürzte Lesung", "Hörbuch", "Audiobook"); a
  radio play ("Hörspiel") never counts as the book. Before, only an album with 30+ tracks did.
- Vorschläge (4.17.1): every book a lane shows is checked on Spotify (before only the first 8 of 15), with the German
  and the English title; the album's language comes from its name or from the title it matched. Author suffixes
  ("Jr.") no longer break the match. The filter has two new parts: "Sprache" (all, German, English) shows titles,
  covers and the Spotify mark in that language, "Hörbuch" shows only books free on Spotify.
- A test no longer looks like a URL check to CodeQL (4.17.1).

## 4.16 (December 2026)
- Import from Reado: a profile can read its books from the Reado data file (JSON) instead of a Goodreads export
  (Settings → Reado, or in the first setup). Books, shelves, ratings, read dates, pages and format come from the
  library; start and end dates from the reading journal, whose "complete" day wins over `finishedOn` (often the day
  of entry). Only real progress entries count; a backlog entered in one go (10+ books "finished" on their entry
  day, outside the journal) counts as read without a date. Missing page counts are looked up on import, so the page
  statistics include them. Account data in the file is never read or stored.
- "Buch & Hörbuch" starts with the format entered in Reado and can still be changed per book; Goodreads books stay
  open until you choose (their edition is often wrong).
- Settings: "So funktioniert captra", a short guide to the app next to "Über die App".

## 4.15 (December 2026)
- Report-only test on how books are picked (`engine/python/choice_test.py`, after studies on reading choice), for
  the largest profile and a small sample (last 60 read books), answers kept in D1 (`choice_test`) so every book is
  asked once: fine themes in free words with angle and tone (embeddings), a phase test (axes, fixed themes, fine
  themes, axes + fine themes), the spread of Hardcover ratings against your stars, and "5★ against 1★" summaries
  from Hardcover reviews for a few polarising books. Which AI may do which task is fixed (`AI_FOR`); `ai.ask_all`
  takes `providers`. Only with `ENGINE_CHOICE_TEST=1` (nightly engine, not the demo).
- 4.15.1: sync between devices when the browser storage is full. A write that does not fit first removes copies by
  priority (other profiles' book copies and device caches, then sync base copies, then the own book copy; settings
  never, `data/storage_room.js`) instead of failing silently; a change that still does not fit is shown in the
  settings, and a server state that did not fit is fetched again. Device caches of server answers (book DNA, facts,
  places, series volumes, review notes) are no longer synced. A visible window fetches when clicked and every
  5 minutes; changes sent while the app closes use `keepalive`, a merge in the background is sent right away.
- 4.15.2: reading-choice test: fine themes are saved right away and embedded later (one wait after a 429, newest
  books first, short errors); the spread is checked in the star estimate itself (learned only from earlier books,
  with and without spread); "5★ against 1★" for the last 100 books with a spread (40 new per night, kept in D1),
  sorted into the aspects of your own reviews (figures, language, pace …) and compared with what you praise and
  criticise yourself. The engine passes each book's review aspects to Python (`review_notes`).

## 4.14 (December 2026)
- Goodreads "Updates" widget, read by the server and remembered: start days, read days and reading progress from
  your Goodreads updates; Goodreads likes between captra people become captra likes.
- Live shelves "did-not-finish", "to-read" and "favorites" (favorites are a taste signal for the engine).
- A profile works with only a Goodreads link: the newest 100 read books come from the widget, until an export arrives.
- The app opens right away from the copy on the device, with a small loading sign instead of a loading screen.
- 4.14.1: no personal names in the code (test profiles are `person-1` …), credit from the setting `APP_CREDIT`,
  shorter changelog and README, license. 4.14.2: the repository is public, so the engine runs after every deploy
  again (the demo stays weekly). 4.14.3: HTML from Goodreads and Google Books is turned into text in one shared
  place (`data/text.js`) that also handles nested tags and double-escaped entities (CodeQL findings).
  4.14.4: "Aktualisieren" reads Spotify again (sorting the playlists took far too long on Cloudflare), shows a
  loading sign and a failed Spotify read in the settings; the Spotify percentage only rises and is kept in the
  settings, even after the playlist is deleted; profile menu Aktualisieren · Neuigkeiten · Profil wechseln ·
  Einstellungen, "Neues Profil anlegen" and "Abmelden" at the end of the settings; the playlist choice is folded
  away under "Details bearbeiten"; "Du und …" is now "Lesevergleich"; SECURITY.md.
  4.14.5: an unknown start or read date says "unbekannt" / "ohne Datum" instead of Safari's grey "today".
  4.14.6: "Aktualisieren" only reads the progress of playlists the engine matched to books you are reading (no
  matching, no new playlists) and redraws afterwards; the progress field starts at the last state including
  Spotify; a Spotify value takes over from your entry only when it is higher.
  4.14.7: the list of profiles syncs row by row, so a device with an old list no longer overwrites a profile set
  up on another device; a lost own profile row comes back at login (instead of the first setup); joining with an
  invite withdraws the other open invites for the same name.

## 4.13 (December 2026)
- Audiobook progress from Spotify: an audiobook saved as your own playlist, with heard chapters deleted, shows how far
  you are. Matching by title and author, "Aktualisieren" reads the books you are reading right away, audiobooks on
  your playlists show up under Vorschläge, sorted by how well they fit you.
- Sync between devices merges per field instead of overwriting whole values.
- The engine runs only at night or by hand, the demo once a week (GitHub Actions minutes).

## 4.12 (December 2026)
- "Gerade lese ich": your entered progress is where you are, and the forecast learns how fast this book goes.
- Series: omnibus editions count as all their volumes; Hardcover's volume numbers win over the AI's.
- New logo with a dark variant for the browser tab.

## 4.11 (December 2026)
- Translations count as one book between people ("In 80 Tagen um die Welt" = "Reise um die Welt in 80 Tagen").

## 4.10 (December 2026)
- The Goodreads widgets are a source of each person's book data on the server, next to the export and the data copy.

## 4.9 (December 2026)
- "Erschienen": a time line "Wie alt waren deine Bücher beim Lesen?" instead of a scatter chart.

## 4.8 (December 2026)
- Likes and comments on what the others read, and "Neuigkeiten" with a dot on the profile picture.
- New book stock source: the most read new books on Hardcover.

## 4.7 (December 2026)
- Year forecast with the books you are reading; entered progress counts as "at least".
- Classics lane: well-known classics that fit you first.

## 4.6 (December 2026)
- Stars and reviews live from Goodreads (official Custom Widget), also for friends.
- Titles in the language you read a book in; "Angefangen am" on the book page.
- The star estimate uses the model that sorts your books best.

## 4.5 (December 2026)
- "Merken" and "Will ich lesen" are one list; finish dates of open books from a Monte Carlo of your pace per book.

## 4.4 (December 2026)
- Forecast until New Year's Eve as a calibrated distribution (Monte Carlo with blocks of real reading days).

## 4.3 (December 2026)
- Friends card on the overview, "Du und …" comparison, the book window as its own page; brand in lowercase.

## 4.2 (December 2026)
- Page counts from the edition in your language; README with data flow and decisions; tests sorted by topic.
- Sync state belongs to one account (switching to the demo and back no longer mixes data).

## 4.1 (December 2026)
- English interface next to German.
- One "Goodreads" entry in the settings; Open Library trending as a book source; book DNA second round (themes).
- Tests never reach the internet; everything in the Actions log is English.

## 4.0 (December 2026)
- Renamed to **captra**, with a new icon.
- Sign-in with passkeys (Better Auth), invite-only accounts, roles checked on the server.
- Password-protected demo with its own database.
- Deployment and nightly engine through GitHub Actions; reports and errors go to Discord.
- Code, comments and documentation in English.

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
