// What the engine hands on: the data the app needs per profile, the list for the Python lookup and the check
// report (Markdown for Discord).

import { READ, DNF } from "../public/js/data/books.js";
import { typeAverages } from "../public/js/stats/profile_page.js";
import { candidateKey } from "../public/js/stats/recommend.js";
import { AXES, MAX_TAGS, TAGS } from "../server/dna.js";
import { bookKey } from "../server/places.js";
import { profileLabel } from "./overview.mjs";
import { poolId } from "./python_input.mjs";

// ============================================================
// What the app needs of a profile so it does not have to look anything up itself
// ============================================================

// the app keeps reviews under "id|stars|text length" (ui/review_tone.js stamp)
export const reviewStamp = (b) => `${b.id}|${b.rating}|${String(b.review || "").length}`;

export function appData(p, { pool, dna, facts, tone, notes, sizes, titlesOf = null, works = {} }) {
  const ids = new Set([...p.books.map((b) => String(b.id)), ...p.current.map((b) => String(b.id)), ...pool.map((b) => poolId(b.key))]);
  const keys = new Set([...p.books, ...p.current].map((b) => candidateKey(b.title, b.author)));
  for (const b of pool) keys.add(b.key);
  const pick = (map, wanted) => Object.fromEntries(Object.entries(map || {}).filter(([key, v]) => v && wanted.has(key)));
  const reviewNotes = {};
  for (const b of p.books) {
    if (!(b.id in tone)) continue;
    const n = notes[b.id] || {};
    reviewNotes[reviewStamp(b)] = { t: tone[b.id], p: n.p || [], k: n.k || [] };
  }
  // German and English title of your books and the pool (ui/titles.js): key → { de, en }
  const titles = {};
  if (titlesOf) for (const key of keys) { const t = titlesOf(key); if (t) titles[key] = t; }
  // one work in several spellings, across all profiles (server/work_groups.js sharedWorks; ui/works.js)
  return { pool, dna: pick(dna, ids), facts: pick(facts, keys), notes: reviewNotes, sizes: sizes || {}, titles, works: works || {} };
}

// ============================================================
// Check report: what looks odd to the engine
// ============================================================

// Is a book DNA usable (known, all axes)? And how good is a brief: 2 = with valid DNA,
// 1 = known, but DNA missing or broken, 0 = unknown to the AI, -1 = none
export const dnaGood = (d) => Boolean(d && d.known && Array.isArray(d.axes) && d.axes.length === AXES.length);
export function briefRank(brief) {
  if (!brief) return -1;
  if (brief.known === false) return 0;
  return dnaGood(brief.dna) ? 2 : 1;
}

