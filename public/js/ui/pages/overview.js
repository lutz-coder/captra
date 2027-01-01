// Page "Übersicht": metrics, books per month, reading goal with forecast, what you are reading,
// reading pace and numbers about your library.
//
// ui/forecasts.js computes the two forecasts. Only their texts are here; the formulas behind them
// ("Wie wird das berechnet?") are in explain.js.

import { isRead } from "../../data/books.js";
import { shownTitle } from "../titles.js";
import { MONTHS, addDays, dayNumber, formatDate, monthOf, today, yearOf } from "../../data/dates.js";
import { LANG } from "../../i18n.js";
import { NOT_READ_AGAIN, estimateRereadDates, undatedRereads } from "../../stats/corrections.js";
import { monthForecast, perComingMonth } from "../../stats/forecast.js";
import { heardInYear } from "../../stats/formats.js";
import { goalChartSeries, goalProgress } from "../../stats/goal.js";
import { booksPerMonth, libraryFacts, newestEntry, recentlyRead, shelfCounts, yearNumbers } from "../../stats/overview.js";
import { compareProgress, entriesFor, shortCompareText, totalProgress } from "../../stats/own_progress.js";
import { allProgress } from "../spotify.js";
import { MAX_DAYS } from "../../stats/reading_forecast.js";
import { apply as applyGdpr } from "../../stats/gdpr.js";
import { rebuild } from "../book_data.js";
import { goalChart } from "../charts/lines.js";
import { monthBars } from "../charts/months.js";
import { cover } from "../covers.js";
import { daysText, el, esc, isPhone, num, on, setHtml, setText, show, starIcons, stars } from "../dom.js";
import { buildRangeOptions } from "../controls.js";
import { currentBooks, readingNow, yearForecast } from "../forecasts.js";
import { fetchedText, merged, saved as savedLive } from "../live.js";
import { renderHighlights } from "../highlights.js";
import { renderGoalQuestion } from "../goal_question.js";
import { explainReading, explainYear } from "./explain.js";
import { renderCard as renderFriends } from "./friends.js";
import { register, renderCurrentPage, safely } from "../router.js";
import { openSheet, sheetList } from "../sheet.js";
import { saveSettings, settings, state } from "../state.js";

let chosenMonth = 0;   // chosen month in the month chart (0 = current)
const SHOWN_READING = 3;   // this many books show under "Gerade lese ich", the rest via "alle anzeigen"

const word = (n, one, many) => (n === 1 ? one : many);

const MAX_HIGHLIGHTS = 3;   // "Dieser Monat" and the two strongest; Verlauf shows more

// a goal from last year does not automatically carry on
export function currentGoal(day = today()) {
  return Number(settings.goal_year) === yearOf(day) ? Number(settings.goal) || 0 : 0;
}

function shortDay(date, now = today()) {
  const [y, m, d] = date.split("-").map(Number);
  if (LANG === "en") return `${d} ${MONTHS[m - 1]}${y === yearOf(now) ? "" : ` ${y}`}`;
  return `${d}.${m}.${y === yearOf(now) ? "" : y}`;
}

// ============================================================
// Bedienung
// ============================================================

