// /api/cover?id=…&isbn=…&title=…&author=…  → the image or 404 (then the app shows the placeholder)
import { coverResponse } from "../../server/cover_cache.js";
import { scope } from "../../server/scope.js";

export function onRequestGet(context) {
  const { request, env } = scope(context);
  return coverResponse(new URL(request.url).searchParams, env.DB, fetch, Date.now(), env);   // with env (Hardcover)
}
