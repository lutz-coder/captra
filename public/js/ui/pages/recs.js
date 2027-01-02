// Page "Vorschläge". Nothing is computed here.
//
// Everything comes ready from the engine (at night on GitHub, Python: engine/python/wege.py, table wege), loaded
// once per session via /api/engine_state (ui/engine_state.js):
//   - wege:   the lanes to new books, one cover row each with a reason
//   - stapel: "Will ich lesen" (wish list and saved suggestions), sorted ("Jetzt lesen", "eher nicht mehr", all)
//   - passt:  "Passt das zu dir?" – what you are reading and finished last, estimate vs. your stars
//   - profil: your reading profile (tags and publication periods above/below your average, stars per year)
// Plus the search at the top (ui/book_search.js). What you tap opens the book window; at its top are the reason and
// the buttons Will ich lesen / Später / Nicht für mich / Schon gelesen. The buttons go into the settings
// (rec_feedback, all devices) and count at the engine's next run.
//
// The app used to learn and estimate here itself (percent suggestions, reading kinds, hit record).
// That is gone: the time travel test showed that the lanes hit better.

import { READ, TO_READ } from "../../data/books.js";
import { today } from "../../data/dates.js";
import { unhideByKey } from "../../stats/own_books.js";
import { appId, appKey, setAppBook } from "../../stats/app_books.js";
import { TAG_NAMES, hasTag } from "../../stats/dna.js";
import { GENRES, candidateKey } from "../../stats/recommend.js";
import { byAuthorAll, ownCopy } from "../../stats/friends.js";
import { addOtherBooks, closeBook, openBook, setPopupExtra, setPopupShelfActions } from "../book_popup.js";
import { rebuild } from "../book_data.js";
import { cover } from "../covers.js";
import { el, esc, num, on, setHtml, setText } from "../dom.js";
import * as engineState from "../engine_state.js";
import * as toneStore from "../review_tone.js";
import { register, renderCurrentPage, safely } from "../router.js";
import { openSheet } from "../sheet.js";
import { saveSettings, settings, state } from "../state.js";
import { request } from "../sync.js";
import { explainSuggestions } from "./explain.js";
import { drawTaste } from "./recap.js";
import { ROW_SIZE, openList } from "./lists.js";
import { LOCALE, DECIMAL } from "../../i18n.js";
import { sourceHtml } from "../tips.js";
import { shownTitle } from "../titles.js";
import { whoAmI } from "../access.js";
import * as spotify from "../spotify.js";
import { currentProfile } from "../storage.js";
import { shelflessBooks, spotifyAlbumOf } from "../../stats/spotify_progress.js";
import { ownedOf, wantedBooks } from "../../stats/owned.js";
import { groupsOf } from "../../stats/stack_groups.js";
import { formulaNumbers } from "../../stats/rec_formulas.js";

const FOLD_KEY = "lesestatistik_recs_folds";
const LANE_SIZE = 15;   // this many covers per lane on the page, the rest under "Mehr"
let lanesShown = [];   // which cards are collapsed (only on this device)

register("recs", () => {
  safely("Vorschläge", draw, el("page-recs"));
  if (!loaded) {
    loaded = true;
    engineState.load().then(redraw);
  }
});
let loaded = false;

const redraw = () => { if (document.body.dataset.page === "recs") safely("Vorschläge", draw, el("page-recs")); };

// ============================================================
// Zeichnen
// ============================================================

// What stands at the top of the book window: book id → { art: "weg" | "stapel" | "passt", … }
const shown = new Map();

function draw() {
  shown.clear();
  const data = engineState.lanes();
  drawGenreChips();
  drawStack(data);
  const hasLanes = drawLanes(data);
  const empty = el("recs-empty");
  empty.hidden = hasLanes;
  empty.textContent = data ? "Gerade keine Wege (alle Bücher ausgeblendet oder schon bekannt)."
    : !state.books.length ? "Deine ersten Vorschläge kommen mit dem nächsten Rechenlauf (spätestens nachts). Bis dahin oben ein Buch suchen."
    : "Noch nichts vom Rechenwerk da. Es rechnet jede Nacht, oder unten auf „Jetzt neu berechnen“ tippen.";
  drawCheck(data);
  drawProfile(data);
  safely("Geschmack über die Zeit", drawTaste, el("taste-card"));   // in the reading profile
  drawSource();
  setHtml("recs-formulas", explainSuggestions(formulaNumbers(data, DECIMAL)));
  restoreFolds();
}

// ------------------------------------------------------------ register books for the book window

const laneId = (key) => `weg:${key}`;

