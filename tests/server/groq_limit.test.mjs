// Limit of a Groq model reached → next good model, never the very small ones
import assert from "node:assert/strict";
import { test } from "node:test";

import { GroqError, chat, forgetWorkingModel } from "../../server/groq.js";

const models = ["openai/gpt-oss-120b", "llama-3.1-8b-instant", "llama-3.3-70b-versatile"];

function fakeGroq(full) {
  const asked = [];
  const fetchFn = async (url, options) => {
    if (url.endsWith("/models")) return new Response(JSON.stringify({ data: models.map((id) => ({ id })) }));
    const { model } = JSON.parse(options.body);
    asked.push(model);
    if (full.includes(model)) return new Response("rate limit", { status: 429 });
    return new Response(JSON.stringify({ choices: [{ message: { content: `Antwort von ${model}` } }] }));
  };
  return { fetchFn, asked };
}

test("Limit erreicht: das nächste gute Modell antwortet", async () => {
  forgetWorkingModel();
  const { fetchFn, asked } = fakeGroq(["openai/gpt-oss-120b"]);
  const answer = await chat("key", [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(answer.model, "llama-3.3-70b-versatile");
  assert.ok(!asked.includes("llama-3.1-8b-instant"));   // the small one is skipped
});

test("alle guten Modelle voll: Fehler 429 statt Antwort vom kleinen Modell", async () => {
  forgetWorkingModel();
  const { fetchFn } = fakeGroq(["openai/gpt-oss-120b", "llama-3.3-70b-versatile"]);
  await assert.rejects(chat("key", [{ role: "user", content: "hi" }], { fetchFn }), (error) => error instanceof GroqError && error.status === 429);
});
