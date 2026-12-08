// /api/spotify: your own Spotify connection (server/spotify.js)
//   GET    → { available, state, name, checked, error }   state: "" | requested | allowed | connected
//   POST   { action: "request" }  → { state }   asks the admin for access
//   POST   { action: "start" }    → { url }     Spotify's sign-in page (then /api/spotify/callback)
//   POST   { action: "refresh", books: [[title, author, shelf]], links, today } → { ok, playlists }   reads your
//          playlists now ("Aktualisieren", server/spotify_read.js), at most every 30 s
//   DELETE → { ok }   disconnects and forgets the playlists
import { json, readJson } from "../../../server/http.js";
import { scope } from "../../../server/scope.js";
import { disconnect, myState, requestAccess, startSignIn } from "../../../server/spotify.js";
import { refreshMine } from "../../../server/spotify_read.js";

export async function onRequestGet(context) {
  const { env, data } = scope(context);
  return json(200, await myState(env.DB, data.user, env));
}

export async function onRequestPost(context) {
  const { request, env, data } = scope(context);
  let body;
  try {
    body = await readJson(request, 600_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  if (!data.user.profile) return json(400, { error: "Dein Zugang hat kein Profil." });
  if (body && body.action === "request") return json(200, { state: await requestAccess(env.DB, data.user) });
  if (body && body.action === "start") {
    const result = await startSignIn(env.DB, data.user, env, new URL(request.url).origin);
    return json(result.error ? 400 : 200, result);
  }
  if (body && body.action === "refresh") {
    const result = await refreshMine(env.DB, data.user, env, body);
    return json(result.error ? 400 : 200, result);
  }
  return json(400, { error: "Unbekannte Aktion." });
}

export async function onRequestDelete(context) {
  const { env, data } = scope(context);
  await disconnect(env.DB, data.user);
  return json(200, { ok: true });
}
