// What a member may read of the other profiles (the admin reads everything, everyone their own profile).
// The rules themselves are in public/js/stats/public_settings.js, shared with the app.

import { fingerprint, fingerprints, withoutHidden } from "../public/js/stats/own_books.js";
import { PUBLIC_ENTRIES, SETTINGS_KEY, publicProfilesText, publicSettingsText } from "../public/js/stats/public_settings.js";
import { PROFILES_KEY, canEditProfile, keyProfile } from "./permissions.js";
import { readEntry } from "./store.js";

// Synced entries { key: { v, t } } → only what this user may see
export function visibleEntries(user, entries) {
  if (user && user.role === "admin") return entries;
  const out = {};
  for (const [key, entry] of Object.entries(entries)) {
    const profile = keyProfile(key);
    if (key === PROFILES_KEY) out[key] = entry.v === null ? entry : { ...entry, v: publicProfilesText(entry.v, user && user.profile) };
    else if (!profile || canEditProfile(user, profile)) out[key] = entry;
    else {
      const name = key.slice(`p:${profile}:`.length);
      if (!PUBLIC_ENTRIES.includes(name)) continue;
      out[key] = name === SETTINGS_KEY && entry.v !== null ? { ...entry, v: publicSettingsText(entry.v) } : entry;
    }
  }
  return out;
}

async function hiddenBooks(db, profile) {
  try {
    return (JSON.parse((await readEntry(db, `p:${profile}:${SETTINGS_KEY}`)) || "{}") || {}).hidden_books || {};
  } catch {
    return {};
  }
}

// The state of someone else's books changes with every deleted or restored book too
const stateOf = (updated, hidden) => {
  const ids = Object.keys(hidden).sort();
  return ids.length ? `${updated}-${fingerprint(ids.join())}` : `${updated}-0`;
};

export const publicUpdated = async (db, profile, updated) => (updated ? stateOf(updated, await hiddenBooks(db, profile)) : 0);

// data: server/books.js readAll(). Without the deleted books, the export file and the times of day of the data copy.
// gone: which deleted books were left out (fingerprints of their ids)
export async function publicBooks(db, profile, data) {
  const hidden = await hiddenBooks(db, profile);
  const books = withoutHidden(data.books, hidden);
  const kept = new Set(books.map((b) => b.id));
  const left = data.books.filter((b) => !kept.has(b.id));
  const titles = new Set(books.map((b) => b.title));
  const secret = new Set(left.map((b) => b.title).filter((title) => !titles.has(title)));
  return {
    updated: data.updated ? stateOf(data.updated, hidden) : 0,
    books,
    gdpr: data.gdpr ? { until: data.gdpr.until, sessions: data.gdpr.sessions.filter((s) => !secret.has(s.title)), progress: [] } : null,
    ...(left.length ? { gone: fingerprints(hidden).map(([id]) => id).filter((id) => left.some((b) => fingerprint(b.id) === id)) } : {}),
  };
}