// Own book (export or app) for an entry from the engine, otherwise null: the same check as the book page ("Bei dir"),
// so a suggestion under another title or edition of a book you read ("Die Sache mit Rachel") never shows
let ownIndex = { books: null, index: null };
function ownBook(b) {
  const same = state.books.find((own) => appKey(own.title, own.author) === appKey(b.title, b.author));
  if (same) return same;
  if (ownIndex.books !== state.books) ownIndex = { books: state.books, index: byAuthorAll(state.books) };
  return ownCopy(otherBook(b), state.books, ownIndex.index);
}

function otherBook(b) {
  return { id: laneId(b.key), title: b.title, author: b.author, year: b.year || null, pages: b.pages || null, isbn: b.isbn || "",
    image: b.image || "", shelf: "", series_name: b.series_name || "", series_number: b.series_number || null,
    titles: b.titles || null, lang: recLang() };   // German and English title, the chosen language (ui/titles.js)
}

// the language chosen in the filter ("" = all, titles in the language of the interface)
const recLang = () => (settings.rec_lang === "de" || settings.rec_lang === "en" ? settings.rec_lang : "");
const spotifyOf = (b) => spotifyAlbumOf(b, recLang());

// ------------------------------------------------------------ lanes

function inGenres(b, genres) {
  if (!genres.length) return true;
  const dna = { tags: b.tags || [] };
  return GENRES.some(([id, , test]) => genres.includes(id) && test(dna)) || genres.some((g) => hasTag(dna, g));
}

// what you have read, started or dropped in the meantime drops out right away, not only at night
function stillOpen(b) {
  const own = (settings.app_books || {})[b.key] || (settings.app_books || {})[appKey(b.title, b.author)];
  if (own && own.shelf !== TO_READ) return false;
  const mine = ownBook(b);
  return !mine || mine.shelf === TO_READ;
}

// what is on "Will ich lesen" (wish list or saved) stands at the top, not again in the lanes
function onSavedList(b) {
  const fb = (settings.rec_feedback || {})[b.key];
  if (fb && fb[0] === "saved") return true;
  const own = (settings.app_books || {})[b.key] || (settings.app_books || {})[appKey(b.title, b.author)];
  if (own) return own.shelf === TO_READ;
  const mine = ownBook(b);
  return Boolean(mine && mine.shelf === TO_READ);
}

// Tile with a cover (reason and buttons are in the book window)
function tile(book, extra = "") {
  return `<li class="recs-tile" title="${esc(`${shownTitle(book)} von ${book.author}`)}" data-book-info="${esc(book.id)}">${cover(book)}${extra}</li>`;
}

const spotifyBadge = (b) => (spotifyOf(b) ? '<span class="recs-tile-badge spotify">Spotify</span>' : "");

// "Mehr" opens a page of its own (like "alle anzeigen" on the start page), always loading more at the bottom
function openMore(title, books) {
  openList("books", { title, sub: "", books });
}

const laneBooks = (w, genres, hidden) => [...w.books, ...(w.more || [])]
  .filter((b) => !hidden[b.key] && stillOpen(b) && !onSavedList(b) && inGenres(b, genres) && (!settings.rec_audio || spotifyOf(b)));

function drawLanes(data) {
  const box = el("recs-lanes");
  const spotifyLane = spotifyRow();   // also before the engine's first lanes
  if (!data || !Array.isArray(data.lanes) || !data.lanes.length) {
    box.hidden = !spotifyLane;
    box.innerHTML = spotifyLane;
    return false;   // "Noch nichts vom Rechenwerk da" stays
  }
  const genres = settings.rec_genres || [];
  const hidden = settings.rec_feedback || {};
  const lanes = data.lanes.map((w) => ({ ...w, all_items: laneBooks(w, genres, hidden) })).filter((w) => w.all_items.length);
  addOtherBooks(data.lanes.flatMap((w) => [...w.books, ...(w.more || [])].map(otherBook)));
  lanesShown = lanes;
  // a profile without its own engine run yet gets the start suggestions (engine/python/lanes.py start_lanes)
  const start = data.start ? '<p class="note">Start-Vorschläge: was gerade beliebt ist und was andere hier mögen. Ab dem nächsten Rechenlauf passend zu dir.</p>' : "";
  const filter = start + (genres.length ? `<p class="note">Nur ${esc(genres.map((g) => GENRES.find(([id]) => id === g)?.[1] || g).join(", "))} (Filter).</p>` : "")
    + (settings.rec_audio ? '<p class="note">Nur Bücher, die es gratis als Hörbuch auf Spotify gibt (Filter).</p>' : "");
  const head = '<div class="recs-filter-bar lanes-bar">'
    + '<button type="button" class="recs-filter-btn" data-wege-filter><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>Filter</button>'
    + `<span class="note">Stand ${esc(time(data.computed || Date.now()))}</span></div>`;
  // Less text: only the name of the lane, no number, no explanation (that is at the bottom under
  // "So entstehen die Vorschläge", the reason per book in the book window). "Mehr" at the end of every row.
  box.innerHTML = head + filter + spotifyLane + (lanes.length ? lanes.map((w, i) => {
    const first = w.all_items.slice(0, LANE_SIZE);
    const tiles = first.map((b) => {
      const book = otherBook(b);
      shown.set(book.id, { match_kind: "lane", lane: w, b });
      return tile(book, spotifyBadge(b));
    }).join("");
    const more = w.all_items.length > first.length
      ? `<li class="recs-tile recs-more"><button type="button" data-lane-more="${i}"><span>Mehr</span><span class="chev"></span></button></li>` : "";
    return `<section class="genre-row lane"><h2 class="section-title"><button type="button" class="section-link" data-lane-more="${i}">${esc(w.name)}<span class="chev"></span></button></h2>`
      + `<ol class="recs-row">${tiles}${more}</ol></section>`;
  }).join("") : '<p class="note">Mit diesem Filter ist in keinem Weg ein Buch. Ändere ihn unter „Filter“.</p>');
  box.hidden = false;
  return true;
}

