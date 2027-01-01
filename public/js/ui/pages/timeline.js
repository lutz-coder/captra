// Page "Verlauf": books/pages per period, pages per day, reading duration,
// the comparison book/audiobook, the comparison of languages and the gender of the authors.
// At the very bottom: "Deine Bücher einordnen".

import { shownTitle } from "../titles.js";
import { MONTHS, formatDate, monthOf, today, yearOf } from "../../data/dates.js";
import { formatCounts, formatOf, formatReport, relevantBooks } from "../../stats/formats.js";
import { LANGUAGES, languageCounts, languageOf, languageReport } from "../../stats/languages.js";
import { GENDERS, genderOf } from "../../stats/genders.js";
import * as genders from "../genders.js";
import { renderGenderCard, setup as setupGenderCard } from "./genders_card.js";
import { durations } from "../../stats/gdpr.js";
import { dailyPages, movingAverage, paceWindows } from "../../stats/pace.js";
import { cumulative, dailyTotals, readOverTime, splitOverTimeBy, titlesOverTime } from "../../stats/timeline.js";
import { barChart, stackedBarChart } from "../charts/bars.js";
import { booksAndPagesChart, dailyChart, splitTotalsChart } from "../charts/lines.js";
import { readYears } from "../../stats/common.js";
import { barsHtml, el, esc, num, on, setHtml, setText, show, stars } from "../dom.js";
import { pageHistogram } from "../../stats/shelf_stats.js";
import { renderHighlights } from "../highlights.js";
import { register, renderCurrentPage, safely } from "../router.js";
import { currentRange, filteredReadBooks, rangeNote, settings, state } from "../state.js";
import { DECIMAL, LANG, t } from "../../i18n.js";

// The pages "Buch & Hörbuch", "Sprachen" and "Geschlecht" (tiles on Entdecken) are views of this page.
// There the split is fixed. Verlauf itself always shows everything together (settings.by_format no longer counts).
function formatMode() {
  if (state.view === "formats") return "split";
  if (state.view === "language") return "language";
  if (state.view === "gender") return "gender";
  return "all";
}

// The parts of a split view: which group a book belongs to and [id, label, colour] per group
// (first colour follows books/pages, "open" last and only shown when there are any)
function splitSpec(mode, metric) {
  const first = metric === "pages" ? "--c-pages" : "--c-books";
  if (mode === "split") {
    return { groupOf: (b) => formatOf(b, settings.formats),
      groups: [["book", "gelesen", first], ["audio", "gehört", "--c-audio"], ["open", "noch offen", "--muted"]] };
  }
  if (mode === "language") {
    return { groupOf: (b) => languageOf(b, settings.languages, state.books),
      groups: [["de", LANGUAGES.de, first], ["en", LANGUAGES.en, "--c-en"], ["open", "nicht erkannt", "--muted"]] };
  }
  if (mode === "gender") {
    return { groupOf: (b) => genderOf(b, settings.author_genders, genders.known()),
      groups: [["w", GENDERS.w, "--c-pace"], ["m", GENDERS.m, "--c-en"], ["d", GENDERS.d, "--c-stars"],
        ["x", GENDERS.x, "--c-map"], ["open", "offen", "--muted"]],
      // for the sum in the heading ("120 von Frauen" instead of "120 Frau")
      totals: { w: "von Frauen", m: "von Männern", d: "von diversen Autor:innen", x: "von gemischten Teams", open: "offen" } };
  }
  return null;
}

// Groups that always show (book/audiobook and the languages: both; genders: only those with books)
function shownGroup(mode, id, total) {
  if (id === "open") return total > 0;
  return mode !== "gender" || total > 0;
}

// Verlauf always shows all books in the period; the split views are the pages "Buch & Hörbuch" and "Sprachen".
const timelineBooks = () => filteredReadBooks();

