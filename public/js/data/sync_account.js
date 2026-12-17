// Which account the sync state of this browser belongs to (ui/sync.js).
//
// The sync remembers per browser up to when it has fetched ("since") and how new every entry is. That only
// fits the account it was fetched for: after a switch (e.g. your own account → the demo, which has a database
// of its own) the app would think it is up to date and skip the other account's entries. Worse, entries of
// the old account could be sent to the new one. So on a switch the browser forgets the synced entries and
// fetches everything again.

export const META_KEY = "lesestatistik_sync";                     // what this device knows about the sync
export const CURRENT_KEY = "lesestatistik_current_profile";       // id of the active profile (this device only)
export const LOCAL_ONLY = [CURRENT_KEY, META_KEY];                // stays on the device
// Device caches of server answers (book DNA, facts, places, series volumes …): fetched again when needed, so not
// synced. Before 4.15.1 the "lesestatistik_…" ones were synced by mistake (every device uploaded its whole cache).
export const DEVICE_CACHES = ["lesestatistik_dna_v2", "lesestatistik_dna_v2_at", "lesestatistik_facts", "lesestatistik_places",
  "lesestatistik_review_notes", "lesestatistik_series_volumes", "captra_works", "captra_titles", "captra_goodreads_updates",
  "captra_friends_live", "captra_author_genders"];

// Is this localStorage entry synced with the server?
export function synced(key) {
  if (!key || LOCAL_ONLY.includes(key) || DEVICE_CACHES.includes(key) || key.startsWith("lesestatistik_cache")) return false;
  return key.startsWith("p:") || key.startsWith("lesestatistik_") || key.startsWith("goodreads_");
}

// Entries that belong to an account and go away on a switch: the synced ones, the copy of the books for a
// fast start and the active profile. Device choices (language "captra_lang", folds …) stay.
export const accountKey = (key) => key !== META_KEY
  && (synced(key) || key === CURRENT_KEY || DEVICE_CACHES.includes(key) || key.startsWith("lesestatistik_cache"));

// The account from /api/me → a short name for it ("" = unknown, e.g. offline)
export function accountOf(me) {
  return String((me && me.email) || "").trim().toLowerCase();
}

// What to do with the sync state of this browser when `account` is logged in:
//   "keep"   same account, or unknown (offline): change nothing
//   "switch" another account than last time, or the first start with this version without open changes
//            (then nobody knows whose entries are here): forget them and fetch everything
//   "adopt"  first start with this version, but with changes not sent yet: keep them, fetch everything once more
export function accountChange(known, account, dirtyCount = 0) {
  if (!account) return "keep";
  if (known) return known === account ? "keep" : "switch";
  return dirtyCount ? "adopt" : "switch";
}
