// Book window → "Details bearbeiten": gender and origin of the author.
//
// These are facts about a real person. What was looked up is therefore only shown and gets corrected at the source
// (Wikidata, then "neu laden"). Only what is missing there can be filled in. An entry you made earlier stays and can be taken back.
// Gender: per author (settings.author_genders), so it applies to all books by that person. Origin: per book (settings.places).

import { GENDERS, genderInfo } from "../stats/genders.js";
import { placeOf } from "../stats/places.js";
import { countryName } from "./charts/world_map.js";
import { esc } from "./dom.js";
import * as genders from "./genders.js";
import * as places from "./places.js";
import { state, settings } from "./state.js";
import { request } from "./sync.js";

const WIKIDATA_SEARCH = "https://www.wikidata.org/w/index.php?search=";

// One line: the looked-up value, or a choice where there is none (or you made one earlier).
//   found: the value as text, "" = looked up without a result, undefined = not looked up yet; chosen: your own value or ""
function factRow(label, attr, { found, chosen, options }) {
  if (!chosen && found !== "") {
    return { html: `<div class="bp-choice"><span>${label}</span><span class="bp-fact">${esc(found ?? "noch nicht nachgeschlagen")}</span></div>`, open: false };
  }
  const auto = `<option value="auto">${found ? `automatisch: ${esc(found)}` : "unbekannt"}</option>`;
  const list = options.map(([value, text]) => `<option value="${esc(value)}"${value === chosen ? " selected" : ""}>${esc(text)}</option>`).join("");
  return { html: `<div class="bp-choice"><span>${label}${chosen ? " <small>von dir festgelegt</small>" : ""}</span>`
    + `<select ${attr} aria-label="${label}">${auto}${list}</select></div>`, open: true };
}

// countries: [[code, name]] for the origin, null = without this line (not a read book, or the map is not loaded yet)
export function authorFactsHtml(book, countries) {
  if (!book.author) return "";
  const gender = genders.known()[book.author];
  const info = genderInfo(book, settings.author_genders, genders.known());
  const rows = [factRow("Geschlecht", "data-bp-gender", {
    found: gender === undefined ? undefined : GENDERS[gender] || "", chosen: info.source === "own" ? info.gender : "", options: Object.entries(GENDERS),
  })];
  const place = places.known()[book.id];
  if (countries) {
    const own = placeOf(book.id, places.known(), settings.places);
    rows.push(factRow("Herkunft", "data-bp-origin", {
      found: place ? (place.author ? countryName(place.author) : "") : undefined,
      chosen: own && own.authorOwn ? own.author || "none" : "", options: [["none", "kein Land"], ...countries],
    }));
  }
  const hint = rows.some((row) => row.open) ? "Nur eintragen, was die Person selbst so sagt." : "";
  const source = gender !== undefined || place
    ? `<a class="link-button" href="${WIKIDATA_SEARCH}${encodeURIComponent(book.author)}" target="_blank" rel="noopener">Bei Wikidata korrigieren</a>`
      + '<button type="button" class="link-button" data-bp-author-reload>neu laden</button>' : "";
  return `<div class="bp-choices"><h4 class="bp-author-head">Autor:in</h4>${rows.map((row) => row.html).join("")}`
    + `${hint ? `<p class="note">${hint}</p>` : ""}${source ? `<p class="note bp-author-source">${source}</p>` : ""}</div>`;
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

// Asks Wikidata anew, for all your books by this author (after a correction there). Throws when it is not reachable.
export async function reloadAuthor(author) {
  const books = state.books.filter((b) => b.author === author);
  const { gender, country } = await request("POST", "api/author", { author, titles: books.map((b) => b.title) });
  genders.remember({ [author]: gender });
  if (country) places.rememberOrigin(books.map((b) => b.id), country);
}
