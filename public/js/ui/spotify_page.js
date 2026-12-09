// Settings → Spotify-Hörbücher (your connection, your playlists and their books) and the Spotify list in
// Settings → Zugänge (admin: allow people). Server: server/spotify.js; the engine reads the playlists at night.
import { isAdmin, whoAmI } from "./access.js";
import { openBook } from "./book_popup.js";
import { el, esc, on, setHtml, setText } from "./dom.js";
import { currentBooks } from "./forecasts.js";
import { renderCurrentPage } from "./router.js";
import * as spotify from "./spotify.js";
import { saveSettings, settings, state } from "./state.js";
import { currentProfile } from "./storage.js";
import { request } from "./sync.js";
import { READ, TO_READ, titleKey } from "../data/books.js";
import { formatDate } from "../data/dates.js";
import { bookTitleOf, percentOf, totalMs } from "../stats/spotify_progress.js";
import { LOCALE } from "../i18n.js";

const STATE_NAMES = { requested: "angefragt", allowed: "freigegeben", connected: "verbunden" };
const when = (ms) => new Date(ms).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function show(id, visible) {
  el(id).hidden = !visible;
}

function statusText(st) {
  if (!st.available) return "Spotify ist auf dem Server noch nicht eingerichtet.";
  if (st.state === "connected") {
    if (st.error === "expired") return "Die Spotify-Anmeldung ist abgelaufen. Bitte neu verbinden.";
    const name = st.name ? `Verbunden als ${st.name}` : "Verbunden";
    return `${name}. ${st.checked ? `Zuletzt gelesen ${when(st.checked)}.` : "Die Playlists werden in der nächsten Nacht gelesen."}${st.error ? ` Problem beim letzten Mal: ${st.error}` : ""}`
      + (spotify.lastRefreshError() ? ` Aktualisieren in der App hat nicht geklappt: ${spotify.lastRefreshError()}` : "");
  }
  if (st.state === "allowed") return "Freigegeben. Verbinde jetzt dein Spotify-Konto.";
  if (st.state === "requested") return "Angefragt. Sobald du freigegeben bist, kannst du dich hier verbinden.";
  return "Für Spotify braucht es eine Freigabe (die App ist im Spotify-Entwicklermodus).";
}

const AUTO = "__auto";   // no choice of yours: the engine matches (stats/spotify_progress.js, server/spotify_read.js keyOf)

const ownKeys = () => new Set(state.books.map((b) => titleKey(b.title)));
const isRead = (key) => Boolean(key) && state.books.some((b) => b.shelf === READ && titleKey(b.title) === key);
// a book the engine found on your playlists that is on none of your shelves yet: its title from the playlist
const shelfless = (p) => bookTitleOf(p.name) || bookTitleOf(((p.albums || [])[0] || {}).name) || p.name;

