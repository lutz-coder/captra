// Friends in the app = the profiles you follow (ui/follow.js):
//   - the card "Freund:innen" on the overview: one row per person with what they
//     finished, started and put on "Will ich lesen" in the last two weeks. Tapping a picture opens the profile page
//     (ui/pages/profile.js), tapping the row shows the books. Below: whom they started to follow.
//   - the page "Gefolgt" (tile on Entdecken): find profiles, your own, everyone you follow, then the others.
// Data: ui/friends.js, calculations: stats/friends.js, stats/follow.js.

import { today } from "../../data/dates.js";
import { agoText, bundle, events } from "../../stats/friends.js";
import { targetOf } from "../../stats/reactions.js";
import { cover } from "../covers.js";
import { esc, num, on, setHtml, show, starIcons } from "../dom.js";
import * as follow from "../follow.js";
import * as friendData from "../friends.js";
import * as rx from "../reactions.js";
import { MAX_PEOPLE, keepSearch, peopleHtml, searchHtml } from "../people.js";
import { avatarHtml, current } from "../profiles.js";
import { reviewHtml } from "../review_text.js";
import { register, renderCurrentPage, showPage } from "../router.js";
import { firstName, offer, titleHtml } from "./compare.js";

const KIND = { finished: "beendet", started: "angefangen", added: "gemerkt" };
const MAX_FOLLOW_NEWS = 3;
const open = new Set();   // expanded rows on the card

// ============================================================ card on the overview

export function renderCard() {
  const day = today();
  const list = friendData.friends();
  const rows = bundle(list.map((f) => ({ profile: f.profile, events: events(f.books, { current: f.current, live: friendData.liveEvents(f.profile.id), today: day }) })));
  const others = friendData.others();
  show("friends-card", others.length > 0);
  if (others.length) {
    offer(rows.flatMap((r) => r.events.map((e) => e.book)));
    const empty = others.some((p) => follow.isFollowed(p.id)) ? "Die letzten zwei Wochen nichts Neues." : "Du folgst noch niemandem. Unter „Gefolgt“ findest du andere Profile.";
    setHtml("friends-list", rows.length ? rows.map((r) => rowHtml(r, day)).join("") : `<li class="note">${empty}</li>`);
    setHtml("friends-follows", follow.news().slice(0, MAX_FOLLOW_NEWS).map((n) => followHtml(n, day)).join(""));
  }
  rx.renderBadge();                                 // somebody may have read what you recommended (ui/tips.js)
  friendData.refresh(() => renderCurrentPage());   // in the background, redraws when something new came
  rx.load();                                        // likes and comments (ui/reactions.js)
}

// "Ben folgt jetzt Anna", every name opens the profile
const nameButton = (id) => (id === rx.viewer() ? `<button type="button" class="fr-name" data-person="${esc(id)}">dir</button>`
  : `<button type="button" class="fr-name" data-person="${esc(id)}" translate="no">${esc(firstName(rx.profileOf(id)))}</button>`);
const followHtml = (n, day) => `<li>${nameButton(n.id)} <span>folgt jetzt</span> ${n.whom.map(nameButton).join(", ")} <small>${esc(agoText(n.day, day))}</small></li>`;

function summary(row) {
  if (row.single && row.counts.added === 0) {
    const e = row.single;
    return `${KIND[e.kind]} ${titleHtml(e.book)}${e.kind === "finished" && e.book.rating ? ` ${starIcons(e.book.rating)}` : ""}`;
  }
  return Object.entries(row.counts).filter(([, n]) => n).map(([kind, n]) => `${num(n)} ${KIND[kind]}`).join(" · ");
}

// Under a closed row: the newest review of the last two weeks, two quiet lines; a tap opens the row
function newestReview(row) {
  const e = row.events.find((x) => x.kind === "finished" && x.book.review);
  if (!e) return "";
  return `<button type="button" class="fr-review" data-friend-row="${esc(row.profile.id)}" translate="no">${row.single ? "" : `${titleHtml(e.book)} `}${esc(e.book.review)}</button>`;
}

function rowHtml(row, day) {
  const id = row.profile.id;
  const expanded = open.has(id);
  const covers = row.books.map((b) => cover(b, "small")).join("");
  // heart and speech bubble on the right, double tap on the row likes, comments below (ui/reactions.js)
  const books = row.events.map((e) => `<li class="fr-event"${rx.rowAttrs(id, targetOf(e), e.book.title)}>${cover(e.book, "small")}`
    + `<span class="fr-event-text"><small>${esc(KIND[e.kind])} · ${esc(agoText(e.date, day))}</small>`
    + `${titleHtml(e.book)}${e.kind === "finished" && e.book.rating ? `<span class="stars">${starIcons(e.book.rating)}</span>` : ""}</span>`
    + `${rx.sideHtml(id, targetOf(e), e.book.title)}${e.kind === "finished" ? reviewHtml(e.book.review) : ""}${rx.commentsHtml(id, targetOf(e), e.book.title)}</li>`).join("")
    + (row.moreAdded ? `<li class="note">und ${num(row.moreAdded)} weitere gemerkt</li>` : "");
  return `<li class="fr-row${expanded ? " open" : ""}"><div class="fr-line">`
    + `<button type="button" class="avatar fr-avatar" data-person="${esc(id)}" aria-label="Profil öffnen">${avatarHtml(row.profile)}</button>`
    + `<button type="button" class="fr-head" data-friend-row="${esc(id)}" aria-expanded="${expanded}">`
    + `<span class="fr-text"><strong>${esc(row.profile.name)}</strong><span>${summary(row)}</span></span>`
    + `<span class="fr-covers">${covers}</span><small class="fr-ago">${esc(agoText(row.latest, day))}</small></button></div>${expanded ? "" : newestReview(row)}`
    + `<ul class="fr-books"${expanded ? "" : " hidden"}>${books}</ul></li>`;
}

// ============================================================ page "Gefolgt"

register("friends", () => {
  const others = friendData.others();
  const followed = others.filter((p) => follow.isFollowed(p.id));
  const rest = others.filter((p) => !follow.isFollowed(p.id));
  show("friends-empty", others.length === 0);
  show("friends-followed", others.length > 0);
  show("friends-rest", rest.length > 0);
  keepSearch(() => setHtml("friends-search", others.length ? searchHtml() : ""));
  setHtml("friends-me", peopleHtml([current()].filter(Boolean)));
  setHtml("friends-followed-list", followed.length ? peopleHtml(followed) : '<li class="note">Du folgst noch niemandem.</li>');
  setHtml("friends-rest-list", peopleHtml(rest.slice(0, MAX_PEOPLE)));
  show("friends-rest-note", rest.length > MAX_PEOPLE);
});

export function setup() {
  on("click", "[data-friend-row]", (event, button) => {
    const id = button.dataset.friendRow;
    if (open.has(id)) open.delete(id);
    else open.add(id);
    renderCard();
  });
  on("click", "#friends-more", () => showPage("friends"));
}
