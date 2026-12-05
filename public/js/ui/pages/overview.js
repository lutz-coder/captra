// Page "Übersicht": metrics, books per month, reading goal with forecast, what you are reading,
// reading pace and numbers about your library.
//
// ui/forecasts.js computes the two forecasts. Only their texts are here, including the
// expandable explanations "Wie wird das berechnet?" with your real numbers.

import { isRead, shortTitle } from "../../data/books.js";
import { MONTHS, addDays, dayNumber, formatDate, monthOf, today, yearOf } from "../../data/dates.js";
import { NOT_READ_AGAIN, estimateRereadDates, undatedRereads } from "../../stats/corrections.js";
import { RANGE, monthForecast } from "../../stats/forecast.js";
import { heardInYear } from "../../stats/formats.js";
import { goalChartSeries, goalProgress } from "../../stats/goal.js";
import { isNew } from "../../stats/live_shelf.js";
import { booksPerMonth, libraryFacts, newestEntry, recentlyRead, shelfCounts, yearNumbers } from "../../stats/overview.js";
import { compareProgress, compareText, entriesFor } from "../../stats/own_progress.js";
import { GROUP_LABELS, MAX_DAYS, NEARLY_DONE, SAMPLE_BOOKS } from "../../stats/reading_forecast.js";
import { apply as applyGdpr } from "../../stats/gdpr.js";
import { rebuild } from "../book_data.js";
import { goalChart } from "../charts/lines.js";
import { monthBars } from "../charts/months.js";
import { cover } from "../covers.js";
import { daysText, el, esc, num, on, setHtml, setText, show, starIcons, stars } from "../dom.js";
import { buildRangeOptions } from "../controls.js";
import { currentBooks, readingNow, yearForecast } from "../forecasts.js";
import { fetchedText, merged, saved as savedLive } from "../live.js";
import { renderHighlights } from "../highlights.js";
import { register, renderCurrentPage, safely } from "../router.js";
import { openSheet, sheetList } from "../sheet.js";
import { saveSettings, settings, state } from "../state.js";

let chosenMonth = 0;   // chosen month in the month chart (0 = current)
const SHOWN_READING = 3;   // this many books show under "Gerade lese ich", the rest via "alle anzeigen"

const word = (n, one, many) => (n === 1 ? one : many);

// a goal from last year does not automatically carry on
export function currentGoal(day = today()) {
  return Number(settings.goal_year) === yearOf(day) ? Number(settings.goal) || 0 : 0;
}

function shortDay(date, now = today()) {
  const [y, m, d] = date.split("-").map(Number);
  return `${d}.${m}.${y === yearOf(now) ? "" : y}`;
}

// ============================================================
// Bedienung
// ============================================================

export function setup() {
  // Click on a month bar: this month turns strong blue, and a sheet shows the bars
  // big with the month's books below. In the sheet you can tap more months.
  on("click", "#chart-overview-months-box [data-month], #month-sheet [data-month]", (event, target) => {
    chosenMonth = Number(target.dataset.month);
    renderMonths(today());
    monthSheet(today());
  });

  on("change", "#goal-input", (event) => {
    settings.goal = Math.max(0, Math.round(Number(event.target.value) || 0));
    settings.goal_year = yearOf(today());
    saveSettings();
    renderCurrentPage();
  });

  // tick off a reread ("stimmt so") or show all again
  on("click", "[data-reread-done]", (event, button) => {
    settings.reread_done = { ...(settings.reread_done || {}), [button.dataset.rereadDone]: true };
    saveSettings();
    renderCurrentPage();
  });
  on("click", "#reread-reset", () => {
    settings.reread_done = {};
    saveSettings();
    renderCurrentPage();
  });

  // A month was chosen for a reread (the <select> in the list)
  on("change", "#reread-list select", (event, select) => {
    const id = select.dataset.bookId;
    if (select.value) settings.read_dates[id] = select.value;
    else delete settings.read_dates[id];
    saveSettings();
    rebuild();
    buildRangeOptions();   // a new reading year may have been added
    renderCurrentPage();
  });
}

// ============================================================
// Zeichnen
// ============================================================