// ------------------------------------------------------------ audiobooks on your Spotify playlists

const SPOTIFY_LANE = { name: "Auf deinen Spotify-Playlists" };

// Your audiobook playlists that are no book of yours yet (stats/spotify_progress.js shelflessBooks): tap → book
// window → "Will ich lesen". Their progress is already counted, so it is there once the book is yours. Sorted by the
// engine's star estimate (it looks them up like your books: lanes.spotify), unknown ones last. Only in your own profile.
export function spotifyBooks(playlists, links, books, stars = {}) {
  return shelflessBooks(playlists, links, books)
    .map((b) => ({ key: appKey(b.title, b.author), title: b.title, author: b.author, source: "", playlistId: b.playlistId,
      stars: stars[candidateKey(b.title, b.author)] ?? null,
      reason: `als Playlist „${b.playlist}“ bei Spotify gespeichert${b.pct ? `, ${b.pct} % gehört` : ""}` }))
    .sort((x, y) => (y.stars ?? -1) - (x.stars ?? -1));
}

function spotifyRow() {
  if (!whoAmI().profile || whoAmI().profile !== currentProfile()) return "";
  const list = spotifyBooks(spotify.all(), settings.spotify_links || {}, state.books, (engineState.lanes() || {}).spotify || {})
    .filter((b) => stillOpen(b) && !(settings.rec_feedback || {})[b.key]);
  if (!list.length) return "";
  addOtherBooks(list.map(otherBook));
  spotifyShown = list;
  const tiles = list.slice(0, LANE_SIZE).map((b) => {
    const book = otherBook(b);
    shown.set(book.id, { match_kind: "lane", lane: SPOTIFY_LANE, b });
    return tile(book, '<span class="recs-tile-badge spotify">Spotify</span>');
  }).join("");
  // like every lane: the title and "Mehr" open a page with all of them, in the same order (estimated stars)
  const more = list.length > LANE_SIZE
    ? '<li class="recs-tile recs-more"><button type="button" data-spotify-more><span>Mehr</span><span class="chev"></span></button></li>' : "";
  return `<section class="genre-row lane"><h2 class="section-title"><button type="button" class="section-link" data-spotify-more>${esc(SPOTIFY_LANE.name)}<span class="chev"></span></button></h2>`
    + `<ol class="recs-row">${tiles}${more}</ol></section>`;
}
let spotifyShown = [];

// ------------------------------------------------------------ "Will ich lesen" (from the engine)

function stackBook(b) {
  const own = ownBook(b);
  // your app entry, but with the engine's Hardcover image for the cover if it has none
  if (own) return own.image || !b.image ? own : { ...own, image: b.image };
  const other = otherBook(b);
  addOtherBooks([other]);
  return other;
}

function stackTile(b) {
  const book = stackBook(b);
  shown.set(book.id, { match_kind: "stack", b });
  return tile(book, spotifyBadge(b) + sourceHtml(book));
}

