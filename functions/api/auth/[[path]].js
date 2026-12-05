// /api/auth/* → Better Auth (server/auth.js): passkey login, invites, demo password, sign-out.
import { handleAuth } from "../../../server/auth.js";

export function onRequest({ request, env }) {
  return handleAuth(env, request);
}
