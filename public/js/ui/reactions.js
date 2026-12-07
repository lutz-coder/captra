// Likes and comments on the others' books (since 4.8): data from the server, buttons and threads for the friends
// card and the page "Neuigkeiten" (ui/pages/news.js), the dot on the profile picture.
// Calculations: stats/reactions.js, server: server/reactions.js (/api/reactions).

import { news, onEvent, unseenCount } from "../stats/reactions.js";
import { whoAmI } from "./access.js";
import { el, esc, num, on } from "./dom.js";
import * as log from "./log.js";
import { allProfiles, avatarHtml } from "./profiles.js";
import { saveSettings, settings } from "./state.js";
import { currentProfile } from "./storage.js";
import { request } from "./sync.js";

const CHECK_MINUTES = 2;    // ask the server for new reactions at most this often
let list = [];
let lastCheck = 0;
let running = null;
const openThreads = new Set();   // "owner\ntarget" with the comments shown
let redraw = () => {};

// You: your own profile (also when the admin looks at another one)
export const me = () => whoAmI().profile || currentProfile();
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

// The dot on the profile picture and the count in the menu: new likes and comments for you
export function renderBadge() {
  const n = unseenCount(list, me(), Number(settings.news_seen) || 0);
  const badge = el("news-badge");
  if (badge) {
    badge.hidden = n === 0;
    badge.textContent = n > 9 ? "9+" : String(n);
  }
  const count = el("news-count");
  if (count) count.textContent = n ? String(n) : "";
}

export function markSeen() {
  settings.news_seen = Date.now();
  saveSettings();
  renderBadge();
}

export const seenAt = () => Number(settings.news_seen) || 0;
export const newsItems = (since = seenAt()) => news(list, me(), since);

// Heart, speech bubble and (opened) the thread under one event of `owner`.
// event: { target, title }. Your own events: only what others wrote, no buttons for yourself.
export function threadHtml(owner, target, title, { alwaysOpen = false } = {}) {
  const self = me();
  const r = onEvent(list, owner, target, self);
  const key = `${owner}\n${target}`;
  const opened = alwaysOpen || openThreads.has(key);
  const mine = owner === self;
  const likeNames = r.likes.map(firstName).join(", ");
  const data = `data-owner="${esc(owner)}" data-target="${esc(target)}" data-title="${esc(title)}"`;
  const buttons = mine
    ? (r.likes.length ? `<span class="rx-likes" title="${esc(likeNames)}">♥ ${esc(likeNames)}</span>` : "")
    : `<button type="button" class="rx-like${r.liked ? " on" : ""}" ${data} data-like-id="${esc(r.likeId)}" aria-pressed="${r.liked}" title="${esc(likeNames || "Gefällt mir")}">`
      + `${r.liked ? "♥" : "♡"}${r.likes.length ? ` ${num(r.likes.length)}` : ""}</button>`;
  const talk = alwaysOpen ? "" : `<button type="button" class="rx-talk" ${data} aria-expanded="${opened}">💬${r.comments.length ? ` ${num(r.comments.length)}` : ""}</button>`;
  const comments = r.comments.map((c) => `<li class="rx-comment"><span class="avatar rx-avatar">${avatarHtml(profileOf(c.author))}</span>`
    + `<span><strong>${esc(firstName(c.author))}</strong> ${esc(c.text)}</span>`
    + (c.author === self ? `<button type="button" class="rx-delete" data-reaction="${esc(c.id)}" title="Löschen">×</button>` : "") + "</li>").join("");
  const form = `<form class="rx-form" ${data}><input type="text" maxlength="500" placeholder="${mine ? "Antworten …" : "Kommentieren …"}" aria-label="Kommentar">`
    + "<button type=\"submit\">Senden</button></form>";
  return `<div class="rx">${buttons || talk ? `<div class="rx-bar">${buttons}${talk}</div>` : ""}`
    + (opened ? `<ul class="rx-comments">${comments}</ul>${form}` : "") + "</div>";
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
  redraw = draw;
  on("click", ".rx-like", async (event, button) => {
    event.stopPropagation();
    const { owner, target, title, likeId } = button.dataset;
    button.disabled = true;
    if (likeId) await send("DELETE", { id: likeId });
    else await send("POST", { owner, target, title, kind: "like" });
  });
  on("click", ".rx-talk", (event, button) => {
    event.stopPropagation();
    const key = `${button.dataset.owner}\n${button.dataset.target}`;
    if (openThreads.has(key)) openThreads.delete(key);
    else openThreads.add(key);
    redraw();
    load();
  });
  on("click", ".rx-delete", async (event, button) => {
    event.stopPropagation();
    button.disabled = true;
    await send("DELETE", { id: button.dataset.reaction });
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
