// Accounts (admin only, checked in _middleware.js)
//   GET    /api/admin/users → { users: [{ id, name, email, role, profile, passkeys, lastSeen, invitedBy, own }] }   (invitedBy: account id, own: yours)
//   DELETE /api/admin/users?id=… → { ok, shared }   removes the account with its passkeys, sessions and open invites (not the profile's books;
//          shared: another account still belongs to the profile)
import { json } from "../../../server/http.js";
import { scope } from "../../../server/scope.js";

export async function onRequestGet(context) {
  const { env, data } = scope(context);
  const { results } = await env.DB.prepare(`
    SELECT u.id, u.name, u.email, u.role, u.profile,
           (SELECT COUNT(*) FROM passkey p WHERE p.userId = u.id) AS passkeys,
           (SELECT MAX(s.updatedAt) FROM session s WHERE s.userId = u.id) AS lastSeen,
           (SELECT i.created_by FROM invites i WHERE i.profile = u.profile AND i.user_id = '' AND i.used_at > 0 ORDER BY i.used_at DESC LIMIT 1) AS invitedBy
    FROM "user" u WHERE u.role != 'demo' ORDER BY u.name`).all();
  return json(200, { users: (results || []).map((u) => ({ ...u, own: u.id === data.user.id, email: /@users\.captra\.invalid$/.test(u.email) ? "" : u.email })) });
}

export async function onRequestDelete(context) {
  const { request, env, data } = scope(context);
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!id) return json(400, { error: "Welcher Zugang?" });
  if (id === data.user.id) return json(400, { error: "Den eigenen Zugang kannst du hier nicht löschen." });
  const user = await env.DB.prepare('SELECT profile FROM "user" WHERE id = ?1').bind(id).first();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM session WHERE userId = ?1").bind(id),
    env.DB.prepare("DELETE FROM passkey WHERE userId = ?1").bind(id),
    env.DB.prepare("DELETE FROM account WHERE userId = ?1").bind(id),
    env.DB.prepare("DELETE FROM invites WHERE (created_by = ?1 OR user_id = ?1) AND used_at = 0").bind(id),
    env.DB.prepare('DELETE FROM "user" WHERE id = ?1').bind(id),
  ]);
  const left = user && user.profile ? await env.DB.prepare('SELECT COUNT(*) AS n FROM "user" WHERE profile = ?1').bind(user.profile).first() : null;
  return json(200, { ok: true, shared: Boolean(left && left.n) });
}
