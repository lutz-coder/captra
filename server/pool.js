// Book pool for the suggestions: books you do not know yet.
//
// Where the books come from:
//   1. The AI suggests real books matching your reading profile and your mood.
//   2. Every book is checked (verify): Open Library with the original and German title, then the free
//      search, then Google Books (knows new German books), finally Hardcover. Only what really exists goes into the
//      pool (AIs like to invent books). Year, pages, ISBN and languages come from there too.
// The pool grows with every search and lives in the table rec_pool (the same for all profiles).
// The app then fetches the book DNA of the new books as always via /api/dna.
//
// Deliberately no huge database downloads: they would be too big for the free database,
// and the AI knows the books it suggests best anyway.

import { normalTitle, sameBook } from "./blurb.js";
import { googleQueryUrl, lastName } from "./cover_sources.js";
import { ask, hasAi } from "./llm.js";
import { searchHardcover } from "./hardcover.js";
import { bookKey } from "./places.js";

export const MAX_SUGGESTIONS = 15;   // per search; every book costs a request at Open Library
const OPEN_LIBRARY = "https://openlibrary.org/search.json";
const TIMEOUT_MS = 8000;
const VERIFY_REQUESTS = 40;          // check requests per search (Cloudflare: at most 50 subrequests per call)

export function discoverPrompt({ profile = "", moods = [], language = "", exclude = [] }) {
  const lang = { de: "Die Bücher sollen auf Deutsch erhältlich sein.", en: "Die Bücher sollen auf Englisch erhältlich sein." }[language] || "";
  return [
    { role: "system", content: "Du bist eine erfahrene, unabhängige Buchhändlerin. Du kennst Bestseller, aber auch kleine Verlage, Übersetzungen, Debüts und Klassiker. Du schlägst nur Bücher vor, die es wirklich gibt. Du antwortest nur mit JSON." },
    { role: "user", content: `So liest diese Person:
${profile || "(noch kein Profil)"}

Stimmung gerade: ${moods.length ? moods.join(", ") : "offen für alles"}. ${lang}

Schlage ${MAX_SUGGESTIONS} Bücher vor, die genau dazu passen. Mische: etwa die Hälfte bekanntere, die andere Hälfte weniger bekannte Bücher, verschiedene Länder, nicht mehr als ein Buch pro Autor:in.
Nicht vorschlagen, die Person kennt sie schon (auch nicht in einer anderen Sprache oder Ausgabe): ${exclude.length ? exclude.join("; ") : "-"}

Antworte nur mit einem JSON-Array: [{"title": "deutscher Titel, sonst Originaltitel", "original": "Originaltitel", "author": "Vor- und Nachname in lateinischer Schrift", "year": Jahr der Erstausgabe}]` },
  ];
}

export function parseSuggestions(text) {
  const raw = String(text || "");
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end < start) return [];
  try {
    const items = JSON.parse(raw.slice(start, end + 1));
    return (Array.isArray(items) ? items : [])
      .filter((b) => b && typeof b.title === "string" && typeof b.author === "string" && b.title.trim() && b.author.trim())
      .map((b) => ({ title: b.title.trim().slice(0, 200), author: b.author.trim().slice(0, 120), year: Number.isInteger(b.year) ? b.year : 0,
        original: typeof b.original === "string" ? b.original.trim().slice(0, 200) : "" }))
      .slice(0, MAX_SUGGESTIONS);
  } catch {
    return [];
  }
}

const OL_FIELDS = "title,author_name,first_publish_year,number_of_pages_median,isbn,language,edition_count";
export const olQueryUrl = (title, author) => `${OPEN_LIBRARY}?${new URLSearchParams({ title, author, limit: "5", fields: OL_FIELDS })}`;

// The matching hit from the Open Library answer (same last name, title matches). null = does not exist.
// anyTitle: in the free search (q=title author) Open Library also finds German editions, but names
// the original title ("Cien años de soledad" for "Hundert Jahre Einsamkeit"). Then the last name is enough.
export function matchOpenLibrary(data, title, author, anyTitle = false) {
  const docs = (data && data.docs) || [];
  const last = normalTitle(lastName(author));
  const doc = docs.find((d) => (anyTitle
    ? last && (d.author_name || []).some((a) => normalTitle(a).split(" ").includes(last))
    : sameBook(d.title, d.author_name, title, author)));
  if (!doc) return null;
  const isbns = (doc.isbn || []).filter((i) => i.length === 13);
  return {
    title: doc.title,
    author: (doc.author_name || []).find((a) => normalTitle(a).split(" ").includes(last)) || author,
    year: doc.first_publish_year || 0,
    pages: doc.number_of_pages_median || 0,
    // a German ISBN first (for cover and blurb in German), otherwise an English one
    isbn: isbns.find((i) => i.startsWith("9783")) || isbns.find((i) => /^978[01]/.test(i)) || isbns[0] || "",
    langs: (doc.language || []).filter((l) => ["ger", "eng"].includes(l)).join(","),
    editions: doc.edition_count || 0,
  };
}

