// Tests for the Discord messages of the engine (engine/discord.mjs, engine/report.mjs).
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { errorLines, failedSteps, firstLines, notify, runLink } from "../../engine/discord.mjs";
import { publicLine, writeReport } from "../../engine/report.mjs";

function fakeFetch() {
  const calls = [];
  const fn = async (url, options) => { calls.push({ url, options }); return { ok: true, status: 204 }; };
  return { fn, calls };
}

test("report goes to the report channel as a file, nothing to the error channel when the run worked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rw-"));
  const file = join(dir, "report.md");
  await writeFile(file, "## Rechenwerk\n\nPool: 3 Bücher\n");
  const { fn, calls } = fakeFetch();
  const env = { ENGINE_REPORT_FILE: file, DISCORD_WEBHOOK_REPORT: "https://discord.test/report", DISCORD_WEBHOOK_ERRORS: "https://discord.test/errors" };
  const r = await notify({ status: "success", env, fetchFn: fn, now: new Date("2026-12-05T02:00:00Z") });
  assert.deepEqual(r, { report: true, error: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://discord.test/report");
  assert.ok(calls[0].options.body instanceof FormData);
  assert.equal(calls[0].options.body.get("files[0]").name, "report-2026-12-05.md");
});

test("a failed run sends the run link to the error channel", async () => {
  const { fn, calls } = fakeFetch();
  const env = { DISCORD_WEBHOOK_ERRORS: "https://discord.test/errors", GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "a/b", GITHUB_RUN_ID: "9" };
  const r = await notify({ status: "failure", env, fetchFn: fn });
  assert.equal(r.error, true);
  assert.match(JSON.parse(calls[0].options.body).content, /failure\*\*\nhttps:\/\/github.com\/a\/b\/actions\/runs\/9/);
});

test("without webhooks nothing is sent", async () => {
  const { fn, calls } = fakeFetch();
  const r = await notify({ status: "failure", env: {}, fetchFn: fn });
  assert.deepEqual(r, { report: false, error: false });
  assert.equal(calls.length, 0);
});

test("the public log line has counts only, no profile names", () => {
  const line = publicLine({ minutes: 3, profiles: { "person-1-134cd9": { books: 400 }, "person-2-x": { error: "boom" } } });
  assert.equal(line, "Engine: 2 profiles, 1 with errors, 3 min. Details: Discord.");
  assert.doesNotMatch(line, /person1|person2/);
});

test("writeReport appends to the report file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rw-"));
  const file = join(dir, "sub", "report.md");
  await writeReport("eins", { ENGINE_REPORT_FILE: file });
  await writeReport("zwei\n", { ENGINE_REPORT_FILE: file });
  assert.equal(await readFile(file, "utf8"), "eins\nzwei\n");
});

test("helpers", () => {
  assert.equal(runLink({}), "");
  assert.equal(firstLines("a\n\nb\nc", 4), "a\nb…");
});

test("the error note names the failed step and shows its last lines without secrets", async () => {
  const lines = errorLines("\x1b[31m✘ [ERROR]\x1b[0m token abcdefgh1234 refused\n\nexit 1", { CLOUDFLARE_API_TOKEN: "abcdefgh1234", PATH: "/usr/bin" });
  assert.equal(lines, "✘ [ERROR] token *** refused\nexit 1");
  const sent = [];
  const fetchFn = async (url, options) => {
    if (String(url).includes("/jobs")) {
      return new Response(JSON.stringify({ jobs: [{ steps: [{ name: "Tests", conclusion: "success" }, { name: "Database", conclusion: "failure" }] }] }));
    }
    sent.push(JSON.parse(options.body).content);
    return new Response(null, { status: 204 });
  };
  const env = { DISCORD_WEBHOOK_ERRORS: "https://discord.example/hook", GITHUB_WORKFLOW: "Deploy", GITHUB_TOKEN: "t",
    GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "1", GITHUB_SERVER_URL: "https://github.com" };
  assert.deepEqual(await failedSteps(env, fetchFn), ["Database"]);
  await notify({ status: "failure", env, fetchFn, now: new Date("2026-12-05T12:00:00Z") });
  assert.match(sent[0], /Deploy 2026-12-05: failure/);
  assert.match(sent[0], /Step: Database/);
  assert.match(sent[0], /https:\/\/github.com\/o\/r\/actions\/runs\/1/);
});
