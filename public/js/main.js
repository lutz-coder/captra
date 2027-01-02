// Entry point of the app: connect everything and start. index.html loads only this file.
//
// Steps:
//   1. Register the controls of all pages (setup()).
//   2. Start syncing with your other devices (wait at most 6 seconds).
//   3. Choose the profile (ui/profiles.js), then openApp(): show the books right away from the copy on the
//      device, ask the server and Goodreads in the background and redraw when something is new.
//   4. When you come back to the app (other tab, iPhone out of the pocket), it asks again.

import "./i18n.js";   // first: language of the interface (translates the page for English)
import * as bookData from "./ui/book_data.js";
import * as bookPopup from "./ui/book_popup.js";
import * as bookSearch from "./ui/book_search.js";
import * as edgeBack from "./ui/edge_back.js";
import * as progressSheet from "./ui/progress_sheet.js";
import * as controls from "./ui/controls.js";
import { el } from "./ui/dom.js";
import * as live from "./ui/live.js";
import * as log from "./ui/log.js";
import * as profiles from "./ui/profiles.js";
import * as pullRefresh from "./ui/pull_refresh.js";
import * as router from "./ui/router.js";
import * as origins from "./ui/series.js";
import * as workStore from "./ui/works.js";
import * as engineState from "./ui/engine_state.js";
import { currentBooks } from "./ui/forecasts.js";
import { candidateKey } from "./stats/recommend.js";
import { BOOKS_UPDATED_KEY, CURRENT_KEY, PROFILES_KEY, SETTINGS_KEY, currentProfile, loadGlobal, useProfile } from "./ui/storage.js";
import { DNF, READ, READING, isRead, shortTitle } from "./data/books.js";
import { loadSettings, state } from "./ui/state.js";
import * as sync from "./ui/sync.js";
import { accountOf } from "./data/sync_account.js";
import * as accessPage from "./ui/access_page.js";
import * as inviteNews from "./ui/invite_news.js";
import * as invitePage from "./ui/pages/invite.js";
import * as passkeysPage from "./ui/passkeys_page.js";
import * as grUpdates from "./ui/goodreads_updates.js";
import * as spotify from "./ui/spotify.js";
import * as spotifyPage from "./ui/spotify_page.js";
import * as dataPage from "./ui/pages/data.js";
import * as formatsPage from "./ui/pages/formats.js";
import * as follow from "./ui/follow.js";
import * as friendData from "./ui/friends.js";
import * as friendsPage from "./ui/pages/friends.js";
import * as people from "./ui/people.js";
import * as profileEdit from "./ui/profile_edit.js";
import * as profilePage from "./ui/pages/profile.js";
import { knownMe, mayOpen, showRole } from "./ui/access.js";
import "./ui/pages/news.js";   // page "Neuigkeiten" (registers itself)
import * as reactions from "./ui/reactions.js";
import * as tips from "./ui/tips.js";
import * as listsPage from "./ui/pages/lists.js";
import * as overviewPage from "./ui/pages/overview.js";
import * as publishedPage from "./ui/pages/published.js";
import * as recapPage from "./ui/pages/recap.js";
import * as recsPage from "./ui/pages/recs.js";
import "./ui/pages/authors.js";
import { VERSION } from "./version.js";
import * as timelinePage from "./ui/pages/timeline.js";
import * as wishes from "./ui/wishes.js";
import * as usage from "./ui/usage.js";
import * as goalQuestion from "./ui/goal_question.js";
import * as installHelp from "./ui/install_help.js";
import * as startCard from "./ui/start_card.js";

export { VERSION } from "./version.js";

const PEOPLE_PAGES = ["friends", "profile"];   // show the others' settings: redraw when these change
const FOCUS_PULL_MS = 20 * 1000;        // window clicked again: fetch other devices' changes, at most this often
const PULL_EVERY_MS = 5 * 60 * 1000;    // and while the app is visible, this often

// Errors nobody else catches end up in the log (npm run log)
window.addEventListener("error", (event) => log.error(`${event.message} (${event.filename}:${event.lineno})`));
window.addEventListener("unhandledrejection", (event) => log.error(`Unbehandelt: ${event.reason && event.reason.stack ? event.reason.stack : event.reason}`));

// After new books or settings: selects and the visible page anew
function redraw() {
  profiles.updateCurrent({ books: state.books.filter(isRead).length });
  controls.buildRangeOptions();
  controls.applySettingsToControls();
  router.renderCurrentPage();
}

// Ask for series, original title and first publication for all your books (ui/series.js), right when
// opening and not only on the page Vorschläge. First what you are reading, then what you read, then the rest.
// When new years arrive, the books are recomputed and the page redrawn.
function askOrigins() {
  const rank = (b) => (b.shelf === READING ? 0 : [READ, DNF].includes(b.shelf) ? 1 : 2);
  const ids = new Set(state.books.map((b) => b.id));
  const books = [...currentBooks().filter((b) => !ids.has(b.id)), ...[...state.books].sort((a, b) => rank(a) - rank(b))]
    .filter((b) => b.title && b.author)
    .map((b) => ({ key: candidateKey(b.title, b.author), title: shortTitle(b), author: b.author }));
  origins.load(books, newOrigins);
}

