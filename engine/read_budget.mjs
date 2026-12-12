// The free D1 plan allows 5 million rows read per day (UTC) for the whole account: both databases, the app and the
// engine together. When the limit is reached, every query fails until midnight UTC, the app's too. So the engine
// uses the account only up to 90 %: it does not start when that much is already read today, and it stops when its
// own reads would cross the line. The app always keeps at least half a million rows for the rest of the day.
//
// How it works in a run (.github/workflows/engine.yml):
// - engine/gate.mjs asks Cloudflare how many rows were read today (GraphQL analytics, the token needs
//   "Account Analytics: Read") and sets ENGINE_READ_LIMIT = what the engine may still read in this run.
// - Every D1 query of the engine (engine/d1.mjs, engine/python/connection.py) adds the rows it read (meta.rows_read)
//   to the file ENGINE_READS_FILE, shared by all steps, and refuses to run once the limit is reached.
// Without ENGINE_READ_LIMIT (tests, scripts, a run on your own computer) nothing is counted.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export const DAY_LIMIT = 5_000_000;
export const ENGINE_SHARE = 0.9;
// The error text starts with this, in JavaScript and Python (connection.py READ_LIMIT_MARK)
export const READ_LIMIT_MARK = "D1 read limit for the engine reached";

export class ReadLimitReached extends Error {
  constructor(used, limit) {
    super(`${READ_LIMIT_MARK} (${used} of ${limit} rows in this run)`);
    this.name = "ReadLimitReached";
  }
}

export const isReadLimit = (error) => Boolean(error) && String((error && error.message) || error).includes(READ_LIMIT_MARK);

// How many rows the engine may still read today: 90 % of the day limit minus what was read already
export const engineAllowance = (readToday) => Math.max(0, Math.floor(DAY_LIMIT * ENGINE_SHARE) - (Number(readToday) || 0));

// The counter of one run. → null when no limit is set
export function readBudget(env = process.env) {
  if (env.ENGINE_READ_LIMIT === undefined || env.ENGINE_READ_LIMIT === "") return null;
  const limit = Number(env.ENGINE_READ_LIMIT);
  if (!Number.isFinite(limit)) return null;
  const file = env.ENGINE_READS_FILE || "";
  let used = 0;
  if (file && existsSync(file)) used = Number(readFileSync(file, "utf8")) || 0;
  return {
    limit,
    get used() { return used; },
    check() { if (used >= limit) throw new ReadLimitReached(used, limit); },
    add(rows) {
      used += Number(rows) || 0;
      if (file) writeFileSync(file, String(used));
    },
  };
}

// Rows read today (UTC) by the whole account, from Cloudflare's analytics. → number, or null when not available
export async function readsToday({ accountId, token, fetchFn = fetch, now = new Date() }) {
  if (!accountId || !token) return null;
  const query = `query ($account: string!, $date: Date!) { viewer { accounts(filter: {accountTag: $account}) {
    d1AnalyticsAdaptiveGroups(limit: 100, filter: {date: $date}) { sum { rowsRead } } } } }`;
  try {
    const response = await fetchFn("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ query, variables: { account: accountId, date: now.toISOString().slice(0, 10) } }),
    });
    const data = await response.json().catch(() => ({}));
    const account = data && data.data && data.data.viewer && data.data.viewer.accounts && data.data.viewer.accounts[0];
    if (!response.ok || !account || (data.errors && data.errors.length)) return null;
    return (account.d1AnalyticsAdaptiveGroups || []).reduce((n, g) => n + (Number(g.sum && g.sum.rowsRead) || 0), 0);
  } catch {
    return null;
  }
}
