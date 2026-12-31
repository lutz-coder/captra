// GET /api/spotify/playlists?profile=… → { playlists: [{ id, name, book_key, albums, history, updated }] }
// Written by the engine (engine/spotify.mjs); only for your own profile (the admin: any).
import { json } from "../../../server/http.js";
import { canEditProfile } from "../../../server/permissions.js";
import { scope } from "../../../server/scope.js";
import { readPlaylists } from "../../../server/spotify.js";

export async function onRequestGet(context) {
  const { request, env, data } = scope(context);
  const profile = new URL(request.url).searchParams.get("profile") || "";
  if (!profile) return json(400, { error: "Welches Profil?" });
  if (!canEditProfile(data.user, profile)) return json(403, { error: "Nur für dein eigenes Profil." });
  return json(200, { playlists: await readPlaylists(env.DB, profile) });
}
