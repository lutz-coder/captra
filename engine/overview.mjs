// The top of the check report: a few plain sentences (did everything work, what is new, is there something to do),
// then all errors, what changed since the last report and one row per profile. The details of each step follow below.
//
// The steps hand over what they know as facts, one JSON object per line in "<report file>.facts"
// (report.mjs and python/report.py writeFacts):
//   { errors: [text], todo: [text], numbers: { name: value }, profiles: { id: { name: value } }, full: [profile] }
// The facts of the last report are kept in D1 (table engine_gate, key "facts"), only to say what changed.
import { readFile, writeFile } from "node:fs/promises";

import { factsFile } from "./report.mjs";

const number = (n) => Number(n).toLocaleString("de-DE", { maximumFractionDigits: 2 });
const show = (v) => (v === null || v === undefined || v === "" ? "–" : typeof v === "number" ? number(v) : String(v));
export const profileLabel = (id) => id.replace(/-[^-]*$/, "") || id;   // the ids end with a random part

export function mergeFacts(rows) {
  const all = { errors: [], todo: [], numbers: {}, profiles: {}, full: [] };
  for (const row of rows) {
    all.errors.push(...(row.errors || []));
    all.todo.push(...(row.todo || []));
    all.full.push(...(row.full || []));
    Object.assign(all.numbers, row.numbers || {});
    for (const [id, values] of Object.entries(row.profiles || {})) all.profiles[id] = { ...(all.profiles[id] || {}), ...values };
  }
  return all;
}

// "397 (+2)", "Random Forest (vorher Ridge)"
function withChange(value, before) {
  if (before === undefined || before === null || value === before || value === null || value === undefined) return show(value);
  const same = typeof value === "number" && typeof before === "number" && number(Math.abs(value - before)) === number(0);
  if (same) return show(value);   // a change that rounds to zero is none
  if (typeof value === "number" && typeof before === "number") return `${show(value)} (${value > before ? "+" : "−"}${number(Math.abs(value - before))})`;
  return `${show(value)} (vorher ${show(before)})`;
}

const count = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;

// The sentences for the reader who only skims
export function sentences(facts, last) {
  const n = facts.numbers;
  const profiles = Object.entries(facts.profiles);
  const out = [facts.errors.length
    ? `⚠️ ${count(facts.errors.length, "Sache hat", "Sachen haben")} nicht geklappt, der Rest ist gerechnet. Liste unter „Fehler“.`
    : `✅ Alles hat geklappt: ${count(profiles.length, "Profil", "Profile")} gerechnet.`];
  if (n["neue Steckbriefe"] || n["neu im Vorrat"]) {
    out.push(`Neu: ${count(n["neue Steckbriefe"] || 0, "Buch hat", "Bücher haben")} jetzt eine Beschreibung mit Buch-DNA, ${number(n["neu im Vorrat"] || 0)} neue im Vorrat (${number(n["Bücher im Vorrat"] || 0)}).`);
  }
  const read = last ? profiles.map(([id, p]) => [id, p["Bücher"] - (last.profiles[id] || {})["Bücher"]]).filter(([, d]) => d > 0) : [];
  if (read.length) out.push(`Neue Bücher seit dem letzten Bericht: ${read.map(([id, d]) => `${profileLabel(id)} ${d}`).join(", ")}.`);
  for (const id of facts.full) {
    const p = facts.profiles[id] || {};
    if (p["bester Weg"]) out.push(`Bei ${profileLabel(id)} trifft gerade „${p["bester Weg"]}“ am besten: ${number(p.Faktor)}× so oft wie zufällige Bücher.`);
  }
  if (n["Spotify-Bücher"]) out.push(`Spotify: Lesestand für ${count(n["Spotify-Bücher"], "Hörbuch", "Hörbücher")} gelesen.`);
  if (n["Tageslimit %"] !== undefined) out.push(`Die Datenbank ist heute zu ${number(n["Tageslimit %"])} % ihres Tageslimits gelesen.`);
  out.push(facts.todo.length ? `👉 Bitte: ${facts.todo.join(" · ")}` : "Du musst nichts tun.");
  return out;
}

export function overview(facts, last = null) {
  const lines = ["## Kurz", "", ...sentences(facts, last).map((s) => `- ${s}`), ""];
  if (facts.errors.length) lines.push("## Fehler", "", ...facts.errors.map((e) => `- ${String(e).replace(/\s*\n\s*/g, " ")}`), "");
  const before = last || { errors: [], numbers: {}, profiles: {} };
  lines.push(`## Zahlen${last ? ` (in Klammern: gegen den Bericht vom ${last.date})` : ""}`, "");
  lines.push(Object.entries(facts.numbers).map(([name, v]) => `${name} ${withChange(v, before.numbers[name])}`).join(" · "), "");
  if (last) {
    const gone = before.errors.filter((e) => !facts.errors.includes(e));
    const fresh = facts.errors.filter((e) => !before.errors.includes(e));
    const missing = Object.keys(before.profiles).filter((id) => !facts.profiles[id]);
    if (fresh.length || gone.length) lines.push(`Fehler neu ${fresh.length}, weiter da ${facts.errors.length - fresh.length}, weg ${gone.length}`, "");
    if (missing.length) lines.push(`Profile weg: ${missing.map(profileLabel).join(", ")}`, "");
  }
  const columns = [...new Set(Object.values(facts.profiles).flatMap((p) => Object.keys(p)))];
  if (columns.length) {
    lines.push(`| Profil | ${columns.join(" | ")} |`, `|${"---|".repeat(columns.length + 1)}`);
    for (const [id, p] of Object.entries(facts.profiles)) {
      const old = before.profiles[id];
      lines.push(`| ${profileLabel(id)}${last && !old ? " (neu)" : ""} | ${columns.map((c) => withChange(p[c], old && old[c])).join(" | ")} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

async function readFacts(file) {
  const text = await readFile(file, "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
}

// Put the overview on top of the report. db: with the table engine_gate (engine/gate.mjs)
export async function finishReport(db, { env = process.env, date = new Date().toISOString().slice(0, 10) } = {}) {
  const file = env.ENGINE_REPORT_FILE;
  if (!file) return null;
  const facts = mergeFacts(await readFacts(factsFile(file)));
  let last = null;
  try { last = JSON.parse((await db.prepare("SELECT value FROM engine_gate WHERE key = 'facts'").first()).value); } catch { /* first report */ }
  const details = await readFile(file, "utf8").catch(() => "");
  await writeFile(file, `${overview(facts, last)}\n${details}`);
  if (Object.keys(facts.profiles).length) {   // a run that stopped early is no base for comparisons
    await db.prepare("INSERT OR REPLACE INTO engine_gate (key, value) VALUES ('facts', ?)")
      .bind(JSON.stringify({ date, numbers: facts.numbers, profiles: facts.profiles, errors: facts.errors })).run();
  }
  return facts;
}
