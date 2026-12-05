// "Leute wie du" (server/people.js): books from other people's reading lists that also contain your
// favourite books.
//   POST /api/recs/people  {"favourites": [{"title": "…", "author": "…", "original": "…"}], "exclude": ["Title – Author", …]}
//        → {"books": [new in the pool], "favourites": ["Title", …], "lists": 9}
import { json, readJson } from "../../../server/http.js";
import { FAVOURITES_PER_CALL, peopleLikeYou } from "../../../server/people.js";
import { scope } from "../../../server/scope.js";

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 100_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage" });
  }
  const text = (value, max) => String(value || "").slice(0, max);
  const favourites = (Array.isArray(body.favourites) ? body.favourites : []).slice(0, FAVOURITES_PER_CALL)
    .map((f) => ({ title: text(f && f.title, 200), author: text(f && f.author, 120), original: text(f && f.original, 200) })).filter((f) => f.title && f.author);
  const exclude = (Array.isArray(body.exclude) ? body.exclude : []).slice(0, 1500).map((e) => text(e, 160));
  if (!favourites.length) return json(400, { error: "Keine Lieblingsbücher mitgeschickt." });
  try {
    return json(200, await peopleLikeYou(env, { favourites, exclude }));
  } catch (error) {
    console.warn("Leute wie du: fehlgeschlagen", error.message);
    return json(502, { error: `Open Library nicht erreichbar: ${error.message}` });
  }
}
