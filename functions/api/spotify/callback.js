// GET /api/spotify/callback?code=…&state=…: Spotify sends the browser back here after the sign-in.
// Works without a captra session (see server/spotify.js); the random state says whose sign-in it is.
// Answers with a small page, because on the iPhone this may open outside the home-screen app.
import { finishSignIn } from "../../../server/spotify.js";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function page(title, text) {
  return new Response(`<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>captra · Spotify</title><style>body{font:17px/1.45 -apple-system,system-ui,sans-serif;max-width:30em;margin:3em auto;padding:0 1.2em;color:#222}
@media (prefers-color-scheme:dark){body{background:#000;color:#eee}a{color:#7cc4ff}}</style></head>
<body><h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="/">Zurück zu captra</a></p></body></html>`,
  { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const q = Object.fromEntries(["code", "state", "error"].map((k) => [k, url.searchParams.get(k) || ""]));
  const result = await finishSignIn(env.DB, env, q, url.origin);
  if (result.error) return page("Spotify nicht verbunden", result.error);
  return page("Spotify ist verbunden", `${result.name ? `Angemeldet als ${result.name}. ` : ""}Ab der nächsten Nacht trägt captra deinen Hörbuch-Fortschritt aus deinen Playlists ein. Du kannst dieses Fenster schließen.`);
}
