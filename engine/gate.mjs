// Does the engine compute now, and how much may it read? (.github/workflows/engine.yml and demo.yml)
//
// Three reasons not to compute:
// - The account has read 90 % of the free D1 day limit already (engine/read_budget.mjs). The app needs the rest:
//   once the limit is reached, every query fails until midnight UTC.
// - After a deploy, when only the app's look changed: the engine runs after every push so that changes to its own
//   code show at once. A push that does not touch the code the engine runs (the same folders as the demo check,
//   scripts/demo_check.mjs) only computes when the last run is more than 3 hours old.
//
// - A scheduled run, when one succeeded since midnight UTC already: GitHub starts its schedules hours late, the wake-up
//   worker (wakeup/) usually was first. One run per night is enough.
//
//   node engine/gate.mjs               → compute=true|false to $GITHUB_OUTPUT; ENGINE_READ_LIMIT, ENGINE_READS_FILE,
//                                        ENGINE_READ_TODAY to $GITHUB_ENV for the next steps
//   node engine/gate.mjs --done <status> → the summary on top of the report (overview.mjs); after a successful run
//                                        remember the code and the time
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { codeHash } from "../scripts/demo_check.mjs";
import { remoteD1 } from "./d1.mjs";
import { DAY_LIMIT, ENGINE_SHARE, engineAllowance, readsToday } from "./read_budget.mjs";
import { finishReport } from "./overview.mjs";
import { writeFacts, writeReport } from "./report.mjs";

export const FOLDERS = ["engine", "server", "public/js/stats", "public/js/data"];
export const AFTER_DEPLOY_HOURS = 3;
const HOUR = 3600 * 1000;

const millions = (n) => `${(n / 1e6).toLocaleString("de-DE", { maximumFractionDigits: 2 })} Mio.`;

// readToday: rows read today by the account (null: unknown). → { compute, allowance, reason }
export function decideRun({ afterDeploy = false, readToday = null, scheduled = false, hash = "", savedHash = "", lastComputed = 0, lastDone = 0, now = Date.now() }) {
  const allowance = engineAllowance(readToday);
  if (allowance <= 0) {
    return { compute: false, allowance, reason: `heute schon ${millions(readToday)} von ${millions(DAY_LIMIT)} Zeilen gelesen (Grenze für die Engine ${Math.round(ENGINE_SHARE * 100)} %)` };
  }
  if (scheduled && lastDone >= now - (now % (24 * HOUR))) return { compute: false, allowance, reason: "heute Nacht schon gerechnet" };
  if (afterDeploy) {
    if (!savedHash || savedHash !== hash) return { compute: true, allowance, reason: "Code der Engine geändert" };
    if (!lastComputed || now - lastComputed > AFTER_DEPLOY_HOURS * HOUR) return { compute: true, allowance, reason: `letzter Lauf über ${AFTER_DEPLOY_HOURS} Stunden her` };
    return { compute: false, allowance, reason: "nur die App geändert, die Engine hat vor Kurzem gerechnet" };
  }
  return { compute: true, allowance, reason: "geplanter oder gestarteter Lauf" };
}

function database() {
  // without a budget: the gate itself must always be able to ask
  return remoteD1({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN, databaseId: process.env.D1_DATABASE_ID, budget: null });
}

// what earlier runs left: "code" (hash of the code that computed), "done" (when a run succeeded),
// "facts" (the last report's numbers, overview.mjs)
async function savedState(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS engine_gate (key TEXT PRIMARY KEY, value TEXT NOT NULL)").run();
  const { results } = await db.prepare("SELECT key, value FROM engine_gate").all().catch(() => ({ results: [] }));
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

async function gate() {
  const env = process.env;
  const afterDeploy = env.ENGINE_AFTER_DEPLOY === "1";
  const readToday = await readsToday({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN });
  const scheduled = env.GITHUB_EVENT_NAME === "schedule" && env.ENGINE_ONCE_A_NIGHT === "1";
  let saved = {};
  let lastComputed = 0;
  if (afterDeploy || scheduled) {
    const db = database();
    saved = await savedState(db);
    const last = await db.prepare("SELECT MAX(computed) AS t FROM engine_state").first().catch(() => null);
    lastComputed = Number(last && last.t) || 0;
  }
  const decision = decideRun({ afterDeploy, scheduled, readToday, hash: codeHash(".", FOLDERS), savedHash: saved.code || "", lastComputed,
    lastDone: Number(saved.done) || 0 });
  // only counts in the public log
  console.log(`Engine: ${decision.compute ? "compute" : "skip"} (${decision.reason}). Rows read today: ${readToday ?? "unknown (token needs Account Analytics: Read)"}, the engine may read ${decision.allowance}.`);
  if (!decision.compute && decision.allowance <= 0) {
    await writeReport(`### Nicht gerechnet\n\nDie Datenbank hat ${decision.reason}. Die App braucht den Rest bis Mitternacht UTC (1 Uhr in Malta); der nächste Lauf holt alles nach.\n`);
  }
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `compute=${decision.compute}\n`);
  if (env.GITHUB_ENV) {
    const file = join(env.RUNNER_TEMP || "/tmp", "d1_reads.txt");
    appendFileSync(env.GITHUB_ENV, `ENGINE_READ_LIMIT=${decision.allowance}\nENGINE_READS_FILE=${file}\nENGINE_READ_TODAY=${readToday ?? ""}\n`);
  }
}

async function done(status) {
  const env = process.env;
  const file = env.ENGINE_READS_FILE || "";
  const used = file && existsSync(file) ? Number(readFileSync(file, "utf8")) || 0 : 0;
  const before = env.ENGINE_READ_TODAY ? Number(env.ENGINE_READ_TODAY) : null;
  const numbers = { "Zeilen gelesen (Engine)": used };
  if (before !== null) numbers["Tageslimit %"] = Math.round(100 * (before + used) / DAY_LIMIT);
  await writeFacts({ numbers, errors: (env.ENGINE_FAILED_STEPS || "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => `Schritt „${s}“ abgebrochen`) });
  console.log(`Engine read ${used} rows.`);
  const db = database();
  await savedState(db);   // creates the table
  await finishReport(db);
  if (status === "success") {
    await db.prepare("INSERT OR REPLACE INTO engine_gate (key, value) VALUES ('code', ?), ('done', ?)").bind(codeHash(".", FOLDERS), String(Date.now())).run();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf("--done");
  await (at > 0 ? done(process.argv[at + 1] || "") : gate());
}
