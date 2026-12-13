// Book covers in the UI.
//
// Every cover is a plain placeholder with the title. The image lies on top:
//   1. the cover from Goodreads, if the app knows it from the widget (ui/live.js),
//   2. otherwise (or if that does not load) /api/cover: the server searches the web once and
//      remembers where it is (functions/api/cover.js).
// If there is no image (or the device is offline), the <img> disappears and the placeholder stays.

import { shortTitle } from "../data/books.js";
import { esc } from "./dom.js";
import { coverFor } from "./live.js";
import { originalOf } from "../stats/series.js";
import { hardcoverOf } from "./engine_state.js";
import { shownTitle, titleLanguage, translated } from "./titles.js";

// Books also send the original title the AI named (since 4.11 also with an ISBN).
// If the server finds nothing under the German title, it searches Hardcover with it (missing covers in the pool).
// With the title in your language (ui/titles.js) the server searches the cover of that edition: no ISBN (that is
// the edition you have) and its own entry in the cover table (id with the language).
const COVER_VERSION = "2";   // 2: Google and Apple covers checked against the author (server/cover_cache.js)

export function coverUrl(book) {
  const other = translated(book);
  const params = other
    ? { id: `${book.id}:${titleLanguage(book)}`, isbn: "", title: shownTitle(book), author: book.author || "" }
    : { id: book.id, isbn: book.isbn || "", title: shortTitle(book), author: book.author || "" };
  // also with an ISBN: the server uses it only when nothing is found under your title ("Der Medicus" → "The Physician")
  const original = other ? "" : originalOf(book);
  if (original && original.toLowerCase() !== params.title.toLowerCase()) params.orig = original;
  // v: new address when covers were searched again on the server (browser and app keep a cover 30 days)
  return `/api/cover?${new URLSearchParams({ ...params, v: COVER_VERSION })}`;
}

// Cover for "Als Bild teilen" (share.js): the same image as in the app. The Goodreads cover goes
// through our own server for that (/api/cover?gr=…), otherwise the browser may not paint it into the image.
export function shareCoverUrl(book) {
  const goodreads = coverFor(book.title);
  return goodreads ? `${coverUrl(book)}&${new URLSearchParams({ gr: goodreads })}` : coverUrl(book);
}

// An image did not load: first try the fallback address, then leave the placeholder.
// (One listener for the whole page instead of onerror="…" in the HTML.)
document.addEventListener("error", (event) => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !img.closest(".cover")) return;
  if (img.dataset.fallback) {
    img.src = img.dataset.fallback;
    img.dataset.fallback = "";
  } else {
    img.remove();
  }
}, true);

// HTML for a cover. size: "" (normal) or "small"
export function cover(book, size = "") {
  const css = `cover ${size}`.trim();
  const server = coverUrl(book);
  const goodreads = coverFor(book.title);
  // Books from the search or the lanes bring their cover from Hardcover/Open Library (book.image).
  // Hardcover is searched with the original title and therefore often has the English cover. So the server
  // first searches with your (German) title and the ISBN; the Hardcover image is only the fallback when it finds nothing
  // (then no cover is missing either).
  // Books saved from a suggestion ("Will ich lesen", since 4.5 an app entry) lost that image: then the one the
  // engine found on Hardcover for the book (Alte Sorten, Der Medicus had no cover at all)
  const image = book.image || (hardcoverOf(book) || {}).image || "";
  const extra = typeof image === "string" && image.startsWith("https://") ? image : "";
  // Title in the other language: that edition's cover first (Hardcover's image is often the English one),
  // the cover of your own edition only as the fallback
  const english = titleLanguage(book) === "en";
  const img = translated(book)
    ? `<img src="${esc(english && extra ? extra : server)}" data-fallback="${esc(english && extra ? server : extra || goodreads)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : goodreads
    ? `<img src="${esc(goodreads)}" data-fallback="${esc(server)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : extra
      ? `<img src="${esc(server)}" data-fallback="${esc(extra)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
      : `<img src="${esc(server)}" alt="" loading="lazy">`;
  // data-book-info: tapping opens the book window (book_popup.js)
  return `<span class="${css}" data-book-info="${esc(book.id)}"><span class="cover-ph" translate="no">${esc(shownTitle(book))}</span>${img}</span>`;
}