// briefOf: the brief of a book (also via its work), so the report says WHY the book DNA is missing.
// listed: keys on the list for brief requests. For "no brief yet" the report shows author and key, and
// whether the book is on the list at all
export function checkReport(input, { briefOf = null, listed = null } = {}) {
  const { books, dnaById, hcByKey } = input;
  const read = books.filter((b) => b.shelf === READ);
  const warnings = [];
  const noDna = read.filter((b) => !(dnaById[b.id] && dnaById[b.id].known));
  const examples = (list) => list.slice(0, 3).map((b) => b.title).join(", ");
  if (noDna.length && briefOf) {
    const none = noDna.filter((b) => !briefOf(b));
    const unknown = noDna.filter((b) => briefOf(b) && briefOf(b).known === false);
    const odd = noDna.filter((b) => briefOf(b) && briefOf(b).known !== false);
    const detail = (list) => list.slice(0, 3).map((b) => {
      const k = candidateKey(b.title, b.author);
      return `${b.title} – ${b.author || "ohne Autor:in"} [${k}${listed && !listed.has(k) ? ", steht NICHT auf der Liste" : ""}]`;
    }).join(", ");
    // why is the book DNA missing despite a brief?
    const why = (list) => {
      const counts = {};
      for (const b of list) {
        const d = briefOf(b).dna;
        const reason = dnaGood(d) ? "DNA im Steckbrief gut, kam aber nicht an"
          : !d ? "Steckbrief ohne DNA-Feld"
            : d.known === false ? "KI unsicher (DNA „unbekannt“)"
              : `${Array.isArray(d.axes) ? d.axes.length : 0} statt ${AXES.length} Achsen`;
        counts[reason] = (counts[reason] || 0) + 1;
      }
      return `${examples(list)}; Grund: ${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n}× ${r}`).join(", ")}`;
    };
    const parts = [[none, "noch ohne Steckbrief", detail], [unknown, "kennt die KI nicht", examples], [odd, "mit Steckbrief, aber ohne Buch-DNA", why]]
      .filter(([list]) => list.length).map(([list, text, show]) => `${list.length} ${text} (${show(list)})`);
    warnings.push(`${noDna.length} gelesene Bücher ohne Buch-DNA: ${parts.join(", ")}`);
  } else if (noDna.length) warnings.push(`${noDna.length} gelesene Bücher ohne Buch-DNA (z. B. ${examples(noDna)})`);
  const noHc = read.filter((b) => !hcByKey[candidateKey(b.title, b.author)]);
  if (noHc.length > read.length / 3) warnings.push(`${noHc.length} von ${read.length} gelesenen Büchern ohne Hardcover-Daten`);
  const rated = books.filter((b) => (b.shelf === DNF || (b.shelf === READ && b.rating)) && dnaById[b.id] && dnaById[b.id].known);
  return { withDna: rated.length, withoutDna: noDna.length, types: typeAverages(books, dnaById), warnings };
}

// Check report as text (Markdown), sent to Discord.
// What the Python lookup needs. Book DNA axes and tags come from here, so they are defined in one place (server/dna.js).
export function lookupList({ now, briefTodo, hcList, noAuthor = [], editions = [] }) {
  return {
    now, axes: AXES.map(([id, left, right]) => ({ id, left, right })), tags: TAGS, maxTags: MAX_TAGS,
    book_brief: briefTodo.map((b) => ({ key: b.key, title: b.title, author: b.author, year: b.year || 0, dnaKey: b.dnaKey || bookKey(b.title, b.author), tries: b.tries || 0, ...(b.blurb ? { blurb: b.blurb } : {}) })),
    hardcover: hcList.map((b) => ({ key: b.key, title: b.title, author: b.author, original: b.original || "" })),
    // second book DNA round (engine/python/themes.py): same order, your books first
    dna_more: hcList.map((b) => ({ key: b.key, dnaKey: bookKey(b.title, b.author), title: b.title, author: b.author })),
    // titles without an author: Hardcover by title alone (engine/python/lookup.py authors_by_title)
    no_author: noAuthor.map((b) => ({ title: b.title })),
    // your own editions: looked up by ISBN first (engine/python/editions.py)
    editions: editions.map((b) => ({ key: b.key, title: b.title, author: b.author, year: b.year || 0, isbn: b.isbn, dnaKey: bookKey(b.title, b.author) })),
  };
}

// which AI answered how often, e.g. " (Gemini 30, Groq 5)"
const PROVIDER_NAMES = { gemini: "Gemini", groq: "Groq", cloudflare: "Cloudflare-KI" };
const providerText = (p) => {
  const parts = Object.entries(p || {}).map(([k, n]) => `${PROVIDER_NAMES[k] || k} ${n}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
};

