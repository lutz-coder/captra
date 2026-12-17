// Einstellungen → Gespeicherte Buchdaten. Shows what the app stored about books in the database (D1).
// Read only. Data comes from /api/book_store (functions/api/book_store.js, server/book_store.js).

import { AXES, TAG_NAMES } from "../stats/dna.js";
import { el, esc, num, on, setHtml, setText } from "./dom.js";
import { LOCALE, t } from "../i18n.js";

// Names for the choice (order = order of the buttons)
const TABLE_NAMES = {
  book_dna: "Buch-DNA",
  rec_pool: "Bücherpool",
  hardcover_books: "Hardcover",
  book_places: "Orte",
  author_countries: "Autor:innen-Länder",
  author_genders: "Autor:innen-Geschlecht",
  book_texts: "Klappentexte",
  book_lookup: "Seitenzahlen",
  book_facts: "Originaltitel, Erstausgabe und Reihen",
  covers: "Cover",
};

// Spaltennamen auf Deutsch
const COLUMN_NAMES = {
  key: "Schlüssel", id: "Buch-Id", dna: "DNA", data: "Daten", title: "Titel", author: "Autor:in", year: "Jahr",
  pages: "Seiten", langs: "Sprachen", source: "Woher", added: "Dazugekommen", checked: "Zuletzt geprüft",
  author_country: "Herkunft", series: "Reihe", n: "Band", original: "Originaltitel", setting: "Handlungsort", country: "Land", gender: "Geschlecht", text: "Text", url: "Adresse",
};

let counts = null;      // {book_dna: {count, about}, …}
let table = "book_dna";
let query = "";
let rows = [];
let total = 0;
let loading = false;

const dateText = (ms) => (ms ? new Date(Number(ms)).toLocaleDateString(LOCALE) : "–");

// Make a value readable. DNA becomes "schwer 4 · Tempo 2 …" plus tags, themes, when it is set, who tells it
// and the original language (second round, engine/python/themes.py).
function valueHtml(column, value) {
  if (column === "checked" || column === "added") return esc(dateText(value));
  if (column === "dna") {
    let dna;
    try { dna = JSON.parse(value); } catch { return esc(value); }
    if (!dna || !dna.known) return "<i>KI kannte das Buch nicht sicher</i>";
    const axes = (dna.axes || []).map((v, i) => `${esc(AXES[i] ? AXES[i][3] : i)} ${esc(v)}`).join(" · ");
    const tags = (dna.tags || []).map((t) => esc(TAG_NAMES[t] || t)).join(", ");
    const more = [
      dna.themes && dna.themes.length ? `Themen: ${dna.themes.map((x) => esc(t(x))).join(", ")}` : "",
      dna.era ? `spielt: ${esc(dna.era)}` : "",
      dna.pov ? `erzählt: ${esc(dna.pov)}` : "",
      dna.lang ? `Originalsprache: ${esc(dna.lang)}` : "",
    ].filter(Boolean).join(" · ");
    const note = dna.from_description ? "<br><i>nur aus der Inhaltsangabe</i>" : "";
    return `${axes}${tags ? `<br>${tags}` : ""}${more ? `<br>${more}` : ""}${note}`;
  }
  if (column === "data") {
    if (value === "null") return "<i>bei Hardcover nicht gefunden</i>";
    let data;
    try { data = JSON.parse(value); } catch { return esc(value); }
    return Object.entries(data || {}).map(([k, v]) => `${esc(k)} ${esc(v)}`).join(" · ");
  }
  if (column === "text" && String(value).length > 160) {
    return `<details><summary>${esc(String(value).slice(0, 160))} …</summary>${esc(value)}</details>`;
  }
  if (value === "" || value === null || value === undefined) return "–";
  return esc(value);
}

function rowHtml(columns, row) {
  const [first, ...rest] = columns;
  const lines = rest.map((c) => `<span class="store-field"><small>${esc(COLUMN_NAMES[c] || c)}</small> ${valueHtml(c, row[c])}</span>`).join("");
  return `<li><b>${esc(row[first])}</b>${lines}</li>`;
}

function draw() {
  const buttons = Object.entries(TABLE_NAMES).map(([name, label]) => {
    const n = counts && counts[name] ? ` <span>${num(counts[name].count)}</span>` : "";
    return `<button class="pill${name === table ? " active" : ""}" data-store-table="${name}">${esc(label)}${n}</button>`;
  }).join("");
  setHtml("store-tables", buttons);
  const about = counts && counts[table] ? counts[table].about : "";
  setText("store-about", `${about}${about ? ". " : ""}${query ? `${num(total)} Treffer` : `${num(total)} Einträge`}.`);
  const columns = rows.columns || [];
  setHtml("store-rows", rows.length ? rows.map((r) => rowHtml(columns, r)).join("") : `<li class="note">${loading ? "Lädt …" : "Nichts gespeichert."}</li>`);
  el("store-more").hidden = loading || rows.length >= total;
}

async function fetchJson(params) {
  const response = await fetch(`/api/book_store?${new URLSearchParams(params)}`, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Fehler ${response.status}`);
  return data;
}

// Load the first page (anew); more = true appends the next page
async function load(more = false) {
  loading = true;
  if (!more) { rows = []; total = 0; }
  draw();
  try {
    const page = await fetchJson({ table, q: query, offset: more ? rows.length : 0 });
    const next = more ? rows.concat(page.rows) : page.rows;
    next.columns = page.columns;
    rows = next;
    total = page.total;
    setText("store-status", "");
  } catch (error) {
    setText("store-status", `Konnte die Daten nicht laden: ${error.message}`);
  }
  loading = false;
  draw();
}

// Called when the area opens
export async function open() {
  if (!counts) {
    try {
      counts = (await fetchJson({})).tables;
    } catch (error) {
      setText("store-status", `Konnte die Daten nicht laden: ${error.message}`);
    }
  }
  await load();
}

export function setup() {
  on("click", "[data-store-table]", (event, button) => {
    table = button.dataset.storeTable;
    load();
  });
  on("click", "#store-more", () => load(true));
  let timer = 0;
  on("input", "#store-search", (event) => {
    clearTimeout(timer);
    timer = setTimeout(() => { query = event.target.value; load(); }, 300);   // search only when typing pauses briefly
  });
}