// Google Books (with our own key): knows new German books Open Library still lacks
export function matchGoogle(data, title, author) {
  const item = ((data && data.items) || []).map((i) => i.volumeInfo || {}).find((v) => sameBook(v.title, v.authors, title, author));
  if (!item) return null;
  const isbn = (item.industryIdentifiers || []).find((i) => i.type === "ISBN_13");
  return {
    title: item.title,
    author: (item.authors || [author])[0],
    year: Number(String(item.publishedDate || "").slice(0, 4)) || 0,
    pages: item.pageCount || 0,
    isbn: isbn ? isbn.identifier : "",
    langs: { de: "ger", en: "eng" }[item.language] || "",
    editions: 0,
  };
}

async function getJson(url, fetchFn, budget) {
  if (budget.left <= 0) return null;
  budget.left--;
  try {
    const response = await fetchFn(url, { headers: { "User-Agent": "Lesestatistik/3.3 (privat)" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

// Does the book really exist? In turn, until something matches:
//   1. Open Library with the original title   2. with the German title
//   3. Open Library free search              4. Google Books
// budget: how many requests are still allowed (Cloudflare allows only 50 per call).
export async function verify(s, fetchFn, budget) {
  const tries = [];
  if (s.original && normalTitle(s.original) !== normalTitle(s.title)) tries.push(() => [olQueryUrl(s.original, s.author), (d) => matchOpenLibrary(d, s.original, s.author)]);
  tries.push(() => [olQueryUrl(s.title, s.author), (d) => matchOpenLibrary(d, s.title, s.author)]);
  tries.push(() => [`${OPEN_LIBRARY}?${new URLSearchParams({ q: `${s.title} ${s.author}`, limit: "5", fields: OL_FIELDS })}`, (d) => matchOpenLibrary(d, s.title, s.author, true)]);
  tries.push(() => [googleQueryUrl("", s.title, s.author), (d) => matchGoogle(d, s.title, s.author)]);
  for (const make of tries) {
    const [url, match] = make();
    const data = await getJson(url, fetchFn, budget);
    const hit = data && match(data);
    if (hit) return hit;
    if (budget.left <= 0) return null;
  }
  return null;
}

// Clean up the title: drop additions in brackets, order numbers, dots at the end
// ("Der Seewolf. ( Ab 13 J.). (7089 627)." → "Der Seewolf")
export function cleanTitle(title) {
  const clean = String(title || "").replace(/\s*\([^)]*\)/g, "").replace(/\s*\[[^\]]*\]/g, "").replace(/[\s.]+$/, "").trim();
  return clean || String(title || "").trim();
}

const rowToBook = (row) => ({ key: row.key, title: row.title, author: row.author, year: row.year || null,
  pages: row.pages || null, isbn: row.isbn, langs: row.langs, source: row.source, added: row.added });

// The whole pool (newest first)
export async function poolBooks(db, limit = 1000) {
  const { results } = await db.prepare("SELECT * FROM rec_pool ORDER BY added DESC LIMIT ?").bind(limit).all();
  return (results || []).map(rowToBook);
}

// Search new books and put them into the pool. Returns the newly found ones (and how many the AI named).
export async function discover(env, request, { now = Date.now(), chatFn = ask, fetchFn = fetch } = {}) {
  if (!hasAi(env)) return { books: [], suggested: 0, error: "Es ist noch kein KI-Schlüssel hinterlegt (Gemini oder Groq)." };
  // lots of room for the answer: some models "think" first and need part of it for that
  const { text } = await chatFn(env, discoverPrompt(request), { fetchFn, temperature: 0.8, maxTokens: 5000 });
  const suggestions = parseSuggestions(text);
  const found = [];
  const budget = { left: VERIFY_REQUESTS };
  // one after another, not all at once: otherwise Open Library slows down
  let hardcoverLeft = env.HARDCOVER_TOKEN ? 6 : 0;   // what nobody else knows, look up at Hardcover
  for (const s of suggestions) {
    let hit = await verify(s, fetchFn, budget);
    if (!hit && hardcoverLeft > 0 && budget.left > 0) {
      hardcoverLeft--;
      budget.left--;
      const hc = await searchHardcover(env, s.title, s.author, fetchFn).catch(() => null);
      if (hc) hit = { title: s.title, author: s.author, year: hc.year, pages: hc.pages, isbn: hc.isbn, langs: "", editions: 0 };
    }
    if (!hit) continue;
    // title as the AI names it (clean, mostly German), publication year: the earlier of both
    // (Open Library sometimes knows only a later edition)
    const title = cleanTitle(s.title);
    const years = [hit.year, s.year].filter((y) => y && y <= new Date(now).getUTCFullYear());
    found.push({ ...hit, title, year: years.length ? Math.min(...years) : 0, key: bookKey(title, hit.author) });
  }
  const mood = (request.moods || []).join(", ").slice(0, 200);
  if (found.length) {
    await env.DB.batch(found.map((b) => env.DB.prepare(
      "INSERT OR IGNORE INTO rec_pool (key, title, author, year, pages, isbn, langs, source, added) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(b.key, b.title, b.author, b.year, b.pages, b.isbn, b.langs, mood ? `KI: ${mood}` : "KI", now)));
  }
  return { books: found.map((b) => ({ ...b, source: mood ? `KI: ${mood}` : "KI", added: now })), suggested: suggestions.length, answered: Boolean(text && text.trim()) };
}
