// Likes and comments on the others' books (since 4.8): data from the server, buttons and threads for the friends
// card and the page "Neuigkeiten" (ui/pages/news.js), the dot on the profile picture.
// Calculations: stats/reactions.js, server: server/reactions.js (/api/reactions).

import { news, onEvent, unseenCount } from "../stats/reactions.js";
import { whoAmI } from "./access.js";
import { el, esc, num, on } from "./dom.js";
import { followersOf } from "./follow.js";
import * as log from "./log.js";
import { allProfiles, avatarHtml } from "./profiles.js";
import { currentProfile, loadGlobal, saveLocal } from "./storage.js";
import { request } from "./sync.js";

const CHECK_MINUTES = 2;    // ask the server for new reactions at most this often
let list = [];
let lastCheck = 0;
let running = null;
const openThreads = new Set();   // "owner\ntarget" with the comments shown
let redraw = () => {};   // set in setup()

// You: your own profile (also when the admin looks at another one)
export const me = () => whoAmI().profile || currentProfile();
// Whose news: always yours, also when you look at another profile (news belong to your own profile)
export const viewer = () => me();
export const reactions = () => list;
export const profileOf = (id) => allProfiles().find((p) => p.id === id) || { id, name: id };
const firstName = (id) => String(profileOf(id).name || "").split(/\s+/)[0];

export async function load(force = false) {
  if (running) return running;
  if (!force && Date.now() - lastCheck < CHECK_MINUTES * 60_000) return list;
  running = (async () => {
    try {
      const data = await request("GET", "api/reactions");
      list = Array.isArray(data.reactions) ? data.reactions : [];
      lastCheck = Date.now();
      renderBadge();
      redraw();
    } catch (error) {
      if (!error.login) log.warning(`Likes und Kommentare nicht geladen: ${error.message}`);
    } finally {
      running = null;
    }
    return list;
  })();
  return running;
}

// More things to count: recommended books (ui/tips.js)
let alsoUnseen = () => 0;
export const countToo = (fn) => { alsoUnseen = fn; };

// The dot on the profile picture and the count in the menu: new likes, comments, followers and recommendations for you
export function renderBadge() {
  const n = alsoUnseen() + unseenCount(list, viewer(), seenAt()) + followersOf(viewer()).filter((f) => f.at > seenAt()).length;
  const badge = el("news-badge");
  if (badge) {
    badge.hidden = n === 0;
    badge.textContent = n > 9 ? "9+" : String(n);
  }
  const count = el("news-count");
  if (count) count.textContent = n ? String(n) : "";
}

export function markSeen() {
  saveLocal(SEEN_KEY(), String(Date.now()));
  renderBadge();
}

// When you last opened "Neuigkeiten": on this device, per person (not in the profile settings, which belong to the
// profile you look at)
const SEEN_KEY = () => `captra_news_seen:${me()}`;
export const seenAt = () => Number(loadGlobal(SEEN_KEY())) || 0;
export const newsItems = (since = seenAt()) => news(list, viewer(), since);

// Icons (outline / filled heart, speech bubble)
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/></svg>';
const BUBBLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.5a7.5 7 0 0 1-10.6 6.4L4.5 19.5l1.4-4A7.5 7 0 1 1 20 11.5z"/></svg>';
export const SHOWN_COMMENTS = 2;   // on the card: the newest two, the rest behind "alle N Kommentare"

const dataOf = (owner, target, title) => `data-owner="${esc(owner)}" data-target="${esc(target)}" data-title="${esc(title)}"`;

// Attributes for a row that can be liked with a double tap (not your own)
export function rowAttrs(owner, target, title) {
  return owner === me() ? "" : ` data-dbl-like ${dataOf(owner, target, title)}`;
}

// Heart and speech bubble on the right of a row. Your own books: only the counts.
export function sideHtml(owner, target, title) {
  const self = me();
  const r = onEvent(list, owner, target, self);
  const data = dataOf(owner, target, title);
  const names = r.likes.map(firstName).join(", ");
  const count = (n) => (n ? `<small>${num(n)}</small>` : "");
  const heart = owner === self
    ? (r.likes.length ? `<span class="rx-btn rx-heart on" title="${esc(names)}">${HEART}${count(r.likes.length)}</span>` : "")
    : `<button type="button" class="rx-btn rx-heart${r.liked ? " on" : ""}" ${data} data-like-id="${esc(r.likeId)}" aria-pressed="${r.liked}" `
      + `title="${esc(names || "Gefällt mir")}" aria-label="Gefällt mir">${HEART}${count(r.likes.length)}</button>`;
  const talk = `<button type="button" class="rx-btn rx-talk" ${data} aria-label="Kommentieren">${BUBBLE}${count(r.comments.length)}</button>`;
  return `<span class="rx-side">${talk}${heart}</span>`;   // the heart on the far right
}

