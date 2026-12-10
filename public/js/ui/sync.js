// Sync between your devices via the server at Cloudflare.
//
// Settings and profiles live in the browser (localStorage), so the app is fast and also
// starts without internet. This file makes sure every change also reaches the server
// and other devices pick it up:
//   - On start it first fetches what changed on other devices (waits at most 6 seconds,
//     otherwise it starts with the state on this device).
//   - After every change it sends the change to the server after a short pause.
//   - When you come back to the app, it fetches again.
// Every device remembers which server state its value is based on ("base", the server's t). A change only
// goes through when the server still has that state; otherwise the server sends its newer state back, and
// the device merges both field by field (data/sync_merge.js; the list of profiles row by row): what it changed
// itself wins, the rest comes from the server. So a device that started with an old state (slow server, offline for days) never overwrites
// newer entries of another device. Other entries (plain text): the newer change wins.
// The server only stores what the user may change (server/permissions.js); refused keys come back as denied.
//
// The books themselves do NOT go this way, they live in tables of their own (book_data.js).
// Only their "state" (books_stand) is synced: when it changes, the device fetches the books again.

import { META_KEY, accountChange, accountKey, synced } from "../data/sync_account.js";
import { goToLogin, mayUpload } from "./access.js";
import * as log from "./log.js";
import { isMergeable, merge, merge3 } from "../data/sync_merge.js";
import { setWithRoom } from "../data/storage_room.js";

const PUSH_DELAY = 1500;
const START_WAIT = 6000;
const KEEPALIVE_MAX = 60000;   // browsers allow at most 64 KB for requests with keepalive

function loadMeta() {
  try {
    const meta = JSON.parse(localStorage.getItem(META_KEY) || "{}");
    // without "base" (before 4.13.1) fetch everything once, so every entry knows its base
    // only synced entries (device caches were synced by mistake before 4.15.1: drop what this device noted for them)
    const only = (map) => Object.fromEntries(Object.entries(map || {}).filter(([key]) => synced(key)));
    return { since: meta.base ? meta.since || 0 : 0, times: only(meta.times), dirty: only(meta.dirty), base: only(meta.base),
      last: meta.last || 0, account: meta.account || "" };
  } catch {
    return { since: 0, times: {}, dirty: {}, base: {}, last: 0, account: "" };
  }
}

const meta = loadMeta();
const state = { status: "start", error: "", timer: null, pushing: null, started: null };
const listeners = [];

function saveMeta() {
  try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch { /* voll */ }
}

function setStatus(status, error = "") {
  state.status = status;
  state.error = error;
  if (status === "ok") meta.last = Date.now();
  saveMeta();
  for (const fn of listeners) {
    try { fn(status); } catch { /* an error here must not stop the sync */ }
  }
}

// A request to our own server. Expired login (redirect, 401) → error.login
export async function request(method, url, body, { keepalive = false } = {}) {
  const text = body ? JSON.stringify(body) : undefined;
  const response = await fetch(url, {
    method,
    keepalive: keepalive && Boolean(text) && text.length < KEEPALIVE_MAX,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: text,
    cache: "no-store",
    credentials: "same-origin",
    redirect: "manual",
  });
  if (response.status === 401 || response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    const error = new Error("Anmeldung abgelaufen. Lade die Seite neu, um dich anzumelden.");
    error.login = true;
    if (response.status === 401) goToLogin();
    throw error;
  }
  if (!response.ok) {
    let message = `Server antwortet mit ${response.status}`;
    try { message = (await response.json()).error || message; } catch { /* no JSON */ }
    throw new Error(message);
  }
  return response.json();
}

function fail(error) {
  if (error && error.login) setStatus("login", error.message);
  else setStatus(navigator.onLine === false ? "offline" : "error", error ? String(error.message || error) : "");
}

// The server state a value is based on: its t, and for mergeable JSON a copy (for merge3). The copy stays on this
// device ("lesestatistik_cache…" is not synced and goes away on an account switch).
const BASE_PREFIX = "lesestatistik_cache_syncbase:";

function remember(key, t, value) {
  meta.base[key] = t;
  try {
    // an old base copy that stays behind would make old differences look like changes of this device (they
    // would win the merge and overwrite another device's change): if the new one does not fit, none at all
    if (!isMergeable(value) || !setWithRoom(localStorage, BASE_PREFIX + key, value)) localStorage.removeItem(BASE_PREFIX + key);
  } catch { /* no storage */ }
}

// A newer server state for an entry: take it, or merge it with this device's open change.
function takeServer(key, entry) {
  const dirty = Boolean(meta.dirty[key]);
  const local = localStorage.getItem(key);
  const merged = dirty ? (meta.base[key] !== undefined ? merge3(localStorage.getItem(BASE_PREFIX + key), local, entry.v) : merge(local, entry.v)) : null;
  try {
    // storage full: copies make room (data/storage_room.js). If it still does not fit: the settings warn,
    // and the next fetch tries again (the base stays old, so this state comes again)
    if (merged !== null) { if (!setWithRoom(localStorage, key, merged)) return false; }
    else if (dirty && meta.times[key] > entry.t && entry.v !== null && local !== null) { /* not mergeable: the newer (here) wins */ }
    else if (entry.v === null) localStorage.removeItem(key);
    else if (!setWithRoom(localStorage, key, entry.v)) return false;
  } catch {
    return false;
  }
  remember(key, entry.t, entry.v);
  if (merged !== null || (dirty && meta.times[key] > entry.t)) {
    meta.times[key] = Math.max(Date.now(), entry.t + 1);   // send the merged state up
    meta.dirty[key] = true;
    schedulePush(hidden() ? 0 : PUSH_DELAY);   // in the background a timer may not run any more (iPhone)
  } else {
    meta.times[key] = entry.t;
    delete meta.dirty[key];
  }
  return true;
}

