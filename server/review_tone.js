// Tone of your reviews: does the text sound more enthusiastic or more critical than your stars?
//
// Not only the stars count, also what you wrote. A 4 with "one of my
// favourite books" is worth more than a 4 with "dragged on quite a bit". The AI reads every review together
// with the stars and gives a number from -2 (clearly more critical than the stars) to 2 (clearly
// more enthusiastic). 0 = matches the stars or says nothing about them.
// In the browser this becomes a small extra signal in the enjoyment value (stats/taste.js enjoyment).
//
// The AI also names what you praise ("p") and what you criticise ("k"),
// from a fixed list (THEMES). From that the reading profile shows what often matters to you in reviews.
// And as for the publication years (server/series_check.js), the AI repeats the first words of every review
// ("w"): if they do not match, the answer was shifted and is dropped.
//
// Remembered in the table review_notes, but without the book and without the text: the key is a
// checksum of stars and text. If the review changes, it is read again.

import { ask, hasAi } from "./llm.js";

const split = (text) => String(text || "").split(",").filter(Boolean);

export const TONE_PER_CALL = 15;   // this many reviews per AI request, the app then asks again
export const MAX_TEXT = 1500;      // longer reviews are shortened
export const MIN_TEXT = 15;        // shorter ones say too little

// What a review can praise or criticise (fixed list, so it can be counted)
export const THEMES = {
  figuren: "Figuren", sprache: "Sprache", spannung: "Spannung", tiefgang: "Tiefgang", humor: "Humor",
  ende: "Ende", tempo: "Tempo", atmosphaere: "Atmosphäre", idee: "Idee", gefuehl: "Gefühl", welt: "Welt",
};

// The first words of a review, made comparable (for the check "w")
const firstWords = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9 ]/g, " ").trim().split(/\s+/).slice(0, 3).join(" ");
export function sameStart(said, text) {
  const a = firstWords(said);
  const b = firstWords(text);
  if (!a || !b) return false;
  return a === b || b.startsWith(a) || a.startsWith(b) || a.split(" ")[0] === b.split(" ")[0];
}

// Checksum (FNV-1a twice, 16 hex characters). Same stars and same text = same key.
export function toneKey(rating, text) {
  const input = `${rating}|${text}`;
  const fnv = (seed) => {
    let h = seed;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  };
  return fnv(2166136261) + fnv(84696351);
}

// Goodreads-Rezensionen enthalten manchmal HTML (<br />, <i>)
export const plainText = (text) => String(text || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

export function tonePrompt(reviews) {
  const list = reviews.map((r, i) => `${i + 1}. ${r.rating} Sterne: "${r.text.slice(0, MAX_TEXT)}"`).join("\n");
  return [
    { role: "system", content: "Du liest kurze Buch-Rezensionen und antwortest nur mit JSON, ohne Erklärung." },
    { role: "user", content: `Hier sind Rezensionen einer Leserin, jeweils mit ihren Sternen (1 bis 5).
Sie gibt oft 4 oder 5 Sterne. Sag für jede, ob der Text begeisterter oder kritischer klingt als die Sterne:
2 = deutlich begeisterter (z. B. "Lieblingsbuch", "hat mich umgehauen" bei 4 Sternen),
1 = etwas begeisterter, 0 = passt zu den Sternen oder sagt nichts über Gefallen (nur Inhalt, Zitat, Notiz),
-1 = etwas kritischer (z. B. "zog sich" bei 4 Sternen), -2 = deutlich kritischer.
Nenne außerdem, was sie lobt ("p") und was sie kritisiert ("k"), nur mit diesen Wörtern:
${Object.keys(THEMES).join(", ")}. Nichts davon: leere Liste.
Wiederhole die ersten drei Wörter jeder Rezension ("w"), damit die Antwort sicher zur richtigen gehört.
Antworte nur mit einem JSON-Array in dieser Form: [{"n": 1, "w": "Eins meiner liebsten", "t": 2, "p": ["figuren", "sprache"], "k": ["ende"]}]

${list}` },
  ];
}

// Read the answer. Without texts (older calls, tests): { number: tone }. With texts: { number: { t, p, k } },
// shifted answers (first words do not match) are missing.
export function parseNotes(text, texts) {
  const result = {};
  for (const item of jsonArray(text)) {
    const n = Number(item && item.n);
    const t = Number(item && item.t);
    if (!(n >= 1 && n <= texts.length) || !Number.isFinite(t)) continue;
    if (!sameStart(item.w, texts[n - 1])) continue;
    const pick = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((k) => k in THEMES))].slice(0, 4);
    result[n] = { t: Math.max(-2, Math.min(2, Math.round(t))), p: pick(item.p), k: pick(item.k) };
  }
  return result;
}