// The last row of the page behind "Will ich lesen": what you own already, by estimated stars like the others (what the
// engine has not seen yet at the end), and the button to sort the books you have not answered (pages/formats.js, view "owned")
function ownedRow(asBook) {
  const wanted = wantedBooks(state.books);
  const atHome = new Map(wanted.filter((b) => ownedOf(b, settings.owned) === "yes").map((b) => [b.id, b]));
  const sorted = [...stackShown, ...stackHidden].filter((b) => atHome.has(stackBook(b).id));
  const ids = new Set(sorted.map((b) => stackBook(b).id));
  const rest = [...atHome.values()].filter((b) => !ids.has(b.id));
  const left = wanted.filter((b) => !ownedOf(b, settings.owned)).length;
  return {
    name: "Hast du schon zu Hause", books: [...sorted.map(asBook), ...rest],
    tiles: [...sorted.map(stackTile), ...rest.map((b) => tile(b, sourceHtml(b)))].slice(0, ROW_SIZE).join(""),
    foot: left ? `<p class="owned-sort"><button type="button" class="pill" data-page="formats" data-view="owned">Sortieren</button><small>noch ${num(left)} offen</small></p>` : "",
  };
}

// Saved list at the very top (sorted, what you will probably like most first; later volumes whose
// predecessor is long ago at the back), "Lies lieber nicht mehr" as the last section above the grey part
let stackShown = [];
let stackHidden = [];    // below, "Lies lieber nicht mehr"
let stackGroupsShown = [];
const GROUP_SIZE = 10;   // covers in the row "Will ich lesen", all of them (by reason) behind "Mehr"

function drawStack(data) {
  const card = el("recs-stack-card");
  const st = data && data.stack;
  const all = st && Array.isArray(st.all_items) ? st.all_items.filter((b) => stillOpen(b) && !(b.saved && !(settings.rec_feedback || {})[b.key])) : [];
  const notKeys = new Set(st && Array.isArray(st.rather_not) ? st.rather_not : []);
  const top = [...all.filter((b) => !notKeys.has(b.key) && !b.sequel), ...all.filter((b) => !notKeys.has(b.key) && b.sequel)];
  const notAnymore = all.filter((b) => notKeys.has(b.key));
  stackShown = top;
  stackHidden = notAnymore;
  card.hidden = !top.length;
  setText("recs-stack-count", top.length ? String(top.length) : "");
  stackGroupsShown = groupsOf(top, (st && st.groups) || []);
  // one row (the best by estimated stars); the groups by reason are on the page behind the arrow and "Mehr"
  setHtml("recs-stack", `<ol class="recs-row">${top.slice(0, GROUP_SIZE).map(stackTile).join("")}`
    + (top.length > GROUP_SIZE ? '<li class="recs-tile recs-more"><button type="button" data-recs-list="saved"><span>Mehr</span><span class="chev"></span></button></li>' : "")
    + "</ol>");
  el("recs-notmore-card").hidden = !notAnymore.length;
  setHtml("recs-notmore", notAnymore.map(stackTile).join(""));
}

// ------------------------------------------------------------ Passt das zu dir? (from the engine)

const comma = (v, digits = 1) => Number(v).toFixed(digits).replace(".", DECIMAL).replace(/,0+$/, "");
const starText = (v) => `${comma(Math.round(v * 4) / 4, 2)} ★`;

// one row per book, on the right only the estimate and (for finished ones) your stars
function checkRow(b) {
  const book = (b.id && (state.books.find((x) => String(x.id) === String(b.id)))) || stackBook(b);
  shown.set(book.id, { match_kind: "fits", b });
  const mark = b.finished ? (b.correct ? "✓" : b.your > b.stars ? "↑" : "↓") : "";
  const right = b.finished
    ? `<span class="check-stars ${b.correct ? "ok" : "off"}">${starText(b.your)} <i>${mark}</i></span><small>geschätzt ${starText(b.stars)}</small>`
    : `<span class="check-stars">ca. ${starText(b.stars)}</span>`;
  return `<li data-book-info="${esc(book.id)}">${cover(book, "small")}<div><strong translate="no">${esc(shownTitle(book))}</strong>`
    + `<span>${esc(b.author)}</span></div><div class="check-right">${right}</div></li>`;
}

function drawCheck(data) {
  const items = data && Array.isArray(data.fits) ? data.fits : [];
  el("recs-check-card").hidden = !items.length;
  if (!items.length) return;
  const reading = items.filter((b) => !b.finished);
  const finished = items.filter((b) => b.finished);
  setHtml("recs-check-reading", reading.map(checkRow).join(""));
  setHtml("recs-check-finished", finished.map(checkRow).join(""));
  el("recs-check-reading-head").hidden = !reading.length;
  el("recs-check-finished-head").hidden = !finished.length;
  setText("recs-check-count", `${items.length} Bücher`);
  const right = finished.filter((b) => b.correct).length;
  setText("recs-check-sum", finished.length ? `Schätzung ±½ ★: ${right} von ${finished.length}` : "");
}

