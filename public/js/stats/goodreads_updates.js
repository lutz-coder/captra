// What your Goodreads "Updates" widget says (server/goodreads_updates.js, since 4.14), taken into your settings.
// Pure: changes the settings object it gets, so the app (ui/goodreads_updates.js) and the tests share it.
//
//   "is currently reading"            → start day (settings.started_seen, as the live shelf; the earlier day wins)
//   "finished reading" / "rated a book" → read day of a book that is only on the live shelf "read" so far
//                                        (settings.live_read_seen, the day counts until the export knows it)
//   "is on page X of Y" / "X% done"   → reading progress (settings.gr_progress, in percent; your own entry
//                                        of the same day wins, stats/spotify_progress.js mergeProgress)
// Each entry is taken once (settings.gr_applied), so what you change in captra afterwards stays.

import { titleKey } from "../data/books.js";

export const KEEP_APPLIED = 300;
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
      if (!reviewId) continue;   // not on the live shelf yet: next time
      const seen = settings.live_read_seen || (settings.live_read_seen = {});
      if (!seen[reviewId] || seen[reviewId] > e.day) seen[reviewId] = e.day;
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
  return changed;
}