register("overview", () => {
  const day = today();
  const page = el("page-overview");
  safely("Datenstand", () => renderDataStatus(day), el("data-status"));
  safely("Leseziel-Ring", () => renderGoalRing(day), el("goal-ring-card"));
  safely("Kennzahlen", () => renderKpis(day), page.querySelector(".kpis"));
  safely("Monate", () => renderMonths(day), page.querySelector(".ov-months"));
  safely("Gerade lese ich", () => renderReadingNow(), el("reading-card"));
  safely("Zuletzt gelesen", () => renderRecent(), el("recent-card"));
  safely("Highlights", () => renderHighlights("ov-highlights", state.books, day), el("ov-highlights"));
  safely("Leseziel", () => renderGoal(day), page.querySelector(".card.goal"));
  safely("Wiederholungen", () => renderRereads(day), el("reread-box"));
  safely("Kacheln", () => renderTiles(), page.querySelector(".tiles"));
});

// Data state at the top left, honestly: the numbers come from three sources of different age.
function renderDataStatus(day) {
  const newest = newestEntry(state.exportBooks);
  const short = [];
  const rows = [];
  if (newest) {
    short.push(`Export bis ${shortDay(newest, day)}`);
    const imported = state.exportAt ? formatDate(new Date(state.exportAt).toISOString().slice(0, 10)) : "";
    rows.push([dayNumber(day) - dayNumber(newest) > 7 ? "stale" : "",
      `<b>Export</b>: neuester Eintrag vom ${formatDate(newest)}${imported ? `, eingelesen am ${imported}` : ""}. Sterne, Seiten und Rezensionen kommen nur von hier.`]);
  }
  const live = settings.goodreads_id ? savedLive() : null;
  if (live) {
    const when = fetchedText(live.fetched);
    short.push(`live ${when.replace("heute ", "")}`);
    rows.push(["", `<b>Goodreads live</b>: zuletzt gefragt ${esc(when)}. „Gerade lese ich“ und neu beendete Bücher. Goodreads selbst zeigt Änderungen manchmal erst nach ein paar Stunden.`]);
  } else {
    rows.push(["stale", "<b>Goodreads live</b>: aus. Unter „Einstellungen“ dein Profil eintragen."]);
  }
  // the data copy is not shown here, only in Einstellungen
  if (state.booksError) rows.unshift(["stale", esc(state.booksError)]);
  setText("today-label", short.join(" · ") || `Stand ${formatDate(day)}`);
  setHtml("data-status-list", rows.map(([css, text]) => `<li class="${css}">${text}</li>`).join(""));
}

function planText(g) {
  if (g.reached) return "Ziel erreicht";
  if (g.ahead > 0) return `${g.ahead} vor Plan`;
  if (g.ahead < 0) return `${-g.ahead} hinter Plan`;
  return "im Plan";
}

// Row of metrics: books (big, with plan status), pages, pages per day, Ø rating
function renderKpis(day) {
  const year = yearOf(day);
  const y = yearNumbers(state.books, year, day);
  setText("kpi-books", num(y.books));
  setText("kpi-pages", num(y.pages));
  setText("kpi-ppd", num(y.pagesPerDay));
  setText("kpi-rating", y.ratingAvg ? num(y.ratingAvg, 1) : "–");
  const heard = heardInYear(state.books, settings.formats, year);
  const heardText = heard ? ` · davon ${num(heard)} gehört` : "";
  const goal = currentGoal(day);
  const status = el("kpi-status");
  if (goal) {
    const g = goalProgress(state.books, goal, day, yearForecast());
    setText("kpi-books-label", `Bücher gelesen · Ziel ${num(goal)}${heardText}`);
    status.textContent = planText(g);
    status.classList.toggle("behind", g.ahead < 0 && !g.reached);
    status.hidden = false;
  } else {
    setText("kpi-books-label", `Bücher gelesen ${year}${heardText}`);
    status.hidden = true;
  }
}

// The sheet for the month bars: the same bars big, the books of the chosen month below
function monthSheet(day) {
  const year = yearOf(day);
  const thisMonth = monthOf(day);
  const months = booksPerMonth(state.books, year);
  const fc = yearForecast();
  const month = monthForecast(state.books, day, fc ? fc.rate : 0);
  const chosen = chosenMonth >= 1 && chosenMonth <= thisMonth ? chosenMonth : thisMonth;
  let sheet = document.getElementById("month-sheet");
  const list = sheet ? sheet.closest(".sheet").querySelector(".sheet-list") : null;
  let target = { chart: sheet, list };
  if (!sheet) {
    target = openSheet(`Bücher pro Monat ${year}`, () => { chosenMonth = 0; renderMonths(today()); }, { page: true });
    target.chart.id = "month-sheet";
    target.chart.classList.add("month-chart");
  }
  target.chart.innerHTML = monthBars(months, thisMonth, chosen, currentGoal(day), month.forecast, year);
  const picked = [...months[chosen - 1]].sort((a, b) => (a.dateRead < b.dateRead ? 1 : -1));
  sheetList(target.list, `${MONTHS[chosen - 1]} ${year}`, picked.map((b) => ({ text: shortTitle(b), id: b.id })));
}

