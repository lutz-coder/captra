// Profiles in the UI: the choice "Wer liest gerade?", the first setup in three steps,
// the profile menu at the top right and the profile card under "Einstellungen".
//
// On start (boot):
//   - the logged-in user has a profile (/api/me)  → straight in
//   - a member whose profile does not exist yet  → first setup for that profile
//   - no profile at all                          → first setup (name, Goodreads profile, first data)
//   - exactly one profile                        → straight in
//   - otherwise                                  → choice "Wer liest gerade?"
// Who is logged in comes from the server (/api/me, server/auth.js).

import { cleanEmail, cleanName, initial, lostOwnRow, makeId, profileForEmail, profileLine, sortProfiles } from "../data/profiles.js";
import { today } from "../data/dates.js";
import { userId } from "../stats/live_shelf.js";
import { PUBLIC_ENTRIES, publicSettingsText } from "../stats/public_settings.js";
import { applyReadOnly, canEdit, goToLogin, knownMe, mayOpen, setMe, showRole, whoAmI } from "./access.js";
import * as bookData from "./book_data.js";
import { el, esc, on, setHtml, setText } from "./dom.js";
import * as log from "./log.js";
import { cropPhoto } from "./photo_crop.js";
import { CURRENT_KEY, PROFILES_KEY, PROFILE_KEYS, SETTINGS_KEY, currentProfile, loadGlobal, removeFor, removeGlobal, saveGlobal, saveLocal, useProfile } from "./storage.js";
import * as deviceDb from "./device_db.js";
import { loadSettings, saveSettings, settings } from "./state.js";
import { t } from "../i18n.js";


// main.js registers here what happens after login (open the app with the data)
export const hooks = { openApp: async () => {} };

let selection = "";
let login = "";                     // Anmelde-E-Mail, "" = unbekannt
const setupState = { step: 1, profileId: "", first: false };

// ============================================================
// Profile list (stored in the browser and synced)
// ============================================================

export function allProfiles() {
  try {
    const rows = JSON.parse(loadGlobal(PROFILES_KEY) || "[]");
    return Array.isArray(rows) ? rows.filter((r) => r && typeof r === "object" && r.id) : [];
  } catch {
    return [];
  }
}

function storedKeys() {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(Boolean);
  } catch {
    return [];
  }
}

function saveProfiles(rows) {
  saveGlobal(PROFILES_KEY, JSON.stringify(rows));
}

export const current = () => allProfiles().find((p) => p.id === currentProfile()) || null;

// Remembers e.g. the book count of the current profile (for the choice)
export function updateCurrent(fields) {
  saveProfiles(allProfiles().map((p) => (p.id === currentProfile() ? { ...p, ...fields } : p)));
  renderAvatar();
}

// ============================================================
// Start and login
// ============================================================

// Asks the server who is logged in. At most 2 seconds.
// Who made the app (/api/me credit, setting APP_CREDIT): under the version and in "Über captra".
// Kept on this device, so it is there at the next start before the login answers.
const CREDIT_KEY = "captra_credit";
export function showCredit(text = null) {
  if (text === null) text = loadGlobal(CREDIT_KEY) || "";
  else saveLocal(CREDIT_KEY, String(text || ""));
  const name = String(text || "").trim().replace(/^(von|by)\s+/i, "");
  el("app-credit").textContent = name ? ` · von ${name} · 2026` : "";
  el("about-credit").textContent = name ? `Von ${name} · 2026` : "";
  el("about-credit").hidden = !name;
}

async function fetchLogin() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const response = await fetch("/api/me", { signal: controller.signal, cache: "no-store" });
    clearTimeout(timer);
    if (response.status === 401) {
      goToLogin();
      return "";
    }
    if (!response.ok) return "";
    const me = await response.json();
    setMe(me);
    showCredit(me.credit || "");
    return cleanEmail(me.email || "");
  } catch {
    return "";   // offline or slow: then go on without
  }
}

// Who is logged in (/api/me, asked once). main.js needs it before the sync starts (ui/sync.js).
let loginAsked = null;
export async function checkLogin() {
  if (!login) login = await (loginAsked || (loginAsked = fetchLogin()));
  return whoAmI();
}

// Before 4.31 every device stored the full settings of all profiles: members keep only what the others show
// (the same rules as on the server, stats/public_settings.js)
function tidyOthers() {
  const { role } = whoAmI();
  if (!role || role === "admin") return;
  for (const key of storedKeys()) {
    const [, id, name] = /^(?:lesestatistik_cache_syncbase:)?p:([a-z0-9-]{1,60}):(.+)$/.exec(key) || [];
    if (!id || canEdit(id)) continue;
    try {
      if (!key.startsWith("p:") || !PUBLIC_ENTRIES.includes(name)) localStorage.removeItem(key);
      else if (name === SETTINGS_KEY) localStorage.setItem(key, publicSettingsText(localStorage.getItem(key)));
    } catch { /* no storage */ }
  }
}

