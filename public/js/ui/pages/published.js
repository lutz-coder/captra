// Page "Erschienen": when the books you read were first published.
//   world map: where the authors come from or where the books are set (at the very top,
//   with all countries in the list and the books without a country to fill in)
//   then: time line "how old was each book when you read it" (charts/age_timeline.js, since 4.9;
//   before a scatter chart publication year against read date, hard to use on the phone)
//   below: books per publication year, decade or century

import { formatDate } from "../../data/dates.js";
import { formatYear } from "../../stats/common.js";
import { KINDS, countryCounts } from "../../stats/places.js";
import { ageTimeline, ageWhenRead, publicationGroups, publicationTitles, splitOutliers } from "../../stats/publication.js";
import { ageTimeline as drawTimeline, eraLegend } from "../charts/age_timeline.js";
import { barChart } from "../charts/bars.js";
import { countryName, loadWorld, worldMapSvg } from "../charts/world_map.js";
import { el, esc, isPhone, on, setHtml, setText } from "../dom.js";
import * as places from "../places.js";
import { register, safely } from "../router.js";
import { filteredReadBooks, rangeNote, settings } from "../state.js";

const PUB_UNIT_NAMES = { year: "Jahr", decade: "Jahrzehnt", century: "Jahrhundert" };

register("published", () => {
  const books = filteredReadBooks();
  const [inChart, outliers] = settings.split_outliers ? splitOutliers(books) : [books.filter((b) => b.year !== null && b.year !== undefined), []];
  // the time line always shows every book (its age axis is compressed); the outliers only leave the bars
  safely("Zeitleiste", () => renderTimeline(books), el("pub-timeline"));
  safely("Erscheinungsjahre", () => renderGroups(inChart), el("chart-published"));
  safely("Weltkarte", () => renderMap(books), el("map-card"));
  setText("published-note", rangeNote());
  setHtml("published-outliers", outliers.length
    ? `<h3>Ältere Werke außerhalb der Diagramme</h3><ul>${outliers.map((b) => `<li data-book-info="${esc(b.id)}"><strong translate="no">${esc(b.title)}</strong> <span>${esc(b.author)} · ${formatYear(b.year)}${b.dateRead ? ` · gelesen ${formatDate(b.dateRead)}` : ""}</span></li>`).join("")}</ul>`
    : "");
});

let lastTimeline = null;   // redraw when the width changes (phone turned, window resized)

function renderTimeline(books) {
  const data = ageTimeline(books);
  el("published-empty").hidden = data.points.length > 0;
  const age = ageWhenRead(books);
  const chips = [];
  if (age) {
    chips.push(`<span class="at-chip"><b>${age.median}</b> Jahre alt im Median</span>`);
    chips.push(`<span class="at-chip"><b>${age.newShare} %</b> im ersten Jahr gelesen</span>`);
  }
  if (data.oldest) chips.push(`<span class="at-chip" data-book-info="${esc(data.oldest.id)}">Ältestes: <b translate="no">${esc(data.oldest.title)}</b> (${esc(data.oldest.publishedText)})</span>`);
  setHtml("pub-chips", chips.join(""));
  setHtml("pub-legend", eraLegend());
  setText("pub-scatter-sub", isPhone()
    ? "Nach unten: wann gelesen (Neuestes oben) · nach rechts: wie alt das Buch da war"
    : "Nach rechts: wann gelesen · nach oben: wie alt das Buch da war");
  const box = el("pub-timeline");
  lastTimeline = () => drawTimeline(box, data, new Map(books.map((b) => [b.id, b])));
  lastTimeline();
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
    ? "Geburtsland der Autor:innen (Wikidata, sonst KI)."
    : "Handlungsort (KI, bis zu zwei Länder pro Buch).");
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
  setHtml("map-missing-list", result.missing.map((b) => `<li data-book-info="${esc(b.id)}"><strong translate="no">${esc(b.title)}</strong> <span>${esc(b.author)}</span></li>`).join(""));
}

export function setup() {
  let width = 0;
  window.addEventListener("resize", () => {
    const box = el("pub-timeline");
    if (!box || !lastTimeline || !box.offsetParent || box.clientWidth === width) return;
    width = box.clientWidth;
    lastTimeline();
  });
  on("click", "#map-box [data-country], #map-top [data-country]", (event, item) => {
    picked = picked === item.dataset.country ? "" : item.dataset.country;
    drawMap(filteredReadBooks());
  });
  on("click", "#map-more", () => {
    showAll = !showAll;
    drawMap(filteredReadBooks());
  });
}