function jsonArray(text) {
  const raw = String(text || "");
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end < start) return [];
  try {
    const items = JSON.parse(raw.slice(start, end + 1));
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export function parseTone(text, count) {
  const result = {};
  const raw = String(text || "");
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end < start) return result;
  let items;
  try {
    items = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return result;
  }
  for (const item of Array.isArray(items) ? items : []) {
    const n = Number(item && item.n);
    const t = Number(item && item.t);
    if (n >= 1 && n <= count && Number.isFinite(t)) result[n] = Math.max(-2, Math.min(2, Math.round(t)));
  }
  return result;
}

// reviews: [{ id, rating, text }]. Returns: { tone: { id: -2 … 2 }, notes: { id: { p, k } }, pending, unavailable? }
export async function cachedTone(env, reviews, { now = Date.now(), chatFn = ask, fetchFn = fetch } = {}) {
  const db = env.DB;
  const items = reviews.map((r) => ({ ...r, text: plainText(r.text) })).filter((r) => r.text.length >= MIN_TEXT && r.rating >= 1 && r.rating <= 5)
    .map((r) => ({ ...r, key: toneKey(r.rating, r.text) }));
  const known = new Map();
  const unique = [...new Set(items.map((r) => r.key))];
  for (let i = 0; i < unique.length; i += 50) {
    const part = unique.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT key, tone, praise, critique FROM review_notes WHERE key IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    for (const row of results || []) known.set(row.key, { t: row.tone, p: split(row.praise), k: split(row.critique) });
  }
  const tone = {};
  const notes = {};
  const todo = [];
  const seen = new Set();
  for (const r of items) {
    if (!known.has(r.key) && !seen.has(r.key)) { seen.add(r.key); todo.push(r); }
  }
  const fill = () => {
    for (const r of items) {
      if (!known.has(r.key)) continue;
      const { t, p, k } = known.get(r.key);
      tone[r.id] = t;
      if (p.length || k.length) notes[r.id] = { p, k };
    }
  };
  fill();
  const batch = todo.slice(0, TONE_PER_CALL);
  if (!batch.length) return { tone, notes, pending: 0 };
  if (!hasAi(env)) return { tone, notes, pending: 0, unavailable: true };
  let answers;
  try {
    const { text } = await chatFn(env, tonePrompt(batch), { fetchFn, temperature: 0, maxTokens: 1500 });
    answers = parseNotes(text, batch.map((r) => r.text));
  } catch (error) {
    console.log(`Rezensionen: KI nicht erreichbar (${error.message})`);
    return { tone, notes, pending: 0, unavailable: true };
  }
  const statements = [];
  for (const [i, r] of batch.entries()) {
    if (!(i + 1 in answers)) continue;   // missing in the answer: again next time
    const a = answers[i + 1];
    statements.push(db.prepare("INSERT OR REPLACE INTO review_notes (key, tone, praise, critique, checked) VALUES (?, ?, ?, ?, ?)")
      .bind(r.key, a.t, a.p.join(","), a.k.join(","), now));
    known.set(r.key, a);
  }
  if (statements.length) await db.batch(statements);
  fill();
  // nothing understood: do not keep asking forever
  return { tone, notes, pending: statements.length ? Math.max(0, todo.length - batch.length) : 0 };
}
