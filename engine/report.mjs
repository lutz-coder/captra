// Where the detailed check report goes.
//
// The GitHub Actions log and the job summary are public once the repository is public, so they must never contain
// book titles, profile names or friends' ratings. The detailed report is written to a file instead
// (ENGINE_REPORT_FILE) and sent to Discord at the end of the run (engine/discord.mjs).
// Without ENGINE_REPORT_FILE (a local run on your own computer) the report is printed as before.
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export async function writeReport(text, env = process.env) {
  const file = env.ENGINE_REPORT_FILE;
  if (!file) {
    console.log(text);
    return;
  }
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, text.endsWith("\n") ? text : `${text}\n`);
}

// One short, anonymous line for the public log: only counts, no names or titles.
export function publicLine(report) {
  if (report.skipped) return "Rechenwerk: already computed today, nothing to do.";
  const profiles = Object.values(report.profiles || {});
  const failed = profiles.filter((p) => p.error).length;
  return `Rechenwerk: ${profiles.length} profiles, ${failed} with errors, ${report.minutes ?? "?"} min. Details: Discord.`;
}
