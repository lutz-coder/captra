// Countries for the map on the page "Erschienen":
//   - origin: where the author was born (Wikidata), otherwise citizenship,
//     otherwise what the AI knows
//   - setting: in which country (at most two) the book is set. Wikidata has that only for
//     few books, so the server asks the AI here, several books at once.
// Countries as two-letter ISO 3166 codes ("DE", "US", "IE"), shown with German names on the map.
//
// Everything is remembered in the database (tables author_countries and book_places), so every book
// is looked up only once. Per request the server looks up at most LOOKUPS_PER_CALL new
// books, so a request does not take too long. The app then simply asks again.

import { lastName } from "./cover_sources.js";
import { normalTitle } from "./blurb.js";
import { ask, hasAi } from "./llm.js";

export const LOOKUPS_PER_CALL = 12;
const KEEP_MS = 365 * 24 * 3600 * 1000;          // found: one year
const RETRY_MS = 3 * 24 * 3600 * 1000;           // not found: anew after 3 days
const NO_AI_MS = 12 * 3600 * 1000;               // AI not reachable (e.g. daily limit): anew after 12 hours
const TIMEOUT_MS = 8000;
const WIKIDATA = "https://query.wikidata.org/sparql";
const CODE = /^[A-Z]{2}$/;

export const bookKey = (title, author) => `${normalTitle(title)}|${normalTitle(lastName(author))}`;
export const authorKey = (author) => normalTitle(author);

// ============================================================
// Origin via Wikidata
// ============================================================

