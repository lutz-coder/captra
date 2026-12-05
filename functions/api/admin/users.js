// Accounts (admin only, checked in _middleware.js)
//   GET    /api/admin/users → { users: [{ id, name, email, role, profile, passkeys, lastSeen }] }
//   DELETE /api/admin/users?id=… → { ok }   removes the account with its passkeys and sessions (not the profile's books)
import { json } from "../../../server/http.js";
import { scope } from "../../../server/scope.js";

export async function onRequestGet(context) {
  const { env } = scope(context);
  const { results } = await env.DB.prepare(`
    SELECT u.id, u.name, u.email, u.role, u.profile,
           (SELECT COUNT(*) FROM passkey p WHERE p.userId = u.id) AS passkeys,
           (SELECT MAX(s.updatedAt) FROM session s WHERE s.userId = u.id) AS lastSeen
    FROM "user" u WHERE u.role != 'demo' ORDER BY u.name`).all();
  return json(200, { users: (results || []).map((u) => ({ ...u, email: /@users\.captra\.invalid$/.test(u.email) ? "" : u.email })) });
}

export async function onRequestDelete(context) {
  const { request, env, data } = scope(context);
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!id) return json(400, { error: "Welcher Zugang?" });
  if (id === data.user.id) return json(400, { error: "Den eigenen Zugang kannst du hier nicht löschen." });
  await env.DB.batch([
    env.DB.prepare("DELETE FROM session WHERE userId = ?1").bind(id),
    env.DB.prepare("DELETE FROM passkey WHERE userId = ?1").bind(id),
    env.DB.prepare("DELETE FROM account WHERE userId = ?1").bind(id),
    env.DB.prepare('DELETE FROM "user" WHERE id = ?1').bind(id),
  ]);
  return json(200, { ok: true });
}
