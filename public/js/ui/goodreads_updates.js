// Your Goodreads "Updates" widget (since 4.14). The server fetches it for every profile with a Goodreads id
// (server/goodreads_updates.js, /api/goodreads: the widget is an iframe the browser cannot read) and turns
// Goodreads likes between captra people into captra likes. Here the app takes your own entries into your
// settings (stats/goodreads_updates.js): start days, read days and reading progress. Your settings are synced,
// so the engine and the others see the same.
//
// Asked when the app opens and with "Aktualisieren"; the server decides whether Goodreads is asked again
// (every 30 minutes, "Aktualisieren" every 5). The last answer stays on this device (not synced).

import { today } from "../data/dates.js";
import { applyUpdates } from "../stats/goodreads_updates.js";
import { whoAmI } from "./access.js";
import * as log from "./log.js";
import { saveSettings, settings } from "./state.js";
import { currentProfile, loadGlobal, saveLocal, LIVE_KEY, loadJson } from "./storage.js";
import { request } from "./sync.js";

const CACHE_KEY = "captra_goodreads_updates";
let data = null;
let busy = false;

function cached() {
  if (data) return data;
  try { data = JSON.parse(loadGlobal(CACHE_KEY) || "null"); } catch { data = null; }
  return data || { updates: {}, checks: {} };
}

// The stored entries of a profile, newest first
export const entriesOf = (profile = currentProfile()) => (cached().updates || {})[profile] || [];

// The server's last look at a profile's widget: { checked, ok, error } or null
export const checkOf = (profile = currentProfile()) => (cached().checks || {})[profile] || null;

// Asks the server (which asks Goodreads when it is time), then takes your own entries over.
// onChange: called when your settings changed (book_data then rebuilds). → true if something changed
export async function refresh(force = false, onChange = () => {}) {
  const profile = currentProfile();
  // also without a Goodreads profile of your own: your friends' updates are asked and shown too
  if (!profile || busy || whoAmI().role === "demo") return false;
  busy = true;
  try {
    data = await request("POST", "api/goodreads", { first: profile, force, day: today() });
    saveLocal(CACHE_KEY, JSON.stringify({ updates: data.updates || {}, checks: data.checks || {} }));
    if (data.result && data.result.likes) log.info(`Goodreads-Likes übernommen: ${data.result.likes}`);
  } catch (error) {
    log.warning(`Goodreads-Updates nicht geladen: ${error.message}`);
    return false;
  } finally {
    busy = false;
  }
  return apply(onChange);
}

// Into your own settings only. For the others the stored updates count when their books are prepared
// (stats/profile_books.js, here and in the engine), without waiting for them to open captra.
export function apply(onChange = () => {}) {
  const profile = currentProfile();
  if (!profile || profile !== whoAmI().profile || !settings.goodreads_id) return false;
  const live = loadJson(LIVE_KEY);
  if (!applyUpdates(settings, entriesOf(profile), (live && live.read) || [])) return false;
  saveSettings();
  onChange();
  return true;
}
