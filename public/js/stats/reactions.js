// Likes and comments on the others' books (since 4.8). Pure calculations; data: ui/reactions.js, server/reactions.js.
//
// A reaction: { id, owner, target, title, author, kind: "like" | "comment", text, created (ms) }
//   owner:  the profile whose event it is (who finished, started or saved the book)
//   target: the event, "finished|<title key>" (targetOf): the same book finished by the same person = one thread,
//           whether it came from the export or the live shelf; "tip|<title key>": the book they recommend on their profile
//   author: who liked or commented
//
//   onEvent()   likes and comments of one event (friends card)
//   news()      what concerns you: reactions to your books and answers in threads you wrote in ("Neuigkeiten")

import { titleKey } from "../data/books.js";

export const targetOf = (event) => `${event.kind}|${titleKey(event.book.title)}`;

// → { likes: [author], liked: bool (by me), comments: [reaction] oldest first }
export function onEvent(reactions, owner, target, me) {
  const mine = (reactions || []).filter((r) => r.owner === owner && r.target === target);
  const likes = mine.filter((r) => r.kind === "like");
  return {
    likes: likes.map((r) => r.author),
    liked: likes.some((r) => r.author === me),
    likeId: (likes.find((r) => r.author === me) || {}).id || "",
    comments: mine.filter((r) => r.kind === "comment").sort((a, b) => a.created - b.created),
  };
}

// What concerns me, newest first: [{ reaction, why: "yours" | "thread", unseen }]
//   yours:  someone reacted to one of your books
//   thread: someone else wrote in a thread on another person's book where you wrote too
// Your own reactions are never news. seenAt: when you last opened "Neuigkeiten" (ms).
export function news(reactions, me, seenAt = 0) {
  const list = reactions || [];
  const wrote = new Set(list.filter((r) => r.author === me && r.kind === "comment").map((r) => `${r.owner}\n${r.target}`));
  const items = [];
  for (const r of list) {
    if (r.author === me) continue;
    let why = "";
    if (r.owner === me) why = "yours";
    else if (r.kind === "comment" && wrote.has(`${r.owner}\n${r.target}`)) why = "thread";
    if (why) items.push({ reaction: r, why, unseen: r.created > seenAt });
  }
  return items.sort((a, b) => b.reaction.created - a.reaction.created);
}

export const unseenCount = (reactions, me, seenAt) => news(reactions, me, seenAt).filter((n) => n.unseen).length;

// "beendet", "angefangen", "gemerkt", "empfohlen" from a target
export const kindOf = (target) => String(target || "").split("|")[0];
