// The profile page: one page per person, yours too. What they read now, the book they recommend, their "Lesetyp"
// from the book DNA, times and places, what they want to read, whom they follow, what they read last (likes and
// comments). No counts of followers, no comparison: that is behind "Du und …" (pages/compare.js).
// Everyone but the admin sees the others only like this (ui/access.js mayOpen).
//
// Profiles lead to profiles, so the page keeps its own trail: "‹" and the back gesture go one step back.
// Calculations: stats/profile_page.js, data of the others: ui/friends.js.

import { READING, TO_READ } from "../../data/books.js";
import { today } from "../../data/dates.js";
import { LANG, t } from "../../i18n.js";
import { setAppBook } from "../../stats/app_books.js";
import { byAuthorAll, ownCopy } from "../../stats/friends.js";
import { heardInYear } from "../../stats/formats.js";
import { personal } from "../../stats/highlights.js";
import * as calc from "../../stats/profile_page.js";
import { targetOf } from "../../stats/reactions.js";
import { canEdit } from "../access.js";
import { rebuild } from "../book_data.js";
import { countryName, loadWorld, worldLoaded } from "../charts/world_map.js";
import { cover } from "../covers.js";
import * as dna from "../dna.js";
import { el, esc, num, on, scroller, setHtml, starIcons, stars } from "../dom.js";
import * as follow from "../follow.js";
import { currentBooks } from "../forecasts.js";
import * as friendData from "../friends.js";
import * as log from "../log.js";
import { clearSearch, facesHtml, keepSearch, searchHtml } from "../people.js";
import * as places from "../places.js";
import { allProfiles, avatarHtml } from "../profiles.js";
import * as rx from "../reactions.js";
import { TAB_OF, backName, goBack, keeps, register, renderCurrentPage, showPage } from "../router.js";
import { allProgress } from "../spotify.js";
import { saveSettings, settings, state } from "../state.js";
import { currentProfile } from "../storage.js";
import { shownTitle } from "../titles.js";
import { compareHtml, firstName, offer, titleHtml } from "./compare.js";
import { openList } from "./lists.js";

const NOW = 3;             // books in "Liest gerade", the rest unfolds
const SHELF = 12;          // covers in "Will lesen", the rest behind "alle"
const LAST = 5;            // rows in "Zuletzt gelesen"
const LOOK_UP = 150;       // book DNA and countries: of the newest read books, enough for a picture of the person

// ============================================================ opening and going back

const trail = [];          // [{ key, id, compare, scroll, allNow }], the last one is open
let lastKey = 0;
const top = () => trail.at(-1);

export function openProfile(id, { compare = false } = {}) {
  if (!allProfiles().some((p) => p.id === id)) return;
  if (state.page === "profile" && top()) {
    if (top().id === id && top().compare === compare) return;
    top().scroll = scroller().scrollTop;
  } else {
    trail.length = 0;   // the profiles before belong to another visit (router.js keeps them for the way back)
    TAB_OF.profile = state.page in TAB_OF ? TAB_OF[state.page] : "explore";   // which tab at the bottom lights up
  }
  lastKey = Math.max(Date.now(), lastKey + 1);   // unique, also against older entries of the browser history
  trail.push({ key: lastKey, id, compare, scroll: 0 });
  history.pushState({ profile: lastKey }, "");
  clearSearch();
  showPage("profile");
  scroller().scrollTo(0, 0);
}

function wentBack() {
  // something on top was closed (book page, list): the entry of this page is the current one again
  if (state.page !== "profile" || !top() || (history.state && history.state.profile === top().key)) return;
  trail.pop();
  clearSearch();
  if (!top()) { goBack(); return; }   // the page before the first profile
  const { scroll } = top();
  renderCurrentPage();
  setTimeout(() => scroller().scrollTo(0, scroll), 30);
}

const nameOf = (id) => (id === currentProfile() ? "Dein Profil" : firstName(profileOf(id)));

const profileOf = (id) => allProfiles().find((p) => p.id === id);

// ============================================================ the page