// Books per month in the current year as plain bars, the reading goal below
function renderMonths(day) {
  const year = yearOf(day);
  const thisMonth = monthOf(day);
  const months = booksPerMonth(state.books, year);
  const goal = currentGoal(day);
  const fc = yearForecast();
  const month = monthForecast(state.books, day, fc ? fc.rate : 0);
  const chosen = chosenMonth >= 1 && chosenMonth <= thisMonth ? chosenMonth : thisMonth;
  setHtml("chart-overview-months-box", monthBars(months, thisMonth, chosen, goal, month.forecast, year));
  const picked = [...months[chosen - 1]].sort((a, b) => (a.dateRead < b.dateRead ? 1 : -1));
  let note = "";
  if (chosen === thisMonth && month.daysLeft > 0) {
    note = `<p class="muted month-forecast">Bis Monatsende voraussichtlich etwa ${month.forecast} (noch ${month.daysLeft} ${word(month.daysLeft, "Tag", "Tage")})</p>`;
  }
  // only the forecast is here; the sheet shows the books (monthSheet)
  setHtml("ov-month-books", note);

  show("ov-goal", Boolean(goal));
  show("ov-goal-legend", Boolean(goal));
  if (goal) {
    const g = goalProgress(state.books, goal, day, fc);
    el("ov-goal-done").style.width = `${Math.min(100, g.percent)}%`;
    el("ov-goal-forecast").style.width = `${Math.min(100, g.forecastPercent)}%`;
    setText("ov-goal-text", `Leseziel ${g.percent} % · voraussichtlich ${g.forecast}`);
  } else {
    setText("ov-goal-text", String(year));
  }
}

// The last read books as a cover shelf; a click on the number shows all as a grid
function renderRecent() {
  const read = state.books.filter(isRead);
  const recent = recentlyRead(state.books, 14);
  show("recent-card", recent.length > 0);
  setText("recent-count", `alle ${num(read.length)} anzeigen ›`);
  setHtml("recent-shelf", recent.map((b) => `<figure class="shelf-item">${cover(b)}`
    + `<figcaption><strong>${esc(shortTitle(b))}</strong>`
    + `<span class="stars">${starIcons(b.rating) || (b.dateRead ? shortDay(b.dateRead) : "")}</span>`
    + "</figcaption></figure>").join(""));
}

// ============================================================
// Reading goal as a ring at the top of the overview (like the activity ring of the Fitness app).
// Above 100 % the ring runs round a second time, its end casts a small shadow.
// Tapping opens the view "Leseziel" with everything that was on the card.
// ============================================================

const RING_R = 46;
const RING_LEN = 2 * Math.PI * RING_R;

function ringArc(share, css, shadow = false) {
  const len = Math.max(0, Math.min(1, share)) * RING_LEN;
  return `<circle cx="60" cy="60" r="${RING_R}" class="${css}" stroke-dasharray="${len.toFixed(1)} ${RING_LEN.toFixed(1)}"`
    + ` transform="rotate(-90 60 60)"${shadow ? ' filter="url(#gr-shadow)"' : ""}/>`;
}

function renderGoalRing(day) {
  const year = yearOf(day);
  const goal = currentGoal(day);
  const fc = yearForecast();
  const done = goalProgress(state.books, goal || 1, day, fc).done;
  const share = goal ? done / goal : 0;
  let svg = '<defs><filter id="gr-shadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="0" stdDeviation="2.2" flood-opacity=".55"/></filter></defs>'
    + `<circle cx="60" cy="60" r="${RING_R}" class="gr-track"/>`;
  if (share > 0) svg += ringArc(Math.min(share, 1), "gr-arc");
  if (share > 1) svg += ringArc(share - Math.floor(share) || 1, "gr-arc gr-over", true);
  el("goal-ring").innerHTML = svg;
  setText("gr-label", `Leseziel ${year}`);
  setHtml("gr-count", goal ? `${num(done)}<small>/${num(goal)}</small>` : num(done));
  const parts = [];
  if (!goal) parts.push("Bücher gelesen · Ziel eintragen");
  else parts.push(`${Math.round(100 * share)} % · ${planText(goalProgress(state.books, goal, day, fc))}`);
  const heard = heardInYear(state.books, settings.formats, year);
  if (heard) parts.push(`davon ${num(heard)} gehört`);
  if (fc && fc.daysLeft > 0) parts.push(`Prognose etwa ${num(fc.total)}`);
  setHtml("gr-sub", parts.map((t) => `<span>${esc(t)}</span>`).join(""));
}