// Searches the person like the search on wikidata.org (also finds "J.R.R. Tolkien" for "J. R. R. Tolkien"),
// only humans, the best known first (most Wikipedia articles).
export function wikidataQuery(author) {
  const name = String(author).replace(/["\\]/g, " ").trim();
  return `SELECT ?item ?birth ?citizen ?links WHERE {
  SERVICE wikibase:mwapi { bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch";
    mwapi:search "${name}"; mwapi:language "de". ?item wikibase:apiOutputItem mwapi:item. }
  ?item wdt:P31 wd:Q5; wikibase:sitelinks ?links.
  OPTIONAL { ?item wdt:P19/wdt:P17/wdt:P297 ?birth }
  OPTIONAL { ?item wdt:P27/wdt:P297 ?citizen }
} ORDER BY DESC(?links) LIMIT 20`;
}

// From the answer: country of birth of the best known person, otherwise their citizenship. "" = nothing.
export function countryFromWikidata(data) {
  const rows = (data && data.results && data.results.bindings) || [];
  if (!rows.length) return "";
  const best = rows[0].item.value;
  const mine = rows.filter((r) => r.item.value === best);
  const pick = (field) => mine.map((r) => r[field] && r[field].value).find((v) => v && CODE.test(v));
  return pick("birth") || pick("citizen") || "";
}

export async function wikidataCountry(author, fetchFn) {
  try {
    const response = await fetchFn(`${WIKIDATA}?format=json&query=${encodeURIComponent(wikidataQuery(author))}`, {
      headers: { Accept: "application/sparql-results+json", "User-Agent": "Lesestatistik/3.2 (privat)" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? { country: countryFromWikidata(await response.json()), ok: true } : { country: "", ok: false };
  } catch {
    return { country: "", ok: false };
  }
}

export const rememberCountry = (db, key, country, now) =>
  db.prepare("INSERT OR REPLACE INTO author_countries (key, country, checked) VALUES (?, ?, ?)").bind(key, country, now).run();

// With memory (table author_countries). Returns the code or "".
export async function authorCountry(db, author, now = Date.now(), fetchFn = fetch) {
  const key = authorKey(author);
  if (!key) return "";
  const row = await db.prepare("SELECT country, checked FROM author_countries WHERE key = ?").bind(key).first();
  if (row && now - row.checked < (row.country ? KEEP_MS : RETRY_MS)) return row.country;
  const { country, ok } = await wikidataCountry(author, fetchFn);
  if (ok) await rememberCountry(db, key, country, now);
  return country;
}

// ============================================================
// Setting (and origin as a fallback) via the AI
// ============================================================

export function placesPrompt(books) {
  const list = books.map((b, i) => `${i + 1}. "${b.title}" von ${b.author || "unbekannt"}`).join("\n");
  return [
    { role: "system", content: "Du bist eine genaue Literatur-Datenbank. Du antwortest nur mit JSON, ohne Erklärung. Wenn du ein Buch nicht sicher kennst, gibst du leere Werte zurück, statt zu raten." },
    { role: "user", content: `Für jedes Buch: In welchem Land ist die Autorin / der Autor geboren, und in welchem Land (höchstens zwei, das wichtigste zuerst) spielt die Handlung?
Länder als ISO-3166-1-alpha-2-Code in Großbuchstaben (z. B. "DE", "US", "GB", "IE"). Spielt das Buch in einer erfundenen Welt, an keinem echten Ort, oder ist es ein Sachbuch ohne Schauplatz, ist "setting" leer.
Antworte nur mit einem JSON-Array in dieser Form:
[{"n": 1, "author": "US", "setting": ["US"]}, {"n": 2, "author": "", "setting": []}]

${list}` },
  ];
}

// Read the AI's answer. Returns per number (from 1) { author, setting }, only valid codes.
export function parsePlaces(text, count) {
  const result = {};
  const start = String(text || "").indexOf("[");
  const end = String(text || "").lastIndexOf("]");
  if (start < 0 || end < start) return result;
  let items;
  try {
    items = JSON.parse(text.slice(start, end + 1));
  } catch {
    return result;
  }
  for (const item of Array.isArray(items) ? items : []) {
    const n = Number(item && item.n);
    if (!(n >= 1 && n <= count)) continue;
    const author = String(item.author || "").toUpperCase();
    const setting = (Array.isArray(item.setting) ? item.setting : []).map((c) => String(c).toUpperCase()).filter((c) => CODE.test(c));
    result[n] = { author: CODE.test(author) ? author : "", setting: [...new Set(setting)].slice(0, 2) };
  }
  return result;
}

// ============================================================
// Everything together
// ============================================================

// books: [{ id, title, author }]. Returns: { places: { id: { author, setting: [] } }, pending: number still open }
// Without an AI key (Gemini or Groq) there is only the origin (Wikidata), no setting.
export async function cachedPlaces(env, books, { now = Date.now(), fetchFn = fetch, chatFn = ask } = {}) {
  const db = env.DB;
  const places = {};
  const keys = new Map();
  for (const b of books) {
    const key = bookKey(b.title, b.author);
    if (key !== "|") keys.set(b.id, key);
  }
  // 1. what is already in the database (in chunks, D1 does not allow any number of ? at once)
  const known = new Map();
  const unique = [...new Set(keys.values())];
  for (let i = 0; i < unique.length; i += 50) {
    const part = unique.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT key, author_country, setting, checked FROM book_places WHERE key IN (${part.map(() => "?").join(",")})`)
      .bind(...part).all();
    for (const row of results || []) known.set(row.key, row);
  }
  const fresh = (row) => row && now - row.checked < (row.setting === "?" ? NO_AI_MS : KEEP_MS);
  const todo = [];
  for (const b of books) {
    const row = known.get(keys.get(b.id));
    if (fresh(row)) places[b.id] = { author: row.author_country, setting: row.setting && row.setting !== "?" ? row.setting.split(",") : [] };
    else if (keys.has(b.id) && !todo.some((t) => keys.get(t.id) === keys.get(b.id))) todo.push(b);
  }
  // 2. look up a few new ones
  const batch = todo.slice(0, LOOKUPS_PER_CALL);
  if (batch.length) {
    let answers = null;
    if (hasAi(env)) {
      try {
        const { text } = await chatFn(env, placesPrompt(batch), { fetchFn, temperature: 0, maxTokens: 2500 });
        answers = parsePlaces(text, batch.length);
      } catch (error) {
        console.log(`Countries: AI not reachable (${error.message})`);
      }
    }
    for (const [i, b] of batch.entries()) {
      const ai = answers ? answers[i + 1] || { author: "", setting: [] } : null;
      const author = (await authorCountry(db, b.author, now, fetchFn)) || (ai ? ai.author : "");
      const setting = ai ? ai.setting.join(",") : "?";   // "?" = AI not asked, again later
      await db.prepare("INSERT OR REPLACE INTO book_places (key, author_country, setting, checked) VALUES (?, ?, ?, ?)")
        .bind(keys.get(b.id), author, setting, now).run();
      places[b.id] = { author, setting: ai ? ai.setting : [] };
    }
    // equal books (same key, other id) get the same
    for (const b of books) {
      if (places[b.id]) continue;
      const twin = batch.find((t) => keys.get(t.id) === keys.get(b.id));
      if (twin) places[b.id] = places[twin.id];
    }
  }
  return { places, pending: Math.max(0, todo.length - batch.length) };
}
