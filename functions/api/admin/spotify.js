// Spotify access (admin only, checked in _middleware.js; server/spotify.js)
//   GET  /api/admin/spotify → { links: [{ id, name, state, spotify, checked, error }] }
//   POST /api/admin/spotify { userId, allowed } → { ok }
import { json, readJson } from "../../../server/http.js";
import { scope } from "../../../server/scope.js";
import { listLinks, setAllowed } from "../../../server/spotify.js";

export async function onRequestGet(context) {
  const { env } = scope(context);
  return json(200, { links: await listLinks(env.DB) });
}

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 1000);
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  const ok = await setAllowed(env.DB, String((body && body.userId) || ""), Boolean(body && body.allowed));
  return json(ok ? 200 : 404, ok ? { ok } : { error: "Diesen Zugang gibt es nicht." });
}
