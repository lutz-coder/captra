// Book covers with memory (for /api/cover).
//
// The server remembers found image addresses in the database (table covers),
// "no cover" for 30 days. The browser (and the app offline) keeps the image itself for 30 days.
import { cacheName } from "./cover_sources.js";
import { CoverSearchIncomplete, findCover } from "./cover_search.js";
import { searchHardcover } from "./hardcover.js";

export const RETRY_DAYS = 30;
export const POOL_RETRY_DAYS = 3;
export const MISSING_RETRY_DAYS = 7;   // "no cover" of your own books: search again after a week (sources and the search improve)
// "No cover" found before this day is searched again right away: since 4.11 the search also tries the original title
// for books with an ISBN ("Der Medicus" stayed without cover)
export const SEARCH_SINCE = Date.parse("2026-12-07T00:00:00Z");   // search books from the suggestion pool again sooner (the search gets better)
const DAY = 86_400_000;
// Covers from Google Books and Apple found before this day are searched again once: those searches did not check
// the author ("Die letzte Schlacht" by C. S. Lewis got "Die letzte Schlacht – Leipzig 1945")
export const AUTHOR_CHECK_SINCE = Date.parse("2026-12-13T09:00:00Z");
const UNCHECKED_HOSTS = /(^|\.)(googleapis\.com|google\.com|googleusercontent\.com|mzstatic\.com)$/;
const uncheckedSource = (row) => {
  try { return row.checked < AUTHOR_CHECK_SINCE && UNCHECKED_HOSTS.test(new URL(row.url).hostname); } catch { return false; }
};

function imageResponse(found) {
  return new Response(found.bytes, {
    headers: { "Content-Type": found.type, "Cache-Control": `private, max-age=${RETRY_DAYS * 86400}` },
  });
}

const notFound = () => new Response("kein Cover", { status: 404, headers: { "Cache-Control": "no-store" } });

async function fetchImage(url, fetchFn) {
  try {
    const response = await fetchFn(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const bytes = await response.arrayBuffer();
    return bytes.byteLength > 1000 ? { url, bytes, type: response.headers.get("Content-Type") || "image/jpeg" } : null;
  } catch {
    return null;
  }
}

// The server may pass Goodreads cover images (from the widget) straight through.
// So "Als Bild teilen" gets the same cover as the app: the browser may not paint foreign
// images into an image for saving, but images from our own site it may.
const GOODREADS_IMAGE_HOSTS = ["gr-assets.com", "media-amazon.com", "ssl-images-amazon.com"];

export function goodreadsImageUrl(text) {
  try {
    const url = new URL(text);
    const allowed = GOODREADS_IMAGE_HOSTS.some(h => url.hostname === h || url.hostname.endsWith("." + h));
    return url.protocol === "https:" && allowed ? url.href : null;
  } catch {
    return null;
  }
}

// Last try at Hardcover, with the title and (if sent) the original title.
// Hardcover has many covers that Open Library and Google lack (pool books like "Out of Darkness").
// At most 4 fetches, so Cloudflare's limit of 50 subrequests per request holds.
export async function hardcoverCover(env, title, original, author, fetchFn = fetch) {
  if (!env || !env.HARDCOVER_TOKEN) return null;
  for (const name of [...new Set([title, original].filter(Boolean))]) {
    try {
      const hit = await searchHardcover(env, name, author, fetchFn);
      const image = hit && hit.image ? await fetchImage(hit.image, fetchFn) : null;
      if (image) return image;
    } catch (error) {
      console.warn("Hardcover-Cover:", error.message);
    }
  }
  return null;
}

export async function coverResponse(params, db, fetchFn = fetch, now = Date.now(), env = {}) {
  const goodreads = goodreadsImageUrl(params.get("gr") || "");
  if (goodreads) {
    const image = await fetchImage(goodreads, fetchFn);
    if (image) return imageResponse(image);
    // otherwise search as always
  }
  const id = cacheName(params.get("id") || params.get("title") || "");
  const row = await db.prepare("SELECT url, checked FROM covers WHERE id = ?1").bind(id).first();
  if (row && row.url && !uncheckedSource(row)) {
    const cached = await fetchImage(row.url, fetchFn);
    if (cached) return imageResponse(cached);
    // image is gone: search again
  } else if (row && !row.url && row.checked >= SEARCH_SINCE && now - row.checked < (String(params.get("id") || "").startsWith("pool:") ? POOL_RETRY_DAYS : MISSING_RETRY_DAYS) * DAY) {
    return notFound();
  }

  let found;
  let incomplete = null;
  try {
    found = await findCover(params.get("isbn") || "", params.get("title") || "", params.get("author") || "", fetchFn);
  } catch (error) {
    if (!(error instanceof CoverSearchIncomplete)) throw error;
    incomplete = error;
  }
  if (!found) found = await hardcoverCover(env, params.get("title") || "", params.get("orig") || "", params.get("author") || "", fetchFn);
  if (!found && incomplete) {
    console.warn("Cover search incomplete, again later:", incomplete.message);
    return notFound();
  }
  await db.prepare("INSERT OR REPLACE INTO covers (id, url, checked) VALUES (?1, ?2, ?3)")
    .bind(id, found ? found.url : "", now).run();
  console.log(found ? `Cover found: ${params.get("title")}` : `No cover found: ${params.get("title")}`);
  return found ? imageResponse(found) : notFound();
}
