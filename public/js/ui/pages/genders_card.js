// Card "Wer deine Bücher schreibt" on the view "Geschlecht" (Entdecken → Geschlecht, a view of Verlauf):
// share of books by women, men, diverse authors and mixed author groups, a comparison table and a few sentences.
// Calculation in stats/genders.js, the genders come from Wikidata (ui/genders.js) or the book window.

import { GENDERS, GENDER_KEYS, genderReport } from "../../stats/genders.js";
import { esc, num, setHtml, show, stars } from "../dom.js";

// plural words for the sentences
const GROUP_WORDS = { w: "Frauen", m: "Männern", d: "diversen Autor:innen", x: "gemischten Autor:innen-Teams" };
const COLORS = { w: "--c-pace", m: "--c-en", d: "--c-stars", x: "--c-map" };

const cell = (value, fmt = num) => (value !== null && value !== undefined ? fmt(value) : "–");

export function renderGenderCard(books, own, known, { loading = false } = {}) {
  const report = genderReport(books, own, known);
  show("gs-empty", !report);
  show("gs-content", Boolean(report));
  const openNote = (count) => (loading ? "Die Autor:innen werden gerade bei Wikidata nachgeschlagen …"
    : count ? `${num(count)} ${count === 1 ? "Buch ist" : "Bücher sind"} noch offen (bei Wikidata nicht gefunden). Im Buch-Fenster unter „Details bearbeiten“ kannst du es selbst festlegen.` : "");
  if (!report) {
    setHtml("gs-empty", esc(loading ? openNote(0) : "Im gewählten Zeitraum ist bei keinem Buch das Geschlecht bekannt."));
    return;
  }
  const keys = GENDER_KEYS.filter((g) => report.groups[g].count);
  setHtml("gs-split", keys.map((g) => `<i style="width: ${report.shares[g]}%; background: var(${COLORS[g]})"></i>`).join(""));
  setHtml("gs-split-text", keys.map((g) => `<span style="--dot: var(${COLORS[g]})">${report.shares[g]} % ${GENDERS[g]}</span>`).join("")
    + `<span class="muted">von ${num(report.total)} Büchern</span>`);
  const head = `<thead><tr><th></th>${keys.map((g) => `<th>${GENDERS[g]}</th>`).join("")}</tr></thead>`;
  const row = (label, field, fmt) => `<tr><th>${label}</th>${keys.map((g) => `<td>${cell(report.groups[g][field], fmt)}</td>`).join("")}</tr>`;
  setHtml("gs-compare", `${head}<tbody>${row("Bücher", "count")}${row("Seiten", "pages")}${row("Ø Seiten", "pagesAvg")}${row("Ø Sterne", "ratingAvg", stars)}</tbody>`);
  setHtml("gs-facts", facts(report).map((f) => `<li>${f}</li>`).join(""));
  setHtml("gs-open", esc(openNote(report.open)));
}

function facts(report) {
  const list = [];
  const { w, m } = report.groups;
  if (w.ratingAvg && m.ratingAvg && w.count >= 3 && m.count >= 3) {
    const diff = w.ratingAvg - m.ratingAvg;
    list.push(Math.abs(diff) < 0.1 ? "Bücher von Frauen und von Männern bewertest du im Schnitt gleich."
      : `Bücher von ${GROUP_WORDS[diff > 0 ? "w" : "m"]} bewertest du im Schnitt ${num(Math.abs(diff), 1)} Sterne besser.`);
  }
  for (const g of GENDER_KEYS) {
    const top = report.topAuthors[g].filter(([, n]) => n >= 2);
    if (top.length) list.push(`Am meisten von ${GROUP_WORDS[g]}: ${top.map(([name, n]) => `${esc(name)} (${n})`).join(", ")}.`);
  }
  return list;
}
