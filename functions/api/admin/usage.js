// GET /api/admin/usage?days=30 → { days, since, rows: [{ feature, count, days }] }   (admin only, checked in _middleware.js)
import { json } from "../../../server/http.js";
import { scope } from "../../../server/scope.js";
import { readCounts } from "../../../server/usage.js";

export async function onRequestGet(context) {
  const { request, env } = scope(context);
  const days = Number(new URL(request.url).searchParams.get("days"));
  return json(200, await readCounts(env.DB, [7, 30, 365].includes(days) ? days : 30));
}
