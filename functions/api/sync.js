// /api/sync: sync between devices.
//   GET  /api/sync?since=<ms>   → { now, entries: { key: { v, t } } }  (only what changed since "since";
//                                 of the others' profiles only what they show, server/public_view.js)
//   POST /api/sync  { changes: [ { key, value, t, base } ] }
//                   → { now, applied: [...], older: [...], conflicts: { key: { v, t } }, denied: [...] }
import { json, readJson } from "../../server/http.js";
import { filterSyncChanges } from "../../server/permissions.js";
import { visibleEntries } from "../../server/public_view.js";
import { checkChange, readEntries, readEntry, writeEntries } from "../../server/store.js";
import { scope } from "../../server/scope.js";

const SAFETY_MS = 5000;   // go back a little, so nothing written at the same time slips through

export async function onRequestGet(context) {
  const { request, env, data } = scope(context);
  const since = Number(new URL(request.url).searchParams.get("since")) || 0;
  const now = Date.now();
  const entries = await readEntries(env.DB, since);
  return json(200, { now: now - SAFETY_MS, entries: visibleEntries(data.user, entries) });
}

export async function onRequestPost(context) {
  const { request, env, data } = scope(context);
  let body;
  try {
    body = await readJson(request, 50_000_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  const changes = Array.isArray(body.changes) ? body.changes : [];
  if (changes.length > 500) return json(400, { error: "Zu viele Änderungen auf einmal." });
  for (const change of changes) {
    const problem = checkChange(change);
    if (problem) return json(400, { error: `${problem}: ${String(change && change.key).slice(0, 60)}` });
  }
  // Only what this user may change (server/permissions.js); the rest is reported back as denied
  const { allowed, denied } = await filterSyncChanges(data.user, changes, (key) => readEntry(env.DB, key));
  const result = await writeEntries(env.DB, allowed);
  return json(200, { now: Date.now() - SAFETY_MS, ...result, denied });
}