// ------------------------------------------------------------ reading profile (from the engine)

const signed = (v) => `${v > 0.005 ? "+" : v < -0.005 ? "−" : "±"}${comma(Math.abs(v), 2)} ★`;
const tagName = (t) => TAG_NAMES[t] || t;

function bars(list, cls) {
  if (!list.length) return '<li class="muted">noch nichts Deutliches</li>';
  const max = Math.max(0.05, ...list.map((x) => Math.abs(x.plus)));
  return list.map((x) => `<li><span>${esc(x.label)} <small class="muted">${x.books} Bücher, ${signed(x.plus)}</small></span>`
    + `<span class="recs-bar ${cls}"><i style="width:${Math.round((100 * Math.abs(x.plus)) / max)}%"></i></span></li>`).join("");
}

function themeList(counts, cls) {
  const list = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (!list.length) return '<p class="muted">noch nichts</p>';
  const max = list[0][1];
  return `<ul class="recs-bars ${cls}">${list.map(([key, n]) => `<li><span>${esc(toneStore.THEME_NAMES[key] || key)} <small class="muted">${n}×</small></span>`
    + `<span class="recs-bar"><i style="width:${Math.round((100 * n) / max)}%"></i></span></li>`).join("")}</ul>`;
}

function drawProfile(data) {
  const p = data && data.profile;
  if (!p) {
    setText("recs-profile-sub", "Ab 15 Büchern mit Sternen und Buch-DNA.");
    setHtml("recs-profile", "");
    setHtml("recs-insights", "");
    return;
  }
  setText("recs-profile-sub", `Dein Ø ${comma(p.mean_value, 2)} ★ · ${p.books} Bücher`);
  const label = (x) => ({ ...x, label: tagName(x.word) });
  setHtml("recs-profile", '<div class="recs-profile-col"><h3>Gefällt dir eher</h3>'
    + `<ul class="recs-bars like">${bars(p.likes.map(label), "like")}</ul></div>`
    + '<div class="recs-profile-col"><h3>Gefällt dir eher weniger</h3>'
    + `<ul class="recs-bars dislike">${bars(p.fewer.map(label), "dislike")}</ul></div>`);
  const parts = [];
  if (p.eras && p.eras.length > 1) {
    parts.push(`<section class="recs-insight"><h3>Wann deine Bücher erschienen sind</h3><ul class="recs-bars">${bars(p.eras.map((x) => ({ ...x, label: x.time_value })), "")}</ul></section>`);
  }
  if (p.years && p.years.length > 1) {
    parts.push(`<section class="recs-insight"><h3>Dein Bewerten über die Zeit</h3><p class="note">${p.years.map((j) => `${esc(j.year)}: ${comma(j.mean_value, 2)} ★ (${j.books})`).join(" · ")}</p></section>`);
  }
  // Praise and criticism from your reviews (counted here, the AI did the sorting at night)
  const themes = toneStore.themes(state.books);
  if (themes.read && (Object.keys(themes.praise).length || Object.keys(themes.critique).length)) {
    parts.push(`<section class="recs-insight"><h3>Was du in Rezensionen lobst</h3>${themeList(themes.praise, "like")}</section>`
      + `<section class="recs-insight"><h3>Was du kritisierst</h3>${themeList(themes.critique, "dislike")}</section>`);
  }
  setHtml("recs-insights", parts.join(""));
}

// ------------------------------------------------------------ state and "Jetzt neu berechnen"

let rerun = { state: "", note: "" };   // "", "starting", "running", "failed"
const time = (ms) => new Date(ms).toLocaleString(LOCALE, { weekday: "short", hour: "2-digit", minute: "2-digit" });

function drawSource() {
  const updated = engineState.current();
  const data = engineState.lanes();
  const when = data && data.computed ? data.computed : updated && updated.computed;
  const text = when ? `Berechnet ${time(when)}` : "Das Rechenwerk hat noch nichts gespeichert.";
  if (rerun.state === "starting" || rerun.state === "running") {
    setHtml("recs-source", `${esc(text)} <span class="recs-rerun">${esc(rerun.note || "Das Rechenwerk rechnet gerade neu …")}</span>`);
    return;
  }
  const note = rerun.note ? ` <span class="recs-rerun">${esc(rerun.note)}</span>` : "";
  setHtml("recs-source", `${esc(text)} <button type="button" class="link-button" id="recs-relearn">Jetzt neu berechnen</button>${note}`);
}

