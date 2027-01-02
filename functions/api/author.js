// POST /api/author  {"author": "Sally Rooney", "titles": ["Normal People", …]}
//   → {"gender": "w", "country": "IE"}
// Asks Wikidata anew about one person, after a correction there (server/author_again.js).
import { lookUpAgain } from "../../server/author_again.js";
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";

const MAX_TITLES = 200;

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 100_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const author = String(body.author || "").trim().slice(0, 200);
  const titles = (Array.isArray(body.titles) ? body.titles : []).slice(0, MAX_TITLES).map((t) => String(t || "").slice(0, 300)).filter(Boolean);
  if (!author) return json(400, { error: "Ungültige Anfrage" });
  const found = await lookUpAgain(env.DB, author, titles);
  return found ? json(200, found) : json(502, { error: "Wikidata ist gerade nicht erreichbar." });
}
