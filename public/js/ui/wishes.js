// Change wishes: "Wunsch senden" in the profile menu opens a small window with a text field; the wish is stored on the
// server and sent to the developer's Discord channel (server/wishes.js, /api/wishes).
// Einstellungen → Wünsche lists them: the admin sees all and ticks them off, everyone else sees their own.
// Not in the demo (hidden there with .no-demo; the server refuses too).

import { formatDate } from "../data/dates.js";
import { t } from "../i18n.js";
import { isAdmin } from "./access.js";
import { el, esc, on, setHtml, setText } from "./dom.js";
import { openSection } from "./pages/data.js";
import { showPage } from "./router.js";
import { closeSheet, openSheet } from "./sheet.js";
import { state } from "./state.js";
import { currentProfile } from "./storage.js";
import { request } from "./sync.js";
import { VERSION } from "../version.js";

const MAX_TEXT = 2000;
let draft = "";         // kept when the window is closed without sending
let asked = "";        // the question above the field, "" = the usual one
let box = null;         // content of the open window
let list = null;        // wishes from the server, null = not loaded yet
let listError = "";
let sending = false;

// Where the wish was written: the title of the open page (Einstellungen: with the open area)
function pageName() {
  const page = document.getElementById(`page-${state.page}`);
  const title = page && page.querySelector("h1");
  const section = state.page === "data" && document.querySelector("#page-data .data-section:not([hidden]) h2");
  return [title && title.textContent.trim(), section && section.textContent.trim()].filter(Boolean).join(" › ") || state.page || "";
}

// question: a question of its own above the field (welcome card: in which app are your books?)
export function openWish(question = "") {
  asked = question;
  const sheet = openSheet("Wunsch senden", () => { box = null; });
  sheet.chart.remove();
  box = sheet.list;
  box.closest(".sheet").classList.add("wish-sheet");
  drawForm();
  const field = box.querySelector("#wish-text");
  if (field && window.matchMedia("(pointer: fine)").matches) field.focus();
}

function drawForm(error = "") {
  if (!box) return;
  box.innerHTML = `<p class="wish-intro">${esc(asked || "Was fehlt dir, was stört dich, was wäre schön? Dein Wunsch wird gesammelt und geht direkt an die Entwicklung.")}</p>`
    + `<form id="wish-form" class="wish-form">`
    + `<textarea id="wish-text" maxlength="${MAX_TEXT}" rows="6" placeholder="${asked ? "" : "Ich wünsche mir …"}" aria-label="Dein Wunsch">${esc(draft)}</textarea>`
    + `<div class="wish-row"><span id="wish-count" class="wish-count"></span><button type="submit" class="pill primary"${sending ? " disabled" : ""}>${sending ? "Wird gesendet …" : "Senden"}</button></div>`
    + `<p class="wish-error"${error ? "" : " hidden"}>${esc(error)}</p></form>`;
  countChars();
}

function countChars() {
  const left = MAX_TEXT - draft.length;
  setText("wish-count", left < 300 ? t(`Noch ${left} Zeichen`) : "");
}

function drawThanks(sent) {
  if (!box) return;
  box.innerHTML = `<div class="wish-thanks"><span class="wish-check" aria-hidden="true">✓</span>`
    + `<p><strong>Danke!</strong> Dein Wunsch ist angekommen${sent ? "" : " und wird gesammelt"}.</p>`
    + `<p class="wish-more"><button type="button" class="link-button" data-wish-list>Meine Wünsche ansehen</button></p>`
    + `<button type="button" class="pill primary" data-wish-close>Fertig</button></div>`;
}

async function send(event) {
  event.preventDefault();
  if (sending) return;
  if (!draft.trim()) return drawForm("Schreib zuerst, was du dir wünschst.");
  sending = true;
  drawForm();
  try {
    const data = await request("POST", "api/wishes", { text: draft, page: pageName(), version: VERSION, profile: currentProfile() });
    draft = "";
    if (list) list = [data.wish, ...list];
    sending = false;
    drawThanks(data.sent);
    renderList();
  } catch (error) {
    sending = false;
    drawForm(navigator.onLine === false ? "Gerade keine Verbindung. Dein Text bleibt hier, versuch es gleich noch einmal." : error.message);
  }
}

