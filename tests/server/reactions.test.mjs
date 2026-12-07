// Likes and comments on the others' books (server/reactions.js, functions/api/reactions.js, stats/reactions.js)
import assert from "node:assert/strict";
import { test } from "node:test";

import * as middleware from "../../functions/api/_middleware.js";
import * as reactionsApi from "../../functions/api/reactions.js";
import { checkReaction } from "../../server/reactions.js";
import { news, onEvent, targetOf, unseenCount } from "../../public/js/stats/reactions.js";
import { account, ORIGIN, setup } from "./login_helpers.mjs";

async function api(env, client, method, body) {
  const headers = { Origin: ORIGIN, Cookie: client.cookie() };
  if (body) headers["Content-Type"] = "application/json";
  const request = new Request(`${ORIGIN}/api/reactions`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const context = { request, env, data: {}, params: {}, waitUntil: () => {} };
  context.next = async () => reactionsApi[`onRequest${method[0]}${method.slice(1).toLowerCase()}`](context);
  const response = await middleware.onRequest(context);
  return { status: response.status, json: await response.json().catch(() => null) };
}

test("checks: own events, unknown kinds and empty comments are refused", () => {
  const base = { owner: "anna", target: "finished|circe", title: "Circe", author: "ben", kind: "like" };
  assert.ok(checkReaction(base).reaction);
  assert.ok(checkReaction({ ...base, author: "anna" }).error);   // no like for yourself
  assert.ok(checkReaction({ ...base, author: "anna", kind: "comment", text: "Danke!" }).reaction);   // but answers
  assert.ok(checkReaction({ ...base, kind: "love" }).error);
  assert.ok(checkReaction({ ...base, target: "x" }).error);
  assert.ok(checkReaction({ ...base, kind: "comment", text: "  " }).error);
  assert.equal(checkReaction({ ...base, kind: "comment", text: "x".repeat(900) }).reaction.text.length, 500);
});

test("like, comment and delete only as your own profile", async () => {
  const env = setup();
  const anna = await account(env, { role: "admin", profile: "anna" });
  const ben = await account(env, { role: "member", profile: "ben" });
  const clara = await account(env, { role: "member", profile: "clara" });
  const target = "finished|circe";
  // Ben likes Anna's book twice: one like
  assert.equal((await api(env, ben, "POST", { as: "ben", owner: "anna", target, title: "Circe", kind: "like" })).status, 200);
  assert.equal((await api(env, ben, "POST", { as: "ben", owner: "anna", target, title: "Circe", kind: "like" })).status, 200);
  // Ben cannot write as Clara
  assert.equal((await api(env, ben, "POST", { as: "clara", owner: "anna", target, kind: "like" })).status, 403);
  const comment = await api(env, clara, "POST", { as: "clara", owner: "anna", target, title: "Circe", kind: "comment", text: "Auch toll!" });
  assert.equal(comment.status, 200);
  assert.equal((await api(env, anna, "POST", { as: "anna", owner: "anna", target, kind: "like" })).status, 400);
  assert.equal((await api(env, anna, "POST", { as: "anna", owner: "anna", target, kind: "comment", text: "Danke" })).status, 200);
  const { json } = await api(env, anna, "GET");
  assert.deepEqual(json.reactions.map((r) => [r.author, r.kind]).sort(), [["anna", "comment"], ["ben", "like"], ["clara", "comment"]]);
  // Ben cannot delete Clara's comment, Clara can
  assert.equal((await api(env, ben, "DELETE", { as: "ben", id: comment.json.reaction.id })).status, 404);
  assert.equal((await api(env, clara, "DELETE", { as: "clara", id: comment.json.reaction.id })).status, 200);
  assert.equal((await api(env, anna, "GET")).json.reactions.length, 2);
});

test("news: reactions to your books and answers in your threads, never your own", () => {
  const r = (id, owner, author, kind, created, target = "finished|circe") => ({ id, owner, target, title: "Circe", author, kind, text: kind === "comment" ? "…" : "", created });
  const list = [
    r("1", "anna", "ben", "like", 10),
    r("2", "anna", "clara", "comment", 20),
    r("3", "ben", "anna", "comment", 30, "started|dune"),
    r("4", "ben", "clara", "comment", 40, "started|dune"),   // answer in a thread where Anna wrote
    r("5", "ben", "clara", "like", 50, "started|dune"),       // a like on Ben's book: not Anna's business
    r("6", "clara", "ben", "comment", 60, "finished|x"),
  ];
  list.push(r("7", "anna", "anna", "comment", 70));   // Anna answers on her own book: news for Clara, not for Anna
  assert.equal(news(list, "clara", 0).some((i) => i.reaction.id === "7"), true);
  const items = news(list, "anna", 15);
  assert.deepEqual(items.map((i) => [i.reaction.id, i.why, i.unseen]), [["4", "thread", true], ["2", "yours", true], ["1", "yours", false]]);
  assert.equal(unseenCount(list, "anna", 15), 2);
  const e = onEvent(list, "anna", "finished|circe", "ben");
  assert.deepEqual([e.likes, e.liked, e.likeId, e.comments.length], [["ben"], true, "1", 2]);
  assert.equal(targetOf({ kind: "finished", book: { title: "Circe: A Novel" } }).startsWith("finished|"), true);
});
