// /api/ai-status: is an AI key set (Gemini or Groq)? The keys never leave the server.
import { json } from "../../server/http.js";
import { hasAi } from "../../server/llm.js";
import { scope } from "../../server/scope.js";

export function onRequestGet(context) {
  const { env } = scope(context);
  return json(200, { available: hasAi(env), gemini: Boolean(env.GEMINI_API_KEY), groq: Boolean(env.GROQ_API_KEY), cloudflare: Boolean(env.AI && env.AI.run) });
}
