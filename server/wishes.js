// Change wishes from the app ("Wunsch senden" in the profile menu). Each wish is stored, so they can be collected
// and ticked off later (Einstellungen → Wünsche), and sent to a Discord channel.
//
// Everyone logged in sends and sees their own wishes; the admin sees all and marks them done or deletes them.
// The demo cannot send (server/permissions.js): strangers would fill the channel.
// The webhook URL is the secret DISCORD_WEBHOOK_WUENSCHE (GitHub secret, copied to Pages by scripts/sync_secrets.mjs).
// Without it the wish is only stored. The table is created on first use, so an existing database needs no manual step.

export const MAX_TEXT = 2000;
export const MAX_PER_DAY = 10;
const DAY = 24 * 60 * 60 * 1000;
const DISCORD_MAX = 2000;   // characters per Discord message
const WEBHOOK = /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//;

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS wishes (
    id       TEXT    PRIMARY KEY,
    user_id  TEXT    NOT NULL,
    name     TEXT    NOT NULL DEFAULT '',
    profile  TEXT    NOT NULL DEFAULT '',
    text     TEXT    NOT NULL,
    page     TEXT    NOT NULL DEFAULT '',
    version  TEXT    NOT NULL DEFAULT '',
    created  INTEGER NOT NULL,
    done     INTEGER NOT NULL DEFAULT 0)`,
  "CREATE INDEX IF NOT EXISTS wishes_user ON wishes (user_id, created)",
];

const ready = new WeakSet();
export async function ensureTables(db) {
  if (ready.has(db)) return;
  for (const sql of TABLES) await db.prepare(sql).run();
  ready.add(db);
}

const line = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
// Keeps line breaks (a wish may be a small list), but no runs of empty lines
const block = (value, max) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ")
  .replace(/\n{3,}/g, "\n\n").trim().slice(0, max);

// Checks a new wish. → { wish } or { error }
export function checkWish({ text, page, version, profile }) {
  const body = block(text, MAX_TEXT);
  if (!body) return { error: "Der Wunsch ist leer." };
  return { wish: { text: body, page: line(page, 60), version: line(version, 20), profile: /^[a-z0-9-]{1,60}$/.test(profile || "") ? profile : "" } };
}

const COLUMNS = "id, user_id, name, profile, text, page, version, created, done";

// The admin gets all wishes, everyone else only their own. Open ones first, newest first.
export async function listWishes(db, user) {
  await ensureTables(db);
  const all = user.role === "admin";
  const sql = `SELECT ${COLUMNS} FROM wishes ${all ? "" : "WHERE user_id = ?1 "}ORDER BY done, created DESC LIMIT 500`;
  const statement = db.prepare(sql);
  const { results } = await (all ? statement : statement.bind(user.id)).all();
  return (results || []).map((w) => ({ ...w, done: Boolean(w.done), mine: w.user_id === user.id }));
}

export async function countToday(db, userId, now = Date.now()) {
  await ensureTables(db);
  const row = await db.prepare("SELECT COUNT(*) AS n FROM wishes WHERE user_id = ?1 AND created > ?2").bind(userId, now - DAY).first();
  return Number(row && row.n) || 0;
}

export async function addWish(db, user, wish, now = Date.now()) {
  await ensureTables(db);
  const w = { id: crypto.randomUUID(), user_id: user.id, name: line(user.name, 80), ...wish, created: now, done: 0 };
  await db.prepare(`INSERT INTO wishes (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`)
    .bind(w.id, w.user_id, w.name, w.profile, w.text, w.page, w.version, w.created, w.done).run();
  return { ...w, done: false, mine: true };
}

// → true when the wish exists
export async function setDone(db, id, done) {
  await ensureTables(db);
  const result = await db.prepare("UPDATE wishes SET done = ?2 WHERE id = ?1").bind(String(id || ""), done ? 1 : 0).run();
  return Boolean(result && result.meta && result.meta.changes);
}

// Deletes a wish if `may(row)` says so. → true when deleted
export async function removeWish(db, id, may) {
  await ensureTables(db);
  const row = await db.prepare("SELECT user_id, done FROM wishes WHERE id = ?1").bind(String(id || "")).first();
  if (!row || !may(row)) return false;
  await db.prepare("DELETE FROM wishes WHERE id = ?1").bind(String(id)).run();
  return true;
}

// The Discord message: who, where, which version, then the wish itself
export function discordText(wish) {
  const who = wish.name || wish.profile || "Jemand";
  const where = [wish.page && `Seite ${wish.page}`, wish.version && `Version ${wish.version}`].filter(Boolean).join(" · ");
  const head = `**Neuer Wunsch von ${who}**${where ? ` (${where})` : ""}\n`;
  const text = wish.text.length > DISCORD_MAX - head.length ? `${wish.text.slice(0, DISCORD_MAX - head.length - 1)}…` : wish.text;
  return head + text;
}

// → true when Discord took it, false without webhook or on an error (the wish is stored anyway)
export async function sendToDiscord(env, wish, fetchFn = fetch) {
  const webhook = String(env.DISCORD_WEBHOOK_WUENSCHE || "");
  if (!WEBHOOK.test(webhook)) return false;
  try {
    const response = await fetchFn(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // allowed_mentions: a wish with "@everyone" must not ping anyone
      body: JSON.stringify({ content: discordText(wish), allowed_mentions: { parse: [] } }),
    });
    if (!response.ok) console.error(`Wish to Discord: HTTP ${response.status}`);
    return response.ok;
  } catch (error) {
    console.error("Wish to Discord:", error.message);
    return false;
  }
}
