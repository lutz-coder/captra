// A review as text: short ones in full, of long ones the beginning and "mehr". Used for the others' reviews on the
// book page ("Freund:innen") and in the opened rows of the friends card (overview).

import { esc, on } from "./dom.js";

const SHORT = 180;            // up to this many characters a review is shown in full
const opened = new Set();     // the long ones you opened (a redraw in the background must not close them)

// The beginning, cut between two words
export function beginning(text, length = SHORT) {
  if (text.length <= length) return text;
  const cut = text.slice(0, length);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), length / 2)).replace(/[\s,;:–-]+$/, "")} …`;
}

export function reviewHtml(review) {
  const text = String(review || "").trim();
  if (!text) return "";
  const start = beginning(text);
  const open = start === text || opened.has(text);
  return `<div class="rv"><p><span translate="no">${esc(open ? text : start)}</span>`
    + `${open ? "" : ` <button type="button" class="rx-more" data-rv-more="${esc(text)}">mehr</button>`}</p></div>`;
}

export function setup() {
  on("click", "[data-rv-more]", (event, button) => {
    event.stopPropagation();
    opened.add(button.dataset.rvMore);
    button.previousElementSibling.textContent = button.dataset.rvMore;
    button.remove();
  });
}
