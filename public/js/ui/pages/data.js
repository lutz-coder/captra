// Page "Einstellungen": Goodreads (import, file back to Goodreads, live shelf, data copy),
// look and language, your own profile and access, sync, backup, stored data, about the app.
//
// Like the iPhone settings: at the top a list (#data-menu) with one row per area
// and a short state. Tapping shows only this area (.data-section), "‹" goes back one step
// (data-section-back="goodreads" leads to the Goodreads list, empty to the main list).
// Light/dark and language are switched right in the list (controls.js, i18n.js).
// All areas stay in the HTML; they are only shown and hidden.

import * as backup from "../../data/backup.js";
import { summary as gdprSummary } from "../../data/gdpr.js";
import { titleKey } from "../../data/books.js";
import { ID_PREFIX as READO_PREFIX } from "../../data/reado.js";
import { notSaved } from "../../data/storage_room.js";
import { formatDate, today } from "../../data/dates.js";
import { userId } from "../../stats/live_shelf.js";
import { bookAppKey, forGoodreads, goodreadsCsv } from "../../stats/app_books.js";
import * as bookData from "../book_data.js";
import * as friendData from "../friends.js";
import { download, el, esc, num, on, setHtml, setText } from "../dom.js";
import * as grUpdates from "../goodreads_updates.js";
import * as live from "../live.js";
import * as log from "../log.js";
import { canEdit } from "../access.js";
import { allProfiles, renderProfileCard } from "../profiles.js";
import { backName, goBack, register, renderCurrentPage } from "../router.js";
import { allItems, saveGlobal } from "../storage.js";
import { saveSettings, settings, state } from "../state.js";
import * as ownBooks from "../own_books_page.js";
import * as storeView from "../store_view.js";
import * as usage from "../usage.js";
import * as wishes from "../wishes.js";
import * as sync from "../sync.js";
import { LOCALE, t } from "../../i18n.js";
import * as engineState from "../engine_state.js";
import { VERSION } from "../../version.js";

// main.js registers here how the app is rebuilt after new data
export const hooks = { reload: async () => {}, restart: async () => {}, pullAndReload: async () => {} };

function setStatus(id, message, isError = false) {
  const status = el(id);
  status.textContent = message;
  status.classList.toggle("error", isError);
}

const titles = (list, max = 5) => list.slice(0, max).map((t) => `„${t}“`).join(", ") + (list.length > max ? ` und ${list.length - max} weitere` : "");

// What the server reported on import, in one sentence
function importText(result) {
  const parts = [`${num(result.count)} Bücher übernommen.`];
  if (result.added.length) parts.push(`Neu: ${titles(result.added)}.`);
  if (result.changed.length) parts.push(`Geändert: ${num(result.changed.length)} (z. B. Sterne, Regal oder Lesedatum).`);
  if (result.removed.length) parts.push(`Nicht mehr im Export, deshalb entfernt: ${titles(result.removed)}.`);
  if (!result.added.length && !result.changed.length && !result.removed.length) parts.push("Nichts hat sich geändert.");
  return parts.join(" ");
}

// Which area is open ("" = the list)
let section = "";
let direct = false;   // opened from another page (openSection with direct): "‹" leads back there, not to the list

export function openSection(name, { direct: fromOutside = false } = {}) {
  section = name;
  direct = fromOutside && Boolean(backName());
  document.querySelector("#page-data > .view-back").hidden = Boolean(name);
  const link = document.querySelector(`#page-data .data-section[data-section="${name}"] [data-section-back=""]`);
  if (link) link.textContent = `‹ ${direct ? backName() : "Einstellungen"}`;
  el("data-menu").hidden = Boolean(name);
  document.querySelector("#page-data > .lead").hidden = Boolean(name);
  for (const box of document.querySelectorAll("#page-data .data-section")) box.hidden = box.dataset.section !== name;
  if (name === "store") storeView.open();
  document.dispatchEvent(new CustomEvent("captra:section", { detail: { name } }));   // ui/usage.js counts
  if (name === "usage") usage.open();
  if (name === "books") ownBooks.open();
  if (name === "wishes") wishes.open();
  window.scrollTo({ top: 0 });
}

