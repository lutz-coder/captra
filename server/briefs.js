// Book brief: everything the app wants to know from the AI about a book, in ONE request.
//
// Asking the AI about the same book up to five times separately is wasteful: series and original title (series_check.js),
// book DNA (dna.js), countries (places.js) and in the Python engine once more for the short description (inhalt.py).
// So the engine asks everything together once for every new book:
//   - original title, English and German title, year of first publication, birth year of the author
//   - series and volume (only series whose volumes build on each other)
//   - book DNA (eight axes and tags, like dna.js)
//   - country of origin of the author and setting (like places.js)
//   - a short description in English (the Python engine turns it into the content fingerprint)
// The answers go into the tables app and engine already know (book_facts, book_dna, book_places),
// plus into the brief itself (table steckbrief) and the work (table werke, one work = all languages of a book).
// The old single lookups stay as a reserve: afterwards they find almost everything in the tables already.
//
// A book is asked only once, for all profiles. If the AI does not know it for sure, it is asked again after RETRY_DAYS
// at most once more (MAX_TRIES), instead of every night.

import { AXES, MAX_TAGS, TAGS } from "./dna.js";
import { ask, hasAi } from "./llm.js";
import { bookKey } from "./places.js";
import { MIN_AGE, sameTitle } from "./series_check.js";
import { workKey } from "./works.js";

