// /api/reactions: likes and comments on the others' books (server/reactions.js).
//   GET     /api/reactions                         → { reactions: [{ id, owner, target, title, author, kind, text, created }] }
//   POST    /api/reactions { as, owner, target, title, kind, text } → { reaction }   (as = your profile)
//   DELETE  /api/reactions { as, id }              → { deleted }
import { json, readJson } from "../../server/http.js";
import { canEditProfile } from "../../server/permissions.js";
import { addReaction, checkReaction, listReactions, removeReaction } from "../../server/reactions.js";
import { scope } from "../../server/scope.js";

export async function onRequestGet(context) {
  const { env } = scope(context);
  return json(200, { reactions: await listReactions(env.DB) });
}

async function body(request) {
  try {
    return await readJson(request, 10_000);
  } catch {
    return null;
  }
}

export async function onRequestPost(context) {
  const { request, env, data } = scope(context);
  const b = await body(request);
  if (!b) return json(400, { error: "Ungültige Anfrage." });
  // you write only as your own profile (the admin as any)
  if (!canEditProfile(data.user, b.as)) return json(403, { error: "Nur als dein eigenes Profil." });
  const { reaction, error } = checkReaction({ ...b, author: b.as });
  if (error) return json(400, { error });
  return json(200, { reaction: await addReaction(env.DB, reaction) });
}

export async function onRequestDelete(context) {
  const { request, env, data } = scope(context);
  const b = await body(request);
  if (!b) return json(400, { error: "Ungültige Anfrage." });
  if (!canEditProfile(data.user, b.as)) return json(403, { error: "Nur als dein eigenes Profil." });
  const deleted = await removeReaction(env.DB, b.id, (author) => author === b.as);
  return json(deleted ? 200 : 404, { deleted });
}
