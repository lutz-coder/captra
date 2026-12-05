// Which AI to ask?
//
// First Google Gemini (secret GEMINI_API_KEY, free via Google AI Studio). If the limit is
// reached there or Gemini is not reachable, Groq steps in (secret GROQ_API_KEY, server/groq.js).
// Third reserve: Cloudflare's own AI (Workers AI). It needs no key, only the
// binding "AI" in wrangler.toml ([ai] binding = "AI"). 10,000 "neurons" per day are free.
// A missing provider is skipped.
//
// Gemini is asked through its OpenAI-compatible API (same format as Groq).
// Which model: GEMINI_MODEL (if set), otherwise the last working one, otherwise the
// "Flash" models Google lists for the key (newest first, "lite" after).
// Every Gemini model has its own free limit: on 429 the next is tried, only then Groq.
//
// Sparing with quota:
//   - stable models before "preview" (preview models were overloaded at times, error 503),
//   - without "thinking" (reasoning_effort "none"): for book data Gemini need not ponder, which saves many tokens.
//     If a model cannot turn it off (error 400), it is asked once without the setting and that is remembered.
//   - overload (503) or timeout: straight to the next provider (Groq), not another Gemini model.
//   - at most 2 Gemini models per request.
//
// Google also lists models that no longer exist:
//   - error 404 does not count as a try; the model is skipped until the end of the run.
//   - order: newest version first, within the same version stable before "preview".
//   - before the list only the fixed or last working model, no guessed default model.
//   - overload (503) on a preview model: one more Gemini model, only then Groq.

import { chat as groqChat } from "./groq.js";

export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
export const GEMINI_MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/openai/models";
// in case the model list cannot be fetched
export const GEMINI_DEFAULTS = ["gemini-2.5-flash", "gemini-2.5-flash-lite"];
const NOT_TEXT = ["image", "tts", "audio", "live", "embedding", "vision", "thinking-exp", "learnlm", "veo", "imagen"];
const GEMINI_PER_CALL = 2;   // try at most this many Gemini models per request, then Groq

// Cloudflare Workers AI: big model first, a smaller one as a fallback
export const CLOUDFLARE_MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/mistralai/mistral-small-3.1-24b-instruct"];

const working = { model: "" };
// Skip models whose daily limit is reached (429) until midnight (UTC), saves requests
const limitedUntil = new Map();
// Models whose thinking cannot be turned off
const mustThink = new Set();
// Models that do not exist (any more) (error 404)
const gone = new Set();
// Errors after which no further Gemini model is asked (overload, timeout)
export const busy = (error) => [500, 502, 503, 504].includes(error.status) || /timeout|aborted/i.test(String(error.message || error.name || ""));
const tomorrow = (now) => { const d = new Date(now); d.setUTCHours(24, 0, 0, 0); return d.getTime(); };

export class LlmError extends Error {
  constructor(status, detail, provider) {
    super(`${provider}-Fehler ${status}`);
    this.status = status;
    this.detail = detail;
    this.provider = provider;
  }
}

export const hasAi = (env) => Boolean(env.GEMINI_API_KEY || env.GROQ_API_KEY || (env.AI && env.AI.run));

