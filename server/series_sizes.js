// How many volumes does a series have, and is it finished? (for the view "Reihen")
//
// Without this the app would always show a "next volume", also for
// "Der Mann ohne Eigenschaften" or "The Handmaid's Tale" volume 3. So it asks the AI once per series
// (not per book, that is only a few dozen): number of main volumes (without short stories, companion volumes)
// and whether the series is finished. The AI repeats the series name ("r"), otherwise the answer is dropped
// (as in server/series_check.js, against shifted answers).
// Remembered: finished 180 days, running series 30 days (a new volume may come).
// Plus the titles of all volumes in the order Goodreads uses (original and German). With them the app also finds
// books without a volume number in the title ("Das Wunder von Narnia", "Eine Woche voller Samstage") and can name
// the missing volumes. Table series_volumes.
// Where Hardcover knows the series (table series_hardcover, filled by the engine), its volumes count first
// (server/hardcover_series.js mergeVolumes); the AI still decides whether it is a real series.

import { ask, hasAi } from "./llm.js";
import { mergeVolumes, readSeriesHardcover } from "./hardcover_series.js";
import { seriesSizeKey } from "../public/js/stats/series.js";

export const SIZES_PER_CALL = 8;   // with titles the answers get long
const KEEP_DONE_MS = 180 * 24 * 3600 * 1000;
const KEEP_OPEN_MS = 30 * 24 * 3600 * 1000;
// No answer (-1) or "no series" (0) from a combined request: ask again singly right away, then rest.
// Otherwise a series without an answer would stay stuck at the front of the queue and all series behind it
// would never get their turn. Now every series asked is remembered, also without an answer.
const KEEP_UNSURE_MS = 60 * 24 * 3600 * 1000;   // after the one single request 60 days of rest
// Answers in the older format (other prompt, combined answers with 0) are asked again once
export const ASKED_BEFORE = Date.parse("2026-11-30T14:30:00Z");
const keepFor = (row) => (row.total <= 0 ? KEEP_UNSURE_MS : row.finished ? KEEP_DONE_MS : KEEP_OPEN_MS);

const plain = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
// same key as in the app
export const sizeKey = seriesSizeKey;

export function sizesPrompt(series) {
  const list = series.map((s, i) => `${i + 1}. ${s.name} – ${s.author}`).join("\n");
  return [
    { role: "system", content: "Du kennst Bücher und Buchreihen und antwortest nur mit JSON, ohne Erklärung." },
    { role: "user", content: `Nenne für jede dieser Buchreihen alle Hauptbände in der Reihenfolge, die Goodreads benutzt (z. B. Narnia in der Lese-Reihenfolge: "The Magician's Nephew" = 1). Ohne Kurzgeschichten, Novellen, Begleitbücher, Sammelbände.
Für jeden Band den Titel in der Originalsprache ("o") und, falls auf Deutsch erschienen, den deutschen Titel ("d", sonst "").
Ist die Reihe abgeschlossen ("f": true/false)?
Ist es keine echte Reihe mit aufeinander aufbauenden Bänden (z. B. ein einzelnes Buch in mehreren Teilen, lose Bücher mit derselben Figur oder einem gemeinsamen Oberbegriff wie Jules Vernes „Voyages extraordinaires“, Bilderbücher wie „Der Grüffelo“), antworte mit "b": [].
Kinderbuchreihen mit fortlaufenden Bänden (z. B. „Das Sams“ von Paul Maar, „Die Wilden Hühner“) sind echte Reihen.
Weißt du es nicht sicher, "b": [].
Wiederhole den Reihennamen genau so, wie er in der Liste steht ("r").
Antworte nur mit einem JSON-Array, z. B. [{"n": 1, "r": "The Hunger Games", "f": true, "b": [{"o": "The Hunger Games", "d": "Die Tribute von Panem – Tödliche Spiele"}, {"o": "Catching Fire", "d": "Die Tribute von Panem – Gefährliche Liebe"}, {"o": "Mockingjay", "d": "Die Tribute von Panem – Flammender Zorn"}, {"o": "The Ballad of Songbirds and Snakes", "d": "Die Tribute von Panem X"}]}]

${list}` },
  ];
}

