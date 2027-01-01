// Live shelf: what you are reading and what you just finished, straight from Goodreads.
//
// Goodreads offers an official widget for every shelf ("Grid Widget") to show your
// books on your own web page. The app embeds this widget in the browser
// (js/ui/goodreads_widget.js) and gets a piece of HTML with title, cover and the number
// of your Goodreads entry. Here this HTML is read and matched with the export.
// The grid widget knows neither author nor page count. Those still come from the export.
// For the shelf "read" the app uses the "Custom Widget" (since 4.6): it also has author, your stars and your review.

import { decodeEntities, htmlToText } from "../data/text.js";
import { DNF, READ, READING, TO_READ, isRead, makeBook, shortTitle, titleKey } from "../data/books.js";
import { addDays } from "../data/dates.js";
import { sameAuthor, sameTitleWithoutAuthor } from "./recommend.js";

export const NEW_PREFIX = "gr-review-";   // Book Id for books that exist only in the widget

const ITEM = /<a[^>]*\btitle="([^"]*)"[^>]*href="[^"]*\/review\/show\/(\d+)[^"]*"[^>]*>\s*<img[^>]*\balt="([^"]*)"[^>]*\bsrc="([^"]*)"/gi;

// Books from the widget's HTML, in Goodreads' order: [{ title, shortTitle, reviewId, cover }]
// The "Custom Widget" (since 4.6 for the shelf "read") also has stars and the review: then rating and review too.
export function parseWidget(html) {
  const text = html || "";
  if (text.includes("gr_custom_each_container")) return parseCustom(text);
  const items = [];
  const seen = new Set();
  for (const m of text.matchAll(ITEM)) {
    if (seen.has(m[2])) continue;
    seen.add(m[2]);
    const title = decodeEntities(m[1]).trim();
    items.push({ title, shortTitle: decodeEntities(m[3]).trim() || title, reviewId: m[2], cover: decodeEntities(m[4]) });
  }
  return items;
}

// Stars as Goodreads draws them: five small pictures, full ("active"), empty ("inactive") or partly filled
// ("25pct", "50pct", "75pct"). No stars given = five empty ones → null.
export function starsOf(block) {
  let stars = 0;
  let pictures = 0;
  for (const m of block.matchAll(/gr_flat_red_star_(active|inactive|(\d+)pct)\.png/g)) {
    pictures += 1;
    stars += m[1] === "active" ? 1 : m[2] ? Number(m[2]) / 100 : 0;
  }
  return pictures && stars > 0 ? Math.round(stars * 4) / 4 : null;
}

