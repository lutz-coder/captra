// Roles, checked on the server (server/permissions.js, functions/api/_middleware.js):
// admin changes everything, a member only their own profile, the demo only the demo database.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as middleware from "../../functions/api/_middleware.js";
import * as booksImport from "../../functions/api/books/import.js";
import * as booksClear from "../../functions/api/books/clear.js";
import * as books from "../../functions/api/books/index.js";
import * as booksExports from "../../functions/api/books/exports.js";
import * as booksUpdated from "../../functions/api/books/updated.js";
import * as engineState from "../../functions/api/engine_state.js";
import * as playlists from "../../functions/api/spotify/playlists.js";
import * as sync from "../../functions/api/sync.js";
import * as me from "../../functions/api/me.js";
import * as ai from "../../functions/api/ai.js";
import * as adminInvites from "../../functions/api/admin/invites.js";
import * as invites from "../../functions/api/invites.js";
import * as adminUsers from "../../functions/api/admin/users.js";
import { canEditProfile, checkRoute, devNoLogin, filterSyncChanges, mergeOwnProfileRow } from "../../server/permissions.js";
import { prepareBooks, profileSettings } from "../../public/js/stats/profile_books.js";
import { writeEntries } from "../../server/store.js";
import { fakeAuthenticator } from "./fake_authenticator.mjs";
import { account, browser, ORIGIN, register, setup } from "./login_helpers.mjs";

const ROUTES = {
  "/api/books/import": booksImport, "/api/books/clear": booksClear, "/api/books": books,
  "/api/books/exports": booksExports, "/api/books/updated": booksUpdated, "/api/engine_state": engineState, "/api/spotify/playlists": playlists,
  "/api/sync": sync, "/api/me": me,
  "/api/ai": ai, "/api/admin/invites": adminInvites, "/api/invites": invites, "/api/admin/users": adminUsers,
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
  await writeEntries(env.DB, [{ key: "lesestatistik_profiles", value: profiles("person-1", "person-2"), t: 1 }]);
  const person1 = await account(env, { role: "admin", profile: "person-1" });
  const person2 = await account(env, { role: "member", profile: "person-2" });
  const demo = browser(env);
  await demo.call("POST", "/api/auth/demo/sign-in", { password: "lesen-ist-schoen" });
  return { env, person1, person2, demo };
}

test("pure rules", () => {
  const member = { role: "member", profile: "person-2" };
  assert.equal(canEditProfile(member, "person-2"), true);
  assert.equal(canEditProfile(member, "person-1"), false);
  assert.equal(canEditProfile({ role: "member", profile: "" }, ""), false);
  assert.equal(canEditProfile({ role: "admin", profile: "person-1" }, "person-2"), true);
  assert.notEqual(checkRoute(member, "GET", "/api/admin/users"), "");
  assert.notEqual(checkRoute({ role: "demo" }, "POST", "/api/ai"), "");
  assert.notEqual(checkRoute({ role: "demo" }, "POST", "/api/device"), "", "the demo makes no device links");
  assert.equal(checkRoute({ role: "demo" }, "GET", "/api/books"), "");
  assert.notEqual(checkRoute(null, "GET", "/api/books"), "");
});

test("a member changes only their own row in the list of profiles", () => {
  const server = JSON.stringify([{ id: "person-1", name: "Person 1" }, { id: "person-2", name: "Person 2" }]);
  const posted = JSON.stringify([{ id: "person-1", name: "Hacked" }, { id: "person-2", name: "Person 2 K." }, { id: "new", name: "New" }]);
  assert.deepEqual(JSON.parse(mergeOwnProfileRow(server, posted, "person-2")), [{ id: "person-1", name: "Person 1" }, { id: "person-2", name: "Person 2 K." }]);
  assert.equal(mergeOwnProfileRow(server, posted, "person-3"), null);
  // a new member adds their own row once
  const withClara = JSON.stringify([{ id: "person-3", name: "Person 3" }]);
  assert.deepEqual(JSON.parse(mergeOwnProfileRow(server, withClara, "person-3")).map((r) => r.id), ["person-1", "person-2", "person-3"]);
});

