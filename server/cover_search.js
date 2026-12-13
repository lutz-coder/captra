// Searches a book cover at several sources in turn (see cover_sources.js).
//
// Result: { url, bytes, type } on the first hit, null when surely no source has one.
// If a source does not answer properly right now (error, too slow, "too many requests"),
// a CoverSearchIncomplete is thrown: then the server does not remember "no cover",
// and the next display searches again.
import * as src from "./cover_sources.js";

export class CoverSearchIncomplete extends Error {}

// If Google answers "too many requests", the server does not ask there for a quarter of an hour.
const GOOGLE_PAUSE_MS = 15 * 60 * 1000;
const googlePause = { until: 0 };
// Cloudflare allows 50 subrequests per request on the free plan. Leave some room.
const MAX_FETCHES = 40;
const TIMEOUT_MS = 10_000;

export function resetGooglePause() {
  googlePause.until = 0;
}

export async function findCover(isbn, title, author, fetchFn = fetch) {
  const trouble = [];
  const foundIsbns = [];
  const tried = new Set();
  let fetches = 0;

  async function get(url) {
    if (++fetches > MAX_FETCHES) {
      trouble.push("too many requests");
      return null;
    }
    try {
      const response = await fetchFn(url, {
        headers: { "User-Agent": "Lesestatistik/2.0 (privat)" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 404) return null;
      if (!response.ok) {
        trouble.push(String(response.status));
        if (response.status === 429 && url.includes("googleapis")) googlePause.until = Date.now() + GOOGLE_PAUSE_MS;
        return null;
      }
      return response;
    } catch (error) {
      trouble.push(`${new URL(url).hostname} not reachable`);
      return null;
    }
  }

  async function image(url) {
    if (!url) return null;
    const response = await get(url);
    if (!response) return null;
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength <= 1000) return null;   // winzige Platzhalter-Bilder ignorieren
    return { url, bytes, type: response.headers.get("Content-Type") || "image/jpeg" };
  }

  async function lookup(url, read) {
    const response = await get(url);
    if (!response) return "";
    try {
      return read(await response.json());
    } catch {
      return "";
    }
  }

  function remember(list) {
    for (const number of list) if (!foundIsbns.includes(number)) foundIsbns.push(number);
  }

  async function google(queryIsbn, queryAuthor) {
    if (Date.now() < googlePause.until) {
      trouble.push("429");
      return null;
    }
    // the answer is checked against the author also when the query leaves it out (title only, the last try)
    return image(await lookup(src.googleQueryUrl(queryIsbn, title, queryAuthor), (data) => {
      remember(src.isbnsFromGoogle(data, queryIsbn ? "" : author));
      return src.coverFromGoogle(data, queryIsbn ? "" : author);
    }));
  }

  async function openlibrarySearch() {
    return image(await lookup(src.openlibrarySearchUrl(title, author), (data) => {
      remember(src.isbnsFromOpenlibrarySearch(data));
      return src.coverFromOpenlibrarySearch(data);
    }));
  }

  async function openlibraryQuery() {
    return image(await lookup(src.openlibraryQueryUrl(title, author), (data) => {
      remember(src.isbnsFromOpenlibrarySearch(data));
      return src.coverFromOpenlibrarySearch(data);
    }));
  }

  async function byIsbn(number) {
    return (await image(src.openlibraryIsbnUrl(number))) || (await image(src.dnbIsbnUrl(number)));
  }

  async function dnbCatalogue() {
    const response = await get(src.dnbSearchUrl(title, author));
    if (response) remember(src.isbnsFromDnb(await response.text()));
    return null;
  }

  async function apple(media) {
    return image(await lookup(src.itunesSearchUrl(title, author, media), (data) => src.coverFromItunes(data, title, author)));
  }

  async function byFoundIsbns() {
    for (const number of foundIsbns.filter((n) => !tried.has(n)).slice(0, 4)) {   // at most four new ones per pass
      tried.add(number);
      if (number !== isbn) {
        const found = await byIsbn(number);
        if (found) return found;
      }
    }
    return null;
  }

  const steps = [
    () => isbn && byIsbn(isbn),
    () => isbn && google(isbn, author),
    () => google("", author),          // Titel + Nachname
    () => openlibrarySearch(),
    () => openlibraryQuery(),          // free search
    () => byFoundIsbns(),              // ISBN from the title search → Open Library / national library
    () => dnbCatalogue(),              // ISBNs from the catalogue of the national library …
    () => byFoundIsbns(),              // … and again with them
    () => apple("ebook"),              // Apple Books: E-Books (passt gut zu Kindle-Ausgaben)
    () => apple("audiobook"),
    () => google("", ""),              // title only, as a last try
    () => byFoundIsbns(),
  ];
  for (const step of steps) {
    const found = await step();
    if (found) return found;
  }
  if (trouble.length) throw new CoverSearchIncomplete(`${title}: sources answered with ${[...new Set(trouble)].sort()}`);
  return null;
}
