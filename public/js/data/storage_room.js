// Room in the browser storage (localStorage, about 5 MB per site).
//
// Besides your settings the app keeps copies there that it can fetch again any time: the books of every
// profile for a fast start, the book DNA, the series, the base copies of the sync … When the storage was full,
// a write failed silently: a change on the phone was neither kept nor sent, and a device could not take a newer
// state from the server ("next time", for ever).
// Now a write that does not fit first removes copies, by priority, and tries again:
//   1. copies of other profiles' books and device caches (fetched again when needed)
//   2. base copies of the sync (then the next merge works without base, like before 4.13.1)
//   3. the copy of the active profile's books (the app then starts from the server)
//   4. everything else (settings, profiles, device choices) is never removed for room.
// A write only removes what has a lower priority than itself: a copy never pushes out a setting.

import { CURRENT_KEY, DEVICE_CACHES } from "./sync_account.js";

export const BOOKS_COPY = "lesestatistik_cache:";
export const BASE_COPY = "lesestatistik_cache_syncbase:";

// 1 = removed first … 4 = never removed for room
export function priority(key, current) {
  if (key === BOOKS_COPY + current) return 3;
  if (key.startsWith(BASE_COPY)) return 2;
  if (key.startsWith(BOOKS_COPY) || DEVICE_CACHES.includes(key)) return 1;
  return 4;
}

// Which entries may make room for `key`, in the order they are removed: lowest priority first, the largest first.
// sizes: { key: length }
export function roomFor(key, sizes, current) {
  const own = priority(key, current);
  return Object.keys(sizes)
    .filter((k) => k !== key && priority(k, current) < own)
    .sort((a, b) => priority(a, current) - priority(b, current) || sizes[b] - sizes[a]);
}

const failed = new Set();   // entries that did not fit even after making room (shown in the settings)

// store.setItem with room made if needed. → true if written. store: localStorage (or a stand-in in tests).
export function setWithRoom(store, key, value) {
  try {
    store.setItem(key, value);
    failed.delete(key);
    return true;
  } catch { /* full (or no storage at all): make room */ }
  let current = "";
  const sizes = {};
  try {
    current = store.getItem(CURRENT_KEY) || "";
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      sizes[k] = (store.getItem(k) || "").length;
    }
  } catch {
    return note(key, false);
  }
  for (const k of roomFor(key, sizes, current)) {
    try {
      store.removeItem(k);
      store.setItem(key, value);
      return note(key, true);
    } catch { /* still too little: the next one */ }
  }
  return note(key, false);
}

function note(key, ok) {
  // copies may fail quietly, only real data counts as a problem
  if (ok) failed.delete(key);
  else if (priority(key, "") === 4) failed.add(key);
  return ok;
}

// Entries that could not be saved (latest state), for the warning in the settings
export const notSaved = () => [...failed];
export const forgetFailures = () => failed.clear();
