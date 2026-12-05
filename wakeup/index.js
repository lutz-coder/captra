// Wake-up worker for the engine.
//
// GitHub starts scheduled runs only "when possible" and has skipped the nightly run several times. This small
// Cloudflare worker runs every night at 2:37 UTC (a good hour after the GitHub schedule; Cloudflare schedules are reliable)
// and starts the engine on GitHub, just like the button "Jetzt neu berechnen" (server/engine_start.js).
// If the engine already started in the last 6 hours (GitHub was on time after all), it does nothing.
//
// The deploy workflow (.github/workflows/deploy.yml) deploys it on every push and sets its secret
// GITHUB_ENGINE_TOKEN (the same GitHub token as for the website).

import { engineReady, engineStatus, startEngine } from "../server/engine_start.js";

export const ALREADY_RAN_HOURS = 6;

// → { started, reason }
export async function wake(env, { now = Date.now(), fetchFn = fetch, log = console.log } = {}) {
  if (!engineReady(env)) {
    log("Wecker: GITHUB_ENGINE_TOKEN oder ENGINE_REPO fehlt");
    return { started: false, reason: "nicht eingerichtet" };
  }
  const last = await engineStatus(env, { fetchFn }).catch((error) => ({ error: error.message }));
  if (last.started && now - last.started < ALREADY_RAN_HOURS * 3600_000) {
    log(`Wecker: Rechenwerk lief schon (${new Date(last.started).toISOString()}, ${last.status} ${last.conclusion || ""})`);
    return { started: false, reason: "schon gelaufen" };
  }
  const result = await startEngine(env, { fetchFn });
  log(result.ok ? "Wecker: Rechenwerk gestartet" : `Wecker: Start ging nicht: ${result.error}`);
  return { started: Boolean(result.ok), reason: result.ok ? "gestartet" : result.error };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(wake(env));
  },
};