test("sync: shared and other people's entries are refused for members", async () => {
  const user = { role: "member", profile: "person-2" };
  const { allowed, denied } = await filterSyncChanges(user, [
    { key: "p:person-2:goodreads_settings", value: "{}", t: 1 },
    { key: "p:person-1:goodreads_settings", value: "{}", t: 1 },
    { key: "lesestatistik_recs_folds", value: "{}", t: 1 },
  ], async () => null);
  assert.deepEqual(allowed.map((c) => c.key), ["p:person-2:goodreads_settings"]);
  assert.deepEqual(denied, ["p:person-1:goodreads_settings", "lesestatistik_recs_folds"]);
});

test("without a login there are no data", async () => {
  const { env } = await world();
  assert.equal((await api(env, null, "GET", "/api/books?profile=person-1")).status, 401);
  assert.equal((await api(env, browser(env), "GET", "/api/sync?since=0")).status, 401);
});

test("/api/me says who is logged in", async () => {
  const { env, person2 } = await world();
  const answer = await api(env, person2, "GET", "/api/me");
  assert.equal(answer.json.role, "member");
  assert.equal(answer.json.profile, "person-2");
});

test("a member may read every profile but import only into their own", async () => {
  const { env, person1, person2 } = await world();
  assert.equal((await api(env, person1, "POST", "/api/books/import", { profile: "person-1", books: [BOOK] })).status, 200);
  assert.equal((await api(env, person2, "GET", "/api/books?profile=person-1")).json.books.length, 1);
  assert.equal((await api(env, person2, "POST", "/api/books/import", { profile: "person-1", books: [BOOK, { ...BOOK, id: "2" }] })).status, 403);
  assert.equal((await api(env, person2, "POST", "/api/books/clear", { profile: "person-1", what: "all" })).status, 403);
  assert.equal((await api(env, person2, "GET", "/api/books?profile=person-1")).json.books.length, 1);
  assert.equal((await api(env, person2, "POST", "/api/books/import", { profile: "person-2", books: [BOOK] })).status, 200);
  assert.equal((await api(env, person1, "POST", "/api/books/import", { profile: "person-2", books: [BOOK, { ...BOOK, id: "3" }] })).status, 200);
});

test("sync through the API: a member's change to someone else is not stored", async () => {
  const { env, person1, person2 } = await world();
  const answer = await api(env, person2, "POST", "/api/sync", { changes: [
    { key: "p:person-1:goodreads_settings", value: "{\"goal\":1}", t: Date.now() },
    { key: "lesestatistik_profiles", value: JSON.stringify([{ id: "person-1", name: "X" }, { id: "person-2", name: "Person 2 K." }]), t: Date.now() },
  ] });
  assert.deepEqual(answer.json.denied, ["p:person-1:goodreads_settings"]);
  const entries = (await api(env, person1, "GET", "/api/sync?since=0")).json.entries;
  assert.equal(entries["p:person-1:goodreads_settings"], undefined);
  assert.deepEqual(JSON.parse(entries.lesestatistik_profiles.v).map((p) => p.name), ["person-1", "Person 2 K."]);
});