// One block per book: <div class="gr_custom_each_container_…"> with cover link, stars, title, author, review
function parseCustom(html) {
  const items = [];
  const seen = new Set();
  for (const block of html.split(/<div class="gr_custom_each_container_[^"]*">/).slice(1)) {
    const m = new RegExp(ITEM.source, "i").exec(block);
    if (!m || seen.has(m[2])) continue;
    seen.add(m[2]);
    const title = decodeEntities(m[1]).trim();
    const author = /gr_custom_author_[^"]*">[\s\S]*?<a[^>]*>([^<]*)<\/a>/.exec(block);
    const review = /gr_custom_review_[^"]*">([\s\S]*?)<\/div>/.exec(block);
    items.push({
      title, shortTitle: decodeEntities(m[3]).trim() || title, reviewId: m[2], cover: decodeEntities(m[4]),
      author: author ? decodeEntities(author[1]).trim() : "",
      rating: starsOf(block),
      review: review ? htmlToText(review[1]).trim() : "",
    });
  }
  return items;
}

// Stars and review from the live shelf "read" are newer than the export: they win (your app entries still win
// over both, stats/app_books.js). Matched by title like finished(). Returns the books (changed ones are copies).
//   info: { titleKey: { author } } from the lookup: an edition with another title ("Tagebuch" for "Das Tagebuch der
//   Anne Frank") is found by author like in finished(); without it the stars of a finished book stayed empty
export function withLiveRatings(books, readItems, info = {}) {
  const live = new Map();
  const rated = [];
  for (const item of readItems || []) {
    if (item.rating == null && !item.review) continue;
    rated.push(item);
    for (const key of [titleKey(item.title), titleKey(item.shortTitle)]) if (!live.has(key)) live.set(key, item);
  }
  if (!live.size) return books;
  // only items no book has by title (rarely more than one or two): checking every book against every item is slow
  const titles = new Set(books.map((b) => titleKey(b.title)));
  const loose = rated.filter((item) => !titles.has(titleKey(item.title)) && !titles.has(titleKey(item.shortTitle)));
  const otherTitle = (b) => loose.find((item) => sameBookOtherTitle([b], item.title, authorOf(item, info)).length);
  return books.map((b) => {
    if (!isRead(b)) return b;
    const item = live.get(titleKey(b.title)) || otherTitle(b);
    if (!item) return b;
    if (b.fromApp) return b.appReview || b.review || !item.review ? b : { ...b, review: item.review };   // your entry in the app wins
    const rating = item.rating ?? b.rating;
    const review = item.review || b.review || "";
    return rating === b.rating && review === (b.review || "") ? b : { ...b, rating, review, ratingLive: true };
  });
}

// A friend's newest stars and reviews: [{ reviewId, title, shortTitle, rating, review, author }]
//   seen: what this device saw on their shelves (ui/friends.js) { fetched, items: { key: { kind, reviewId, rating, … } } }
//   live: their stored live shelf (ui/live.js, when someone opened their profile) { fetched, read: [...] }
// Both come from the same Goodreads widget; the newer look wins, the older one only adds books the newer lacks.
// Entries without stars (seen before 4.6) are left out.
export function newestRated(seen, live) {
  const own = Object.values((seen && seen.items) || {}).filter((x) => x.kind === "finished" && "rating" in x)
    .map((x) => ({ reviewId: x.reviewId, title: x.fullTitle || x.title, shortTitle: x.title, rating: x.rating, review: x.review, author: x.author }));
  const stored = ((live && live.read) || []).filter((x) => "rating" in x || x.review);
  const [newer, older] = ((live && live.fetched) || 0) > ((seen && seen.fetched) || 0) ? [stored, own] : [own, stored];
  const ids = new Set(newer.map((x) => x.reviewId));
  return [...newer, ...older.filter((x) => !ids.has(x.reviewId))];
}

// Books by the same author whose title is the same once the author's name is left out: the widget shows the edition
// you shelved ("Tagebuch"), the export may have another one ("Das Tagebuch der Anne Frank"). The widget has no
// author, it comes from the lookup (info) or the updates feed.
// The widget also often has the subtitle the export leaves out ("Der Junge muss an die frische Luft: Meine Kindheit
// und ich"): the title before the colon counts too, again only for the same author.
function sameBookOtherTitle(books, title, author) {
  if (!author) return [];
  const main = (t) => titleKey(String(t || "").split(/:\s/)[0]);
  return books.filter((b) => sameAuthor(b.author, author)
    && (sameTitleWithoutAuthor(b.title, title, author) || main(b.title) === main(title)));
}
// The author Goodreads gives (updates feed) beats the one looked up by title. A lookup from before version 9 of
// the app's results (ui/live.js) guessed it from the title alone ("Himmel und Hölle" → Alice Munro): not used.
export const INFO_TRUSTED = 9;
export function lookedUpAuthor(entry) {
  return entry && !(typeof entry.v === "number" && entry.v < INFO_TRUSTED) ? entry.author || "" : "";
}
const authorOf = (item, info) => item.author || lookedUpAuthor(info[titleKey(item.title)]);

// Matches the live shelf with the export.
//   info: { titleKey: { pages, author } } for books not yet in the export (looked up by the server)
//   firstSeen: { reviewId: "2026-11-06" }, when the app first saw a book in the widget.
//     Missing entries are filled in here with today (the object is changed).
// What you entered in the app counts more than an older state of the shelf (app_books.js): a book you marked read there
// is not reread because Goodreads still has it on "currently-reading" (only when it came onto the shelf later), and one
// you are reading according to the app stays, also when it was never on the Goodreads shelf.
// Result: reading (what you are reading according to Goodreads and the app), new (of those not yet in the export),
//         gone ("currently-reading" in the export, but no longer in the widget)
export function merge(books, live, firstSeen, today, info = {}) {
  const byKey = new Map();
  for (const b of books) {
    const key = titleKey(b.title);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(b);
  }
  const reading = [];
  const added = [];
  const used = new Set();
  for (const item of live) {
    // "" = known as not fresh (widget source, server/widget_books.js): read, but without a date ("früher gelesen")
    if (!(item.reviewId in firstSeen) || firstSeen[item.reviewId] == null) firstSeen[item.reviewId] = today;
    const seen = firstSeen[item.reviewId] || null;
    const sameTitle = byKey.get(titleKey(item.shortTitle)) || byKey.get(titleKey(item.title));
    const candidates = sameTitle || sameBookOtherTitle(books, item.title, authorOf(item, info));
    // preferably the book that is also on "currently-reading" in the export
    const match = candidates.find((b) => b.shelf === READING) || candidates[0];
    if (match && !used.has(match.id)) {
      used.add(match.id);
      if (match.fromApp && match.shelf !== READING && (!seen || seen <= match.appSince)) continue;
      // if it is elsewhere in the export (e.g. "read" and you are rereading it), the day counts
      // on which the app first saw it on the shelf
      // without a page count in the export (often audiobooks), or another edition (found by author under another
      // title, the one you shelved now): the one the app looked up for the edition on the shelf
      const looked = match.pages && sameTitle ? null : (info[titleKey(item.title)] || {}).pages;
      const book = looked ? { ...match, pages: looked } : match;
      reading.push(book.shelf === READING ? book
        : { ...book, shelf: READING, dateAdded: seen, dateStarted: seen, progress: [] });
    } else {
      const extra = info[titleKey(item.title)] || {};
      const book = makeBook({
        id: NEW_PREFIX + item.reviewId, title: item.title, author: authorOf(item, info), pages: extra.pages || null, year: extra.year || null,
        dateAdded: seen, dateStarted: seen, shelf: READING,
      });
      reading.push(book);
      added.push(book);
    }
  }
  const missing = books.filter((b) => b.shelf === READING && !used.has(b.id));
  reading.push(...missing.filter((b) => b.fromApp));
  return { reading, new: added, gone: missing.filter((b) => !b.fromApp) };
}

// Goodreads exports some books with "Unknown Author": then the one the app looked up for the shelf counts.
// The entries in the app hang on the old name, so it stays in sourceAuthor (like a correction, own_books.js).
export function withKnownAuthors(books, info = {}) {
  return books.map((b) => {
    if (!/^unknown( author)?$/i.test(b.author || "")) return b;
    const found = lookedUpAuthor(info[titleKey(b.title)]);
    return found ? { ...b, author: found, sourceAuthor: b.sourceAuthor ?? b.author } : b;
  });
}

// Books you finished on Goodreads that are not yet read in the export.
//   readItems: the shelf "read" from the widget, most recently read first
//   firstSeen: { reviewId: "2026-11-06" }: this day counts as the read date until the next export arrives
//              ("" = read, but not fresh: no date)
// Safety rule: we go through the shelf from the top and stop at the first book the
// export already knows as read. Everything below is older. So nothing is counted twice.
// Result: { books: the whole list with the additions, finished: only the newly finished ones }
export function finished(books, readItems, firstSeen, today, info = {}) {
  const readBooks = books.filter(isRead);
  const readKeys = new Set(readBooks.map((b) => titleKey(b.title)));
  const byKey = new Map();
  for (const b of books) if (!isRead(b) && !byKey.has(titleKey(b.title))) byKey.set(titleKey(b.title), b);
  const unread = books.filter((b) => !isRead(b));
  const changed = new Map();
  const added = [];
  const done = [];
  for (const item of readItems) {
    const keys = [titleKey(item.title), titleKey(item.shortTitle)];
    // a book from the updates feed (withFeedFinished) is checked on its own: it says nothing about the ones below
    const author = authorOf(item, info);
    if (keys.some((k) => readKeys.has(k)) || sameBookOtherTitle(readBooks, item.title, author).length) {
      if (item.feed) continue;
      break;
    }
    // "" = known as not fresh (widget source, server/widget_books.js): read, but without a date ("früher gelesen")
    if (!(item.reviewId in firstSeen) || firstSeen[item.reviewId] == null) firstSeen[item.reviewId] = today;
    const seen = firstSeen[item.reviewId] || null;
    const match = keys.map((k) => byKey.get(k)).find(Boolean) || sameBookOtherTitle(unread, item.title, author)[0];
    let book;
    if (match && !changed.has(match.id)) {
      // matched by author under another title = another edition: its page count is the one you read
      const other = !keys.some((k) => byKey.get(k) === match) && (info[titleKey(item.title)] || {}).pages;
      book = { ...match, shelf: READ, dateRead: seen, readCount: Math.max(1, match.readCount), ...(other ? { pages: other } : {}) };
      changed.set(match.id, book);
    } else {
      const extra = info[titleKey(item.title)] || {};
      book = makeBook({
        id: NEW_PREFIX + item.reviewId, title: item.title, author, pages: extra.pages || null, year: extra.year || null,
        dateRead: seen, dateAdded: seen, shelf: READ, readCount: 1, pos: -1, rating: item.rating ?? null, review: item.review || "",
      });
      added.push(book);
    }
    done.push(book);
  }
  return { books: withLiveRatings([...books.map((b) => changed.get(b.id) || b), ...added], readItems, info), finished: done };
}

// Books your Goodreads updates call finished (settings.gr_finished, stats/goodreads_updates.js) that the widget of
// the shelf "read" does not show yet: Goodreads updates that widget later than "currently-reading", so a finished
// book would vanish from "Gerade lese ich" without showing up under "Gelesen". They go on top of readItems
// (marked feed: true, see finished()), and their day becomes the read day in firstSeen (the object is changed).
// Only a review or rating ("rated") is no proof: while the book is still on "currently-reading" it is left out.
//   readingItems: the live shelf "currently-reading" (may be empty)
// → the read items for finished()
export function withFeedFinished(readItems, feed, firstSeen, readingItems = []) {
  // review number by review number and by title: { id → id, titleKey → id }
  const index = (items) => {
    const map = new Map();
    for (const x of items || []) {
      for (const k of [String(x.reviewId), titleKey(x.title), titleKey(x.shortTitle)]) if (k && !map.has(k)) map.set(k, String(x.reviewId));
    }
    return map;
  };
  const read = index(readItems);
  const reading = index(readingItems);
  const extra = [];
  for (const [id, x] of Object.entries(feed || {})) {
    if (!x || !x.title || !x.day) continue;
    const keys = [id, titleKey(x.title), titleKey(shortTitle(x.title))];
    if (x.kind !== "finished" && keys.some((k) => reading.has(k))) continue;
    // the day from the feed is the read day, also for a book the widget shows already ("" = not fresh is wrong then)
    const shown = keys.map((k) => read.get(k)).find(Boolean);
    const target = shown || id;
    if (!firstSeen[target] || firstSeen[target] > x.day) firstSeen[target] = x.day;
    if (shown) continue;
    extra.push({ reviewId: id, title: x.title, shortTitle: shortTitle(x.title), author: x.author || "", rating: x.rating ?? null,
      review: x.review || "", day: x.day, feed: true });
  }
  extra.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));   // newest first, like the widget
  return [...extra.map(({ day, ...item }) => item), ...(readItems || [])];
}

