// Does the engine compute now, and how much may it read? (.github/workflows/engine.yml and demo.yml)
//
// Two reasons not to compute:
// - The account has read 90 % of the free D1 day limit already (engine/read_budget.mjs). The app needs the rest:
//   once the limit is reached, every query fails until midnight UTC.
// - After a deploy, when only the app's look changed: the engine runs after every push so that changes to its own
//   code show at once. A push that does not touch the code the engine runs (the same folders as the demo check,
//   scripts/demo_check.mjs) only computes when the last run is more than 3 hours old.
//
//   node engine/gate.mjs               → compute=true|false to $GITHUB_OUTPUT; ENGINE_READ_LIMIT, ENGINE_READS_FILE,
//                                        ENGINE_READ_TODAY to $GITHUB_ENV for the next steps
//   node engine/gate.mjs --done <status> → a line on the reads in the report; after a successful run remember the code
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { codeHash } from "../scripts/demo_check.mjs";
import { remoteD1 } from "./d1.mjs";
import { DAY_LIMIT, ENGINE_SHARE, engineAllowance, readsToday } from "./read_budget.mjs";
import { writeReport } from "./report.mjs";

export const FOLDERS = ["engine", "server", "public/js/stats", "public/js/data"];
export const AFTER_DEPLOY_HOURS = 3;
const HOUR = 3600 * 1000;

const millions = (n) => `${(n / 1e6).toLocaleString("de-DE", { maximumFractionDigits: 2 })} Mio.`;

// readToday: rows read today by the account (null: unknown). → { compute, allowance, reason }
export function decideRun({ afterDeploy = false, readToday = null, hash = "", savedHash = "", lastComputed = 0, now = Date.now() }) {
  const allowance = engineAllowance(readToday);
  if (allowance <= 0) {
    return { compute: false, allowance, reason: `heute schon ${millions(readToday)} von ${millions(DAY_LIMIT)} Zeilen gelesen (Grenze für die Engine ${Math.round(ENGINE_SHARE * 100)} %)` };
  }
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

async function savedState(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS engine_gate (key TEXT PRIMARY KEY, value TEXT NOT NULL)").run();
  const row = await db.prepare("SELECT value FROM engine_gate WHERE key = 'code'").first().catch(() => null);
  return row ? row.value : "";
}

async function gate() {
  const env = process.env;
  const afterDeploy = env.ENGINE_AFTER_DEPLOY === "1";
  const readToday = await readsToday({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN });
  let savedHash = "";
  let lastComputed = 0;
  if (afterDeploy) {
    const db = database();
    savedHash = await savedState(db);
    const last = await db.prepare("SELECT MAX(computed) AS t FROM engine_state").first().catch(() => null);
    lastComputed = Number(last && last.t) || 0;
  }
  const decision = decideRun({ afterDeploy, readToday, hash: codeHash(".", FOLDERS), savedHash, lastComputed });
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
  const rows = (n) => Number(n).toLocaleString("de-DE");
  const before = env.ENGINE_READ_TODAY === undefined || env.ENGINE_READ_TODAY === "" ? "unbekannt viele" : rows(env.ENGINE_READ_TODAY);
  await writeReport(`\n**Datenbank:** vor dem Lauf heute ${before} Zeilen gelesen, die Engine ${rows(used)} (sie durfte ${rows(Number(env.ENGINE_READ_LIMIT) || 0)}).\n`);
  console.log(`Engine read ${used} rows.`);
  if (status === "success") {
    await database().prepare("INSERT OR REPLACE INTO engine_gate (key, value) VALUES ('code', ?)").bind(codeHash(".", FOLDERS)).run();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf("--done");
  await (at > 0 ? done(process.argv[at + 1] || "") : gate());
}