const METRIC_NAMES = { books: "Bücher", pages: "Seiten" };
const TIME_UNIT_NAMES = { month: "Monat", quarter: "Quartal", year: "Jahr" };
const PX_PER_BAR = { month: 18, quarter: 30, year: 40 };

register("timeline", () => {
  safely("Zeitraum", renderRangeButtons);
  safely("Verlauf", renderChart, el("chart-per-month"));
  safely("Lesetempo", renderPace, el("pace-card"));   // here (view "Tempo")
  safely("Seiten pro Tag", renderDaily, el("daily-card"));
  safely("Lesedauer", renderDurations, el("duration-card"));
  safely("Seitenzahlen", renderPageHistogram, el("page-hist-card"));
  safely("Gelesen und gehört", renderFormats, el("formats-card"));
  safely("Geschlecht", renderGender, el("gender-card"));
  safely("Highlights", () => {
    const [start, end] = currentRange();
    const past = Boolean(end && end < today());   // past period → no "Dieser Monat"
    renderHighlights("tl-highlights", timelineBooks(), past ? end : today(), { thisMonth: !past, period: Boolean(start) });
  }, el("tl-highlights"));
  safely("Einordnen", renderOpenCount);
});

// How many books are not sorted yet (card at the very bottom)
function renderOpenCount() {
  const books = relevantBooks(state.books);
  const format = formatCounts(books, settings.formats).open;
  const language = languageCounts(books, settings.languages, state.books).open;
  // separately: the format under "Buch & Hörbuch", the language under "Sprachen"
  setText("formats-open-count", format ? `Noch offen: ${num(format)} ohne Buch/Hörbuch.` : "Alles eingeordnet.");
  setText("language-open-count", language ? `Noch offen: ${num(language)} ohne erkannte Sprache.` : "Alles erkannt.");
}

