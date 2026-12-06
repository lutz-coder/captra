// Page "Rückblick": your month or year in numbers, like a small "Wrapped",
// plus "Als Bild teilen" (ui/share.js) and the AI feedback (server → Gemini, otherwise Groq, functions/api/ai.js).

import { READ } from "../../data/books.js";
import { shownTitle } from "../titles.js";
import { MONTHS, monthName, today } from "../../data/dates.js";
import { feedbackMessages } from "../../stats/ai.js";
import { formatYear, readMonths, readYears } from "../../stats/common.js";
import { formatSummary } from "../../stats/formats.js";
import { recap } from "../../stats/recap.js";
import { ROLLING_MONTHS, axesByMonth, axesByYear, likedByPeriod, tagShift } from "../../stats/taste_change.js";
import { readerNorms, trainingRows } from "../../stats/taste.js";
import { multiLineChart } from "../charts/lines.js";
import * as dnaStore from "../dna.js";
import { cover, shareCoverUrl } from "../covers.js";
import { el, esc, num, on, setHtml, setText, stars } from "../dom.js";
import { register, renderCurrentPage, safely } from "../router.js";
import { shareRecap } from "../share.js";
import { t } from "../../i18n.js";
import { saveSettings, settings, state } from "../state.js";

const aiCache = new Map();   // period → finished text, so it is not asked anew every time
let aiAvailable = null;      // null = not checked yet

// "month-2026-10" → ["month", 2026, 10], "year-2025" → ["year", 2025, null]
function parse(value) {
  const [kind, year, month] = value.split("-");
  return [kind, Number(year), month ? Number(month) : null];
}

function periodOptions() {
  return [
    ...readYears(state.books).map((y) => [`year-${y}`, `Jahr ${y}`]),
    ...readMonths(state.books).map(([y, m]) => [`month-${y}-${m}`, monthName(y, m)]),
  ];
}

export function setup() {
  on("change", "#recap-select", (event) => {
    settings.recap_period = event.target.value;
    saveSettings();
    renderCurrentPage();
  });
  on("click", "#ai-button", askAi);
  on("click", "#share-recap", share);
  on("click", "[data-taste-unit]", (event, button) => {
    settings.taste_unit = button.dataset.tasteUnit;
    saveSettings();
    safely("Geschmack über die Zeit", drawTaste, el("taste-card"));
  });
}

// ============================================================
// KI-Feedback
// ============================================================

async function checkAi() {
  if (aiAvailable === null) {
    try {
      const response = await fetch("api/ai-status", { cache: "no-store" });
      aiAvailable = response.ok && (await response.json()).available;
    } catch {
      aiAvailable = false;
    }
  }
  return aiAvailable;
}

