// Hardcover (server/hardcover.js): average ratings for books in the pool.
//   GET  /api/recs/hardcover  → {"configured": true, "ok": true, "message": "…"}   (whether the key works)
//   GET  /api/recs/hardcover?library=1 / ?trending=1
//   POST /api/recs/hardcover  {"books": [{"key": "…", "title": "…", "author": "…", "original": "… (optional)"}]}
//        → {"info": {key: {rating, ratings, readers, …} | null}, "pending": 3}
import { json, readJson } from "../../../server/http.js";
import { cachedHardcover, hardcoverLibrary, hardcoverStatus, hardcoverTrending } from "../../../server/hardcover.js";
import { scope } from "../../../server/scope.js";

// GET …?library=1 → your Hardcover library {"books": […]}, GET …?trending=1 → {"ids": […]}
export async function onRequestGet(context) {
  const { request, env } = scope(context);
  const params = new URL(request.url).searchParams;
  if (params.get("library")) return json(200, env.HARDCOVER_TOKEN ? await hardcoverLibrary(env) : { books: [], error: "kein Schlüssel" });
  if (params.get("trending")) return json(200, env.HARDCOVER_TOKEN ? await hardcoverTrending(env) : { ids: [], error: "kein Schlüssel" });
  return json(200, await hardcoverStatus(env));
}

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 300_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const text = (value, max) => String(value || "").slice(0, max);
  const books = (Array.isArray(body.books) ? body.books : []).slice(0, 1500)
    .map((b) => ({ key: text(b && b.key, 200), title: text(b && b.title, 200), author: text(b && b.author, 120), original: text(b && b.original, 200) }))
    .filter((b) => b.key && b.title && b.author);
  return json(200, await cachedHardcover(env, books));
}