function renderChart() {
  const books = timelineBooks();
  const metric = settings.metric in METRIC_NAMES ? settings.metric : "books";
  const unit = "month";   // always per month, wide charts are swiped
  const name = METRIC_NAMES[metric];
  const rows = readOverTime(books, metric, unit);
  const labels = rows.map(([label]) => label);
  const values = rows.map(([, value]) => value);
  const titles = titlesOverTime(books, unit);
  // Bars stand on the phone too; if there are too many, swipe sideways
  const color = metric === "pages" ? "--c-pages" : "--c-books";
  // tapping a bar also shows numbers: books, of those read/listened, pages
  const facts = monthFacts(books, unit, metric);
  const look = { details: titles, pxPerBar: PX_PER_BAR[unit], color, facts };
  const spec = splitSpec(formatMode(), metric);
  if (spec) {
    // the parts stacked (read/listened, German/English, the genders)
    const split = splitOverTimeBy(books, spec.groupOf, spec.groups.map(([id]) => id), metric, unit).map(([, counts]) => counts);
    const series = spec.groups
      .filter(([id]) => shownGroup(formatMode(), id, split.reduce((sum, c) => sum + c[id], 0)))
      .map(([id, label, groupColor]) => ({ name: label, values: split.map((c) => c[id]), color: groupColor }));
    stackedBarChart("chart-per-month", labels, series, name, look);
  } else {
    barChart("chart-per-month", labels, values, name, look);
  }
  // "Insgesamt" always shows books and pages together (two axes), whatever is chosen above
  const bookCounts = readOverTime(books, "books", unit).map(([, value]) => value);
  const pageCounts = readOverTime(books, "pages", unit).map(([, value]) => value);
  // State on every day instead of per month, without points. Tapping shows the month (books and state at the end of the month).
  // One point per week (and the last day), a smooth line in between instead of steps.
  // For a past period (e.g. 2025) the line ends at the end of the period, not today.
  const [, rangeEnd] = currentRange();
  const all = dailyTotals(books, rangeEnd && rangeEnd < today() ? rangeEnd : today());
  const keep = all.days.map((_, i) => i % 7 === 0 || i === all.days.length - 1);
  const daily = Object.fromEntries(Object.entries(all).map(([name, list]) => [name, list.filter((_, i) => keep[i])]));
  const bookTotals = cumulative(bookCounts);
  const pageTotals = cumulative(pageCounts);
  const monthLook = (i) => Math.min(i, labels.length - 1);
  const look2 = {
    months: daily.monthIndex.map((i) => labels[monthLook(i)]),
    details: daily.monthIndex.map((i) => titles[monthLook(i)] || []),
    facts: daily.monthIndex.map((i) => [["Bücher bis dahin", bookTotals[monthLook(i)]], ["Seiten bis dahin", pageTotals[monthLook(i)]]]),
    pxPerDay: (7 * PX_PER_BAR[unit]) / 30.4,
  };
  const mode = formatMode();
  if (spec) {
    // On the split views Insgesamt shows the parts against each other,
    // summed up, in books or pages (switch at the top). Otherwise it would only repeat Verlauf.
    const series = spec.groups.map(([id, label, color]) => ({ id, name: label, color, values: totalsOn(daily.days, books.filter((b) => spec.groupOf(b) === id), metric) }))
      .filter((sr) => shownGroup(mode, sr.id, sr.values.length ? sr.values[sr.values.length - 1] : 0));
    splitTotalsChart("chart-cumulative", daily.days, series, name, look2);
    const parts = series.filter((sr) => sr.values.length)
      .map((sr) => `${num(sr.values[sr.values.length - 1])} ${spec.totals ? spec.totals[sr.id] : sr.name}`)
      .map((part) => (spec.totals ? t(part) : part));   // each part on its own: the list varies with the groups
    setText("timeline-cumulative-title", `${name} insgesamt: ${parts.join(", ")}`);
  } else {
    booksAndPagesChart("chart-cumulative", daily.days, daily.books, daily.pages, look2);
  }
  setText("timeline-per-month-title", `${name} pro ${TIME_UNIT_NAMES[unit]}`);
  renderHero(rows, name);
  const sum = (list) => num(list.reduce((a, b) => a + b, 0));
  if (!spec) setText("timeline-cumulative-title", `Insgesamt: ${sum(bookCounts)} Bücher, ${sum(pageCounts)} Seiten`);
  setText("timeline-note", rangeNote());
  el("timeline-empty").hidden = rows.length > 0;
}

// At the top of the card as in Health: small heading, big number, period below.
// The current month does not count for the average (it is not over yet), unless it is the only one.
function renderHero(rows, name) {
  if (!rows.length) { setHtml("tl-hero", ""); return; }
  const now = today();
  const current = `${MONTHS[monthOf(now) - 1]} ${String(yearOf(now)).slice(2)}`;   // so beschriftet groupByTime
  const lastIsNow = rows.length > 1 && rows[rows.length - 1][0] === current;
  const full = lastIsNow ? rows.slice(0, -1) : rows;
  const total = rows.reduce((a, [, v]) => a + v, 0);
  const avg = full.reduce((a, [, v]) => a + v, 0) / full.length;
  const span = rows.length === 1 ? rows[0][0] : `${rows[0][0]} – ${rows[rows.length - 1][0]}`;
  setHtml("tl-hero", `<small>Durchschnitt pro Monat</small><b>${num(avg, avg < 10 ? 1 : 0)} <span>${name}</span></b>`
    + `<small>${esc(span)} · insgesamt ${num(total)}</small>`);
}

