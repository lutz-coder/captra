// "Neuigkeiten" (profile picture → menu): likes and comments on your books and answers in threads you wrote in,
// new followers and recommended books (ui/tips.js), as far back as they go (the friends card only shows the last two weeks). One card per book event, newest first;
// new ones (since you last looked) are marked. Opening the page counts as seen (the dot on the picture goes away).
// Data and threads: ui/reactions.js.

import { kindOf, targetOf } from "../../stats/reactions.js";
import { setHtml, esc, show, starIcons } from "../dom.js";
import { buttonHtml, followersOf } from "../follow.js";
import * as rx from "../reactions.js";
import { avatarHtml } from "../profiles.js";
import * as tips from "../tips.js";
import { register } from "../router.js";

const KIND = { finished: "beendet", started: "angefangen", added: "gemerkt", tip: "empfohlen" };
const MAX_CARDS = 60;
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
  const followers = followersOf(self);
  const recommended = tips.newsCards(since, dateText);
  show("news-empty", threads.size + followers.length + recommended.length === 0);
  const cards = [...[...threads.values()].map((t) => ({ at: t.items[0].reaction.created, html: threadCard(t, self) })),
    ...followers.map((f) => ({ at: f.at, html: followerCard(f) })), ...recommended.map((r) => ({ at: r.at, html: tipCard(r) }))].sort((a, b) => b.at - a.at);
  setHtml("news-list", cards.slice(0, MAX_CARDS).map((c) => c.html).join(""));
  tips.markSeen();
  rx.markSeen();
  rx.load();
  tips.load();
});

function threadCard(t, self) {
  const unseen = t.items.some((i) => i.unseen);
  const latest = t.items[0].reaction;
  const whose = t.owner === self ? (self === rx.me() ? "Dein Buch" : `Buch von ${esc(firstName(self))}`) : `Buch von ${esc(firstName(t.owner))}`;
  const who = [...new Set(t.items.map((i) => i.reaction.author))].map((id) => `<span class="avatar rx-avatar">${avatarHtml(rx.profileOf(id))}</span>`).join("");
  return `<li class="card news-item${unseen ? " unseen" : ""}"><div class="news-head">${who}`
    + `<span><strong translate="no">${esc(t.title || "")}</strong><small><span>${whose}</span> · <span>${esc(KIND[kindOf(t.target)] || "")}</span> · <span>${esc(dateText(latest.created))}</span></small></span></div>`
    + rx.threadHtml(t.owner, t.target, t.title) + "</li>";
}

// A book somebody recommends to you, or one you recommended that they have read: with its likes and comments
function tipCard({ unseen, html, owner, book, small }) {
  if (html) return `<li class="card news-item${unseen ? " unseen" : ""}">${html}</li>`;
  const target = targetOf({ kind: "finished", book });
  return `<li class="card news-item${unseen ? " unseen" : ""}"><div class="news-head"><span class="avatar rx-avatar">${avatarHtml(rx.profileOf(owner))}</span>`
    + `<span><strong translate="no">${esc(firstName(owner))}: ${esc(book.title)}</strong>${small}</span></div>`
    + `${book.rating ? `<span class="stars">${starIcons(book.rating)}</span>` : ""}${rx.threadHtml(owner, target, book.title)}</li>`;
}

// Someone follows you: a tap opens their profile, "Folgen" follows back
function followerCard({ id, at }) {
  return `<li class="card news-item news-follower${at > since ? " unseen" : ""}"><button type="button" class="person-open" data-person="${esc(id)}">`
    + `<span class="avatar">${avatarHtml(rx.profileOf(id))}</span><span class="person-text"><strong translate="no">${esc(rx.profileOf(id).name)}</strong>`
    + `<small><span>folgt dir jetzt</span> · <span>${esc(dateText(at))}</span></small></span></button>${buttonHtml(id)}</li>`;
}