// ============================================================
// Reading goal and year forecast
// ============================================================

function renderGoal(day) {
  const year = yearOf(day);
  const goal = currentGoal(day);
  const fc = yearForecast();
  setText("goal-title", `Leseziel ${year}`);
  el("goal-input").value = goal ? String(goal) : "";
  show("goal-details", Boolean(goal));
  show("goal-empty", !goal);
  // The forecast exists without a goal too: then only the sentence and the explanation
  setHtml("goal-forecast-line", fc ? forecastSentence(fc) : "");
  setHtml("goal-explain-body", fc ? explainYearForecast(fc, goal) : "<p>Noch zu wenige Bücher mit Lesedatum.</p>");
  show("goal-explain", Boolean(fc));
  if (!goal) return;

  const g = goalProgress(state.books, goal, day, fc);
  el("goal-bar").style.width = `${Math.min(100, g.percent)}%`;
  el("goal-bar-forecast").style.width = `${Math.min(100, g.forecastPercent)}%`;
  setText("goal-done", `${g.done} von ${goal} Büchern · ${g.percent} %`);
  let status;
  if (g.reached) status = `Ziel erreicht! Du bist ${g.done - goal} ${word(g.done - goal, "Buch", "Bücher")} drüber.`;
  else if (g.ahead > 0) status = `Du liegst ${g.ahead} ${word(g.ahead, "Buch", "Bücher")} vor deinem Plan.`;
  else if (g.ahead < 0) status = `Du liegst ${-g.ahead} ${word(-g.ahead, "Buch", "Bücher")} hinter deinem Plan.`;
  else status = "Du liegst genau im Plan.";
  const lines = [`<li><strong>${status}</strong></li>`];
  if (fc) {
    lines.push(`<li>Prognose: etwa <strong>${fc.total} Bücher</strong> bis Silvester (${g.forecastPercent} % deines Ziels)${rangeText(fc)}.</li>`);
  }
  if (!g.reached && g.perWeekNeeded !== null && fc) {
    lines.push(`<li>Für dein Ziel brauchst du noch ${num(g.perWeekNeeded, 1)} Bücher pro Woche, gerade liest du etwa ${num(fc.perWeek, 1)}.</li>`);
  }
  setHtml("goal-facts", lines.join(""));
  goalChart("chart-goal", goalChartSeries(state.books, goal, day, fc));
}

const rangeText = (fc) => (fc.low !== null && fc.high !== null && fc.low !== fc.high ? `, wahrscheinlich zwischen ${fc.low} und ${fc.high}` : "");

function forecastSentence(fc) {
  if (fc.daysLeft <= 0) return "";
  return `Bei deinem aktuellen Tempo schaffst du bis Silvester voraussichtlich <strong>${fc.total} Bücher</strong>${rangeText(fc)}.`;
}

// the calculation behind "Bücher pro Tag", in periods (stats/forecast.js rateBreakdown)
function rateTable(fc) {
  if (!fc.breakdown || !fc.breakdown.length) return "";
  const rows = fc.breakdown.map((r) => `<tr><th>${esc(r.label)}</th><td>${num(r.books)}</td><td>${num(100 * r.share, 0)} %</td><td>${num(r.contribution, 3)}</td></tr>`).join("");
  return '<p>So kommt die Zahl zustande: Jeder Tag zählt mit seinem Gewicht. Pro Abschnitt siehst du, wie viele Bücher du dort beendet hast, wie viel Gewicht der Abschnitt zusammen hat und was er beiträgt. Die Beiträge zusammen ergeben die Bücher pro Tag.</p>'
    + `<div class="table-wrap"><table class="explain-table"><thead><tr><th>Zeitraum</th><td>Bücher</td><td>Gewicht</td><td>Beitrag</td></tr></thead><tbody>${rows}`
    + `<tr class="chosen"><th>zusammen</th><td></td><td>100 %</td><td>${num(fc.rate, 3)}</td></tr></tbody></table></div>`
    + "<p>Beispiel: Ein Abschnitt mit 40 % Gewicht, in dem du an 7 Tagen 7 Bücher beendet hast (1 pro Tag), trägt ungefähr 0,4 × 1 = 0,4 Bücher pro Tag bei.</p>";
}