// the books a playlist can be: what you are reading, "Will ich lesen" and the one chosen now.
// First "automatisch" (with what was found), then "kein Hörbuch" (your choice: never match it).
function bookOptions(p, chosen) {
  const books = [...currentBooks().map((b) => [b, ""]), ...state.books.filter((b) => b.shelf === TO_READ).map((b) => [b, " (Will ich lesen)"])];
  const seen = new Set();
  const options = [];
  const titleOf = (key) => { const b = state.books.find((x) => titleKey(x.title) === key); return b ? b.title : `${shelfless(p)} (noch auf keinem Regal)`; };
  for (const [b, note] of books) {
    const key = titleKey(b.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    options.push([key, b.title + note]);
  }
  if (chosen && chosen !== AUTO && !seen.has(chosen)) options.unshift([chosen, titleOf(chosen)]);
  const auto = `automatisch: ${p.book_key ? titleOf(p.book_key) : "nichts gefunden"}`;
  return [[AUTO, auto], ["", "kein Hörbuch"], ...options]
    .map(([k, t]) => `<option value="${esc(k)}"${k === chosen ? " selected" : ""}>${esc(t)}</option>`).join("");
}

function playlistRow(p) {
  const links = settings.spotify_links || {};
  const key = p.id in links ? links[p.id] : p.book_key;
  const left = (p.history || []).length ? p.history[p.history.length - 1][1] : null;
  const pct = left === null ? null : percentOf(totalMs(p), left);
  const info = pct === null ? "noch kein Stand" : `${pct} % gehört (${esc(formatDate(p.history[p.history.length - 1][0]))})`;
  const where = key && !ownKeys().has(key) ? " · noch auf keinem Regal" : isRead(key) ? " · gelesen ✓" : "";
  const none = p.id in links ? "kein Hörbuch (von dir gewählt)" : "kein Buch gefunden";
  return `<li><span><strong>${esc(p.name)}</strong><small>${key ? info + where : none}</small></span>`
    + `<select data-spotify-link="${esc(p.id)}" aria-label="Buch">${bookOptions(p, p.id in links ? links[p.id] : AUTO)}</select></li>`;
}

function renderLists(own) {
  const lists = own ? spotify.all() : [];
  const links = settings.spotify_links || {};
  const isBook = (p) => Boolean(p.id in links ? links[p.id] : p.book_key);
  show("spotify-lists-card", lists.length > 0);
  const keyOf = (p) => (p.id in links ? links[p.id] : p.book_key);
  const books = lists.filter(isBook).sort((a, b) => isRead(keyOf(a)) - isRead(keyOf(b)));   // read books at the end
  setHtml("spotify-lists", books.map(playlistRow).join("") || '<li class="muted">Noch keine Playlist einem Buch zugeordnet.</li>');
  const other = lists.filter((p) => !isBook(p));
  show("spotify-other-box", other.length > 0);
  setHtml("spotify-other", other.map(playlistRow).join(""));
}

export async function render() {
  const own = Boolean(whoAmI().profile) && whoAmI().profile === currentProfile();
  for (const id of ["spotify-request", "spotify-connect", "spotify-disconnect", "spotify-hint"]) show(id, false);
  if (!own) {
    setText("spotify-status", "Spotify verbindet jede Person in ihrem eigenen Profil.");
    renderLists(false);
    return;
  }
  let st;
  try {
    st = await request("GET", "api/spotify");
  } catch (error) {
    setText("spotify-status", error.message);
    return;
  }
  setText("spotify-status", statusText(st));
  if (st.available) {
    show("spotify-request", !st.state);
    show("spotify-connect", st.state === "allowed" || (st.state === "connected" && Boolean(st.error)));
    show("spotify-disconnect", st.state === "connected");
  }
  if (isAdmin()) {
    show("spotify-hint", true);
    setText("spotify-hint", `Im Spotify-Dashboard als Redirect-URI eintragen: ${window.location.origin}/api/spotify/callback`
      + (st.available ? "" : " · Dazu das GitHub-Secret SPOTIFY_CLIENT_ID (wird beim Deploy übernommen)."));
  }
  await spotify.load();
  renderLists(true);
}

// Book page, under "Lesestand": which of your playlists is this audiobook and how much is heard.
// Only in your own profile and once the engine has read your playlists.
export function bookSpotifyHtml(book) {
  const mine = ownPlaylist(book);
  if (!mine) return "";
  const last = (mine.history || [])[mine.history.length - 1];
  const pct = last ? percentOf(totalMs(mine), last[1]) : null;
  const info = pct === null ? `Spotify: „${esc(mine.name)}“, noch kein Stand.` : `Spotify: „${esc(mine.name)}“, ${pct} % gehört (${esc(formatDate(last[0]))}).`;
  return `<p class="bp-progress-last">${info}</p>`;
}

// The playlist choice itself is rarely needed (the engine matches by name), so it sits folded away under
// "Details bearbeiten" with book/audiobook and language (ui/book_popup.js)
export function bookSpotifyChoice(book) {
  if (!ownSpotify()) return "";
  const key = titleKey(book.title);
  const mine = spotify.playlistOf(key);
  const options = `<option value="">keine Playlist</option>${spotify.all().map((p) => `<option value="${esc(p.id)}"${mine && mine.id === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}`;
  return `<div class="bp-choice bp-spotify"><span>Spotify-Playlist</span><select data-spotify-book="${esc(key)}" aria-label="Spotify-Playlist">${options}</select></div>`;
}

const ownSpotify = () => Boolean(whoAmI().profile) && whoAmI().profile === currentProfile() && spotify.all().length > 0;
const ownPlaylist = (book) => (ownSpotify() ? spotify.playlistOf(titleKey(book.title)) : null);

// Settings → Zugänge: who asked for Spotify, who is allowed or connected
async function renderAccess() {
  if (!isAdmin()) return;
  try {
    const { links } = await request("GET", "api/admin/spotify");
    setHtml("access-spotify", links.map((l) => `<li><span><strong>${esc(l.name)}</strong><small>${esc(STATE_NAMES[l.state] || l.state)}`
      + `${l.spotify ? ` · ${esc(l.spotify)}` : ""}${l.checked ? ` · zuletzt ${esc(when(l.checked))}` : ""}${l.error ? ` · ${esc(l.error)}` : ""}</small></span>`
      + (l.state === "requested" ? `<button class="link-button" data-spotify-allow="${esc(l.id)}">Freigeben</button>` : "")
      + `<button class="link-button danger" data-spotify-deny="${esc(l.id)}">${l.state === "requested" ? "Ablehnen" : "Entziehen"}</button></li>`).join("")
      || '<li class="muted">Niemand hat angefragt.</li>');
  } catch (error) {
    setHtml("access-spotify", `<li class="muted">${esc(error.message)}</li>`);
  }
}

async function act(fn) {
  try {
    await fn();
  } catch (error) {
    setText("spotify-status", error.message);
  }
}

export function setup() {
  on("click", '#data-menu [data-section="spotify"]', render);
  on("click", '#data-menu [data-section="access"]', renderAccess);
  on("click", "#spotify-request", () => act(async () => { await request("POST", "api/spotify", { action: "request" }); await render(); }));
  on("click", "#spotify-connect", () => act(async () => {
    const { url } = await request("POST", "api/spotify", { action: "start" });
    window.location.assign(url);
  }));
  on("click", "#spotify-disconnect", () => act(async () => {
    await request("DELETE", "api/spotify");
    await spotify.load({ again: true });
    await render();
    renderCurrentPage();
  }));
  on("change", "[data-spotify-book]", (event, select) => {
    spotify.linkBook(select.dataset.spotifyBook, select.value);
    saveSettings();
    const book = currentBooks().concat(state.books).find((b) => titleKey(b.title) === select.dataset.spotifyBook);
    if (book) openBook(book.id);   // draws the open book page again, with the new progress
    renderCurrentPage();
  });
  on("change", "[data-spotify-link]", (event, select) => {
    const links = { ...(settings.spotify_links || {}) };
    if (select.value === AUTO) delete links[select.dataset.spotifyLink];
    else links[select.dataset.spotifyLink] = select.value;
    settings.spotify_links = links;
    saveSettings();
    renderLists(true);
  });
  on("click", "[data-spotify-allow]", (event, button) => act(async () => {
    await request("POST", "api/admin/spotify", { userId: button.dataset.spotifyAllow, allowed: true });
    await renderAccess();
  }));
  on("click", "[data-spotify-deny]", (event, button) => act(async () => {
    await request("POST", "api/admin/spotify", { userId: button.dataset.spotifyDeny, allowed: false });
    await renderAccess();
  }));
}
