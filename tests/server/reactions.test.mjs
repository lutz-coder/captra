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
  const base = { owner: "person-1", target: "finished|circe", title: "Circe", author: "person-2", kind: "like" };
  assert.ok(checkReaction(base).reaction);
  assert.ok(checkReaction({ ...base, author: "person-1" }).error);   // no like for yourself
  assert.ok(checkReaction({ ...base, author: "person-1", kind: "comment", text: "Danke!" }).reaction);   // but answers
  assert.ok(checkReaction({ ...base, kind: "love" }).error);
  assert.ok(checkReaction({ ...base, target: "x" }).error);
  assert.ok(checkReaction({ ...base, kind: "comment", text: "  " }).error);
  assert.equal(checkReaction({ ...base, kind: "comment", text: "x".repeat(900) }).reaction.text.length, 500);
});

test("the book someone recommends can be liked too", () => {
  const { reaction } = checkReaction({ owner: "anna-1", author: "ben-2", target: targetOf({ kind: "tip", book: { title: "Dune" } }), title: "Dune", kind: "like" });
  assert.equal(reaction.target, "tip|dune");
});

test("like, comment and delete only as your own profile", async () => {
  const env = setup();
  const person1 = await account(env, { role: "admin", profile: "person-1" });
  const person2 = await account(env, { role: "member", profile: "person-2" });
  const person3 = await account(env, { role: "member", profile: "person-3" });
  const target = "finished|circe";
  // person 2 likes person 1's book twice: one like
  assert.equal((await api(env, person2, "POST", { as: "person-2", owner: "person-1", target, title: "Circe", kind: "like" })).status, 200);
  assert.equal((await api(env, person2, "POST", { as: "person-2", owner: "person-1", target, title: "Circe", kind: "like" })).status, 200);
  // person 2 cannot write as person 3
  assert.equal((await api(env, person2, "POST", { as: "person-3", owner: "person-1", target, kind: "like" })).status, 403);
  const comment = await api(env, person3, "POST", { as: "person-3", owner: "person-1", target, title: "Circe", kind: "comment", text: "Auch toll!" });
  assert.equal(comment.status, 200);
  assert.equal((await api(env, person1, "POST", { as: "person-1", owner: "person-1", target, kind: "like" })).status, 400);
  assert.equal((await api(env, person1, "POST", { as: "person-1", owner: "person-1", target, kind: "comment", text: "Danke" })).status, 200);
  const { json } = await api(env, person1, "GET");
  assert.deepEqual(json.reactions.map((r) => [r.author, r.kind]).sort(), [["person-1", "comment"], ["person-2", "like"], ["person-3", "comment"]]);
  // person 2 cannot delete person 3's comment, person 3 can
  assert.equal((await api(env, person2, "DELETE", { as: "person-2", id: comment.json.reaction.id })).status, 404);
  assert.equal((await api(env, person3, "DELETE", { as: "person-3", id: comment.json.reaction.id })).status, 200);
  assert.equal((await api(env, person1, "GET")).json.reactions.length, 2);
});

test("news: reactions to your books and answers in your threads, never your own", () => {
  const r = (id, owner, author, kind, created, target = "finished|circe") => ({ id, owner, target, title: "Circe", author, kind, text: kind === "comment" ? "…" : "", created });
  const list = [
    r("1", "person-1", "person-2", "like", 10),
    r("2", "person-1", "person-3", "comment", 20),
    r("3", "person-2", "person-1", "comment", 30, "started|dune"),
    r("4", "person-2", "person-3", "comment", 40, "started|dune"),   // answer in a thread where person 1 wrote
    r("5", "person-2", "person-3", "like", 50, "started|dune"),       // a like on person 2's book: not person 1's business
    r("6", "person-3", "person-2", "comment", 60, "finished|x"),
  ];
  list.push(r("7", "person-1", "person-1", "comment", 70));   // person 1 answers on their own book: news for person 3, not for person 1
  assert.equal(news(list, "person-3", 0).some((i) => i.reaction.id === "7"), true);
  const items = news(list, "person-1", 15);
  assert.deepEqual(items.map((i) => [i.reaction.id, i.why, i.unseen]), [["4", "thread", true], ["2", "yours", true], ["1", "yours", false]]);
  assert.equal(unseenCount(list, "person-1", 15), 2);
  const e = onEvent(list, "person-1", "finished|circe", "person-2");
  assert.deepEqual([e.likes, e.liked, e.likeId, e.comments.length], [["person-2"], true, "1", 2]);
  assert.equal(targetOf({ kind: "finished", book: { title: "Circe: A Novel" } }).startsWith("finished|"), true);
});