// "Wie wird das berechnet?" for the year forecast, with your numbers
function explainYearForecast(fc, goal) {
  const parts = [];
  const rate = fc.rate;
  if (fc.fallback) {
    parts.push(`<p>Für die automatische Wahl der Gewichtung reicht deine Lesegeschichte noch nicht (es braucht mindestens acht Testzeitpunkte). Deshalb rechnet die App wie bis 2.4 mit deinem Schnitt seit 1. Januar: ${num(fc.yearBooks)} Bücher ÷ ${num(fc.yearDays)} Tage = <strong>${num(rate, 3)} Bücher pro Tag</strong> (${num(rate * 7, 2)} pro Woche).</p>`);
  } else {
    parts.push(`<p><strong>1. Dein Tempo, jüngere Tage zählen mehr.</strong> Gewichtung: ${esc(fc.label)}. Ein Tag von vor ${fc.halfLife || "–"} Tagen zählt halb so viel wie heute, einer von vor ${fc.halfLife ? fc.halfLife * 2 : "–"} Tagen ein Viertel. Daraus: <strong>${num(rate, 3)} Bücher pro Tag</strong>, also ${num(rate * 7, 2)} pro Woche. Zum Vergleich, dein Schnitt seit 1. Januar: ${num(fc.yearRate * 7, 2)} pro Woche.</p>`);
    parts.push(rateTable(fc));
    const rows = fc.results.map((r) => `<tr${r.method === fc.method ? ' class="chosen"' : ""}><th>${esc(r.label)}</th><td>${num(r.error, 1)}</td></tr>`).join("");
    parts.push(`<p><strong>2. Warum diese Gewichtung?</strong> Die App hat an ${fc.tests} Zeitpunkten in deiner Vergangenheit (jede Woche einer) so getan, als wäre dort heute, und mit jeder Gewichtung ${fc.horizon} Tage vorausgerechnet, so viele wie jetzt bis Silvester${fc.daysLeft !== fc.horizon ? " (mindestens 14, höchstens 180)" : ""}. Verglichen mit dem, was du danach wirklich gelesen hast, lag sie im Schnitt so weit daneben (Bücher):</p>`
      + `<div class="table-wrap"><table class="explain-table"><tbody>${rows}</tbody></table></div>`
      + "<p>Die bisherige Wahl bleibt, solange sie höchstens 10 % schlechter ist als die beste. So springt die Prognose nicht bei jedem Import.</p>");
  }
  parts.push(`<p><strong>3. Bis Silvester.</strong> ${num(fc.done)} Bücher hast du ${fc.year} schon. Noch ${fc.daysLeft} ${word(fc.daysLeft, "Tag", "Tage")} × ${num(rate, 3)} = ${num(fc.remaining, 1)} Bücher. Zusammen: ${num(fc.done)} + ${num(fc.remaining, 1)} ≈ <strong>${fc.total}</strong>.</p>`);
  if (fc.low !== null) {
    const books = (n) => `${n >= 0 ? "+" : "−"}${num(Math.abs(n), 1)}`;
    const scaled = fc.horizon !== fc.daysLeft ? ` Umgerechnet von ${num(fc.horizon)} auf ${num(fc.daysLeft)} Tage: ${books(fc.lowOffset)} bis ${books(fc.highOffset)}.` : "";
    parts.push(`<p><strong>4. Die Spanne.</strong> In denselben Tests hast du in 8 von 10 Fällen zwischen ${books(fc.missLow)} und ${books(fc.missHigh)} Büchern von der Prognose abgewichen (gelesen minus vorausgesagt, ${RANGE[0] * 100}-%- bis ${RANGE[1] * 100}-%-Wert).${scaled} Auf heute übertragen: ${num(fc.done)} + ${num(fc.remaining, 1)} ${books(fc.lowOffset)} ≈ ${fc.low} bis ${num(fc.done)} + ${num(fc.remaining, 1)} ${books(fc.highOffset)} ≈ ${fc.high}.</p>`);
  }
  if (goal) parts.push(`<p>Im Diagramm: die gestrichelte Linie ist die Prognose, die Fläche drumherum die Spanne, die gepunktete graue Linie dein Plan (${num(goal)} Bücher gleichmäßig aufs Jahr verteilt).</p>`);
  return parts.join("");
}

// ============================================================
// Reread books without a date
// ============================================================