test("members see of the others only what these show, the admin and the owner everything", async () => {
  const { env, person1, person2 } = await world();
  const secret = { ...BOOK, id: "2", title: "Geheimes Buch", author: "Erika Muster" };
  await api(env, person1, "POST", "/api/books/import", { profile: "person-1", file: "export.csv", csv: "Title", books: [BOOK, secret] });
  const settings = { goal: 20, about: "Hallo", following: { "person-2": 1 }, formats: { 1: "audio", 2: "audio" },
    search_recent: ["Suche"], rec_feedback: { "x|y": ["never"] }, spotify_links: { list1: "circe" },
    spotify_best: { list1: { key: "circe", day: "2026-12-01", pct: 40 } },
    hidden_books: { 2: { key: "geheimesbuch|muster", title: "Geheimes Buch", author: "Erika Muster", day: "2026-12-01" } },
    app_books: { "geheimesbuch|muster": { title: "Geheimes Buch", author: "Erika Muster", shelf: "read" } } };
  await writeEntries(env.DB, [
    { key: "p:person-1:goodreads_settings", value: JSON.stringify(settings), t: 2 },
    { key: "p:person-1:goodreads_csv", value: "Geheimes Buch", t: 2 },
    { key: "lesestatistik_profiles", value: JSON.stringify([{ id: "person-1", name: "A", emails: ["a@example.org"] }, { id: "person-2", name: "B", emails: ["b@example.org"] }]), t: 2 },
  ]);
  const seen = (await api(env, person2, "GET", "/api/sync?since=0")).json.entries;
  const text = JSON.stringify(seen);
  for (const word of ["Geheimes", "geheimesbuch", "Suche", "never", "list1", "a@example.org"]) assert.ok(!text.includes(word), word);
  assert.ok(text.includes("b@example.org"), "your own row stays whole");
  const shown = JSON.parse(seen["p:person-1:goodreads_settings"].v);
  assert.equal(shown.goal, 20);
  assert.deepEqual(shown.formats, { 1: "audio" });
  assert.deepEqual(shown.spotify_best, { 0: { key: "circe", day: "2026-12-01", pct: 40 } });
  const all = (await api(env, person1, "GET", "/api/sync?since=0")).json.entries;
  assert.deepEqual(JSON.parse(all["p:person-1:goodreads_settings"].v), settings);

  const theirs = (await api(env, person2, "GET", "/api/books?profile=person-1")).json;
  assert.ok(!JSON.stringify(theirs).includes("Geheimes"));
  assert.equal(theirs.exportFile, undefined);
  assert.equal((await api(env, person2, "GET", "/api/books/updated?profile=person-1")).json.updated, theirs.updated, "nothing new: no second download");
  assert.equal((await api(env, person1, "GET", "/api/books?profile=person-1")).json.books.length, 2);
  // a friend computes the same list as the owner
  const listOf = (saved, answer) => prepareBooks({ exportBooks: answer.books, gdpr: null, settings: saved, live: null, widget: {}, today: "2026-12-31" }).books.map((b) => b.title);
  const forFriend = profileSettings(seen, "person-1");
  forFriend.hidden_books = { ...forFriend.hidden_books, gone: theirs.gone };
  const own = (await api(env, person1, "GET", "/api/books?profile=person-1")).json;
  assert.deepEqual(listOf(forFriend, theirs), ["Circe"]);
  assert.deepEqual(listOf(profileSettings(all, "person-1"), own), ["Circe"]);

  for (const path of ["/api/books/exports", "/api/engine_state", "/api/spotify/playlists"]) {
    assert.equal((await api(env, person2, "GET", `${path}?profile=person-1`)).status, 403, path);
    assert.equal((await api(env, person2, "GET", `${path}?profile=person-2`)).status, 200, path);
    assert.equal((await api(env, person1, "GET", `${path}?profile=person-2`)).status, 200, path);
  }
});

