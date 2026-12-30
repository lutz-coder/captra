// Friends: what the other profiles read, compared with you. Pure calculations, the data comes from ui/friends.js.
//
//   events()      what one person finished, started and put on "Will ich lesen" in the last days
//   bundle()      one row per person for the card "Freund:innen" on the overview (not a long feed as on Goodreads)
//   compare()     "Lesevergleich" (page Entdecken): shared books, how alike you rate, disagreements, their favourites
//   whoReadIt()   who of the others knows a book (book page)
//
// Books of two people are the same work when ui/stats/recommend.js findWork says so (same author and title core,
// also across languages via the original title).

import { DNF, READ, READING, TO_READ, isRead, titleKey } from "../data/books.js";
import { addDays, daysBetween } from "../data/dates.js";
import { formatOf } from "./formats.js";
import { pagesPerDay } from "./pace.js";
import { findWork, readByAuthor, sameAuthor } from "./recommend.js";

export const FEED_DAYS = 14;        // the card shows what happened in the last two weeks
export const COVERS_PER_ROW = 3;    // small covers per person
export const MAX_ROWS = 5;          // people on the card (the most recent first)
export const MAX_ADDED = 3;         // "gemerkt" books listed per person (someone who saves 20 books does not fill the card)

// What one person did in the last `days` days, newest first: [{ kind: "finished" | "started" | "added", date, book }]
//   books:   the person's books (export with all additions, stats/profile_books.js)
//   current: what they are reading now (with the live shelf), otherwise their books on "currently-reading"
//   live:    books seen on their Goodreads shelves by this device that are not in the export yet
//            [{ kind, date, book }] (ui/friends.js), date = the day this device first saw them
export function events(books, { current = null, live = [], today, days = FEED_DAYS } = {}) {
  const since = addDays(today, -(days - 1));
  const inWindow = (date) => Boolean(date) && date >= since && date <= today;
  const list = [];
  for (const b of books) {
    if (isRead(b) && inWindow(b.dateRead)) list.push({ kind: "finished", date: b.dateRead, book: b });
    else if (b.shelf === TO_READ && inWindow(b.dateAdded)) list.push({ kind: "added", date: b.dateAdded, book: b });
  }
  for (const b of current || books.filter((x) => x.shelf === READING)) {
    const start = b.dateStarted || b.dateAdded;
    if (inWindow(start)) list.push({ kind: "started", date: start, book: b });
  }
  // from the live shelf: only what the export does not know yet in that state. Compared by simplified title and by
  // work: the widget's title often differs ("Dune (Dune, #1)", other edition), and a book finished in the summer that
  // only now shows up on the widget must not appear as freshly finished
  const index = byAuthorAll(books);
  const has = (list_, book, test = () => true) => list_.some((b) => test(b) && titleKey(b.title) === titleKey(book.title))
    || Boolean(book.author && list_ === books && (() => { const w = findWork(book, index); return w && test(w); })());
  const known = new Set(list.map((e) => `${e.kind}|${titleKey(e.book.title)}`));
  for (const e of live) {
    if (!inWindow(e.date) || known.has(`${e.kind}|${titleKey(e.book.title)}`)) continue;
    if (e.kind === "finished" && has(books, e.book, isRead)) continue;
    if (e.kind === "added" && has(books, e.book)) continue;
    if (e.kind === "started" && has(current || [], e.book)) continue;
    list.push(e);
  }
  const order = { finished: 0, started: 1, added: 2 };
  return list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : order[a.kind] - order[b.kind]));
}

// One row per person: { profile, latest, counts: { finished, started, added }, events, moreAdded, single, books }
//   events: everything finished/started, but only the newest MAX_ADDED "gemerkt" (moreAdded: how many more)
//   single: the only event if there is exactly one finished/started book (then the row names its title)
//   books:  up to COVERS_PER_ROW books for small covers: finished first, then started, then added
// Persons without anything new are left out; the most recent comes first.
export function bundle(people) {
  const rows = [];
  for (const { profile, events: list } of people) {
    if (!list.length) continue;
    const counts = { finished: 0, started: 0, added: 0 };
    for (const e of list) counts[e.kind] += 1;
    // the count stays complete ("12 gemerkt"), only the newest MAX_ADDED are listed
    let added = 0;
    const listed = list.filter((e) => e.kind !== "added" || ++added <= MAX_ADDED);
    const shown = [...listed].sort((a, b) => rank(a) - rank(b));
    const main = list.filter((e) => e.kind !== "added");
    rows.push({
      profile, latest: list[0].date, counts, events: listed, moreAdded: counts.added - Math.min(counts.added, MAX_ADDED),
      single: main.length === 1 ? main[0] : null,
      books: shown.slice(0, COVERS_PER_ROW).map((e) => e.book),
    });
  }
  return rows.sort((a, b) => (a.latest < b.latest ? 1 : a.latest > b.latest ? -1 : 0)).slice(0, MAX_ROWS);
}
const rank = (e) => ({ finished: 0, started: 1, added: 2 })[e.kind];

