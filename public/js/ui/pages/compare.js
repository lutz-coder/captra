// "Du und …": your books and those of one other profile side by side. Opened from their profile page
// (ui/pages/profile.js), only there: comparisons stay out of the profile itself.
// Calculation: stats/friends.js compare().

import { shownTitle } from "../titles.js";
import { today } from "../../data/dates.js";
import { DECIMAL } from "../../i18n.js";
import { compare } from "../../stats/friends.js";
import { addOtherBooks } from "../book_popup.js";
import { cover } from "../covers.js";
import { esc, num, starIcons } from "../dom.js";
import { avatarHtml } from "../profiles.js";
import { settings, state } from "../state.js";

const MAX_LIST = 8;       // books in "Da seid ihr euch uneinig"

// Books of others can be opened like your own (book page). Only what describes the book goes along,
// not their stars or shelf (those are shown as theirs, under "Freund:innen" on the book page).
export function offer(books) {
  addOtherBooks(books.map((b) => ({ id: b.id, title: b.title, author: b.author, year: b.year, pages: b.pages, isbn: b.isbn, image: b.image || "", shelf: "" })));
}

export const titleHtml = (book) => `<b translate="no">${esc(shownTitle(book))}</b>`;
export const firstName = (profile) => String((profile && profile.name) || "").split(/\s+/)[0];

// friend: { profile, books, settings } (ui/friends.js person())
export function compareHtml(friend) {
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
