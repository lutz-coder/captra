// /api/books?profile=<id>  → all books of a profile, with the data copy (server/books.js)
//   Someone else's: only what they show (server/public_view.js), for the admin everything
//   { stand, exportFile, exportAt, books: [...], gdpr: { until, sessions, progress } | null }
import { checkProfile, readAll } from "../../../server/books.js";
import { json } from "../../../server/http.js";
import { canEditProfile } from "../../../server/permissions.js";
import { publicBooks } from "../../../server/public_view.js";
import { scope } from "../../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env, data } = scope(context);
  const profile = new URL(request.url).searchParams.get("profile");
  if (!checkProfile(profile)) return json(400, { error: "Ungültiges Profil." });
  const all = await readAll(env.DB, profile);
  return json(200, canEditProfile(data.user, profile) ? all : await publicBooks(env.DB, profile, all));
}
