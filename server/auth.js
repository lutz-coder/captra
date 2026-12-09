// Login with Better Auth (https://better-auth.com): passkeys (Face ID, Touch ID, a security key …),
// long sessions, users and sessions in the D1 database. Replaces Cloudflare Access (until 3.21).
//
// Who gets in:
//   - People with an invite (server/invites.js). The invite link lets them create a passkey; after that they
//     log in with the passkey. There is no sign-up and no password login for real accounts.
//   - The demo: a shared password (secret DEMO_PASSWORD) opens the demo account. It sees only the demo
//     database (DEMO_DB), see server/permissions.js.
//
// Roles (user.role): admin (edits everything, invites people), member (edits only their own profile,
// may look at the others), demo.
//
// Settings (Cloudflare Pages → Settings → Variables and Secrets, set by the deploy workflow):
//   BETTER_AUTH_SECRET  secret, at least 32 random characters: signs the session cookies
//   DEMO_PASSWORD       secret, optional: without it the demo is switched off
//   APP_URL             optional, e.g. "https://captra.pages.dev": the address passkeys are bound to.
//                       Without it the address of the request is used (fine for *.pages.dev and the preview).

import { betterAuth } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { passkey } from "@better-auth/passkey";
import { findInvite, useInvite, withdrawOthers } from "./invites.js";

export const DEMO_EMAIL = "demo@captra.invalid";
export const DEMO_PROFILE = "demo";
export const SESSION_DAYS = 365;
const DAY_SECONDS = 24 * 60 * 60;

// Auth paths the app uses. Everything else Better Auth offers (password sign-up, email change …) stays closed.
export const OPEN_PATHS = {
  "GET /get-session": "any",
  "POST /sign-out": "any",
  "GET /passkey/generate-authenticate-options": "any",
  "POST /passkey/verify-authentication": "any",
  "GET /passkey/generate-register-options": "invite-or-user",
  "POST /passkey/verify-registration": "invite-or-user",
  "GET /passkey/list-user-passkeys": "user",
  "POST /passkey/delete-passkey": "user",
  "POST /passkey/update-passkey": "user",
  "GET /list-sessions": "user",
  "POST /revoke-session": "user",
  "POST /revoke-other-sessions": "user",
  "POST /demo/sign-in": "any",
};

function appUrl(env, request) {
  const configured = String(env.APP_URL || "").replace(/\/$/, "");
  return configured || new URL(request.url).origin;
}

// Constant-time comparison of two strings via HMAC (no early exit on the first different character)
async function sameSecret(a, b) {
  const key = await crypto.subtle.importKey("raw", crypto.getRandomValues(new Uint8Array(32)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const [x, y] = await Promise.all([a, b].map((t) => crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(t)))));
  const p = new Uint8Array(x);
  const q = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < p.length; i++) diff |= p[i] ^ q[i];
  return diff === 0;
}

// The demo account: one shared login, opened by a password. No password hash in the database:
// the password itself is a secret of the site (DEMO_PASSWORD), compared without timing leaks.
function demoLogin(env) {
  return {
    id: "captra-demo",
    endpoints: {
      demoSignIn: createAuthEndpoint("/demo/sign-in", { method: "POST" }, async (ctx) => {
        const password = String((ctx.body || {}).password || "");
        if (!env.DEMO_PASSWORD || !env.DEMO_DB) throw new APIError("NOT_FOUND", { message: "The demo is switched off." });
        if (!password || password.length > 200 || !(await sameSecret(password, env.DEMO_PASSWORD))) {
          throw new APIError("UNAUTHORIZED", { message: "Wrong password." });
        }
        let user = await ctx.context.internalAdapter.findUserByEmail(DEMO_EMAIL);
        user = user ? user.user : await ctx.context.internalAdapter.createUser({
          email: DEMO_EMAIL, name: "Demo", emailVerified: true, role: "demo", profile: DEMO_PROFILE,
        });
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ ok: true });
      }),
    },
    rateLimit: [{ pathMatcher: (path) => path === "/demo/sign-in", window: 60, max: 5 }],
  };
}

