// Page "Autor:innen": favourite authors and your ratings.

import { authorFacts, ratingDistribution, ratingOverTime, ratingTitles, topAuthors } from "../../stats/authors.js";
import { barChart } from "../charts/bars.js";
import { lineChart } from "../charts/lines.js";
import { barsHtml, el, esc, num, setHtml, setText, show, stars } from "../dom.js";
import { register, safely } from "../router.js";
import { currentRange, filteredReadBooks, rangeNote, settings, state } from "../state.js";
import { genreMoodStats, seriesProgress, seriesToSize, strictVsOthers } from "../../stats/shelf_stats.js";
import * as seriesStore from "../series.js";
import { shortTitle } from "../../data/books.js";
import { today } from "../../data/dates.js";
import * as dnaStore from "../dna.js";
import { cover } from "../covers.js";
import * as engineState from "../engine_state.js";

register("authors", () => {
  const books = filteredReadBooks();
  safely("Top 10", () => renderTop(books), el("author-list"));
  safely("Sterne", () => barChart("chart-ratings", ["1 ★", "2 ★", "3 ★", "4 ★", "5 ★"], ratingDistribution(books), "Bücher",
    { details: ratingTitles(books), pxPerBar: 0, color: "--c-stars" }), el("chart-ratings"));
  safely("Strenge-Meter", () => {
    const overTime = ratingOverTime(books);
    lineChart("chart-rating-time", overTime.map(([m]) => m), overTime.map(([, r]) => r), "Ø Sterne", { yMin: 1, yMax: 5, color: "--c-stars" });
  }, el("chart-rating-time"));
  setText("authors-note", rangeNote());
  safely("Du und die anderen", () => renderVsOthers(books), el("vs-others-card"));
  safely("Genres & Stimmungen", () => renderGenres(books), el("genre-bars"));
  safely("Reihen", renderSeries, el("series-list"));
});