export const BRIEFS_PER_CALL = 12;   // this many books per request (with the short description the answer gets long)
// Smaller packets when Groq answers. Groq counts tokens per minute (free ~8000); a
// request for 12 with 5000 answer tokens was too big for that (error 429).
export const BRIEFS_PER_CALL_SMALL = 4;
const RETRY_DAYS = 45;                     // the AI did not know the book: this many days until the next try
const DNA_RETRY_DAYS = 0;                  // brief known, but book DNA broken: redo at the next run
const MAX_TRIES = 2;                       // never again after that (the old single lookups remain)
// Until 4.1.9 Gemini left the book DNA out of most answers ("a": null). Briefs checked before that get their
// book DNA asked again, however often they were asked already.
const DNA_FIX_SINCE = Date.UTC(2026, 11, 6, 10);
const DAY = 24 * 3600 * 1000;
const CODE = /^[A-Z]{2}$/;

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS book_briefs (
    key     TEXT    PRIMARY KEY,
    work    TEXT    NOT NULL,
    data    TEXT    NOT NULL,
    tries   INTEGER NOT NULL,
    checked INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS works (
    work      TEXT    PRIMARY KEY,
    original  TEXT    NOT NULL,
    title_en  TEXT    NOT NULL,
    title_de  TEXT    NOT NULL,
    author     TEXT    NOT NULL,
    year      INTEGER NOT NULL,
    created  INTEGER NOT NULL)`,
];

export async function ensureTables(db) {
  for (const sql of TABLES) await db.prepare(sql).run();
}

export function briefPrompt(books) {
  const list = books.map((b, i) => `${i + 1}. "${b.title}" – ${b.author || "unbekannt"}${b.year ? ` (${b.year})` : ""}`).join("\n");
  const axes = AXES.map(([, left, right], i) => `${i + 1}. ${left} (1) bis ${right} (5)`).join("\n");
  return [
    { role: "system", content: "Du bist eine erfahrene Buchhändlerin und Literaturwissenschaftlerin mit sehr gutem Wissen über Bücher in vielen Sprachen. Du antwortest nur mit JSON, ohne Erklärung. Wenn du ein Buch nicht sicher kennst, setzt du \"k\": 0, statt zu raten." },
    { role: "user", content: `Erstelle für jedes Buch einen Steckbrief mit diesen Feldern:
"t": der Titel genau so, wie er in der Liste steht (damit die Antwort sicher zum richtigen Buch gehört)
"k": 1, wenn du das Buch sicher kennst, sonst 0 (dann alle anderen Felder leer lassen)
"o": Originaltitel (Titel der Erstausgabe in der Originalsprache, z. B. "Ein wenig Leben" → "A Little Life")
"en": Titel der englischen Ausgabe ("" wenn es keine gibt), "de": Titel der deutschen Ausgabe ("" wenn es keine gibt)
"j": Jahr der Erstveröffentlichung der Erstausgabe (nicht einer Übersetzung oder Neuausgabe; unbekannt: 0)
"g": Geburtsjahr der Autor:in (unbekannt: 0; nicht mit dem Erscheinungsjahr verwechseln)
"r" und "b": Gehört das Buch zu einer Reihe, deren Bände aufeinander aufbauen (Fortsetzungen), dann "r" = Name der Reihe
in der Originalsprache und "b" = Nummer des Bandes (Vorgeschichten 0.5). Lose Reihen, die man in beliebiger Reihenfolge
lesen kann (viele Krimireihen, Scheibenwelt), und Einzelbände: "r": "", "b": 0.
"a": ${AXES.length} Zahlen von 1 bis 5, wie sich das Buch liest:
${axes}
(Die letzte Achse bewertet, wie gut das Buch geschrieben ist, unabhängig davon, wie schwer es zu lesen ist.)
"s": 0 bis ${MAX_TAGS} Schlagwörter, NUR aus dieser Liste: ${TAGS.join(", ")}
("klassiker": gilt als Buch, das man gelesen haben sollte. "mythen": Mythen, Sagen oder Neuerzählung. "krimi": Krimi oder Thriller.
"schwere-themen": z. B. Gewalt, Trauma, Sucht, Tod. "mehrere-perspektiven": mehrere Erzählstimmen.
"ungewoehnliche-form": z. B. Briefe, Tagebuch, Zeitsprünge, Kurzgeschichten.)
"h": Geburtsland der Autor:in, "l": Länder der Handlung (höchstens zwei, das wichtigste zuerst; [] bei erfundener Welt
oder Sachbuch ohne Schauplatz). Länder als ISO-3166-Code in Großbuchstaben ("DE", "US", "GB").
"z": 50 bis 80 Wörter auf Englisch: wie es ist, das Buch zu lesen (Themen, Schauplatz, Genre, Ton, Stimmung, Stil,
Erzählstimme, Tempo, wer es liebt). Keine Spoiler.
Antworte nur mit einem JSON-Array, z. B.
[{"n": 1, "t": "Biss zur Mittagsstunde", "k": 1, "o": "New Moon", "en": "New Moon", "de": "Biss zur Mittagsstunde", "j": 2006, "g": 1973, "r": "The Twilight Saga", "b": 2, "a": [2, 3, 4, 2, 3, 2, 5, 2], "s": ["liebe", "fantasy", "jugendbuch"], "h": "US", "l": ["US", "IT"], "z": "…"}]

${list}` },
  ];
}

// Tolerant parsing: first the whole array, otherwise object by object (a brief contains lists but no
// nested {}), so cut-off answers and answers with one broken entry still count.
// Commas before ] or } are removed first.
const withoutTrailingCommas = (raw) => raw.replace(/,\s*([\]}])/g, "$1");
function jsonArray(text) {
  const raw = withoutTrailingCommas(String(text || ""));
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start >= 0 && end > start) {
    try {
      const items = JSON.parse(raw.slice(start, end + 1));
      if (Array.isArray(items)) return items;
      if (items && typeof items === "object") { const inner = Object.values(items).find(Array.isArray); if (inner) return inner; }
    } catch { /* further down object by object */ }
  }
  const items = (raw.match(/\{[^{}]*\}/g) || []).map((part) => { try { return JSON.parse(part); } catch { return null; } })
    .filter((x) => x && typeof x === "object" && "n" in x);
  return items.length ? items : null;
}

// A short sample of an answer that was not understood, for the check report (start and end)
export function answerSample(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return "leere Antwort";
  return t.length <= 160 ? `„${t}“` : `${t.length} Zeichen, „${t.slice(0, 100)} … ${t.slice(-50)}“`;
}

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// Read the answer → { number: brief } or null (answer not understood).
// Brief: { known, original, en, de, year, born, series: {name, n} | null, dna: {known, axes, tags},
//         authorCountry, setting: [], summary }
// titles: the titles asked; if "t" does not match (shifted answer), the number is missing and asked again later.
export function parseBrief(text, titles, thisYear = new Date().getFullYear()) {
  const items = jsonArray(text);
  if (!items) return null;
  const result = {};
  for (const item of items) {
    const n = Number(item && item.n);
    if (!(n >= 1 && n <= titles.length)) continue;
    if (!sameTitle(item.t, titles[n - 1])) continue;
    const known = Boolean(Number(item.k));
    if (!known) { result[n] = { known: false }; continue; }
    const axes = Array.isArray(item.a) ? item.a.map(Number) : [];
    const validAxes = axes.length === AXES.length && axes.every((v) => v >= 1 && v <= 5);
    const tags = [...new Set((Array.isArray(item.s) ? item.s : []).map((t) => String(t).toLowerCase().trim()).filter((t) => TAGS.includes(t)))].slice(0, MAX_TAGS);
    const saidBorn = Math.round(Number(item.g));
    const born = saidBorn && saidBorn >= -3000 && saidBorn <= thisYear - MIN_AGE ? saidBorn : 0;
    const said = Math.round(Number(item.j));
    let year = said >= -3000 && said <= thisYear && said !== 0 ? said : 0;
    if (year && born && year < born + MIN_AGE) year = 0;
    const volume = Number(item.b);
    const seriesName = str(item.r, 120);
    const setting = (Array.isArray(item.l) ? item.l : []).map((c) => String(c).toUpperCase()).filter((c) => CODE.test(c));
    const country = String(item.h || "").toUpperCase();
    const summary = str(item.z, 900);
    result[n] = {
      known: true,
      original: str(item.o, 200), en: str(item.en, 200), de: str(item.de, 200), year, born,
      series: seriesName && volume > 0 && volume <= 100 ? { name: seriesName, n: volume } : null,
      dna: { known: validAxes, axes: validAxes ? axes.map((v) => Math.round(v * 2) / 2) : [], tags },
      authorCountry: CODE.test(country) ? country : "",
      setting: [...new Set(setting)].slice(0, 2),
      summary: summary.split(/\s+/).length >= 25 ? summary : "",
    };
  }
  return result;
}

const dnaKeyOf = (b) => b.dnaKey || bookKey(b.title, b.author);

async function rowsByKey(db, table, column, keys, fields = "*") {
  const map = new Map();
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT ${fields} FROM ${table} WHERE ${column} IN (${part.map(() => "?").join(",")})`).bind(...part).all();
    for (const row of results || []) map.set(row[column], row);
  }
  return map;
}