export function setup() {
  on("click", "#page-data .settings-list [data-section]", (event, button) => openSection(button.dataset.section));
  on("click", "#page-data [data-section-back]", (event, button) => {
    if (direct && !button.dataset.sectionBack) {
      section = "";
      goBack();
    } else openSection(button.dataset.sectionBack || "");
  });
  // "Einstellungen" in the menu after an area was opened directly: the list, not that area again
  on("click", '#profile-dropdown [data-page="data"]', () => { if (direct) openSection(""); });
  storeView.setup();
  ownBooks.setup();
  on("change", "#csv-input", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";   // so the same file can be chosen again later
    if (!file) return;
    setStatus("import-status", "Gleiche den Export mit deinen Büchern ab …");
    let result;
    try {
      result = await bookData.importCsv(await file.text(), file.name);
    } catch (error) {
      setStatus("import-status", error.message, true);
      log.warning(`Export nicht übernommen: ${error.message}`);
      return;
    }
    await hooks.reload();
    setStatus("import-status", importText(result));
    renderCurrentPage();
  });

  on("change", "#reado-input", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    setStatus("reado-status", "Lese die Reado-Datei …");
    let result;
    try {
      result = await bookData.importReado(await file.text(), file.name, (text) => setStatus("reado-status", text));
    } catch (error) {
      setStatus("reado-status", error.message, true);
      log.warning(`Reado-Datei nicht übernommen: ${error.message}`);
      return;
    }
    await hooks.reload();
    const extra = [`${num(result.sessions)} Lesedurchgänge mit Start und Ende.`];
    if (result.pagesFilled) extra.push(`${num(result.pagesFilled)} fehlende Seitenzahlen ergänzt.`);
    setStatus("reado-status", `${importText(result)} ${extra.join(" ")}`);
    renderCurrentPage();
  });

  on("click", "#clear-data", async () => {
    if (!confirm(t("Alle Bücher dieses Profils löschen? Einstellungen und die letzten beiden Exporte bleiben."))) return;
    try {
      await bookData.clear("books");
    } catch (error) {
      setStatus("import-status", error.message, true);
      return;
    }
    await hooks.reload();
    setStatus("import-status", "Bücher gelöscht.");
  });

  on("click", "#open-export", () => {
    setText("downloads-status", "Auf Goodreads „Export Library“, dann die Datei oben auswählen.");
  });

  on("change", "#gdpr-input", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    setText("gdpr-status", "Lese den ZIP …");
    try {
      await bookData.importGdprZip(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      setText("gdpr-status", error.message);
      log.warning(`Datenkopie nicht gelesen: ${error.message}`);
      return;
    }
    await hooks.reload();
    renderCurrentPage();
  });

  on("click", "#gdpr-clear", async () => {
    if (!confirm(t("Datenkopie entfernen? Startdaten und Fortschritt verschwinden dann wieder aus der App."))) return;
    try {
      await bookData.clear("gdpr");
    } catch (error) {
      setText("gdpr-status", error.message);
      return;
    }
    await hooks.reload();
    renderCurrentPage();
  });

  on("click", "#sync-now", async () => {
    setText("sync-status", "Gleiche ab …");
    await sync.push();
    await hooks.pullAndReload();
    renderSync();
  });

  on("click", "#backup-download", downloadBackup);
  on("click", "#goodreads-file-btn", downloadGoodreadsFile);
  on("change", "#backup-input", restoreBackup);

  on("change", "#goodreads-id", async (event) => {
    const raw = event.target.value.trim();
    const user = userId(raw);
    if (raw && !user) {
      setText("live-status", "Das ist keine Goodreads-Nummer. Kopier am besten den Link zu deinem Profil hier rein.");
      return;
    }
    if (user !== settings.goodreads_id) live.clear();
    settings.goodreads_id = user;
    saveSettings();
    bookData.rebuild();
    await refreshLive();
  });
  on("click", "#live-refresh", refreshLive);

  on("click", "#exports-list [data-export]", (event, button) => {
    const link = document.createElement("a");
    link.href = bookData.exportUrl(button.dataset.export);
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
  });
}

