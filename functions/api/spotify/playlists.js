// GET /api/spotify/playlists?profile=… → { playlists: [{ id, name, book_key, albums, history, updated }] }
// Written by the engine (engine/spotify.mjs); everyone logged in may read them, like the books.
import { json } from "../../../server/http.js";
import { scope } from "../../../server/scope.js";
import { readPlaylists } from "../../../server/spotify.js";

export async function onRequestGet(context) {
  const { request, env } = scope(context);
  const profile = new URL(request.url).searchParams.get("profile") || "";
  if (!profile) return json(400, { error: "Welches Profil?" });
  return json(200, { playlists: await readPlaylists(env.DB, profile) });
}
