// Books recommended from person to person (since 4.34) and who recommended a book to you.
//   "Empfehlen" in the book window: choose one or several people who follow you, a sentence if you like
//   card "Sophie empfiehlt dir" on the overview and the same in "Neuigkeiten": "Will ich lesen" or "Nein danke"
//   "Dein Tipp ist gelesen" in "Neuigkeiten": someone has read what you recommended (only for books you can see)
//   "Empfohlen von" in the book window: settings.recommended_by, only for yourself. A person or a book
//   "dein Tipp" in the book window at the people who have the book from you
// Calculations: stats/tips.js, server: server/tips.js (/api/tips).

import { DNF, READ, READING, TO_READ, isRead } from "../data/books.js";
import { today } from "../data/dates.js";
import { appId, bookAppKey, setAppBook } from "../stats/app_books.js";
import { byAuthorAll, ownCopy } from "../stats/friends.js";
import { unhideByKey } from "../stats/own_books.js";
import { readSince, sourceBook, sourceFrom, sourceName, withSource } from "../stats/tips.js";
import { whoAmI } from "./access.js";
import { rebuild } from "./book_data.js";
import { addOtherBooks } from "./book_popup.js";
import { cover } from "./covers.js";
import { esc, on, setHtml, show } from "./dom.js";
import { everyFollower } from "./follow.js";
import * as friendData from "./friends.js";
import * as log from "./log.js";
import { allProfiles, avatarHtml } from "./profiles.js";
import { countToo, me, profileOf, renderBadge, seenAt } from "./reactions.js";
import { renderCurrentPage } from "./router.js";
import { closeSheet, openSheet } from "./sheet.js";
import { saveSettings, settings, state } from "./state.js";
import { currentProfile, loadGlobal, saveLocal } from "./storage.js";
import { request } from "./sync.js";
import { shownTitle } from "./titles.js";

const CHECK_MINUTES = 2;
const MAX_CARDS = 3;       // on the overview at once
let received = [];
let sent = [];
let loadedFor = "";        // the profile they belong to
let lastCheck = 0;

const isDemo = () => whoAmI().role === "demo";
const mine = () => currentProfile() === me();   // the admin looking at another profile: nothing of this
const firstName = (profile) => String(profile.name || "").split(/\s+/)[0];

export async function load(force = false) {
  if (isDemo() || !me() || (!force && loadedFor === me() && Date.now() - lastCheck < CHECK_MINUTES * 60_000)) return;
  const profile = me();
  lastCheck = Date.now();
  try {
    const data = await request("GET", `api/tips?as=${encodeURIComponent(profile)}`);
    const before = JSON.stringify([received, sent]);
    received = data.received || [];
    sent = data.sent || [];
    loadedFor = profile;
    renderBadge();
    if (JSON.stringify([received, sent]) !== before) renderCurrentPage();
  } catch (error) {
    if (!error.login) log.warning(`Empfehlungen nicht geladen: ${error.message}`);
  }
}

// ------------------------------------------------------------ "Empfohlen von"

// The name at a book, "" when nobody is noted
export const sourceOf = (book) => sourceName(settings.recommended_by, book, allProfiles());
// Small line under a cover in "Will ich lesen"
export const sourceHtml = (book) => {
  const name = sourceOf(book);
  if (!name) return "";
  const person = (settings.recommended_by[bookAppKey(book)] || {}).id;
  return `<small class="tip-from">${bookBehind(book) ? `aus „${esc(name)}“` : `Tipp von ${esc(person ? name.split(/\s+/)[0] : name)}`}</small>`;
};
const bookBehind = (book) => sourceBook(settings.recommended_by, book, state.books, shownTitle);

const others = () => allProfiles().filter((p) => p.id !== currentProfile());

export function saveSource(book, text) {
  settings.recommended_by = withSource(settings.recommended_by, book, sourceFrom(text, others()));
  saveSettings();
}

// A row in "Bei dir": free text, the profiles and your books are suggested while typing. One of your books appears below it
export function sourceRow(book) {
  const titles = state.books.filter((b) => b.id !== book.id && (isRead(b) || b.shelf === READING)).map((b) => shownTitle(b));
  const names = [...new Set([...others().map((p) => p.name), ...titles])].map((name) => `<option value="${esc(name)}"></option>`).join("");
  const behind = bookBehind(book);
  return `<div class="bp-row"><span>Empfohlen von</span><input type="text" class="bp-text" list="bp-people" data-bp-source maxlength="120" autocomplete="off" `
    + `enterkeyhint="done" value="${esc(sourceOf(book))}" placeholder="Person oder Buch" aria-label="Empfohlen von"><datalist id="bp-people" translate="no">${names}</datalist></div>`
    + (behind ? `<div class="bp-source-book" data-book-info="${esc(behind.id)}">${cover(behind)}<span><strong translate="no">${esc(shownTitle(behind))}</strong>`
      + `<small translate="no">${esc(behind.author)}</small></span></div>` : "");
}