// Everything the cards need about the person, or null while the books are not here yet
function dataOf(id) {
  if (id === currentProfile()) return { own: true, books: state.books, current: currentBooks(), progress: allProgress(), places: settings.places, formats: settings.formats };
  const p = friendData.person(id);
  if (!p) return null;
  const current = p.current && p.current.length ? p.current : p.books.filter((b) => b.shelf === READING);
  return { own: false, person: p, books: p.books, current, progress: calc.progressFrom(p.settings, [...p.books, ...current]), places: p.settings.places, formats: p.settings.formats };
}

const failed = new Set();     // books not reachable
register("profile", () => {
  const open = top();
  const profile = open && profileOf(open.id);
  if (!profile) { showPage("overview"); return; }
  // someone is writing a comment: a redraw from the background would take the text away
  const field = document.activeElement;
  if (field && field.closest("#page-profile .rx-form") && field.value && !field.disabled) return;
  const data = dataOf(open.id);
  const own = open.id === currentProfile();
  const back = document.querySelector("#page-profile .view-back");
  back.hidden = false;
  back.querySelector("span").textContent = trail.length > 1 ? nameOf(trail.at(-2).id) : backName() || "Übersicht";
  setHtml("profile-action", own ? (canEdit(open.id) ? '<button type="button" class="pill" data-profile-edit>Bearbeiten</button>' : "") : open.compare ? "" : follow.buttonHtml(open.id));
  el("mini-title").textContent = profile.name;
  keepSearch(() => setHtml("profile-body", open.compare && data && !own ? compareHtml(data.person) : bodyHtml(profile, data, own)));
  if (!own) {
    friendData.loadPerson(open.id, renderCurrentPage).then(() => failed.delete(open.id)).catch((error) => {
      log.warning(`Profil nicht geladen: ${error.message}`);
      if (!failed.has(open.id) && !friendData.person(open.id)) { failed.add(open.id); renderCurrentPage(); }
    });
  }
  if (data) lookUp(open.id, data);
  rx.load();
});

// Book DNA and countries of their books, once per person
const looked = new Set();
async function lookUp(id, data) {
  const books = calc.recent(data.books).slice(0, LOOK_UP);
  if (looked.has(id) || !books.length) return;
  looked.add(id);
  const redraw = () => { if (state.page === "profile" && top() && top().id === id) renderCurrentPage(); };
  if (!worldLoaded()) await loadWorld().then(redraw).catch(() => {});
  for (const store of [dna, places]) {
    if (store.isLoading()) await store.load([], () => {});   // still busy with other books
    if (books.some((b) => !(b.id in store.known()))) await store.load(books, redraw);
  }
}

function bodyHtml(profile, data, own) {
  const you = follow.publicSettings(profile.id);
  const name = firstName(profile);
  const year = today().slice(0, 4);
  const count = data ? calc.readInYear(data.books, year) : 0;
  const heard = data ? heardInYear(data.books, data.formats || {}, Number(year)) : 0;
  const parts = [`<div class="pp-head"><span class="avatar pp-photo">${avatarHtml(profile)}</span><div><h1 translate="no">${esc(profile.name)}</h1>`
    + (data ? countHtml(count, calc.goalOf(you, year), heard) : "")
    + (you.about ? `<p class="pp-quote" translate="no">„${esc(you.about)}“</p>` : "") + "</div></div>"];
  if (!data) parts.push(`<p class="note">${failed.has(profile.id) ? "Gerade nicht erreichbar, versuch es später nochmal." : "Lädt …"}</p>`);
  else {
    const pair = nowCard(data) + tipCard(you.tip || calc.defaultTip(data.books), data.books, name, own, profile.id);
    parts.push(pair && `<div class="pp-pair">${pair}</div>`, typeCard(data, own), highlightCards(data), timesCard(data), wantCard(data, name, own));
  }
  parts.push(followsCard(profile.id, name, own));
  if (data) parts.push(lastCard(data, profile.id));
  if (!own && data && data.books.length) {
    parts.push(`<button type="button" class="card pp-link" data-compare="${esc(profile.id)}"><b>Du und ${esc(name)}</b><span class="chev"></span></button>`);
  }
  if (!own) parts.push(searchHtml());
  return parts.join("");
}

