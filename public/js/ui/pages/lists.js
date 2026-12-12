// A page of its own for long lists: "alle anzeigen" on the overview opens it, instead of making the
// overview longer and longer.
//     reading  everything you are reading (with forecast)
//     recent   all read books as a cover grid, newest first
//     books    a ready list (a lane or the saved list from "Vorschläge"), loading more at the bottom
// Back goes with the button at the top or the browser's back gesture; the overview is then
// at the same place again.

import { isRead } from "../../data/books.js";
import { shownTitle } from "../titles.js";
import { recentlyRead } from "../../stats/overview.js";
import { cover } from "../covers.js";
import { el, esc, num, on, scroller, setHtml, setText, show, starIcons } from "../dom.js";
import { readingNow } from "../forecasts.js";
import { TAB_OF, register, showPage } from "../router.js";
import { state } from "../state.js";
import { readingItem, sortedItems } from "./overview.js";

const PAGE_SIZE = 60;   // not all covers at once: otherwise the server must search hundreds at the same time
const BOOKS_PAGE = 30;   // suggestions (the server searches covers only when they are shown)
const view = { kind: "reading", limit: PAGE_SIZE, backScroll: 0, from: ["overview", "main"], list: null };

// list (only for kind "books"): { title, sub, books, back }
export function openList(kind, list = null) {
  // also from "Entdecken" (tile "Alle Bücher"): back leads to where you came from
  Object.assign(view, { kind, list, group: 0, limit: kind === "books" ? BOOKS_PAGE : PAGE_SIZE, backScroll: scroller().scrollTop,
    from: [state.page, state.view || "main"] });
  TAB_OF.list = state.page === "recs" ? "recs" : "overview";   // welcher Reiter unten leuchtet
  history.pushState({ page: "list" }, "");
  showPage("list");
}

export function setup() {
  on("click", "#reading-count", () => openList("reading"));
  on("click", "#recent-count", () => openList("recent"));
  on("click", "#explore-all-books", () => openList("recent"));
  on("click", "#list-back", () => history.back());   // fires popstate, see below
  on("click", "[data-list-group]", (event, btn) => {
    view.group = Number(btn.dataset.listGroup) || 0;
    view.limit = BOOKS_PAGE;
    render();
  });
  on("click", "#list-more", () => {
    view.limit += view.kind === "books" ? BOOKS_PAGE : PAGE_SIZE;
    render();
  });
  window.addEventListener("popstate", () => {
    if (state.page !== "list") return;
    showPage(...view.from);
    setTimeout(() => scroller().scrollTo(0, view.backScroll), 30);
  });
}

function render() {
  setText("list-back", `‹ ${view.list && view.list.back ? view.list.back : view.from[0] === "explore" ? "Entdecken" : "Übersicht"}`);
  const more = el("list-more");
  more.hidden = true;
  show("list-reading", view.kind === "reading");
  show("list-shelf", view.kind === "recent" || view.kind === "books");
  // groups (e.g. "Will ich lesen" by reason): buttons on top, "Alle" first; a tap shows only that group
  const groups = view.kind === "books" && view.list && view.list.groups ? view.list.groups : null;
  el("list-groups").hidden = !groups;
  setHtml("list-groups", groups ? groups.map((g, i) => `<button type="button" class="pill${i === (view.group || 0) ? " active" : ""}" data-list-group="${i}">`
    + `${esc(g.name)} <span class="muted">${g.books.length}</span></button>`).join("") : "");
  if (view.kind === "books") {
    const { title, sub } = view.list || {};
    const books = groups ? (groups[view.group || 0] || groups[0]).books : (view.list || {}).books || [];
    setText("list-title", title || "");
    setText("list-sub", sub || "");
    const shown = books.slice(0, view.limit);
    const rest = books.length - shown.length;
    more.hidden = rest <= 0;
    more.textContent = rest > 0 ? "Mehr laden" : "";
    // Spotify mark as in the rows on Vorschläge
    const badge = (b) => (b.spotify && b.spotify.link ? '<span class="recs-tile-badge spotify">Spotify</span>' : "");
    setHtml("list-shelf", shown.map((b) => `<figure class="shelf-item"><div class="shelf-cover">${cover(b)}${badge(b)}</div><figcaption><strong translate="no">${esc(shownTitle(b))}</strong>`
      + `<span class="muted">${esc(b.author || "")}</span></figcaption></figure>`).join(""));
    return;
  }
  if (view.kind === "reading") {
    const rf = readingNow();
    const items = sortedItems(rf);
    setText("list-title", "Gerade lese ich");
    setText("list-sub", `${items.length} ${items.length === 1 ? "Buch" : "Bücher"}, zusammen ${num(rf.stackPages)} Seiten`);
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
