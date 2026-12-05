// /api/books/import  POST { profile, file, csv, books: [...] }
//   → { stand, count, added: [titles], changed: [titles], removed: [titles] }
// New Goodreads export: compare it with the table books (server/books.js).
import { checkProfile, importBooks, MAX_BOOKS } from "../../../server/books.js";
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
  if (!Array.isArray(body.books) || !body.books.length) return json(400, { error: "Keine Bücher." });
  if (body.books.length > MAX_BOOKS) return json(400, { error: "Zu viele Bücher." });
  const result = await importBooks(env.DB, body.profile, body.books, {
    file: typeof body.file === "string" ? body.file : "",
    csv: typeof body.csv === "string" ? body.csv : "",
  });
  return json(200, result);
}