// "48 von 60 Büchern in diesem Jahr · davon 12 gehört" with a bar, without a goal only the number
function countHtml(count, goal, heard) {
  const heardHtml = heard ? ` <span class="pp-heard">· davon ${num(heard)} gehört</span>` : "";
  if (!goal) return `<small>${num(count)} ${count === 1 ? "Buch" : "Bücher"} in diesem Jahr${heardHtml}</small>`;
  return `<small>${num(count)} von ${num(goal)} Büchern in diesem Jahr${heardHtml}</small>`
    + `<span class="pp-bar"><i style="width:${Math.min(100, Math.round((100 * count) / goal))}%"></i></span>`;
}

const card = (title, html, link = "") => `<section class="card"><h2>${title}${link}</h2>${html}</section>`;
const authorHtml = (b) => `<small translate="no">${esc(b.author || "")}</small>`;

function nowCard(data) {
  if (!data.current.length) return "";
  if (!data.own) offer(data.current);
  const all = Boolean(top() && top().allNow);
  const more = data.current.length > NOW
    ? ` <button type="button" class="count-link" data-pp-now>${all ? "weniger anzeigen" : `alle ${data.current.length} Bücher anzeigen`}</button>` : "";
  return card("Liest gerade", `<ul class="pp-rows">${(all ? data.current : data.current.slice(0, NOW)).map((b) => {
    const share = calc.progressOf(b, data.progress);
    const percent = share === null ? null : Math.round(share * 100);
    return `<li>${cover(b, "small")}<div>${titleHtml(b)}${authorHtml(b)}`
      + (percent === null ? "" : `<span class="pp-bar"><i style="width:${percent}%"></i></span><small>${percent} %</small>`) + "</div></li>";
  }).join("")}</ul>`, more);
}

function tipCard(tip, books, name, own, id) {
  if (!tip) {
    return own && canEdit(id) ? card("Deine Empfehlung", '<p class="note">Welches Buch würdest du jedem empfehlen?</p><button type="button" class="pill" data-profile-edit>Buch wählen</button>') : "";
  }
  if (!own) offer([tip]);
  const theirs = books.find((b) => b.id === tip.id) || ownCopy(tip, books);   // the stars of today, also after a change
  const mine = own ? null : ownCopy(tip, state.books, ownIndex());
  const button = own || !canEdit(currentProfile()) ? ""
    : mine ? `<small>${mine.shelf === TO_READ ? "Steht auf deiner Liste" : mine.shelf === READING ? "Liest du gerade" : "Kennst du schon"}</small>`
    : `<button type="button" class="pill" data-tip-want="${esc(id)}">Will ich lesen</button>`;
  // likes and comments like on a finished book (ui/reactions.js), one thread per recommended book
  const target = targetOf({ kind: "tip", book: tip });
  return card(own ? "Deine Empfehlung" : `${esc(name)} empfiehlt`, `<div class="pp-tip"${rx.rowAttrs(id, target, tip.title)}>${cover(tip)}<div>${titleHtml(tip)}${authorHtml(tip)}`
    + `${theirs && theirs.rating ? `<span class="stars">${starIcons(theirs.rating)}</span>` : ""}`
    + `${tip.note ? `<p class="pp-quote" translate="no">„${esc(tip.note)}“</p>` : ""}${button}</div>${rx.sideHtml(id, target, tip.title)}${rx.commentsHtml(id, target, tip.title)}</div>`,
  own && canEdit(id) ? '<button type="button" class="count-link" data-profile-edit>ändern ›</button>' : "");
}

let index = { books: null, map: null };
function ownIndex() {
  if (index.books !== state.books) index = { books: state.books, map: byAuthorAll(state.books) };
  return index.map;
}

// ---- Lesetyp: radar chart (orange) and the strongest genres (green)