// Index of a person's books for findWork (all shelves, not only read ones)
export function byAuthorAll(books) {
  const map = readByAuthor([]);
  for (const b of books) {
    const key = String(b.author || "").trim().split(/\s+/).pop().toLowerCase();
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(b);
  }
  return map;
}

// Your own entry of a book someone else has (a friend's book, a suggestion): the same work in your books, or null.
// A book opened from a friend's list should show your shelf and stars under "Bei dir".
// index: byAuthorAll(yourBooks), if already at hand
export function ownCopy(book, yourBooks, index = null) {
  if (!book || !book.author) return null;
  const mine = findWork(book, index || byAuthorAll(yourBooks || []));
  return mine && sameAuthor(mine.author, book.author) ? mine : null;
}

// Who of the others knows the book: [{ profile, book }] (their entry: shelf, stars, date)
export function whoReadIt(book, friends) {
  const result = [];
  for (const f of friends) {
    const theirs = findWork(book, f.index || byAuthorAll(f.books));
    if (theirs) result.push({ profile: f.profile, book: theirs });
  }
  const order = { [READ]: 0, [READING]: 1, [DNF]: 2, [TO_READ]: 3 };
  return result.sort((a, b) => (order[a.book.shelf] ?? 4) - (order[b.book.shelf] ?? 4));
}

export const MIN_SHARED = 3;     // below this many books rated by both, no "how alike" figure
export const DISAGREE = 2;       // a disagreement: at least this many stars apart
export const FAVOURITE = 4.5;    // their favourites: at least this many stars (whole stars on Goodreads: 5)

// "Lesevergleich": me and them, both { books }. today for the last-12-months figures,
// formats = each one's settings.formats (Buch/Hörbuch chosen in the app).
export function compare(mine, theirs, today, myFormats = {}, theirFormats = {}) {
  const theirIndex = byAuthorAll(theirs);
  const myIndex = byAuthorAll(mine);
  const pairs = [];
  for (const b of mine) {
    if (!isRead(b)) continue;
    const other = findWork(b, theirIndex);
    if (other && isRead(other)) pairs.push({ mine: b, theirs: other });
  }
  const rated = pairs.filter((p) => p.mine.rating && p.theirs.rating);
  const gaps = rated.map((p) => Math.abs(p.mine.rating - p.theirs.rating));
  const meanGap = gaps.length ? gaps.reduce((s, x) => s + x, 0) / gaps.length : null;
  // how alike: share of shared books you rated at most one star apart
  const close = gaps.filter((g) => g <= 1).length;
  const disagreements = rated.filter((p) => Math.abs(p.mine.rating - p.theirs.rating) >= DISAGREE)
    .sort((a, b) => Math.abs(b.mine.rating - b.theirs.rating) - Math.abs(a.mine.rating - a.theirs.rating));
  // their favourites you do not know (any shelf of yours counts as known: also "Will ich lesen")
  const favourites = theirs.filter((b) => isRead(b) && b.rating >= FAVOURITE && !findWork(b, myIndex))
    .sort((a, b) => (b.dateRead || "").localeCompare(a.dateRead || ""));
  // both want to read it: idea for reading together
  const together = mine.filter((b) => b.shelf === TO_READ).map((b) => ({ mine: b, theirs: findWork(b, theirIndex) }))
    .filter((p) => p.theirs && p.theirs.shelf === TO_READ);
  return {
    shared: pairs, rated: rated.length, meanGap,
    alike: rated.length >= MIN_SHARED ? Math.round((close / rated.length) * 100) : null,
    disagreements, favourites, together,
    me: figures(mine, today, myFormats), them: figures(theirs, today, theirFormats),
  };
}

