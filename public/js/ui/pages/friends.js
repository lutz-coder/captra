// Friends in the app:
//   - the card "Freund:innen" on the overview: one row per person with what they finished, started and put on
//     "Will ich lesen" in the last two weeks. Tapping a row shows the books. Calm on purpose: no feed like on Goodreads.
//   - the page "Lesevergleich" (tile on Entdecken): you and one other profile side by side.
// Data: ui/friends.js, calculations: stats/friends.js.

import { shownTitle } from "../titles.js";
import { today } from "../../data/dates.js";
import { DECIMAL } from "../../i18n.js";
import { agoText, bundle, compare, events } from "../../stats/friends.js";
import { targetOf } from "../../stats/reactions.js";
import { addOtherBooks } from "../book_popup.js";
import { cover } from "../covers.js";
import { el, esc, num, on, setHtml, show, starIcons } from "../dom.js";
import * as friendData from "../friends.js";
import * as rx from "../reactions.js";
import { avatarHtml } from "../profiles.js";
import { register, renderCurrentPage, showPage } from "../router.js";
import { settings, state } from "../state.js";

const KIND = { finished: "beendet", started: "angefangen", added: "gemerkt" };
const MAX_LIST = 8;       // books per section on "Lesevergleich" (the rest behind "alle")
let chosen = "";          // the profile on "Lesevergleich"
const open = new Set();   // expanded rows on the card

// Books of others can be opened like your own (book page). Only what describes the book goes along,
// not their stars or shelf (those are shown as theirs, under "Freund:innen" on the book page).
function offer(books) {
  addOtherBooks(books.map((b) => ({ id: b.id, title: b.title, author: b.author, year: b.year, pages: b.pages, isbn: b.isbn, image: b.image || "", shelf: "" })));
}

const titleHtml = (book) => `<b translate="no">${esc(shownTitle(book))}</b>`;
const firstName = (profile) => String(profile.name || "").split(/\s+/)[0];

// ============================================================ card on the overview

export function renderCard() {
  const day = today();
  const list = friendData.friends();
  const rows = bundle(list.map((f) => ({ profile: f.profile, events: events(f.books, { current: f.current, live: friendData.liveEvents(f.profile.id), today: day }) })));
  show("friends-card", list.length > 0);
  if (list.length) {
    offer(rows.flatMap((r) => r.events.map((e) => e.book)));
    setHtml("friends-list", rows.length ? rows.map((r) => rowHtml(r, day)).join("") : '<li class="note">Die letzten zwei Wochen nichts Neues.</li>');
  }
  friendData.refresh(() => renderCurrentPage());   // in the background, redraws when something new came
  rx.load();                                        // likes and comments (ui/reactions.js)
}

function summary(row) {
  if (row.single && row.counts.added === 0) {
    const e = row.single;
    return `${KIND[e.kind]} ${titleHtml(e.book)}${e.kind === "finished" && e.book.rating ? ` ${starIcons(e.book.rating)}` : ""}`;
  }
  return Object.entries(row.counts).filter(([, n]) => n).map(([kind, n]) => `${num(n)} ${KIND[kind]}`).join(" · ");
}

function rowHtml(row, day) {
  const id = row.profile.id;
  const expanded = open.has(id);
  const covers = row.books.map((b) => cover(b, "small")).join("");
  // heart and speech bubble on the right, double tap on the row likes, comments below (ui/reactions.js)
  const books = row.events.map((e) => `<li class="fr-event"${rx.rowAttrs(id, targetOf(e), e.book.title)}>${cover(e.book, "small")}`
    + `<span class="fr-event-text"><small>${esc(KIND[e.kind])} · ${esc(agoText(e.date, day))}</small>`
    + `${titleHtml(e.book)}${e.kind === "finished" && e.book.rating ? `<span class="stars">${starIcons(e.book.rating)}</span>` : ""}</span>`
    + `${rx.sideHtml(id, targetOf(e), e.book.title)}${rx.commentsHtml(id, targetOf(e), e.book.title)}</li>`).join("")
    + (row.moreAdded ? `<li class="note">und ${num(row.moreAdded)} weitere gemerkt</li>` : "");
  return `<li class="fr-row${expanded ? " open" : ""}">`
    + `<button type="button" class="fr-head" data-friend-row="${esc(id)}" aria-expanded="${expanded}">`
    + `<span class="avatar fr-avatar">${avatarHtml(row.profile)}</span>`
    + `<span class="fr-text"><strong>${esc(row.profile.name)}</strong><span>${summary(row)}</span></span>`
    + `<span class="fr-covers">${covers}</span><small class="fr-ago">${esc(agoText(row.latest, day))}</small></button>`
    + `<ul class="fr-books"${expanded ? "" : " hidden"}>${books}</ul></li>`;
}

// ============================================================ page "Lesevergleich"

