// /api/books/clear  POST { profile, what: "books" | "gdpr" | "all" }  → { stand }
// Delete the books, the data copy or everything of a profile (Daten & Import, delete profile).
import { checkProfile, clear } from "../../../server/books.js";
import { json, readJson } from "../../../server/http.js";
import { canEditProfile } from "../../../server/permissions.js";
import { scope } from "../../../server/scope.js";

export async function onRequestPost(context) {
  const { request, env, data } = scope(context);
  let body;
  try {
    body = await readJson(request, 10_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  if (!checkProfile(body.profile) || !["books", "gdpr", "all"].includes(body.what)) return json(400, { error: "Ungültige Anfrage." });
  if (!canEditProfile(data.user, body.profile)) return json(403, { error: "Dieses Profil darfst du nur ansehen." });
  return json(200, await clear(env.DB, body.profile, body.what));
}
