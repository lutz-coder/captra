// Book covers: where they come from. Pure helpers without network, so they stay testable.
//
// The Goodreads export has no covers. So the server searches them in turn at
//   1. Open Library by ISBN (direct image),
//   2. the German National Library by ISBN (covers from the book trade, good for German books),
//   3. Google Books (by ISBN, then title + last name, then title only),
//   4. the Open Library search by title + author,
//   5. without an ISBN in the export: take the ISBN from the title search and try 1. and 2. with it,
//   6. the catalogue of the German National Library (title + last name → ISBN → cover),
//   7. Apple Books (e-books, then audiobooks).
// Most covers now come straight from Goodreads (widget); the search is only the fallback.

// '»Mama, bitte lern Deutsch«: Unser Eingliederungsversuch …' → 'Mama, bitte lern Deutsch'
export function searchTitle(title) {
  let text = (title || "").replace(/\s*\([^)]*\)\s*$/, "");      // (Reihe, #2)
  text = text.replace(/[»«„“”"'‚‘’›‹]/g, "");                     // quotes
  text = text.split(/\s*[:–—]\s+|\s*:\s*/)[0];                     // Untertitel
  text = text.split(/\s+\/\s+|\s+-\s+/)[0];                          // "Der Hund der Baskervilles / The Hound …"
  return text.trim() || (title || "").trim();
}

// 'Tahsim Durgun' → 'Durgun', 'Heinrich von Kleist' → 'Kleist'
export function lastName(author) {
  const parts = (author || "").trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

export function dnbIsbnUrl(isbn) {
  return isbn ? `https://portal.dnb.de/opac/mvb/cover?isbn=${isbn}` : "";
}

// default=false: Open Library reports 404 instead of sending an empty image
export function openlibraryIsbnUrl(isbn) {
  return isbn ? `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false` : "";
}

// Own Google Books key (Cloudflare secret GOOGLE_BOOKS_KEY).
// Without a key you share Google's daily limit with everyone else, and that is often already
// at 0. It is set for every request in functions/api/_middleware.js.
let googleKey = "";
export function useGoogleKey(key) {
  googleKey = String(key || "").trim();
}

export function googleQueryUrl(isbn, title, author) {
  let q;
  if (isbn) {
    q = `isbn:${isbn}`;
  } else {
    q = `intitle:${searchTitle(title)}`;
    if (lastName(author)) q += ` inauthor:${lastName(author)}`;
  }
  const key = googleKey ? `&key=${encodeURIComponent(googleKey)}` : "";
  return `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=3${key}`;
}

// author: only books by this author (last name among the authors); Google's title search alone found
// "Die letzte Schlacht – Leipzig 1945" for C. S. Lewis' Narnia volume
const byAuthor = (names, author) => !lastName(author) || !names || !names.length
  || names.some((name) => simple(name).includes(simple(lastName(author))));
const googleItems = (data, author) => ((data && data.items) || []).filter((item) => byAuthor((item.volumeInfo || {}).authors, author));

export function coverFromGoogle(data, author = "") {
  for (const item of googleItems(data, author)) {
    const links = (item.volumeInfo || {}).imageLinks || {};
    const url = links.thumbnail || links.smallThumbnail || "";
    if (url) return url.replace("http://", "https://").replace("&edge=curl", "");
  }
  return "";
}

export function isbnsFromGoogle(data, author = "") {
  const found = [];
  for (const item of googleItems(data, author)) {
    for (const ident of (item.volumeInfo || {}).industryIdentifiers || []) {
      if (ident.type === "ISBN_13" && !found.includes(ident.identifier)) found.push(ident.identifier);
    }
  }
  return found;
}

export function isbnsFromOpenlibrarySearch(data) {
  const found = [];
  for (const doc of (data && data.docs) || []) {
    for (const isbn of doc.isbn || []) {
      if (isbn.length === 13 && isbn.startsWith("97") && !found.includes(isbn)) found.push(isbn);
    }
  }
  return found;
}

export function openlibrarySearchUrl(title, author) {
  const query = new URLSearchParams({ title: searchTitle(title), author: lastName(author), limit: "10", fields: "cover_i,isbn" });   // 10 instead of 3
  return `https://openlibrary.org/search.json?${query}`;
}

// free search (title and last name in one), also finds differing title spellings
export function openlibraryQueryUrl(title, author) {
  const query = new URLSearchParams({ q: `${searchTitle(title)} ${lastName(author)}`.trim(), limit: "10", fields: "cover_i,isbn" });
  return `https://openlibrary.org/search.json?${query}`;
}

export function coverFromOpenlibrarySearch(data) {
  for (const doc of (data && data.docs) || []) {
    if (doc.cover_i) return `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg?default=false`;
  }
  return "";
}

// Catalogue search of the German National Library (SRU), answer as MARC21 XML
// Every word on its own (tit=Mein and tit=Name …): a quoted phrase found nothing for many titles the DNB has, and
// "?" or "*" would be wildcards (as engine/python/dnb.py)
const dnbWords = (text) => String(text || "").match(/[\p{L}\p{N}]+/gu) || [];
export function dnbSearchUrl(title, author) {
  let query = dnbWords(searchTitle(title)).slice(0, 8).map((w) => `tit=${w}`).join(" and ");
  const name = dnbWords(lastName(author)).pop();
  if (name) query += ` and per=${name}`;
  const params = new URLSearchParams({
    version: "1.1", operation: "searchRetrieve", query, recordSchema: "MARC21-xml", maximumRecords: "8",
  });
  return `https://services.dnb.de/sru/dnb?${params}`;
}

export function isbnsFromDnb(xml) {
  const found = [];
  for (const field of (xml || "").matchAll(/<datafield tag="020"[^>]*>([\s\S]*?)<\/datafield>/g)) {
    for (const sub of field[1].matchAll(/<subfield[^>]*>([^<]*)<\/subfield>/g)) {
      const first = sub[1].trim().split(/\s+/)[0] || "";
      const digits = first.replace(/[^0-9X]/g, "");
      if (digits.length === 13 && digits.startsWith("97") && !found.includes(digits)) found.push(digits);
    }
  }
  return found;
}

// Apple Books (iTunes Search API), German store. media: 'ebook' or 'audiobook'
export function itunesSearchUrl(title, author, media = "ebook") {
  const term = `${searchTitle(title)} ${lastName(author)}`.trim();
  return `https://itunes.apple.com/search?${new URLSearchParams({ term, country: "de", media, limit: "5" })}`;
}

function simple(text) {
  return (text || "").toLowerCase().replace(/[^a-z0-9äöüß]/g, "");
}

// Big cover from Apple's answer, only if the title really matches (and the author, when Apple names one)
export function coverFromItunes(data, title, author = "") {
  const wanted = simple(searchTitle(title));
  for (const item of (data && data.results) || []) {
    if (!byAuthor(item.artistName ? [item.artistName] : [], author)) continue;
    const name = simple(item.trackName || item.collectionName || "");
    const url = item.artworkUrl100 || "";
    if (url && wanted && (name.includes(wanted) || wanted.includes(name))) {
      return url.replace(/\/\d+x\d+(bb)?\.(jpg|png)$/, "/600x600bb.jpg");
    }
  }
  return "";
}

// Key in the database: only digits and letters
export function cacheName(bookId) {
  return (bookId || "").replace(/[^\p{L}\p{N}]/gu, "").slice(0, 40) || "unbekannt";
}
