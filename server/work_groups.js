// Every spelling and every language of a book = one work.
//
// All spellings, English and German should be recognised as the same book. When book DNA, Hardcover and series
// hung on the exact title, a book spelled slightly differently in another profile got nothing from the engine,
// and was not asked again either (the work was done).
//
// Here all keys (candidateKey = simplified title | last name) are merged into groups:
//   - brief: key → work (table steckbrief)
//   - works: original title, English and German title → work (table werke)
//   - original titles from book_facts (key of the title ↔ key of the original title)
// If a book lacks something (book DNA, Hardcover, series), it gets it from another book of the same group.
// That costs no AI request and repairs old cases too.

import { candidateKey, coreTitle, matchKey, titleWithoutAuthor } from "../public/js/stats/recommend.js";
import { shortTitle, titleKey } from "../public/js/data/books.js";

const K = (key) => `k:${key}`;
const W = (work) => `w:${work}`;
const usable = (title) => titleKey(title).length >= 3;   // "Es" or empty titles connect nothing

export class WorkGroups {
  constructor() {
    this.parent = new Map();
    this.merges = 0;   // how often two groups became one
  }

  #find(x) {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root);
    while (this.parent.get(x) !== root) { const next = this.parent.get(x); this.parent.set(x, root); x = next; }
    return root;
  }

  #join(a, b) {
    const ra = this.#find(a);
    const rb = this.#find(b);
    if (ra === rb) return;
    this.parent.set(ra, rb);
    this.merges += 1;
  }

  // two keys belong to the same work
  sameKeys(a, b) { if (a && b) this.#join(K(a), K(b)); }

  // a title of a key, compared across spellings: "Around the World in 80 Days" = "… in Eighty Days",
  // "Noughts & Crosses" = "Noughts and Crosses" (recommend.js matchKey). author: the key's last name part.
  sameTitle(key, title, author) {
    const m = matchKey(title);
    if (key && author && m.length >= 4) this.#join(K(key), `m:${m}|${author}`);
  }

  // key belongs to a work
  keyToWork(key, work) { if (key && work) this.#join(K(key), W(work)); }

  // title (in any language) of an author belongs to a work
  titleToWork(title, author, work) { if (work && usable(title)) this.keyToWork(candidateKey(title, author), work); }

  // Group of a key (the same for all spellings and languages)
  of(key) { return this.#find(K(key)); }

  // every key the groups know
  keys() { return [...this.parent.keys()].filter((x) => x.startsWith("k:")).map((x) => x.slice(2)); }
}

// The best brief per work, whichever spelling it was asked with. Groups still merge after the briefs are read
// (original titles, Hardcover numbers) and then change their name, so it sorts the briefs anew after every merge.
// rank: brief → number, the highest one counts
export class WorkBriefs {
  #briefs = new Map();
  #best = new Map();
  #sortedAt = -1;

  constructor(groups, rank) { this.groups = groups; this.rank = rank; }

  add(briefs) {
    for (const [key, brief] of Object.entries(briefs)) this.#briefs.set(key, brief);
    this.#sortedAt = -1;
  }

  // brief of the work a key belongs to, or null
  of(key) {
    const group = this.groups.of(key);
    if (this.#sortedAt !== this.groups.merges) this.#sort();
    return this.#best.get(group) || null;
  }

  #sort() {
    this.#best.clear();
    for (const [key, brief] of this.#briefs) {
      const group = this.groups.of(key);
      const old = this.#best.get(group);
      if (!old || this.rank(brief) > this.rank(old)) this.#best.set(group, brief);
    }
    this.#sortedAt = this.groups.merges;
  }
}

// A key without accents and in one Unicode form: "wutheringheights|brontë" (Goodreads), "…|bronte" (another
// source) and "…|bronte" + combining diaeresis are one book. The keys themselves stay as they are (book DNA,
// briefs and buttons hang on them); only the work groups are joined.
export const foldedKey = (key) => String(key || "").normalize("NFKD").replace(/\p{M}/gu, "").replace(/ß/g, "ss").toLowerCase();

// → number of new connections
export function linkAccents(groups) {
  const byFolded = new Map();
  let linked = 0;
  for (const key of groups.keys()) {
    const f = foldedKey(key);
    const first = byFolded.get(f);
    if (first === undefined) { byFolded.set(f, key); continue; }
    if (groups.of(first) === groups.of(key)) continue;
    groups.sameKeys(first, key);
    linked += 1;
  }
  return linked;
}

// briefs: { key: { werk, … } } (readSteckbriefe), werke: rows of the table werke
export function workGroups(briefs = {}, works = []) {
  const g = new WorkGroups();
  for (const [key, brief] of Object.entries(briefs)) {
    if (!brief || !brief.work) continue;
    g.keyToWork(key, brief.work);
    // Also the titles from the brief itself (original, English, German), not only the table werke
    // ("The Collini Case" was missing because titel_en stayed empty in werke)
    if (brief.known) {
      const author = key.split("|")[1] || "";
      for (const t of [brief.original, brief.en, brief.de]) {
        if (usable(t)) g.sameKeys(key, `${titleKey(t)}|${author}`);
        g.sameTitle(key, t, author);
      }
    }
  }
  for (const w of works) {
    for (const t of [w.original, w.title_en, w.title_de]) {
      g.titleToWork(t, w.author, w.work);
      if (usable(t)) g.sameTitle(candidateKey(t, w.author), t, candidateKey("", w.author).slice(1));
    }
  }
  return g;
}

// Subtitle: "Die schönste Version: Roman" = "Die schönste Version". Connected only when the subtitle says nothing
// ("Roman", "A Novel", "Erzählungen" …). Otherwise not, because "Dune: Messiah" is not "Dune".
const MEANINGLESS = /^\s*(ein |eine |a |an )?(roman|novel|novelle|erzählung|erzählungen|geschichten|stories|short stories|thriller|krimi|kriminalroman|psychothriller|memoir|memoiren|biografie|biographie|essay|essays|gedichte|poems|sachbuch|bestseller)\b/i;

function subtitle(title) {
  const parts = String(title || "").split(/\s*[:;]\s*|\s+[-–—]\s+|\.\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : "";
}

// books: [{ key, title, author }]
export function linkSubtitles(groups, books) {
  const byCore = new Map();
  for (const b of books) {
    if (!b || !b.title) continue;
    const core = coreTitle(b.title);
    if (core.length < 3) continue;
    const k = `${core}|${candidateKey("x", b.author).split("|")[1]}`;
    if (!byCore.has(k)) byCore.set(k, []);
    byCore.get(k).push(b);
  }
  for (const list of byCore.values()) {
    if (list.length < 2) continue;
    const plain = (b) => !subtitle(b.title) || MEANINGLESS.test(subtitle(b.title));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.key === b.key) continue;
        if (plain(a) && plain(b)) groups.sameKeys(a.key, b.key);
      }
    }
  }
}