// Period as a switch as in Health (12 M · this year · last year · all). The choice at the top
// ("Zeitraum") stays and can do more (every year, custom period); both set the same (settings.range).
function renderRangeButtons() {
  const years = readYears(state.books);
  const year = Number(today().slice(0, 4));
  const choices = [["last12", "12 M"]];
  if (years.includes(year)) choices.push([String(year), String(year)]);
  if (years.includes(year - 1)) choices.push([String(year - 1), String(year - 1)]);
  // another year (chosen earlier) stays visible as a button of its own
  if (/^\d{4}$/.test(String(settings.range)) && !choices.some(([v]) => v === String(settings.range))) choices.push([String(settings.range), String(settings.range)]);
  choices.push(["all", "Alles"]);
  const buttons = choices.map(([value, label]) =>
    `<button type="button" data-setting="range" data-value="${value}"${String(settings.range) === value ? ' class="active"' : ""}>${label}</button>`);
  // instead of the choice "Zeitraum" (hidden on this page): custom period from/to
  buttons.push(`<button type="button" data-range-custom${settings.range === "custom" ? ' class="active"' : ""}>Eigener</button>`);
  setHtml("tl-range", buttons.join(""));
}

// "Eigener": the same as "Eigener Zeitraum …" in the choice (controls.js then sets from/to)
export function setup() {
  setupGenderCard();
  on("click", "[data-range-custom]", () => {
    el("range-select").value = "custom";
    el("range-select").dispatchEvent(new Event("change", { bubbles: true }));
  });
}

// State on each of these days (books or pages), only for the books passed in
function totalsOn(days, books, metric) {
  const dated = books.filter((b) => b.dateRead).sort((a, b) => (a.dateRead < b.dateRead ? -1 : 1));
  let i = 0;
  let sum = 0;
  return days.map((day) => {
    while (i < dated.length && dated[i].dateRead <= day) sum += metric === "pages" ? dated[i++].pages || 0 : (i++, 1);
    return sum;
  });
}

// Numbers per month for the sheet after tapping, e.g. [["gelesen", 9], ["gehört", 3], ["Seiten", 3400]],
// matching the view. Buch & Hörbuch: read/listened, Sprachen: German/English,
// general Verlauf: only pages (the number of books is already in the heading).
// When "Seiten" is chosen, the parts (read/listened or German/English) show pages instead of books
function monthFacts(books, unit, metric = "books") {
  const mode = formatMode();
  const per = metric === "pages" ? "pages" : "books";
  const pages = readOverTime(books, "pages", unit);
  const spec = splitSpec(mode, per);
  const parts = spec
    ? splitOverTimeBy(books, spec.groupOf, spec.groups.map(([id]) => id), per, unit)
      .map(([, c]) => spec.groups.map(([id, label]) => [id, label, c[id]]))
    : null;
  return pages.map(([, p], i) => {
    // book/audiobook and languages: both parts always; genders and "offen" only if there are any
    const list = parts ? parts[i].filter(([id, , n]) => n || (mode !== "gender" && id !== "open")).map(([, label, n]) => [label, n]) : [];
    list.push([parts && per === "pages" ? "Seiten insgesamt" : "Seiten", p]);
    return list;
  });
}

// Reading pace table: pages per day, books per month, days per book for several time windows
function renderPace() {
  const windows = paceWindows(state.books, today());
  show("pace-card", windows.length > 0);
  const rows = windows.map((w) => `<tr><th>${esc(w.label)}</th><td><strong>${num(w.pagesPerDay)}</strong></td><td>${num(w.booksPerMonth, 1)}</td><td>${num(w.daysPerBook, 1)}</td></tr>`).join("");
  setHtml("pace-table", `<thead><tr><th></th><th>Seiten pro Tag</th><th>Bücher pro Monat</th><th>Tage pro Buch</th></tr></thead><tbody>${rows}</tbody>`);
}

