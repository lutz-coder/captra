// Runs before every request to /api/…: no data without a valid login (server/auth.js),
// and only what the role allows (server/permissions.js).
import { createAuth, currentUser } from "../../server/auth.js";
import { useGoogleKey } from "../../server/cover_sources.js";
import { json } from "../../server/http.js";
import { checkRoute, devNoLogin } from "../../server/permissions.js";

// The login itself, the invite page and the way back from Spotify's sign-in (server/spotify.js) work without a session
const PUBLIC = [/^\/api\/auth\//, /^\/api\/invite$/, /^\/api\/spotify\/callback$/];

const DEV_USER = { id: "dev", email: "dev@localhost", name: "Dev", role: "admin", profile: "" };

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (PUBLIC.some((re) => re.test(url.pathname))) return context.next();

  // Changing requests only from the app itself (a second guard next to the SameSite cookie)
  if (request.method !== "GET" && request.method !== "HEAD") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin && origin !== String(env.APP_URL || "").replace(/\/$/, "")) {
      return json(403, { error: "Wrong origin." });
    }
  }

  let user = null;
  try {
    user = devNoLogin(env, url) ? DEV_USER : await currentUser(createAuth(env, request), request);
  } catch (error) {
    console.error("Login could not be checked:", error.message);
  }
  if (!user) return json(401, { error: "Nicht angemeldet.", login: true });
  const refused = checkRoute(user, request.method, url.pathname);
  if (refused) return json(403, { error: refused });

  context.data.user = user;
  context.data.email = user.email;
  // The demo works in its own database: everything it changes is gone the next night
  if (user.role === "demo") {
    if (!env.DEMO_DB) return json(403, { error: "The demo is switched off." });
    context.data.env = { ...env, DB: env.DEMO_DB, GEMINI_API_KEY: "", GROQ_API_KEY: "", AI: undefined, GITHUB_ENGINE_TOKEN: "" };
  }
  useGoogleKey(env.GOOGLE_BOOKS_KEY);
  try {
    return await context.next();
  } catch (error) {
    console.error(`Error at ${url.pathname}:`, error.stack || error.message);
    return json(500, { error: "Fehler auf dem Server." });
  }
}