// Order model names: Flash models, higher version first, within the same version
// stable before "preview"/"exp" (stable before everything else picked old, switched-off models),
// "lite" after the full model
export function sortGeminiModels(ids) {
  const clean = ids.map((id) => String(id).replace(/^models\//, ""))
    .filter((id) => id.startsWith("gemini-") && id.includes("flash") && !NOT_TEXT.some((w) => id.includes(w)));
  const version = (id) => Number((id.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const preview = (id) => (/preview|exp/.test(id) ? 1 : 0);
  const rank = (id) => (id.includes("lite") ? 1 : 0) + (/-\d{3,}$/.test(id) ? 0.5 : 0);
  return [...new Set(clean)].sort((a, b) => version(b) - version(a) || preview(a) - preview(b) || rank(a) - rank(b) || a.localeCompare(b));
}

async function geminiRequest(url, key, payload, fetchFn) {
  const response = await fetchFn(url, {
    method: payload ? "POST" : "GET",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new LlmError(response.status, (await response.text()).slice(0, 300), "Gemini");
  return response.json();
}

async function listedModels(env, fetchFn) {
  try {
    const listed = sortGeminiModels(((await geminiRequest(GEMINI_MODELS_URL, env.GEMINI_API_KEY, null, fetchFn)).data || []).map((m) => m.id));
    return listed.length ? listed : GEMINI_DEFAULTS;
  } catch {
    return GEMINI_DEFAULTS;
  }
}

async function tryModel(env, model, messages, { fetchFn, temperature, maxTokens }) {
  // Without thinking (saves tokens). Only if the model cannot do that, with more room
  // (Gemini models then "think" first, and that counts towards the answer length).
  const think = mustThink.has(model);
  const payload = think ? { model, messages, temperature, max_tokens: Math.max(4000, maxTokens * 3) }
    : { model, messages, temperature, max_tokens: Math.max(2000, Math.round(maxTokens * 1.5)), reasoning_effort: "none" };
  let answer;
  try {
    answer = await geminiRequest(GEMINI_URL, env.GEMINI_API_KEY, payload, fetchFn);
  } catch (error) {
    if (think || error.status !== 400) throw error;
    mustThink.add(model);   // thinking cannot be turned off here: once with thinking
    return tryModel(env, model, messages, { fetchFn, temperature, maxTokens });
  }
  const choice = (answer.choices && answer.choices[0]) || {};
  const text = choice.message ? choice.message.content || "" : "";
  if (!text.trim()) throw new LlmError(204, "leere Antwort", "Gemini");
  // Answer too long and cut off? (then it shows in the check report)
  return { text, cut: choice.finish_reason === "length" };
}

// First the fixed or last working model (without fetching the list, saves a request),
// then Google's list, at most GEMINI_PER_CALL models in total.
export async function geminiChat(env, messages, { fetchFn = fetch, temperature = 0.7, maxTokens = 1500 } = {}) {
  let lastError = null;
  const tried = new Set();
  const attempt = async (model) => {
    if (gone.has(model) || (limitedUntil.get(model) || 0) > Date.now()) return null;
    tried.add(model);
    try {
      const { text, cut } = await tryModel(env, model, messages, { fetchFn, temperature, maxTokens });
      working.model = model;
      return { text, model, provider: "gemini", cut };
    } catch (error) {
      lastError = error;
      if (working.model === model) working.model = "";
      if (error.status === 404) {   // does not exist any more: does not count as a try
        gone.add(model);
        tried.delete(model);
        console.log(`Gemini-Modell ${model} gibt es nicht (404), probiere das nächste …`);
        return null;
      }
      if (error.status === 429) limitedUntil.set(model, tomorrow(Date.now()));
      // Overload: with stable models straight to Groq; an overloaded preview model (the newest
      // version, so often first) counts as a try, then the next (usually stable) model follows
      if (busy(error) && !/preview|exp/.test(model)) { stop = true; console.log(`Gemini-Modell ${model} überlastet (${error.status || error.message}), frage den nächsten Anbieter`); return null; }
      console.log(`Gemini-Modell ${model} nicht nutzbar (${error.status || error.message}), probiere das nächste …`);
      return null;
    }
  };
  let stop = false;
  // without a guessed default model (that only gave 404); the list costs no quota
  const checked = new Set();
  for (const model of [env.GEMINI_MODEL, working.model].filter(Boolean)) {
    if (checked.has(model) || stop || tried.size >= GEMINI_PER_CALL) continue;
    checked.add(model);
    const result = await attempt(model);
    if (result) return result;
  }
  for (const model of stop || tried.size >= GEMINI_PER_CALL ? [] : await listedModels(env, fetchFn)) {
    if (checked.has(model)) continue;
    checked.add(model);
    if (tried.size >= GEMINI_PER_CALL || stop) break;
    const result = await attempt(model);
    if (result) return result;
  }
  throw lastError || new LlmError(0, "kein Modell", "Gemini");
}

export function forgetGeminiModel() {
  working.model = "";
  limitedUntil.clear();
  mustThink.clear();
  gone.clear();
}

// Cloudflare Workers AI. env.AI.run(model, { messages }) answers with { response: "text" }.
export async function cloudflareChat(env, messages, { temperature = 0.7, maxTokens = 1500 } = {}) {
  let lastError = null;
  for (const model of CLOUDFLARE_MODELS) {
    try {
      const answer = await env.AI.run(model, { messages, temperature, max_tokens: Math.min(maxTokens, 8000) });
      const raw = answer && answer.response !== undefined ? answer.response : answer;
      const text = typeof raw === "string" ? raw : JSON.stringify(raw || "");
      if (!text.trim() || text === '""') throw new LlmError(204, "leere Antwort", "Cloudflare-KI");
      return { text, model, provider: "cloudflare" };
    } catch (error) {
      lastError = error instanceof LlmError ? error : new LlmError(error.status || 0, String(error.message || error).slice(0, 300), "Cloudflare-KI");
      console.log(`Cloudflare-KI ${model} nicht nutzbar (${lastError.detail}), probiere das nächste …`);
    }
  }
  throw lastError || new LlmError(0, "kein Modell", "Cloudflare-KI");
}

// The function the rest of the server uses. Answer: { text, model, provider }
// Order: Gemini → Groq → Cloudflare AI. Every provider that is missing or fails is skipped.
export async function ask(env, messages, { fetchFn = fetch, temperature = 0.7, maxTokens = 1500 } = {}) {
  const providers = [];
  if (env.GEMINI_API_KEY) providers.push(["Gemini", () => geminiChat(env, messages, { fetchFn, temperature, maxTokens })]);
  if (env.GROQ_API_KEY) {
    providers.push(["Groq", async () => ({ ...(await groqChat(env.GROQ_API_KEY, messages, { fixedModel: env.GROQ_MODEL || "", fetchFn, temperature, maxTokens })), provider: "groq" })]);
  }
  if (env.AI && env.AI.run) providers.push(["Cloudflare-KI", () => cloudflareChat(env, messages, { temperature, maxTokens })]);
  if (!providers.length) throw new LlmError(503, "Kein KI-Schlüssel hinterlegt.", "KI");
  const failed = [];
  for (const [name, run] of providers) {
    try {
      return await run();
    } catch (error) {
      failed.push(`${name}: ${error.message}`);
      console.log(`${name} nicht nutzbar (${error.message}), frage den nächsten Anbieter …`);
      if (failed.length === providers.length) {
        error.message = failed.join(" · ");
        throw error;
      }
    }
  }
  throw new LlmError(503, "keine KI erreichbar", "KI");
}