function newOrigins() {
  const before = state.books.map((b) => b.year).join();
  bookData.rebuild();
  if (state.books.map((b) => b.year).join() !== before) redraw();
}

// Profile is chosen: show the books and refresh in the background
async function openApp() {
  bookData.loadCached();
  follow.init();          // since 4.30: from "everyone" to a list of your own
  controls.buildRangeOptions();
  controls.applySettingsToControls();
  profiles.renderAvatar();
  reactions.renderBadge();
  tips.load(true);        // books recommended to you
  reactions.load(true);   // likes and comments for the dot on the profile picture
  // an empty profile starts on Vorschläge: search and the first suggestions are there
  router.showPage(state.books.length ? "overview" : "recs");
  const fresh = await bookData.fetchBooks();
  if (fresh) {
    redraw();
    if (state.page === "recs" && state.books.length) router.showPage("overview");
  } else if (state.booksError) {
    router.renderCurrentPage();   // show the hint "Server nicht erreichbar"
  }
  startCard.renderInviter();
  inviteNews.showInviteNews();
  // First fetch what the engine computed at night (series, original titles, book DNA …).
  // If that is fresh, the app does not look anything up itself.
  await engineState.load();
  if (await spotify.load()) redraw();   // audiobook progress from Spotify playlists (ui/spotify.js)
  // the overview again with the engine's ranges (year forecast, books you are reading)
  if (state.page === "overview" && engineState.lanes()) router.renderCurrentPage();
  // a profile with only the Goodreads link (no export, 4.14): its books come from the widgets, then the overview
  const firstLive = refreshLive(false).then(() => {
    if (state.page === "recs" && state.books.length && !state.exportBooks.length) router.showPage("overview");
  });
  if (engineState.fresh()) newOrigins();
  else {
    askOrigins();
    firstLive.then(askOrigins);   // then also the books that are only in the Goodreads widget
  }
}

async function refreshLive(force) {
  let changed = await live.refresh(force, () => bookData.rebuild());
  // then your Goodreads updates (start and read days, progress) and the likes from Goodreads (ui/goodreads_updates.js)
  if (await grUpdates.refresh(force, () => bookData.rebuild())) changed = true;
  friendData.renew();   // the updates of the others count for their books at once
  if (changed) {
    bookData.rebuild();
    redraw();
  }
  return changed;
}

// Fetch changes from other devices. true if something changed for this profile.
let pulling = false;
async function pullAndReload() {
  if (pulling || !currentProfile()) return false;
  pulling = true;
  try {
    const changed = await sync.pull();
    const prefix = `p:${currentProfile()}:`;
    if (changed.some((key) => key.startsWith("p:") && !key.startsWith(prefix))) {   // the others' settings
      friendData.renew();
      reactions.renderBadge();   // someone new follows you
      if (PEOPLE_PAGES.includes(state.page)) router.renderCurrentPage();
    }
    const mine = changed.filter((key) => key.startsWith(prefix) || key === PROFILES_KEY);
    if (!mine.length) return false;
    if (mine.includes(prefix + SETTINGS_KEY)) loadSettings();
    if (mine.includes(prefix + BOOKS_UPDATED_KEY)) await bookData.fetchBooks(true);
    else bookData.rebuild();
    redraw();
    return true;
  } finally {
    pulling = false;
  }
}

// Button "Aktualisieren": sync devices, ask the server and Goodreads
async function refreshNow() {
  const button = el("refresh-now");
  if (button.disabled) return;
  const label = button.querySelector("span");
  button.disabled = true;
  button.classList.add("busy");
  document.body.classList.add("refreshing");   // the small loading sign next to the profile picture, as at the start
  label.textContent = "Aktualisiere …";
  try {
    await sync.push();
    const fromDevice = await pullAndReload();
    const books = await bookData.fetchBooks();
    if (books) redraw();
    await refreshLive(true);
    await friendData.refresh(() => {}, true);   // the friends' shelves too, without waiting time
    await reactions.load(true);
    await tips.load(true);
    if (await spotify.refresh()) redraw();   // reads your Spotify playlists now; redraw so the new progress shows
    label.textContent = fromDevice || books ? "Neues geholt" : "Aktuell";
    router.renderCurrentPage();
  } finally {
    button.disabled = false;
    button.classList.remove("busy");
    document.body.classList.remove("refreshing");
    setTimeout(() => { label.textContent = "Aktualisieren"; }, 3000);
  }
}

