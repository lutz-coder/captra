// /api/books/updated?profile=<id>  → { stand }: small and fast, so a device notices whether it must reload
import { checkProfile, readUpdated } from "../../../server/books.js";
import { json } from "../../../server/http.js";
import { canEditProfile } from "../../../server/permissions.js";
import { publicUpdated } from "../../../server/public_view.js";
import { scope } from "../../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env, data } = scope(context);
  const profile = new URL(request.url).searchParams.get("profile");
  if (!checkProfile(profile)) return json(400, { error: "Ungültiges Profil." });
  const updated = await readUpdated(env.DB, profile);
  return json(200, { updated: canEditProfile(data.user, profile) ? updated : await publicUpdated(env.DB, profile, updated) });
}