// Side by side: books in the last 12 months, pages per book, average stars, pages per day, share of audiobooks
// Audiobook share: of the books with a chosen format (settings.formats); without any choice, from the
// Goodreads edition ("Binding"), which is often not the one really read.
export function figures(books, today, formats = {}) {
  const since = addDays(today, -364);
  const year = books.filter((b) => isRead(b) && b.dateRead && b.dateRead >= since && b.dateRead <= today);
  const withPages = year.filter((b) => b.pages);
  const rated = books.filter((b) => isRead(b) && b.rating);
  const chosen = year.filter((b) => formatOf(b, formats) !== "open");
  const audioShare = chosen.length
    ? chosen.filter((b) => formatOf(b, formats) === "audio").length / chosen.length
    : year.length ? year.filter((b) => /audio|hörbuch|mp3|cd/i.test(b.binding || "")).length / year.length : null;
  return {
    books: year.length,
    pages: withPages.length ? Math.round(withPages.reduce((s, b) => s + b.pages, 0) / withPages.length) : null,
    rating: rated.length ? Math.round((rated.reduce((s, b) => s + b.rating, 0) / rated.length) * 10) / 10 : null,
    perDay: year.length ? Math.round(pagesPerDay(books, 365, today) || 0) : null,
    audio: audioShare === null ? null : Math.round(audioShare * 100),
    total: books.filter(isRead).length,
  };
}

// "vor 3 Tagen" etc. for the feed (German; the interface translates)
export function agoText(date, today) {
  const days = daysBetween(date, today);
  if (days <= 0) return "heute";
  if (days === 1) return "gestern";
  return `vor ${days} Tagen`;
}

// ============================================================
// What this device saw on a friend's Goodreads shelves (ui/friends.js fetchShelves)
// ============================================================
// items: { "<kind>|<reviewId>": { kind, reviewId, title, cover, date, rating?, review?, author?, fullTitle?, gone? } }
// date = the day this device first saw the book there ("" = not fresh: seen at the first look, or older).
// The widget has no read date, so freshness comes from the order: the lists are newest first, and a book below one
// this device saw earlier was finished before that one (otherwise books read in the summer show up as "today" after
// they dropped out of a list for a moment). A new book BETWEEN two known ones was really added now, only with an
// earlier read date (entered later on Goodreads): it gets the day of the one above. One below all known ones only
// moved up because the list got longer: no date. Only the newest recentCount of the "read" list can be fresh.
// list: parseWidget() of one shelf. Changes items. → { keys, changed, rated }
export function seenShelf(items, list, { kind, custom = false, first = false, day, recentCount = 10 }) {
  const keys = [];
  let changed = false, rated = false;
  let seenAbove = null;   // the earliest day a book above was first seen ("" = at the very first look)
  let lastKnown = -1;     // position of the lowest book that was on the shelf before
  list.forEach((item, position) => {
    const old = items[`${kind}|${item.reviewId}`];
    if (old && !old.gone) lastKnown = position;
  });
  list.forEach((item, position) => {
    const key = `${kind}|${item.reviewId}`;
    keys.push(key);
    const old = items[key];
    if (old) {
      delete old.gone;   // back on the shelf after a gap: keeps its state, is not new
      if (old.date && seenAbove !== null && seenAbove < old.date) old.date = "";   // repairs wrong "fresh" days
      seenAbove = seenAbove === null ? old.date || "" : [seenAbove, old.date || ""].sort()[0];
      // stars and review may come or change later
      if (custom && (old.rating !== item.rating || old.review !== item.review)) {
        Object.assign(old, { rating: item.rating, review: item.review, author: item.author, fullTitle: item.title });
        rated = true;
      }
      return;
    }
    const recent = (!custom || position < recentCount) && (seenAbove === null || seenAbove >= day || (seenAbove !== "" && position < lastKnown));
    const date = seenAbove && seenAbove < day ? seenAbove : day;
    if (custom && item.rating != null) rated = true;
    // the very first look: no date (it may have been there for months)
    items[key] = { kind, reviewId: item.reviewId, title: item.shortTitle || item.title, cover: item.cover, date: first || !recent ? "" : date,
      ...(custom ? { rating: item.rating, review: item.review, author: item.author, fullTitle: item.title } : {}) };
    if (!first && recent) changed = true;
  });
  return { keys, changed, rated };
}

// What is no longer on the shelves (the export has it by now, it moved to another shelf, or the widget left it out
// once) is only marked, so it is not new when it comes back. Only the newest max marks are kept.
export function markGone(items, stillThere, now, max = 200) {
  for (const key of Object.keys(items)) if (!stillThere.has(key)) items[key].gone = items[key].gone || now;
  const gone = Object.entries(items).filter(([, x]) => x.gone).sort((a, b) => b[1].gone - a[1].gone);
  for (const [key] of gone.slice(max)) delete items[key];
}
