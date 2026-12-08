// Spotify sign-in per captra account, for audiobook progress from your own playlists.
//
// Flow (Authorization Code with PKCE, so the website needs only the client id, no secret):
//   1. member: "Freigabe anfragen" → state requested. The admin adds the person's Spotify e-mail in the Spotify
//      developer dashboard (User Management; development mode allows 5 accounts) and taps "Freigeben" → allowed.
//      The admin's own account is always allowed.
//   2. "Mit Spotify verbinden" → startSignIn stores oauth_state + verifier and returns Spotify's sign-in address.
//   3. Spotify sends the browser to /api/spotify/callback (works without a captra session: on the iPhone the
//      sign-in may open outside the home-screen app). finishSignIn swaps the code for a refresh token → connected.
//   4. Every night the engine (engine/spotify.mjs) reads the playlists with the refresh token.
// The refresh token never leaves the server.

export const SCOPES = "playlist-read-private playlist-read-collaborative";
const ACCOUNTS = "https://accounts.spotify.com";
export const API = "https://api.spotify.com/v1";
const SIGN_IN_MINUTES = 15;

export const redirectUri = (env, origin) => `${String(env.APP_URL || origin).replace(/\/$/, "")}/api/spotify/callback`;

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomText = (n) => base64url(crypto.getRandomValues(new Uint8Array(n)));

export async function challengeOf(verifier) {
  return base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

export async function linkOf(db, userId) {
  return (await db.prepare("SELECT * FROM spotify_links WHERE user_id = ?1").bind(userId).first()) || null;
}

// What the app shows in Settings → Spotify (never the token)
export async function myState(db, user, env) {
  const link = await linkOf(db, user.id);
  let state = (link && link.state) || "";
  if (!state && user.role === "admin") state = "allowed";
  return {
    available: Boolean(env.SPOTIFY_CLIENT_ID),
    state,
    name: (link && link.spotify_name) || "",
    checked: (link && link.checked) || 0,
    error: (link && link.error) || "",
  };
}

async function save(db, user, fields) {
  const old = (await linkOf(db, user.id)) || {};
  const row = { state: "", refresh_token: "", spotify_name: "", oauth_state: "", verifier: "", started: 0, checked: 0, error: "", ...old, ...fields };
  await db.prepare(`INSERT INTO spotify_links (user_id, profile, state, refresh_token, spotify_name, oauth_state, verifier, started, checked, error)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
    ON CONFLICT (user_id) DO UPDATE SET profile = ?2, state = ?3, refresh_token = ?4, spotify_name = ?5, oauth_state = ?6,
      verifier = ?7, started = ?8, checked = ?9, error = ?10`)
    .bind(user.id, user.profile || "", row.state, row.refresh_token, row.spotify_name, row.oauth_state, row.verifier, row.started, row.checked, row.error)
    .run();
}

export async function requestAccess(db, user) {
  const link = await linkOf(db, user.id);
  if (link && link.state) return link.state;
  await save(db, user, { state: user.role === "admin" ? "allowed" : "requested" });
  return user.role === "admin" ? "allowed" : "requested";
}

// → { url } or { error }
export async function startSignIn(db, user, env, origin, now = Date.now()) {
  if (!env.SPOTIFY_CLIENT_ID) return { error: "Spotify ist auf dem Server nicht eingerichtet (SPOTIFY_CLIENT_ID)." };
  const { state } = await myState(db, user, env);
  if (!["allowed", "connected"].includes(state)) return { error: "Noch nicht für Spotify freigegeben." };
  const oauthState = randomText(18);
  const verifier = randomText(48);
  await save(db, user, { state, oauth_state: oauthState, verifier, started: now });
  const params = new URLSearchParams({
    client_id: env.SPOTIFY_CLIENT_ID, response_type: "code", redirect_uri: redirectUri(env, origin), scope: SCOPES,
    state: oauthState, code_challenge_method: "S256", code_challenge: await challengeOf(verifier),
  });
  return { url: `${ACCOUNTS}/authorize?${params}` };
}

// The browser comes back from Spotify. → { ok, name } or { error }
export async function finishSignIn(db, env, { code, state, error }, origin, { fetchFn = fetch, now = Date.now() } = {}) {
  if (!state) return { error: "Unvollständige Antwort von Spotify." };
  const link = await db.prepare("SELECT * FROM spotify_links WHERE oauth_state = ?1").bind(state).first();
  if (!link) return { error: "Diese Anmeldung ist unbekannt oder schon benutzt." };
  const user = { id: link.user_id, profile: link.profile };
  await save(db, user, { oauth_state: "", verifier: "" });
  if (error) return { error: error === "access_denied" ? "Du hast die Verbindung bei Spotify abgelehnt." : `Spotify: ${error}` };
  if (now - link.started > SIGN_IN_MINUTES * 60_000) return { error: "Die Anmeldung hat zu lange gedauert. Bitte noch einmal." };
  const answer = await fetchFn(`${ACCOUNTS}/api/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(env, origin), client_id: env.SPOTIFY_CLIENT_ID, code_verifier: link.verifier }),
  });
  const token = await answer.json().catch(() => ({}));
  if (!answer.ok || !token.refresh_token) return { error: `Spotify hat die Anmeldung nicht angenommen (${token.error || answer.status}).` };
  let name = "";
  try {
    const me = await fetchFn(`${API}/me`, { headers: { Authorization: `Bearer ${token.access_token}` } });
    if (me.status === 403) return { error: "Spotify kennt dieses Konto für die App noch nicht: deine Spotify-E-Mail muss erst im Spotify-Dashboard unter User Management eingetragen werden." };
    const data = await me.json().catch(() => ({}));
    name = data.display_name || data.id || "";
  } catch { /* the name is only for display */ }
  await save(db, user, { state: "connected", refresh_token: token.refresh_token, spotify_name: name, error: "" });
  return { ok: true, name };
}

export async function disconnect(db, user) {
  await save(db, user, { state: "allowed", refresh_token: "", spotify_name: "", checked: 0, error: "" });
  await db.prepare("DELETE FROM spotify_playlists WHERE profile = ?1").bind(user.profile || "").run();
}

// ------------------------------------------------------------ admin (Settings → Zugänge)

export async function listLinks(db) {
  const { results } = await db.prepare(`SELECT s.user_id AS id, u.name, s.state, s.spotify_name AS spotify, s.checked, s.error
    FROM spotify_links s JOIN "user" u ON u.id = s.user_id WHERE s.state != '' ORDER BY u.name`).all();
  return results || [];
}

export async function setAllowed(db, userId, allowed) {
  const user = await db.prepare('SELECT id, profile FROM "user" WHERE id = ?1').bind(userId).first();
  if (!user) return false;
  if (allowed) {
    const link = await linkOf(db, userId);
    if (!link || link.state !== "connected") await save(db, user, { state: "allowed" });
  } else {
    await save(db, user, { state: "", refresh_token: "", spotify_name: "", error: "" });
    await db.prepare("DELETE FROM spotify_playlists WHERE profile = ?1").bind(user.profile || "").run();
  }
  return true;
}

// ------------------------------------------------------------ playlists (for the app; written by the engine)

export async function readPlaylists(db, profile) {
  const { results } = await db.prepare("SELECT id, name, book_key, albums, history, updated FROM spotify_playlists WHERE profile = ?1").bind(profile).all();
  return (results || []).map((r) => ({ ...r, albums: JSON.parse(r.albums || "[]"), history: JSON.parse(r.history || "[]") }));
}
