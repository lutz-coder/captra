# Changelog

All notable changes to captra (called "Lesestatistik" before 4.0). Versions follow `MAJOR.MINOR.PATCH`;
each version is one commit with a matching tag. Patch versions are folded into their minor version here.

## 4.34 (January 2027)
- **Added:** "Empfehlen" in the book window: recommend a book to people who follow you, with a sentence. They get a card on the
  overview and an entry in "Neuigkeiten"; you see there when they have read it.
- **Added:** "Empfohlen von" in the book window: a profile or anyone else, filled in by itself from a recommendation. Only you see it.
- **Added:** "Besitze ich" for books on "Will ich lesen", the row "Hast du schon zu Hause" and a sorting game for it.
- **Changed:** the world map leaves out the far north, so the countries are larger.
- **Fixed:** two different books of an author for which the AI named the same original title are looked up again.
- **Fixed (4.34.1):** the book window showed the old shelf of a book started or finished on Goodreads since, and new stars
  moved it back there.
- **Changed (4.34.1):** "Schon früher" is now the small link "Datum unbekannt" below the read date.
- **Changed (4.34.1):** gender and origin of an author come from Wikidata and are corrected there ("neu laden" fetches the
  correction); only what is missing there can be filled in.
- **Added (4.34.1):** "Empfohlen von" also takes one of your books, shown with its cover; "dein Tipp" at friends who have a
  book you recommended.
- **Fixed (4.34.1):** text typed into "Empfohlen von" was lost when the blurb arrived meanwhile; "Details bearbeiten" closed.

## 4.33 (January 2027)
- **Added:** page "Einladen" in the profile menu: everyone can invite people (at most three open links) and add a device
  to their own profile. No name is typed, new people name their profile themselves. A window tells about it once.
- **Added:** "Zugänge": who invited whom, and one button that deletes access and profile.
- **Added:** new people are offered to follow whoever invited them, and can tell where their books are ("Deine Bücher sind woanders?").
- **Added:** report: the devices everyone is logged in on, and where the passkey is kept.
- **Changed:** the welcome card has icons and tiles.
- **Fixed:** the arrow in the round buttons sits in the middle.
- **Fixed:** books the AI mixed up: titles are compared more strictly, a missing year or language is no longer a reason to
  skip, all editions are judged once more, the admin's books first.
- **Fixed:** report: editions found by both sources were counted twice.
- **Fixed (4.33.1):** the year forecast was 0 in January for profiles with a short reading history; it now uses the average
  since the first book.
- **Fixed (4.33.1):** a new profile looked as if everyone followed it; now only those who tapped "Folgen" do.
- **Added (4.33.2):** the profile page says how many of this year's books were listened to.
- **Fixed (4.33.2):** corrected books that got a translated title from Hardcover as their original are looked up again.
- **Fixed (4.33.2):** the engine lost a brief when its book was linked to another spelling afterwards.
- **Fixed (4.33.2):** the logo on the welcome card, login, invitation and in the header is drawn as designed.
- **Changed (4.33.2):** the chart "Seiten pro Tag" is now called "Wann du gelesen hast", because it counts differently from the
  table; the table shows "Seit Januar" from February on.

## 4.32 (January 2027)
- **Added:** write your own review on the book page; it wins over the one from Goodreads.
- **Added:** reviews of the people you follow on the book page and in the card "Freund:innen", long ones with "mehr".
- **Added:** likes and comments on the book someone recommends on their profile.
- **Changed:** shelves chosen in the app win over an older Goodreads shelf, so captra also works without Goodreads.
- **Changed:** the range of the year forecast includes how far past forecasts were off.
- **Changed:** books the AI did not know are asked again with their blurb.
- **Fixed:** "Gerade lese ich": "erwartet" for all books is the sum of the books and no longer grows with your entries.
- **Fixed:** next volumes were dropped when volume 1 names no series.
- **Fixed:** "Unknown Author" from Goodreads is replaced by the author the app found.
- **Fixed:** report: unknown books no longer count as never asked; the weather is asked again after a failure.
- **Fixed (4.32.1):** goal chart: the dashed forecast ends at the number in the text, inside its range; clean legend symbols.
- **Changed (4.32.1):** the year forecast stands once in the goal card; "Liest gerade" on profiles unfolds after three books.
- **Changed (4.32.1):** highlights: records (thickest, oldest, fastest, strongest month) look at the last half year, all-time ones stay 30 days.
- **Changed (4.32.1):** friends card: a review takes two quiet lines; opened, cover and heart stay at the top.
- **Changed (4.32.2):** "Bücher pro Monat": coming months show the year forecast, the monthly goal is a dotted line.
- **Added (4.32.2):** "Geschlecht": authors Wikidata does not know are listed with a direct choice.
- **Added (4.32.2):** the period can be chosen on "Sprachen", "Buch & Hörbuch" and "Geschlecht" too.
- **Fixed (4.32.2):** "(German Edition)" in the title counts as the language; other books by the author only when
  at least three agree; the sorting page asks about the rest.
