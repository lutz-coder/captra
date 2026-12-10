// Storage in the browser (localStorage). The data stays on this device, also after reloading.
//
// Profiles: every profile has its own entries. Their keys get a prefix for that,
// e.g. "p:person-1-1a2b:goodreads_settings". Which profile is active and which exist
// is stored under keys of their own without a prefix.
//
// storage.js reports every change to sync.js, which sends it to the server, so your other
// devices see the same settings. The books themselves are in the
// database (book_data.js); here is only a copy for a fast start ("lesestatistik_cache…").
//
// Storage can be missing or full in private windows, so all functions catch
// errors instead of letting the app crash.

import { CURRENT_KEY } from "../data/sync_account.js";
import { setWithRoom } from "../data/storage_room.js";
import { changed } from "./sync.js";

export const SETTINGS_KEY = "goodreads_settings";
export const BOOKS_UPDATED_KEY = "books_stand";        // state of the books in the database (synced)
export const LIVE_KEY = "goodreads_live";            // live shelf from Goodreads (ui/live.js)
export const COVERS_KEY = "goodreads_covers";        // covers from Goodreads (ui/live.js)
// old format: the whole export and the data copy as text (kept as a backup, see book_data.js)
export const OLD_CSV_KEY = "goodreads_csv";
export const OLD_CSV_SOURCE_KEY = "goodreads_csv_source";
export const OLD_GDPR_KEY = "goodreads_gdpr";
export const PROFILE_KEYS = [SETTINGS_KEY, BOOKS_UPDATED_KEY, LIVE_KEY, COVERS_KEY, OLD_CSV_KEY, "goodreads_csv_date",
  OLD_CSV_SOURCE_KEY, OLD_GDPR_KEY];

export const PROFILES_KEY = "lesestatistik_profiles";          // list of all profiles (JSON)
export { CURRENT_KEY };   // id of the active profile (this device only), data/sync_account.js

let current = "";

export function useProfile(profileId) {
  current = profileId;
  saveGlobal(CURRENT_KEY, profileId);
}

export const currentProfile = () => current;

const key = (name, profileId = current) => (profileId ? `p:${profileId}:${name}` : name);

export const save = (name, value) => saveGlobal(key(name), value);
export const load = (name) => loadGlobal(key(name));
export const remove = (...names) => removeGlobal(...names.map((n) => key(n)));
export const loadFor = (profileId, name) => loadGlobal(key(name, profileId));
export const removeFor = (profileId, ...names) => removeGlobal(...names.map((n) => key(n, profileId)));

// Read/write JSON, with a fallback if nothing (valid) is there
export function loadJson(name, fallback = null) {
  try {
    const text = load(name);
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
}

export const saveJson = (name, value) => save(name, JSON.stringify(value));

export function saveGlobal(name, value) {
  try {
    if (localStorage.getItem(name) === value) return true;   // unchanged: nothing to do
  } catch {
    return false;
  }
  // storage full: copies make room first (data/storage_room.js); not saved = not sent, the settings warn
  if (!setWithRoom(localStorage, name, value)) return false;
  changed(name);
  return true;
}

export function loadGlobal(name) {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}

export function removeGlobal(...names) {
  for (const name of names) {
    try {
      if (localStorage.getItem(name) === null) continue;
      localStorage.removeItem(name);
    } catch {
      continue;
    }
    changed(name);
  }
}

// Device storage that is NOT synced (e.g. the copy of the books)
export function saveLocal(name, value) {
  try {
    return setWithRoom(localStorage, name, value);   // a copy only pushes out copies of lower priority
  } catch {
    return false;
  }
}

export function allItems() {
  const items = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      items[name] = localStorage.getItem(name);
    }
  } catch { /* private window */ }
  return items;
}