// "Will ich lesen" at what somebody recommends (profile page, card, "Neuigkeiten"): onto your list with their name
export function wantFrom(book, profile) {
  const own = ownCopy(book, state.books);
  if (!own) {
    settings.app_books = setAppBook(settings.app_books, book, { shelf: TO_READ }, today());
    settings.hidden_books = unhideByKey(settings.hidden_books, book);
  }
  if (!sourceOf(own || book)) settings.recommended_by = withSource(settings.recommended_by, own || book, { id: profile.id, name: profile.name });
  saveSettings();
  rebuild();
}

// ------------------------------------------------------------ what you were recommended

const bookOf = (tip) => ({ id: appId(tip.book), title: tip.title, author: tip.author, year: tip.year || null, pages: tip.pages || null, isbn: tip.isbn, image: tip.image });
const open = () => (mine() ? received.filter((tip) => !tip.answer) : []);

async function answer(id, what) {
  const tip = received.find((t) => t.id === id);
  if (!tip) return;
  if (what === "saved") wantFrom(bookOf(tip), profileOf(tip.sender));
  tip.answer = what;
  renderBadge();
  renderCurrentPage();
  try {
    await request("PUT", "api/tips", { as: me(), id, answer: what });
  } catch (error) {
    log.warning(`Nicht gespeichert: ${error.message}`);
  }
}

// A shelf tapped in the book window of a recommended book answers the tip too
export function onShelf(book) {
  for (const tip of open().filter((t) => ownCopy(t, [book]))) answer(tip.id, "saved");
}

function tipHtml(tip, { small = "" } = {}) {
  const book = bookOf(tip);
  const own = ownCopy(tip, state.books);
  if (!own) addOtherBooks([book]);
  const shown = own || book;
  const known = own && own.shelf !== TO_READ;
  const buttons = tip.answer ? (tip.answer === "saved" ? "<small>Steht auf deiner Liste</small>" : "")
    : known ? `<small>Kennst du schon</small><button type="button" class="pill" data-tip-answer="no" data-tip="${esc(tip.id)}">Alles klar</button>`
    : `<button type="button" class="pill primary" data-tip-answer="saved" data-tip="${esc(tip.id)}">Will ich lesen</button>`
      + `<button type="button" class="pill" data-tip-answer="no" data-tip="${esc(tip.id)}">Nein danke</button>`;
  return `<div class="tip-head"><span class="avatar">${avatarHtml(profileOf(tip.sender))}</span><span><b>${esc(firstName(profileOf(tip.sender)))} empfiehlt dir</b>${small}</span></div>`
    + `<div class="tip-book" data-book-info="${esc(shown.id)}">${cover(shown)}<div><strong translate="no">${esc(shownTitle(shown))}</strong><small translate="no">${esc(tip.author)}</small>`
    + `${tip.note ? `<p class="pp-quote" translate="no">„${esc(tip.note)}“</p>` : ""}<div class="tip-actions">${buttons}</div></div></div>`;
}

export function renderCards() {
  const tips = open();
  show("tips-list", tips.length > 0);
  setHtml("tips-list", tips.slice(0, MAX_CARDS).map((tip) => `<section class="card tip-card">${tipHtml(tip)}</section>`).join(""));
}

// ------------------------------------------------------------ "Neuigkeiten"

// Which "… hat deinen Tipp gelesen" you have seen: on this device (a read date has no time to compare with)
const SEEN_KEY = () => `captra_tips_seen:${me()}`;
const seenReads = () => { try { return JSON.parse(loadGlobal(SEEN_KEY()) || "[]"); } catch { return []; } };
const reads = () => (mine() ? readSince(sent, (id) => friendData.person(id)) : []);

// [{ at, unseen, html }] for pages/news.js. dateText: how the page writes a day
export function newsCards(since, dateText) {
  const seen = seenReads();
  const line = (ms, text = "") => `<small>${text ? `<span>${text}</span> · ` : ""}<span>${esc(dateText(ms))}</span></small>`;
  return [
    ...(mine() ? received : []).map((tip) => ({ at: tip.created, unseen: tip.created > since, html: tipHtml(tip, { small: line(tip.created) }) })),
    ...reads().map(({ tip, book }) => ({ at: Date.parse(`${book.dateRead}T12:00:00`), unseen: !seen.includes(tip.id), owner: tip.receiver, book,
      small: line(Date.parse(`${book.dateRead}T12:00:00`), "hat deinen Tipp gelesen") })),
  ];
}

export function markSeen() {
  const ids = reads().map(({ tip }) => tip.id);
  const seen = seenReads();
  if (ids.some((id) => !seen.includes(id))) saveLocal(SEEN_KEY(), JSON.stringify([...new Set([...seen, ...ids])].slice(-300)));
}

