// /api/goodreads: the Goodreads "Updates" widget, fetched by the server and remembered (server/goodreads_updates.js).
//   GET  /api/goodreads                      → { updates: { profile: [entry] }, checks: { profile: { checked, ok, error } } }
//   POST /api/goodreads { first, force, day } → { result, updates, checks }  (fetches the profiles that are due)
// Every logged-in person reads every profile (as /api/widget); the widget is public on Goodreads.
import { fetchWidget, readUpdates, refreshUpdates } from "../../server/goodreads_updates.js";
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";

export async function onRequestGet(context) {
  const { env } = scope(context);
  return json(200, await readUpdates(env.DB));
}

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let b;
  try {
    b = (await readJson(request, 2_000)) || {};
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  const now = Date.now();
  const serverDay = new Date(now).toISOString().slice(0, 10);
  const near = /^\d{4}-\d{2}-\d{2}$/.test(String(b.day || "")) && Math.abs(Date.parse(b.day) - Date.parse(serverDay)) <= 864e5;
  const result = await refreshUpdates(env.DB, {
    fetchHtml: fetchWidget, first: String(b.first || ""), force: Boolean(b.force), today: near ? b.day : serverDay, now,
  });
  return json(200, { result, ...(await readUpdates(env.DB)) });
}