// briefs and catalog in the check report
function catalogLines(report) {
  const lines = [];
  const s = report.book_brief;
  if (s) {
    lines.push(`**Buch-Steckbriefe** (eine KI-Anfrage für alles, je bis zu 12 Bücher): ${s.saved} neu, ${s.calls} Anfragen${providerText(s.providers)}, noch offen ${s.open}${s.error ? ` · Problem: ${s.error}` : ""}`, "");
  }
  const v = report.catalog;
  if (v || report.catalogTotal !== undefined) {
    const parts = [];
    for (const t of (v && v.themes) || []) parts.push(`${t.name}: ${t.named ?? 0} genannt, ${t.added} neu${t.provider ? ` (${PROVIDER_NAMES[t.provider] || t.provider})` : ""}${t.error ? ` (Fehler: ${t.error})` : ""}`);
    if (v && v.hardcover) parts.push(`Hardcover viel gelesen: ${v.hardcover.named ?? 0} genannt, ${v.hardcover.added} neu${v.hardcover.authorsFixed ? `, ${v.hardcover.authorsFixed} Autor:innen korrigiert` : ""}${v.hardcover.error ? ` (Fehler: ${v.hardcover.error})` : ""}`);
    if (v && v.hardcoverNew) parts.push(`Hardcover neu und beliebt: ${v.hardcoverNew.named} genannt, ${v.hardcoverNew.added} neu${v.hardcoverNew.error ? ` (Fehler: ${v.hardcoverNew.error})` : ""}`);
    if (v && v.hardcoverMostRead) parts.push(`Hardcover meistgelesen (ab Platz ${v.hardcoverMostRead.from ?? "?"}): ${v.hardcoverMostRead.named} genannt, ${v.hardcoverMostRead.added} neu${v.hardcoverMostRead.error ? ` (Fehler: ${v.hardcoverMostRead.error})` : ""}`);
    if (v && v.openlibrary) parts.push(`Open Library gerade gefragt: ${v.openlibrary.named} genannt, ${v.openlibrary.added} neu${v.openlibrary.error ? ` (Fehler: ${v.openlibrary.error})` : ""}`);
    if (v && v.series) parts.push(`Bände deiner Reihen: ${v.series.named ?? 0} genannt, ${v.series.added ?? 0} neu${v.series.open ? `, noch offen ${v.series.open}` : ""}${v.series.error ? ` (Fehler: ${v.series.error})` : ""}`);
    if (v && v.goodbooks) parts.push(v.goodbooks.missing ? "goodbooks: Tabelle noch nicht geladen (Workflow „goodbooks“ einmal von Hand starten)"
      : `goodbooks: ${v.goodbooks.added ?? 0} von Leser:innen deiner Lieblingsbücher, ${v.goodbooks.popular ?? 0} viel gelesene neu${v.goodbooks.open ? `, noch offen ${v.goodbooks.open}` : ""}${v.goodbooks.error ? ` (Fehler: ${v.goodbooks.error})` : ""}`);
    if (v && v.error) parts.push(`Fehler: ${v.error}`);
    lines.push(`**Bücher-Vorrat:** ${report.catalogTotal ?? "?"} Bücher${parts.length ? ` · heute: ${parts.join(" · ")}` : ""}`, "");
  }
  return lines;
}

// What the summary on top needs (engine/overview.mjs)
export function reportFacts(report) {
  const errors = [];
  const add = (name, error) => { if (error) errors.push(`${name}: ${error}`); };
  add("Hardcover", report.hardcoverError);
  add("Reihen von Hardcover", (report.seriesHardcover || {}).error);
  add("Spotify", (report.spotify || {}).error);
  add("Goodreads", (report.goodreads || {}).error);
  add("Steckbriefe", (report.book_brief || {}).error);
  const sp = report.spotify || {};
  if (sp.errors - (sp.expired || 0) > 0) errors.push(`Spotify: ${sp.errors - sp.expired} Konten nicht gelesen`);
  const gr = report.goodreads || {};
  if (gr.errors) errors.push(`Goodreads: ${gr.errors} von ${gr.fetched} Profilen ohne Antwort`);
  const profiles = {};
  const full = [];
  for (const [id, p] of Object.entries(report.profiles || {})) {
    add(profileLabel(id), p.error && p.error.split("\n")[0]);
    if (p.admin) full.push(id);
    const g = p.goodbooks || {};
    profiles[id] = { "Bücher": p.books, "ohne DNA": p.withoutDna ?? null, "goodbooks": g.liked ? `${g.found}/${g.liked}` : null };
  }
  return { errors, todo: sp.expired ? [`Spotify in captra neu verbinden (${sp.expired} ${sp.expired === 1 ? "Anmeldung" : "Anmeldungen"} abgelaufen)`] : [], profiles, full,
    numbers: { "Minuten": report.minutes, "Bücher im Vorrat": report.catalogTotal, "Pool": report.pool, "nächste Bände": report.nextVolumes, "Spotify-Bücher": sp.books || 0,
      "Goodreads neu": gr.added || 0, "Reihen uneinig": (report.seriesDisagree || []).length } };
}

