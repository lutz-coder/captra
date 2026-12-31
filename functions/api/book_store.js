// GET /api/book_store                          → {"tables": {"book_dna": {"count": 412, "about": "…"}, …}}
// GET /api/book_store?table=book_dna&q=circe&offset=0 → {"columns": […], "total": 3, "rows": […]}
// A read-only look at the stored book data (server/book_store.js).
import { json } from "../../server/http.js";
import { readStore, storeCounts } from "../../server/book_store.js";
import { scope } from "../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env, data } = scope(context);
  const admin = data.user.role === "admin";
  if (!env.DB) return json(503, { error: "Keine Datenbank verbunden" });
  const params = new URL(request.url).searchParams;
  const table = params.get("table");
  if (!table) return json(200, { tables: await storeCounts(env.DB, admin) });
  const page = await readStore(env.DB, { table, q: params.get("q") || "", offset: params.get("offset") || 0, admin });
  if (!page) return json(400, { error: "Unbekannte Tabelle" });
  return json(200, page);
}