// Below a row: who liked it, the comments (on the card the newest SHOWN_COMMENTS) and, when opened, the input field.
// all: every comment and the field always open ("Neuigkeiten")
export function commentsHtml(owner, target, title, { all = false } = {}) {
  const self = me();
  const r = onEvent(list, owner, target, self);
  const key = `${owner}\n${target}`;
  const opened = all || openThreads.has(key);
  const shown = opened ? r.comments : r.comments.slice(-SHOWN_COMMENTS);
  const hidden = r.comments.length - shown.length;
  const likes = all && r.likes.length ? `<p class="rx-likes">${HEART}<span>${esc(r.likes.map(firstName).join(", "))}</span></p>` : "";
  const more = hidden ? `<button type="button" class="rx-more" ${dataOf(owner, target, title)}>alle ${num(r.comments.length)} Kommentare</button>` : "";
  const comments = shown.map((c) => `<li class="rx-comment"><span class="avatar rx-avatar">${avatarHtml(profileOf(c.author))}</span>`
    + `<span><strong>${esc(firstName(c.author))}</strong> ${esc(c.text)}</span>`
    + (c.author === self ? `<button type="button" class="rx-delete" data-reaction="${esc(c.id)}" title="Löschen" aria-label="Löschen">×</button>` : "") + "</li>").join("");
  const form = opened ? `<form class="rx-form" ${dataOf(owner, target, title)}><input type="text" maxlength="500" enterkeyhint="send" `
    + `placeholder="${owner === self ? "Antworten …" : "Kommentieren …"}" aria-label="Kommentar"><button type="submit">Senden</button></form>` : "";
  if (!likes && !more && !comments && !form) return "";
  return `<div class="rx">${likes}${more}${comments ? `<ul class="rx-comments">${comments}</ul>` : ""}${form}</div>`;
}

// "Neuigkeiten": likes, all comments and the field
export const threadHtml = (owner, target, title) => commentsHtml(owner, target, title, { all: true });

let focusNext = "";   // the field to focus after the redraw (opened with the speech bubble)

function heartPop(row) {
  const pop = document.createElement("span");
  pop.className = "rx-pop";
  pop.innerHTML = HEART;
  row.appendChild(pop);
  setTimeout(() => pop.remove(), 800);
}

async function like(button, { onlyLike = false } = {}) {
  const { owner, target, title, likeId } = button.dataset;
  if (likeId && onlyLike) return;   // a double tap only likes (as on Instagram), it never takes a like back
  button.classList.toggle("on", !likeId);   // at once, the server follows
  if (likeId) await send("DELETE", { id: likeId });
  else await send("POST", { owner, target, title, kind: "like" });
}

async function send(method, body) {
  try {
    const result = await request(method, "api/reactions", { as: me(), ...body });
    await load(true);
    return result;
  } catch (error) {
    log.warning(`Nicht gespeichert: ${error.message}`);
    return null;
  }
}

// draw: redraws the page that shows reactions (card or "Neuigkeiten")
export function setup(draw) {
  redraw = () => {
    draw();
    if (!focusNext) return;
    const form = [...document.querySelectorAll(".rx-form")].find((f) => `${f.dataset.owner}\n${f.dataset.target}` === focusNext);
    focusNext = "";
    if (form) form.querySelector("input").focus();
  };
  on("click", ".rx-heart", async (event, button) => {
    event.stopPropagation();
    if (button.tagName === "BUTTON") await like(button);
  });
  on("click", ".rx-talk, .rx-more", (event, button) => {
    event.stopPropagation();
    const key = `${button.dataset.owner}\n${button.dataset.target}`;
    if (openThreads.has(key) && button.classList.contains("rx-talk")) openThreads.delete(key);
    else {
      openThreads.add(key);
      if (button.classList.contains("rx-talk")) focusNext = key;
    }
    redraw();
    load();
  });
  on("click", ".rx-delete", async (event, button) => {
    event.stopPropagation();
    button.disabled = true;
    await send("DELETE", { id: button.dataset.reaction });
  });
  // Double tap on a row = like (touch: two taps within DOUBLE_TAP ms; mouse: dblclick)
  const DOUBLE_TAP = 300;
  let lastTap = { row: null, at: 0 };
  const onDouble = (row) => {
    const heart = row.querySelector("button.rx-heart");
    heartPop(row);
    if (heart) like(heart, { onlyLike: true });
  };
  document.addEventListener("touchend", (event) => {
    const row = event.target instanceof Element ? event.target.closest("[data-dbl-like]") : null;
    if (!row || event.target.closest("button, input, form, a")) return;
    const now = Date.now();
    if (lastTap.row === row && now - lastTap.at < DOUBLE_TAP) {
      event.preventDefault();   // no zoom, no click
      lastTap = { row: null, at: 0 };
      onDouble(row);
    } else lastTap = { row, at: now };
  }, { passive: false });
  document.addEventListener("dblclick", (event) => {
    const row = event.target instanceof Element ? event.target.closest("[data-dbl-like]") : null;
    if (!row || event.target.closest("button, input, form, a")) return;
    window.getSelection()?.removeAllRanges();
    onDouble(row);
  });
  document.addEventListener("submit", async (event) => {
    const form = event.target instanceof Element ? event.target.closest(".rx-form") : null;
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector("input");
    const text = input.value.trim();
    if (!text) return;
    input.disabled = true;
    const { owner, target, title } = form.dataset;
    const done = await send("POST", { owner, target, title, kind: "comment", text });
    if (!done) input.disabled = false;
  });
}
