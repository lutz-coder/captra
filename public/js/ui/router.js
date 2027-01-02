// Navigation between pages.
//
// Every page registers with register("name", draw). showPage() shows it and calls
// its draw function. Every card gets its own guard (safely): if something goes wrong in a
// chart, only this card shows a hint, the rest of the page keeps going.

import { esc, scroller } from "./dom.js";
import * as log from "./log.js";
import { settings, state } from "./state.js";

const renderers = new Map();

// At the bottom there are only three tabs (Übersicht, Vorschläge, Entdecken).
// The other pages are reached via the tiles on "Entdecken". Some pages show only part
// of their cards (a "view"): cards with data-views="…" appear only in the named views, cards without
// data-views always. Drawing still uses the same function of the page, so nothing is lost.
// Title per view; "main" is the view when none is given.
export const VIEWS = {
  overview: { main: "Übersicht", goal: "Leseziel" },
  timeline: { main: "Verlauf", tempo: "Tempo", formats: "Buch & Hörbuch", language: "Sprachen", gender: "Geschlecht" },   // Tempo
  published: { main: "Erscheinungsjahr", places: "Herkunft & Orte" },
  authors: { main: "Autor:innen", strict: "Strenge-Meter", genres: "Genres & Stimmungen", series: "Reihen" },   // genres, series
  recs: { main: "Vorschläge", profile: "Lese-Profil" },
};
// Which tab at the bottom lights up: pages reached via "Entdecken" belong to "Entdecken".
// Changeable: the list page belongs to "Vorschläge" when it was opened from there (pages/lists.js)
export const TAB_OF = { overview: "overview", recs: "recs", list: "overview", data: "", news: "", invite: "" };
// Names of the other pages on the back button (a page can name itself, keeps() below)
const NAMES = { explore: "Entdecken", friends: "Gefolgt", news: "Neuigkeiten", invite: "Einladen", data: "Einstellungen", recap: "Rückblick", formats: "Bücher sortieren", list: "Liste", profile: "Profil" };
// "‹" leads to the page opened last (goBack). Only when there is none (e.g. right after a restart) to this one (page, view).
// "formats:language" = sort languages (pages/formats.js), back to "Sprachen"
const BACK_TO = { news: ["overview", "main"], invite: ["overview", "main"], data: ["overview", "main"], list: ["overview", "main"], profile: ["overview", "main"], "overview:goal": ["overview", "main"], "recs:profile": ["explore", "main"], "formats:language": ["timeline", "language"], "formats:owned": ["recs", "main"], formats: ["timeline", "formats"] };

// Pages that also work without books: settings (import), Vorschläge (search, suggestions for new profiles), other people
const OPEN_PAGES = new Set(["data", "recs", "friends", "profile", "news", "invite"]);

export function register(name, render) {
  renderers.set(name, render);
}

// Runs fn. Errors go to the log and as a hint into the card (element or its .card).
// Cards hidden in the current view (.view-off) are not drawn
// (charts in invisible cards have no area). Switching the view redraws.
export function safely(label, fn, element = null) {
  if (element && element.closest && element.closest(".view-off")) return null;
  try {
    const result = fn();
    if (result && typeof result.catch === "function") result.catch((error) => failed(label, error, element));
    return result;
  } catch (error) {
    failed(label, error, element);
    return null;
  }
}

function failed(label, error, element) {
  log.error(`${label}: ${error && error.stack ? error.stack : error}`);
  const card = element && (element.closest(".card") || element);
  if (!card) return;
  card.querySelector(".card-error")?.remove();
  card.insertAdjacentHTML("beforeend", `<p class="card-error">Das konnte gerade nicht angezeigt werden (${esc(error && error.message)}). Der Fehler ist notiert.</p>`);
}

// ---- the way back: the pages opened since the last tab, [{ page, view, scroll, name, kept }]
const visited = [];
const isRoot = (name, view) => ["overview", "recs", "explore"].includes(name) && view === "main";   // the tabs: no way back

// A page that shows different things under one name (a list, a profile) says what to remember when it is left:
// keeps("list", { name: () => title, save: () => state, restore: (state) => … })
const keepers = new Map();
export const keeps = (page, keeper) => keepers.set(page, keeper);

function leave() {
  const keeper = keepers.get(state.page) || {};
  const name = (keeper.name && keeper.name()) || (VIEWS[state.page] || {})[state.view] || (VIEWS[state.page] || {}).main || NAMES[state.page] || "Zurück";
  visited.push({ page: state.page, view: state.view || "main", scroll: scroller().scrollTop, name, kept: keeper.save ? keeper.save() : null });
}

// What "‹" says, "" without a page before
export const backName = () => (visited.length ? visited.at(-1).name : "");

// To the page opened last, at the place where you left it
export function goBack() {
  const last = visited.pop();
  if (!last) {
    showPage(...(BACK_TO[`${state.page}:${state.view}`] || BACK_TO[state.page] || ["explore", "main"]), { back: true });
    return;
  }
  const keeper = keepers.get(last.page);
  if (keeper && keeper.restore) keeper.restore(last.kept);
  showPage(last.page, last.view, { back: true });
  setTimeout(() => scroller().scrollTo(0, last.scroll), 30);   // after the page has its height again
}

