// Helpers for tests that need a logged-in user: a browser with cookies, passkey registration and login.
import assert from "node:assert/strict";

import { currentUser, createAuth, handleAuth } from "../../server/auth.js";
import { createInvite } from "../../server/invites.js";
import { fakeAuthenticator } from "./fake_authenticator.mjs";
import { fakeD1 } from "./fake_d1.mjs";

export const ORIGIN = "https://captra.example";

export function setup(extra = {}) {
  return { DB: fakeD1(), DEMO_DB: fakeD1(), BETTER_AUTH_SECRET: "x".repeat(40), APP_URL: ORIGIN, ...extra };
}

// A browser: keeps cookies between requests
export function browser(env) {
  const jar = new Map();
  async function call(method, path, body) {
    const headers = { Origin: ORIGIN, "cf-connecting-ip": "1.2.3.4" };
    if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (body) headers["Content-Type"] = "application/json";
    const request = new Request(`${ORIGIN}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const response = await handleAuth(env, request);
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(";");
      const [name, ...rest] = pair.split("=");
      const value = rest.join("=");
      if (!value || attributes.some((a) => /max-age=0/i.test(a.trim()))) jar.delete(name.trim());
      else jar.set(name.trim(), value);
    }
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, json };
  }
  async function user() {
    const headers = new Headers({ Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") });
    return currentUser(createAuth(env, new Request(ORIGIN)), { headers });
  }
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  return { call, user, jar, cookie };
}

export async function register(env, client, key, token) {
  const options = await client.call("GET", `/api/auth/passkey/generate-register-options?context=${token}`);
  assert.equal(options.status, 200, JSON.stringify(options.json));
  return client.call("POST", "/api/auth/passkey/verify-registration", { response: key.register(options.json), createSession: true });
}

export async function logIn(client, key) {
  const options = await client.call("GET", "/api/auth/passkey/generate-authenticate-options");
  assert.equal(options.status, 200);
  return client.call("POST", "/api/auth/passkey/verify-authentication", { response: key.authenticate(options.json) });
}


// A logged-in browser for a new account with this role and profile
export async function account(env, { role = "member", profile = "", name = "" } = {}) {
  const { token } = await createInvite(env.DB, { role, profile, name: name || profile });
  const client = browser(env);
  const result = await register(env, client, fakeAuthenticator(ORIGIN), token);
  assert.equal(result.status, 200, JSON.stringify(result.json));
  return client;
}
