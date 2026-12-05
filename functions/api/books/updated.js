// /api/books/updated?profile=<id>  → { stand }: small and fast, so a device notices whether it must reload
import { checkProfile, readUpdated } from "../../../server/books.js";
import { json } from "../../../server/http.js";
import { scope } from "../../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env } = scope(context);
  const profile = new URL(request.url).searchParams.get("profile");
  if (!checkProfile(profile)) return json(400, { error: "Ungültiges Profil." });
  return json(200, { updated: await readUpdated(env.DB, profile) });
}
