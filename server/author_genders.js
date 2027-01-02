// Gender of authors for the page "Autorinnen & Autoren" (Frau, Mann, divers, gemischt).
//
// Source: Wikidata, property "sex or gender" (P21), looked up once per person, not per book.
//   - a person: their gender. Values other than woman/man (non-binary, genderfluid, intersex …) count as "d".
//   - a group or shared pen name (e.g. a couple writing under one name): the genders of its members.
//     All the same → that one, different → "x" (gemischt).
//   - not found: "" (the app shows it as "offen"). Nothing is guessed from first names: that fails for
//     non-binary people and pen names.
// Only the named author counts. Translators and illustrators are never looked at.
//
// Remembered in the table author_genders. Per request at most LOOKUPS_PER_CALL new people; the app asks again.

import { authorKey } from "./places.js";

export const LOOKUPS_PER_CALL = 12;
const PARALLEL = 4;                               // Wikidata allows a few requests at once per client
const KEEP_MS = 365 * 24 * 3600 * 1000;           // found: one year
const RETRY_MS = 30 * 24 * 3600 * 1000;           // not found: anew after 30 days
const TIMEOUT_MS = 8000;
const WIKIDATA = "https://query.wikidata.org/sparql";
export const GENDERS = ["w", "m", "d", "x"];

const WOMAN = new Set(["Q6581072", "Q1052281", "Q15145779"]);   // female, trans woman, cisgender woman
const MAN = new Set(["Q6581097", "Q2449503", "Q15145778"]);     // male, trans man, cisgender man

// Searches like the search box on wikidata.org. Keeps an item only if it is a person with a gender, or a group
// whose members (has part P527, or members with "member of" P463) are people with a gender.
export function genderQuery(author) {
  const name = String(author).replace(/["\\]/g, " ").trim();
  return `SELECT ?item ?links ?gender ?member ?memberGender WHERE {
  SERVICE wikibase:mwapi { bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch";
    mwapi:search "${name}"; mwapi:language "de". ?item wikibase:apiOutputItem mwapi:item. }
  ?item wikibase:sitelinks ?links.
  { ?item wdt:P31 wd:Q5; wdt:P21 ?gender }
  UNION { ?item wdt:P527 ?member. ?member wdt:P31 wd:Q5; wdt:P21 ?memberGender }
  UNION { ?member wdt:P463 ?item; wdt:P31 wd:Q5; wdt:P21 ?memberGender }
} ORDER BY DESC(?links) LIMIT 60`;
}

// "http://www.wikidata.org/entity/Q6581072" → "w". Unknown values (blank nodes) → null.
function classOf(uri) {
  const id = /\/entity\/(Q\d+)$/.exec(uri || "");
  if (!id) return null;
  if (WOMAN.has(id[1])) return "w";
  if (MAN.has(id[1])) return "m";
  return "d";
}

// One person with several values: woman or man only if every value says so, otherwise "d"
function personClass(values) {
  const set = new Set(values.filter(Boolean));
  if (!set.size) return "";
  return set.size === 1 ? [...set][0] : "d";
}

// From the answer: gender of the best-known match (most Wikipedia articles). "" = nothing.
export function genderFromWikidata(data) {
  const rows = (data && data.results && data.results.bindings) || [];
  if (!rows.length) return "";
  const best = rows[0].item.value;
  const mine = rows.filter((r) => r.item.value === best);
  const own = mine.map((r) => r.gender && classOf(r.gender.value)).filter(Boolean);
  if (own.length) return personClass(own);
  const members = new Map();
  for (const r of mine) {
    if (!r.member || !r.memberGender) continue;
    const list = members.get(r.member.value) || [];
    list.push(classOf(r.memberGender.value));
    members.set(r.member.value, list);
  }
  const classes = new Set([...members.values()].map(personClass).filter(Boolean));
  if (!classes.size) return "";
  return classes.size === 1 ? [...classes][0] : "x";
}

export async function wikidataGender(author, fetchFn) {
  try {
    const response = await fetchFn(`${WIKIDATA}?format=json&query=${encodeURIComponent(genderQuery(author))}`, {
      headers: { Accept: "application/sparql-results+json", "User-Agent": "captra/4 (private reading statistics)" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? { gender: genderFromWikidata(await response.json()), ok: true } : { gender: "", ok: false };
  } catch {
    return { gender: "", ok: false };
  }
}

export const rememberGender = (db, key, gender, now) =>
  db.prepare("INSERT OR REPLACE INTO author_genders (key, gender, checked) VALUES (?, ?, ?)").bind(key, gender, now).run();

// authors: names as in the book list. Returns { genders: { name: "w" | "m" | "d" | "x" | "" }, pending }.
// Names Wikidata could not be asked about (not reachable) are left out, the app asks again later.
export async function cachedGenders(env, authors, { now = Date.now(), fetchFn = fetch } = {}) {
  const db = env.DB;
  const keys = new Map();
  for (const name of authors) {
    const key = authorKey(name);
    if (key) keys.set(name, key);
  }
  const known = new Map();
  const unique = [...new Set(keys.values())];
  for (let i = 0; i < unique.length; i += 50) {   // D1 does not allow any number of ? at once
    const part = unique.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT key, gender, checked FROM author_genders WHERE key IN (${part.map(() => "?").join(",")})`)
      .bind(...part).all();
    for (const row of results || []) known.set(row.key, row);
  }
  const fresh = (row) => row && now - row.checked < (row.gender ? KEEP_MS : RETRY_MS);
  const genders = {};
  const todo = new Map();   // key → first name with that key
  for (const [name, key] of keys) {
    const row = known.get(key);
    if (fresh(row)) genders[name] = row.gender;
    else if (!todo.has(key)) todo.set(key, name);
  }
  const batch = [...todo].slice(0, LOOKUPS_PER_CALL);
  const found = new Map();
  for (let i = 0; i < batch.length; i += PARALLEL) {
    const part = batch.slice(i, i + PARALLEL);
    const answers = await Promise.all(part.map(([, name]) => wikidataGender(name, fetchFn)));
    for (const [k, [key]] of part.entries()) {
      if (!answers[k].ok) continue;
      found.set(key, answers[k].gender);
      await rememberGender(db, key, answers[k].gender, now);
    }
  }
  for (const [name, key] of keys) if (found.has(key)) genders[name] = found.get(key);
  // Wikidata not reachable at all: stop for now instead of letting the app ask round after round
  const pending = batch.length && !found.size ? 0 : Math.max(0, todo.size - batch.length);
  return { genders, pending };
}
