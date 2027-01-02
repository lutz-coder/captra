// A page of its own for long lists: "alle anzeigen" on the overview opens it, instead of making the
// overview longer and longer.
//     reading  everything you are reading (with forecast)
//     recent   all read books as a cover grid, newest first
//     books    a ready list (a lane or the saved list from "Vorschläge"), loading more at the bottom; with rows
//              (the saved list by reason): one row per group like on "Vorschläge", each opening its full list
// Back goes with the button at the top or the browser's back gesture, to the page it was opened from
// (ui/router.js goBack) at the same place.

import { DNF, TO_READ, isRead } from "../../data/books.js";
import { shownTitle } from "../titles.js";
import { recentlyRead } from "../../stats/overview.js";
import { cover } from "../covers.js";
import { el, esc, num, on, scroller, setHtml, setText, show, starIcons } from "../dom.js";
import { readingNow } from "../forecasts.js";
import { TAB_OF, backName, goBack, keeps, register, showPage } from "../router.js";
import { state } from "../state.js";
import { sourceHtml } from "../tips.js";
import { readingItem, readingNote, sortedItems, totalBar } from "./overview.js";

const PAGE_SIZE = 60;   // not all covers at once: otherwise the server must search hundreds at the same time
const BOOKS_PAGE = 30;   // suggestions (the server searches covers only when they are shown)
const ROW_SIZE = 10;     // covers per row on a page of rows, all of them behind "Mehr"
const view = { kind: "reading", limit: PAGE_SIZE, list: null };
const below = [];        // lists opened from a list (a row's "Mehr"): back shows the list before again

// list (only for kind "books"): { title, sub, books, note } or { title, sub, rows: () => [{ name, books, tiles, foot }] }
// (tiles: the covers of the row as HTML, made by the page that knows the books, e.g. ui/pages/recs.js; foot: HTML below
// them. A function, so the rows are right again after something changed: sorting, the book window)
export function openList(kind, list = null) {
  const scrollTop = scroller().scrollTop;
  if (state.page === "list") below.push({ ...view, scrollTop });
  else {
    below.length = 0;
    TAB_OF.list = state.page === "recs" ? "recs" : "overview";   // which tab at the bottom lights up
  }
  history.pushState({ page: "list" }, "");
  Object.assign(view, { kind, list, limit: kind === "books" ? BOOKS_PAGE : PAGE_SIZE });
  showPage("list");
  scroller().scrollTo(0, 0);   // also when a list opens from a list
}

export { ROW_SIZE };

const rowsOf = ({ list }) => (list && list.rows ? list.rows() : []);
const titleOf = ({ kind, list }) => (kind === "reading" ? "Gerade lese ich" : kind === "recent" ? "Gelesen" : (list && list.title) || "Liste");

export function setup() {
  // opening a profile or the news from a list and coming back shows the same list again
  keeps("list", { name: () => titleOf(view), save: () => ({ view: { ...view }, below: [...below] }),
    restore: (kept) => { Object.assign(view, kept.view); below.splice(0, below.length, ...kept.below); } });
  on("click", "#reading-count", () => openList("reading"));
  on("click", "#recent-count", () => openList("recent"));
  on("click", "#explore-all-books", () => openList("recent"));
  // the tiles "Deine Bibliothek in Zahlen" on the overview: the books behind the number
  on("click", ".tile[data-tile]", (event, tile) => openTile(tile.dataset.tile));
  on("click", "#list-back", () => history.back());   // fires popstate, see below
  on("click", "#list-more", () => {
    view.limit += view.kind === "books" ? BOOKS_PAGE : PAGE_SIZE;
    render();
  });
  // a row's arrow or "Mehr" on a page of rows: its full list
  on("click", "[data-list-row]", (event, btn) => {
    const row = rowsOf(view)[Number(btn.dataset.listRow)];
    if (row) openList("books", { title: row.name, sub: "", books: row.books });
  });
  window.addEventListener("popstate", () => {
    if (state.page !== "list") return;
    if (below.length) {
      const { scrollTop, ...before } = below.pop();
      Object.assign(view, before);
      render();
      setTimeout(() => scroller().scrollTo(0, scrollTop), 30);
      return;
    }
    goBack();
  });
}