export async function boot() {
  await checkLogin();
  showRole();
  tidyOthers();
  const me = whoAmI();
  let rows = allProfiles();
  const lost = lostOwnRow(rows, me, storedKeys(), today());
  if (lost) {
    rows = [...rows, lost];
    saveProfiles(rows);
    log.warning(`Profil wiederhergestellt: ${lost.name}`);
  }
  document.body.classList.add("ready");   // loading screen away, show the choice or the app
  // No profile yet, or a new account whose profile does not exist yet: set it up
  if (!rows.length || (me.profile && me.role !== "admin" && !rows.some((r) => r.id === me.profile))) {
    startSetup(true);
    return;
  }
  const own = rows.find((r) => r.id === knownMe().profile) || profileForEmail(rows, login);
  if (own) {
    await enter(own.id);   // your profile first, the admin opens others via "Profil wechseln"
    return;
  }
  if (rows.length === 1) await enter(rows[0].id);
  else showChoose(loadGlobal(CURRENT_KEY) || rows[0].id);
}

// Activate a profile and open the app with its data
export async function enter(profileId) {
  const profile = allProfiles().find((p) => p.id === profileId);
  if (!profile || !mayOpen(profileId)) return;
  useProfile(profileId);
  applyReadOnly(profileId);
  loadSettings();
  if (canEdit(profileId)) updateCurrent({ last_used: today() });
  showGate(null);
  log.info(`Profil geöffnet: ${profile.name}`);
  await hooks.openApp();
}

function showGate(screen) {
  el("gate").hidden = screen === null;
  el("gate-choose").hidden = screen !== "choose";
  el("gate-setup").hidden = screen !== "setup";
  document.body.classList.toggle("gated", screen !== null);
}

// Content of a round avatar: the profile picture, otherwise the initial
export function avatarHtml(profile) {
  if (profile && String(profile.photo || "").startsWith("data:image/")) return `<img src="${esc(profile.photo)}" alt="">`;
  return esc(initial(profile ? profile.name : ""));
}

export function renderAvatar() {
  const profile = current();
  setHtml("avatar", avatarHtml(profile));
  setText("menu-name", profile ? profile.name : "");
  setText("menu-books", profile ? profileLine(profile, today()) : "");
  renderProfileCard();
}

// Settings → Profile: name and picture of the current profile
export function renderProfileCard() {
  const profile = current();
  if (!profile) return;
  el("profile-name").value = profile.name || "";
  setHtml("profile-photo-preview", avatarHtml(profile));
  el("profile-photo-remove").hidden = !profile.photo;
}

// ============================================================
// "Wer liest gerade?"
// ============================================================

function showChoose(selected = "") {
  const rows = sortProfiles(allProfiles()).filter((r) => mayOpen(r.id));
  if (!rows.length) {
    startSetup(true);
    return;
  }
  selection = rows.some((r) => r.id === selected) ? selected : rows[0].id;
  const items = rows.map((r) => `<li><button class="profile-row${r.id === selection ? " selected" : ""}" data-profile="${esc(r.id)}">`
    + `<span class="avatar big">${avatarHtml(r)}</span><span><strong>${esc(r.name)}</strong><small>${esc(profileLine(r, today()))}</small></span></button></li>`);
  setHtml("profile-list", items.join(""));
  setText("gate-title", "Wer liest gerade?");
  const name = rows.find((r) => r.id === selection).name;
  setText("gate-login", `Als ${name} anmelden`);
  showGate("choose");
}

// ============================================================
// Ersteinrichtung in drei Schritten
// ============================================================

function startSetup(first) {
  Object.assign(setupState, { step: 1, profileId: "", first });
  el("setup-name").value = "";
  el("setup-goodreads").value = "";
  setText("setup-goodreads-status", "");
  showSetupStep();
  showGate("setup");
  el("setup-name").focus();
}

function showSetupStep() {
  const { step } = setupState;
  for (const n of [1, 2, 3]) el(`setup-${n}`).hidden = n !== step;
  document.querySelectorAll(".steps i").forEach((bar, i) => bar.classList.toggle("done", i < step));
  setText("step-label", `Schritt ${step} von 3`);
  // Back: in step 1 only if there are profiles already (then back to the choice)
  el("setup-back").hidden = (step === 1 && setupState.first) || step === 3;
  setText("setup-next", step === 3 ? "Fertig" : "Weiter");
  if (step === 3) {
    setText("setup-3-status", "");
    setText("setup-3-text", "Auf Goodreads „Export Library“, dann die CSV hier auswählen. Oder die Datei aus Reado. Geht auch später.");
  }
}

function createProfile(name) {
  const rows = allProfiles();
  const suffix = (Date.now() % 1_679_616).toString(36);   // short and unique enough
  // A member's profile id comes with the invite; only the admin creates further profiles
  const own = whoAmI().profile;
  const id = own && !rows.some((r) => r.id === own) ? own : makeId(name, rows.map((r) => r.id), suffix);
  const profile = { id, name, last_used: today(), emails: [] };
  saveProfiles([...rows, profile]);
  useProfile(id);
  loadSettings();
  settings.following = {};   // someone new chooses whom to follow
  settings.invite_news = true;   // no news for someone new (ui/invite_news.js)
  saveSettings();
  setupState.profileId = id;
  log.info(`Profil angelegt: ${name}`);
}

