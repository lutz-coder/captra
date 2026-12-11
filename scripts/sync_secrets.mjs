// Copies the site's secrets from GitHub (environment of the deploy workflow) to the Cloudflare Pages project,
// so they are kept in one place: Settings → Secrets and variables → Actions in the GitHub repository.
// Only secrets that are set are copied; nothing is printed.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const SITE_SECRETS = ["BETTER_AUTH_SECRET", "DEMO_PASSWORD", "GEMINI_API_KEY", "GROQ_API_KEY", "HARDCOVER_TOKEN",
  "GOOGLE_BOOKS_KEY", "GITHUB_ENGINE_TOKEN", "SPOTIFY_CLIENT_ID", "APP_CREDIT",
  "DISCORD_WEBHOOK_WUENSCHE"];

const project = process.argv[2] || "captra";
const values = Object.fromEntries(SITE_SECRETS.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
if (!values.BETTER_AUTH_SECRET) {
  console.error("BETTER_AUTH_SECRET is not set: without it nobody can log in. Add it to the repository's secrets.");
  process.exit(1);
}
const dir = mkdtempSync(join(tmpdir(), "secrets-"));
const file = join(dir, "secrets.json");
try {
  writeFileSync(file, JSON.stringify(values), { mode: 0o600 });
  const result = spawnSync("npx", ["wrangler", "pages", "secret", "bulk", file, "--project-name", project], { stdio: ["ignore", "ignore", "inherit"] });
  if (result.status !== 0) process.exit(result.status || 1);
  console.log(`Secrets set: ${Object.keys(values).join(", ")}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