const newest = (field) => (a, b) => (b[field] || "").localeCompare(a[field] || "");
const TILES = {
  to_read: { title: "Will ich lesen", pick: (b) => b.shelf === TO_READ, order: newest("dateAdded") },
  dnf: { title: "Abgebrochen", pick: (b) => b.shelf === DNF, order: newest("dateAdded") },
  pages_avg: { title: "Seiten pro Buch", sub: "die dicksten zuerst", pick: (b) => isRead(b) && b.pages, order: (a, b) => b.pages - a.pages, note: (b) => `${num(b.pages)} Seiten` },
  rereads: { title: "Wiedergelesen", pick: (b) => isRead(b) && b.readCount > 1, order: (a, b) => b.readCount - a.readCount || newest("dateRead")(a, b), note: (b) => `${num(b.readCount)}-mal gelesen` },
  reviews: { title: "Rezensionen", pick: (b) => Boolean(b.review), order: newest("dateRead") },
};

function openTile(name) {
  if (name === "read") return openList("recent");
  if (name === "reading") return openList("reading");
  const tile = TILES[name];
  const books = state.books.filter(tile.pick).sort(tile.order);
  return openList("books", { title: tile.title, sub: tile.sub ? `${num(books.length)} Bücher, ${tile.sub}` : `${num(books.length)} Bücher`, books, note: tile.note });
}

function render() {
  setText("list-back", `‹ ${below.length ? titleOf(below.at(-1)) : backName() || "Übersicht"}`);
  const more = el("list-more");
  more.hidden = true;
  show("list-reading", view.kind === "reading");
  show("list-total", false);
  show("list-shelf", view.kind === "recent" || view.kind === "books");
  const lanes = view.kind === "books" && view.list && view.list.rows ? rowsOf(view) : null;
  el("list-rows").hidden = !lanes;
  setHtml("list-rows", lanes ? lanes.map((row, i) => `<section class="genre-row lane"><h2 class="section-title">`
    + `${row.books.length ? `<button type="button" class="section-link" data-list-row="${i}">${esc(row.name)}<span class="chev"></span></button>` : esc(row.name)}</h2>`
    + `<ol class="recs-row">${row.tiles}${row.books.length > ROW_SIZE
      ? `<li class="recs-tile recs-more"><button type="button" data-list-row="${i}"><span>Mehr</span><span class="chev"></span></button></li>` : ""}</ol>${row.foot || ""}</section>`).join("") : "");
  if (lanes) {
    setText("list-title", view.list.title || "");
    setText("list-sub", view.list.sub || "");
    show("list-shelf", false);
    return;
  }
  if (view.kind === "books") {
    const { title, sub, note } = view.list || {};
    const books = (view.list || {}).books || [];
    setText("list-title", title || "");
    setText("list-sub", sub || "");
    const shown = books.slice(0, view.limit);
    const rest = books.length - shown.length;
    more.hidden = rest <= 0;
    more.textContent = rest > 0 ? "Mehr laden" : "";
    // Spotify mark as in the rows on Vorschläge
    const badge = (b) => (b.spotify && b.spotify.link ? '<span class="recs-tile-badge spotify">Spotify</span>' : "");
    setHtml("list-shelf", shown.map((b) => `<figure class="shelf-item"><div class="shelf-cover">${cover(b)}${badge(b)}</div><figcaption><strong translate="no">${esc(shownTitle(b))}</strong>`
      + `<span class="muted">${esc(note ? note(b) : b.author || "")}</span>${b.shelf === TO_READ ? sourceHtml(b) : ""}</figcaption></figure>`).join(""));
    return;
  }
  if (view.kind === "reading") {
    const rf = readingNow();
    const items = sortedItems(rf);
    setText("list-title", "Gerade lese ich");
    setText("list-sub", `${items.length} ${items.length === 1 ? "Buch" : "Bücher"}, zusammen ${num(rf.stackPages)} Seiten`);
    setHtml("list-total", totalBar(items, readingNote(rf)));
    show("list-total", Boolean(el("list-total").innerHTML));
    setHtml("list-reading", items.map(readingItem).join(""));
    return;
  }
  const read = state.books.filter(isRead);
  const rows = [...recentlyRead(state.books, read.length), ...read.filter((b) => !b.dateRead)];
  setText("list-title", "Gelesen");
  setText("list-sub", `${num(read.length)} Bücher, die neuesten zuerst`);
  const shown = rows.slice(0, view.limit);
  const rest = rows.length - shown.length;
  more.hidden = rest <= 0;
  more.textContent = rest > 0 ? `Weitere ${Math.min(PAGE_SIZE, rest)} anzeigen (noch ${num(rest)})` : "";
  setHtml("list-shelf", shown.map((b) => `<figure class="shelf-item">${cover(b)}<figcaption><strong translate="no">${esc(shownTitle(b))}</strong>`
    + `<span class="stars">${starIcons(b.rating) || (b.dateRead ? b.dateRead.slice(8, 10) + "." + b.dateRead.slice(5, 7) + "." : "")}</span></figcaption></figure>`).join(""));
}

register("list", render);
