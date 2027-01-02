// Invites of the person logged in (page "Einladen", ui/pages/invite.js). Everyone may invite, always as a member.
//   GET    /api/invites → { invites: [{ id, created_at, expires_at }], most, invitedBy }   only your own open ones
//          most: how many may be open at once (0 = no limit), invitedBy: profile of the person who invited you ("" = nobody)
//   POST   /api/invites → { link, expires }   (the link is shown once)
//   DELETE /api/invites?id=… → { ok }         only your own
import { json } from "../../server/http.js";
import { cancelInvite, createInvite, inviteLink, inviterOf, newProfileId, OPEN_INVITES, ownInvites, ROLES } from "../../server/invites.js";
import { scope } from "../../server/scope.js";

const mayInvite = (user) => Boolean(user) && ROLES.includes(user.role);
const refused = () => json(403, { error: "Nicht für diesen Zugang." });
const mostOpen = (user) => (user.role === "admin" ? 0 : OPEN_INVITES);

export async function onRequestGet(context) {
  const { env, data: { user } } = scope(context);
  if (!mayInvite(user)) return refused();
  const [invites, inviter] = await Promise.all([ownInvites(env.DB, user.id), inviterOf(env.DB, user.profile)]);
  return json(200, { invites, most: mostOpen(user), invitedBy: (inviter && inviter.profile) || "" });
}

export async function onRequestPost(context) {
  const { request, env, data: { user } } = scope(context);
  if (!mayInvite(user)) return refused();
  const most = mostOpen(user);
  if (most && (await ownInvites(env.DB, user.id)).length >= most) {
    return json(409, { error: `Du hast schon ${most} offene Einladungen. Zieh eine zurück oder warte, bis eine angenommen ist.` });
  }
  const { token, expires } = await createInvite(env.DB, { profile: newProfileId(), createdBy: user.id });
  return json(200, { link: inviteLink(env, request, token), expires });
}

export async function onRequestDelete(context) {
  const { request, env, data: { user } } = scope(context);
  if (!mayInvite(user)) return refused();
  return json(200, { ok: await cancelInvite(env.DB, new URL(request.url).searchParams.get("id") || "", user.id) });
}
