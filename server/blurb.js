// Blurb for the book window, plus publication year and pages for books
// not yet in the Goodreads export (known only from the widget).
//
// The Goodreads export has no description of the books. So the server asks Google Books
// (first by ISBN, then by title and author) and then Open Library.
// A result counts only if title and author match (sameBook). A German text
// is preferred. Results stay in the database (table book_texts),
// "nothing found" only for a few days.
import { googleQueryUrl, lastName, searchTitle } from "./cover_sources.js";

const TIMEOUT_MS = 6000;
const KEEP_MS = 180 * 24 * 3600 * 1000;         // found text: half a year
const KEEP_MISSING_MS = 3 * 24 * 3600 * 1000;   // nothing found: search again after 3 days
const MAX_LENGTH = 2000;
// Study guides and summaries often carry the book title, but are a different book
const STUDY_GUIDE = /lekt(u|ü)re|interpretation|erl(ä|ae)uterung|summary|study guide|analyse|zusammenfassung|königs/i;                        // longer texts are cut at the end of a sentence

// HTML (Google delivers <p>, <br>, <b> …) to plain text, paragraphs stay as an empty line
export function cleanText(text) {
  if (!text) return "";
  let clean = String(text)
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (clean.length > MAX_LENGTH) {
    const cut = clean.slice(0, MAX_LENGTH);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"));
    clean = (end > MAX_LENGTH / 2 ? cut.slice(0, end + 1) : cut) + " …";
  }
  return clean;
}

// Make titles comparable: lower case, without accents, punctuation and subtitle
export function normalTitle(title) {
  return searchTitle(title).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, " ").trim();
}

// Does a search result really match your book? Same title (without subtitle) and,
// if known, the author's last name among the authors. Otherwise rather show nothing
// than the blurb of another book.
export function sameBook(foundTitle, foundAuthors, title, author) {
  const want = normalTitle(title);
  const got = normalTitle(foundTitle);
  if (!want || !got) return false;
  if (STUDY_GUIDE.test(foundTitle) && !STUDY_GUIDE.test(title)) return false;
  if (got !== want && !got.startsWith(want + " ") && !want.startsWith(got + " ")) return false;
  const name = normalTitle(lastName(author));
  if (!name) return true;
  return (foundAuthors || []).some((a) => normalTitle(a).split(" ").includes(name));
}

function year(text) {
  const match = String(text || "").match(/\d{4}/);
  return match ? Number(match[0]) : null;
}

// The matching book from the Google results: German text first, too short texts do not count.
// Delivers {text, year, pages}; empty fields if nothing matches.
export function detailsFromGoogle(data, title, author) {
  const books = ((data && data.items) || [])
    .map((item) => item.volumeInfo || {})
    .filter((v) => sameBook(v.title, v.authors, title, author));
  const withText = books.filter((v) => v.description && v.description.length > 40);
  const chosen = withText.find((v) => v.language === "de") || withText[0];
  return {
    text: chosen ? cleanText(chosen.description) : "",
    year: books.map((v) => year(v.publishedDate)).filter(Boolean).sort((a, b) => a - b)[0] || null,
    pages: (books.find((v) => v.pageCount > 0) || {}).pageCount || null,
  };
}

export function openlibrarySearchUrl(title, author) {
  const query = new URLSearchParams({
    title: searchTitle(title), author: lastName(author), limit: "3",
    fields: "key,title,author_name,first_publish_year,number_of_pages_median",
  });
  return `https://openlibrary.org/search.json?${query}`;
}

export function openlibraryMatch(data, title, author) {
  return ((data && data.docs) || []).find((d) => sameBook(d.title, d.author_name, title, author)) || null;
}

// Open Library: description is either text or {type, value}
export function blurbFromOpenlibraryWork(work) {
  const d = work && work.description;
  return cleanText(typeof d === "string" ? d : (d && d.value) || "");
}

// trouble: list we write to when a source could not answer right now
// (too many requests, server error, timeout). That is not the same as "nothing found".
async function getJson(url, fetchFn, trouble = []) {
  try {
    const response = await fetchFn(url, {
      headers: { "User-Agent": "Lesestatistik/3.0 (privat)" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 429 || response.status >= 500) trouble.push(`${new URL(url).hostname} ${response.status}`);
    return response.ok ? await response.json() : null;
  } catch (error) {
    trouble.push(`${new URL(url).hostname} nicht erreichbar`);
    return null;
  }
}

// Returns { text, year, pages, trouble }: trouble names sources that could not answer right now
export async function findDetails(isbn, title, author, fetchFn = fetch) {
  const trouble = [];
  const found = { text: "", year: null, pages: null, trouble };
  const google = [];
  if (isbn) google.push(googleQueryUrl(isbn, title, author));
  google.push(googleQueryUrl("", title, author));
  for (const url of google) {
    const d = detailsFromGoogle(await getJson(url, fetchFn, trouble), title, author);
    found.year = found.year || d.year;
    found.pages = found.pages || d.pages;
    if (d.text) {
      found.text = d.text;
      break;
    }
  }
  if (found.text && found.year && found.pages) return found;
  const doc = openlibraryMatch(await getJson(openlibrarySearchUrl(title, author), fetchFn, trouble), title, author);
  if (doc) {
    found.year = doc.first_publish_year || found.year;   // the first edition is more reliable here
    found.pages = found.pages || doc.number_of_pages_median || null;
    if (!found.text && /^\/works\/OL\d+W$/.test(doc.key || "")) {
      found.text = blurbFromOpenlibraryWork(await getJson(`https://openlibrary.org${doc.key}.json`, fetchFn, trouble));
    }
  }
  return found;
}

// With memory: look in the database first, otherwise search and remember (also "nothing found").
// If a source could not answer right now (e.g. Google: daily limit reached) and the text is missing,
// nothing is remembered: the next opening searches again instead of after 3 days.
export async function cachedDetails(db, isbn, title, author, now = Date.now(), fetchFn = fetch) {
  const key = `${isbn}|${normalTitle(title)}|${normalTitle(lastName(author))}`;
  const row = await db.prepare("SELECT text, year, pages, checked FROM book_texts WHERE key = ?").bind(key).first();
  if (row && now - row.checked < (row.text ? KEEP_MS : KEEP_MISSING_MS)) {
    return { text: row.text, year: row.year || null, pages: row.pages || null };
  }
  const { trouble, ...found } = await findDetails(isbn, title, author, fetchFn);
  if (!found.text && trouble.length) return found;
  await db.prepare("INSERT OR REPLACE INTO book_texts (key, text, year, pages, checked) VALUES (?, ?, ?, ?, ?)")
    .bind(key, found.text, found.year || 0, found.pages || 0, now).run();
  return found;
}
