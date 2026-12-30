// /api/usage: how often parts of captra are used, totals only (server/usage.js).
//   POST /api/usage { counts: { "page:overview": 3 } } → { ok }
// Reading them: /api/admin/usage
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";
import { addCounts } from "../../server/usage.js";

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let body;
  try {
    body = await readJson(request, 10_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  await addCounts(env.DB, (body || {}).counts);
  return json(200, { ok: true });
}
