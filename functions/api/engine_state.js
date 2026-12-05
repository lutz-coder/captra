// GET /api/engine_state?profile=<id>  → what the engine learned last (server/engine_state.js)
//   { computed, training, hardcover, report } or {} (nothing computed yet)
import { checkProfile } from "../../server/books.js";
import { json } from "../../server/http.js";
import { readEngineState } from "../../server/engine_state.js";
import { scope } from "../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env } = scope(context);
  const profile = new URL(request.url).searchParams.get("profile");
  if (!checkProfile(profile)) return json(400, { error: "Ungültiges Profil." });
  return json(200, (await readEngineState(env.DB, profile)) || {});
}
