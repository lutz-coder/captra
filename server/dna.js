// Book DNA for the suggestions: how a book feels, as numbers.
//
// Just as Spotify knows "danceable", "energetic" etc. for every song, every book gets
// eight axes (1 to 5, including language) and a few tags from a fixed list. That is in no
// free database, so the AI estimates it, several books at once.
// If the AI does not know a book for sure, it says so (known = false). The
// taste model does not use such books, so no guessed values distort your profile.
//
// Remembered in the table book_dna (a book is asked only once, for all profiles).
// At most DNA_PER_CALL new books per request; the app then simply asks again (as for the countries).

import { ask, hasAi } from "./llm.js";
import { bookKey } from "./places.js";

export const DNA_PER_CALL = 40;   // fewer AI requests, Gemini handles long lists
const KEEP_MS = 365 * 24 * 3600 * 1000;      // estimated: one year
const RETRY_MS = 45 * 24 * 3600 * 1000;      // the AI did not know: ask again only after 45 days (3 days cost requests every week)
const OLD_MS = 3 * 24 * 3600 * 1000;         // old DNA with fewer axes: anew after 3 days

// The axes, in this order. 1 = left word, 5 = right word.
// (Same list in the browser: public/js/stats/dna.js)
export const AXES = [
  ["weight", "leicht", "schwer/belastend"],
  ["tempo", "ruhig", "rasant"],
  ["focus", "Handlung", "Figuren und Innenleben"],
  ["style", "zugänglich", "anspruchsvoll/literarisch"],
  ["mood", "düster", "warm/hoffnungsvoll"],
  ["humor", "ernst", "witzig"],
  ["fantasy", "realistisch", "fantastisch"],
  ["language", "sprachlich platt/klischeehaft", "sprachlich stark"],
];

// Fixed tags. The AI may use only these, otherwise nothing could be compared.
export const TAGS = ["klassiker", "feministisch", "queer", "politisch", "historisch", "liebe", "familie",
  "freundschaft", "erwachsenwerden", "spannung", "fantasy", "science-fiction", "sachbuch", "autofiktion",
  "natur", "gesellschaft", "preisgekroent", "wohlfuehl", "jugendbuch", "kinderbuch", "psychologie", "humor",
  "dystopie", "mythen", "krimi", "schwere-themen", "satire",
  // moods and narrative form
  "emotional", "nachdenklich", "geheimnisvoll", "inspirierend", "abenteuerlich",
  "magischer-realismus", "mehrere-perspektiven", "ungewoehnliche-form"];
export const MAX_TAGS = 8;

export function dnaPrompt(books) {
  const list = books.map((b, i) => `${i + 1}. "${b.title}" von ${b.author || "unbekannt"}${b.year ? ` (${b.year})` : ""}`).join("\n");
  const axes = AXES.map(([, left, right], i) => `${i + 1}. ${left} (1) bis ${right} (5)`).join("\n");
  return [
    { role: "system", content: "Du bist eine erfahrene Buchhändlerin mit sehr gutem Literaturwissen. Du antwortest nur mit JSON, ohne Erklärung. Wenn du ein Buch nicht sicher kennst, setzt du \"k\": 0, statt zu raten." },
    { role: "user", content: `Beschreibe für jedes Buch, wie es sich liest.
"a": ${AXES.length} Zahlen von 1 bis 5, in dieser Reihenfolge:
${axes}
"t": 0 bis ${MAX_TAGS} passende Schlagwörter, NUR aus dieser Liste: ${TAGS.join(", ")}
("klassiker" heißt: gilt als Buch, das man gelesen haben sollte. "mythen": Mythen, Sagen oder Neuerzählung eines bekannten Stoffs.
"krimi": Krimi oder Thriller. "schwere-themen": z. B. Gewalt, Trauma, Sucht, Tod. "satire": nimmt etwas bissig aufs Korn.
"emotional": geht stark zu Herzen. "nachdenklich": regt zum Nachdenken an. "geheimnisvoll": lebt von Rätseln und Geheimnissen.
"inspirierend": macht Mut. "abenteuerlich": Reise, Entdeckung, Abenteuer. "magischer-realismus": Wunderbares mitten im Alltag.
"mehrere-perspektiven": mehrere Erzählstimmen. "ungewoehnliche-form": z. B. Briefe, Tagebuch, Zeitsprünge, Kurzgeschichten.
Die letzte Achse "Sprache" bewertet, wie gut das Buch geschrieben ist, unabhängig davon, wie schwer es zu lesen ist:
ein leicht lesbares Buch kann sprachlich stark sein, ein anspruchsvolles platt.)
"r" und "s": Gehört das Buch zu einer Reihe, deren Bände aufeinander aufbauen (z. B. Fantasy-Reihen), dann
"r" = Name der Reihe und "s" = Nummer des Bandes (1, 2, 3 …). Bei Einzelbänden und losen Reihen, die man
in beliebiger Reihenfolge lesen kann (z. B. die meisten Krimireihen), "r": "" und "s": 0.
"k": 1, wenn du das Buch sicher kennst, sonst 0.
Antworte nur mit einem JSON-Array in dieser Form:
[{"n": 1, "k": 1, "a": [3, 2, 4, 4, 2, 1, 1, 4], "t": ["feministisch", "familie", "nachdenklich"], "r": "", "s": 0}]

${list}` },
  ];
}