// A profile with everything in it: the books on the server, its synced entries, the copy on this device, its row in the list.
// Throws (and keeps the profile) when the books could not be deleted. Also for the admin (ui/access_page.js).
export async function removeProfile(id) {
  await bookData.clear("all", id);
  removeFor(id, ...PROFILE_KEYS);
  removeGlobal(`lesestatistik_cache:${id}`);
  deviceDb.remove(`lesestatistik_cache:${id}`);
  saveProfiles(allProfiles().filter((p) => p.id !== id));
}

// ============================================================
// Bedienung
// ============================================================

export function setup() {
  on("click", "#profile-list .profile-row", (event, row) => {
    const id = row.dataset.profile;
    if (id === selection) enter(id);   // zweimal tippen = anmelden
    else showChoose(id);
  });
  on("click", "#gate-login", () => enter(selection));

  // Profile menu at the top right
  on("click", "#avatar", (event) => {
    event.stopPropagation();
    renderAvatar();
    el("profile-dropdown").hidden = !el("profile-dropdown").hidden;
  });
  // A click anywhere else closes the menu. composedPath() instead of target.closest(): the profile picture
  // (<img> in the button) is redrawn on opening and afterwards no longer hangs in the page;
  // closest() would then not find ".profile-menu" and the menu would close right away.
  document.addEventListener("click", (event) => {
    const path = event.composedPath().filter((n) => n instanceof Element);
    const inMenu = path.some((n) => n.classList.contains("profile-menu"));
    const onEntry = path.some((n) => n.matches(".dropdown button"));
    if (!inMenu || onEntry) el("profile-dropdown").hidden = true;
  });
  on("click", "#new-profile", () => startSetup(false));   // Settings, at the end
  on("click", "#switch-profile, #switch-profile-2", () => {
    el("profile-dropdown").hidden = true;
    showChoose(currentProfile());
  });

  // Profil-Karte
  on("change", "#profile-name", (event) => {
    const name = cleanName(event.target.value);
    if (!name) {
      event.target.value = (current() || {}).name || "";
      return;
    }
    updateCurrent({ name });
    setText("profile-status", `Gespeichert: ${name}.`);
  });
  on("change", "#profile-photo-file", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";   // this way choosing the same image again works too
    if (!file) return;
    let photo;
    try {
      photo = await cropPhoto(file);
    } catch {
      setText("profile-status", "Das Bild konnte nicht gelesen werden. Versuch ein JPG oder PNG.");
      return;
    }
    if (!photo) return;
    updateCurrent({ photo });
    setText("profile-status", "Profilbild gespeichert.");
  });
  on("click", "#profile-photo-remove", () => {
    updateCurrent({ photo: "" });
    setText("profile-status", "Profilbild entfernt.");
  });
  on("click", "#delete-profile", async () => {
    const profile = current();
    if (!profile) return;
    if (!confirm(t(`Profil „${profile.name}“ mit allen Daten löschen, auch die Bücher in der Datenbank? Das lässt sich nicht rückgängig machen. Lade vorher am besten eine Sicherung herunter.`))) return;
    try {
      await removeProfile(profile.id);
    } catch (error) {
      setText("profile-status", `Die Bücher in der Datenbank konnten nicht gelöscht werden (${error.message}). Das Profil bleibt deshalb erst einmal.`);
      return;
    }
    log.info(`Profil gelöscht: ${profile.name}`);
    useProfile("");
    showChoose();
  });

  // Ersteinrichtung
  on("click", "#setup-back", () => {
    if (setupState.step === 1) showChoose(currentProfile());
    else {
      setupState.step -= 1;
      showSetupStep();
    }
  });
  on("click", "#setup-next", async () => {
    if (setupState.step === 1) {
      const name = cleanName(el("setup-name").value);
      if (!name) {
        el("setup-name").focus();
        return;
      }
      if (!setupState.profileId) createProfile(name);
      else updateCurrent({ name });
      setupState.step = 2;
    } else if (setupState.step === 2) {
      const raw = el("setup-goodreads").value.trim();
      const user = userId(raw);
      if (raw && !user) {
        setText("setup-goodreads-status", "Kein Goodreads-Profil-Link.");
        return;
      }
      settings.goodreads_id = user;
      saveSettings();
      setupState.step = 3;
    } else {
      await enter(setupState.profileId);
      return;
    }
    showSetupStep();
  });
  on("keydown", "#setup-name, #setup-goodreads", (event) => {
    if (event.key === "Enter") el("setup-next").click();
  });
  // Goodreads CSV or Reado JSON: the content decides (book_data.importFile)
  on("change", "#setup-csv, #setup-reado", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    setText("setup-3-status", "Lade deine Bücher hoch …");
    try {
      await bookData.importFile(await file.text(), file.name);
    } catch (error) {
      setText("setup-3-status", error.message);
      return;
    }
    await enter(setupState.profileId);
  });

}
