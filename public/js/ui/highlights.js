// Highlight cards: a sentence, a big number, two small bars for comparisons.
// The calculation is in stats/highlights.js. Used by Übersicht and Verlauf.

import { highlights } from "../stats/highlights.js";
import * as dna from "./dna.js";
import { esc, num, setHtml, show } from "./dom.js";
import { settings } from "./state.js";
import { shownTitle } from "./titles.js";

export function renderHighlights(boxId, books, now, { most = Infinity, ...options } = {}) {
  const list = highlights(books, now, { dna: dna.known(), formats: settings.formats, nameOf: (b) => `„${shownTitle(b)}“`, ...options }).slice(0, most);
  show(boxId, list.length > 0);
  setHtml(`${boxId}-list`, list.map((h) => {
    const max = Math.max(1, ...(h.bars || []).map((b) => b.value));
    const bars = (h.bars || []).map((b) => `<div class="hl-bar${b.strong ? " strong" : ""}"><span>${esc(b.label)}</span>`
      + `<i style="width:${Math.max(4, (b.value / max) * 100)}%"></i><b>${num(b.value, b.value % 1 ? 1 : 0)}</b></div>`).join("");
    return `<div class="hl-card"><h3>${esc(h.title)}</h3><p>${esc(h.text)}</p>`
      + `<div class="hl-value">${num(h.value, h.decimals || 0)} <small>${esc(h.unit)}</small></div>${bars}</div>`;
  }).join(""));
}