// → { Nummer: { total, finished, titles: [[original, deutsch], …] } }
export function parseSizes(text, names) {
  const result = {};
  const raw = String(text || "");
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end < start) return result;
  let items;
  try { items = JSON.parse(raw.slice(start, end + 1)); } catch { return result; }
  for (const item of Array.isArray(items) ? items : []) {
    const n = Number(item && item.n);
    if (!(n >= 1 && n <= names.length)) continue;
    const said = plain(item && item.r);
    const asked = plain(names[n - 1]);
    if (!said || !(said === asked || said.startsWith(asked) || asked.startsWith(said))) continue;
    const text = (v) => String(v || "").trim().slice(0, 150);
    let titles = (Array.isArray(item.b) ? item.b : []).slice(0, 60).map((v) => (v && typeof v === "object" ? [text(v.o), text(v.d)] : [text(v), ""]))
      .filter(([o, d]) => o || d);
    // older answer form with number "z" without titles
    const count = titles.length || Math.round(Number(item && item.z)) || 0;
    if (count < 2) titles = [];
    result[n] = { total: count >= 2 && count <= 60 ? count : 0, finished: Boolean(item && item.f), titles };
  }
  return result;
}

// series: [{ name, author }] → { sizes: { sizeKey: { total, finished, titles, source?, disagree? } }, pending, unavailable? }
export async function cachedSizes(env, series, options = {}) {
  const result = await aiSizes(env, series, options);
  // also series the AI was not asked about yet (Hardcover can be quicker)
  const keys = [...new Set([...Object.keys(result.sizes), ...series.filter((s) => plain(s.name)).map((s) => sizeKey(s.name, s.author))])];
  const hc = keys.length ? await readSeriesHardcover(env.DB, keys).catch(() => ({})) : {};
  for (const key of keys) {
    const merged = mergeVolumes(result.sizes[key], hc[key]);
    if (merged) result.sizes[key] = merged;
  }
  return result;
}

async function aiSizes(env, series, { now = Date.now(), chatFn = ask, fetchFn = fetch } = {}) {
  const db = env.DB;
  const items = [];
  const seen = new Set();
  for (const s of series) {
    const key = sizeKey(s.name, s.author);
    if (!plain(s.name) || seen.has(key)) continue;
    seen.add(key);
    items.push({ ...s, key });
  }
  const sizes = {};
  const fresh = new Set();
  const retry = new Set();
  for (let i = 0; i < items.length; i += 50) {
    const part = items.slice(i, i + 50).map((s) => s.key);
    const { results } = await db.prepare(`SELECT key, total, finished, titles, checked FROM series_volumes WHERE key IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    for (const row of results || []) {
      let titles = [];
      try { titles = JSON.parse(row.titles || "[]"); } catch { titles = []; }
      sizes[row.key] = { total: row.total, finished: Boolean(row.finished), titles };
      if (row.checked >= ASKED_BEFORE && now - row.checked < keepFor(row)) fresh.add(row.key);
      else if (row.total <= 0) retry.add(row.key);
    }
  }
  // new series first (eight at a time), repeats singly (the AI answers a single series more carefully)
  const todo = [...items.filter((s) => !fresh.has(s.key) && !retry.has(s.key)), ...items.filter((s) => retry.has(s.key))];
  const batch = todo.length && retry.has(todo[0].key) ? todo.slice(0, 1) : todo.filter((s) => !retry.has(s.key)).slice(0, SIZES_PER_CALL);
  if (!batch.length) return { sizes, pending: 0 };
  if (!hasAi(env)) return { sizes, pending: 0, unavailable: true };
  let answers;
  try {
    const { text } = await chatFn(env, sizesPrompt(batch), { fetchFn, temperature: 0, maxTokens: 6000 });
    answers = parseSizes(text, batch.map((s) => s.name));
  } catch (error) {
    console.log(`Series lengths: AI not reachable (${error.message})`);
    return { sizes, pending: 0, unavailable: true };
  }
  const statements = [];
  for (const [i, s] of batch.entries()) {
    // without a (valid) answer: remember -1, so the queue moves on
    const answer = answers[i + 1] || { total: -1, finished: false, titles: [] };
    sizes[s.key] = answer;
    // "no series"/"don't know" from a combined request: ask once more singly right away
    const checked = answer.total <= 0 && batch.length > 1 ? now - KEEP_UNSURE_MS : now;
    statements.push(db.prepare("INSERT OR REPLACE INTO series_volumes (key, total, finished, titles, checked) VALUES (?, ?, ?, ?, ?)")
      .bind(s.key, answer.total, answer.finished ? 1 : 0, JSON.stringify(answer.titles), checked));
  }
  if (statements.length) await db.batch(statements);
  // uncertain answers from a combined request get a single turn right away
  const again = batch.length > 1 ? batch.filter((b) => !(sizes[b.key].total > 0)).length : 0;
  return { sizes, pending: Math.max(0, todo.length - batch.length) + again };
}