// Pages per day: every book spread over its reading days, plus the 7-day average
function renderDaily() {
  const [start, end] = currentRange();
  const now = today();
  const rows = dailyPages(timelineBooks(), start, end && end < now ? end : end ? now : null, shownTitle);
  show("daily-card", rows.length > 0);
  if (!rows.length) return;
  const values = rows.map((r) => r.pages);
  const average = movingAverage(values);
  const labels = rows.map((r) => (LANG === "en"
    ? `${Number(r.date.slice(8, 10))} ${MONTHS[Number(r.date.slice(5, 7)) - 1]} ${r.date.slice(2, 4)}`
    : `${r.date.slice(8, 10)}.${r.date.slice(5, 7)}.${r.date.slice(2, 4)}`));
  dailyChart("chart-daily", labels, values.map(Math.round), average.map(Math.round), rows.map((r) => r.titles));
  const best = rows.reduce((a, b) => (b.pages > a.pages ? b : a));
  const total = values.reduce((a, b) => a + b, 0);
  const active = values.filter((v) => v > 0).length;
  setText("daily-facts", `Im Schnitt ${num(total / rows.length)} Seiten pro Tag, an Lesetagen ${num(total / Math.max(1, active))}. Stärkster Tag: ${formatDate(best.date)} mit etwa ${num(best.pages)} Seiten.`);
}

const daysWord = (days) => (Math.round(days) === 1 ? "1 Tag" : `${num(Math.round(days))} Tage`);

// Reading duration per book (only with a start date, so with a data copy or seen on the live shelf)
function renderDurations() {
  const d = durations(timelineBooks(), settings.formats);
  show("duration-card", Boolean(d));
  if (!d) return;
  barChart("chart-duration", d.buckets.map((b) => b.label), d.buckets.map((b) => b.count), "Bücher",
    { details: d.buckets.map((b) => b.titles), pxPerBar: 0, color: "--c-pace" });
  const [longDays, longest] = d.longest;
  const parts = [`Meist brauchst du ${daysWord(d.median)} für ein Buch (Median), im Schnitt ${num(d.average, 1)} Tage.`];
  if (d.oneDay) parts.push(`${d.oneDay} ${d.oneDay === 1 ? "Buch" : "Bücher"} hast du an einem einzigen Tag gelesen.`);
  if (d.fastestPages) parts.push(`Die meisten Seiten pro Tag (ohne Hörbücher): „${shownTitle(d.fastestPages[1])}“ mit ${num(d.fastestPages[0])} Seiten pro Tag.`);
  parts.push(`Am längsten lag „${shownTitle(longest)}“ bei dir: ${daysWord(longDays)}.`);
  setText("duration-facts", parts.join(" "));
}

// Comparison book/audiobook or German/English in the chosen period,
// only with the matching switch. Both use the same card.
function renderFormats() {
  const mode = formatMode();
  el("formats-card").dataset.kind = mode;   // English has its own colour (css/discover.css)
  show("formats-card", mode === "split" || mode === "language");
  if (mode === "split") renderFormatReport();
  else if (mode === "language") renderLanguageReport();
}

// View "Geschlecht": look up the authors of all read books once (Wikidata), then the card
function renderGender() {
  const shown = formatMode() === "gender";
  show("gender-card", shown);
  if (!shown) return;
  genders.load(relevantBooks(state.books), () => {
    if (state.page === "timeline" && formatMode() === "gender") renderCurrentPage();
  });
  renderGenderCard(filteredReadBooks(), settings.author_genders, genders.known(), { loading: genders.isLoading() });
}

const cell = (value, fmt = num) => (value !== null && value !== undefined ? fmt(value) : "–");

// Bars at the top, text below, comparison table: the same for both comparisons
function fillCompare({ title, left, right, leftShare, total, totalWord, a, b, facts }) {
  setText("fs-title", title);
  el("fs-split-book").style.width = `${leftShare}%`;
  el("fs-split-audio").style.width = `${100 - leftShare}%`;
  setHtml("fs-split-text", `<span class="fs-b">${leftShare} % ${left}</span><span class="fs-a">${100 - leftShare} % ${right}</span><span class="muted">von ${num(total)} ${totalWord}</span>`);
  const rows = [
    ["Bücher", cell(a.count), cell(b.count)],
    ["Seiten", cell(a.pages), cell(b.pages)],
    ["Ø Seiten", cell(a.pagesAvg), cell(b.pagesAvg)],
    ["Ø Sterne", cell(a.ratingAvg, stars), cell(b.ratingAvg, stars)],
  ];
  setHtml("fs-compare", `<thead><tr><th></th><th>${left}</th><th>${right}</th></tr></thead><tbody>${rows.map(([l, x, y]) => `<tr><th>${l}</th><td>${x}</td><td>${y}</td></tr>`).join("")}</tbody>`);
  setHtml("fs-facts", facts.map((f) => `<li>${f}</li>`).join(""));
}

