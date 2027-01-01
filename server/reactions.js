// Likes and comments on what the others read (friends card, "Neuigkeiten" at the profile picture). Since 4.8.
//
// A reaction belongs to an event of a profile (owner): "finished|<title key>", "started|…", "added|…" or "tip|…"
// (stats/reactions.js targetOf). author = the profile that liked or commented. Likes: one per person and event,
// not on your own; comments also on your own (answers).
// Everyone logged in reads all reactions (members read every profile anyway), but writes only as their own
// profile (server/permissions.js canEditProfile) and deletes only their own.
// The table is created on first use, so an existing database needs no manual step.

export const KINDS = ["like", "comment"];
export const MAX_TEXT = 500;
export const MAX_LIST = 1000;      // newest reactions sent to the app
const PROFILE = /^[a-z0-9-]{1,60}$/;

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS reactions (
    id       TEXT    PRIMARY KEY,
    owner    TEXT    NOT NULL,
    target   TEXT    NOT NULL,
    title    TEXT    NOT NULL DEFAULT '',
    author   TEXT    NOT NULL,
    kind     TEXT    NOT NULL,
    text     TEXT    NOT NULL DEFAULT '',
    created  INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS reactions_created ON reactions (created)",
  "CREATE UNIQUE INDEX IF NOT EXISTS reactions_one_like ON reactions (owner, target, author) WHERE kind = 'like'",
];

const ready = new WeakSet();
export async function ensureTables(db) {
  if (ready.has(db)) return;
  for (const sql of TABLES) await db.prepare(sql).run();
  ready.add(db);
}

const clean = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// Checks a new reaction. → { reaction } or { error }
export function checkReaction({ owner, target, title, author, kind, text }) {
  if (!PROFILE.test(String(owner || "")) || !PROFILE.test(String(author || ""))) return { error: "Ungültiges Profil." };
  if (!KINDS.includes(kind)) return { error: "Unbekannte Reaktion." };
  if (owner === author && kind === "like") return { error: "Eigene Bücher kann man nicht liken." };   // answering is fine
  const t = clean(target, 300);
  if (!/^(finished|started|added|tip)\|.+/.test(t)) return { error: "Unbekanntes Ereignis." };
  const body = kind === "comment" ? clean(text, MAX_TEXT) : "";
  if (kind === "comment" && !body) return { error: "Der Kommentar ist leer." };
  return { reaction: { owner, target: t, title: clean(title, 200), author, kind, text: body } };
}

export async function listReactions(db, { limit = MAX_LIST } = {}) {
  await ensureTables(db);
  const { results } = await db.prepare("SELECT id, owner, target, title, author, kind, text, created FROM reactions ORDER BY created DESC LIMIT ?1")
    .bind(limit).all();
  return results || [];
}

// → the stored reaction (a second like of the same person is the first one)
export async function addReaction(db, reaction, now = Date.now()) {
  await ensureTables(db);
  const id = crypto.randomUUID();
  const r = { id, ...reaction, created: now };
  await db.prepare("INSERT OR IGNORE INTO reactions (id, owner, target, title, author, kind, text, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
    .bind(r.id, r.owner, r.target, r.title, r.author, r.kind, r.text, r.created).run();
  if (r.kind === "like") {
    const row = await db.prepare("SELECT id, owner, target, title, author, kind, text, created FROM reactions WHERE owner = ?1 AND target = ?2 AND author = ?3 AND kind = 'like'")
      .bind(r.owner, r.target, r.author).first();
    return row || r;
  }
  return r;
}

// Deletes a reaction if `may(author)` says so. → true when deleted
export async function removeReaction(db, id, may) {
  await ensureTables(db);
  const row = await db.prepare("SELECT author FROM reactions WHERE id = ?1").bind(String(id || "")).first();
  if (!row || !may(row.author)) return false;
  await db.prepare("DELETE FROM reactions WHERE id = ?1").bind(String(id)).run();
  return true;
}
