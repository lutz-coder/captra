// Creates an invite link and sends it to Discord (never to the log, which may be public).
// Used by the "Invite" workflow (.github/workflows/invite.yml), above all for the very first admin account:
// after that, invites are made in the app (Settings → Access).
//   node scripts/invite.mjs <name> <profile> <role>
import { remoteD1 } from "../engine/d1.mjs";
import { createInvite, INVITE_DAYS } from "../server/invites.js";
import { migrate } from "../server/migrations.js";

const [name = "", profile = "", role = "admin"] = process.argv.slice(2);
const appUrl = String(process.env.APP_URL || "").replace(/\/$/, "");
const webhook = process.env.DISCORD_WEBHOOK_REPORT;
if (!appUrl || !webhook) {
  console.error("APP_URL and DISCORD_WEBHOOK_REPORT are needed (the link goes to Discord, not into this log).");
  process.exit(1);
}
const db = remoteD1({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN, databaseId: process.env.D1_DATABASE_ID });
await migrate(db);
const { token } = await createInvite(db, { name, profile, role, createdBy: "github" });
const response = await fetch(webhook, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ content: `🔑 **Einladung für ${name || profile || "dich"}** (${role}, gilt ${INVITE_DAYS} Tage, einmal):\n${appUrl}/invite.html#${token}` }),
});
if (!response.ok) throw new Error(`Discord: HTTP ${response.status}`);
console.log("Invite created and sent to Discord.");
