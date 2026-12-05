// /api/log: one line from the app {"level": "info", "message": "..."}.
// Ends up in the Cloudflare log (view with: npm run log).
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";

export async function onRequestPost(context) {
  const { request } = scope(context);
  try {
    const entry = await readJson(request, 10_000);
    const level = ["info", "warning", "error"].includes(entry.level) ? entry.level : "info";
    const message = String(entry.message || "").slice(0, 2000);
    (level === "error" ? console.error : level === "warning" ? console.warn : console.log)(`[app] ${message}`);
  } catch {
    return json(400, { error: "Ungültige Log-Zeile." });
  }
  return json(200, { ok: true });
}
