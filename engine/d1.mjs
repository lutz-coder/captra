// D1 from outside: the same shape as env.DB on Cloudflare (prepare → bind → all/first/run, batch), but over the
// Cloudflare API. That way the server files (server/*.js) run unchanged in the engine.
//
// Needs three environment variables (GitHub secrets, see engine/README.md):
//   CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN (permission "D1: Edit"), D1_DATABASE_ID

import { readBudget } from "./read_budget.mjs";

const API = "https://api.cloudflare.com/client/v4";

// budget: counts the rows read and stops at the engine's share of the day limit (engine/read_budget.mjs)
export function remoteD1({ accountId, token, databaseId, fetchFn = fetch, retries = 3, budget = readBudget() }) {
  if (!accountId || !token || !databaseId) throw new Error("CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN und D1_DATABASE_ID fehlen");
  const url = `${API}/accounts/${accountId}/d1/database/${databaseId}/query`;
  async function query(sql, params) {
    if (budget) budget.check();
    for (let attempt = 0; ; attempt++) {
      let response;
      try {
        response = await fetchFn(url, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ sql, params }),
        });
      } catch (error) {
        if (attempt < retries) { await pause(1000 * (attempt + 1)); continue; }
        throw error;
      }
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success) {
        const result = (data.result && data.result[0]) || { results: [], meta: {} };
        if (budget) budget.add(result.meta && result.meta.rows_read);
        return result;
      }
      const message = (data.errors || []).map((e) => e.message).join("; ") || `HTTP ${response.status}`;
      // 429 / 5xx: wait a little and try again
      if ((response.status === 429 || response.status >= 500) && attempt < retries) { await pause(2000 * (attempt + 1)); continue; }
      throw new Error(`D1: ${message}`);
    }
  }
  const statement = (sql, params = []) => ({
    bind: (...values) => statement(sql, values),
    all: async () => { const r = await query(sql, params); return { results: r.results || [], meta: r.meta || {} }; },
    first: async (column) => {
      const r = await query(sql, params);
      const row = (r.results || [])[0] || null;
      return column && row ? row[column] : row;
    },
    run: async () => { const r = await query(sql, params); return { success: true, meta: r.meta || {} }; },
    sql, params,
  });
  return {
    prepare: (sql) => statement(sql),
    // one after the other (the API has no real batch transaction for single statements with parameters)
    batch: async (list) => { const out = []; for (const s of list) out.push(await s.all()); return out; },
  };
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