// A title that names the author is the same work as the title without the name ("Das Tagebuch der Anne Frank" =
// "Tagebuch" by Anne Frank). Only when at least one of the two titles contains the name.
// books: [{ key, title, author }] → number of new connections
export function linkTitlesWithoutAuthor(groups, books) {
  const byRest = new Map();
  for (const b of books) {
    if (!b || !b.title || !b.author) continue;
    const t = titleWithoutAuthor(b.title, b.author);
    if (!t.key) continue;
    const k = `${t.key}|${candidateKey("x", b.author).split("|")[1]}`;
    if (!byRest.has(k)) byRest.set(k, []);
    byRest.get(k).push({ key: b.key, named: t.named });
  }
  let linked = 0;
  for (const list of byRest.values()) {
    const named = list.filter((b) => b.named);
    if (!named.length) continue;
    for (const b of list) {
      if (groups.of(b.key) === groups.of(named[0].key)) continue;
      groups.sameKeys(named[0].key, b.key);
      linked += 1;
    }
  }
  return linked;
}

// Titles by the same author that differ only in one or two letters are the same work
// ("Der zerbrochene Krug" was suggested although "Der zerbrochne Krug" was read).
// Carefully, so different books do not merge:
//   - the same number of words, and only words with at least 4 letters may differ (not "Teil I" / "Teil II")
//   - numbers must be equal ("Band 2" is not "Band 3")
//   - at most 1 letter difference per word, at most 1 in total, from 12 letters at most 2;
//     the title has at least 8 letters
const SIMILAR_MIN = 8;

const titleWords = (title) => shortTitle(String(title || "")).toLocaleLowerCase("de").normalize("NFC")
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Edit distance (Levenshtein), stops as soon as it is bigger than limit
export function editDistance(a, b, limit = 2) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, row[j]);
    }
    if (best > limit) return limit + 1;
    prev = row;
  }
  return prev[b.length];
}

export function similarTitles(a, b) {
  const wa = titleWords(a);
  const wb = titleWords(b);
  if (!wa.length || wa.length !== wb.length) return false;
  const len = Math.min(wa.join("").length, wb.join("").length);
  if (len < SIMILAR_MIN) return false;
  const limit = len >= 12 ? 2 : 1;
  let total = 0;
  for (let i = 0; i < wa.length; i++) {
    if (wa[i] === wb[i]) continue;
    if (wa[i].length < 4 || wb[i].length < 4 || /\d/.test(wa[i]) || /\d/.test(wb[i])) return false;
    const d = editDistance(wa[i], wb[i], 1);
    if (d > 1) return false;   // at most one letter per word ("Roggen" is not "Regen")
    total += d;
    if (total > limit) return false;
  }
  return total > 0;
}

// books: [{ key, title, author }]
export function linkSimilarTitles(groups, books) {
  const byAuthor = new Map();
  for (const b of books) {
    if (!b || !b.title || !b.author) continue;
    const last = candidateKey("x", b.author).split("|")[1];
    if (!last) continue;
    if (!byAuthor.has(last)) byAuthor.set(last, new Map());
    byAuthor.get(last).set(b.key, b.title);   // one spelling per key is enough
  }
  let linked = 0;
  for (const titles of byAuthor.values()) {
    const list = [...titles.entries()];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (groups.of(list[i][0]) === groups.of(list[j][0])) continue;
        if (similarTitles(list[i][1], list[j][1])) { groups.sameKeys(list[i][0], list[j][0]); linked += 1; }
      }
    }
  }
  return linked;
}