function renderRereads(day) {
  const exportBooks = applyGdpr(state.exportBooks, state.gdpr);   // with a data copy: rereads have their real date there
  const rows = undatedRereads(exportBooks);
  show("reread-box", rows.length > 0);
  if (!rows.length) return;
  const estimates = estimateRereadDates(exportBooks);
  // Ticked off ones ("stimmt so") disappear from the list. Their month (chosen or estimated) still counts.
  const done = settings.reread_done || {};
  const open = rows.filter((b) => !done[b.id]);
  const checked = rows.length - open.length;
  setText("reread-summary", open.length
    ? `Wiedergelesene Bücher ohne Datum: ${open.length} noch zu prüfen`
    : `Wiedergelesene Bücher ohne Datum: alle ${rows.length} geprüft`);
  setHtml("reread-done-note", checked
    ? `${checked} ${word(checked, "Buch", "Bücher")} abgehakt. <button type="button" class="link-button" id="reread-reset">Wieder alle zeigen</button>`
    : "Passt der Monat, hak das Buch ab. Dann verschwindet es aus der Liste, der Monat zählt weiter.");
  // Choice: this and last year, newest months first
  const year = yearOf(day);
  const months = [];
  for (const y of [year, year - 1]) for (let m = 12; m >= 1; m--) if (y < year || m <= monthOf(day)) months.push([y, m]);
  setHtml("reread-list", open.map((b) => {
    const chosen = settings.read_dates[b.id] || "";
    const guess = estimates[b.id];
    const auto = guess ? `automatisch: ${MONTHS[monthOf(guess) - 1]} ${yearOf(guess)}` : "automatisch: kein Datum";
    const options = [`<option value="">${auto}</option>`,
      `<option value="${NOT_READ_AGAIN}"${chosen === NOT_READ_AGAIN ? " selected" : ""}>nicht mitzählen</option>`,
      ...months.map(([y, m]) => {
        const value = `${y}-${String(m).padStart(2, "0")}`;
        return `<option value="${value}"${chosen === value ? " selected" : ""}>${MONTHS[m - 1]} ${y}</option>`;
      })];
    return `<li><div class="book-info"><strong>${esc(shortTitle(b))}</strong><span>${esc(b.author)}</span></div>`
      + `<select data-book-id="${esc(b.id)}"${chosen ? ' class="set"' : ""}>${options.join("")}</select>`
      + `<button type="button" class="reread-check" data-reread-done="${esc(b.id)}" title="Stimmt so, abhaken" aria-label="Stimmt so, abhaken">✓</button></li>`;
  }).join(""));
}

// ============================================================
// Gerade lese ich, with a forecast per book
// ============================================================

function renderReadingNow() {
  const live = merged();
  const rf = readingNow();
  const items = sortedItems(rf);
  const toggle = el("reading-count");
  const count = `${items.length} ${word(items.length, "Buch", "Bücher")}`;
  toggle.textContent = items.length > SHOWN_READING ? `alle ${count} anzeigen ›` : items.length ? count : "";
  toggle.disabled = items.length <= SHOWN_READING;
  setHtml("reading-live", liveHtml(live));
  if (!items.length) {
    setHtml("reading-list", "");
    setText("reading-note", "Gerade liegt nichts auf deinem Regal „currently-reading“.");
    show("reading-explain", false);
    return;
  }
  setHtml("reading-list", items.slice(0, SHOWN_READING).map(readingItem).join(""));
  setHtml("reading-note", readingNote(rf));
  setHtml("reading-explain-body", explainReading(rf));
  show("reading-explain", true);
}

// What will be finished soonest stands at the top
export function sortedItems(rf) {
  return [...rf.items].sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
}

function readingNote(rf) {
  const parts = [`Zusammen ${num(rf.stackPages)} Seiten, davon noch etwa ${num(rf.remainingPages)} offen.`];
  if (rf.allDone !== null && rf.allDone !== undefined) {
    parts.push(`Alle fertig voraussichtlich um den ${formatDate(addDays(today(), rf.allDone))}.`);
  }
  return parts.join(" ");
}

function liveHtml(current) {
  if (!current) return "";
  const parts = [`<span class="live-dot"></span>live von Goodreads, Stand ${esc(fetchedText(current.fetched))}`];
  if (state.liveError) parts.push(esc(state.liveError));
  if (state.liveFinished.length) {
    parts.push(`Neu beendet: ${state.liveFinished.map((b) => `„${esc(shortTitle(b))}“`).join(", ")}. Zählt schon als gelesen, Sterne kommen mit dem nächsten Export.`);
  }
  if (current.gone.length) {
    parts.push(`Nicht mehr auf dem Regal: ${current.gone.map((b) => `„${esc(shortTitle(b))}“`).join(", ")}. Schon fertig? Dann zählt es nach dem nächsten Export mit.`);
  }
  return parts.join("<br>");
}