- **Fixed (4.32.2):** a read book in translation was suggested as the next volume of its series.
- **Fixed (4.32.2):** report: no year forecast without a test, the right reason for dropped next volumes.
- **Added (4.32.3):** your editions are looked up by ISBN first (German National Library, then Hardcover); a book the AI
  took for another one is looked up again with its real original title. The report counts the hits per source.
- **Changed (4.32.3):** "Bücher pro Monat": books you are reading count in the month they will be finished; no goal line.
- **Changed (4.32.3):** goal page: less text, a higher chart on wide screens, the chance stands in "Wie wird das berechnet?".
- **Fixed (4.32.3):** "Wiedergelesene Bücher ohne Datum" disappears once all are checked.
- **Fixed (4.32.3):** a wrong volume number from the AI kept a read book among the next volumes.

## 4.31 (December 2026)
- **Changed:** the server gives members only their own data; of others only what profile pages and friends need.
- **Changed:** the engine computes once per night; the later schedules only step in when no run succeeded.
- **Changed:** "Wie wird das berechnet?": short formulas and tables with your own numbers.
- **Changed:** the check report starts with a short summary, errors and changes; below one compact table per topic.
- **Added:** the report shows the average of every "Lesetyp" axis for all profiles.
- **Removed:** the finished tests "Wie du auswählst" and "Leser:innen wie du".
- **Removed:** unused code, styles and translations.
- **Fixed (4.31.1):** the report no longer stops at a profile with few reading days; a broken table only drops itself.
- **Changed (4.31.1):** "Lesetyp": every axis has its own scale, measured on all profiles.

## 4.30 (December 2026)
- **Added:** a profile page for every person: reading now with progress, a recommended book (chosen, otherwise the best
  rated one read last), the "Lesetyp" from the book DNA, genres, times and places, what they want to read, whom they
  follow, and the last read books with likes and comments. A sentence of your own is optional.
- **Added:** following without a request. Only followed profiles count for the card "Freund:innen" and the lane
  "Freund:innen lieben". Profiles from before follow each other, new ones start with nobody.
- **Added:** "Profile finden" (search), the page "Gefolgt" on Discover, new followers under "Neuigkeiten" and on the overview.
- **Changed:** the page "Lesevergleich" is now "Du und …" at the bottom of a profile page.
- **Changed:** only the admin can switch to another profile as a whole, everyone else sees the profile page.
- **Changed (4.30.1):** profile page: the stars of the recommended book, the reading goal of the year with a bar, two
  highlights of the person, no oldest book; on wide screens reading now and the recommendation,
  the "Lesetyp" and the genres stand side by side.
- **Changed (4.30.1):** the overview shows at most three highlights.
- **Changed (4.30.2):** "‹" always leads to the page opened last, at the same place, with its name; "Neuigkeiten" and
  "Einstellungen" have it too.
- **Changed (4.30.2):** the round pictures of the followed profiles are only on "Gefolgt", with your own profile on top.

## 4.29 (December 2026)
- **Changed:** "Gerade lese ich": the bar over all open books is quieter, stands below the books and shows the expected
  pages and when all are finished.
- **Changed:** "Bücher pro Monat" fills its card on wide screens.
- **Changed:** publication years as bars on a compressed time axis, in the colours of the time line above.
- **Removed:** the switch year/decade/century and "Sehr alte Einzelstücke separat zeigen" (every book fits in now).
- **Fixed:** a Spotify playlist is linked by series and volume only if the series names really match.
- **Fixed:** report: a connection counts only with the 99 % range and at least 30 days on each side.

