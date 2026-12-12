// "Jetzt neu berechnen": start the engine on GitHub instead of computing in the browser.
//
// Needs two things at Cloudflare (see SETUP.md):
//   GITHUB_ENGINE_TOKEN  secret: a GitHub token that may only start "Actions" in the repo
//   ENGINE_REPO          variable (wrangler.toml [vars], written by the deploy workflow), e.g. "name/captra"
// If one is missing, the app says so.

const WORKFLOW = "engine.yml";
const API = "https://api.github.com";

export const engineReady = (env) => Boolean(env.GITHUB_ENGINE_TOKEN && env.ENGINE_REPO);

function headers(env) {
  return {
    Authorization: `Bearer ${env.GITHUB_ENGINE_TOKEN}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "captra-engine",
  };
}

// Members wait this long after the last run started (each run reads D1 rows, free tier 5 million a day);
// the admin can always start one
export const MEMBER_PAUSE_MINUTES = 30;

// Not now for this user? → the reason, or "" (admin, or no run lately)
export async function memberPause(env, user, { fetchFn = fetch, now = Date.now() } = {}) {
  if (!user || user.role === "admin") return "";
  const last = await engineStatus(env, { fetchFn }).catch(() => ({}));
  if (last.status === "queued" || last.status === "in_progress") return "Das Rechenwerk rechnet gerade schon";
  const wait = Math.ceil((last.started + MEMBER_PAUSE_MINUTES * 60_000 - now) / 60_000);
  return last.started && wait > 0 ? `Es hat gerade erst gerechnet, wieder in ${wait} Minuten` : "";
}

// → { ok, error? }   user: who presses "Jetzt neu berechnen" (members wait MEMBER_PAUSE_MINUTES between runs)
export async function startEngine(env, { fetchFn = fetch, user = null, now = Date.now() } = {}) {
  if (!engineReady(env)) return { ok: false, ready: false, error: "Das Starten von hier ist noch nicht eingerichtet." };
  const pause = await memberPause(env, user, { fetchFn, now });
  if (pause) return { ok: false, ready: true, error: pause };
  const response = await fetchFn(`${API}/repos/${env.ENGINE_REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: "POST",
    headers: { ...headers(env), "Content-Type": "application/json" },
    body: JSON.stringify({ ref: env.ENGINE_BRANCH || "main" }),
  });
  if (response.status === 204) return { ok: true, ready: true };
  const text = await response.text().catch(() => "");
  return { ok: false, ready: true, error: `GitHub antwortet ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}` };
}

// letzter Lauf → { ready, status: "queued" | "in_progress" | "completed" | "", conclusion, started, updated }
export async function engineStatus(env, { fetchFn = fetch } = {}) {
  if (!engineReady(env)) return { ready: false };
  const response = await fetchFn(`${API}/repos/${env.ENGINE_REPO}/actions/workflows/${WORKFLOW}/runs?per_page=1`, { headers: headers(env) });
  if (!response.ok) return { ready: true, error: `GitHub antwortet ${response.status}` };
  const run = ((await response.json()).workflow_runs || [])[0];
  if (!run) return { ready: true, status: "" };
  return { ready: true, status: run.status, conclusion: run.conclusion || "", started: Date.parse(run.created_at) || 0, updated: Date.parse(run.updated_at) || 0 };
}