// "fertig in etwa 5 Tagen (3 bis 8)"
export function finishText(item) {
  if (item.remaining === null || item.daysLeft === undefined) return "";
  if (item.daysLeft === null) return `dauert bei deinem Tempo länger als ${Math.round(MAX_DAYS / 365)} Jahre`;
  // reading longer than your pace suggests: then rather no date than a wrong "fertig heute"
  if (item.overdue) return "länger dran als üblich";
  const when = item.daysLeft === 0 ? "heute" : item.daysLeft === 1 ? "morgen" : `in etwa ${item.daysLeft} Tagen`;
  const lo = item.daysLeftLow;
  const hi = item.daysLeftHigh;
  const spread = item.daysLeft > 1 && lo !== null && hi !== null && hi > lo ? ` (${lo} bis ${hi})` : "";
  return `fertig ${when}${spread}`;
}

// A row under "Gerade lese ich": without percent, only since when and until roughly when
export function readingItem(item) {
  const b = item.book;
  const pagesText = item.pagesEstimated ? `ca. ${num(item.pages)} Seiten (geschätzt)` : item.pages ? `${num(item.pages)} Seiten` : "";
  const kind = item.group === "audio" ? "Hörbuch" : "";
  const meta = [esc(b.author), kind, pagesText, isNew(b) ? "neu, noch nicht im Export" : ""].filter(Boolean).join(" · ");
  const sinceDays = item.since ? dayNumber(today()) - dayNumber(item.since) : null;
  const since = sinceDays !== null ? `${item.started ? "dran" : "auf dem Regal"} ${daysText(sinceDays)}` : "";
  const finish = finishText(item);
  const small = [since, finish ? `<b${item.overdue ? ' class="over"' : ""}>${finish}</b>` : ""].filter(Boolean).join(" · ");
  // Tapping the row opens only the small progress sheet (ui/progress_sheet.js),
  // the cover still the whole book window
  return `<li class="current" data-progress="${esc(b.id)}" title="Lesestand eintragen">${cover(b, "small")}<div>`
    + `<strong>${esc(shortTitle(b))}</strong><span>${meta}</span><small>${small}</small>${progressBar(item)}</div></li>`;
}

// Expected against actual. Striped = roughly where you are today according to the forecast,
// solid = your last entered state. Your entry does not change the forecast itself.
function progressBar(item) {
  const c = compareProgress(item, entriesFor(settings.own_progress, item.book));
  if (c.expected === null && c.actual === null) return "";
  const pct = (share) => Math.round((share || 0) * 100);
  const text = compareText(c) + (c.actual === null ? " · antippen zum Eintragen" : "");
  // expected: striped up to there, plus a fine line (visible also when your entry is further)
  const mark = c.expected !== null ? `<i class="progress-expected" style="left:${pct(c.expected)}%"></i>` : "";
  return `<div class="progress reading-progress" title="${esc(text)}"><div class="progress-forecast" style="width:${pct(c.expected)}%"></div>`
    + `<div class="progress-bar" style="width:${pct(c.actual)}%"></div>${mark}</div><small class="reading-progress-text">${esc(text)}</small>`;
}

const sourceText = {
  own: (p) => `${num(p.pages)} Seiten deiner letzten ${p.samples} ${p.groupLabel} ÷ ${num(p.effDays, 1)} Lesetage${p.realStarts ? `, ${p.realStarts} davon mit echtem Startdatum` : ""}`,
  book: () => "zu wenige eigene, deshalb das Tempo deiner Bücher",
  audio: () => "zu wenige eigene, deshalb das Tempo deiner Hörbücher",
  year: () => "zu wenige beendete Bücher, deshalb dein Seiten-Schnitt dieses Jahres",
};