const comma = (v, digits = 1) => v.toFixed(digits).replace(".", ",");
const signed = (v) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${comma(Math.abs(v))}`;

function renderVsOthers(books) {
  const result = strictVsOthers(books, engineState.hardcoverOf);
  if (!result.count) {
    setHtml("vs-others", '<p class="muted">Noch keine Hardcover-Bewertungen für deine Bücher geladen (das passiert auf der Seite Vorschläge).</p>');
    return;
  }
  const verdict = Math.abs(result.diff) < 0.1 ? "Du bewertest fast genau wie die anderen."
    : result.diff < 0 ? `Du bist strenger als die anderen: im Schnitt ${comma(-result.diff, 2)} Sterne weniger.`
      : `Du bist großzügiger als die anderen: im Schnitt ${comma(result.diff, 2)} Sterne mehr.`;
  const list = (items) => items.map((p) => `<li data-book-info="${esc(p.book.id)}"><span>${esc(shortTitle(p.book.title))}</span>`
    + `<span class="muted">du ${comma(p.mine)} ★ · andere ${comma(p.others, 2)} ★ (${signed(p.diff)})</span></li>`).join("");
  setHtml("vs-others", `<div class="kpis vs-kpis"><div class="kpi"><b>${comma(result.mine, 2)} ★</b><span>du</span></div>`
    + `<div class="kpi"><b>${comma(result.others, 2)} ★</b><span>andere bei Hardcover</span></div></div>`
    + `<p class="summary">${verdict} Verglichen über ${result.count} Bücher.</p>`
    + (result.higher.length ? `<h3>Mochtest du mehr als die anderen</h3><ul class="vs-list">${list(result.higher)}</ul>` : "")
    + (result.lower.length ? `<h3>Mochtest du weniger als die anderen</h3><ul class="vs-list">${list(result.lower)}</ul>` : ""));
}

function renderGenres(books) {
  const stats = genreMoodStats(books, dnaStore.known(), engineState.hardcoverOf);
  const row = (g) => ({ label: g.label, value: g.books, shown: String(g.books),
    detail: g.stars !== null ? `deine Sterne ⌀ ${comma(g.stars)}` : "" });
  setHtml("genre-bars", stats.genres.length ? barsHtml(stats.genres.map(row))
    : '<li class="muted">Noch keine Buch-DNA geladen (das passiert auf der Seite Vorschläge).</li>');
  setHtml("mood-bars", stats.moods.length ? barsHtml(stats.moods.slice(0, 12).map(row), "--c-map") : '<li class="muted">Noch keine Stimmungen bekannt.</li>');
  const { genres, moods, cells } = stats.grid;
  if (!genres.length || !moods.length) {
    setHtml("genre-mood-grid", "");
    return;
  }
  // The colour shows how far a cell differs from your average.
  // Blue = better than usual, orange = worse, stronger = bigger difference (full from ±0.5 stars).
  const all = rated(books);
  const avg = all.length ? all.reduce((sum, b) => sum + b.rating, 0) / all.length : 4;
  const cell = (c) => {
    if (c.stars === null) return '<td class="empty"></td>';
    const diff = c.stars - avg;
    const strength = Math.round(Math.min(1, Math.abs(diff) / 0.5) * 85);
    return `<td class="${diff >= 0 ? "up" : "down"}" style="--heat:${strength}%" title="${c.books} Bücher">${comma(c.stars)}</td>`;
  };
  setHtml("genre-mood-grid", `<thead><tr><th></th>${moods.map((m) => `<th>${esc(m)}</th>`).join("")}</tr></thead><tbody>`
    + genres.map((g, i) => `<tr><th>${esc(g)}</th>${cells[i].map(cell).join("")}</tr>`).join("") + "</tbody>");
  setText("genre-mood-note", `Dein Schnitt: ${comma(avg, 2)} ★. Blau: gefällt dir besser als sonst, Orange: schlechter. Je kräftiger, desto größer der Unterschied. Leer: weniger als zwei Bücher.`);
}

const rated = (books) => books.filter((b) => b.rating > 0);

// Series with covers. Read volumes as covers, the volume you are
// reading with a frame, volumes on the wish list pale, missing ones as a dashed placeholder with a number.
// The app asks once per series how many volumes there are (ui/series.js loadSizes).
function renderSeries() {
  const today_ = today();
  // With a period only series in which you read a volume in it
  // (or are reading one). Books without a read date then do not count.
  const [start, end] = currentRange(today_);
  const inRange = (s) => s.volumes.some((v) => v.state === "reading"
    || (v.state === "read" && v.book.dateRead && v.book.dateRead >= start && v.book.dateRead <= end));
  const all = seriesProgress(state.books, dnaStore.known(), today_, seriesStore.sizeOf);
  const list = start ? all.filter(inRange) : all;
  setText("series-sub", start ? `Reihen, in denen du im gewählten Zeitraum einen Band gelesen hast (${list.length} von ${all.length}).`
    : "Reihen, von denen du mindestens einen Band gelesen hast, über alle Jahre.");
  if (!engineState.fresh()) seriesStore.loadSizes(seriesToSize(state.books, dnaStore.known(), today_), () => safely("Reihen", renderSeries, el("series-list")));
  // Looks like Hardcover: switch Weiterlesen / Fertig gelesen, per series a stack
  // of the read covers, progress bar "3 von 7", the next volume by name. No dashed placeholders.
  const tab = settings.series_tab === "done" ? "done" : "open";
  const done = list.filter((s) => s.status === "fertig gelesen");
  const open = list.filter((s) => s.status !== "fertig gelesen");
  setText("series-tab-open", `Weiterlesen ${open.length}`);
  setText("series-tab-done", `Fertig gelesen ${done.length}`);
  const shown = tab === "done" ? done : open;
  show("series-empty", !shown.length);
  setText("series-empty", list.length ? (tab === "done" ? "Noch keine Reihe ganz gelesen." : "Keine offenen Reihen.") : "Noch keine Reihen erkannt.");
  const item = (s) => {
    const readVolumes = s.volumes.filter((v) => v.state !== "wished");
    const stack = readVolumes.slice(0, 5).map((v) => `<span class="ser-stack-item ${v.state}">${cover(v.book, "small")}</span>`).join("");
    const more = readVolumes.length > 5 ? `<span class="ser-stack-more">+${readVolumes.length - 5}</span>` : "";
    const readCount = new Set(s.read.filter((n) => Number.isInteger(n) && (!s.total || n <= s.total))).size;
    const count = s.total ? `${readCount} von ${s.total} gelesen` : `${readCount} ${readCount === 1 ? "Band" : "Bände"} gelesen`;
    // prequels and extra volumes (Goodreads #0, #1.5 …) separately
    const extra = s.total && s.extras ? ` · dazu ${s.extras} ${s.extras === 1 ? "weiterer Band" : "weitere Bände"}` : "";
    const bar = s.total ? `<div class="ser-bar" role="img" aria-label="${esc(count)}"><span style="width:${Math.min(100, Math.round(readCount / s.total * 100))}%"></span></div>` : "";
    const badge = s.total ? `<span class="ser-badge${s.finished ? "" : " running"}">${s.finished ? "abgeschlossen" : "erscheint noch"}</span>` : "";
    const when = s.days === null ? "" : s.days < 31 ? "zuletzt diesen Monat" : s.days < 365 ? `zuletzt vor ${Math.round(s.days / 30)} Monaten`
      : `zuletzt vor ${Math.round(s.days / 365)} ${Math.round(s.days / 365) === 1 ? "Jahr" : "Jahren"}`;
    const state = s.status === "pausiert" || s.status === "liest du gerade" ? s.status : "";
    const sub = [s.author, state, when].filter(Boolean).join(" · ");
    // Next and skipped volumes, by name (only when the volume list is known)
    const have = new Set(s.volumes.filter((v) => v.state !== "wished").map((v) => v.n));
    const name = (n) => (s.titleOf(n) ? `${n}. ${s.titleOf(n)}` : `Band ${n}`);
    const lines = [];
    if (s.next) lines.push(`<span class="ser-next">Als Nächstes: <strong>${esc(name(s.next))}</strong>${s.wished.includes(s.next) ? " · auf deiner Wunschliste" : ""}</span>`);
    if (s.total) {
      const skipped = [];
      const highest = Math.max(0, ...have);
      for (let n = 1; n < highest; n++) if (!have.has(n) && n !== s.next) skipped.push(name(n));
      if (skipped.length) lines.push(`<span class="ser-missing">Ausgelassen: ${esc(skipped.slice(0, 5).join(" · "))}${skipped.length > 5 ? ` · und ${skipped.length - 5} weitere` : ""}</span>`);
    }
    return `<li class="ser-row"><div class="ser-stack">${stack}${more}</div><div class="ser-main">`
      + `<div class="ser-head"><strong>${esc(s.name || "Reihe")}</strong>${badge}</div><span class="ser-sub">${esc(sub)}</span>`
      + `${bar}<span class="ser-count">${esc(count + extra)}</span>${lines.join("")}</div></li>`;
  };
  setHtml("series-list", shown.map(item).join(""));
}

// Per author a compact row with rank, name, numbers and the
// covers of their books instead of a long bar over the full width (like Hardcover)
const MAX_COVERS = 8;
function renderTop(books) {
  const sort = ["books", "pages", "rating"].includes(settings.author_sort) ? settings.author_sort : "books";
  const rows = topAuthors(books, sort, 10);
  setHtml("author-list", rows.map((r, i) => {
    const value = { books: num(r.books), pages: num(r.pages), rating: stars(r.rating) }[sort];
    const unit = { books: r.books === 1 ? "Buch" : "Bücher", pages: "Seiten", rating: "" }[sort];
    const detail = [sort !== "books" ? `${r.books} ${r.books === 1 ? "Buch" : "Bücher"}` : "", sort !== "pages" ? `${num(r.pages)} Seiten` : "",
      sort !== "rating" && r.rating ? `Ø ${stars(r.rating)}` : ""].filter(Boolean).join(" · ");
    const more = r.items.length > MAX_COVERS ? `<span class="cover-more">+${r.items.length - MAX_COVERS}</span>` : "";
    return `<li><span class="ar-rank">${i + 1}</span><div class="ar-main"><div class="ar-head"><strong>${esc(r.author)}</strong>`
      + `<span class="ar-value">${value}${unit ? ` <small>${unit}</small>` : ""}</span></div><span class="ar-detail">${esc(detail)}</span>`
      + `<div class="ar-covers">${r.items.slice(0, MAX_COVERS).map((b) => cover(b, "small")).join("")}${more}</div></div></li>`;
  }).join(""));
  show("author-empty", !rows.length);
  setText("author-sort-note", sort === "rating" ? "Nur Autor:innen mit mindestens zwei bewerteten Büchern." : "");
  const facts = authorFacts(books);
  setText("author-facts", facts.authors ? `Du hast ${facts.authors} verschiedene Autor:innen gelesen. Von ${facts.oneBookShare} % davon kennst du bisher nur ein einziges Buch.` : "");
}