async function refreshLive() {
  if (settings.goodreads_id) {
    setText("live-status", "Frage Goodreads …");
    await live.refresh(true, () => bookData.rebuild());
    await grUpdates.refresh(true, () => bookData.rebuild());
    bookData.rebuild();
  }
  await friendData.refresh(() => {}, true);   // the friends' shelves too
  renderLive();
}

// ============================================================
// Sicherung
// ============================================================

// Without the entries of profiles you may not change
const ownItems = (items) => Object.fromEntries(Object.entries(items).filter(([key]) => !key.startsWith("p:") || canEdit(key.split(":")[1])));

async function downloadBackup() {
  setText("backup-status", "Sammle deine Daten …");
  const books = {};
  try {
    for (const profile of allProfiles().filter((p) => canEdit(p.id))) {   // yours, the admin saves all
      const data = await bookData.everything(profile.id);
      if (data.updated) books[profile.id] = data;
    }
  } catch (error) {
    setText("backup-status", `Die Bücher konnten nicht vom Server geholt werden (${error.message}). Probier es gleich nochmal.`);
    return;
  }
  const data = backup.collect(ownItems(allItems()), books, new Date().toISOString());
  download(backup.fileName(today()), JSON.stringify(data));
  setText("backup-status", `Sicherung heruntergeladen: ${backup.describe(data)}.`);
}

async function restoreBackup(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  let data;
  try {
    data = backup.read(await file.text());
  } catch (error) {
    setText("backup-status", error.message);
    return;
  }
  if (!confirm(t(`Sicherung mit ${backup.describe(data)} einspielen? Was hier schon gespeichert ist, wird dabei überschrieben.`))) return;
  for (const [key, value] of Object.entries(ownItems(data.items))) saveGlobal(key, value);
  setText("backup-status", "Spiele die Bücher zurück in die Datenbank …");
  try {
    for (const [profile, saved] of Object.entries(data.books)) if (canEdit(profile)) await bookData.restore(profile, saved);
  } catch (error) {
    setText("backup-status", `Einstellungen sind zurück, die Bücher aber nicht (${error.message}).`);
    return;
  }
  log.info(`Sicherung eingespielt: ${backup.describe(data)}`);
  setText("backup-status", "Sicherung eingespielt.");
  await sync.push();
  await hooks.restart();
}

// ============================================================
// Anzeigen
// ============================================================

// File for the import on goodreads.com (only what is missing there or differs from the app)
function goodreadsRows() {
  const visible = new Set(state.books.map(bookAppKey));   // deleted books are not sent back
  return forGoodreads(settings.app_books, state.exportBooks).filter((row) => visible.has(row.key));
}

function renderGoodreadsFile() {
  const rows = goodreadsRows();
  const box = el("goodreads-file");
  if (!box) return;
  const added = rows.filter((r) => r.isNew).length;
  el("goodreads-file-btn").disabled = !rows.length;
  setText("goodreads-file-info", rows.length
    ? `${num(rows.length)} ${rows.length === 1 ? "Buch" : "Bücher"} aus der App ${rows.length === 1 ? "fehlt" : "fehlen"} bei Goodreads oder ${rows.length === 1 ? "ist" : "sind"} dort anders`
      + (added ? ` (${num(added)} neu)` : "") + "."
    : "Alles schon bei Goodreads.");
}

function downloadGoodreadsFile() {
  const rows = goodreadsRows();
  if (!rows.length) return;
  download(`fuer_goodreads_${today()}.csv`, goodreadsCsv(rows), "text/csv");
  setText("goodreads-file-info", `Datei mit ${num(rows.length)} ${rows.length === 1 ? "Buch" : "Büchern"} erstellt. Jetzt auf goodreads.com unter „Import“ hochladen.`);
}

