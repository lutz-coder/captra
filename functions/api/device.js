// POST /api/device → { link, expires }: a link for one more device of your own account (page "Einladen").
// Opened on the new device (or scanned there as a QR code), invite.html creates a passkey for the same account.
// It is an invite with your own user id (server/invites.js) that works once and only for DEVICE_MINUTES,
// so a link that ends up somewhere else is soon worthless.
import { json } from "../../server/http.js";
import { createInvite, DEVICE_MINUTES, inviteLink, ROLES } from "../../server/invites.js";
import { accountName } from "../../server/permissions.js";
import { scope } from "../../server/scope.js";

export async function onRequestPost(context) {
  const { request, env, data } = scope(context);
  const user = data.user;
  // The preview login has no account in the database that a passkey could belong to
  if (!user || !ROLES.includes(user.role) || user.id === "dev") return json(403, { error: "Nicht für diesen Zugang." });
  const { token, expires } = await createInvite(env.DB, {
    userId: user.id, name: await accountName(env.DB, user), profile: user.profile || "", role: user.role, createdBy: user.id, minutes: DEVICE_MINUTES,
  });
  return json(200, { link: inviteLink(env, request, token), expires });
}