export function setup() {
  watchMonthsBox();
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
  safely("Leseziel fürs neue Jahr", () => renderGoalQuestion(day), el("goal-question"));
  safely("Leseziel-Ring", () => renderGoalRing(day), el("goal-ring-card"));
  safely("Kennzahlen", () => renderKpis(day), page.querySelector(".kpis"));
  safely("Monate", () => renderMonths(day), page.querySelector(".ov-months"));
  safely("Gerade lese ich", () => renderReadingNow(), el("reading-card"));
  safely("Zuletzt gelesen", () => renderRecent(), el("recent-card"));
  safely("Freund:innen", () => renderFriends(), el("friends-card"));
  safely("Highlights", () => renderHighlights("ov-highlights", state.books, day, { most: MAX_HIGHLIGHTS }), el("ov-highlights"));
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
    rows.push(["", `<b>Goodreads live</b>: zuletzt gefragt ${esc(when)}.`]);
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

// What the month bars show beside the books: goal and forecast (without a forecast the coming months follow the goal)
function barValues(months, day, month, chosen) {
  const goal = currentGoal(day);
  const fc = yearForecast();
  const currentMonth = monthOf(day);
  const coming = fc ? perComingMonth(fc.total, months.map((m) => m.length), currentMonth, month.forecast) : goal / 12;
  return { currentMonth, chosen, goal, forecast: month.forecast, coming, year: yearOf(day) };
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
  target.chart.innerHTML = monthBars(months, barValues(months, day, month, chosen));
  const picked = [...months[chosen - 1]].sort((a, b) => (a.dateRead < b.dateRead ? 1 : -1));
  sheetList(target.list, `${MONTHS[chosen - 1]} ${year}`, picked.map((b) => ({ text: shownTitle(b), id: b.id })));
}

// Wide screens: the card is as high as "Gerade lese ich" beside it, the bars fill it (css: .ov-months .month-chart).
// The neighbour gets its height later (books, covers), so the bars are drawn again when the box changes.
const boxRatio = (box) => (isPhone() || !box.clientWidth ? 0 : box.clientHeight / box.clientWidth);
function watchMonthsBox() {
  let last = 0;
  new ResizeObserver(([{ target }]) => {
    const ratio = boxRatio(target);
    if (Math.abs(ratio - last) < 0.01) return;
    last = ratio;
    requestAnimationFrame(() => renderMonths(today()));   // not inside the observer: drawing changes the box again
  }).observe(el("chart-overview-months-box"));
}

// Books per month in the current year as plain bars, the reading goal below
function renderMonths(day) {
  const year = yearOf(day);
  const thisMonth = monthOf(day);
  const months = booksPerMonth(state.books, year);
  const fc = yearForecast();
  const month = monthForecast(state.books, day, fc ? fc.rate : 0);
  const chosen = chosenMonth >= 1 && chosenMonth <= thisMonth ? chosenMonth : thisMonth;
  setHtml("chart-overview-months-box", monthBars(months, { ...barValues(months, day, month, chosen), ratio: boxRatio(el("chart-overview-months-box")) }));
  let note = "";
  if (chosen === thisMonth && month.daysLeft > 0) {
    note = `<p class="muted month-forecast">Bis Monatsende etwa ${month.forecast} · noch ${month.daysLeft} ${word(month.daysLeft, "Tag", "Tage")}</p>`;
  }
  // only the forecast is here; the sheet shows the books (monthSheet)
  setHtml("ov-month-books", note);
}

// The last read books as a cover shelf; a click on the number shows all as a grid
function renderRecent() {
  const read = state.books.filter(isRead);
  const recent = recentlyRead(state.books, 14);
  show("recent-card", recent.length > 0);
  setText("recent-count", `alle ${num(read.length)} anzeigen ›`);
  setHtml("recent-shelf", recent.map((b) => `<figure class="shelf-item">${cover(b)}`
    + `<figcaption><strong translate="no">${esc(shownTitle(b))}</strong>`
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
  if (!goal) parts.push(esc("Bücher gelesen · Ziel eintragen"));
  else {
    // the plan status as a small grey pill next to the percent
    const g = goalProgress(state.books, goal, day, fc);
    const behind = g.ahead < 0 && !g.reached;
    parts.push(`${Math.round(100 * share)} % <em class="gr-plan${behind ? " behind" : ""}">${esc(planText(g))}</em>`);
  }
  const heard = heardInYear(state.books, settings.formats, year);
  if (heard) parts.push(esc(`${num(heard)} gehört`));
  if (fc && fc.daysLeft > 0) parts.push(esc(`Prognose etwa ${num(fc.total)}`));
  setHtml("gr-sub", parts.map((t) => `<span>${t}</span>`).join(""));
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
  // The forecast exists without a goal too: then only the sentence and the explanation (with a goal it stands in the facts)
  setHtml("goal-forecast-line", fc && !goal ? forecastSentence(fc) : "");
  setHtml("goal-explain-body", fc ? explainYear(fc) : "<p>Noch zu wenige Bücher mit Lesedatum.</p>");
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
  if (!g.reached && fc && fc.mc && fc.mc.chance !== null) {
    lines.push(`<li>Ziel erreicht in <strong>${chanceText(fc.mc.chance)}</strong> der durchgespielten Jahresenden.</li>`);
  }
  if (!g.reached && g.perWeekNeeded !== null && fc) {
    lines.push(`<li>Für dein Ziel brauchst du noch ${num(g.perWeekNeeded, 1)} Bücher pro Woche.</li>`);
    // the simulated year ends also draw from quieter times: without this note both numbers seem to contradict each other
    const calmer = fc.mc && !fc.mc.keepApp && fc.mc.paceTotal > fc.total;
    lines.push(calmer ? `<li>Gerade liest du etwa ${num(fc.perWeek, 1)} pro Woche, die Prognose rechnet auch ruhigere Phasen ein.</li>`
      : `<li>Gerade liest du etwa ${num(fc.perWeek, 1)} pro Woche.</li>`);
  }
  setHtml("goal-facts", lines.join(""));
  goalChart("chart-goal", goalChartSeries(state.books, goal, day, fc));
}

// chance as a percent, never "0 %" or "100 %" when it is only very unlikely or very likely
const chanceText = (p) => (p < 0.01 ? "unter 1 %" : p > 0.99 ? "über 99 %" : `etwa ${Math.round(p * 100)} %`);

const rangeText = (fc) => (fc.low !== null && fc.high !== null && fc.low !== fc.high ? `, wahrscheinlich zwischen ${fc.low} und ${fc.high}` : "");

function forecastSentence(fc) {
  if (fc.daysLeft <= 0) return "";
  return `Bis Silvester schaffst du voraussichtlich <strong>${fc.total} Bücher</strong>${rangeText(fc)}.`;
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
    : "Monat stimmt? Abhaken.");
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
    return `<li><div class="book-info"><strong translate="no">${esc(shownTitle(b))}</strong><span>${esc(b.author)}</span></div>`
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
    setHtml("reading-total", "");
    setText("reading-note", "Gerade liegt nichts auf deinem Regal „currently-reading“.");
    show("reading-explain", false);
    return;
  }
  const total = totalBar(items, readingNote(rf));
  setHtml("reading-total", total);
  setHtml("reading-list", items.slice(0, SHOWN_READING).map(readingItem).join(""));
  setHtml("reading-note", total ? "" : readingNote(rf));
  setHtml("reading-explain-body", explainReading(rf, sortedItems(rf)));
  show("reading-explain", true);
}

// What will be finished soonest stands at the top
export function sortedItems(rf) {
  return [...rf.items].sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
}

export function readingNote(rf) {
  return rf.allDone !== null && rf.allDone !== undefined ? `Alle fertig um den ${formatDate(addDays(today(), rf.allDone))}` : "";
}

// Only what needs you: an error, or a book that left the shelf without a new export.
// When it was fetched stands at the top ("live 00:00"); finished books are under "Zuletzt gelesen".
function liveHtml(current) {
  if (!current) return "";
  const parts = [];
  if (state.liveError) parts.push(esc(state.liveError));
  if (current.gone.length) parts.push(`Nicht mehr auf dem Regal: ${current.gone.map((b) => `„${esc(shownTitle(b))}“`).join(", ")}.`);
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
  // no page count rather than a guessed one (the guess only feeds the forecast)
  const pagesText = item.pages && !item.pagesEstimated ? `${num(item.pages)} Seiten` : "";
  const kind = item.group === "audio" ? "Hörbuch" : "";
  const meta = [esc(b.author), kind, pagesText].filter(Boolean).join(" · ");
  const sinceDays = item.since ? dayNumber(today()) - dayNumber(item.since) : null;
  const since = sinceDays !== null ? `${item.started ? "" : "auf dem Regal "}${daysText(sinceDays)}` : "";
  const finish = finishText(item);
  const small = [since, finish ? `<b${item.overdue ? ' class="over"' : ""}>${finish}</b>` : ""].filter(Boolean).join(" · ");
  // Tapping the row opens only the small progress sheet (ui/progress_sheet.js),
  // the cover still the whole book window
  return `<li class="current" data-progress="${esc(b.id)}" title="Lesestand eintragen">${cover(b, "small")}<div>`
    + `<strong translate="no">${esc(shownTitle(b))}</strong><span>${meta}</span><small>${small}</small>${progressBar(item)}</div></li>`;
}

// One quiet line and a bar like the ones of the books over all the books you are reading: pages read by your entries of all their pages,
// where the forecast expects you today (striped, with a fine line), and when all are finished (own_progress.totalProgress).
// Only with more than one book (for one book its own bar says the same).
export function totalBar(items, done = "") {
  const t = totalProgress(items, (item) => entriesFor(allProgress(), item.book));
  if (items.length < 2 || !t.pages) return "";
  const pct = (n) => Math.min(100, (100 * n) / t.pages);
  return `<p class="note"><span>${num(t.read)} von ${num(t.pages)} Seiten`
    + `${t.expected ? ` · erwartet ${num(t.expected)}` : ""}</span><span>${done}</span></p>`
    + `<div class="progress reading-progress"><div class="progress-forecast" style="width:${pct(t.expected).toFixed(1)}%"></div>`
    + `<div class="progress-bar" style="width:${pct(t.read).toFixed(1)}%"></div>`
    + `${t.expected ? `<i class="progress-expected" style="left:${pct(t.expected).toFixed(1)}%"></i>` : ""}</div>`;
}

// Expected against actual. Striped = roughly where you would be today by the forecast without your entries,
// solid = your last entered state (reading faster than usual puts you ahead).
function progressBar(item) {
  const c = compareProgress(item, entriesFor(allProgress(), item.book));
  if (c.expected === null && c.actual === null) return "";
  const pct = (share) => Math.round((share || 0) * 100);
  const text = shortCompareText(c) + (c.actual === null ? " · antippen zum Eintragen" : "");
  // expected: striped up to there, plus a fine line (visible also when your entry is further)
  const mark = c.expected !== null ? `<i class="progress-expected" style="left:${pct(c.expected)}%"></i>` : "";
  return `<div class="progress reading-progress" title="${esc(text)}"><div class="progress-forecast" style="width:${pct(c.expected)}%"></div>`
    + `<div class="progress-bar" style="width:${pct(c.actual)}%"></div>${mark}</div><small class="reading-progress-text">${esc(text)}</small>`;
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
  for (const [key, value] of Object.entries(values)) {
    setText(`stat-${key}`, value);
    el(`stat-${key}`).closest(".tile").hidden = value === "0" || value === "–";   // nothing there: no tile
  }
  const extremes = [];
  if (facts.longest) extremes.push(`Dein längstes Buch: <strong translate="no">${esc(shownTitle(facts.longest))}</strong> (${num(facts.longest.pages)} Seiten)`);
  if (facts.shortest) extremes.push(`dein kürzestes: <strong translate="no">${esc(shownTitle(facts.shortest))}</strong> (${num(facts.shortest.pages)} Seiten)`);
  setHtml("extremes", extremes.length ? `${extremes.join(", ")}.` : "");
}

