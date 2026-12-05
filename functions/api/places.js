// POST /api/places  {"books": [{"id": "123", "title": "…", "author": "…"}, …]}
//   → {"places": {"123": {"author": "IE", "setting": ["IE"]}}, "pending": 40}
// Countries for the map on the page "Erschienen" (server/places.js).
// pending > 0: not everything looked up yet, the app asks again right away.
import { json, readJson } from "../../server/http.js";
import { cachedPlaces } from "../../server/places.js";
import { scope } from "../../server/scope.js";

const MAX_BOOKS = 1000;

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 400_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const books = (Array.isArray(body.books) ? body.books : []).slice(0, MAX_BOOKS)
    .filter((b) => b && b.id && b.title)
    .map((b) => ({ id: String(b.id).slice(0, 60), title: String(b.title).slice(0, 300), author: String(b.author || "").slice(0, 200) }));
  return json(200, await cachedPlaces(env, books));
}
