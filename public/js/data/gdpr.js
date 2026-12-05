// Read your Goodreads data copy (GDPR request): reading data that the CSV export lacks.
//
// On request Goodreads sends a ZIP with many small ZIPs full of JSON files.
// The statistics need only two of them:
//     reading_sessions.json   every reading session with start and end date, rereads too
//     activity.json           your progress updates ("Reading Progress - 53%" or "- page 44")
// Everything else (logins, IP addresses, ad data …) is not even opened.
//
// The result is a small packet that goes into the database (tables reading_sessions and
// reading_progress, see server/books.js):
//   { until: "2026-11-06", sessions: [{title, start, end, state}], progress: [{title, at, percent | page}] }
// What the app makes of it is in js/stats/gdpr.js.

import { readZip } from "./zip.js";

const WANTED = ["reading_sessions.json", "activity.json"];
const NOT_GIVEN = "(not provided)";
const PROGRESS = /Reading Progress - (?:(\d+(?:\.\d+)?)%|page (\d+))/;

// bytes: the ZIP from Goodreads as it arrives (Uint8Array)
export async function readArchive(bytes) {
  let found;
  try {
    found = await findFiles(readZip(bytes), 0);
  } catch (error) {
    throw new Error("Das ist keine ZIP-Datei, die die App lesen kann. Wähl den ZIP aus, den Goodreads dir geschickt hat.");
  }
  if (!found["reading_sessions.json"]) {
    throw new Error("In dem ZIP fehlt reading_sessions.json. Ist das die Datenkopie von Goodreads?");
  }
  return compact(found["reading_sessions.json"], found["activity.json"]);
}

// Finds the wanted JSON files, also in ZIPs inside the ZIP (at most two levels deep).
async function findFiles(zip, depth) {
  const found = {};
  for (const name of zip.names()) {
    const base = name.split("/").pop();
    if (WANTED.includes(base)) {
      found[base] = JSON.parse(new TextDecoder().decode(await zip.read(name)));
    } else if (base.endsWith(".zip") && WANTED.includes(base.slice(0, -4) + ".json") && depth < 2) {
      Object.assign(found, await findFiles(readZip(await zip.read(name)), depth + 1));
    }
  }
  return found;
}

// Turns the two Goodreads files into the small packet.
export function compact(sessionsJson, activityJson) {
  const sessions = [];
  for (const item of sessionsJson || []) {
    if (!item || typeof item !== "object" || !("book" in item)) continue;   // the first entry is only an explanation
    sessions.push({ title: item.book, start: day(item.started_at), end: day(item.ended_at), state: item.state || "" });
  }

  const progress = [];
  for (const item of activities(activityJson)) {
    if (item.activity_type !== "ReadingProgress") continue;
    const match = PROGRESS.exec(item.activity_name || "");
    const at = moment(item.created_at);
    if (!match || !at || !item.product) continue;
    progress.push(match[1] ? { title: item.product, at, percent: Number(match[1]) }
      : { title: item.product, at, page: Number(match[2]) });
  }
  progress.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  const days = [...sessions.map((s) => s.end || s.start), ...progress.map((p) => p.at.slice(0, 10))].filter(Boolean);
  return { until: days.length ? days.reduce((a, b) => (a > b ? a : b)) : "", sessions, progress };
}

// activity.json: [explanation, {"activities": [...]}]
function activities(json) {
  for (const part of json || []) {
    if (part && Array.isArray(part.activities)) return part.activities;
  }
  return [];
}

// "2026-11-05 00:00:00 UTC" → "2026-11-05", "(not provided)" → ""
function day(value) {
  return typeof value === "string" && value !== NOT_GIVEN && value.length >= 10 ? value.slice(0, 10) : "";
}

// "2026-06-23 06:47:27 UTC" → "2026-06-23T06:47:27" (Zeit in UTC)
function moment(value) {
  return typeof value === "string" && value !== NOT_GIVEN && value.length >= 19 ? `${value.slice(0, 10)}T${value.slice(11, 19)}` : "";
}

// Short overview of the packet, for the page Einstellungen
export function summary(data, titleKey) {
  const sessions = data.sessions || [];
  const progress = data.progress || [];
  return {
    sessions: sessions.length,
    finished: sessions.filter((s) => s.state === "COMPLETED").length,
    progress: progress.length,
    progressBooks: new Set(progress.map((p) => titleKey(p.title))).size,
    until: data.until || "",
  };
}
