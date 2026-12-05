// POST /api/review_tone  {"reviews": [{"id": "123", "rating": 4, "text": "…"}, …]}
//   → {"tone": {"123": 1}, "notes": {"123": {"p": ["figuren"], "k": ["ende"]}}, "pending": 30}
// Does your review sound more enthusiastic or more critical than the stars? (server/review_tone.js)
// pending > 0: the app asks again right away.
import { cachedTone } from "../../server/review_tone.js";
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";

const MAX_REVIEWS = 2000;

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 3_000_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const reviews = (Array.isArray(body.reviews) ? body.reviews : []).slice(0, MAX_REVIEWS)
    .filter((r) => r && r.id && typeof r.text === "string")
    .map((r) => ({ id: String(r.id).slice(0, 80), rating: Number(r.rating) || 0, text: r.text.slice(0, 5000) }));
  return json(200, await cachedTone(env, reviews));
}
