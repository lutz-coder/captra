// GET /api/invite?token=… → { valid, name, newAccount } for the invite page (public/invite.html).
// Says only whether the link still works and whom it greets; the token itself stays a secret.
import { json } from "../../server/http.js";
import { findInvite } from "../../server/invites.js";

export async function onRequestGet({ request, env }) {
  const invite = await findInvite(env.DB, new URL(request.url).searchParams.get("token") || "");
  if (!invite) return json(200, { valid: false });
  return json(200, { valid: true, name: invite.name || "", newAccount: !invite.user_id });
}
