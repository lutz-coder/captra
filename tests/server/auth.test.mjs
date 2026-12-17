// Login (server/auth.js): invites, passkeys, the demo password, closed paths.
import assert from "node:assert/strict";
import { test } from "node:test";

import { createAuth } from "../../server/auth.js";
import { createInvite } from "../../server/invites.js";
import { fakeAuthenticator } from "./fake_authenticator.mjs";
import { fakeD1 } from "./fake_d1.mjs";
import { account, browser, logIn, ORIGIN, register, setup } from "./login_helpers.mjs";

test("an invite creates the account with its role and profile, the passkey logs in again later", async () => {
  const env = setup();
  const { token } = await createInvite(env.DB, { name: "Person 1", profile: "person-1-1", role: "admin" });
  const key = fakeAuthenticator(ORIGIN);
  const phone = browser(env);
  const created = await register(env, phone, key, token);
  assert.equal(created.status, 200, JSON.stringify(created.json));
  assert.deepEqual(await phone.user().then((u) => ({ role: u.role, profile: u.profile, name: u.name })), { role: "admin", profile: "person-1-1", name: "Person 1" });

  const laptop = browser(env);
  assert.equal(await laptop.user(), null);
  const login = await logIn(laptop, key);
  assert.equal(login.status, 200, JSON.stringify(login.json));
  assert.equal((await laptop.user()).profile, "person-1-1");
});

test("an invite link works only once", async () => {
  const env = setup();
  const { token } = await createInvite(env.DB, { name: "Person 2", profile: "person-2-1" });
  assert.equal((await register(env, browser(env), fakeAuthenticator(ORIGIN), token)).status, 200);
  const again = await browser(env).call("GET", `/api/auth/passkey/generate-register-options?context=${token}`);
  assert.equal(again.status, 400);
  const users = await env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first();
  assert.equal(users.n, 1);
});

test("joining withdraws the other open invites for the same name, not those for others or new devices", async () => {
  const env = setup();
  const first = await createInvite(env.DB, { name: "Person 2", profile: "person-2-a" });
  await createInvite(env.DB, { name: "person 2 ", profile: "person-2-b" });
  const other = await createInvite(env.DB, { name: "Person 3", profile: "person-3-a" });
  assert.equal((await register(env, browser(env), fakeAuthenticator(ORIGIN), first.token)).status, 200);
  const { results } = await env.DB.prepare("SELECT name FROM invites WHERE used_at = 0").all();
  assert.deepEqual(results.map((r) => r.name), ["Person 3"]);
  assert.equal((await register(env, browser(env), fakeAuthenticator(ORIGIN), other.token)).status, 200);
});

test("without an invite there is no way to create an account", async () => {
  const env = setup();
  const stranger = browser(env);
  assert.equal((await stranger.call("GET", "/api/auth/passkey/generate-register-options")).status, 400);
  assert.equal((await stranger.call("GET", `/api/auth/passkey/generate-register-options?context=${"a".repeat(64)}`)).status, 400);
  assert.equal((await stranger.call("POST", "/api/auth/sign-up/email", { email: "x@y.z", password: "123456789012", name: "x" })).status, 404);
  assert.equal((await stranger.call("POST", "/api/auth/sign-in/email", { email: "x@y.z", password: "123456789012" })).status, 404);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first()).n, 0);
});

test("an expired invite does not work", async () => {
  const env = setup();
  const { token } = await createInvite(env.DB, { profile: "p", now: Date.now() - 8 * 24 * 3600 * 1000 });
  assert.equal((await browser(env).call("GET", `/api/auth/passkey/generate-register-options?context=${token}`)).status, 400);
});

test("an invite for an existing user adds a second passkey to that user", async () => {
  const env = setup();
  const first = await createInvite(env.DB, { name: "Person 3", profile: "person-3" });
  const client = browser(env);
  await register(env, client, fakeAuthenticator(ORIGIN), first.token);
  const id = (await client.user()).id;
  const second = await createInvite(env.DB, { userId: id });
  const newPhone = browser(env);
  const key = fakeAuthenticator(ORIGIN);
  assert.equal((await register(env, newPhone, key, second.token)).status, 200);
  assert.equal((await newPhone.user()).id, id);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM passkey WHERE userId = ?1").bind(id).first()).n, 2);
});

test("the demo password opens the demo account, a wrong one does not", async () => {
  const env = setup({ DEMO_PASSWORD: "lesen-ist-schoen" });
  const visitor = browser(env);
  assert.equal((await visitor.call("POST", "/api/auth/demo/sign-in", { password: "falsch" })).status, 401);
  assert.equal(await visitor.user(), null);
  assert.equal((await visitor.call("POST", "/api/auth/demo/sign-in", { password: "lesen-ist-schoen" })).status, 200);
  const user = await visitor.user();
  assert.equal(user.role, "demo");
  assert.equal(user.profile, "demo");
  // the demo cannot add a passkey to the shared demo account
  assert.equal((await visitor.call("GET", "/api/auth/passkey/generate-register-options")).status, 403);
});

test("without DEMO_PASSWORD the demo is off", async () => {
  const env = setup();
  assert.equal((await browser(env).call("POST", "/api/auth/demo/sign-in", { password: "" })).status, 404);
});

test("too many wrong demo passwords are slowed down", async () => {
  const env = setup({ DEMO_PASSWORD: "lesen-ist-schoen" });
  const visitor = browser(env);
  const statuses = [];
  for (let i = 0; i < 7; i++) statuses.push((await visitor.call("POST", "/api/auth/demo/sign-in", { password: `x${i}` })).status);
  assert.ok(statuses.includes(429), statuses.join(","));
});

