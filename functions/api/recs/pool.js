// Book pool for the suggestions (server/pool.js)
//   GET  /api/recs/pool  → {"books": [{key, title, author, year, pages, isbn, langs, source, added}]}
//   POST /api/recs/pool  {"profile": "…", "moods": ["leicht"], "language": "de", "exclude": ["Title – Author", …]}
//        → {"books": [newly found], "suggested": 15}   (the AI suggests, Open Library checks)
import { json, readJson } from "../../../server/http.js";
import { discover, poolBooks } from "../../../server/pool.js";
import { scope } from "../../../server/scope.js";

export async function onRequestGet(context) {
  const { env } = scope(context);
  return json(200, { books: await poolBooks(env.DB) });
}

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 100_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const text = (value, max) => String(value || "").slice(0, max);
  const query = {
    profile: text(body.profile, 4000),
    moods: (Array.isArray(body.moods) ? body.moods : []).slice(0, 8).map((m) => text(m, 60)),
    language: ["de", "en"].includes(body.language) ? body.language : "",
    exclude: (Array.isArray(body.exclude) ? body.exclude : []).slice(0, 450).map((e) => text(e, 80)),
  };
  try {
    return json(200, await discover(env, query));
  } catch (error) {
    const status = error && error.status ? error.status : 0;
    console.warn("Vorschläge: Suche fehlgeschlagen", error.message);
    return json(502, { error: status === 429 ? "Das kostenlose KI-Limit ist gerade erreicht. Probier es später nochmal." : `KI nicht erreichbar: ${error.message}` });
  }
}