async function tableExists(db, name) {
  const row = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").bind(name).first();
  return Boolean(row);
}

// Which books need a brief? Those without one AND missing something: series/original title,
// a complete book DNA or (when the Python engine is running) the content fingerprint.
// books: [{ key (title|last name like candidateKey), title, author, year, dnaKey? (key in book_dna, otherwise from the title) }]
export async function missingBriefs(db, books, now = Date.now()) {
  await ensureTables(db);
  const unique = [...new Map(books.filter((b) => b.key && b.title && b.author).map((b) => [b.key, b])).values()];
  const keys = unique.map((b) => b.key);
  const briefs = await rowsByKey(db, "book_briefs", "key", keys, "key, data, tries, checked");
  const facts = await rowsByKey(db, "book_facts", "key", keys, "key");
  const dnaKeys = [...new Set(unique.map(dnaKeyOf))];
  const dna = await rowsByKey(db, "book_dna", "key", dnaKeys, "key, dna");
  const content = (await tableExists(db, "book_content")) ? await rowsByKey(db, "book_content", "key", keys, "key") : null;
  const todo = [];
  for (const b of unique) {
    const brief = briefs.get(b.key);
    const d = dna.get(dnaKeyOf(b));
    const value = d ? JSON.parse(d.dna) : null;
    const dnaOk = value && value.known && value.axes && value.axes.length === AXES.length;
    if (brief) {
      const data = JSON.parse(brief.data || "{}");
      const briefDna = data.dna && data.dna.known && data.dna.axes && data.dna.axes.length === AXES.length;
      // A known brief without a valid book DNA (incomplete AI answer) is asked again,
      // like an unknown one: at most MAX_TRIES times, RETRY_DAYS apart
      if (data.known !== false && (briefDna || dnaOk)) continue;   // already there
      const wait = data.known === false ? RETRY_DAYS : DNA_RETRY_DAYS;
      // book DNA "uncertain" and asked back then without a Hardcover description: one more try, now with the description
      const extra = data.known && !(data.sources && data.sources.description) ? 1 : 0;
      const dnaFix = data.known !== false && brief.checked < DNA_FIX_SINCE;
      if (!dnaFix && (brief.tries >= MAX_TRIES + extra || now - brief.checked < wait * DAY)) continue;   // the AI did not know it
    }
    if (facts.has(b.key) && dnaOk && (!content || content.has(b.key))) continue;   // everything already asked separately
    todo.push({ ...b, tries: brief ? brief.tries : 0 });
  }
  return todo;
}

// Books of yours the AI did not know: asked again once as soon as there is a blurb to send along, whatever the
// waiting time says. details(title, author) → { text } (server/blurb.js cachedDetails, remembers "nothing found" too).
// At most `limit` blurbs a night, each night the next ones.
export const BLURBS_PER_RUN = 15;
const BLURB_CHARS = 900;
export async function unknownWithBlurb(db, books, details, now = Date.now(), limit = BLURBS_PER_RUN) {
  await ensureTables(db);
  const unique = [...new Map(books.filter((b) => b.key && b.title && b.author).map((b) => [b.key, b])).values()];
  const rows = await rowsByKey(db, "book_briefs", "key", unique.map((b) => b.key), "key, data, tries");
  const open = unique.filter((b) => {
    const data = rows.has(b.key) ? JSON.parse(rows.get(b.key).data || "{}") : null;
    return data && data.known === false && !(data.sources && data.sources.description);
  });
  const start = open.length > limit ? (Math.floor(now / DAY) * limit) % open.length : 0;
  const todo = [];
  for (const b of [...open.slice(start), ...open.slice(0, start)].slice(0, limit)) {
    const { text } = await details(b.title, b.author);
    if (text) todo.push({ ...b, tries: rows.get(b.key).tries, blurb: text.slice(0, BLURB_CHARS) });
  }
  return todo;
}

