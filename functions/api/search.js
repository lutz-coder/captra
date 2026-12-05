// GET /api/search?q=<title or author> → { books: [...] } (server/search.js)
import { json } from "../../server/http.js";
import { searchBooks } from "../../server/search.js";
import { scope } from "../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env } = scope(context);
  const q = new URL(request.url).searchParams.get("q") || "";
  return json(200, await searchBooks(env, q));
}