test("only the admin sees accounts and creates invites", async () => {
  const { env, person1, person2 } = await world();
  assert.equal((await api(env, person2, "GET", "/api/admin/users")).status, 403);
  assert.equal((await api(env, person2, "POST", "/api/admin/invites", { name: "X", profile: "x" })).status, 403);
  const users = await api(env, person1, "GET", "/api/admin/users");
  assert.equal(users.status, 200);
  assert.deepEqual(users.json.users.map((u) => u.profile).sort(), ["person-1", "person-2"]);
  assert.deepEqual(users.json.users.filter((u) => u.own).map((u) => u.profile), ["person-1"]);
  const invite = await api(env, person1, "POST", "/api/admin/invites", { name: "Person 3", profile: "person-3" });
  assert.match(invite.json.link, /^https:\/\/captra\.example\/invite\.html#[0-9a-f]{64}$/);
  // a person without a profile yet gets a new profile id with the invite
  const fresh = await api(env, person1, "POST", "/api/admin/invites", { profile: "", role: "member" });
  assert.equal(fresh.status, 200);
  const open = (await api(env, person1, "GET", "/api/admin/invites")).json.invites;
  assert.ok(open.some((i) => /^profil-[0-9a-f]{8}$/.test(i.profile) && i.role === "member"), JSON.stringify(open));
});

test("everyone invites as a member, at most three at once, and sees and cancels only their own", async () => {
  const { env, person1, person2, demo } = await world();
  const own = async (who) => (await api(env, who, "GET", "/api/invites")).json;
  for (let i = 0; i < 3; i++) {
    const made = await api(env, person2, "POST", "/api/invites", { role: "admin", profile: "person-1" });   // both ignored
    assert.match(made.json.link, /^https:\/\/captra\.example\/invite\.html#[0-9a-f]{64}$/);
  }
  assert.equal((await api(env, person2, "POST", "/api/invites", {})).status, 409);
  const mine = await own(person2);
  assert.equal(mine.most, 3);
  assert.deepEqual(Object.keys(mine.invites[0]).sort(), ["created_at", "expires_at", "id"]);
  // the admin has no limit and sees all of them, with who made them, but on the own page only the own ones
  for (let i = 0; i < 4; i++) assert.equal((await api(env, person1, "POST", "/api/invites", {})).status, 200);
  assert.equal((await own(person1)).invites.length, 4);
  const all = (await api(env, person1, "GET", "/api/admin/invites")).json.invites;
  assert.equal(all.length, 7);
  const person2Id = (await person2.user()).id;
  const theirs = all.filter((i) => i.created_by === person2Id);
  assert.equal(theirs.length, 3);
  assert.ok(theirs.every((i) => i.role === "member" && /^profil-[0-9a-f]{8}$/.test(i.profile)));
  // someone else's cannot be cancelled, the own one can
  const foreign = (await own(person1)).invites[0].id;
  assert.equal((await api(env, person2, "DELETE", `/api/invites?id=${foreign}`)).json.ok, false);
  assert.equal((await api(env, person2, "DELETE", `/api/invites?id=${mine.invites[0].id}`)).json.ok, true);
  assert.deepEqual([(await own(person1)).invites.length, (await own(person2)).invites.length], [4, 2]);
  assert.equal((await api(env, null, "POST", "/api/invites", {})).status, 401);
  assert.equal((await api(env, demo, "POST", "/api/invites", {})).status, 403);
});

test("who invited whom, and removing an account withdraws its open invites", async () => {
  const { env, person1, person2 } = await world();
  const { json } = await api(env, person2, "POST", "/api/invites", {});
  const friend = browser(env);
  assert.equal((await register(env, friend, fakeAuthenticator(ORIGIN), json.link.split("#")[1])).status, 200);
  assert.equal((await api(env, friend, "GET", "/api/invites")).json.invitedBy, "person-2");
  await api(env, person2, "POST", "/api/invites", {});
  const person2Id = (await person2.user()).id;
  const friendId = (await friend.user()).id;
  const users = (await api(env, person1, "GET", "/api/admin/users")).json.users;
  assert.equal(users.find((u) => u.id === friendId).invitedBy, person2Id);
  assert.deepEqual((await api(env, person1, "DELETE", `/api/admin/users?id=${person2Id}`)).json, { ok: true, shared: false });
  assert.equal((await api(env, person1, "GET", "/api/admin/invites")).json.invites.length, 0);
});

test("the demo works in its own database and cannot use the AI", async () => {
  const { env, person1, demo } = await world();
  await api(env, person1, "POST", "/api/books/import", { profile: "person-1", books: [BOOK] });
  assert.equal((await api(env, demo, "GET", "/api/books?profile=person-1")).json.books.length, 0);
  assert.equal((await api(env, demo, "POST", "/api/books/import", { profile: "demo", books: [BOOK] })).status, 200);
  assert.equal((await api(env, demo, "POST", "/api/books/import", { profile: "person-1", books: [BOOK] })).status, 403);
  assert.equal((await api(env, demo, "POST", "/api/ai", { messages: [{ role: "user", content: "hi" }] })).status, 403);
  assert.equal((await api(env, demo, "GET", "/api/admin/users")).status, 403);
  // what the demo did is only in the demo database
  assert.equal((await env.DEMO_DB.prepare("SELECT COUNT(*) AS n FROM books WHERE profile = 'demo'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM books WHERE profile = 'demo'").first()).n, 0);
});

test("requests from another site are refused", async () => {
  const { env, person1 } = await world();
  const request = new Request(`${ORIGIN}/api/books/clear`, {
    method: "POST", headers: { Origin: "https://evil.example", Cookie: person1.cookie(), "Content-Type": "application/json" },
    body: JSON.stringify({ profile: "person-1", what: "all" }),
  });
  const context = { request, env, data: {}, next: async () => new Response("reached") };
  assert.equal((await middleware.onRequest(context)).status, 403);
});

test("the preview without login only works on this computer", () => {
  const on = { DEV_NO_LOGIN: "1" };
  assert.equal(devNoLogin(on, new URL("http://localhost:8787/api/books")), true);
  assert.equal(devNoLogin(on, new URL("http://127.0.0.1:8787/api/books")), true);
  assert.equal(devNoLogin(on, new URL("https://captra.pages.dev/api/books")), false, "online it does nothing");
  assert.equal(devNoLogin({}, new URL("http://localhost:8787/api/books")), false);
});

test("DEV_NO_LOGIN set online by mistake still asks for a login", async () => {
  const env = { DEV_NO_LOGIN: "1", BETTER_AUTH_SECRET: "x".repeat(40) };
  const request = new Request("https://captra.pages.dev/api/books");
  const response = await middleware.onRequest({ request, env, data: {}, next: async () => new Response("data") });
  assert.equal(response.status, 401);
});

// Edges found by a mutation test (each check below once let a deliberately broken rule pass)
test("routes: admin paths only for the admin, demo blocks only changing requests to the listed paths", () => {
  const member = { role: "member", profile: "person-2" };
  const admin = { role: "admin", profile: "person-1" };
  const demo = { role: "demo", profile: "demo" };
  assert.equal(checkRoute(admin, "GET", "/api/admin/users"), "");
  assert.notEqual(checkRoute(member, "POST", "/api/admin"), "");
  assert.equal(checkRoute(member, "GET", "/api/administration-notes"), "", "only /api/admin and below");
  assert.equal(checkRoute(member, "POST", "/api/ai"), "", "members may ask the AI");
  assert.equal(checkRoute(demo, "GET", "/api/ai"), "", "reading stays open in the demo");
  assert.equal(checkRoute(demo, "POST", "/api/sync"), "", "the demo may change its own data");
  assert.notEqual(checkRoute(demo, "POST", "/api/engine"), "");
});

test("canEditProfile refuses missing users and odd profile values", () => {
  assert.equal(canEditProfile(null, "person-2"), false);
  assert.equal(canEditProfile({ role: "admin" }, ""), false, "not even the admin edits an empty profile");
  assert.equal(canEditProfile({ role: "admin" }, 42), false);
  assert.equal(canEditProfile({ role: "member", profile: "person-2" }, ["person-2"]), false);
});

test("mergeOwnProfileRow ignores broken rows and rows without an id", () => {
  const server = JSON.stringify([{ id: "person-1", name: "A" }, null, "text", { name: "no id" }]);
  const merged = JSON.parse(mergeOwnProfileRow(server, JSON.stringify([{ id: "person-2", name: "B" }]), "person-2"));
  assert.deepEqual(merged, [{ id: "person-1", name: "A" }, { id: "person-2", name: "B" }]);
});

test("sync: the admin writes shared entries, a member cannot empty or replace the list of profiles", async () => {
  const list = JSON.stringify([{ id: "person-1" }, { id: "person-2" }]);
  const readCurrent = async () => list;
  const admin = { role: "admin", profile: "person-1" };
  const member = { role: "member", profile: "person-2" };
  const shared = [{ key: "settings_shared", value: "{}" }, { key: "lesestatistik_profiles", value: null }];
  assert.deepEqual((await filterSyncChanges(admin, shared, readCurrent)).allowed, shared);
  // without their own row, or deleting the list: refused, the list stays
  const withoutOwn = await filterSyncChanges(member, [{ key: "lesestatistik_profiles", value: JSON.stringify([{ id: "person-1" }]) }], readCurrent);
  assert.deepEqual(withoutOwn, { allowed: [], denied: ["lesestatistik_profiles"] });
  const deleting = await filterSyncChanges(member, [{ key: "lesestatistik_profiles", value: null }], readCurrent);
  assert.deepEqual(deleting.denied, ["lesestatistik_profiles"]);
  // a member without a profile changes nothing shared
  const none = await filterSyncChanges({ role: "member", profile: "" }, [{ key: "lesestatistik_profiles", value: list }], readCurrent);
  assert.deepEqual(none.denied, ["lesestatistik_profiles"]);
  // another shared key with a value that looks like a profile list: still the admin's
  const other = await filterSyncChanges(member, [{ key: "settings_shared", value: JSON.stringify([{ id: "person-2" }]) }], readCurrent);
  assert.deepEqual(other.denied, ["settings_shared"]);
});