function unseen() {
  const seen = seenReads();
  return (mine() ? received : []).filter((tip) => !tip.answer && tip.created > seenAt()).length + reads().filter(({ tip }) => !seen.includes(tip.id)).length;
}

// ------------------------------------------------------------ recommend a book

const followers = () => everyFollower(currentProfile()).map(profileOf).sort((a, b) => a.name.localeCompare(b.name));
export const buttonHtml = () => (!isDemo() && mine() && followers().length
  ? '<button type="button" class="pill bp-recommend" data-bp-recommend>Empfehlen</button>' : "");

// Did you recommend this book to them?
export const recommendedTo = (id, book) => mine() && sent.some((t) => t.receiver === id && ownCopy(t, [book]));

const KNOWN = { [READ]: "hat es gelesen", [READING]: "liest es gerade", [TO_READ]: "will es schon lesen", [DNF]: "hat es abgebrochen" };
let sheet = null;   // { book, list, chosen, note } of the open window

export function openRecommend(book) {
  const opened = openSheet("Buch empfehlen", () => { sheet = null; }, { over: document.getElementById("book-popup") });
  opened.chart.remove();
  opened.list.closest(".sheet").classList.add("wish-sheet");
  sheet = { book, list: opened.list, chosen: new Set(), note: "" };
  drawRecommend();
  // the books of followers you do not follow are not loaded yet
  for (const p of followers().filter((x) => !friendData.person(x.id))) friendData.loadPerson(p.id, () => drawRecommend()).catch(() => {});
}

function drawRecommend(error = "") {
  if (!sheet || sheet.done) return;
  const { book, chosen } = sheet;
  const writing = document.activeElement && document.activeElement.id === "tip-note";
  const rows = followers().map((p) => {
    const person = friendData.person(p.id);
    const theirs = person && ownCopy(book, person.books, person.index || byAuthorAll(person.books));
    const already = recommendedTo(p.id, book);
    const text = theirs ? KNOWN[theirs.shelf] || "" : already ? "hast du schon empfohlen" : "";
    const off = already || Boolean(theirs && theirs.shelf !== TO_READ);
    if (off) chosen.delete(p.id);
    return `<li><label class="tip-person${off ? " off" : ""}"><span class="avatar">${avatarHtml(p)}</span><span class="person-text"><strong translate="no">${esc(p.name)}</strong>${text ? `<small>${text}</small>` : ""}</span>`
      + `<input type="checkbox" data-tip-person="${esc(p.id)}"${chosen.has(p.id) ? " checked" : ""}${off ? " disabled" : ""}></label></li>`;
  }).join("");
  sheet.list.innerHTML = `<p class="wish-intro" translate="no">${esc(shownTitle(book))}</p><ul class="people-list tip-people">${rows}</ul>`
    + `<form id="tip-form"><input type="text" id="tip-note" class="tip-note" maxlength="300" enterkeyhint="send" value="${esc(sheet.note)}" placeholder="Ein Satz dazu, wenn du magst" aria-label="Ein Satz dazu">`
    + `<div class="news-row"><button type="submit" class="pill primary"${chosen.size ? "" : " disabled"}>Senden</button></div><p class="wish-error"${error ? "" : " hidden"}>${esc(error)}</p></form>`;
  if (writing) { const field = document.getElementById("tip-note"); field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
}

async function sendTip(event) {
  event.preventDefault();
  if (!sheet || !sheet.chosen.size) return;
  const now = sheet;
  const { book, chosen, note } = now;
  event.target.querySelector("button").disabled = true;
  try {
    await request("POST", "api/tips", { as: me(), to: [...chosen], note,
      book: { title: book.title, author: book.author, year: book.year, pages: book.pages, isbn: book.isbn, image: book.image } });
  } catch (error) {
    if (sheet === now) drawRecommend(error.message);
    return;
  }
  if (sheet === now) {
    now.done = true;
    now.list.innerHTML = `<div class="wish-thanks"><span class="wish-check" aria-hidden="true">✓</span><p><strong>Empfohlen an</strong> <span translate="no">${esc([...chosen].map((id) => firstName(profileOf(id))).join(", "))}</span></p>`
      + '<button type="button" class="pill primary" data-tip-close>Fertig</button></div>';
  }
  load(true);
}

export function setup() {
  countToo(unseen);
  on("click", "[data-tip-answer]", (event, button) => answer(button.dataset.tip, button.dataset.tipAnswer));
  on("click", "[data-tip-close]", () => closeSheet());
  on("change", "[data-tip-person]", (event, box) => {
    if (!sheet) return;
    if (box.checked) sheet.chosen.add(box.dataset.tipPerson);
    else sheet.chosen.delete(box.dataset.tipPerson);
    sheet.list.querySelector("button[type=submit]").disabled = !sheet.chosen.size;
  });
  on("input", "#tip-note", (event, field) => { if (sheet) sheet.note = field.value; });
  on("submit", "#tip-form", sendTip);
}
