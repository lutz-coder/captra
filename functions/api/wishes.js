// /api/wishes: change wishes from the app (server/wishes.js).
//   GET     /api/wishes                         → { wishes: [{ id, name, profile, text, page, version, created, done, mine }] }
//   POST    /api/wishes { text, page, version, profile } → { wish, sent }   (sent: reached Discord)
//   PATCH   /api/wishes { id, done }            → { ok }       admin only
//   DELETE  /api/wishes { id }                  → { deleted }  admin, or your own wish while it is open
import { json, readJson } from "../../server/http.js";
import { scope } from "../../server/scope.js";
import { MAX_PER_DAY, addWish, checkWish, countToday, listWishes, removeWish, sendToDiscord, setDone } from "../../server/wishes.js";

async function body(request) {
  try {
    return await readJson(request, 20_000);
  } catch {
    return null;
  }
}

export async function onRequestGet(context) {
  const { env, data } = scope(context);
  return json(200, { wishes: await listWishes(env.DB, data.user) });
}

export async function onRequestPost(context) {
  const { request, env, data } = scope(context);
  const b = await body(request);
  if (!b) return json(400, { error: "Ungültige Anfrage." });
  const { wish, error } = checkWish(b);
  if (error) return json(400, { error });
  if (await countToday(env.DB, data.user.id) >= MAX_PER_DAY) {
    return json(429, { error: `Heute sind schon ${MAX_PER_DAY} Wünsche angekommen. Morgen geht es weiter.` });
  }
  const saved = await addWish(env.DB, data.user, wish);
  const sent = await sendToDiscord(env, saved);
  return json(200, { wish: saved, sent });
}

export async function onRequestPatch(context) {
  const { request, env, data } = scope(context);
  if (data.user.role !== "admin") return json(403, { error: "Only the admin may do this." });
  const b = await body(request);
  if (!b) return json(400, { error: "Ungültige Anfrage." });
  const ok = await setDone(env.DB, b.id, Boolean(b.done));
  return json(ok ? 200 : 404, { ok });
}

export async function onRequestDelete(context) {
  const { request, env, data } = scope(context);
  const b = await body(request);
  if (!b) return json(400, { error: "Ungültige Anfrage." });
  const user = data.user;
  const deleted = await removeWish(env.DB, b.id, (row) => user.role === "admin" || (row.user_id === user.id && !row.done));
  return json(deleted ? 200 : 404, { deleted });
}