// Fetches changes from other devices. Returns the list of changed keys.
export async function pull() {
  let data;
  try {
    data = await request("GET", `api/sync?since=${meta.since}`);
  } catch (error) {
    fail(error);
    return [];
  }
  const changedKeys = [];
  let missed = false;
  for (const [key, entry] of Object.entries(data.entries || {})) {
    if (!synced(key)) continue;
    if (meta.base[key] === entry.t) continue;   // this device already knows this state
    if (meta.base[key] === undefined && !meta.dirty[key] && (meta.times[key] || 0) >= entry.t) {
      remember(key, entry.t, localStorage.getItem(key));   // the same state (before 4.13.1): only note the base
      continue;
    }
    if (takeServer(key, entry)) changedKeys.push(key);
    else missed = true;
  }
  // an entry that did not fit (storage full) comes again with the next fetch: only then move on
  if (!missed) meta.since = Math.max(meta.since, data.now || 0);
  setStatus("ok");
  return changedKeys;
}

// Sends all open changes of this device to the server.
export async function push() {
  if (state.pushing) return state.pushing;
  state.pushing = (async () => {
    const keys = Object.keys(meta.dirty).filter(synced);
    if (!keys.length) return true;
    const changes = keys.map((key) => ({ key, value: localStorage.getItem(key), t: meta.times[key] || Date.now(),
      ...(meta.base[key] !== undefined ? { base: meta.base[key] } : {}) }));
    try {
      // keepalive: the request survives the app being closed (iPhone: swiped away), but only up to 64 KB
      const result = await request("POST", "api/sync", { changes }, { keepalive: hidden() });
      const applied = new Set(result.applied || []);
      for (const change of changes) {
        if (!applied.has(change.key)) continue;
        remember(change.key, change.t, change.value);
        if (meta.times[change.key] === change.t) delete meta.dirty[change.key];   // not changed again in the meantime
      }
      // the server had a state this device did not know yet: merge and send again
      const conflicts = Object.entries(result.conflicts || {});
      for (const [key, entry] of conflicts) takeServer(key, entry);
      saveMeta();
      if (conflicts.length) onConflict(conflicts.map(([key]) => key));
      if (result.denied && result.denied.length) log.warning(`Nicht gespeichert (nur ansehen): ${result.denied.join(", ")}`);
      if (result.older && result.older.length) await pull();   // the other device was newer: fetch its state
      setStatus("ok");
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  })();
  try { return await state.pushing; } finally { state.pushing = null; }
}

const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

function schedulePush(delay = PUSH_DELAY) {
  clearTimeout(state.timer);
  if (delay <= 0) {
    if (state.pushing) state.pushing.then(() => push());   // after the one running now
    else push();
    return;
  }
  state.timer = setTimeout(push, delay);
}

// storage.js reports: this entry was just saved or deleted
export function changed(key) {
  if (!synced(key)) return;
  if (!mayUpload(key)) return;   // looking at someone else's profile: changes stay on this device
  meta.times[key] = Math.max(Date.now(), (meta.times[key] || 0) + 1);
  meta.dirty[key] = true;
  saveMeta();
  if (state.started) schedulePush();
}

// First start on a device that already has data (e.g. a restored backup): send everything up
function markAllLocal() {
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (synced(key) && !meta.times[key]) {
      meta.times[key] = 1;   // very old: loses against everything already on the server
      meta.dirty[key] = true;
    }
  }
  saveMeta();
}

// Another account than last time on this browser (e.g. the demo after your own account): forget what belongs
// to the old one, so everything of the new account is fetched (data/sync_account.js)
function useAccount(account) {
  const change = accountChange(meta.account, account, Object.keys(meta.dirty).length);
  if (change === "keep") return;
  if (change === "switch") {
    const lost = Object.keys(meta.dirty).length;
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) if (accountKey(localStorage.key(i))) keys.push(localStorage.key(i));
    for (const key of keys) localStorage.removeItem(key);
    meta.times = {};
    meta.dirty = {};
    meta.base = {};
    if (meta.account) log.info(`Anderes Konto angemeldet: ${keys.length} Einträge dieses Browsers neu vom Server${lost ? ` (${lost} nicht gesendete Änderungen verworfen)` : ""}.`);
  }
  meta.since = 0;
  meta.account = account;
  saveMeta();
}

const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve("timeout"), ms));

// Call once at start, with the logged-in account (data/sync_account.js, "" = unknown). Waits at most 6 seconds for the server.
export function start(account = "") {
  if (state.started) return state.started;
  state.started = (async () => {
    try { useAccount(account); } catch { /* no storage */ }
    try { markAllLocal(); } catch { /* no storage */ }
    await Promise.race([pull(), timeout(START_WAIT)]);
    push();   // keeps running alongside
  })();
  // Before the page disappears (iPhone: app swiped away), send open changes
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && Object.keys(meta.dirty).length) push();
  });
  window.addEventListener("online", () => push());
  return state.started;
}

export const status = () => state.status;
export const error = () => state.error;
export const lastSync = () => meta.last;
export const pending = () => Object.keys(meta.dirty).length;
export const onStatus = (fn) => listeners.push(fn);

// After a merge while sending, the app must show the merged state (main.js reloads the settings)
const conflictListeners = [];
export const onMerged = (fn) => conflictListeners.push(fn);
function onConflict(keys) {
  for (const fn of conflictListeners) {
    try { fn(keys); } catch { /* must not stop the sync */ }
  }
}