// Quick start (4.14): the profile of last time from the copy on this device, right away, while login and sync
// still run (a small sign at the top instead of the loading screen). profiles.boot() then opens it properly.
// Without a copy (first start, new device) the loading screen stays.
function quickStart() {
  try {
    showRole();
    const last = loadGlobal(CURRENT_KEY);
    const id = last && mayOpen(last) ? last : knownMe().profile;   // members only ever see their own
    if (!id || !profiles.allProfiles().some((p) => p.id === id)) return;
    useProfile(id);
    loadSettings();
    if (!bookData.loadCached() || !state.books.length) return;
    controls.buildRangeOptions();
    controls.applySettingsToControls();
    profiles.renderAvatar();
    router.showPage("overview");
    document.body.classList.add("ready", "starting");
  } catch (error) {
    log.warning(`Schnellstart übersprungen: ${error.message}`);
  }
}

async function start() {
  origins.install();
  workStore.install();   // same work across translations, from the engine (ui/works.js)
  router.setup();
  controls.setup();
  bookPopup.setup();
  bookSearch.setup();     // search books (page Vorschläge)
  edgeBack.setup();       // swipe from the left edge = back
  progressSheet.setup();
  usage.setup();          // counts which parts are used (totals only)
  wishes.setup();         // "Wunsch senden" in the profile menu, Einstellungen → Wünsche
  installHelp.setup();    // home-screen steps in "So funktioniert captra"
  startCard.setup();      // "Willkommen bei captra" while a profile has no books
  profiles.setup();
  accessPage.setup();     // Settings → Access, sign-out
  passkeysPage.setup();   // Settings → Profil → Deine Passkeys (another passkey for this account)
  invitePage.setup();     // page "Einladen": a new device, new people
  inviteNews.setup();     // … and the window that tells about it once
  spotifyPage.setup();    // Settings → Spotify-Hörbücher (audiobook progress from playlists)
  overviewPage.setup();
  goalQuestion.setup();   // "Was ist dein Leseziel für 2027?" in January
  friendsPage.setup();     // card "Freund:innen" and page "Gefolgt"
  people.setup();         // search "Profile finden"
  profileEdit.setup();    // your sentence and recommendation
  follow.setup((id) => {  // "Folgen": their books belong to the friends card from now on
    router.renderCurrentPage();
    startCard.renderInviter();
    friendData.loadPerson(id, () => router.renderCurrentPage()).catch(() => {});
  });
  reactions.setup(() => router.renderCurrentPage());   // likes and comments, dot on the profile picture
  tips.setup();           // recommend books to people who follow you
  listsPage.setup();
  profilePage.setup();    // after the lists: both listen to the browser going back
  formatsPage.setup();
  recapPage.setup();
  publishedPage.setup();
  recsPage.setup();
  timelinePage.setup();   // button "Eigener" (period)
  dataPage.setup();
  profiles.hooks.openApp = openApp;
  dataPage.hooks.reload = async () => redraw();
  dataPage.hooks.restart = () => profiles.boot();
  dataPage.hooks.pullAndReload = pullAndReload;
  el("refresh-now").addEventListener("click", refreshNow);
  pullRefresh.setup(refreshNow);   // pull down = refresh
  el("app-version").textContent = VERSION;
  profiles.showCredit();   // from this device, until the login answers

  quickStart();
  // the account first: the sync state of this browser belongs to one account (data/sync_account.js)
  await sync.start(accountOf(await profiles.checkLogin()));
  // merged with a newer state of another device while sending (ui/sync.js): show the merged state
  sync.onMerged((keys) => {
    if (keys.includes(`p:${currentProfile()}:${SETTINGS_KEY}`)) loadSettings();
    if (currentProfile()) redraw();
  });
  await profiles.boot();
  document.body.classList.remove("starting");

  // Back to the app: fetch again (focus and visibility often fire together, pullAndReload takes care)
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible" || !currentProfile()) return;
    await pullAndReload();
    if (await bookData.fetchBooks()) redraw();
    if (await spotify.load({ again: true })) redraw();   // the engine may have read the playlists meanwhile
    refreshLive(false);
    reactions.load();
    tips.load();
  });
  window.addEventListener("online", () => pullAndReload());
  // A window that stays visible (Mac) never gets "visibilitychange": fetch when it is clicked again, and
  // every few minutes while the app is visible
  let lastPull = Date.now();
  const pullIfDue = async (minimum) => {
    if (document.visibilityState !== "visible" || Date.now() - lastPull < minimum) return;
    lastPull = Date.now();
    await pullAndReload();
  };
  window.addEventListener("focus", () => pullIfDue(FOCUS_PULL_MS));
  setInterval(() => pullIfDue(PULL_EVERY_MS), PULL_EVERY_MS);

  // Service worker: the app starts faster and works offline too (see sw.js)
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

start().catch((error) => {
  log.error(`Start fehlgeschlagen: ${error && error.stack ? error.stack : error}`);
  document.body.classList.remove("starting");
  document.body.classList.add("ready", "start-failed");
  const box = document.getElementById("start-error");
  if (box) {
    box.hidden = false;
    box.querySelector("code").textContent = String(error && error.message ? error.message : error);
  }
});