// Books that left "currently-reading" (settings.reading_left): Goodreads takes a finished book off that shelf at
// once, but its widget "read" and the updates feed often show it only later. In between the book was in no list at all
// (not even in the search). So a book that leaves the shelf counts as read from that day until Goodreads says more:
//   - it shows up on "read" → that widget takes over, with the day it left as the read day
//   - it is back on "currently-reading", or on "did-not-finish" / "to-read" → it was not finished: forgotten
//   - nothing after LEFT_DAYS → forgotten (taken off without finishing)
// left: { reviewId: { title, author, day } } (changed here). → true if something changed
export const LEFT_DAYS = 7;
export function trackLeft(left, { before = [], items = [], read = [], shelves = {}, firstSeen = {}, today }) {
  const keysOf = (x) => [String(x.reviewId || ""), titleKey(x.title), titleKey(x.shortTitle || shortTitle(x.title || ""))].filter(Boolean);
  const index = (list) => {
    const map = new Map();
    for (const x of list || []) for (const k of keysOf(x)) if (!map.has(k)) map.set(k, String(x.reviewId || ""));
    return map;
  };
  const reading = index(items);
  const readNow = index(read);
  const elsewhere = index([...(shelves.dnf || []), ...(shelves.toRead || [])]);
  let changed = false;
  for (const x of before || []) {
    const id = String(x.reviewId || "");
    if (!id || left[id] || keysOf(x).some((k) => reading.has(k))) continue;
    left[id] = { title: x.title, author: x.author || "", day: today };
    changed = true;
  }
  const oldest = addDays(today, -LEFT_DAYS);
  for (const [id, x] of Object.entries(left)) {
    const keys = keysOf({ ...x, reviewId: id });
    const readId = keys.map((k) => readNow.get(k)).find(Boolean);
    if (readId && (!firstSeen[readId] || firstSeen[readId] > x.day)) firstSeen[readId] = x.day;
    if (readId || keys.some((k) => reading.has(k) || elsewhere.has(k)) || !x.day || x.day < oldest) {
      delete left[id];
      changed = true;
    }
  }
  return changed;
}

