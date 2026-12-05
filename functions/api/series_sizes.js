// POST /api/series_sizes  {"series": [{"name": "The Hunger Games", "author": "Suzanne Collins"}, …]}
//   → {"sizes": {"thehungergames|collins": {"total": 4, "finished": true}}, "pending": 0}
// Number of volumes per series (server/series_sizes.js). pending > 0: the app asks again right away.
import { cachedSizes } from "../../server/series_sizes.js";
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 200_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const series = (Array.isArray(body.series) ? body.series : []).slice(0, 300)
    .filter((s) => s && typeof s.name === "string" && s.name.trim())
    .map((s) => ({ name: s.name.slice(0, 120), author: String(s.author || "").slice(0, 120) }));
  return json(200, await cachedSizes(env, series));
}
