// POST /api/engine  → start the engine on GitHub (server/engine_start.js)  { ok, ready, error? }
// GET  /api/engine  → state of the last run { ready, status, conclusion, started, updated }
import { json } from "../../server/http.js";
import { engineStatus, startEngine } from "../../server/engine_start.js";
import { scope } from "../../server/scope.js";

export async function onRequestPost(context) {
  const { env, data } = scope(context);
  try {
    return json(200, await startEngine(env, { user: data.user }));
  } catch (error) {
    return json(200, { ok: false, ready: true, error: `GitHub nicht erreichbar: ${error.message}` });
  }
}

export async function onRequestGet(context) {
  const { env } = scope(context);
  try {
    return json(200, await engineStatus(env));
  } catch (error) {
    return json(200, { ready: true, error: `GitHub nicht erreichbar: ${error.message}` });
  }
}