// ── Einstellungen → Wünsche ──────────────────────────────────────────────────────────────────

export async function open() {
  renderList();
  try {
    const data = await request("GET", "api/wishes");
    list = Array.isArray(data.wishes) ? data.wishes : [];
    listError = "";
  } catch (error) {
    listError = error.message;
  }
  renderList();
}

const dateOf = (ms) => formatDate(new Date(Number(ms)).toISOString().slice(0, 10));

function itemHtml(w) {
  const meta = [isAdmin() ? w.name || w.profile : "", dateOf(w.created), w.page, w.version && `Version ${w.version}`].filter(Boolean);
  const actions = [];
  if (isAdmin()) {
    actions.push(`<button type="button" class="link-button" data-wish-done="${esc(w.id)}" data-done="${w.done ? "0" : "1"}">${w.done ? "Wieder öffnen" : "Erledigt"}</button>`);
    actions.push(`<button type="button" class="link-button danger" data-wish-delete="${esc(w.id)}">Löschen</button>`);
  } else if (!w.done) {
    actions.push(`<button type="button" class="link-button danger" data-wish-delete="${esc(w.id)}">Zurückziehen</button>`);
  }
  return `<li class="wish-item${w.done ? " done" : ""}">`
    + `<p class="wish-text">${w.done ? '<span class="wish-badge">erledigt</span> ' : ""}${esc(w.text)}</p>`
    + `<p class="wish-meta">${meta.map(esc).join(" · ")}</p>`
    + (actions.length ? `<p class="wish-actions">${actions.join("")}</p>` : "")
    + "</li>";
}

export function renderList() {
  const open = list ? list.filter((w) => !w.done).length : 0;
  setText("dm-wishes", list ? (open ? `${open} offen` : "Alles erledigt") : "Ideen und Fehler melden");
  if (!el("wish-list")) return;
  setText("wish-sub", isAdmin() ? "Alle Wünsche aus der App. Hak sie ab, wenn sie umgesetzt sind." : "Was du geschickt hast. Erledigte sind abgehakt.");
  let html;
  if (listError && !list) html = `<p class="note">${esc(listError)}</p>`;
  else if (!list) html = '<p class="note">Lädt …</p>';
  else if (!list.length) html = '<p class="note">Noch keine Wünsche.</p>';
  else html = `<ul class="wish-items">${list.map(itemHtml).join("")}</ul>`;
  setHtml("wish-list", html);
}

async function markDone(id, done) {
  try {
    await request("PATCH", "api/wishes", { id, done });
    list = list.map((w) => (w.id === id ? { ...w, done } : w));
    list.sort((a, b) => Number(a.done) - Number(b.done) || b.created - a.created);
  } catch (error) {
    listError = error.message;
  }
  renderList();
}

async function remove(id) {
  if (!confirm(t("Diesen Wunsch löschen?"))) return;
  try {
    await request("DELETE", "api/wishes", { id });
    list = list.filter((w) => w.id !== id);
  } catch (error) {
    listError = error.message;
  }
  renderList();
}

export function setup() {
  on("click", "#wish-open, [data-wish-new]", (event) => {
    event.preventDefault();
    openWish();
  });
  on("input", "#wish-text", (event) => {
    draft = event.target.value;
    countChars();
  });
  on("submit", "#wish-form", send);
  on("click", "[data-wish-close]", () => closeSheet());
  on("click", "[data-wish-list]", () => {
    closeSheet();
    showPage("data");
    openSection("wishes", { direct: true });
  });
  on("click", "[data-wish-done]", (event, button) => markDone(button.dataset.wishDone, button.dataset.done === "1"));
  on("click", "[data-wish-delete]", (event, button) => remove(button.dataset.wishDelete));
}
