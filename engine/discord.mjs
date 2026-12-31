// Sends the result of a workflow run to Discord: the engine (.github/workflows/engine.yml) sends its report,
// every workflow (engine, deploy, demo, invite) a short error note with the run link when something failed.
// The title is the workflow name (GITHUB_WORKFLOW), e.g. "Engine" or "Deploy".
//
//   node engine/discord.mjs <job status> [failed optional steps …]
//
// - The detailed check report (ENGINE_REPORT_FILE) goes to the report channel as a Markdown file.
// - If the run failed, a short message goes to the error channel: the failed step, the last lines of its output
//   (secrets replaced by ***) and a link to the run.
// The webhook URLs are GitHub secrets (DISCORD_WEBHOOK_REPORT, DISCORD_WEBHOOK_ERRORS), never in the code.
// Without them nothing is sent and the log only says so (the report is not printed: the log may be public).
import { readFile } from "node:fs/promises";

const MAX_CONTENT = 1900;   // Discord allows 2000 characters per message

export function runLink(env = process.env) {
  if (!env.GITHUB_SERVER_URL || !env.GITHUB_REPOSITORY || !env.GITHUB_RUN_ID) return "";
  return `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
}

export function firstLines(text, max = MAX_CONTENT) {
  const lines = String(text || "").split("\n").filter((l) => l.trim()).slice(0, 10).join("\n");
  return lines.length > max ? `${lines.slice(0, max - 1)}…` : lines;
}

export async function sendReport(webhook, text, { date, title = "Engine", fetchFn = fetch } = {}) {
  const form = new FormData();
  form.append("payload_json", JSON.stringify({ content: `**${title} ${date}**\n${firstLines(text, 1500)}` }));
  form.append("files[0]", new Blob([text], { type: "text/markdown" }), `report-${date}.md`);
  const response = await fetchFn(webhook, { method: "POST", body: form });
  if (!response.ok) throw new Error(`Discord report: HTTP ${response.status}`);
}

// The end of the failed steps' output (scripts/step.sh writes it to $RUNNER_TEMP/failed.log), without
// colour codes and with every secret of the environment replaced by ***. → "" when there is none.
export function errorLines(text, env = process.env, max = 1200) {
  let out = String(text || "").replace(/\x1b\[[0-9;]*m/g, "");
  const secrets = Object.entries(env)
    .filter(([name, value]) => /TOKEN|SECRET|KEY|PASSWORD|WEBHOOK/.test(name) && typeof value === "string" && value.length >= 8)
    .map(([, value]) => value);
  for (const value of secrets) out = out.split(value).join("***");
  const lines = out.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  let tail = lines.slice(-15).join("\n");
  if (tail.length > max) tail = `…${tail.slice(-max)}`;
  return tail.replace(/```/g, "` ` `");
}

// Names of the failed steps of this job, from the GitHub API (needs GITHUB_TOKEN with actions: read). → []
export async function failedSteps(env = process.env, fetchFn = fetch) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPOSITORY || !env.GITHUB_RUN_ID) return [];
  const api = env.GITHUB_API_URL || "https://api.github.com";
  const url = `${api}/repos/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/attempts/${env.GITHUB_RUN_ATTEMPT || 1}/jobs`;
  try {
    const response = await fetchFn(url, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" } });
    if (!response.ok) return [];
    const { jobs = [] } = await response.json();
    return jobs.flatMap((job) => (job.steps || []).filter((step) => step.conclusion === "failure").map((step) => step.name));
  } catch {
    return [];
  }
}

export async function sendError(webhook, { status, link, date, title = "Engine", steps = [], lines = "", fetchFn = fetch }) {
  const parts = [`⚠️ **${title} ${date}: ${status}**`];
  if (steps.length) parts.push(`Step: ${steps.join(", ")}`);
  if (lines) parts.push("```\n" + lines + "\n```");
  if (link) parts.push(link);
  const content = parts.join("\n");
  const response = await fetchFn(webhook, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: content.slice(0, MAX_CONTENT) }),
  });
  if (!response.ok) throw new Error(`Discord error: HTTP ${response.status}`);
}

export async function notify({ status = "success", env = process.env, fetchFn = fetch, now = new Date() } = {}) {
  const date = now.toISOString().slice(0, 10);
  const title = env.GITHUB_WORKFLOW || "Engine";
  const result = { report: false, error: false };
  let text = "";
  try { text = await readFile(env.ENGINE_REPORT_FILE || "", "utf8"); } catch { text = ""; }
  if (text.trim() && env.DISCORD_WEBHOOK_REPORT) {
    await sendReport(env.DISCORD_WEBHOOK_REPORT, text, { date, title, fetchFn });
    result.report = true;
  }
  if (status !== "success" && env.DISCORD_WEBHOOK_ERRORS) {
    let lines = "";
    const failedLog = env.FAILED_LOG || (env.RUNNER_TEMP ? `${env.RUNNER_TEMP}/failed.log` : "");
    try { lines = errorLines(await readFile(failedLog, "utf8"), env); } catch { lines = ""; }
    const steps = await failedSteps(env, fetchFn);
    await sendError(env.DISCORD_WEBHOOK_ERRORS, { status, link: runLink(env), date, title, steps, lines, fetchFn });
    result.error = true;
  }
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [jobStatus = "success", ...failedSteps] = process.argv.slice(2).filter(Boolean);
  const status = jobStatus === "success" && failedSteps.length ? `failed: ${failedSteps.join(", ")}` : jobStatus;
  notify({ status })
    .then((r) => {
      console.log(`Discord: report ${r.report ? "sent" : "not sent"}, error message ${r.error ? "sent" : "not needed or not set up"}.`);
      if (!process.env.DISCORD_WEBHOOK_REPORT) console.log("DISCORD_WEBHOOK_REPORT is not set, the report was not sent.");
    })
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}
