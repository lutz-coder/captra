// Audiobook progress from Spotify playlists, as the engine stored it (engine/spotify.mjs, /api/spotify/playlists).
// allProgress() = your entered progress plus your Goodreads updates plus the Spotify entries (stats/spotify_progress.js); everything that
// shows or forecasts progress reads it from here instead of settings.own_progress.

import * as log from "./log.js";
import { whoAmI } from "./access.js";
import { settings, state } from "./state.js";
import { today } from "../data/dates.js";
import { currentProfile } from "./storage.js";
import { request } from "./sync.js";
import { mergeProgress, spotifyEntries } from "../stats/spotify_progress.js";

let playlists = [];
let loadedFor = "";
let memo = { key: "", value: null };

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
  return playlists.length > 0;
}

export const all = () => playlists;

// "Aktualisieren": the server reads your Spotify playlists now (server/spotify_read.js refreshMine), like the engine
// at night, then the app loads them. Only your own profile, only once Spotify has playlists for it.
export async function refresh() {
  const profile = currentProfile();
  if (profile && profile === whoAmI().profile && playlists.length) {
    try {
      await request("POST", "api/spotify", { action: "refresh", today: today(), links: settings.spotify_links || {},
        books: state.books.map((b) => [b.title, b.author || "", b.shelf || ""]) });
    } catch (error) {
      log.warning(`Spotify nicht neu gelesen: ${error.message}`);
    }
  }
  return load({ again: true });
}

// The playlist that belongs to a book (your choice in the settings wins over the engine's match)
export function playlistOf(key) {
  const links = settings.spotify_links || {};
  return playlists.find((p) => (p.id in links ? links[p.id] : p.book_key) === key) || null;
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
}

export function allProgress() {
  const key = JSON.stringify([loadedFor, playlists.length, settings.own_progress, settings.gr_progress, settings.spotify_links]);
  if (memo.key !== key) {
    // yours first, then your Goodreads updates (stats/goodreads_updates.js), then Spotify: per day the first one wins
    const own = mergeProgress(settings.own_progress, settings.gr_progress || {});
    memo = { key, value: mergeProgress(own, spotifyEntries(playlists, settings.spotify_links || {})) };
  }
  return memo.value;
}