// Books with the same Hardcover id are the same work (Hardcover lists translations as editions
// of one book). Carefully: only with the same author (last name in the key) and only when at most 6 spellings
// share the id (more would rather be a wrong hit than one book).
// hcByKey: { key: { id, … } } → number of new connections
export function linkSameHardcover(groups, hcByKey = {}) {
  const byId = new Map();
  for (const [key, h] of Object.entries(hcByKey)) {
    if (!h || h.none || !h.id) continue;
    const k = `${h.id}|${key.split("|")[1] || ""}`;
    if (!byId.has(k)) byId.set(k, []);
    byId.get(k).push(key);
  }
  let linked = 0;
  for (const keys of byId.values()) {
    if (keys.length < 2 || keys.length > 6) continue;
    for (const key of keys.slice(1)) {
      if (groups.of(key) === groups.of(keys[0])) continue;
      groups.sameKeys(keys[0], key);
      linked += 1;
    }
  }
  return linked;
}

// Read all works (the table is small, a few thousand rows). If it does not exist yet: empty.
export async function readWorks(db) {
  try {
    const { results } = await db.prepare("SELECT work, original, title_en, title_de, author FROM works").all();
    return results || [];
  } catch {
    return [];
  }
}

// Fetch missing values from the same group.
//   values: { id: value }, items: [{ id, key }], good(value) → true if the value is usable
// Changes values and returns the filled entries: [{ id, key, from }]
export function fillByWork(values, items, groups, good) {
  const best = new Map();   // Gruppe → { id, value }
  for (const item of items) {
    const v = values[item.id];
    if (!good(v)) continue;
    const g = groups.of(item.key);
    if (!best.has(g)) best.set(g, { id: item.id, value: v });
  }
  const filled = [];
  for (const item of items) {
    if (good(values[item.id])) continue;
    const found = best.get(groups.of(item.key));
    if (!found) continue;
    values[item.id] = found.value;
    filled.push({ ...item, from: found.id });
  }
  return filled;
}

// German and English title of every work, for the app (it shows titles in the language you chose).
//   works: rows of the table works, briefs: { key: { known, en, de } }
// Returns key → { de, en } or null (only the languages that are known).
// noGerman: works (works.work) whose German title the German National Library does not know (engine/python/dnb.py):
// the AI made it up, so the app shows the original or English title.
export function workTitles(groups, works = [], briefs = {}, noGerman = new Set()) {
  const byGroup = new Map();
  const invented = new Set();
  const add = (group, en, de) => {
    const t = byGroup.get(group) || {};
    if (en && !t.en) t.en = String(en).trim();
    if (de && !t.de) t.de = String(de).trim();
    byGroup.set(group, t);
  };
  for (const w of works) {
    const title = [w.original, w.title_en, w.title_de].find(usable);
    if (!title) continue;
    const group = groups.of(candidateKey(title, w.author));
    if (noGerman.has(w.work)) invented.add(group);
    add(group, w.title_en, noGerman.has(w.work) ? "" : w.title_de);
  }
  for (const [key, brief] of Object.entries(briefs)) if (brief && brief.known) add(groups.of(key), brief.en, invented.has(groups.of(key)) ? "" : brief.de);
  return (key) => {
    const t = byGroup.get(groups.of(key));
    return t && (t.en || t.de) ? { ...t } : null;
  };
}

// For the app: which keys of all profiles are one work (only works with more than one spelling; key → number).
// The app compares books of different people with it ("Du und …", who read a book): "In 80 Tagen um die Welt"
// (you) = "Reise um die Welt in 80 Tagen" (a friend). keysByProfile: { profile: [keys] }
// → { works: { key: n }, acrossProfiles: works whose spellings come from at least two people }
export function sharedWorks(groups, keysByProfile) {
  const byRoot = new Map();
  for (const [profile, keys] of Object.entries(keysByProfile)) {
    for (const key of keys) {
      const root = groups.of(key);
      if (!byRoot.has(root)) byRoot.set(root, { keys: new Set(), profiles: new Map() });
      const g = byRoot.get(root);
      g.keys.add(key);
      if (!g.profiles.has(profile)) g.profiles.set(profile, new Set());
      g.profiles.get(profile).add(key);
    }
  }
  const works = {};
  let n = 0, acrossProfiles = 0;
  for (const g of byRoot.values()) {
    if (g.keys.size < 2) continue;
    n += 1;
    for (const key of g.keys) works[key] = n;
    const spellings = new Set([...g.profiles.values()].map((keys) => [...keys].sort().join(",")));
    if (g.profiles.size >= 2 && spellings.size >= 2) acrossProfiles += 1;
  }
  return { works, acrossProfiles };
}
