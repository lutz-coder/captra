// Invites (admin only, checked in _middleware.js; server/invites.js)
//   GET    /api/admin/invites → { invites: [{ id, name, email, profile, role, expires_at, … }] }
//   POST   /api/admin/invites { name, email, profile, role, userId } → { link, expires }   (the link is shown once)
//   DELETE /api/admin/invites?id=… → { ok }
import { json, readJson } from "../../../server/http.js";
import { cancelInvite, createInvite, openInvites, ROLES } from "../../../server/invites.js";
import { scope } from "../../../server/scope.js";

export async function onRequestGet(context) {
  const { env } = scope(context);
  return json(200, { invites: await openInvites(env.DB) });
}

export async function onRequestPost(context) {
  const { request, env, data } = scope(context);
  let body;
  try {
    body = await readJson(request, 10_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  const role = ROLES.includes(body.role) ? body.role : "member";
  const profile = String(body.profile || "");
  if (profile && !/^[a-z0-9-]{1,60}$/.test(profile)) return json(400, { error: "Ungültiges Profil." });
  if (!body.userId && !profile && role !== "admin") return json(400, { error: "Zu welchem Profil gehört die Person?" });
  const userId = String(body.userId || "");
  if (userId && !(await env.DB.prepare('SELECT id FROM "user" WHERE id = ?1').bind(userId).first())) {
    return json(404, { error: "Diesen Zugang gibt es nicht." });
  }
  const { token, expires } = await createInvite(env.DB, {
    name: body.name, email: body.email, profile, role, userId, createdBy: data.user.id,
  });
  const origin = String(env.APP_URL || new URL(request.url).origin).replace(/\/$/, "");
  return json(200, { link: `${origin}/invite.html#${token}`, expires });
}

export async function onRequestDelete(context) {
  const { request, env } = scope(context);
  return json(200, { ok: await cancelInvite(env.DB, new URL(request.url).searchParams.get("id") || "") });
}
