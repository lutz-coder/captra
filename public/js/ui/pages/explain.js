// "Wie wird das berechnet?": the formulas with your numbers, as short tables (year forecast, "Gerade lese ich",
// Vorschläge). How the calculations were chosen and tested stands in the check report (engine/README.md), not here.
import { GROUP_LABELS } from "../../stats/reading_forecast.js";
import { esc, num } from "../dom.js";
import { shownTitle } from "../titles.js";

const percent = (share) => `${Math.round(share * 100)} %`;
const table = (rows, head = "") => `<div class="table-wrap"><table class="explain-table">${head ? `<thead>${head}</thead>` : ""}<tbody>${rows.join("")}</tbody></table></div>`;
const formula = ([name, text]) => `<tr><th>${name}</th><td>${text}</td></tr>`;
const range = (low, high, unit, share) => `<span>${low}–${high}${unit}</span>${share ? ` <span>(trifft in ${percent(share)} der Tests)</span>` : ""}`;

// chance as a percent, never "0 %" or "100 %" when it is only very unlikely or very likely
const chanceText = (p) => (p < 0.01 ? "unter 1 %" : p > 0.99 ? "über 99 %" : `etwa ${Math.round(p * 100)} %`);

// fc: stats/forecast.js yearForecast, with the engine's simulated year ends in fc.mc; goal: year goal (0 = none)
export function explainYear(fc, goal = 0) {
  const simulated = fc.mc && !fc.mc.keepApp;
  const byPace = simulated ? fc.mc.paceTotal : fc.total;
  const rows = [
    ["Tempo", fc.fallback ? `${num(fc.historyBooks)} ${fc.historyBooks === 1 ? "Buch" : "Bücher"} ÷ ${num(fc.historyDays)} Tage = ${num(fc.rate, 2)} Bücher/Tag`
      : `<span>${num(fc.rate, 2)} Bücher/Tag</span> <span>(neuere Tage zählen mehr)</span>`],
    [byPace === fc.total ? "Prognose" : "Nur mit dem Tempo", `${num(fc.done)} + ${num(fc.daysLeft)} × ${num(fc.rate, 2)} ≈ <strong>${num(byPace)}</strong>`],
  ];
  if (byPace !== fc.total) rows.push(["Prognose", `<strong>${num(fc.total)}</strong> <span>= Mitte aus 4000 durchgespielten Jahresenden</span>`]);
  if (fc.low !== null) rows.push(["Spanne", range(fc.low, fc.high, "", simulated ? fc.mc.coverage : 0.8)]);
  if (fc.mc && fc.mc.chance !== null && fc.done < goal) rows.push(["Ziel erreicht", `in <strong>${chanceText(fc.mc.chance)}</strong> der Jahresenden`]);
  return table(rows.map(formula));
}

const SOURCES = {
  own: (p) => `${num(p.pages)} Seiten ÷ ${num(p.effDays, 1)} Lesetage`,
  book: () => "Tempo deiner Bücher (zu wenige eigene)",
  audio: () => "Tempo deiner Hörbücher (zu wenige eigene)",
  year: () => "Seiten-Ø dieses Jahres (zu wenige beendet)",
};

// rf: stats/reading_forecast.js, items: the open books in the order shown
export function explainReading(rf, items) {
  const rows = [];
  for (const [group, p] of Object.entries(rf.paces)) {
    if (!p || !(p.open || p.source === "own")) continue;
    rows.push([GROUP_LABELS[group], `<strong>${num(p.pace)} Seiten/Tag</strong> = <span>${(SOURCES[p.source] || SOURCES.year)(p)}</span>`]);
    rows.push(["Spanne", range(num(p.rangeLow), num(p.rangeHigh), " Seiten/Tag", p.mc && !p.mc.keepApp ? p.mc.coverage : null)]);
  }
  rows.push(["Erwartet", "letzter Eintrag + Tempo × Lesetage danach"], ["Parallel", "offene Bücher teilen sich das Tempo"]);
  const books = items.filter((i) => i.remaining !== null).map((i) => `<tr><th translate="no">${esc(shownTitle(i.book))}</th>`
    + `<td>${i.started ? num(i.read) : "–"}</td><td>${num(i.remaining)}</td><td>${i.daysLeft === null || i.overdue ? "–" : num(i.daysLeft)}</td></tr>`);
  return table(rows.map(formula)) + (books.length ? table(books, "<tr><th>Seiten</th><td>erwartet</td><td>offen</td><td>Tage</td></tr>") : "");
}

// n: stats/rec_formulas.js formulaNumbers
export function explainSuggestions(n) {
  if (!n) return "<p>Die Zahlen kommen mit dem nächsten Rechenlauf.</p>";
  const rows = [["Sterne-Schätzung", n.estimate], ["Knöpfe", "−0,5 ★ nah an „Nicht für mich“, +0,2 ★ nah an „Will ich lesen“"]].filter(([, text]) => text);
  const lanes = n.lanes.map((w) => `<tr><th>${esc(w.name)}</th><td>${esc(w.rule)}</td><td>${w.factor}</td></tr>`);
  return table(rows.map(formula)) + (lanes.length ? table(lanes, "<tr><th>Weg</th><td>Regel</td><td>Faktor</td></tr>") : "")
    + "<p>Faktor = Treffer des Wegs ÷ Treffer zufälliger Bücher, an deinen gelesenen Büchern gemessen.</p>"
    + (n.lanes.some((w) => w.others) ? "<p>* Wert der anderen Profile, bei dir noch nicht messbar.</p>" : "");
}
