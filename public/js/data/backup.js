// Backup: all data of the app as one file (JSON), to keep or to move.
//
// The books are in the database (table books), not in the browser.
// So the backup holds both:
//   items:  everything the app stores in the browser and syncs (profiles, settings, book/audiobook …)
//   books:  per profile the books and the data copy, as they are in the database
// Pure helpers without a browser, so it can be tested.

export const APP = "lesestatistik";
export const VERSION = 2;   // 1 = old format (only items, books as CSV inside)

// What belongs to the app (everything else in browser storage stays out)
const PREFIXES = ["p:", "lesestatistik_", "goodreads_"];
// Only for this one device: not in the backup
const DEVICE_ONLY = ["lesestatistik_sync", "lesestatistik_current_profile"];

export function belongsToApp(key) {
  return PREFIXES.some((p) => key.startsWith(p)) && !DEVICE_ONLY.includes(key) && !key.startsWith("lesestatistik_cache");
}

export function collect(items, books = {}, created = "") {
  const kept = {};
  for (const key of Object.keys(items).sort()) {
    if (belongsToApp(key) && typeof items[key] === "string") kept[key] = items[key];
  }
  return { app: APP, version: VERSION, created, items: kept, books };
}

// Read and check a backup. Throws an error with an understandable text on problems.
export function read(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Das ist keine captra-Sicherung (keine gültige Datei).");
  }
  if (!data || typeof data !== "object" || data.app !== APP || typeof data.items !== "object" || !data.items) {
    throw new Error("Das ist keine captra-Sicherung.");
  }
  if (Number(data.version || 0) > VERSION) throw new Error("Diese Sicherung stammt aus einer neueren Version der App.");
  const items = {};
  for (const [key, value] of Object.entries(data.items)) {
    if (typeof value === "string" && belongsToApp(key)) items[key] = value;
  }
  const books = data.books && typeof data.books === "object" ? data.books : {};
  if (!Object.keys(items).length && !Object.keys(books).length) throw new Error("Die Sicherung ist leer.");
  return { items, books };
}

// e.g. "1 Profil, 189 Bücher" – for the question before restoring
export function describe({ items, books }) {
  let profiles = 0;
  try { profiles = JSON.parse(items.lesestatistik_profiles || "[]").length; } catch { profiles = 0; }
  const bookCount = Object.values(books).reduce((n, p) => n + ((p && p.books) || []).length, 0);
  const exports = Object.keys(items).filter((k) => k.endsWith(":goodreads_csv") || k === "goodreads_csv").length;
  const parts = [];
  if (profiles) parts.push(`${profiles} ${profiles === 1 ? "Profil" : "Profilen"}`);
  if (bookCount) parts.push(`${bookCount} Büchern`);
  else if (exports) parts.push(`${exports} ${exports === 1 ? "Export" : "Exporten"}`);
  return parts.join(", ") || `${Object.keys(items).length} Einträgen`;
}

export function fileName(today) {
  return `lesestatistik-sicherung-${today}.json`;
}