const POLL_MS = 20_000;
const POLL_MAX = 60;   // wait at most 20 minutes (the run with lookups takes a while)
async function relearn() {
  rerun = { state: "starting", note: "Starte das Rechenwerk …" };
  drawSource();
  let result;
  try {
    result = await request("POST", "api/engine");
  } catch (error) {
    result = { ok: false, error: error.message };
  }
  if (!result.ok) {
    rerun = { state: "failed", note: result.ready === false ? "Das Rechenwerk ist noch nicht eingerichtet (engine/README.md)."
      : `Ließ sich nicht starten (${result.error || "unbekannter Fehler"}).` };
    drawSource();
    return;
  }
  const startedAt = Date.now();
  rerun = { state: "running", note: "Wird neu berechnet …" };
  drawSource();
  for (let i = 0; i < POLL_MAX; i++) {
    await new Promise((resolve) => { setTimeout(resolve, POLL_MS); });
    let status;
    try { status = await request("GET", "api/engine"); } catch { continue; }
    if (status.status !== "completed" || !(status.started >= startedAt - 60_000)) continue;
    if (status.conclusion !== "success") {
      rerun = { state: "failed", note: "Der Lauf ist fehlgeschlagen. Bei GitHub unter Actions steht, warum." };
      drawSource();
      return;
    }
    await engineState.load({ again: true });
    rerun = { state: "", note: "" };
    redraw();
    return;
  }
  rerun = { state: "", note: "Das Rechenwerk braucht länger als sonst. Schau später nochmal rein." };
  drawSource();
}

// ------------------------------------------------------------ filter (genres, language, audiobook)

const REC_LANGS = [["any", "Alle"], ["de", "Deutsch"], ["en", "Englisch"]];

function drawGenreChips() {
  const chosen = settings.rec_genres || [];
  setHtml("recs-genres", GENRES.map(([id, label]) => `<button type="button" class="pill${chosen.includes(id) ? " active" : ""}" data-rec-genre="${id}">${esc(label)}</button>`).join(""));
  const lang = recLang() || "any";
  setHtml("recs-lang", REC_LANGS.map(([id, label]) => `<button type="button" class="pill${lang === id ? " active" : ""}" data-rec-lang="${id}">${esc(label)}</button>`).join(""));
  setHtml("recs-audio", `<button type="button" class="pill${settings.rec_audio ? " active" : ""}" data-rec-audio>Gratis auf Spotify</button>`);
}

function openFilter() {
  const panel = el("recs-filter-panel");
  const sheet = openSheet("Worauf hast du Lust?", () => { el("recs-filter-holder").appendChild(panel); });
  sheet.chart.remove();   // there is no chart here
  sheet.list.appendChild(panel);
}

// ------------------------------------------------------------ remember folds

function folds() {
  try { return JSON.parse(localStorage.getItem(FOLD_KEY) || "{}") || {}; } catch { return {}; }
}

// data-fold-now remembers expanding and collapsing only for this visit
const foldsNow = {};
function restoreFolds() {
  const saved = folds();
  for (const card of document.querySelectorAll("#page-recs [data-fold]")) {
    const name = card.dataset.fold;
    if (name in saved) card.open = saved[name];
  }
  for (const card of document.querySelectorAll("#page-recs [data-fold-now]")) card.open = Boolean(foldsNow[card.dataset.foldNow]);
}

function rememberFold(card) {
  if (card.dataset.foldNow) { foldsNow[card.dataset.foldNow] = card.open; return; }
  const saved = folds();
  saved[card.dataset.fold] = card.open;
  try { localStorage.setItem(FOLD_KEY, JSON.stringify(saved)); } catch { /* egal */ }
}

// ============================================================
// Book window: reason and buttons at the top
// ============================================================

const ICONS = {
  saved: '<svg viewBox="0 0 24 24"><path d="M6 4h12v17l-6-4-6 4z"/></svg>',
  later: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  never: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  read: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
};

const button = (action, label, icon = action) => `<button type="button" class="recs-action" data-rec-action="${action}">${ICONS[icon]}<span>${label}</span></button>`;

function actionsHtml(b, { saved = false, mine = false } = {}) {
  const buttons = saved ? button("forget", "Von „Will ich lesen“ nehmen", "never")
    : button("saved", "Will ich lesen") + button("later", "Später") + button("never", "Nicht für mich");
  // "Schon früher gelesen" adds the book without a date to your books
  const read = mine ? "" : button("read", "Schon gelesen");
  return `<div class="recs-actions" data-rec-key="${esc(b.key)}" data-rec-title="${esc(b.title)}" data-rec-author="${esc(b.author)}">${buttons}${read}</div>`;
}

