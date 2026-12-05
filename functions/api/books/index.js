// /api/books?profile=<id>  → all books of a profile, with the data copy (server/books.js)
//   { stand, exportFile, exportAt, books: [...], gdpr: { until, sessions, progress } | null }
import { checkProfile, readAll } from "../../../server/books.js";
import { json } from "../../../server/http.js";
import { scope } from "../../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env } = scope(context);
  const profile = new URL(request.url).searchParams.get("profile");
  if (!checkProfile(profile)) return json(400, { error: "Ungültiges Profil." });
  return json(200, await readAll(env.DB, profile));
}
