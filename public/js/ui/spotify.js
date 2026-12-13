// Audiobook progress from Spotify playlists, as the engine stored it (engine/spotify.mjs, /api/spotify/playlists).
// allProgress() = your entered progress plus your Goodreads updates plus the Spotify entries (stats/spotify_progress.js); everything that
// shows or forecasts progress reads it from here instead of settings.own_progress.

import * as log from "./log.js";
import { whoAmI } from "./access.js";
import { saveSettings, settings, state } from "./state.js";
import { today } from "../data/dates.js";
import { currentProfile } from "./storage.js";
import { request } from "./sync.js";
import { titleKey } from "../data/books.js";
import { matchBook, mergeProgress, mergeSpotify, spotifyEntries, updateBest } from "../stats/spotify_progress.js";

let playlists = [];
let loadedFor = "";
let memo = { key: "", value: null };
let refreshError = "";   // last "Aktualisieren" that failed, shown in Settings → Spotify-Hörbücher
let matched = { lists: null, books: null, value: [] };

// The playlists with their book. One the engine could not match yet (the book was added after its last run, e.g.
// just put on "Lese ich") is matched here with your books now, by the engine's rules (stats/spotify_progress.js
// explainMatch), so its progress counts at once and not only after the next night. The same for one the engine
// kept as an audiobook not on any shelf yet (its key is no book of yours).
// Again only when the playlists or the books change (a new list each time; this runs on every progress lookup).
function current() {
  if (matched.lists !== playlists || matched.books !== state.books) {
    const own = new Set((state.books || []).filter((b) => b && b.title).map((b) => titleKey(b.title)));
    const value = playlists.map((p) => (own.has(p.book_key) ? p : { ...p, book_key: matchBook(p, state.books) || p.book_key }));
    matched = { lists: playlists, books: state.books, value, version: (matched.version || 0) + 1 };
  }
  return matched.value;
}

// Once per profile; again = load anew (back in the app, "Aktualisieren"). → true if there are playlists (then redraw)
export async function load({ again = false } = {}) {
  const profile = currentProfile();
  if (!profile || (!again && loadedFor === profile)) return false;
  loadedFor = profile;
  try {
    playlists = (await request("GET", `api/spotify/playlists?profile=${encodeURIComponent(profile)}`)).playlists || [];
  } catch (error) {
    playlists = [];
    if (!/404|nicht/.test(error.message)) log.warning(`Spotify-Fortschritt nicht geladen: ${error.message}`);
  }
  memo = { key: "", value: null };
  keepBest();
  return playlists.length > 0;
}

// Save the highest percentages in your settings (only your own profile: others' settings are read-only here)
function keepBest() {
  if (!playlists.length || whoAmI().profile !== currentProfile()) return;
  const next = updateBest(current(), settings.spotify_links || {}, settings.spotify_best || {});
  if (!next) return;
  settings.spotify_best = next;
  saveSettings();
}

export const all = () => current();
export const lastRefreshError = () => refreshError;

// "Aktualisieren": the server reads your Spotify playlists now (server/spotify_read.js refreshMine), like the engine
// at night, then the app loads them. Only your own profile, only once Spotify has playlists for it.
export async function refresh() {
  const profile = currentProfile();
  if (profile && profile === whoAmI().profile && playlists.length) {
    try {
      await request("POST", "api/spotify", { action: "refresh", today: today(), links: settings.spotify_links || {},
        books: state.books.map((b) => [b.title, b.author || "", b.shelf || ""]) });
      refreshError = "";
    } catch (error) {
      refreshError = error.message;
      log.warning(`Spotify nicht neu gelesen: ${error.message}`);
    }
  }
  return load({ again: true });
}

// The playlist that belongs to a book (your choice in the settings wins over the engine's match)
export function playlistOf(key) {
  const links = settings.spotify_links || {};
  return current().find((p) => (p.id in links ? links[p.id] : p.book_key) === key) || null;
}

// Make playlist id (or none, "") the one of this book
export function linkBook(key, id) {
  const links = { ...(settings.spotify_links || {}) };
  const before = playlistOf(key);
  // the playlist this book had: "kein Hörbuch" if the engine would match it to the book again, else automatic
  if (before && before.id !== id) {
    if (before.book_key === key) links[before.id] = "";
    else delete links[before.id];
  }
  if (id) links[id] = key;
  settings.spotify_links = links;
  keepBest();
}

export function allProgress() {
  const lists = current();
  const key = JSON.stringify([loadedFor, matched.version, settings.own_progress, settings.gr_progress, settings.spotify_links, settings.spotify_best]);
  if (memo.key !== key) {
    // yours first, then your Goodreads updates (stats/goodreads_updates.js), then Spotify where it is higher (mergeSpotify)
    const own = mergeProgress(settings.own_progress, settings.gr_progress || {});
    const pages = new Map(state.books.filter((b) => b.pages).map((b) => [titleKey(b.title), b.pages]));
    memo = { key, value: mergeSpotify(own, spotifyEntries(lists, settings.spotify_links || {}, settings.spotify_best || {}), (k) => pages.get(k) || null) };
  }
  return memo.value;
}
