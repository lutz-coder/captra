// POST /api/dna  {"books": [{"id": "123", "title": "…", "author": "…", "year": 2020}, …]}
//   → {"dna": {"123": {"known": true, "axes": [3,2,4,4,2,1,1], "tags": ["familie"]}}, "pending": 40}
// Book DNA for the suggestions (server/dna.js). pending > 0: the app asks again right away.
import { cachedDna } from "../../server/dna.js";
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";

const MAX_BOOKS = 2000;

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 600_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const books = (Array.isArray(body.books) ? body.books : []).slice(0, MAX_BOOKS)
    .filter((b) => b && b.id && b.title)
    .map((b) => ({ id: String(b.id).slice(0, 80), title: String(b.title).slice(0, 300), author: String(b.author || "").slice(0, 200),
      year: Number.isFinite(b.year) ? b.year : null }));
  return json(200, await cachedDna(env, books));
}
