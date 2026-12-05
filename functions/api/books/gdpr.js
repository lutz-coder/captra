// /api/books/gdpr  POST { profile, until, sessions: [...], progress: [...] }  → { stand, sessions, progress }
// Your Goodreads data copy: replaces the profile's reading sessions and progress (server/books.js).
import { checkProfile, importGdpr } from "../../../server/books.js";
import { json, readJson } from "../../../server/http.js";
import { canEditProfile } from "../../../server/permissions.js";
import { scope } from "../../../server/scope.js";

export async function onRequestPost(context) {
  const { request, env, data } = scope(context);
  let body;
  try {
    body = await readJson(request, 30_000_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  if (!checkProfile(body.profile)) return json(400, { error: "Ungültiges Profil." });
  if (!canEditProfile(data.user, body.profile)) return json(403, { error: "Dieses Profil darfst du nur ansehen." });
  return json(200, await importGdpr(env.DB, body.profile, body));
}
