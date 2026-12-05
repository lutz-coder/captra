// /api/covers/retry: forgets every "no cover found", so the next display searches again.
import { json } from "../../../server/http.js";
import { scope } from "../../../server/scope.js";

export async function onRequestPost(context) {
  const { env } = scope(context);
  const result = await env.DB.prepare("DELETE FROM covers WHERE url = ''").run();
  return json(200, { count: result.meta.changes || 0 });
}