// In the book window a suggestion's choice sits in "Bei dir": the shelves ("Will ich lesen", "Gelesen" …) plus
// "Später" and "Nicht für mich" right under them. Before 4.12.2 "Will ich lesen" was there twice.
function popupActions(book) {
  const entry = shown.get(book.id);
  if (!entry || entry.match_kind !== "lane") return "";
  const b = entry.b;
  return `<div class="recs-actions bp-rec-actions" data-rec-key="${esc(b.key)}" data-rec-title="${esc(b.title)}" data-rec-author="${esc(b.author)}">`
    + button("later", "Später") + button("never", "Nicht für mich") + "</div>";
}

// A shelf tapped in the book window of a suggestion: "Will ich lesen" counts as saved (learning signal, as the button did)
function popupShelf(book, shelf) {
  const entry = shown.get(book.id);
  if (!entry || entry.match_kind !== "lane" || shelf !== TO_READ) return;
  const b = entry.b;
  settings.rec_feedback = { ...(settings.rec_feedback || {}), [b.key]: ["saved", today(), b.title, b.author, "shelf"] };
}

const tagsHtml = (b) => (b.tags || []).map((t) => TAG_NAMES[t]).filter(Boolean).slice(0, 4).map((w) => `<span class="recs-tag">${esc(w)}</span>`).join("");
const reasonHtml = (text) => (text ? `<ul class="recs-reasons"><li>${esc(text[0].toUpperCase() + text.slice(1))}</li></ul>` : "");
const onlineText = (b) => (b.online ? `online ★ ${comma(b.online, 1)}` : "");

function detailHtml(entry) {
  const { match_kind, b } = entry;
  if (match_kind === "lane") {
    const facts = [entry.lane.name, b.source === "tbr" ? "von „Will ich lesen“" : b.source && !["catalog", "pool"].includes(b.source) ? b.source : "", onlineText(b)].filter(Boolean).join(" · ");
    const album = spotifyOf(b);
    const sp = album
      ? `<p class="note"><a href="${esc(album.link)}" target="_blank" rel="noopener">Gratis auf Spotify${album.name ? `: ${esc(album.name)}` : ""}</a></p>` : "";
    const tags = tagsHtml(b);
    return '<div class="bp-rec">'
      + `<div class="recs-head"><p class="recs-facts">${esc(facts)}</p></div>`
      + (tags ? `<div class="recs-tags">${tags}</div>` : "") + reasonHtml(b.reason) + sp + "</div>";   // buttons: in "Bei dir" (popupActions)
  }
  if (match_kind === "stack") {
    const facts = [b.wishlist || b.saved ? "auf „Will ich lesen“" : "", onlineText(b)].filter(Boolean).join(" · ");
    const own = (settings.app_books || {})[appKey(b.title, b.author)];
    const removable = b.saved || (own && own.shelf === TO_READ);
    const mine = ownBook(b);
    return '<div class="bp-rec">'
      + `<div class="recs-head"><p class="recs-facts">${esc(facts)}</p></div>` + reasonHtml(b.reason)
      + (removable ? actionsHtml(b, { saved: true, mine: Boolean(mine && mine.shelf !== TO_READ) }) : "") + "</div>";
  }
  // passt
  const line = b.finished
    ? `Geschätzt ${starText(b.stars)} · deine ${starText(b.your)}${b.correct ? " ✓" : ""}`
    : `Geschätzt ${starText(b.stars)}`;
  return `<div class="bp-rec"><p class="recs-facts">${esc(line)}</p>${reasonHtml(b.reason)}</div>`;
}

// ============================================================
// Bedienung
// ============================================================

function feedback(key, value) {
  const next = { ...(settings.rec_feedback || {}) };
  if (value) next[key] = value;
  else delete next[key];
  settings.rec_feedback = next;
  saveSettings();
  redraw();
}

// "Schon gelesen" → into the app as read without a date, then open your own book (give stars)
function markRead(box) {
  const entry = [...shown.values()].find((e) => e.b && e.b.key === box.dataset.recKey);
  const b = entry ? entry.b : { title: box.dataset.recTitle, author: box.dataset.recAuthor };
  settings.app_books = setAppBook(settings.app_books, { title: b.title, author: b.author, pages: b.pages, year: b.year, isbn: b.isbn, image: b.image },
    { shelf: READ, undated: true }, today());
  settings.hidden_books = unhideByKey(settings.hidden_books, b);
  saveSettings();
  rebuild();
  renderCurrentPage();
  const mine = state.books.find((x) => appKey(x.title, x.author) === appKey(b.title, b.author));
  openBook(mine ? mine.id : appId(appKey(b.title, b.author)));
}

