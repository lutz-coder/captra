// Sheets for charts: a click on a chart opens it big, with the books
// of the chosen bar below. That keeps the pages themselves empty and calm.
// Charts open a page of their own ({ page: true }) with "‹ Zurück" at the top, as in iPhone apps.
// The browser's back gesture or back button closes it too (history.pushState).
// Without page (e.g. reading progress, progress_sheet.js) it stays a small window: from the bottom on the phone,
// in the middle on the Mac (css/charts.css .sheet).
//
// Used by charts/common.js (all Chart.js bar charts) and pages/overview.js (month bars).

import { esc } from "./dom.js";

let current = null;   // at most one window is ever open

// Opens an empty window with a title. Returns the areas for the chart and the list.
//   onClose: called on closing (e.g. to clear the mark in the chart)
//   page:    as a page of its own instead of a window (for charts)
//   over:    an open <dialog> (the book window) to lie over: everything outside of it would be hidden behind it
export function openSheet(title, onClose = () => {}, { page = false, over = null } = {}) {
  const replacing = Boolean(current && current.page && page);   // page replaces page: no new history entry
  closeSheet({ keepHistory: replacing });
  const back = document.createElement("div");
  back.className = page ? "sheet-back page-view" : "sheet-back";
  back.innerHTML = page
    ? `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="page-view-bar"><button class="sheet-close page-view-back" aria-label="Zurück">‹ Zurück</button></div>
    <h1 class="page-view-title">${esc(title)}</h1>
    <div class="card page-view-chart"><div class="sheet-chart"></div></div><div class="sheet-list"></div></div>`
    : `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="sheet-head"><strong>${esc(title)}</strong><button class="sheet-close" aria-label="Schließen">✕</button></div>
    <div class="sheet-chart"></div><div class="sheet-list"></div></div>`;
  (over || document.body).appendChild(back);
  if (page) {
    document.body.classList.add("page-view-open");
    if (!replacing) history.pushState({ pageView: true }, "");
  }
  current = { back, onClose, page, pushed: page };
  if (over) {   // Escape closes only this window, leaving the book closes both
    over.addEventListener("cancel", (event) => { if (back.isConnected) { event.preventDefault(); closeSheet(); } }, { once: true });
    over.addEventListener("close", () => { if (back.isConnected) closeSheet(); }, { once: true });
  }
  back.addEventListener("click", (event) => {
    if ((!page && event.target === back) || event.target.closest(".sheet-close")) closeSheet();
  });
  back.scrollTop = 0;
  return { chart: back.querySelector(".sheet-chart"), list: back.querySelector(".sheet-list") };
}

// keepHistory: do not take back the history entry (because a new page comes right away or
// the browser has already gone back)
export function closeSheet({ keepHistory = false } = {}) {
  if (!current) return;
  const { back, onClose, pushed } = current;
  current = null;
  back.remove();
  document.body.classList.remove("page-view-open");
  if (pushed && !keepHistory && history.state && history.state.pageView) history.back();
  onClose();
}

// Back gesture / back button: close the open page
// (not when only a book page on top of it was closed: then its own entry is the current one again)
window.addEventListener("popstate", () => {
  if (current && current.page && !(history.state && history.state.pageView)) closeSheet({ keepHistory: true });
});

// The book list below the chart. items: [{ text, id }] (id: tapping opens the book window)
export function sheetList(box, label, items, note = "") {
  const rows = items.map((item) => `<li${item.id ? ` data-book-info="${esc(item.id)}"` : ""}>${esc(item.text)}</li>`).join("");
  box.innerHTML = `<h3>${esc(label)} <span>${items.length} ${items.length === 1 ? "Buch" : "Bücher"}</span></h3>${note}`
    + (items.length ? `<ul>${rows}</ul>` : "");
}

document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !document.querySelector("dialog[open]")) closeSheet(); });
