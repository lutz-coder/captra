// GET /api/me → who is logged in: { email, name, role, profile }
// The app opens this person's profile at start and shows the others read-only (role member).
// _middleware.js has already checked the login and put the user into context.data.
import { json } from "../../server/http.js";

export function onRequestGet({ data }) {
  const user = data.user || {};
  return json(200, { email: user.email || "", name: user.name || "", role: user.role || "", profile: user.profile || "" });
}
