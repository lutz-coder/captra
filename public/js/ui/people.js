// Lists of profiles: small round pictures in a row, rows with name and "Folgen", and the search "Profile finden"
// (own profile page, below "Du und …" on the others', page "Gefolgt"). A tap on [data-person] opens the profile page
// (ui/pages/profile.js).

import { findPeople } from "../stats/follow.js";
import { esc, num, on } from "./dom.js";
import * as follow from "./follow.js";
import * as friendData from "./friends.js";
import { avatarHtml } from "./profiles.js";
import { currentProfile } from "./storage.js";

export const MAX_PEOPLE = 20;   // more than that are found with the search
const MAX_HITS = 8;
let query = "";

const firstName = (p) => String(p.name || "").split(/\s+/)[0];

// Round pictures with the first name below
export function facesHtml(profiles) {
  return profiles.map((p) => `<button type="button" class="face" data-person="${esc(p.id)}"><span class="avatar">${avatarHtml(p)}</span>`
    + (p.id === currentProfile() ? "<small>Du</small>" : `<small translate="no">${esc(firstName(p))}</small>`) + "</button>").join("");
}

export function peopleHtml(profiles) {
  return profiles.map((p) => `<li class="person"><button type="button" class="person-open" data-person="${esc(p.id)}">`
    + `<span class="avatar">${avatarHtml(p)}</span><span class="person-text"><strong translate="no">${esc(p.name)}</strong>`
    + `${p.books ? `<small>${num(p.books)} Bücher gelesen</small>` : ""}</span></button>${follow.buttonHtml(p.id)}</li>`).join("");
}

function hitsHtml() {
  if (!query.trim()) return "";
  const hits = findPeople(friendData.others(), query);
  return hits.length ? peopleHtml(hits.slice(0, MAX_HITS)) : '<li class="note">Kein Profil mit diesem Namen.</li>';
}

export const searchHtml = () => `<div class="people-search"><input type="search" data-people-search placeholder="Profile finden" aria-label="Profile finden" `
  + `autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(query)}"><ul class="people-list">${hitsHtml()}</ul></div>`;

export const clearSearch = () => { query = ""; };

// Redraw something with the search field in it without losing the cursor
export function keepSearch(draw) {
  const before = document.activeElement;
  const at = before && before.matches("[data-people-search]") ? before.selectionStart : null;
  draw();
  if (at === null) return;
  const field = document.querySelector(".page.active [data-people-search]");
  if (!field) return;
  field.focus({ preventScroll: true });
  field.setSelectionRange(at, at);
}

export function setup() {
  on("input", "[data-people-search]", (event, input) => {
    query = input.value;
    input.parentElement.querySelector(".people-list").innerHTML = hitsHtml();
  });
}
