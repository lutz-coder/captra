// Following other profiles (since 4.30). Pure calculations; ui/follow.js reads and writes the settings.
//
// settings.following = { profile id: when (ms) }, 0 = since before there was following (no news about that).
// null = never chosen (a profile from before 4.30 that has not opened the app since): follows everyone who was there
// then (thereBefore), not those who came later.
// Only followed profiles are "Freund:innen": card on the overview, book page, lane "Freund:innen lieben"
// (engine/python/compute.py friends_of).

import { addDays } from "../data/dates.js";

export const FOLLOW_DAYS = 14;   // "Ben folgt jetzt Anna" stays on the card this long, like the books there

const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// people: [{ id, following }] → the ids from before there was following: they never chose, have an undated
// entry in their list or stand undated in another one. Everyone newer starts with an empty list and only gets dated
// entries (ui/profiles.js createProfile).
export function thereBefore(people) {
  const undatedOf = (p) => (isMap(p.following) ? Object.keys(p.following).filter((id) => !p.following[id]) : []);
  const listed = new Set(people.flatMap(undatedOf));
  return people.filter((p) => !isMap(p.following) || undatedOf(p).length || listed.has(p.id)).map((p) => p.id);
}

// The ids (of `ids`, without yourself) that this profile follows. before: thereBefore(people)
export function followedIds(following, ids, me, before) {
  return ids.filter((id) => id !== me && (isMap(following) ? id in following : before.includes(id)));
}

// The start for a profile that never chose: everyone from before, without a date
export const everyone = (before, me) => Object.fromEntries(before.filter((id) => id !== me).map((id) => [id, 0]));

// Follow or unfollow → the new settings.following (the old one stays)
export function toggled(following, before, me, id, now) {
  const next = isMap(following) ? { ...following } : everyone(before, me);
  if (id in next) delete next[id];
  else if (id !== me) next[id] = now;
  return next;
}

// people: [{ id, following }] → who follows me since when: [{ id, at }], newest first (only with a date)
export function newFollowers(people, me) {
  return people.filter((p) => p.id !== me && isMap(p.following) && p.following[me] > 0)
    .map((p) => ({ id: p.id, at: p.following[me] })).sort((a, b) => b.at - a.at);
}

function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Whom the people you follow started to follow lately, one entry per person and day, newest first:
// [{ id, day, whom: [ids] }]. known: the profiles that still exist
export function followNews(people, known, today, days = FOLLOW_DAYS) {
  const since = addDays(today, -(days - 1));
  const rows = new Map();
  for (const { id, following } of people) {
    if (!isMap(following)) continue;
    for (const [whom, at] of Object.entries(following).sort((a, b) => a[1] - b[1])) {
      if (!(at > 0) || whom === id || !known.includes(whom)) continue;
      const day = localDay(at);
      if (day < since) continue;
      const key = `${day}\n${id}`;
      if (!rows.has(key)) rows.set(key, { id, day, whom: [] });
      rows.get(key).whom.push(whom);
    }
  }
  return [...rows.values()].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}

// Search by name: every typed word must start a word of the name ("ma" finds Marta and Anna-Maria), accents do not matter
const plain = (text) => String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export function findPeople(profiles, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return profiles.filter((p) => {
    const parts = plain(p.name).split(/[\s-]+/);
    return words.every((w) => parts.some((part) => part.startsWith(w)));
  });
}
