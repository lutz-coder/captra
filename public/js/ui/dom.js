// Small helpers to write content into the page and listen to clicks.

import { formatNumber } from "../stats/common.js";
import { shownTitle } from "./titles.js";
import { DECIMAL } from "../i18n.js";

export const el = (id) => document.getElementById(id);

export function setText(id, text) {
  el(id).textContent = text;
}

export function setHtml(id, html) {
  el(id).innerHTML = html;
}

export function show(id, visible = true) {
  el(id).hidden = !visible;
}

// Listen to an event, also for elements that do not exist yet at the start:
//   on("click", "#refresh-now", (event, button) => …)
// The handler gets the event and the element that matches the selector.
export function on(type, selector, handler) {
  document.addEventListener(type, (event) => {
    const target = event.target instanceof Element ? event.target.closest(selector) : null;
    if (target) handler(event, target);
  });
}

// Write text safely into HTML ("<b>" becomes "&lt;b&gt;")
export function esc(text) {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

export const num = (value, decimals = 0) => formatNumber(value, decimals);

// 4.5 → "4,5 ★"
export function stars(rating) {
  if (!rating) return "";
  return `${String(Math.round(rating * 100) / 100).replace(".", DECIMAL)} ★`;
}

// Stars as characters, with a real partial star instead of "½" (ratings in quarters):
// 3.25 → ★★★ + a star filled to a quarter, 3.75 → ★★★ + three quarters. Rounded to quarters.
// Returns HTML (the partial star is a <span>, css/discover.css .star-part).
export function starIcons(rating) {
  if (!rating) return "";
  const quarters = Math.round(rating * 4);
  const full = Math.floor(quarters / 4);
  const part = quarters % 4;
  const label = String(quarters / 4).replace(".", DECIMAL);
  return `<span class="star-icons" aria-label="${label} Sterne" title="${label} ★">${"★".repeat(full)}`
    + (part ? `<span class="star-part" style="--fill:${part * 25}%">★</span>` : "") + "</span>";
}

export function daysText(days) {
  if (days === null || days === undefined) return "";
  if (days <= 0) return "seit heute";
  if (days === 1) return "seit gestern";
  if (days < 60) return `seit ${days} Tagen`;
  if (days < 730) return `seit ${Math.round(days / 30.44)} Monaten`;
  return `seit ${num(days / 365.25, 1)} Jahren`;
}

export const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;

// A book row: title bold, author and extra info below. Tapping opens the book window.
export function bookHtml(book, extra = "") {
  const meta = [esc(book.author), extra].filter(Boolean).join(" · ");
  return `<li class="book" data-book-info="${esc(book.id)}"><strong translate="no">${esc(shownTitle(book))}</strong><span>${meta}</span></li>`;
}

// Download a file (backup, export)
export function download(name, text, type = "application/json") {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  document.body.appendChild(link);
  link.click();
  setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
}

// Read a colour from css/colors.css, e.g. css("--accent")
export function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export const isPhone = () => window.matchMedia("(max-width: 760px)").matches;
export const canHover = () => window.matchMedia("(hover: hover)").matches;

// Bar list like the top 10: [{ label, detail, value, shown }]
export function barsHtml(rows, color = "") {
  const top = Math.max(1, ...rows.map((r) => r.value));
  return rows.map((r) => `<li><div class="bar-label"><strong>${esc(r.label)}</strong>${r.detail ? `<span>${esc(r.detail)}</span>` : ""}</div>`
    + `<div class="bar-track"><div class="bar-fill" style="width:${Math.round((100 * r.value) / top)}%${color ? `;background:var(${color})` : ""}"></div></div>`
    + `<span class="bar-value">${esc(r.shown)}</span></li>`).join("");
}


// What scrolls the page: on the phone main (layout.css), on the desktop the whole document.
// scrollTop, scrollTo and the scroll event work the same on both.
export function scroller() {
  const main = document.querySelector("main");
  return main && getComputedStyle(main).overflowY === "auto" ? main : document.scrollingElement || document.documentElement;
}
// where the scroll event of scroller() arrives (the document's comes on window)
export const scrollTarget = () => (scroller() === document.querySelector("main") ? scroller() : window);
