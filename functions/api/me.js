// GET /api/me → who is logged in: { email, name, role, profile, credit }
// credit: who made the app, from the setting APP_CREDIT (e.g. "von …"), so no name is in the code.
// The app opens this person's profile at start and shows the others read-only (role member).
// _middleware.js has already checked the login and put the user into context.data.
import { json } from "../../server/http.js";

export function onRequestGet({ data, env }) {
  const user = data.user || {};
  return json(200, { email: user.email || "", name: user.name || "", role: user.role || "", profile: user.profile || "",
    credit: String((env && env.APP_CREDIT) || "").trim() });
}