// Save the answers: brief, work, and the old tables (only where nothing good is there yet)
async function save(db, batch, answers, now) {
  const statements = [];
  const keys = batch.map((b) => b.key);
  const facts = await rowsByKey(db, "book_facts", "key", keys, "key");
  const dnaKeys = batch.map(dnaKeyOf);
  const dnaRows = await rowsByKey(db, "book_dna", "key", dnaKeys, "key, dna");
  let saved = 0;
  for (const [i, b] of batch.entries()) {
    const a = answers[i + 1];
    if (!a) continue;   // missing or shifted: again next time
    saved += 1;
    const work = workKey(a.known && a.original ? a.original : b.title, b.author);
    statements.push(db.prepare("INSERT OR REPLACE INTO book_briefs (key, work, data, tries, checked) VALUES (?, ?, ?, ?, ?)")
      .bind(b.key, work, JSON.stringify(a), (b.tries || 0) + 1, now));
    if (!a.known) continue;
    statements.push(db.prepare("INSERT OR IGNORE INTO works (work, original, title_en, title_de, author, year, created) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(work, a.original || b.title, a.en, a.de, b.author, a.year || 0, now));
    // add missing languages when a later brief knows them
    statements.push(db.prepare("UPDATE works SET title_en = CASE WHEN title_en IS NULL OR title_en = '' THEN ? ELSE title_en END, title_de = CASE WHEN title_de IS NULL OR title_de = '' THEN ? ELSE title_de END WHERE work = ?")
      .bind(a.en, a.de, work));
    if (!facts.has(b.key)) {
      statements.push(db.prepare("INSERT OR REPLACE INTO book_facts (key, series, n, original, year, born, checked) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(b.key, a.series ? a.series.name : "", a.series ? a.series.n : 0, a.original, a.year, a.born, now));
    }
    const dk = dnaKeyOf(b);
    const old = dnaRows.get(dk) ? JSON.parse(dnaRows.get(dk).dna) : null;
    const oldOk = old && old.known && old.axes && old.axes.length === AXES.length;
    if (!oldOk && a.dna.known) {
      const value = { ...a.dna, ...(a.series ? { series: a.series } : {}) };
      statements.push(db.prepare("INSERT OR REPLACE INTO book_dna (key, dna, checked) VALUES (?, ?, ?)").bind(dk, JSON.stringify(value), now));
    }
    statements.push(db.prepare("INSERT OR IGNORE INTO book_places (key, author_country, setting, checked) VALUES (?, ?, ?, ?)")
      .bind(dk, a.authorCountry, a.setting.join(","), now));
  }
  if (statements.length) await db.batch(statements);
  return saved;
}

// One round: at most size books (default STECKBRIEF_PER_CALL). → { asked, saved, pending, provider?, unavailable?, error? }
// The answer length grows with the packet size, so small packets use little quota.
// todo: from missingSteckbrief (shortened here)
export async function briefRound(env, todo, { now = Date.now(), chatFn = ask, fetchFn = fetch, size = BRIEFS_PER_CALL } = {}) {
  const batch = todo.splice(0, size);
  if (!batch.length) return { asked: 0, saved: 0, pending: 0 };
  if (!hasAi(env)) { todo.unshift(...batch); return { asked: 0, saved: 0, pending: todo.length, unavailable: true }; }
  let answers;
  let provider = "";
  let sample = "";
  try {
    const maxTokens = Math.max(1500, Math.round(5000 * batch.length / BRIEFS_PER_CALL));
    const reply = await chatFn(env, briefPrompt(batch), { fetchFn, temperature: 0, maxTokens });
    const text = reply.text;
    provider = reply.provider || "";
    answers = parseBrief(text, batch.map((b) => b.title), new Date(now).getUTCFullYear());
    if (!answers) sample = `${reply.model || provider}${reply.cut ? ", abgeschnitten" : ""}: ${answerSample(text)}`;
  } catch (error) {
    todo.unshift(...batch);
    return { asked: batch.length, saved: 0, pending: todo.length, unavailable: true, error: error.message };
  }
  if (!answers) return { asked: batch.length, saved: 0, pending: todo.length, provider, error: `Antwort nicht verstanden (${sample})` };
  const saved = await save(env.DB, batch, answers, now);
  return { asked: batch.length, saved, pending: todo.length, provider };
}

// Briefs from the table (for the Python engine and the lanes): { key: { werk, ...brief } }
export async function readBriefs(db, keys) {
  await ensureTables(db);
  const rows = await rowsByKey(db, "book_briefs", "key", [...new Set(keys)], "key, work, data");
  return Object.fromEntries([...rows.values()].map((r) => [r.key, { work: r.work, ...JSON.parse(r.data) }]));
}

