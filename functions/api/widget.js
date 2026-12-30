// /api/widget: books from the Goodreads widgets as a source of each person's book data (server/widget_books.js).
//   GET  /api/widget                               → { books: { profile: { "<kind>|<reviewId>": item } }, checks: { profile: { kind: ms } } }
//   POST /api/widget { profile, shelf, items, day } → { items: { … } } (all books of that profile)
// Every logged-in person reads every profile; reporting a shelf is allowed for any profile, because the widget
// is public on Goodreads and every device that loads it says the same.
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";
import { readChecks, readWidget, reportShelf } from "../../server/widget_books.js";

export async function onRequestGet(context) {
  const { env } = scope(context);
  return json(200, { books: await readWidget(env.DB), checks: await readChecks(env.DB) });
}

export async function onRequestPost(context) {
  const { request, env } = scope(context);
  let b;
  try {
    b = await readJson(request, 200_000);
  } catch {
    return json(400, { error: "Ungültige Anfrage." });
  }
  const result = await reportShelf(env.DB, b || {});
  return json(result.error ? 400 : 200, result);
}