function renderSaved() {
  if (!state.exportBooks.length) {
    setText("saved-info", state.booksError || "");
    return;
  }
  const when = state.exportAt ? new Date(state.exportAt).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" }) : "";
  setText("saved-info", `In der Datenbank: ${num(state.exportBooks.length)} Bücher aus ${state.exportFile || "deinem Export"}${when ? `, eingelesen am ${when}` : ""}.`);
}

async function renderExports() {
  let list = [];
  try {
    list = state.updated ? await bookData.exportsList() : [];
  } catch {
    list = [];
  }
  setHtml("exports-list", list.map((x) => `<li><span>${new Date(x.imported).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" })} · ${num(Math.round(x.size / 1024))} KB</span>`
    + `<button class="link-button" data-export="${x.imported}">herunterladen</button></li>`).join(""));
  el("exports-box").hidden = !list.length;
}

const SESSION_STATE = { COMPLETED: "beendet", ABANDONED: "abgebrochen", IN_PROGRESS: "gerade dran", READING: "gerade dran" };

function renderGdpr() {
  const data = state.gdpr;
  el("gdpr-clear").hidden = !data;
  if (!data) {
    setText("gdpr-status", "Noch keine Datenkopie eingelesen.");
    setHtml("gdpr-view", "");
    return;
  }
  const info = gdprSummary(data, titleKey);
  const started = state.books.filter((b) => b.dateStarted).length;
  setText("gdpr-status", `Eingelesen: ${num(info.finished)} beendete Lesedurchgänge und ${num(info.progress)} Fortschritts-Updates zu ${num(info.progressBooks)} Büchern, Stand ${info.until ? formatDate(info.until) : "?"}. ${num(started)} deiner Bücher haben damit ein Startdatum.`);
  // to look up what is in it (newest first). The progress no longer counts for the forecast.
  const sessions = [...(data.sessions || [])].sort((x, y) => ((y.end || y.start) > (x.end || x.start) ? 1 : -1));
  const progress = [...(data.progress || [])].reverse();
  const when = (d) => (d ? formatDate(d) : "?");
  const sessionRows = sessions.map((x) => `<li><b>${esc(x.title)}</b><span>${when(x.start)} bis ${when(x.end)} · ${SESSION_STATE[x.state] || esc(x.state.toLowerCase() || "?")}</span></li>`).join("");
  const progressRows = progress.map((x) => `<li><b>${esc(x.title)}</b><span>${formatDate(x.at.slice(0, 10))} · ${x.percent !== undefined ? `${x.percent} %` : `Seite ${x.page}`}</span></li>`).join("");
  setHtml("gdpr-view", `<details><summary>Lesedurchgänge <span>${num(sessions.length)}</span></summary><ul class="gdpr-list">${sessionRows}</ul></details>`
    + `<details><summary>Fortschritts-Updates <span>${num(progress.length)}</span></summary><ul class="gdpr-list">${progressRows}</ul></details>`);
}

