// AI providers: Gemini first, then Groq, then Cloudflare Workers AI.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBook } from "../../public/js/data/books.js";
import { importBooks } from "../../server/books.js";
import { ask, forgetGeminiModel, sortGeminiModels, hasAi } from "../../server/llm.js";
import { bookKey } from "../../server/places.js";
import { missingBriefs, parseBrief, readBriefs, briefRound, BRIEFS_PER_CALL, BRIEFS_PER_CALL_SMALL } from "../../server/briefs.js";
import { isClassicSource, nextThemes, parseCatalog, readCatalog, seedCatalog, TOPICS, trendingBooks, workKey } from "../../server/works.js";
import { run, summary } from "../../engine/compute.mjs";
import { workOf } from "../../engine/python_input.mjs";
import { fakeD1 } from "./fake_d1.mjs";
import { authHeader, cachedHardcover, hardcoverStatus, matchHardcover } from "../../server/hardcover.js";
import { booksFromSearch, countTogether, peopleLikeYou, usableLists, workKeyFrom, worksInList, searchTitles } from "../../server/people.js";
import { poolBooks } from "../../server/pool.js";
import { readStore, storeCounts, STORE_TABLES } from "../../server/book_store.js";
import { parseDna } from "../../server/dna.js";

const axes = [3, 2, 4, 4, 2, 1, 1, 4];

const briefAnswer = (n, t, extra = {}) => ({ n, t, k: 1, o: `${t} (Original)`, en: `${t} EN`, de: t, j: 2001, g: 1960, r: "", b: 0, a: axes,
  s: ["familie", "gibt-es-nicht"], h: "us", l: ["US", "XX1", "GB", "IE"], z: "word ".repeat(40).trim(), ...extra });

async function filledDbWithBriefs() {
  const db = fakeD1();
  const books = [];
  for (let i = 0; i < 30; i++) {
    books.push(makeBook({ id: String(i + 1), title: `Buch ${i}`, author: `Autorin Nr${i}`, shelf: "read", rating: (i % 5) + 1, pages: 300,
      dateRead: `2024-${String((i % 12) + 1).padStart(2, "0")}-10` }));
  }
  await importBooks(db, "person-1-a1b2", books, { file: "export.csv", today: "2026-12-01" });
  return db;
}

// No internet in the tests: otherwise Open Library trending (4.1.1) adds real books to the catalog on GitHub
const offline = async () => new Response("", { status: 503 });

const httpAnswer = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data });

test("AI: no thinking, on overload straight to Groq instead of another Gemini model", async () => {
  forgetGeminiModel();
  const calls = [];
  const fetchFn = async (url, init) => {
    const u = String(url);
    const body = init && init.body ? JSON.parse(init.body) : {};
    if (u.includes("googleapis")) {
      if (u.endsWith("/models")) return { ok: true, json: async () => ({ data: [{ id: "gemini-2.5-flash" }, { id: "gemini-2.5-flash-lite" }] }) };
      calls.push(`gemini:${body.model}:${body.reasoning_effort || "denkt"}`);
      return { ok: false, status: 503, text: async () => "overloaded" };
    }
    calls.push("groq");
    if (u.endsWith("/models")) return { ok: true, json: async () => ({ data: [{ id: "llama-3.3-70b-versatile" }] }) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "von Groq" } }] }) };
  };
  const r = await ask({ GEMINI_API_KEY: "g", GROQ_API_KEY: "q" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(r.provider, "groq");
  assert.deepEqual(calls.filter((c) => c.startsWith("gemini")), ["gemini:gemini-2.5-flash:none"], "nur ein Gemini-Versuch, ohne Nachdenken");
});

test("AI: a model that cannot switch off thinking is asked once with thinking", async () => {
  forgetGeminiModel();
  const calls = [];
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.reasoning_effort || "denkt");
    if (body.reasoning_effort) return { ok: false, status: 400, text: async () => "thinking cannot be disabled" };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "ok" } }] }) };
  };
  const r = await ask({ GEMINI_API_KEY: "g" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(r.text, "ok");
  assert.deepEqual(calls, ["none", "denkt"]);
  await ask({ GEMINI_API_KEY: "g" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.deepEqual(calls, ["none", "denkt", "denkt"], "gemerkt");
  forgetGeminiModel();
});

// ------------------------------------------------------------ 3.18.1

test("AI: retired models (404) do not count as an attempt and are skipped afterwards", async () => {
  forgetGeminiModel();
  const calls = [];
  const fetchFn = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/models")) return { ok: true, json: async () => ({ data: ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3-flash-preview"].map((id) => ({ id })) }) };
    const model = JSON.parse(init.body).model;
    calls.push(model);
    if (model !== "gemini-2.5-flash-lite") return { ok: false, status: model === "gemini-3-flash-preview" ? 503 : 404, text: async () => "lane" };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "ok" } }] }) };
  };
  const r = await ask({ GEMINI_API_KEY: "g" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(r.model, "gemini-2.5-flash-lite", "Vorschau überlastet (1 Versuch), 2.5-flash 404 (zählt nicht), dann lite");
  assert.deepEqual(calls, ["gemini-3-flash-preview", "gemini-2.5-flash", "gemini-2.5-flash-lite"]);
  forgetGeminiModel();
});