register("friends", () => {
  const list = friendData.friends();
  show("friends-empty", list.length === 0);
  if (!list.length) {
    setHtml("friends-chips", "");
    setHtml("friends-compare", "");
    friendData.refresh(() => renderCurrentPage());
    return;
  }
  if (!list.some((f) => f.profile.id === chosen)) chosen = list[0].profile.id;
  setHtml("friends-chips", list.map((f) => `<button type="button" class="chip${f.profile.id === chosen ? " active" : ""}" data-friend="${esc(f.profile.id)}">`
    + `<span class="avatar">${avatarHtml(f.profile)}</span>${esc(f.profile.name)}</button>`).join(""));
  const friend = list.find((f) => f.profile.id === chosen);
  setHtml("friends-compare", compareHtml(friend));
  friendData.refresh(() => renderCurrentPage());
});

function compareHtml(friend) {
  const day = today();
  const c = compare(state.books, friend.books, day, settings.formats, (friend.settings || {}).formats);
  const name = firstName(friend.profile);
  offer([...c.favourites, ...c.together.map((p) => p.theirs), ...c.shared.map((p) => p.theirs)]);
  const parts = [];
  // how alike
  const alike = c.alike === null
    ? `<p class="fc-note">Für einen Vergleich der Sterne fehlen noch gemeinsam bewertete Bücher (${num(c.rated)} bisher).</p>`
    : `<p class="fc-big">${num(c.alike)} %</p><p class="fc-note">der ${num(c.rated)} Bücher, die ihr beide bewertet habt, liegen bei euch höchstens einen Stern auseinander. Im Schnitt ${starGap(c.meanGap)} Abstand.</p>`;
  parts.push(`<div class="card fc-head"><span class="avatar fc-avatar">${avatarHtml(friend.profile)}</span>`
    + `<div><h2>Du und ${esc(name)}</h2><p class="fc-note">${num(c.shared.length)} Bücher habt ihr beide gelesen.</p></div>${alike}</div>`);
  // side by side
  const rows = [
    ["Bücher in 12 Monaten", c.me.books, c.them.books, (v) => num(v)],
    ["Seiten pro Buch", c.me.pages, c.them.pages, (v) => num(v)],
    ["Seiten am Tag", c.me.perDay, c.them.perDay, (v) => num(v)],
    ["Ø Sterne", c.me.rating, c.them.rating, (v) => `${String(v).replace(".", DECIMAL)} ★`],
    ["Hörbücher", c.me.audio, c.them.audio, (v) => `${num(v)} %`],
    ["Gelesen insgesamt", c.me.total, c.them.total, (v) => num(v)],
  ];
  parts.push(`<div class="card"><table class="fc-table"><thead><tr><th></th><th>Du</th><th translate="no">${esc(name)}</th></tr></thead><tbody>`
    + rows.map(([label, a, b, f]) => `<tr><th>${esc(label)}</th><td>${a === null ? "–" : f(a)}</td><td>${b === null ? "–" : f(b)}</td></tr>`).join("")
    + "</tbody></table></div>");
  if (c.disagreements.length) {
    parts.push(`<div class="card"><h2>Da seid ihr euch uneinig</h2><ul class="fc-list">`
      + c.disagreements.slice(0, MAX_LIST).map((p) => `<li data-book-info="${esc(p.mine.id)}">${cover(p.mine, "small")}<span>${titleHtml(p.mine)}`
        + `<small>du ${starIcons(p.mine.rating)} · ${esc(name)} ${starIcons(p.theirs.rating)}</small></span></li>`).join("")
      + "</ul></div>");
  }
  if (c.favourites.length) parts.push(shelfCard(`Lieblinge von ${name}, die du noch nicht kennst`, c.favourites, (b) => starIcons(b.rating)));
  if (c.together.length) parts.push(shelfCard("Wollt ihr beide lesen", c.together.map((p) => p.mine), () => ""));
  if (c.shared.length) {
    parts.push(`<details class="card fc-shared"><summary>Gemeinsam gelesen <span class="muted">${num(c.shared.length)}</span></summary><ul class="fc-list">`
      + [...c.shared].sort((a, b) => (b.mine.dateRead || "").localeCompare(a.mine.dateRead || "")).map((p) => `<li data-book-info="${esc(p.mine.id)}">${cover(p.mine, "small")}<span>${titleHtml(p.mine)}`
        + `<small>du ${starIcons(p.mine.rating) || "ohne Sterne"} · ${esc(name)} ${starIcons(p.theirs.rating) || "ohne Sterne"}</small></span></li>`).join("")
      + "</ul></details>");
  }
  return parts.join("");
}

function shelfCard(title, books, caption) {
  return `<div class="card"><h2>${esc(title)}</h2><div class="shelf">`
    + books.slice(0, 24).map((b) => `<figure class="shelf-item">${cover(b)}<figcaption><strong translate="no">${esc(shownTitle(b))}</strong>`
      + `<span class="stars">${caption(b)}</span></figcaption></figure>`).join("")
    + "</div></div>";
}

const starGap = (gap) => `${String(Math.round(gap * 10) / 10).replace(".", DECIMAL)} ★`;

export function setup() {
  on("click", "[data-friend-row]", (event, button) => {
    const id = button.dataset.friendRow;
    if (open.has(id)) open.delete(id);
    else open.add(id);
    renderCard();
  });
  on("click", "[data-friend]", (event, button) => {
    chosen = button.dataset.friend;
    renderCurrentPage();
  });
  on("click", "#friends-more", () => showPage("friends"));
}

