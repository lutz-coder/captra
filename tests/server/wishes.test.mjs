// Change wishes from the app (server/wishes.js, functions/api/wishes.js)
import assert from "node:assert/strict";
import { test } from "node:test";

import * as middleware from "../../functions/api/_middleware.js";
import * as wishesApi from "../../functions/api/wishes.js";
import { checkRoute } from "../../server/permissions.js";
import { MAX_PER_DAY, MAX_TEXT, checkWish, discordText, sendToDiscord } from "../../server/wishes.js";
import { account, ORIGIN, setup } from "./login_helpers.mjs";

const HOOK = "https://discord.com/api/webhooks/1/abc";

function fakeFetch(ok = true) {
  const calls = [];
  const fn = async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return { ok, status: ok ? 204 : 500 }; };
  return { fn, calls };
}

async function api(env, client, method, body) {
  const headers = { Origin: ORIGIN, Cookie: client.cookie() };
  if (body) headers["Content-Type"] = "application/json";
  const request = new Request(`${ORIGIN}/api/wishes`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const context = { request, env, data: {}, params: {}, waitUntil: () => {} };
  context.next = async () => wishesApi[`onRequest${method[0]}${method.slice(1).toLowerCase()}`](context);
  const response = await middleware.onRequest(context);
  return { status: response.status, json: await response.json().catch(() => null) };
}

test("checks: empty wishes are refused, long ones cut, line breaks kept", () => {
  assert.ok(checkWish({ text: "  \n " }).error);
  assert.equal(checkWish({ text: "x".repeat(MAX_TEXT + 50) }).wish.text.length, MAX_TEXT);
  assert.equal(checkWish({ text: "eins\r\n\n\n\nzwei  drei" }).wish.text, "eins\n\nzwei drei");
  assert.equal(checkWish({ text: "a", profile: "Not Valid!" }).wish.profile, "");
});

test("Discord message names who, page and version and never pings", async () => {
  const wish = { name: "Person 1", profile: "person-1", page: "overview", version: "4.17", text: "Mehr Farben @everyone" };
  assert.equal(discordText(wish), "**Neuer Wunsch von Person 1** (Seite overview · Version 4.17)\nMehr Farben @everyone");
  assert.ok(discordText({ ...wish, text: "y".repeat(5000) }).length <= 2000);
  const { fn, calls } = fakeFetch();
  assert.equal(await sendToDiscord({ DISCORD_WEBHOOK_WUENSCHE: HOOK }, wish, fn), true);
  assert.deepEqual(calls[0].body.allowed_mentions, { parse: [] });
  // without a webhook, or with something that is not a Discord webhook, nothing is sent
  assert.equal(await sendToDiscord({}, wish, fn), false);
  assert.equal(await sendToDiscord({ DISCORD_WEBHOOK_WUENSCHE: "https://example.com/x" }, wish, fn), false);
  assert.equal(calls.length, 1);
  // Discord down: no error, the wish stays stored
  assert.equal(await sendToDiscord({ DISCORD_WEBHOOK_WUENSCHE: HOOK }, wish, fakeFetch(false).fn), false);
});

test("members see their own wishes, the admin sees all and ticks them off", async () => {
  const env = setup();
  const admin = await account(env, { role: "admin", profile: "person-1" });
  const member = await account(env, { role: "member", profile: "person-2" });
  const other = await account(env, { role: "member", profile: "person-3" });
  const sent = await api(env, member, "POST", { text: "Dunkles Icon", page: "data", version: "4.17", profile: "person-2" });
  assert.equal(sent.status, 200);
  assert.equal(sent.json.sent, false);   // no webhook set: only stored
  await api(env, other, "POST", { text: "Mehr Statistiken" });
  assert.equal((await api(env, member, "POST", { text: " " })).status, 400);

  assert.deepEqual((await api(env, member, "GET")).json.wishes.map((w) => w.text), ["Dunkles Icon"]);
  assert.equal((await api(env, admin, "GET")).json.wishes.length, 2);

  const id = sent.json.wish.id;
  assert.equal((await api(env, member, "PATCH", { id, done: true })).status, 403);
  assert.equal((await api(env, admin, "PATCH", { id, done: true })).status, 200);
  const list = (await api(env, admin, "GET")).json.wishes;
  assert.deepEqual(list.map((w) => [w.text, w.done]), [["Mehr Statistiken", false], ["Dunkles Icon", true]]);   // open first

  // someone else's wish cannot be deleted, your own only while it is open, the admin's always
  const otherId = list[0].id;
  assert.equal((await api(env, member, "DELETE", { id: otherId })).status, 404);
  assert.equal((await api(env, member, "DELETE", { id })).status, 404);
  assert.equal((await api(env, other, "DELETE", { id: otherId })).status, 200);
  assert.equal((await api(env, admin, "DELETE", { id })).status, 200);
});

test("a wish goes to Discord when the webhook is set, at most a few per day", async () => {
  const { fn, calls } = fakeFetch();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => (String(url) === HOOK ? fn(url, options) : realFetch(url, options));
  try {
    const env = setup({ DISCORD_WEBHOOK_WUENSCHE: HOOK });
    const member = await account(env, { role: "member", profile: "person-2", name: "Person 2" });
    const first = await api(env, member, "POST", { text: "Bitte eine Suche", page: "recs", version: "4.17" });
    assert.equal(first.json.sent, true);
    assert.match(calls[0].body.content, /^\*\*Neuer Wunsch von Person 2\*\* \(Seite recs · Version 4\.17\)\nBitte eine Suche$/);
    for (let i = 1; i < MAX_PER_DAY; i++) assert.equal((await api(env, member, "POST", { text: `Wunsch ${i}` })).status, 200);
    assert.equal((await api(env, member, "POST", { text: "noch einer" })).status, 429);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the demo cannot send, change or delete wishes", () => {
  const demo = { role: "demo" };
  for (const method of ["POST", "PATCH", "DELETE"]) assert.ok(checkRoute(demo, method, "/api/wishes"));
  assert.equal(checkRoute(demo, "GET", "/api/wishes"), "");
});
