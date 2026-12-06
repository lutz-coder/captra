// Ask for series and original titles: does a book belong to a series whose volumes build on each other,
// which volume is it, and what is it called in the original?
//
// Why: the series filter (public/js/stats/series.js) knows the volume number only from the Goodreads title ("#2")
// or from the book DNA. Without it, "Biss zur Mittagsstunde" was suggested although volume 1 (Twilight)
// had only 2 stars.
// The AI gets title and author and names the series (with its original name, so it matches the Goodreads title)
// and the volume. Also the original title: with it the app recognises translations ("A Little Life" from the
// pool = "Ein wenig Leben" that you are reading), even when publication year and book DNA do not match.
// And the year of first publication (never the year of a newer edition).
//
// With 40 books per request the AI's numbers no longer matched the books (the Odyssey got
// "The Magician's Nephew" (1955), "Das Lied des Achill" got "The Hitchhiker's Guide to the Galaxy" (1979)). So:
//   - the AI repeats the title ("t"); if it does not match the book asked, the answer is dropped,
//   - fewer books per request,
//   - plus the author's birth year ("g"): a publication year before the 12th birthday is impossible.
// Remembered in the table book_facts (key as for the suggestions: title|last name), also "no series".

import { ask, hasAi } from "./llm.js";

export const SERIES_PER_CALL = 20;   // this many books per AI request, the app then asks again (40 was too many)

export function seriesPrompt(books) {
  const list = books.map((b, i) => `${i + 1}. ${b.title} – ${b.author}`).join("\n");
  return [
    { role: "system", content: "Du kennst Bücher und Buchreihen und antwortest nur mit JSON, ohne Erklärung." },
    { role: "user", content: `Gehört jedes dieser Bücher zu einer Reihe, deren Bände aufeinander aufbauen (Fortsetzungen, z. B. "Biss zur Mittagsstunde" = Band 2 der Twilight-Reihe)?
Lose Reihen, deren Bände man in beliebiger Reihenfolge lesen kann (z. B. viele Krimireihen, Scheibenwelt), zählen NICHT.
Nenne die Reihe mit ihrem Originalnamen (bei übersetzten Büchern den Namen in der Originalsprache, z. B. "The Twilight Saga") und die Nummer des Bandes.
Vorgeschichten als 0.5. Weißt du es nicht sicher, nenne keine Reihe.
Nenne außerdem den Originaltitel (Titel der Erstausgabe in der Originalsprache, z. B. "Ein wenig Leben" → "A Little Life")
und das Jahr der Erstveröffentlichung (der Erstausgabe in der Originalsprache, nicht einer Übersetzung oder Neuausgabe; weißt du es nicht, 0).
Nenne auch das Geburtsjahr der Autor:in ("g", weißt du es nicht, 0). Verwechsle es nicht mit dem Erscheinungsjahr.
Wiederhole bei jedem Buch den Titel genau so, wie er in der Liste steht ("t"), damit die Antwort sicher zum richtigen Buch gehört.
Antworte nur mit einem JSON-Array, z. B. [{"n": 1, "t": "Biss zur Mittagsstunde", "o": "New Moon", "j": 2006, "g": 1973, "r": "The Twilight Saga", "b": 2}, {"n": 2, "t": "Das Lied des Achill", "o": "The Song of Achilles", "j": 2011, "g": 1978, "r": "", "b": 0}]

${list}` },
  ];
}

export const MIN_AGE = 12;   // you must be at least this old to publish a book

// Make titles comparable: lower case, without a leading article, only letters and digits
const plain = (text) => String(text || "").toLowerCase().trim().replace(/^(der|die|das|ein|eine|the|a|an|le|la|les|el)\s+/, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\([^)]*\)/g, "").replace(/[^\p{L}\p{N}]/gu, "");   // every script, not only a–z

// Does the answer belong to the book asked? said: title from the answer ("t"), asked: title from the list.
// Equal, or one starts with the other (subtitle, series addition), at least 4 characters.
export function sameTitle(said, asked) {
  const a = plain(said);
  const b = plain(asked);
  if (a.length < 4 || b.length < 4) return a === b && a.length > 0;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

// Read the AI's answer: { number: { name, n, original, year, born } }, n 0 = no series, year/born 0 = unknown.
// titles: the titles asked in the same order. If "t" does not match, the answer does not count.
export function parseSeries(text, count, thisYear = new Date().getFullYear(), titles = null) {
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
    if (!(n >= 1 && n <= count)) continue;
    const name = String((item && item.r) || "").trim().slice(0, 120);
    const volume = Number(item && item.b);
    const original = String((item && item.o) || "").trim().slice(0, 200);
    const said = Math.round(Number(item && item.j));
    if (titles && !sameTitle(item && item.t, titles[n - 1])) continue;   // shifted: drop it, again next time
    const saidBorn = Math.round(Number(item && item.g));
    const born = saidBorn && saidBorn >= -3000 && saidBorn <= thisYear - MIN_AGE ? saidBorn : 0;
    let year = said >= 1000 && said <= thisYear ? said : 0;   // Unsinn (0, "?", Zukunft) = unbekannt
    if (year && born && year < born + MIN_AGE) year = 0;     // impossible before the 12th birthday
    const facts = { original, year, born };
    result[n] = name && volume > 0 && volume <= 100 ? { name, n: volume, ...facts } : { name: "", n: 0, ...facts };
  }
  return result;
}

// books: [{ key, title, author }]. Returns: { series: { key: { name, n, original, year, born } }, pending, unavailable? }
export async function cachedSeries(env, books, { now = Date.now(), chatFn = ask, fetchFn = fetch } = {}) {
  const db = env.DB;
  const items = books.filter((b) => b.key && b.title);
  const keys = [...new Set(items.map((b) => b.key))];
  const series = {};
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT key, series, n, original, year, born FROM book_facts WHERE key IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    for (const row of results || []) series[row.key] = { name: row.series, n: row.n, original: row.original, year: row.year, born: row.born };
  }
  const seen = new Set();
  const todo = items.filter((b) => !(b.key in series) && !seen.has(b.key) && seen.add(b.key));
  const batch = todo.slice(0, SERIES_PER_CALL);
  if (!batch.length) return { series, pending: 0 };
  if (!hasAi(env)) return { series, pending: 0, unavailable: true };
  let answers;
  try {
    const { text } = await chatFn(env, seriesPrompt(batch), { fetchFn, temperature: 0, maxTokens: 2500 });
    answers = parseSeries(text, batch.length, new Date(now).getUTCFullYear(), batch.map((b) => b.title));
  } catch (error) {
    console.log(`Series: AI not reachable (${error.message})`);
    return { series, pending: 0, unavailable: true };
  }
  const statements = [];
  for (const [i, b] of batch.entries()) {
    const answer = answers[i + 1];
    if (!answer) continue;   // missing in the answer: again next time
    statements.push(db.prepare("INSERT OR REPLACE INTO book_facts (key, series, n, original, year, born, checked) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(b.key, answer.name, answer.n, answer.original, answer.year, answer.born, now));
    series[b.key] = answer;
  }
  if (statements.length) await db.batch(statements);
  // nothing understood: do not keep asking forever
  return { series, pending: statements.length ? Math.max(0, todo.length - batch.length) : 0 };
}
