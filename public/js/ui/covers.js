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

// Books without an ISBN (mostly from the suggestion pool) also send the original title the AI named.
// If the server finds nothing under the German title, it searches Hardcover with it (missing covers in the pool).
export function coverUrl(book) {
  const params = { id: book.id, isbn: book.isbn || "", title: shortTitle(book), author: book.author || "" };
  const original = book.isbn ? "" : originalOf(book);
  if (original && original.toLowerCase() !== params.title.toLowerCase()) params.orig = original;
  return `/api/cover?${new URLSearchParams(params)}`;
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
  const extra = typeof book.image === "string" && book.image.startsWith("https://") ? book.image : "";
  const img = goodreads
    ? `<img src="${esc(goodreads)}" data-fallback="${esc(server)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : extra
      ? `<img src="${esc(server)}" data-fallback="${esc(extra)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
      : `<img src="${esc(server)}" alt="" loading="lazy">`;
  // data-book-info: tapping opens the book window (book_popup.js)
  return `<span class="${css}" data-book-info="${esc(book.id)}"><span class="cover-ph" translate="no">${esc(shortTitle(book))}</span>${img}</span>`;
}