// "Wie wird das berechnet?" for "Gerade lese ich", with your numbers
function explainReading(rf) {
  const parts = [];
  parts.push("<p><strong>1. Bücher und Hörbücher getrennt.</strong> Ein Hörbuch hörst du zu anderen Zeiten als du liest. Jede Art hat ihr eigenes Tempo, Hörbücher nehmen Büchern keine Zeit weg. Was du noch nicht sortiert hast, zählt als Buch.</p>");
  const paceRows = Object.entries(rf.paces).filter(([, p]) => p && (p.open || p.source === "own")).map(([group, p]) => {
    const label = GROUP_LABELS[group];
    const source = (sourceText[p.source] || sourceText.year)({ ...p, groupLabel: label });
    return `<li><strong>${label}: ${num(p.pace)} Seiten am Tag</strong>, wenn du nur ein einziges liest (${source}). Spanne ${num(p.low)} bis ${num(p.high)}: so schnell war das langsamere bzw. schnellere Viertel deiner Bücher. Gerade offen: ${p.open}, also je ${num(p.perBook, 1)} Seiten am Tag.</li>`;
  });
  parts.push(`<p><strong>2. Dein Allein-Tempo.</strong> Alle Seiten deiner letzten ${SAMPLE_BOOKS} beendeten Bücher dieser Art ÷ alle ihre Lesetage. Waren an einem Tag zwei Bücher derselben Art offen, bekommt jedes einen halben Lesetag, auch wenn das andere mittendrin fertig wurde (das zählt nur bis zu seinem Ende). Bewusst kein Median: Dünne Bücher, die du an zwei Abenden durchliest, würden sonst so viel zählen wie dicke über Wochen, und das Tempo käme zu hoch heraus.</p><ul>${paceRows.join("")}</ul>`);
  const rows = sortedItems(rf).filter((i) => i.remaining !== null).map((i) => {
    const how = !i.started ? "kein Startdatum: ganzes Buch offen"
      : i.slowEstimate ? `ca. ${num(i.read)} gelesen (geschätzt mit dem langsameren Tempo)` : `ca. ${num(i.read)} gelesen (geschätzt mit deinem Tempo)`;
    const rest = i.overdue ? `${num(i.remaining)} (länger dran als üblich: mit ${num(NEARLY_DONE * 100)} % Rest gerechnet)` : num(i.remaining);
    return `<tr><th>${esc(shortTitle(i.book))}</th><td>${i.group === "audio" ? "Hörbuch" : "Buch"}</td><td>${num(i.pages)}</td><td>${how}</td><td>${rest}</td><td>${i.daysLeft === null || i.overdue ? "–" : i.daysLeft}</td></tr>`;
  }).join("");
  parts.push(`<p><strong>3. Wie weit bist du?</strong> Die App schätzt mit demselben Tempo, wie viel du seit dem Anfangen ungefähr gelesen hast (der Anfangstag zählt halb). Das ist der gestreifte Teil im Balken („erwartet“). Deinen eingetragenen Lesestand (Zeile antippen) und den Fortschritt aus der Datenkopie nimmt sie bewusst nicht in die Rechnung: Dein Eintrag steht nur als voller Balken daneben, damit du siehst, ob du schneller oder langsamer bist als erwartet. Wäre ein Buch nach dieser Schätzung schon durch, rechnet sie noch einmal mit dem Tempo deiner langsameren Bücher. Erst wenn es auch damit durch wäre, steht oben „länger dran als üblich“ statt eines Datums.</p>`
    + `<div class="table-wrap"><table class="explain-table"><thead><tr><th>Titel</th><th>Art</th><th>Seiten</th><th>bisher</th><th>noch offen</th><th>Tage</th></tr></thead><tbody>${rows}</tbody></table></div>`);
  parts.push("<p><strong>4. Tag für Tag vorausrechnen.</strong> Heute teilen sich alle offenen Bücher einer Art dein Allein-Tempo. Wird eins fertig, bekommen die anderen ab dem nächsten Tag mehr ab. Die Spanne in Klammern kommt aus deinen langsameren und schnelleren Büchern.</p>");
  return parts.join("");
}

// ============================================================
// Reading pace and tiles
// ============================================================


function renderTiles() {
  const counts = shelfCounts(state.books);
  const facts = libraryFacts(state.books);
  const values = {
    read: num(counts.read),
    reading: num(currentBooks().length),
    to_read: num(counts.toRead),
    dnf: num(counts.dnf),
    pages_total: num(facts.pagesTotal),
    pages_avg: facts.pagesAvg ? num(facts.pagesAvg) : "–",
    rating_avg: stars(facts.ratingAvg) || "–",
    rereads: num(facts.rereads),
    reviews: num(facts.reviews),
  };
  for (const [key, value] of Object.entries(values)) setText(`stat-${key}`, value);
  const extremes = [];
  if (facts.longest) extremes.push(`Dein längstes Buch: <strong>${esc(shortTitle(facts.longest))}</strong> (${num(facts.longest.pages)} Seiten)`);
  if (facts.shortest) extremes.push(`dein kürzestes: <strong>${esc(shortTitle(facts.shortest))}</strong> (${num(facts.shortest.pages)} Seiten)`);
  setHtml("extremes", extremes.length ? `${extremes.join(", ")}.` : "");
}

