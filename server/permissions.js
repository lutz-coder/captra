// Who may do what. Checked on the server for every request (functions/api/_middleware.js and the write
// endpoints), so hiding a button in the app is never the only protection.
//
//   admin   reads and changes everything, opens other accounts (Settings → Access)
//   member  reads their own profile and what the others show (server/public_view.js), changes only their own (user.profile),
//           invites new members and sees only their own invites (functions/api/invites.js)
//   demo    works in a separate database (DEMO_DB, reset every night) and changes only the demo profile there.
//           No AI and no engine runs from the demo: those cost money or quota.

import { readEntry } from "./store.js";

// Paths only the admin may use
const ADMIN_PATHS = [/^\/api\/admin(\/|$)/];

// Paths that ask an AI, start the engine or send messages: not in the demo (GET requests to them only read and stay open)
const NO_DEMO_POSTS = [
  "/api/ai", "/api/dna", "/api/places", "/api/review_tone", "/api/series", "/api/series_sizes",
  "/api/recs/pool", "/api/recs/people", "/api/recs/hardcover", "/api/engine", "/api/spotify", "/api/goodreads",
  "/api/wishes", "/api/device", "/api/invites", "/api/usage", "/api/tips",   // device, invites: the demo has no passkeys; wishes: strangers in the demo would fill the Discord channel
];

export const PROFILES_KEY = "lesestatistik_profiles";

// → "" when allowed, otherwise the reason
export function checkRoute(user, method, path) {
  if (!user) return "Not logged in.";
  if (ADMIN_PATHS.some((re) => re.test(path)) && user.role !== "admin") return "Only the admin may do this.";
  if (user.role === "demo" && method !== "GET" && NO_DEMO_POSTS.includes(path)) return "Not available in the demo.";
  return "";
}

// The preview without login (scripts/preview.mjs, PREVIEW_NO_LOGIN=1) only on this computer: should DEV_NO_LOGIN ever
// reach Cloudflare by mistake, it does nothing there (functions/api/_middleware.js)
export const devNoLogin = (env, url) => env.DEV_NO_LOGIN === "1" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

// The name of an account: the one of its profile (people name their profile themselves, the account only has its id)
export async function accountName(db, user) {
  if (!user || !user.profile || (user.name && user.name !== user.profile)) return (user && user.name) || "";
  const row = parseRows(await readEntry(db, PROFILES_KEY)).find((r) => r.id === user.profile);
  return (row && String(row.name || "")) || "";
}

export function canEditProfile(user, profile) {
  if (!user || typeof profile !== "string" || !profile) return false;
  if (user.role === "admin") return true;
  return Boolean(user.profile) && profile === user.profile;
}

// The profile a synced key belongs to: "p:<profile>:<name>" → profile, global keys → ""
export function keyProfile(key) {
  const match = /^p:([a-z0-9-]{1,60}):/.exec(String(key));
  return match ? match[1] : "";
}

function parseRows(text) {
  try {
    const rows = JSON.parse(text || "[]");
    return Array.isArray(rows) ? rows.filter((r) => r && typeof r === "object" && typeof r.id === "string") : [];
  } catch {
    return [];
  }
}

// The list of profiles is one shared entry. A member may change only their own row in it (and add it
// the first time): every other row stays as it is on the server.
export function mergeOwnProfileRow(serverText, postedText, profile) {
  const serverRows = parseRows(serverText);
  const own = parseRows(postedText).find((r) => r.id === profile);
  if (!own) return null;
  if (!serverRows.some((r) => r.id === profile)) return JSON.stringify([...serverRows, { ...own, id: profile }]);
  return JSON.stringify(serverRows.map((r) => (r.id === profile ? { ...own, id: profile } : r)));
}

// Sync changes (server/store.js) a user may write. → { allowed: [changes], denied: [keys] }
// readCurrent(key) gives the value stored now (needed to merge the list of profiles).
export async function filterSyncChanges(user, changes, readCurrent) {
  const allowed = [];
  const denied = [];
  for (const change of changes) {
    if (user && user.role === "admin") {
      allowed.push(change);
      continue;
    }
    const profile = keyProfile(change.key);
    if (profile) {
      if (canEditProfile(user, profile)) allowed.push(change);
      else denied.push(change.key);
      continue;
    }
    if (change.key === PROFILES_KEY && change.value !== null && user && user.profile) {
      const merged = mergeOwnProfileRow(await readCurrent(change.key), change.value, user.profile);
      if (merged !== null) {
        allowed.push({ ...change, value: merged });
        continue;
      }
    }
    denied.push(change.key);   // other shared entries belong to the admin
  }
  return { allowed, denied };
}
