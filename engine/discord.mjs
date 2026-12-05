// Sends the result of a workflow run to Discord: the engine (.github/workflows/engine.yml) sends its report,
// every workflow (engine, deploy, demo, invite) a short error note with the run link when something failed.
// The title is the workflow name (GITHUB_WORKFLOW), e.g. "Engine" or "Deploy".
//
//   node engine/discord.mjs <job status> [failed optional steps …]
//
// - The detailed check report (ENGINE_REPORT_FILE) goes to the report channel as a Markdown file.
// - If the run failed, a short message with a link to the run goes to the error channel.
// The webhook URLs are GitHub secrets (DISCORD_WEBHOOK_REPORT, DISCORD_WEBHOOK_ERRORS), never in the code.
// Without them nothing is sent and the log only says so (the report is not printed: the log may be public).
import { readFile } from "node:fs/promises";

const MAX_CONTENT = 1900;   // Discord allows 2000 characters per message

export function runLink(env = process.env) {
  if (!env.GITHUB_SERVER_URL || !env.GITHUB_REPOSITORY || !env.GITHUB_RUN_ID) return "";
  return `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
}

export function firstLines(text, max = MAX_CONTENT) {
  const lines = String(text || "").split("\n").filter((l) => l.trim()).slice(0, 6).join("\n");
  return lines.length > max ? `${lines.slice(0, max - 1)}…` : lines;
}

export async function sendReport(webhook, text, { date, title = "Engine", fetchFn = fetch } = {}) {
  const form = new FormData();
  form.append("payload_json", JSON.stringify({ content: `**${title} ${date}**\n${firstLines(text, 1500)}` }));
  form.append("files[0]", new Blob([text], { type: "text/markdown" }), `report-${date}.md`);
  const response = await fetchFn(webhook, { method: "POST", body: form });
  if (!response.ok) throw new Error(`Discord report: HTTP ${response.status}`);
}

export async function sendError(webhook, { status, link, date, title = "Engine", fetchFn = fetch }) {
  const content = `⚠️ **${title} ${date}: ${status}**${link ? `\n${link}` : ""}`;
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
    await sendError(env.DISCORD_WEBHOOK_ERRORS, { status, link: runLink(env), date, title, fetchFn });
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