function radarSvg(type) {
  const R = 76;
  const point = (i, r) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / type.length; return [150 + Math.cos(a) * r, 105 + Math.sin(a) * r]; };
  const polygon = (radius) => type.map((_, i) => point(i, radius(i)).map((v) => v.toFixed(1)).join(",")).join(" ");
  const labels = type.map((a, i) => {
    const [x, y] = point(i, R + 12);
    const anchor = i % 3 === 0 ? "middle" : i < 3 ? "start" : "end";
    return `<text x="${x.toFixed(1)}" y="${(y + (i === 3 ? 8 : i === 0 ? 0 : 4)).toFixed(1)}" text-anchor="${anchor}">${esc(t(a.label))}</text>`;
  }).join("");
  return `<svg class="pp-radar" viewBox="-25 0 350 212" role="img" aria-label="Lesetyp">`
    + [1 / 3, 2 / 3, 1].map((k) => `<polygon class="grid" points="${polygon(() => R * k)}"/>`).join("")
    + type.map((_, i) => { const [x, y] = point(i, R); return `<line class="grid" x1="150" y1="105" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`; }).join("")
    + `<polygon class="shape" points="${polygon((i) => R * type[i].value)}"/>${labels}</svg>`;
}

function typeCard(data, own) {
  const type = calc.readerType(data.books, dna.known());
  if (!type) return "";
  const genres = calc.topGenres(data.books, dna.known());
  const most = Math.max(1, ...genres.map((g) => g.share));
  const rows = genres.map((g) => `<li><span>${esc(g.label)}</span><span class="pp-genre"><i style="width:${Math.round((100 * g.share) / most)}%"></i></span><b>${num(g.share)} %</b></li>`).join("");
  return card(own ? "Dein Lesetyp" : "Lesetyp", `<div class="pp-type">${radarSvg(type)}${rows ? `<ul class="pp-genres">${rows}</ul>` : ""}</div>`);
}

// ---- what stands out in their books, like the highlights of the overview (without bars to compare)

function highlightCards(data) {
  const list = personal(data.books, today(), { dna: dna.known(), formats: data.formats || {}, nameOf: (b) => `„${shownTitle(b)}“` });
  if (!list.length) return "";
  return `<div class="pp-highlights">${list.map((h) => `<section class="card"><h3>${esc(h.title)}</h3><div class="hl-value">${num(h.value, h.decimals || 0)} <small>${esc(h.unit)}</small></div>`
    + `<p>${esc(h.text)}</p></section>`).join("")}</div>`;
}

// ---- Zeiten und Orte: two short sentences

// Names that need an article after "aus" ("aus den USA")
const FROM = LANG === "en" ? { US: "the USA", GB: "the UK", NL: "the Netherlands", CZ: "the Czech Republic", PH: "the Philippines", DO: "the Dominican Republic" }
  : { US: "den USA", NL: "den Niederlanden", CH: "der Schweiz", TR: "der Türkei", UA: "der Ukraine", SK: "der Slowakei", IR: "dem Iran", IQ: "dem Irak",
    PH: "den Philippinen", MN: "der Mongolei", DO: "der Dominikanischen Republik", LB: "dem Libanon", VA: "dem Vatikan" };

function timesCard(data) {
  const time = calc.times(data.books);
  const countries = worldLoaded() ? calc.origins(data.books, places.known(), data.places || {}, 2) : [];
  const lines = [];
  if (time) {
    const main = time.decade !== null ? `<span>Meist aus den</span> <b translate="no">${time.decade}${LANG === "en" ? "s" : "ern"}</b>`
      : `<span>Meist aus dem</span> <b>${time.century}. Jahrhundert</b>`;
    lines.push(`<p>${main}</p>`);
  }
  if (countries.length) {
    lines.push(`<p><span>Vor allem aus</span> ${countries.map((c) => `<b translate="no">${esc(FROM[c] || countryName(c))}</b>`).join(" <span>und</span> ")}</p>`);
  }
  return lines.length ? card("Zeiten und Orte", `<div class="pp-times">${lines.join("")}</div>`) : "";
}

