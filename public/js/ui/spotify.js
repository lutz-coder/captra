// Audiobook progress from Spotify playlists, as the engine stored it (engine/spotify.mjs, /api/spotify/playlists).
// allProgress() = your entered progress plus the Spotify entries (stats/spotify_progress.js); everything that
// shows or forecasts progress reads it from here instead of settings.own_progress.

import * as log from "./log.js";
import { settings } from "./state.js";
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

// The playlist that belongs to a book (your choice in the settings wins over the engine's match)
export function playlistOf(key) {
  const links = settings.spotify_links || {};
  return playlists.find((p) => (p.id in links ? links[p.id] : p.book_key) === key) || null;
}

// Make playlist id (or none, "") the one of this book
export function linkBook(key, id) {
  const links = { ...(settings.spotify_links || {}) };
  const before = playlistOf(key);
  if (before && before.id !== id) links[before.id] = "";
  if (id) links[id] = key;
  settings.spotify_links = links;
}

export function allProgress() {
  const key = JSON.stringify([loadedFor, playlists.length, settings.own_progress, settings.spotify_links]);
  if (memo.key !== key) memo = { key, value: mergeProgress(settings.own_progress, spotifyEntries(playlists, settings.spotify_links || {})) };
  return memo.value;
}
