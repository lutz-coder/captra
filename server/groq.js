// AI feedback via Groq. The key is a secret at Cloudflare (secret GROQ_API_KEY)
// and never reaches the browser.
//
// Groq swaps models regularly. Hence: first GROQ_MODEL (if set), then the last
// working one, then all chat models Groq lists for the key (preferred ones first).
// Models that are blocked or missing (403/404) are skipped.

export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const GROQ_MODELS_URL = "https://api.groq.com/openai/v1/models";
export const PREFERRED_MODELS = [
  "openai/gpt-oss-120b",
  "llama-3.3-70b-versatile",
  "moonshotai/kimi-k2-instruct",
  "qwen/qwen3-32b",
  "openai/gpt-oss-20b",
  "llama-3.1-8b-instant",
];
// If a model's limit is reached (429), the app tries the next one. Every model has its own daily limit
// at Groq. As a fallback only these, though: the small ones estimate the book DNA too roughly.
export const LIMIT_FALLBACK = ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "moonshotai/kimi-k2-instruct",
  "moonshotai/kimi-k2-instruct-0905", "qwen/qwen3-32b", "meta-llama/llama-4-maverick-17b-128e-instruct", "openai/gpt-oss-20b"];
// Models that do not write chat answers (speech, safety filters …)
export const NOT_CHAT = ["whisper", "guard", "tts", "playai", "orpheus", "distil", "compound"];

const working = { model: "" };

// Let reasoning models think as little as possible. Groq once sent an empty answer:
// gpt-oss had used all allowed tokens for thinking. Book data needs little thinking.
export function thinking(model) {
  if (/gpt-oss/.test(model)) return { reasoning_effort: "low" };
  if (/qwen3/.test(model)) return { reasoning_effort: "none" };
  return {};
}

export class GroqError extends Error {
  constructor(status, detail) {
    super(`Groq-Fehler ${status}`);
    this.status = status;
    this.detail = detail;
  }
}

async function groqRequest(url, key, payload, fetchFn) {
  const response = await fetchFn(url, {
    method: payload ? "POST" : "GET",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (!response.ok) throw new GroqError(response.status, (await response.text()).slice(0, 300));
  return response.json();
}

export function sortModels(ids) {
  const chat = ids.filter((id) => !NOT_CHAT.some((word) => id.toLowerCase().includes(word)));
  const preferred = PREFERRED_MODELS.filter((m) => chat.includes(m));
  return [...preferred, ...chat.filter((m) => !preferred.includes(m))];
}

// temperature: how free the answer may be (0 = as consistent as possible, for the countries of the map)
export async function chat(key, messages, { fixedModel = "", fetchFn = fetch, temperature = 0.7, maxTokens = 1500 } = {}) {
  const tried = new Set();
  let lastError = null;
  let limited = false;   // already saw a model with its limit reached
  for (const source of ["fixed", "list"]) {
    const order = source === "fixed"
      ? [fixedModel, working.model].filter(Boolean)
      : sortModels(((await groqRequest(GROQ_MODELS_URL, key, null, fetchFn)).data || []).map((m) => m.id));
    for (const model of order) {
      if (tried.has(model)) continue;
      if (limited && !LIMIT_FALLBACK.includes(model)) continue;
      tried.add(model);
      try {
        const answer = await groqRequest(GROQ_URL, key, { model, messages, temperature, max_tokens: maxTokens, ...thinking(model) }, fetchFn);
        const choice = answer.choices[0] || {};
        const text = (choice.message && choice.message.content) || "";
        // empty answer (reasoning model used all tokens for thinking) → next model
        if (!text.trim()) throw new GroqError(204, "leere Antwort");
        working.model = model;
        return { text, model, cut: choice.finish_reason === "length" };
      } catch (error) {
        if (!(error instanceof GroqError) || ![204, 403, 404, 429].includes(error.status)) throw error;
        if (error.status === 429) {
          limited = true;
          if (working.model === model) working.model = "";
        }
        console.log(`Groq-Modell ${model} nicht nutzbar (${error.status}${error.status === 429 ? ", Limit erreicht" : ""}), probiere das nächste …`);
        lastError = error;
      }
    }
  }
  throw lastError || new Error("Groq bietet für diesen Key kein Chat-Modell an.");
}

export function forgetWorkingModel() {
  working.model = "";
}
