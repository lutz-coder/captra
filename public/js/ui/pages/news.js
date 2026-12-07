// "Neuigkeiten" (profile picture → menu): likes and comments on your books and answers in threads you wrote in,
// as far back as they go (the friends card only shows the last two weeks). One card per book event, newest first;
// new ones (since you last looked) are marked. Opening the page counts as seen (the dot on the picture goes away).
// Data and threads: ui/reactions.js.

import { kindOf } from "../../stats/reactions.js";
import { setHtml, esc, show } from "../dom.js";
import * as rx from "../reactions.js";
import { avatarHtml } from "../profiles.js";
import { register } from "../router.js";

const KIND = { finished: "beendet", started: "angefangen", added: "gemerkt" };
const MAX_THREADS = 60;
let since = 0;        // "new" = after this (when you last looked before opening the page now)
let lastDrawn = 0;
const firstName = (id) => String(rx.profileOf(id).name || "").split(/\s+/)[0];

function dateText(ms) {
  const d = new Date(ms);
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
}

register("news", () => {
  if (Date.now() - lastDrawn > 60_000) since = rx.seenAt();   // a fresh visit, not a redraw while you are here
  lastDrawn = Date.now();
  const items = rx.newsItems(since);
  const self = rx.viewer();
  // one card per thread (owner + event), in the order of its newest news
  const threads = new Map();
  for (const item of items) {
    const r = item.reaction;
    const key = `${r.owner}\n${r.target}`;
    if (!threads.has(key)) threads.set(key, { owner: r.owner, target: r.target, title: r.title, items: [] });
    threads.get(key).items.push(item);
  }
  show("news-empty", threads.size === 0);
  setHtml("news-list", [...threads.values()].slice(0, MAX_THREADS).map((t) => {
    const unseen = t.items.some((i) => i.unseen);
    const latest = t.items[0].reaction;
    const whose = t.owner === self ? (self === rx.me() ? "Dein Buch" : `Buch von ${esc(firstName(self))}`) : `Buch von ${esc(firstName(t.owner))}`;
    const who = [...new Set(t.items.map((i) => i.reaction.author))].map((id) => `<span class="avatar rx-avatar">${avatarHtml(rx.profileOf(id))}</span>`).join("");
    return `<li class="card news-item${unseen ? " unseen" : ""}"><div class="news-head">${who}`
      + `<span><strong translate="no">${esc(t.title || "")}</strong><small><span>${whose}</span> · <span>${esc(KIND[kindOf(t.target)] || "")}</span> · <span>${esc(dateText(latest.created))}</span></small></span></div>`
      + rx.threadHtml(t.owner, t.target, t.title) + "</li>";
  }).join(""));
  rx.markSeen();
  rx.load();
});
