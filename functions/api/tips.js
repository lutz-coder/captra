// /api/tips: books recommended to people who follow you (server/tips.js). as = your profile.
//   GET   /api/tips?as=…                       → { received: [tip with answer], sent: [tip] }
//   POST  /api/tips { as, to: [ids], book, note } → { sent }
//   PUT   /api/tips { as, id, answer: "saved" | "no" } → { answered }
import { json, readJson } from "../../server/http.js";
import { canEditProfile } from "../../server/permissions.js";
import { scope } from "../../server/scope.js";
import { ANSWERS, answerTip, checkTip, listTips, sendTips } from "../../server/tips.js";

const notYours = () => json(403, { error: "Nur als dein eigenes Profil." });

export async function onRequestGet(context) {
  const { request, env, data } = scope(context);
  const as = new URL(request.url).searchParams.get("as");
  if (!canEditProfile(data.user, as)) return notYours();
  return json(200, await listTips(env.DB, as));
}

export async function onRequestPost(context) {
  const { request, env, data } = scope(context);
  const b = await readJson(request, 20_000).catch(() => null);
  if (!b) return json(400, { error: "Ungültige Anfrage." });
  if (!canEditProfile(data.user, b.as)) return notYours();
  const tip = checkTip(b);
  const result = tip.error ? tip : await sendTips(env.DB, b.as, tip);
  return json(result.error ? 400 : 200, result);
}

export async function onRequestPut(context) {
  const { request, env, data } = scope(context);
  const b = await readJson(request, 2_000).catch(() => null);
  if (!b || !ANSWERS.includes(b.answer)) return json(400, { error: "Ungültige Anfrage." });
  if (!canEditProfile(data.user, b.as)) return notYours();
  const answered = await answerTip(env.DB, b.as, b.id, b.answer);
  return json(answered ? 200 : 404, { answered });
}
