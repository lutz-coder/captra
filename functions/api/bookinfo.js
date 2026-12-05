// /api/bookinfo?title=…&author=…  → {"pages": 352, "author": "…", "year": 1945} or {"pages": null}
// For books the Goodreads widget shows that are not in the export yet (server/book_info.js).
import { cachedInfo } from "../../server/book_info.js";
import { json } from "../../server/http.js";
import { scope } from "../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env } = scope(context);
  const params = new URL(request.url).searchParams;
  const title = (params.get("title") || "").slice(0, 300);
  if (!title) return json(400, { error: "title fehlt" });
  const found = await cachedInfo(env.DB, title, (params.get("author") || "").slice(0, 200), Date.now(), fetch, env);
  return json(200, found || { pages: null });
}
