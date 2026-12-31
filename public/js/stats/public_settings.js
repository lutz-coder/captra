// What other people get to see of a profile. The server (server/public_view.js) sends members only this of everyone
// but themselves; the app uses the same rules once more for old copies on the device (ui/profiles.js).
//
// A list of what may go out, so a new setting stays private until someone adds it here.
// Deleted books must stay hidden for the others too, without naming them: only fingerprints of them go out
// (stats/own_books.js withoutHidden compares them).

import { fingerprints } from "./own_books.js";

export const SETTINGS_KEY = "goodreads_settings";   // as in public/js/ui/storage.js
export const LIVE_KEY = "goodreads_live";
export const PUBLIC_ENTRIES = [SETTINGS_KEY, LIVE_KEY];   // the live shelf is public on Goodreads

// needed for their books (stats/profile_books.js), their profile page and "Du und …"
const PUBLIC_SETTINGS = ["goodreads_id", "read_dates", "start_dates", "started_seen", "live_seen", "live_read_seen", "live_info",
  "gr_applied", "gr_finished", "gr_progress", "own_progress", "reading_left", "app_books", "book_edits", "formats", "places",
  "goal", "goal_year", "following", "about", "tip"];

// text: the stored settings (JSON). → the public part as JSON (the same text when it is public already)
export function publicSettingsText(text) {
  let data;
  try { data = JSON.parse(text || "{}"); } catch { return "{}"; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return "{}";
  if (data.hidden_books && data.hidden_books.hashed) return text;
  const hidden = Object.entries(data.hidden_books || {}).filter(([, e]) => e && e.key);
  // everything that hangs on a deleted book: its id, its key (title|last name) or its title key
  const gone = new Set(hidden.flatMap(([id, e]) => [id, e.key, e.key.split("|")[0]]));
  const out = {};
  for (const name of PUBLIC_SETTINGS) {
    const value = data[name];
    if (value === undefined) continue;
    out[name] = gone.size && value && typeof value === "object" && !Array.isArray(value) && name !== "tip"
      ? Object.fromEntries(Object.entries(value).filter(([key]) => !gone.has(key))) : value;
  }
  // audiobook progress without the playlists it comes from
  const best = Object.values(data.spotify_best || {}).filter((b) => b && b.key && !gone.has(b.key));
  if (best.length) out.spotify_best = Object.fromEntries(best.map(({ key, day, pct }, i) => [i, { key, day, pct }]));
  if (hidden.length) out.hidden_books = { hashed: fingerprints(data.hidden_books) };
  return JSON.stringify(out);
}

// The list of profiles: the others' login addresses stay out
export function publicProfilesText(text, ownProfile) {
  let rows;
  try { rows = JSON.parse(text || "[]"); } catch { return text; }
  if (!Array.isArray(rows)) return text;
  return JSON.stringify(rows.map((row) => {
    if (!row || row.id === ownProfile) return row;
    const { email: _email, emails: _emails, ...rest } = row;
    return rest;
  }));
}