## 4.28 (December 2026)
- **Added:** in January the overview asks for the reading goal of the new year.
- **Added:** "Gerade lese ich": one bar over all open books (entered pages of all pages).
- **Added:** Settings → "Deine Bücher": all own books in one sortable table; every field can be changed, every book
  deleted and brought back. "Buch löschen" is also on the book page.
- **Added:** Settings → "Nutzung" (admin): how often each part is used, totals only, never who.
- **Added:** report: reading on public holidays, weekends and days between them, next to weather and travel.
- **Changed:** highlights show what stands out in each profile (twelve comparisons instead of three fixed ones).
- **Changed:** the tiles in "Deine Bibliothek in Zahlen" open the matching list.
- **Fixed:** friends' Goodreads books appear without that person opening captra; Goodreads is also asked at night.
- **Fixed:** "Aktualisieren" reads new Spotify playlists at once, not only after the next engine run.
- **Fixed:** the choices on the book page line up; stars on a book without a read date no longer date it today.

## 4.27 (December 2026)
- **Added:** Discover → "Geschlecht": books by women, men, non-binary authors and mixed author teams (shared pen
  names), as share, comparison table and per month. Looked up once per author on Wikidata; set by hand in the book window.

## 4.26 (December 2026)
- **Added:** Settings → Profil → "Deine Passkeys": add, name and remove passkeys for the signed-in account.
- **Added:** report section "Treffer oder Reinfall": predicts favourites (≥ 4.5 ★) and misses (≤ 3 ★) directly.
- **Changed:** lanes keep their own order; the star estimate sorts only where the time-travel test measures it
  clearly better (fully or as a tie-break).
- **Fixed:** books read under another title or edition are no longer suggested (same check as the book page).
- **Added (4.26.1):** "Neues Gerät hinzufügen": a one-time QR code and link (15 minutes) that sets up a passkey on
  another device of the same account.
- **Fixed (4.26.2):** a book that leaves "currently-reading" counts as read from that day until Goodreads shows it
  on "read" (it no longer vanishes in between); forgotten if it returns to a shelf or after 7 days.
- **Fixed (4.26.3):** a book marked read on Goodreads after an app entry (e.g. "Will ich lesen") counts as read;
  a widget title with a subtitle no longer adds a second copy of a book.

## 4.25 (December 2026)
- **Added:** report-only test "Leser:innen wie du": goodbooks-10k readers with similar ratings predict your stars.
  The ratings are cached in GitHub Actions, never stored in D1.
- **Removed:** the reading-criteria test (4.23/4.24); it did not beat the online rating.
- **Fixed:** single books whose Hardcover "series" are only their parts or issues ("2666", "Watchmen").

## 4.24 (December 2026)
- **Added:** red-flag questions (yes/no) in the criteria test, modelled as a penalty. Report only.
- **Changed:** a measured weight replaces today's only with at least 3 more hits; favourites and fame are measured on
  the first 100 suggestions.
- **Changed:** Hardcover series with at least two main volumes count even if you own only one volume.
- **Fixed:** translations sharing a number and a word are one work ("In 80 Tagen um die Welt").
- **Fixed:** authors are no longer guessed from a title alone; a Goodreads series in the title must match, and older
  lookups are repeated.

## 4.23 (December 2026)
- **Added:** report-only test "Deine Kriterien": the AI rates each read book on six personal reading criteria, and a
  time-ordered test checks whether they predict the stars.
- 4.23.1 **Docs:** README test counts, "How it was built", descriptive commit messages.

## 4.22 (December 2026)
- **Added:** measured per-profile weights (`weights.py`): 5-star favourites, saved books, classic fame and the order
  inside a lane, each used only if the time-travel check finds more liked books.
- **Added:** 90 % ranges for every lane factor; the other profiles' value orders lanes only for profiles without their
  own test (the weighted mix did not beat the own order).
- **Changed:** "Klassiker für dich" only suggests books first published at least 20 years ago.
- **Changed:** friends' books are stored in IndexedDB instead of localStorage (a large friend kept disappearing).
- **Fixed:** duplicate Goodreads editions count as one book; other editions and accent variants of read books
  ("Brontë"/"Bronte", Swedish "Bullerbyn") are no longer suggested.
- **Fixed:** "Seiten pro Tag" chart; new ESLint `no-undef` structure test.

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
