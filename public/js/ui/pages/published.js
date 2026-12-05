// Page "Erschienen": when the books you read were first published.
//   world map: where the authors come from or where the books are set (at the very top,
//   with all countries in the list and the books without a country to fill in)
//   then: scatter chart publication year against read date (both axes even, charts/scatter.js)
//   below: books per publication year, decade or century

import { formatDate } from "../../data/dates.js";
import { formatYear } from "../../stats/common.js";
import { KINDS, countryCounts } from "../../stats/places.js";
import { ageWhenRead, publicationGroups, publicationTitles, publicationVsRead, scatterAxes, splitOutliers } from "../../stats/publication.js";
import { barChart } from "../charts/bars.js";
import { publicationScatter } from "../charts/scatter.js";
import { countryName, loadWorld, worldMapSvg } from "../charts/world_map.js";
import { el, esc, isPhone, on, setHtml, setText } from "../dom.js";
import * as places from "../places.js";
import { register, safely } from "../router.js";
import { filteredReadBooks, rangeNote, settings } from "../state.js";

const PUB_UNIT_NAMES = { year: "Jahr", decade: "Jahrzehnt", century: "Jahrhundert" };

register("published", () => {
  const books = filteredReadBooks();
  const [inChart, outliers] = settings.split_outliers ? splitOutliers(books) : [books.filter((b) => b.year !== null && b.year !== undefined), []];
  safely("Punktdiagramm", () => renderScatter(books, inChart), el("chart-pub-vs-read"));
  safely("Erscheinungsjahre", () => renderGroups(inChart), el("chart-published"));
  safely("Weltkarte", () => renderMap(books), el("map-card"));
  setText("published-note", rangeNote());
  setHtml("published-outliers", outliers.length
    ? `<h3>Ältere Werke außerhalb der Diagramme</h3><ul>${outliers.map((b) => `<li data-book-info="${esc(b.id)}"><strong>${esc(b.title)}</strong> <span>${esc(b.author)} · ${formatYear(b.year)}${b.dateRead ? ` · gelesen ${formatDate(b.dateRead)}` : ""}</span></li>`).join("")}</ul>`
    : "");
});

function renderScatter(all, inChart) {
  const points = publicationVsRead(inChart);
  const axes = scatterAxes(points);
  el("published-empty").hidden = points.length > 0;
  setText("pub-scatter-sub", isPhone()
    ? "Jeder Punkt ist ein Buch: waagerecht, wann es erschienen ist, senkrecht, wann du es gelesen hast. Je weiter rechts, desto neuer das Buch, je weiter unten, desto kürzer ist es her. Tippe auf einen Punkt für den Titel."
    : "Jeder Punkt ist ein Buch: waagerecht, wann du es gelesen hast, senkrecht, wann es erschienen ist. Je höher, desto neuer das Buch. Fahr über einen Punkt für den Titel.");
  // Tapping a point shows only the title, no book window
  if (axes) publicationScatter("chart-pub-vs-read", points, axes);
  const age = ageWhenRead(all);
  setText("age-summary", age ? `Im Mittel (Median) waren deine Bücher beim Lesen ${age.median} Jahre alt. ${age.newShare} % hast du höchstens ein Jahr nach Erscheinen gelesen.` : "");
}

function renderGroups(books) {
  const unit = settings.pub_unit in PUB_UNIT_NAMES ? settings.pub_unit : "decade";
  const groups = publicationGroups(books, unit);
  barChart("chart-published", groups.map(([g]) => g), groups.map(([, n]) => n), "Bücher",
    { details: publicationTitles(books, unit), pxPerBar: unit === "year" ? 14 : 30 });
  // shorter title, also at the top of the big view
  setText("published-title", `Aus welcher Zeit deine Bücher stammen · pro ${PUB_UNIT_NAMES[unit]}`);
}

// ============================================================
// World map
// ============================================================

let picked = "";        // angetipptes Land
let showAll = false;    // all countries in the list instead of only the first ten
const TOP = 10;

async function renderMap(books) {
  await loadWorld();
  drawMap(books);
  // look up missing countries in the background; the map fills up bit by bit
  places.load(books, () => { if (document.body.dataset.page === "published") drawMap(books); });
}

function drawMap(books) {
  const kind = settings.map_kind in KINDS ? settings.map_kind : "author";
  const result = countryCounts(books, places.known(), kind, settings.places);
  setHtml("map-box", worldMapSvg(result.countries));
  setText("map-sub", kind === "author"
    ? "Wo die Autorinnen und Autoren deiner Bücher geboren sind (laut Wikidata, sonst laut KI). Tippe auf ein Land für die Titel."
    : "In welchem Land deine Bücher spielen (laut KI, bis zu zwei Länder pro Buch). Bücher in erfundenen Welten fehlen. Tippe auf ein Land für die Titel.");
  // List: all countries, also those with only one book (first ten, then "alle anzeigen")
  const list = showAll ? result.countries : result.countries.slice(0, TOP);
  setHtml("map-top", list.map((c) => `<li data-country="${c.code}"${c.code === picked ? ' class="active"' : ""}><span>${esc(countryName(c.code))}</span><b>${c.count}</b></li>`).join(""));
  const more = el("map-more");
  more.hidden = result.countries.length <= TOP;
  more.textContent = showAll ? "weniger anzeigen" : `alle ${result.countries.length} Länder anzeigen`;
  const chosen = result.countries.find((c) => c.code === picked);
  setHtml("map-details", chosen
    ? `<strong>${esc(countryName(chosen.code))}: ${chosen.count} ${chosen.count === 1 ? "Buch" : "Bücher"}</strong><ul>${chosen.titles.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`
    : "");
  for (const path of document.querySelectorAll("#map-box path[data-country]")) path.classList.toggle("picked", path.dataset.country === picked);
  const notes = [`${result.countries.length} ${result.countries.length === 1 ? "Land" : "Länder"} aus ${result.withPlace} Büchern.`];
  if (result.withoutPlace) notes.push(`${result.withoutPlace} ohne Land${kind === "setting" ? " (erfundene Welt, kein echter Ort oder unbekannt)" : " (nicht gefunden)"}.`);
  if (result.notYet) notes.push(places.isLoading() ? `${result.notYet} werden gerade nachgeschlagen …` : `${result.notYet} noch nicht nachgeschlagen.`);
  setText("map-note", notes.join(" "));
  // the books without a country to fill in (tapping opens the book window)
  const missing = el("map-missing");
  missing.hidden = !result.missing.length;
  setText("map-missing-summary", `${result.missing.length} ${result.missing.length === 1 ? "Buch" : "Bücher"} ohne Land anzeigen`);
  setHtml("map-missing-list", result.missing.map((b) => `<li data-book-info="${esc(b.id)}"><strong>${esc(b.title)}</strong> <span>${esc(b.author)}</span></li>`).join(""));
}

export function setup() {
  on("click", "#map-box [data-country], #map-top [data-country]", (event, item) => {
    picked = picked === item.dataset.country ? "" : item.dataset.country;
    drawMap(filteredReadBooks());
  });
  on("click", "#map-more", () => {
    showAll = !showAll;
    drawMap(filteredReadBooks());
  });
}