// The left books as finished ones of the updates feed (withFeedFinished); the feed itself wins
export function withLeft(feed, left) {
  const out = {};
  for (const [id, x] of Object.entries(left || {})) if (x && x.title && x.day) out[id] = { title: x.title, author: x.author || "", day: x.day, kind: "finished" };
  return { ...out, ...(feed || {}) };
}

// Goodreads cover addresses, by title: { titleKey: url }. The widget delivers small
// thumbnails ("…/3718514._SY75_.jpg"); without the size suffix you get the big image.
export function coverMap(items) {
  const covers = {};
  for (const item of items) {
    const url = item.cover || "";
    if (!url.startsWith("https://") || url.includes("nophoto")) continue;
    const big = url.replace(/\._S[XY]\d+_(?=\.\w+$)/, "");
    for (const title of [item.title, item.shortTitle]) {
      const key = titleKey(title);
      if (!(key in covers)) covers[key] = big;
    }
  }
  return covers;
}

export const isNew = (book) => book.id.startsWith(NEW_PREFIX);

// Goodreads user id from what you type: the number itself or the link to your profile
export function userId(text) {
  const t = (text || "").trim();
  const m = /\/user\/show\/(\d+)/.exec(t) || /\/review\/list\/(\d+)/.exec(t) || /^(\d+)(-.*)?$/.exec(t);
  return m ? m[1] : "";
}