// Short state in the rows of the list
function renderMenu() {
  const short = (text, max = 70) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
  const when = state.exportAt ? formatDate(new Date(state.exportAt).toISOString().slice(0, 10)) : "";
  setText("dm-import", state.exportBooks.length ? `${num(state.exportBooks.length)} Bücher${when ? `, Export vom ${when}` : ""}` : "Noch kein Export");
  setText("dm-goodreads", state.exportBooks.length ? `Export vom ${when || "?"}` : "Noch kein Export");
  const open = goodreadsRows().length;
  setText("dm-export", open ? `${num(open)} ${open === 1 ? "Buch fehlt" : "Bücher fehlen"} dort` : "Alles schon bei Goodreads");
  const liveData = live.saved();
  setText("dm-live", !settings.goodreads_id ? "Aus" : liveData ? `An, zuletzt ${live.fetchedText(liveData.fetched)}` : "An");
  setText("dm-books", state.books.length ? `${num(state.books.length)} Bücher, alles ändern oder löschen` : "Noch keine Bücher");
  const reado = state.exportBooks.filter((b) => String(b.id).startsWith(READO_PREFIX)).length;
  setText("dm-reado", reado ? `${num(reado)} Bücher aus Reado` : "Andere Lese-App");
  setText("dm-gdpr", state.gdpr ? `Bis ${state.gdpr.until ? formatDate(state.gdpr.until) : "?"}` : "Noch nicht eingelesen");
  setText("dm-profile", el("profile-name").value || "");
  setText("dm-sync", short(syncText()));
  setText("dm-backup", "Alles als eine Datei");
  setText("dm-store", "Buch-DNA, Pool, Orte … nur ansehen");
  setText("dm-about", `Version ${VERSION}`);
  wishes.renderList();
}

// "Über die App": version and when the engine last computed
function renderAbout() {
  setText("about-version", VERSION);
  const computed = engineState.current() && engineState.current().computed;
  setText("about-engine", computed
    ? `Rechenwerk zuletzt: ${formatDate(new Date(computed).toISOString().slice(0, 10))}, ${new Date(computed).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })} Uhr`
    : "Das Rechenwerk hat noch nicht gerechnet.");
}

export function syncText() {
  // storage full even after removing the copies (data/storage_room.js): changes stay unsaved
  if (notSaved().length) return "Gerätespeicher voll: Änderungen konnten nicht gespeichert und nicht gesendet werden. Lade die Seite neu; hilft das nicht, lösch die Website-Daten von captra im Browser (deine Daten liegen auf dem Server).";
  const status = sync.status();
  const pending = sync.pending();
  const last = sync.lastSync();
  const when = last ? new Date(last).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }) : "";
  const changes = `${pending} ${pending === 1 ? "Änderung geht" : "Änderungen gehen"}`;
  if (status === "login") return "Anmeldung abgelaufen. Lade die Seite neu, dann geht der Abgleich weiter.";
  if (status === "offline" || status === "error") {
    const prefix = status === "offline" ? "Offline" : "Server gerade nicht erreichbar";
    return pending ? `${prefix}: ${changes} raus, sobald es wieder geht.` : `${prefix}.`;
  }
  if (pending) return `${changes} gerade raus …`;
  return when ? `Mit deinen anderen Geräten abgeglichen um ${when} Uhr.` : "Noch nicht abgeglichen.";
}

const renderSync = () => setText("sync-status", syncText());

function renderLive() {
  el("goodreads-id").value = settings.goodreads_id;
  const data = live.saved();
  let text;
  if (!settings.goodreads_id) text = "Aus. Trag dein Profil ein, dann holt die App, was du gerade liest.";
  else if (data) text = `Zuletzt abgerufen ${live.fetchedText(data.fetched)}: ${data.items.length} ${data.items.length === 1 ? "Buch" : "Bücher"} gerade dran.`;
  else text = "Noch nicht abgerufen.";
  if (state.liveError) text += ` ${state.liveError}`;
  setText("live-status", text);
  // the "Updates" widget, which the server reads (ui/goodreads_updates.js)
  const check = settings.goodreads_id ? grUpdates.checkOf() : null;
  let updates = "";
  if (check && check.ok) updates = `Goodreads-Updates zuletzt ${live.fetchedText(check.checked)} gelesen, ${grUpdates.entriesOf().length} gemerkt.`;
  else if (check) updates = `Die Goodreads-Updates konnte der Server nicht lesen: ${check.error}`;
  setText("gr-updates-status", updates);
}

register("data", () => {
  renderSaved();
  renderGoodreadsFile();
  renderExports();
  renderGdpr();
  renderSync();
  renderLive();
  renderProfileCard();
  renderMenu();
  renderAbout();
  openSection(section, { direct });
});