test("Groq: empty answer (thinking model) → next model; gpt-oss thinks little", async () => {
  const { chat } = await import("../../server/groq.js");
  const bodies = [];
  const fetchFn = async (url, init) => {
    if (String(url).endsWith("/models")) return { ok: true, json: async () => ({ data: [{ id: "openai/gpt-oss-120b" }, { id: "llama-3.3-70b-versatile" }] }) };
    const body = JSON.parse(init.body);
    bodies.push(body);
    const content = body.model === "openai/gpt-oss-120b" ? "" : "ok";
    return { ok: true, json: async () => ({ choices: [{ message: { content }, finish_reason: content ? "stop" : "length" }] }) };
  };
  const r = await chat("q", [{ role: "user", content: "hi" }], { fetchFn, fixedModel: "openai/gpt-oss-120b" });
  assert.equal(r.text, "ok");
  assert.equal(bodies[0].reasoning_effort, "low");
  assert.equal(bodies[1].reasoning_effort, undefined);
});

test("ordering Gemini models: newest first, within a version stable before preview, lite after, no image/speech models", () => {
  const order = sortGeminiModels(["models/gemini-2.0-flash", "gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.5-pro",
    "gemini-2.5-flash-image", "gemini-2.5-flash-preview-tts", "text-embedding-004", "gemini-3-flash-preview", "gemini-3-flash"]);
  assert.deepEqual(order, ["gemini-3-flash", "gemini-3-flash-preview", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"]);
});

test("AI: Gemini first, Groq at the limit", async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    const u = String(url);
    calls.push(u.includes("googleapis") ? "gemini" : "groq");
    if (u.endsWith("/models")) {
      return { ok: true, json: async () => ({ data: u.includes("googleapis") ? [{ id: "gemini-2.5-flash" }, { id: "gemini-2.5-flash-lite" }] : [{ id: "llama-3.3-70b-versatile" }] }) };
    }
    if (u.includes("googleapis")) {
      if (limit) return { ok: false, status: 429, text: async () => "quota" };
      return { ok: true, json: async () => ({ choices: [{ message: { content: "von Gemini" } }] }) };
    }
    return { ok: true, json: async () => ({ choices: [{ message: { content: "von Groq" } }] }) };
  };
  let limit = false;
  const env = { GEMINI_API_KEY: "g", GROQ_API_KEY: "q" };
  const first = await ask(env, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(first.provider, "gemini");
  assert.equal(first.text, "von Gemini");
  limit = true;
  const second = await ask(env, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(second.provider, "groq");
  assert.equal(second.text, "von Groq");
  // only Groq set
  const third = await ask({ GROQ_API_KEY: "q" }, [{ role: "user", content: "hi" }], { fetchFn });
  assert.equal(third.provider, "groq");
  await assert.rejects(() => ask({}, [], { fetchFn }));
});

test("AI: without Gemini and Groq, Cloudflare AI answers", async () => {
  const calls = [];
  const env = { AI: { run: async (model) => { calls.push(model); return { response: "Hallo" }; } } };
  assert.ok(hasAi(env));
  const answer = await ask(env, [{ role: "user", content: "Hi" }]);
  assert.equal(answer.text, "Hallo");
  assert.equal(answer.provider, "cloudflare");
  assert.equal(calls.length, 1);
});

test("AI: if Groq fails, Cloudflare AI steps in; if all fail, every error is in the message", async () => {
  const fetchFn = async () => ({ ok: false, status: 500, text: async () => "kaputt", json: async () => ({}) });
  const env = { GROQ_API_KEY: "test", GROQ_MODEL: "m", AI: { run: async () => ({ response: "von Cloudflare" }) } };
  assert.equal((await ask(env, [{ role: "user", content: "Hi" }], { fetchFn })).text, "von Cloudflare");
  const broken = { GROQ_API_KEY: "test", GROQ_MODEL: "m", AI: { run: async () => { throw new Error("aus"); } } };
  await assert.rejects(ask(broken, [{ role: "user", content: "Hi" }], { fetchFn }), (error) => /Groq/.test(error.message) && /Cloudflare/.test(error.message));
});