// Turn the AI's simple Markdown (**bold**, paragraphs) into HTML – safely escaped
function aiHtml(text) {
  return text.trim().split("\n\n").map((p) => p.trim()).filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>").replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")}</p>`).join("");
}

function showAi({ text = "", css = "", html = "" }) {
  const out = el("ai-output");
  out.className = `ai-output ${css}`.trim();
  if (html) out.innerHTML = html;
  else out.textContent = text;
}

async function updateAiCard() {
  const available = await checkAi();
  const button = el("ai-button");
  button.disabled = !available;
  if (!available) el("ai-hint").textContent = "Kein KI-Schlüssel auf dem Server (Gemini oder Groq).";
  const cached = aiCache.get(settings.recap_period);
  showAi(cached ? { html: aiHtml(cached) } : {});
  button.textContent = cached ? "Neu fragen" : "Feedback holen";
}

async function askAi() {
  const period = settings.recap_period;
  const messages = feedbackMessages(state.books, ...parse(period), today(), settings.formats);
  if (!messages) {
    showAi({ text: "In diesem Zeitraum gibt es keine Bücher zu besprechen.", css: "error" });
    return;
  }
  const button = el("ai-button");
  button.disabled = true;
  showAi({ text: "Die KI liest gerade deine Bücher und Kommentare …", css: "loading" });
  let data;
  try {
    const response = await fetch("api/ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages }) });
    data = await response.json();
  } catch {
    data = { error: "Der Server antwortet gerade nicht. Bist du online? Probier es gleich nochmal." };
  }
  button.disabled = false;
  if (data.text) {
    aiCache.set(period, data.text);
    showAi({ html: aiHtml(data.text) });
    button.textContent = "Neu fragen";
  } else {
    showAi({ text: data.error || "Unbekannter Fehler.", css: "error" });
  }
}

// ============================================================
// The Rückblick card
// ============================================================

register("recap", () => {
  const options = periodOptions();
  if (!options.length) {
    setHtml("recap-card", "<p>Noch keine Bücher mit Lesedatum.</p>");
    return;
  }
  const values = options.map(([v]) => v);
  // default: the newest month
  if (!values.includes(settings.recap_period)) settings.recap_period = values.find((v) => v.startsWith("month")) || values[0];
  const group = (prefix) => options.filter(([v]) => v.startsWith(prefix)).map(([v, label]) => `<option value="${v}">${label}</option>`).join("");
  el("recap-select").innerHTML = `<optgroup label="Jahre">${group("year")}</optgroup><optgroup label="Monate">${group("month")}</optgroup>`;
  el("recap-select").value = settings.recap_period;
  const r = recap(state.books, ...parse(settings.recap_period), today());
  setHtml("recap-card", r ? recapHtml(r) : "<p>In diesem Zeitraum hast du kein Buch beendet.</p>");
  updateAiCard();
  // "Dein Geschmack über die Zeit" is in the reading profile (pages/recs.js draws it with drawTaste from here)
});

// ============================================================
// Taste over the years (in the reading profile on the page Vorschläge)
// ============================================================

const TASTE_COLORS = { weight: "--c-books", tempo: "--c-pages", style: "--c-pace", mood: "--c-stars", humor: "--c-map" };
const pct = (share) => `${Math.round(share * 100)} %`;

export function drawTaste() {
  const dnaById = dnaStore.known();
  const axes = axesByYear(state.books, dnaById);
  const card = el("taste-card");
  card.hidden = axes.years.length < 2;
  if (card.hidden) return;
  // also per month (rolling average over half a year)
  const unit = settings.taste_unit === "month" ? "month" : "year";
  for (const b of document.querySelectorAll("[data-taste-unit]")) b.classList.toggle("active", b.dataset.tasteUnit === unit);
  if (unit === "month") {
    const m = axesByMonth(state.books, dnaById, today());
    const labels = m.months.map((x) => `${MONTHS[Number(x.slice(5)) - 1].slice(0, 3)} ${x.slice(2, 4)}`);
    multiLineChart("chart-taste", labels, m.series.map((s) => ({ name: s.name, values: s.values, color: TASTE_COLORS[s.axis] })),
      `Schnitt der letzten ${ROLLING_MONTHS} Monate`, { yMin: 1, yMax: 5, pxPerPoint: 14 });
  } else {
    multiLineChart("chart-taste", axes.years.map(String),
      axes.series.map((s) => ({ name: s.name, values: s.values, color: TASTE_COLORS[s.axis] })), "Schnitt (1 bis 5)", { yMin: 1, yMax: 5, pxPerPoint: 0 });
  }
  const shift = tagShift(state.books, dnaById, today());
  const line = (list, sign) => list.map((r) => `<li><b>${esc(r.name)}</b> <span>${pct(r.before)} → ${pct(r.now)}</span></li>`).join("") || `<li class="muted">${sign}</li>`;
  setHtml("taste-shift", shift ? `<details class="recap-fold"><summary>Was sich verändert hat</summary><p class="note">${esc(shift.from)} gegen ${esc(shift.to)}, Anteil der Bücher</p>`
    + `<div class="taste-cols"><div><h4>Mehr geworden</h4><ul>${line(shift.more, "nichts Deutliches")}</ul></div>`
    + `<div><h4>Weniger geworden</h4><ul>${line(shift.less, "nichts Deutliches")}</ul></div></div></details>` : "");
  const norms = readerNorms(state.books, settings.formats);
  const periods = likedByPeriod(trainingRows(state.books, dnaById, norms, settings.formats));
  setHtml("taste-periods", periods.length > 1 ? `<details class="recap-fold"><summary>Was dir wann gefallen hat</summary><ol class="taste-period-list">${periods.map((p) =>
    `<li><b>${esc(p.label)}</b><span>${p.likes.length ? `mochtest du eher: ${esc(p.likes.join(", "))}` : ""}${p.likes.length && p.dislikes.length ? "; " : ""}${p.dislikes.length ? `weniger: ${esc(p.dislikes.join(", "))}` : ""}</span><small>${p.count} Bücher</small></li>`).join("")}</ol></details>` : "");
  const total = state.books.filter((b) => b.shelf === READ).length;
  const done = state.books.filter((b) => b.shelf === READ && b.id in dnaById).length;
  setText("taste-note", done < total ? `Buch-DNA für ${done} von ${total} gelesenen Büchern, der Rest kommt nach und nach.` : "");
}

function bookLine(b, extra = "") {
  if (!b) return "–";
  return `<strong translate="no">${esc(shownTitle(b))}</strong><span>${esc(b.author)}${extra ? ` · ${extra}` : ""}</span>`;
}

function headline(r) {
  const when = r.kind === "month" ? `im ${r.label.split(" ")[0]}` : `im Jahr ${r.label.split(" ").pop()}`;
  return `${num(r.books)} ${r.books === 1 ? "Buch" : "Bücher"} ${when}`;
}

function recapHtml(r) {
  const [name, why] = r.readerType;
  const diff = r.books - r.previousBooks;
  const trend = r.previousBooks
    ? diff ? `${diff > 0 ? "+" : ""}${diff} im Vergleich zu ${esc(r.previousLabel)}` : `genauso viele wie ${esc(r.previousLabel)}`
    : `in ${esc(r.previousLabel)} war es noch keins`;
  const big = [
    [num(r.pages), "Seiten", `${num(r.pagesPerDay)} pro Tag`],
    [stars(r.ratingAvg) || "–", "im Schnitt", `${r.fiveStars.length}× volle 5 Sterne`],
    [num(r.newAuthors), "neue Autor:innen", `von ${r.authors} insgesamt`],
  ].map(([v, label, sub]) => `<div class="wrap-num"><b>${v}</b><span>${label}</span><small>${sub}</small></div>`).join("");
  const hl = r.highlight;
  const what = r.kind === "month" ? "des Monats" : "des Jahres";
  const highlightHtml = hl ? `<div class="recap-highlight">${cover(hl)}<div><small>Dein Highlight ${what}</small>`
    + `<strong translate="no">${esc(shownTitle(hl))}</strong><span>${esc(hl.author)}</span><em class="stars">${stars(hl.rating)}</em></div></div>` : "";
  const grid = r.items.map((b) => `<li title="${esc(b.title)} – ${esc(b.author)}">${cover(b)}${b.rating ? `<span class="badge">${stars(b.rating)}</span>` : ""}</li>`).join("");
  const highlights = [
    ["Dickster Brocken", bookLine(r.longest, r.longest ? `${num(r.longest.pages)} Seiten` : "")],
    ["Kürzestes", bookLine(r.shortest, r.shortest ? `${num(r.shortest.pages)} Seiten` : "")],
    ["Ältestes", bookLine(r.oldest, r.oldest ? formatYear(r.oldest.year) : "")],
    ["Neuestes", bookLine(r.newest, r.newest ? String(r.newest.year) : "")],
  ];
  if (r.topAuthor) highlights.unshift(["Meistgelesen", `<strong>${esc(r.topAuthor)}</strong><span>${r.topAuthorCount} Bücher</span>`]);
  if (r.busiestMonth) highlights.push(["Stärkster Monat", `<strong>${r.busiestMonth[0]}</strong><span>${r.busiestMonth[1]} Bücher</span>`]);
  if (r.lowest && r.lowest.rating < 3) highlights.push(["Hat dich enttäuscht", bookLine(r.lowest, stars(r.lowest.rating))]);
  const extras = [];
  if (r.rereads.length) extras.push(`${r.rereads.length}× wiedergelesen`);
  if (r.reviews) extras.push(`${r.reviews} Rezensionen geschrieben`);
  const how = formatSummary(r.items, settings.formats);
  if (how) extras.push(how);
  const reviews = r.items.filter((b) => b.review);
  const reviewsHtml = reviews.length ? `<ul class="recap-review-list">${reviews.map((b) =>
    `<li data-book-info="${esc(b.id)}">${cover(b, "small")}<div><strong translate="no">${esc(shownTitle(b))}</strong><span>${esc(b.author)}${b.rating ? ` · ${stars(b.rating)}` : ""}</span><q>${esc(b.review)}</q></div></li>`).join("")}</ul>` : "";
  // short at the top, everything else expandable
  const fold = (title, count, body, open = false) => (body ? `<details class="recap-fold"${open ? " open" : ""}><summary>${title}${count !== "" ? ` <span>${count}</span>` : ""}</summary>${body}</details>` : "");
  return `<div class="wrap-head"><span class="wrap-period">${esc(r.label)}</span><h2>${headline(r)}</h2><p>${trend}. Du warst: <strong>${esc(name)}</strong>.</p></div>`
    + `<div class="recap-top">${highlightHtml}<div class="wrap-nums">${big}</div></div>`
    + fold("Alle Bücher", r.items.length, `<ul class="recap-grid">${grid}</ul>`)
    + fold("Besonderheiten", "", `<div class="wrap-hls">${highlights.map(([label, body]) => `<div class="wrap-hl"><h4>${label}</h4>${body}</div>`).join("")}</div>`
      + `<p class="wrap-extras">${esc(why)}${extras.length ? ` ${extras.join(" · ")}` : ""}</p>`)
    + fold("Deine Rezensionen", reviews.length, reviewsHtml)
    + '<div class="recap-share"><button id="share-recap" class="pill">Als Bild teilen</button><span id="share-status" class="note"></span></div>';
}

// "Als Bild teilen": share.js draws a PNG
async function share() {
  const r = recap(state.books, ...parse(settings.recap_period), today());
  if (!r) return;
  const hl = r.highlight;
  const data = {
    eyebrow: t(`Rückblick · ${r.label}`),
    title: t(headline(r)),
    subtitle: t(`Du warst: ${r.readerType[0]}`),
    numbers: [[num(r.pages), t("Seiten")], [stars(r.ratingAvg) || "–", t("im Schnitt")], [num(r.newAuthors), t("neue Autor:innen")]],
    highlight: hl ? { url: shareCoverUrl(hl), title: shownTitle(hl), author: hl.author, rating: stars(hl.rating),
      label: t(`Highlight ${r.kind === "month" ? "des Monats" : "des Jahres"}`) } : null,
    covers: r.items.map((b) => ({ url: shareCoverUrl(b), title: shownTitle(b), rating: stars(b.rating) })),
    file: `rueckblick-${settings.recap_period}.png`,
  };
  const status = el("share-status");
  status.textContent = "Bild wird gezeichnet …";
  try {
    const result = await shareRecap(data);
    status.textContent = result === "downloaded" ? "Bild gespeichert (Downloads-Ordner)." : "";
  } catch (error) {
    status.textContent = `Das Bild ließ sich nicht erstellen: ${error.message}`;
  }
}
