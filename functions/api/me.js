// GET /api/me → who is logged in: { email, name, role, profile, credit }
// credit: who made the app, from the setting APP_CREDIT (e.g. "von …"), so no name is in the code.
// The app opens this person's profile at start and shows the others read-only (role member).
// _middleware.js has already checked the login and put the user into context.data.
// It also notes in which city you opened the app today (server/day_places.js; city only, never the IP address),
// for the engine's weather and travel measurement. Not for the demo.
import { recordPlace } from "../../server/day_places.js";
import { json } from "../../server/http.js";
import { accountName } from "../../server/permissions.js";

export async function onRequestGet({ data, env, request }) {
  const user = data.user || {};
  if (user.profile && user.role !== "demo") await recordPlace(env.DB, user.profile, request && request.cf).catch(() => false);
  return json(200, { email: user.email || "", name: await accountName(env.DB, user).catch(() => user.name || ""), role: user.role || "", profile: user.profile || "",
    credit: String((env && env.APP_CREDIT) || "").trim() });
}