export function showPage(name, view = "main", { back = false } = {}) {
  const changed = state.page !== name || state.view !== view || !document.body.dataset.page;
  if (isRoot(name, view)) visited.length = 0;
  else if (changed && !back && document.body.dataset.page) leave();
  state.page = name;
  state.view = view;
  document.body.dataset.page = name;
  document.body.dataset.view = view;
  for (const section of document.querySelectorAll(".page")) section.classList.toggle("active", section.id === `page-${name}`);
  const tab = name in TAB_OF ? TAB_OF[name] : "explore";
  for (const button of document.querySelectorAll("button[data-page]")) {
    button.classList.toggle("active", button.closest(".nav") ? button.dataset.page === tab : button.dataset.page === name);
  }
  applyView(name, view);
  // move the shared period filter into the active page
  const slot = document.querySelector(`#page-${name} .filter-slot`);
  if (slot) slot.appendChild(document.getElementById("filters"));
  // scroll to the top only on a real page change (otherwise the page jumps up e.g. after every sync)
  if (changed) scroller().scrollTo(0, 0);
  if (changed) document.dispatchEvent(new CustomEvent("captra:page", { detail: { name, view } }));   // ui/usage.js counts
  renderCurrentPage();
}

// Draws only the visible page – charts need a visible area.
export function renderCurrentPage() {
  document.body.classList.toggle("has-data", state.books.length > 0);
  const render = renderers.get(state.page);
  if (render && (state.books.length || OPEN_PAGES.has(state.page))) {
    safely(`Seite ${state.page}`, render, document.getElementById(`page-${state.page}`));
  }
}

// Show the cards of the active view, set title and back button
function applyView(name, view) {
  const page = document.getElementById(`page-${name}`);
  if (!page) return;
  for (const card of page.querySelectorAll("[data-views]")) {
    card.classList.toggle("view-off", !card.dataset.views.split(" ").includes(view));
  }
  const title = VIEWS[name] && VIEWS[name][view];
  const h1 = page.querySelector("h1[data-view-title]");
  if (title && h1) h1.textContent = title;
  const back = page.querySelector(".view-back");
  if (back) {
    back.hidden = isRoot(name, view);
    const [toPage, toView] = BACK_TO[`${name}:${view}`] || BACK_TO[name] || ["explore", "main"];
    back.querySelector("span").textContent = backName() || (VIEWS[toPage] && VIEWS[toPage][toView]) || NAMES[toPage] || "Zurück";
  }
  setMiniTitle();
  onScroll();   // bar to match the new page (top = gone)
}

// When scrolling down a grey glass bar appears at the top with the page title small in the middle (as in Health)
function setMiniTitle() {
  const h1 = document.querySelector(".page.active h1");
  const mini = document.getElementById("mini-title");
  if (mini) mini.textContent = h1 ? h1.textContent : "";
}

// The bar fades in while scrolling (like Apple's), --bar goes from 0 (top) to 1 (after 44 px)
function onScroll() {
  const top = scroller().scrollTop;
  const bar = Math.max(0, Math.min(1, (top - 8) / 36));
  const title = Math.max(0, Math.min(1, (top - 34) / 16));   // small title only when the big one is gone
  document.body.style.setProperty("--bar", bar.toFixed(2));
  document.body.style.setProperty("--bar-title", title.toFixed(2));
  document.body.classList.toggle("scrolled", top > 44);
}

export function setup() {
  document.addEventListener("click", (event) => {
    // (<body> carries data-page too, hence only buttons)
    const target = event.target instanceof Element ? event.target : null;
    const back = target && target.closest(".view-back");
    if (back && "history" in back.dataset) {   // a page with its own trail (pages/profile.js)
      history.back();
      return;
    }
    if (back) {
      goBack();
      return;
    }
    const button = target ? target.closest("button[data-page]") : null;
    if (!button) return;
    // Tapping the tab of the page that is already open = scroll gently to the top (as in iOS)
    const tab = state.page in TAB_OF ? TAB_OF[state.page] : "explore";
    if (button.closest(".nav") && button.dataset.page === tab && state.page === button.dataset.page && (state.view || "main") === "main") {
      scroller().scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    // Verlauf always opens with books, only via the tile "Seiten" (data-metric) with pages.
    // Inside Verlauf the switch stays free.
    if (button.dataset.page === "timeline") {
      settings.metric = button.dataset.metric || "books";
      for (const b of document.querySelectorAll('[data-setting="metric"]')) b.classList.toggle("active", b.dataset.value === settings.metric);
    }
    showPage(button.dataset.page, button.dataset.view || "main");
  });
  // phone: main scrolls, desktop: the document (layout.css); both listened to, a resized window can switch
  document.querySelector("main").addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
}
