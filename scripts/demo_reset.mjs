// Rebuild the demo database (demo/demo.mjs). Runs every night on GitHub (.github/workflows/demo.yml):
//   CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… D1_DATABASE_ID=<id of the demo database> node scripts/demo_reset.mjs
import { remoteD1 } from "../engine/d1.mjs";
import { migrate } from "../server/migrations.js";
import { resetDemo } from "../demo/demo.mjs";

const db = remoteD1({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN, databaseId: process.env.D1_DATABASE_ID });
await migrate(db);
console.log(`Demo reset: ${await resetDemo(db)} books.`);
