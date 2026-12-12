// Brings a D1 database up to the current table names (server/migrations.js), over the Cloudflare API.
//   CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… node scripts/migrate_remote.mjs <database id>
import { remoteD1 } from "../engine/d1.mjs";
import { CONFLICT, migrate } from "../server/migrations.js";

const db = remoteD1({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN, databaseId: process.argv[2] });
const changes = await migrate(db);
for (const change of changes) {
  // a conflict shows as a warning on the deploy run in GitHub Actions (the deploy goes on, the data stays untouched)
  console.log(change.startsWith(CONFLICT) ? `::warning title=Database migration::${change}` : change);
}
if (!changes.length) console.log("Database already up to date.");
