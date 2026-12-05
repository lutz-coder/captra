// POST /api/series  {"books": [{"key": "bisszurmittagsstunde|meyer", "title": "…", "author": "…"}, …]}
//   → {"series": {"bisszurmittagsstunde|meyer": {"name": "The Twilight Saga", "n": 2, "original": "New Moon"}}, "pending": 40}
// Ask for series, volume and original title (server/series_check.js). n 0 = no series. pending > 0: ask again.
import { cachedSeries } from "../../server/series_check.js";
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";

const MAX_BOOKS = 1500;

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 1_000_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const books = (Array.isArray(body.books) ? body.books : []).slice(0, MAX_BOOKS)
    .filter((b) => b && typeof b.key === "string" && typeof b.title === "string")
    .map((b) => ({ key: b.key.slice(0, 200), title: b.title.slice(0, 200), author: String(b.author || "").slice(0, 120) }));
  return json(200, await cachedSeries(env, books));
}