// Read the AI's answer. Returns per number (from 1) { known, axes: [8 numbers], tags: [...] },
// for books from a series also series: { name, n }.
export function parseDna(text, count) {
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
    const axes = Array.isArray(item.a) ? item.a.map(Number) : [];
    const valid = axes.length === AXES.length && axes.every((v) => v >= 1 && v <= 5);
    const tags = (Array.isArray(item.t) ? item.t : []).map((t) => String(t).toLowerCase().trim()).filter((t) => TAGS.includes(t));
    result[n] = {
      known: Boolean(Number(item.k)) && valid,
      axes: valid ? axes.map((v) => Math.round(v * 2) / 2) : [],
      tags: [...new Set(tags)].slice(0, MAX_TAGS),
    };
    // volume of a series (only when the AI names a series and a number)
    const volume = Number(item.s);
    const name = String(item.r || "").trim().slice(0, 120);
    if (name && volume >= 1 && volume <= 100) result[n].series = { name, n: volume };
  }
  return result;
}

// books: [{ id, title, author, year }]. Returns: { dna: { id: {known, axes, tags} }, pending }
// Books with nothing (yet) are missing in dna.
export async function cachedDna(env, books, { now = Date.now(), chatFn = ask, fetchFn = fetch } = {}) {
  const db = env.DB;
  const keys = new Map();
  for (const b of books) {
    const key = bookKey(b.title, b.author);
    if (key !== "|") keys.set(b.id, key);
  }
  const known = new Map();
  const unique = [...new Set(keys.values())];
  for (let i = 0; i < unique.length; i += 50) {
    const part = unique.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT key, dna, checked FROM book_dna WHERE key IN (${part.map(() => "?").join(",")})`)
      .bind(...part).all();
    for (const row of results || []) known.set(row.key, row);
  }
  const dna = {};
  const todo = [];
  const later = [];
  const seen = new Set();
  for (const b of books) {
    const key = keys.get(b.id);
    if (!key) continue;
    const row = known.get(key);
    const value = row ? JSON.parse(row.dna) : null;
    // DNA with fewer axes (the older format had seven) counts as outdated and is asked again after a few
    // days (as long as "the AI did not know"). Until then the old one counts.
    const complete = value && value.known && value.axes && value.axes.length === AXES.length;
    const fresh = row && now - row.checked < (complete ? KEEP_MS : value && value.known ? OLD_MS : RETRY_MS);
    if (value && value.axes && value.axes.length) dna[b.id] = value;   // show older values too
    if (!fresh && !seen.has(key)) {
      seen.add(key);
      (value && value.known ? later : todo).push(b);
    }
  }
  todo.push(...later);   // brand-new books first, then those with an old DNA
  const batch = todo.slice(0, DNA_PER_CALL);
  if (batch.length && hasAi(env)) {
    let answers = null;
    try {
      const { text } = await chatFn(env, dnaPrompt(batch), { fetchFn, temperature: 0, maxTokens: 6000 });
      answers = parseDna(text, batch.length);
    } catch (error) {
      console.log(`Buch-DNA: KI nicht erreichbar (${error.message})`);
    }
    if (answers) {
      const statements = [];
      for (const [i, b] of batch.entries()) {
        let value = answers[i + 1] || { known: false, axes: [], tags: [] };
        const old = known.get(keys.get(b.id));
        const oldValue = old ? JSON.parse(old.dna) : null;
        if (!value.known && oldValue && oldValue.known) value = oldValue;   // do not replace an old certain DNA with "don't know"
        statements.push(db.prepare("INSERT OR REPLACE INTO book_dna (key, dna, checked) VALUES (?, ?, ?)")
          .bind(keys.get(b.id), JSON.stringify(value), now));
        if (value.axes.length) dna[b.id] = value;
      }
      await db.batch(statements);
      // Equal books (same key, other id) get the same
      for (const b of books) {
        if (dna[b.id]) continue;
        const twin = batch.find((t) => keys.get(t.id) === keys.get(b.id));
        if (twin && dna[twin.id]) dna[b.id] = dna[twin.id];
      }
      return { dna, pending: Math.max(0, todo.length - batch.length) };
    }
  }
  // Without AI (no key or not reachable): nothing new, the app asks again later
  return { dna, pending: 0, unavailable: Boolean(batch.length) };
}
