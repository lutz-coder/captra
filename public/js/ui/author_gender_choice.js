// Book window → "Details bearbeiten": gender of the author, automatic (Wikidata) or set by you.
// Stored per author (settings.author_genders), so it applies to all books by that person.

import { GENDERS, genderInfo } from "../stats/genders.js";
import * as genders from "./genders.js";
import { esc } from "./dom.js";
import { settings } from "./state.js";

export function authorGenderChoice(book) {
  if (!book.author) return "";
  const info = genderInfo(book, settings.author_genders, genders.known());
  const found = genders.known()[book.author];
  const auto = found === undefined ? "noch nicht nachgeschlagen" : GENDERS[found] || "nicht gefunden";
  const chosen = info.source === "own" ? info.gender : "auto";
  const options = [["auto", `automatisch: ${auto}`], ...Object.entries(GENDERS)]
    .map(([value, label]) => `<option value="${value}"${value === chosen ? " selected" : ""}>${esc(label)}</option>`).join("");
  const note = info.source === "own" ? "von dir festgelegt, für alle Bücher" : "laut Wikidata";
  return `<div class="bp-choice"><span>Autor:in <small>${esc(note)}</small></span>`
    + `<select data-bp-gender aria-label="Geschlecht der Autorin / des Autors">${options}</select></div>`;
}

// Takes the choice over. Returns true when something changed.
export function saveAuthorGender(book, value) {
  if (!book || !book.author) return false;
  const next = { ...settings.author_genders };
  if (value in GENDERS) next[book.author] = value;
  else delete next[book.author];
  settings.author_genders = next;
  return true;
}