// Passkey registration without a session needs an invite: resolveUser checks it, afterVerification uses it up.
function inviteRegistration(env) {
  return {
    requireSession: false,
    async resolveUser({ context }) {
      const invite = await findInvite(env.DB, context);
      if (!invite) throw new APIError("BAD_REQUEST", { message: "This invite link is not valid (any more)." });
      const name = invite.name || invite.profile || "captra";
      return { id: invite.user_id || `invite-${invite.token_hash.slice(0, 16)}`, name, displayName: name };
    },
    async afterVerification({ ctx, context }) {
      if (!context) return undefined;   // a logged-in user adding another passkey
      const invite = await findInvite(env.DB, context);
      if (!invite || !(await useInvite(env.DB, context))) throw new APIError("BAD_REQUEST", { message: "This invite link was already used." });
      if (invite.user_id) {
        const existing = await ctx.context.internalAdapter.findUserById(invite.user_id);
        if (!existing) throw new APIError("BAD_REQUEST", { message: "The account of this invite no longer exists." });
        return { userId: existing.id };
      }
      const email = invite.email || `${invite.profile || crypto.randomUUID()}@users.captra.invalid`;
      const taken = await ctx.context.internalAdapter.findUserByEmail(email);
      if (taken) throw new APIError("BAD_REQUEST", { message: "There is already an account for this email." });
      const user = await ctx.context.internalAdapter.createUser({
        email, name: invite.name || invite.profile, emailVerified: false, role: invite.role, profile: invite.profile,
      });
      await withdrawOthers(env.DB, invite);
      return { userId: user.id };
    },
  };
}

// Setting Better Auth up costs some CPU time: keep one instance per address and environment
const instances = new Map();

export function createAuth(env, request) {
  const url = appUrl(env, request);
  const cached = instances.get(url);
  if (cached && cached.env === env) return cached.auth;
  const auth = buildAuth(env, url);
  instances.set(url, { env, auth });
  return auth;
}

function buildAuth(env, url) {
  const secret = env.BETTER_AUTH_SECRET || (env.DEV_LOGIN === "1" ? "preview-only-secret-not-for-production-use" : "");
  if (!secret || secret.length < 32) throw new Error("BETTER_AUTH_SECRET is missing or too short");
  return betterAuth({
    appName: "captra",
    baseURL: url,
    basePath: "/api/auth",
    secret,
    database: env.DB,
    trustedOrigins: [url],
    telemetry: { enabled: false },
    emailAndPassword: { enabled: false },
    session: {
      expiresIn: SESSION_DAYS * DAY_SECONDS,   // stays logged in for a year …
      updateAge: DAY_SECONDS,                  // … counted from the last day the app was used
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    user: {
      additionalFields: {
        role: { type: "string", defaultValue: "member", input: false },
        profile: { type: "string", defaultValue: "", input: false },
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/passkey/verify-authentication": { window: 60, max: 10 },
        "/passkey/generate-register-options": { window: 60, max: 10 },
        "/passkey/verify-registration": { window: 60, max: 10 },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
      useSecureCookies: url.startsWith("https://"),
    },
    plugins: [
      passkey({
        rpID: new URL(url).hostname,
        rpName: "captra",
        origin: url,
        authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
        registration: inviteRegistration(env),
      }),
      demoLogin(env),
    ],
  });
}

// The logged-in user for a request: { id, email, name, role, profile } or null
export async function currentUser(auth, request) {
  const found = await auth.api.getSession({ headers: request.headers }).catch(() => null);
  if (!found || !found.user) return null;
  const { id, email, name, role, profile } = found.user;
  return { id, email, name, role: role || "member", profile: profile || "" };
}

// /api/auth/*: only the paths in OPEN_PATHS reach Better Auth
export async function handleAuth(env, request) {
  const auth = createAuth(env, request);
  const path = new URL(request.url).pathname.replace(/^\/api\/auth/, "") || "/";
  const rule = OPEN_PATHS[`${request.method} ${path}`];
  if (!rule) return Response.json({ error: "Not found" }, { status: 404 });
  if (rule !== "any") {
    const user = await currentUser(auth, request);
    if (user && user.role === "demo") return Response.json({ error: "Not in the demo" }, { status: 403 });
    if (rule === "user" && !user) return Response.json({ error: "Not logged in" }, { status: 401 });
  }
  return auth.handler(request);
}