test("sign-out ends the session", async () => {
  const env = setup({ DEMO_PASSWORD: "lesen-ist-schoen" });
  const visitor = browser(env);
  await visitor.call("POST", "/api/auth/demo/sign-in", { password: "lesen-ist-schoen" });
  assert.ok(await visitor.user());
  assert.equal((await visitor.call("POST", "/api/auth/sign-out", {})).status, 200);
  assert.equal(await visitor.user(), null);
});

test("without a secret the login refuses to start", () => {
  assert.throws(() => createAuth({ DB: fakeD1() }, new Request(ORIGIN)), /BETTER_AUTH_SECRET/);
});

// Edges found by a mutation test
test("the demo password: empty, too long or wrong are refused", async () => {
  const env = setup({ DEMO_PASSWORD: "x".repeat(200) });
  const visitor = browser(env);
  assert.equal((await visitor.call("POST", "/api/auth/demo/sign-in", { password: "" })).status, 401);
  assert.equal((await visitor.call("POST", "/api/auth/demo/sign-in", { password: "x".repeat(201) })).status, 401, "over 200 characters");
  assert.equal((await visitor.call("POST", "/api/auth/demo/sign-in", { password: "x".repeat(200) })).status, 200, "exactly 200 is fine");
});

test("closed auth paths: unknown ones 404, user paths need a login", async () => {
  const visitor = browser(setup());
  assert.equal((await visitor.call("POST", "/api/auth/sign-up/email", { email: "a@b.c", password: "12345678", name: "A" })).status, 404);
  assert.equal((await visitor.call("GET", "/api/auth/passkey/list-user-passkeys")).status, 401);
  assert.equal((await visitor.call("GET", "/api/auth/list-sessions")).status, 401);
});

test("the secret must have at least 32 characters", () => {
  assert.throws(() => createAuth({ DB: fakeD1(), BETTER_AUTH_SECRET: "x".repeat(31) }, new Request("https://a.example")), /too short/);
  assert.ok(createAuth({ DB: fakeD1(), BETTER_AUTH_SECRET: "x".repeat(32) }, new Request("https://b.example")));
});

test("invites: checked role, profile and token, used once, cancelled by its short id", async () => {
  const { findInvite, useInvite, cancelInvite, openInvites, withdrawOthers, INVITE_DAYS } = await import("../../server/invites.js");
  const db = fakeD1();
  await assert.rejects(createInvite(db, { role: "demo" }), /Unknown role/);
  await assert.rejects(createInvite(db, { profile: "Person 2" }), /Invalid profile/);
  await assert.rejects(createInvite(db, { profile: "x-person-2!" }), /Invalid profile/);
  const now = Date.UTC(2026, 11, 1);
  const { token, expires } = await createInvite(db, { name: "Ben", email: "Ben@Example.org", profile: "person-2", now });
  assert.equal(expires, now + INVITE_DAYS * 24 * 60 * 60 * 1000);
  assert.equal((await findInvite(db, token, now)).email, "ben@example.org");
  assert.equal(await findInvite(db, `${token}0`, now), null, "65 characters");
  assert.equal(await findInvite(db, `x${token.slice(1)}`, now), null, "not hex");
  assert.equal(await findInvite(db, 12, now), null);
  assert.equal(await findInvite(db, token, expires), null, "expired at the end");
  const [open] = await openInvites(db, now);
  assert.equal(open.id.length, 16);
  assert.equal(await cancelInvite(db, open.id.slice(0, 15)), false);
  assert.equal(await cancelInvite(db, `${open.id}0`), false);
  assert.equal(await cancelInvite(db, "g".repeat(16)), false);
  assert.equal(await useInvite(db, token, now), true);
  assert.equal(await useInvite(db, token, now), false, "only once");
  assert.equal(await cancelInvite(db, open.id), false, "a used invite is not cancelled");
  // an invite for a new device withdraws nothing, an unnamed one neither
  assert.equal(await withdrawOthers(db, { name: "Ben", user_id: "u1", token_hash: "h" }), 0);
  assert.equal(await withdrawOthers(db, { name: "", user_id: "", token_hash: "h" }), 0);
  const second = await createInvite(db, { name: "Clara", now });
  const [openSecond] = await openInvites(db, now);
  assert.equal(await cancelInvite(db, openSecond.id), true);
  assert.equal(await findInvite(db, second.token, now), null);
});

test("a device link from your own account adds a passkey to it, works once and only 15 minutes", async () => {
  const { onRequestPost } = await import("../../functions/api/device.js");
  const { findInvite } = await import("../../server/invites.js");
  const env = setup();
  const phone = await account(env, { profile: "person-4", name: "Person 4" });
  const user = await phone.user();
  const response = await onRequestPost({ request: new Request(`${ORIGIN}/api/device`, { method: "POST" }), env, data: { user } });
  const { link, expires } = await response.json();
  assert.ok(link.startsWith(`${ORIGIN}/invite.html#`));
  const token = link.split("#")[1];
  assert.ok(Math.abs(expires - Date.now() - 15 * 60_000) < 5000);
  assert.equal(await findInvite(env.DB, token, Date.now() + 16 * 60_000), null, "gone after 15 minutes");
  const laptop = browser(env);
  assert.equal((await register(env, laptop, fakeAuthenticator(ORIGIN), token)).status, 200);
  assert.equal((await laptop.user()).id, user.id);
  const again = await browser(env).call("GET", `/api/auth/passkey/generate-register-options?context=${token}`);
  assert.equal(again.status, 400, "a used link does not work twice");
  const dev = await onRequestPost({ request: new Request(`${ORIGIN}/api/device`, { method: "POST" }), env, data: { user: { id: "dev", role: "admin" } } });
  assert.equal(dev.status, 403);
});