function renderFormatReport() {
  const report = formatReport(filteredReadBooks(), settings.formats);
  show("fs-empty", !report);
  show("fs-content", Boolean(report));
  setText("fs-title", "Gelesen und gehört");
  setText("fs-empty", "Noch nichts sortiert.");
  if (!report) return;
  const { book: b, audio: a } = report;
  const facts = [];
  if (a.ratingAvg && b.ratingAvg) {
    const diff = a.ratingAvg - b.ratingAvg;
    facts.push(Math.abs(diff) < 0.1 ? "Ob gelesen oder gehört: Du bewertest beides gleich."
      : `Hörbücher bewertest du im Schnitt ${num(Math.abs(diff), 1)} Sterne ${diff > 0 ? "besser" : "schlechter"} als gelesene Bücher.`);
  }
  const top = report.topAudioAuthors.filter(([, n]) => n >= 2);
  if (top.length) facts.push(`Am meisten gehört: ${top.map(([name, n]) => `${esc(name)} (${n})`).join(", ")}.`);
  if (report.bestAudio) facts.push(`Dein Lieblingshörbuch: <strong translate="no">${esc(shownTitle(report.bestAudio))}</strong> von ${esc(report.bestAudio.author)}.`);
  fillCompare({ title: "Gelesen und gehört", left: "gelesen", right: "gehört", leftShare: 100 - report.audioShare,
    total: report.total, totalWord: "sortierten Büchern", a: b, b: a, facts });
}

function renderLanguageReport() {
  const report = languageReport(filteredReadBooks(), settings.languages, state.books);
  show("fs-empty", !report);
  show("fs-content", Boolean(report));
  setText("fs-title", "Deutsch und Englisch");
  setText("fs-empty", "Im gewählten Zeitraum hat die App bei keinem Buch die Sprache erkannt.");
  if (!report) return;
  const { de, en } = report;
  const facts = [];
  if (de.ratingAvg && en.ratingAvg) {
    const diff = en.ratingAvg - de.ratingAvg;
    facts.push(Math.abs(diff) < 0.1 ? "Ob Deutsch oder Englisch: Du bewertest beides gleich."
      : `Englische Bücher bewertest du im Schnitt ${num(Math.abs(diff), 1)} Sterne ${diff > 0 ? "besser" : "schlechter"} als deutsche.`);
  }
  const top = report.topEnglishAuthors.filter(([, n]) => n >= 2);
  if (top.length) facts.push(`Am meisten auf Englisch: ${top.map(([name, n]) => `${esc(name)} (${n})`).join(", ")}.`);
  if (report.bestEnglish) facts.push(`Dein liebstes englisches Buch: <strong translate="no">${esc(shownTitle(report.bestEnglish))}</strong> von ${esc(report.bestEnglish.author)}.`);
  fillCompare({ title: "Deutsch und Englisch", left: "Deutsch", right: "Englisch", leftShare: 100 - report.englishShare,
    total: report.total, totalWord: "Büchern mit erkannter Sprache", a: de, b: en, facts });
}

// how thick your books are (stats/shelf_stats.js), in the chosen period
function renderPageHistogram() {
  const bins = pageHistogram(timelineBooks());
  setHtml("page-hist", barsHtml(bins.map((b) => ({ label: `${b.label} Seiten`, value: b.books, shown: String(b.books),
    detail: b.stars !== null ? `deine Sterne ⌀ ${b.stars.toFixed(1).replace(".", DECIMAL)}` : "" })), "--c-pace"));
}