// Your reading type on the profile page, every profile's average per axis (1–5)
export function typeLines(profiles) {
  const rows = Object.entries(profiles).filter(([, p]) => p.types);
  if (!rows.length) return [];
  const axes = rows[0][1].types;
  const comma = (v) => (v === null ? "–" : v.toFixed(2).replace(".", ","));
  const all = (pick) => axes.map((_, i) => comma(pick(rows.map(([, p]) => p.types[i].average).filter((v) => v !== null))));
  return ["**Lesetyp** (Ø je Achse der Buch-DNA, 1–5)", "", `| Profil | ${axes.map((a) => a.label).join(" | ")} |`, `|${"---|".repeat(axes.length + 1)}`,
    ...rows.map(([id, p]) => `| ${profileLabel(id)} | ${p.types.map((t) => comma(t.average)).join(" | ")} |`),
    `| kleinster | ${all((v) => Math.min(...v)).join(" | ")} |`, `| größter | ${all((v) => Math.max(...v)).join(" | ")} |`, ""];
}

// The report of this step: compact, for reading the details (what the numbers mean: engine/README.md)
export function summary(report) {
  const w = report.work || {};
  const lines = ["## Bücher und Profile", "",
    `KI ${report.ai ? "ja" : "nein"} · Hardcover ${report.hardcover ? "ja" : "nein"} · offen: Reihen ${report.factsOpen || 0}, Buch-DNA ${report.dnaOpen || 0}, Rezensionen ${report.reviewsOpen || 0}, Bände ${report.volumesOpen || 0}`, "",
    `Vom selben Werk übernommen: DNA ${w.dna || 0} (Steckbrief ${w.dnaFromBrief || 0}), Reihe/Originaltitel ${w.facts || 0}, Hardcover ${w.hardcover || 0}, Werk ${w.book_brief || 0}`
      + ` · verbunden: ähnliche Titel ${w.similar || 0}, Akzente ${w.accents || 0}, Hardcover-Nummer ${w.hardcoverId || 0}, zwischen Profilen ${w.acrossProfiles || 0}`
      + ` · Steckbrief-Anfragen gespart ${w.saved_requests || 0}, nachgetragen ${w.filled || 0} · Autor:in nachgetragen ${report.authorsFilled || 0}`, ""];
  const disagree = report.seriesDisagree || [];
  if (disagree.length) lines.push(`Reihen, Hardcover und KI uneinig (${disagree.length}), z. B.: ${disagree.slice(0, 5).join(" | ")}`, "");
  lines.push(...catalogLines(report));
  const sp = report.spotify;
  if (sp && sp.accounts) {
    // unmatched playlists and those with progress; the rest stands at 0 %
    const lead = (sp.lines || []).filter((l) => !l.endsWith(", 0 %"));
    lines.push(`**Spotify:** ${sp.accounts} Konten, ${sp.books} Bücher, davon ${(sp.lines || []).length - lead.length} bei 0 %`, "", ...lead.map((l) => `- ${l}`), "");
  }
  if ((report.devices || []).length) lines.push("**Geräte** (wo angemeldet, wo der Passkey liegt)", "", ...report.devices.map((l) => `- ${l}`), "");
  const profiles = Object.entries(report.profiles || {});
  lines.push(...typeLines(report.profiles || {}));
  const odd = profiles.flatMap(([id, p]) => [
    ...(p.error ? [`${profileLabel(id)}: ${p.error}`] : []),
    ...(p.warnings || []).map((text) => `${profileLabel(id)}: ${text}`),
    ...(p.dataParts > 1 ? [`${profileLabel(id)}: App-Daten in ${p.dataParts} Teilen`] : [])]);   // bigger than one D1 row
  if (odd.length) lines.push("**Auffällig**", "", ...odd.map((l) => `- ${l.replace(/\s*\n\s*/g, " ")}`), "");
  return `${lines.join("\n")}\n`;
}
