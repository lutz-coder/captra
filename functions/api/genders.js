// POST /api/genders  {"authors": ["Sally Rooney", "Iny Lorentz", …]}
//   → {"genders": {"Sally Rooney": "w", "Iny Lorentz": "x"}, "pending": 30}
// Gender of authors from Wikidata for "Autorinnen & Autoren" (server/author_genders.js).
// pending > 0: not everything looked up yet, the app asks again right away.
import { cachedGenders } from "../../server/author_genders.js";
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";

const MAX_AUTHORS = 1500;

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 200_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const authors = [...new Set((Array.isArray(body.authors) ? body.authors : []).map((a) => String(a || "").trim().slice(0, 200)).filter(Boolean))]
    .slice(0, MAX_AUTHORS);
  return json(200, await cachedGenders(env, authors));
}
