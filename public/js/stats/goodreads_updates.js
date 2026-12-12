// What your Goodreads "Updates" widget says (server/goodreads_updates.js, since 4.14), taken into your settings.
// Pure: changes the settings object it gets, so the app (ui/goodreads_updates.js) and the tests share it.
//
//   "is currently reading"            → start day (settings.started_seen, as the live shelf; the earlier day wins)
//   "finished reading" / "rated a book" → the book counts as read from that day (settings.gr_finished, used by
//                                        stats/live_shelf.js withFeedFinished), even while the widget of the shelf
//                                        "read" does not show it yet (it lags behind); read day of a book on the
//                                        live shelf "read" (settings.live_read_seen, until the export knows it)
//   "is on page X of Y" / "X% done"   → reading progress (settings.gr_progress, in percent; your own entry
//                                        of the same day wins, stats/spotify_progress.js mergeProgress)
// Each entry is taken once (settings.gr_applied), so what you change in captra afterwards stays.

import { titleKey } from "../data/books.js";
import { addDays } from "../data/dates.js";

export const KEEP_APPLIED = 300;
export const KEEP_FINISHED_DAYS = 120;   // by then the export or the widget knows the book
export const SOURCE = "goodreads";

// settings: the profile's settings (changed here). entries: the own widget's entries, newest first.
// readItems: the live shelf "read" ({ reviewId, title, shortTitle }). → true if something changed
export function applyUpdates(settings, entries, readItems = []) {
  const applied = new Set(settings.gr_applied || []);
  const byKey = new Map();
  for (const item of readItems || []) {
    for (const key of [titleKey(item.title), titleKey(item.shortTitle)]) if (key && !byKey.has(key)) byKey.set(key, item.reviewId);
  }
  let changed = false;
  const done = (id) => {
    applied.add(id);
    changed = true;
  };
  for (const e of [...(entries || [])].reverse()) {   // oldest first
    if (!e || !e.id || e.likedBy || applied.has(e.id) || !/^\d{4}-\d{2}-\d{2}$/.test(String(e.day || ""))) continue;
    const key = titleKey(e.title);
    if (!key) continue;
    if (e.kind === "started") {
      const seen = settings.started_seen || (settings.started_seen = {});
      if (!seen[key] || seen[key] > e.day) seen[key] = e.day;
      done(e.id);
    } else if (e.kind === "finished" || e.kind === "rated") {
      const reviewId = byKey.get(key);
      if (reviewId) {
        const seen = settings.live_read_seen || (settings.live_read_seen = {});
        if (!seen[reviewId] || seen[reviewId] > e.day) seen[reviewId] = e.day;
      }
      const id = String(e.reviewId || reviewId || (e.bookId ? `book-${e.bookId}` : ""));
      if (id) {
        const all = settings.gr_finished || (settings.gr_finished = {});
        const before = all[id];
        all[id] = {
          day: finishedDay(before, e), title: e.title, author: e.author || "",
          kind: before && before.kind === "finished" ? "finished" : e.kind,
          rating: e.rating ?? (before ? before.rating : null) ?? null, review: e.review || (before && before.review) || "",
        };
      }
      done(e.id);
    } else if (e.kind === "page" || e.kind === "percent") {
      const pct = e.kind === "page" ? (e.pages ? Math.round((100 * e.page) / e.pages) : null) : e.percent;
      if (!Number.isFinite(pct)) continue;
      const all = settings.gr_progress || (settings.gr_progress = {});
      const list = (all[key] || []).filter(([d]) => d !== e.day);
      list.push([e.day, Math.max(0, Math.min(100, pct)), "percent", SOURCE]);
      all[key] = list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      done(e.id);
    } else {
      done(e.id);
    }
  }
  if (changed) settings.gr_applied = [...applied].slice(-KEEP_APPLIED);
  if (forgetFinished(settings, entries)) changed = true;
  return changed;
}

// The read day: "finished reading" wins over a review written earlier (while reading), otherwise the earlier day
function finishedDay(before, e) {
  if (!before) return e.day;
  if (before.kind !== e.kind) return before.kind === "finished" ? before.day : e.day;
  return before.day < e.day ? before.day : e.day;
}

// Finished books older than KEEP_FINISHED_DAYS are dropped (by then the export has them)
function forgetFinished(settings, entries) {
  const all = settings.gr_finished;
  const days = (entries || []).map((e) => String((e && e.day) || "")).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!all || !days.length) return false;
  const oldest = addDays(days[days.length - 1], -KEEP_FINISHED_DAYS);
  let changed = false;
  for (const [id, x] of Object.entries(all)) {
    if (!x || !(x.day >= oldest)) {
      delete all[id];
      changed = true;
    }
  }
  return changed;
}
