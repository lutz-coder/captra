// /api/ai: takes {"messages": [...]} from the app and asks the AI (Gemini first, then Groq,
// server/llm.js). The keys are secrets at Cloudflare and never reach the browser.
import { json, readJson } from "../../server/http.js";
import { ask, hasAi } from "../../server/llm.js";
import { scope } from "../../server/scope.js";

const HINTS = {
  401: "Der KI-Schlüssel wurde abgelehnt. Trag ihn neu ein (siehe README: KI-Feedback).",
  429: "Das kostenlose KI-Limit ist gerade erreicht (Gemini und Groq). Probier es später nochmal.",
};

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  if (!hasAi(env)) return json(503, { error: "Es ist noch kein KI-Schlüssel hinterlegt (Gemini oder Groq, siehe README: KI-Feedback)." });
  let messages;
  try {
    messages = (await readJson(request, 200_000)).messages;
    if (!Array.isArray(messages) || !messages.length) throw new Error();
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  try {
    return json(200, await ask(env, messages));
  } catch (error) {
    console.warn("KI nicht erreichbar:", error.message, error.detail || "");
    return json(502, { error: HINTS[error.status] || `KI nicht erreichbar: ${error.message}` });
  }
}
