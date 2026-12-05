// Roles, checked on the server (server/permissions.js, functions/api/_middleware.js):
// admin changes everything, a member only their own profile, the demo only the demo database.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as middleware from "../../functions/api/_middleware.js";
import * as booksImport from "../../functions/api/books/import.js";
import * as booksClear from "../../functions/api/books/clear.js";
import * as books from "../../functions/api/books/index.js";
import * as sync from "../../functions/api/sync.js";
import * as me from "../../functions/api/me.js";
import * as ai from "../../functions/api/ai.js";
import * as adminInvites from "../../functions/api/admin/invites.js";
import * as adminUsers from "../../functions/api/admin/users.js";
import { canEditProfile, checkRoute, filterSyncChanges, mergeOwnProfileRow } from "../../server/permissions.js";
import { writeEntries } from "../../server/store.js";
import { account, browser, ORIGIN, setup } from "./login_helpers.mjs";

const ROUTES = {
  "/api/books/import": booksImport, "/api/books/clear": booksClear, "/api/books": books, "/api/sync": sync, "/api/me": me,
  "/api/ai": ai, "/api/admin/invites": adminInvites, "/api/admin/users": adminUsers,
};

// Like Cloudflare Pages: the middleware first, then the handler for the path and method
async function api(env, client, method, path, body) {
  const headers = { Origin: ORIGIN };
  if (client) headers.Cookie = client.cookie();
  if (body) headers["Content-Type"] = "application/json";
  const request = new Request(`${ORIGIN}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const module = ROUTES[new URL(request.url).pathname];
  const context = { request, env, data: {}, params: {}, waitUntil: () => {} };
  context.next = async () => {
    const name = `onRequest${method[0]}${method.slice(1).toLowerCase()}`;
    return (module[name] || module.onRequest)(context);
  };
  const response = await middleware.onRequest(context);
  return { status: response.status, json: await response.json().catch(() => null) };
}

const BOOK = { id: "1", title: "Circe", author: "Madeline Miller", shelf: "read" };
const profiles = (...ids) => JSON.stringify(ids.map((id) => ({ id, name: id })));

async function world() {
  const env = setup({ DEMO_PASSWORD: "lesen-ist-schoen" });
  await writeEntries(env.DB, [{ key: "lesestatistik_profiles", value: profiles("anna", "ben"), t: 1 }]);
  const anna = await account(env, { role: "admin", profile: "anna" });
  const ben = await account(env, { role: "member", profile: "ben" });
  const demo = browser(env);
  await demo.call("POST", "/api/auth/demo/sign-in", { password: "lesen-ist-schoen" });
  return { env, anna, ben, demo };
}

test("pure rules", () => {
  const member = { role: "member", profile: "ben" };
  assert.equal(canEditProfile(member, "ben"), true);
  assert.equal(canEditProfile(member, "anna"), false);
  assert.equal(canEditProfile({ role: "member", profile: "" }, ""), false);
  assert.equal(canEditProfile({ role: "admin", profile: "anna" }, "ben"), true);
  assert.notEqual(checkRoute(member, "GET", "/api/admin/users"), "");
  assert.notEqual(checkRoute({ role: "demo" }, "POST", "/api/ai"), "");
  assert.equal(checkRoute({ role: "demo" }, "GET", "/api/books"), "");
  assert.notEqual(checkRoute(null, "GET", "/api/books"), "");
});

test("a member changes only their own row in the list of profiles", () => {
  const server = JSON.stringify([{ id: "anna", name: "Anna" }, { id: "ben", name: "Ben" }]);
  const posted = JSON.stringify([{ id: "anna", name: "Hacked" }, { id: "ben", name: "Ben K." }, { id: "new", name: "New" }]);
  assert.deepEqual(JSON.parse(mergeOwnProfileRow(server, posted, "ben")), [{ id: "anna", name: "Anna" }, { id: "ben", name: "Ben K." }]);
  assert.equal(mergeOwnProfileRow(server, posted, "clara"), null);
  // a new member adds their own row once
  const withClara = JSON.stringify([{ id: "clara", name: "Clara" }]);
  assert.deepEqual(JSON.parse(mergeOwnProfileRow(server, withClara, "clara")).map((r) => r.id), ["anna", "ben", "clara"]);
});

test("sync: shared and other people's entries are refused for members", async () => {
  const user = { role: "member", profile: "ben" };
  const { allowed, denied } = await filterSyncChanges(user, [
    { key: "p:ben:goodreads_settings", value: "{}", t: 1 },
    { key: "p:anna:goodreads_settings", value: "{}", t: 1 },
    { key: "lesestatistik_recs_folds", value: "{}", t: 1 },
  ], async () => null);
  assert.deepEqual(allowed.map((c) => c.key), ["p:ben:goodreads_settings"]);
  assert.deepEqual(denied, ["p:anna:goodreads_settings", "lesestatistik_recs_folds"]);
});

test("without a login there are no data", async () => {
  const { env } = await world();
  assert.equal((await api(env, null, "GET", "/api/books?profile=anna")).status, 401);
  assert.equal((await api(env, browser(env), "GET", "/api/sync?since=0")).status, 401);
});

test("/api/me says who is logged in", async () => {
  const { env, ben } = await world();
  const answer = await api(env, ben, "GET", "/api/me");
  assert.equal(answer.json.role, "member");
  assert.equal(answer.json.profile, "ben");
});

test("a member may read every profile but import only into their own", async () => {
  const { env, anna, ben } = await world();
  assert.equal((await api(env, anna, "POST", "/api/books/import", { profile: "anna", books: [BOOK] })).status, 200);
  assert.equal((await api(env, ben, "GET", "/api/books?profile=anna")).json.books.length, 1);
  assert.equal((await api(env, ben, "POST", "/api/books/import", { profile: "anna", books: [BOOK, { ...BOOK, id: "2" }] })).status, 403);
  assert.equal((await api(env, ben, "POST", "/api/books/clear", { profile: "anna", what: "all" })).status, 403);
  assert.equal((await api(env, ben, "GET", "/api/books?profile=anna")).json.books.length, 1);
  assert.equal((await api(env, ben, "POST", "/api/books/import", { profile: "ben", books: [BOOK] })).status, 200);
  assert.equal((await api(env, anna, "POST", "/api/books/import", { profile: "ben", books: [BOOK, { ...BOOK, id: "3" }] })).status, 200);
});

test("sync through the API: a member's change to someone else is not stored", async () => {
  const { env, anna, ben } = await world();
  const answer = await api(env, ben, "POST", "/api/sync", { changes: [
    { key: "p:anna:goodreads_settings", value: "{\"goal\":1}", t: Date.now() },
    { key: "lesestatistik_profiles", value: JSON.stringify([{ id: "anna", name: "X" }, { id: "ben", name: "Ben K." }]), t: Date.now() },
  ] });
  assert.deepEqual(answer.json.denied, ["p:anna:goodreads_settings"]);
  const entries = (await api(env, anna, "GET", "/api/sync?since=0")).json.entries;
  assert.equal(entries["p:anna:goodreads_settings"], undefined);
  assert.deepEqual(JSON.parse(entries.lesestatistik_profiles.v).map((p) => p.name), ["anna", "Ben K."]);
});

test("only the admin sees accounts and creates invites", async () => {
  const { env, anna, ben } = await world();
  assert.equal((await api(env, ben, "GET", "/api/admin/users")).status, 403);
  assert.equal((await api(env, ben, "POST", "/api/admin/invites", { name: "X", profile: "x" })).status, 403);
  const users = await api(env, anna, "GET", "/api/admin/users");
  assert.equal(users.status, 200);
  assert.deepEqual(users.json.users.map((u) => u.profile).sort(), ["anna", "ben"]);
  const invite = await api(env, anna, "POST", "/api/admin/invites", { name: "Clara", profile: "clara" });
  assert.match(invite.json.link, /^https:\/\/captra\.example\/invite\.html#[0-9a-f]{64}$/);
  // a person without a profile yet gets a new profile id with the invite
  const fresh = await api(env, anna, "POST", "/api/admin/invites", { name: "Jürgen", profile: "", role: "member" });
  assert.equal(fresh.status, 200);
  const open = (await api(env, anna, "GET", "/api/admin/invites")).json.invites;
  assert.ok(open.some((i) => /^jurgen-[0-9a-f]{6}$/.test(i.profile) && i.role === "member"), JSON.stringify(open));
});

test("the demo works in its own database and cannot use the AI", async () => {
  const { env, anna, demo } = await world();
  await api(env, anna, "POST", "/api/books/import", { profile: "anna", books: [BOOK] });
  assert.equal((await api(env, demo, "GET", "/api/books?profile=anna")).json.books.length, 0);
  assert.equal((await api(env, demo, "POST", "/api/books/import", { profile: "demo", books: [BOOK] })).status, 200);
  assert.equal((await api(env, demo, "POST", "/api/books/import", { profile: "anna", books: [BOOK] })).status, 403);
  assert.equal((await api(env, demo, "POST", "/api/ai", { messages: [{ role: "user", content: "hi" }] })).status, 403);
  assert.equal((await api(env, demo, "GET", "/api/admin/users")).status, 403);
  // what the demo did is only in the demo database
  assert.equal((await env.DEMO_DB.prepare("SELECT COUNT(*) AS n FROM books WHERE profile = 'demo'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM books WHERE profile = 'demo'").first()).n, 0);
});

test("requests from another site are refused", async () => {
  const { env, anna } = await world();
  const request = new Request(`${ORIGIN}/api/books/clear`, {
    method: "POST", headers: { Origin: "https://evil.example", Cookie: anna.cookie(), "Content-Type": "application/json" },
    body: JSON.stringify({ profile: "anna", what: "all" }),
  });
  const context = { request, env, data: {}, next: async () => new Response("reached") };
  assert.equal((await middleware.onRequest(context)).status, 403);
});