// What you set for a book while it was only in the widget (id "gr-review-…"), for example
// "Hörbuch", belongs to the real book from the next export on (otherwise it would be lost because the id changes).
//   maps:   the settings that hang on the book id, e.g. { formats: settings.formats, languages: … }
//   titles: { "gr-review-123": title key } (live.js remembers it for every widget book)
//   books:  the books from the export
// Changes maps and titles directly. Returns true when something was carried over.
export function carryOver(maps, titles, books) {
  const byKey = new Map();
  for (const b of books) {
    if (String(b.id).startsWith(NEW_PREFIX)) continue;
    for (const key of [titleKey(b.title), titleKey(shortTitle(b.title))]) if (!byKey.has(key)) byKey.set(key, b);
  }
  let changed = false;
  for (const [newId, key] of Object.entries(titles)) {
    const book = byKey.get(key);
    if (!book) continue;
    for (const map of Object.values(maps)) {
      if (!map || !(newId in map)) continue;
      if (!(book.id in map)) map[book.id] = map[newId];
      delete map[newId];
    }
    delete titles[newId];
    changed = true;
  }
  return changed;
}

// More live shelves (since 4.14), fetched once a day (ui/live.js refreshShelves):
//   shelves: { dnf: [...], favorites: [...], toRead: [...] } as parseWidget gives them
//   - "did-not-finish": a book you have that is not read becomes abgebrochen; unknown ones are added (no date)
//   - "to-read": unknown books are added as "Will ich lesen" (no date)
//   - "favorites": your book gets favorite: true (a taste signal for the engine); an unknown one is added as read
//     without a date ("früher gelesen"), so a profile without an export has it too
// The export wins for books it knows (except a DNF over "to-read"/"currently-reading"). → the books (changed ones are copies)
export function withLiveShelves(books, shelves) {
  if (!shelves) return books;
  const out = [...books];
  const index = new Map();
  const remember = (b, i) => {
    for (const key of [titleKey(b.title), titleKey(shortTitle(b.title))]) if (key && !index.has(key)) index.set(key, i);
  };
  out.forEach(remember);
  const find = (item) => [titleKey(item.title), titleKey(item.shortTitle)].map((k) => index.get(k)).find((i) => i !== undefined);
  const add = (item, fields) => {
    const book = makeBook({
      id: NEW_PREFIX + item.reviewId, title: item.title, author: item.author || "", rating: item.rating ?? null,
      readCount: fields.shelf === READ ? 1 : 0, pos: -1, undated: true, ...fields,
    });
    out.push(book);
    remember(book, out.length - 1);
  };
  for (const item of shelves.dnf || []) {
    const i = find(item);
    if (i === undefined) add(item, { shelf: DNF });
    else if (out[i].shelf !== READ && out[i].shelf !== DNF) out[i] = { ...out[i], shelf: DNF };
  }
  for (const item of shelves.toRead || []) if (find(item) === undefined) add(item, { shelf: TO_READ });
  for (const item of shelves.favorites || []) {
    const i = find(item);
    if (i === undefined) add(item, { shelf: READ, favorite: true });
    else if (!out[i].favorite) out[i] = { ...out[i], favorite: true };
  }
  return out;
}