// ---- Will lesen, Folgt, Zuletzt gelesen

function wantCard(data, name, own) {
  const books = calc.wanted(data.books);
  if (!books.length) return "";
  if (!own) offer(books);
  const both = (b) => { const mine = own ? null : ownCopy(b, state.books, ownIndex()); return mine && mine.shelf === TO_READ; };
  const covers = books.slice(0, SHELF).map((b) => `<figure class="shelf-item">${cover(b)}<figcaption><strong translate="no">${esc(shownTitle(b))}</strong>`
    + `${both(b) ? '<span class="pp-both">du auch</span>' : ""}</figcaption></figure>`).join("");
  return card(own ? "Will ich lesen" : "Will lesen", `<div class="shelf">${covers}</div>`,
    books.length > 3 ? `<button type="button" class="count-link" data-pp-all="want">alle ${num(books.length)} ›</button>` : "");
}

function followsCard(id, name, own) {
  const people = follow.followedBy(id).map(profileOf).filter(Boolean);
  if (!own && !people.length) return "";
  const faces = people.length ? `<div class="faces">${facesHtml(people)}</div>` : '<p class="note">Du folgst noch niemandem.</p>';
  return card(own ? "Du folgst" : `${esc(name)} folgt`, (own ? searchHtml() : "") + faces);
}

function lastCard(data, id) {
  const books = calc.recent(data.books);
  if (!books.length) return "";
  const last = books.slice(0, LAST);
  if (!data.own) offer(last);
  const rows = last.map((b) => {
    const target = targetOf({ kind: "finished", book: b });
    return `<li class="fr-event"${rx.rowAttrs(id, target, b.title)}>${cover(b, "small")}<span class="fr-event-text">${titleHtml(b)}`
      + `<span class="stars">${starIcons(b.rating)}</span></span>${rx.sideHtml(id, target, b.title)}${rx.commentsHtml(id, target, b.title)}</li>`;
  }).join("");
  return card("Zuletzt gelesen", `<ul class="fr-books pp-last">${rows}</ul>`, books.length > LAST ? '<button type="button" class="count-link" data-pp-all="last">alle ›</button>' : "");
}

function openAll(kind) {
  const { id } = top();
  const data = dataOf(id);
  if (!data) return;
  const name = firstName(profileOf(id));
  const books = kind === "want" ? calc.wanted(data.books) : calc.recent(data.books);
  if (!data.own) offer(books);
  const title = kind === "want" ? (data.own ? "Will ich lesen" : `${name} will lesen`) : (data.own ? "Zuletzt gelesen" : `${name} hat gelesen`);
  openList("books", { title, sub: `${num(books.length)} Bücher, die neuesten zuerst`, books,
    note: kind === "want" ? null : (b) => stars(b.rating) });
}

// "Will ich lesen" at their recommendation: onto your list, like on the book page
function wantTip(id) {
  const tip = follow.publicSettings(id).tip || calc.defaultTip((dataOf(id) || { books: [] }).books);
  if (!tip) return;
  settings.app_books = setAppBook(settings.app_books, tip, { shelf: TO_READ }, today());
  saveSettings();
  rebuild();
  renderCurrentPage();
}

// Call after lists.setup(): its popstate listener has to run first, then this page knows if it is on top again
export function setup() {
  keeps("profile", { name: () => (top() ? nameOf(top().id) : ""), save: () => [...trail], restore: (kept) => trail.splice(0, trail.length, ...kept) });
  on("click", "[data-person]", (event, button) => openProfile(button.dataset.person));
  on("click", "#open-my-profile", () => openProfile(currentProfile()));
  on("click", "[data-compare]", (event, button) => openProfile(button.dataset.compare, { compare: true }));
  on("click", "[data-pp-now]", () => { top().allNow = !top().allNow; renderCurrentPage(); });
  on("click", "[data-pp-all]", (event, button) => openAll(button.dataset.ppAll));
  on("click", "[data-tip-want]", (event, button) => wantTip(button.dataset.tipWant));
  window.addEventListener("popstate", wentBack);
}
