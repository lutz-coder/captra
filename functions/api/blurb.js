// /api/blurb?isbn=…&title=…&author=…  → {"text": "Blurb …", "year": 1973, "pages": 304}
// (empty: "" or null). For the sheet that opens when a book is tapped (server/blurb.js).
import { cachedDetails } from "../../server/blurb.js";
import { json } from "../../server/http.js";
import { scope } from "../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env } = scope(context);
  const params = new URL(request.url).searchParams;
  const title = (params.get("title") || "").slice(0, 300);
  if (!title) return json(400, { error: "title fehlt" });
  const isbn = (params.get("isbn") || "").replace(/[^0-9X]/gi, "").slice(0, 13);
  return json(200, await cachedDetails(env.DB, isbn, title, (params.get("author") || "").slice(0, 200)));
}