// "Merken" = "Will ich lesen" (one list since 4.5): the book goes on your to-read shelf in the app,
// "Nicht mehr merken" takes the app entry away again (a Goodreads to-read book stays where it is)
function toWantToRead(box, on) {
  const entry = [...shown.values()].find((e) => e.b && e.b.key === box.dataset.recKey);
  const b = entry ? entry.b : { title: box.dataset.recTitle, author: box.dataset.recAuthor };
  const key = appKey(b.title, b.author);
  const own = (settings.app_books || {})[key];
  if (on) {
    const back = unhideByKey(settings.hidden_books, b);
    const wasDeleted = Object.keys(back).length !== Object.keys(settings.hidden_books || {}).length;
    settings.hidden_books = back;
    if (!wasDeleted && (own || ownBook(b))) return;
    settings.app_books = setAppBook(settings.app_books, { title: b.title, author: b.author, pages: b.pages, year: b.year, isbn: b.isbn, image: b.image },
      { shelf: TO_READ }, today());
  } else {
    if (!own || own.shelf !== TO_READ) return;
    settings.app_books = setAppBook(settings.app_books, b, null, today());
  }
  rebuild();
}

export function setup() {
  on("click", "[data-rec-genre]", (event, btn) => {
    const id = btn.dataset.recGenre;
    const genres = settings.rec_genres || [];
    settings.rec_genres = genres.includes(id) ? genres.filter((g) => g !== id) : [...genres, id];
    saveSettings();
    drawGenreChips();
    redraw();
  });
  on("click", "[data-rec-lang]", (event, btn) => {
    settings.rec_lang = btn.dataset.recLang;
    saveSettings();
    drawGenreChips();
    redraw();
  });
  on("click", "[data-rec-audio]", () => {
    settings.rec_audio = !settings.rec_audio;
    saveSettings();
    drawGenreChips();
    redraw();
  });
  setPopupExtra((book) => (shown.has(book.id) ? detailHtml(shown.get(book.id)) : ""));
  setPopupShelfActions(popupActions, popupShelf);
  on("click", "[data-rec-action]", (event, btn) => {
    const box = btn.closest("[data-rec-key]");
    const action = btn.dataset.recAction;
    if (action === "read") { markRead(box); return; }
    if (btn.closest("#book-popup")) closeBook();
    if (action === "saved" || action === "forget") toWantToRead(box, action === "saved");
    feedback(box.dataset.recKey, action === "forget" ? null
      : [action, today(), box.dataset.recTitle, box.dataset.recAuthor, ...(action === "saved" ? ["shelf"] : [])]);
  });
  on("click", "#recs-relearn", relearn);
  on("click", "[data-wege-filter]", openFilter);
  // "Mehr" on a lane or on the saved list → a page of its own with all books, loading more at the bottom
  on("click", "[data-lane-more]", (event, btn) => {
    const w = lanesShown[Number(btn.dataset.laneMore)];
    if (!w) return;
    // with the Spotify mark as in the row (lists.js shows book.spotify)
    const books = w.all_items.map((b) => { const book = otherBook(b); shown.set(book.id, { match_kind: "lane", lane: w, b }); return { ...book, spotify: spotifyOf(b) }; });
    openMore(w.name, books);
  });
  on("click", "[data-spotify-more]", () => {
    const books = spotifyShown.map((b) => { const book = otherBook(b); shown.set(book.id, { match_kind: "lane", lane: SPOTIFY_LANE, b }); return { ...book, spotify: { link: `https://open.spotify.com/playlist/${b.playlistId}` } }; });
    openMore(SPOTIFY_LANE.name, books);
  });
  // "Will ich lesen" → a page of rows like this one: "Alle" first, then one row per reason; each row's arrow or
  // "Mehr" opens all its books (pages/lists.js)
  on("click", "[data-recs-list]", () => {
    const asBook = (b) => { const book = stackBook(b); shown.set(book.id, { match_kind: "stack", b }); return { ...book, spotify: spotifyOf(b) }; };
    const row = (name, items) => ({ name, books: items.map(asBook), tiles: items.slice(0, ROW_SIZE).map(stackTile).join("") });
    const groups = stackGroupsShown.length > 1 ? stackGroupsShown : [];
    const rows = () => [row("Alle", stackShown), ...groups.map((g) => row(g.name, g.books)), ownedRow(asBook)]
      .filter((r) => r.books.length || r.foot);
    openList("books", { title: "Will ich lesen", sub: "", rows });
  });
  el("page-recs").addEventListener("toggle", (event) => {
    const card = event.target;
    if (card.dataset && (card.dataset.fold || card.dataset.foldNow)) rememberFold(card);
  }, true);
}
