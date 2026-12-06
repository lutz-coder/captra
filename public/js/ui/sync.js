// Sync between your devices via the server at Cloudflare.
//
// Settings and profiles live in the browser (localStorage), so the app is fast and also
// starts without internet. This file makes sure every change also reaches the server
// and other devices pick it up:
//   - On start it first fetches what changed on other devices (waits at most 6 seconds,
//     otherwise it starts with the state on this device).
//   - After every change it sends the change to the server after a short pause.
//   - When you come back to the app, it fetches again.
// If two devices changed the same entry, the newer change wins.
// The server only stores what the user may change (server/permissions.js); refused keys come back as denied.
//
// The books themselves do NOT go this way, they live in tables of their own (book_data.js).
// Only their "state" (books_stand) is synced: when it changes, the device fetches the books again.

import { META_KEY, accountChange, accountKey, synced } from "../data/sync_account.js";
import { goToLogin, mayUpload } from "./access.js";
import * as log from "./log.js";

const PUSH_DELAY = 1500;
const START_WAIT = 6000;

function loadMeta() {
  try {
    const meta = JSON.parse(localStorage.getItem(META_KEY) || "{}");
    return { since: meta.since || 0, times: meta.times || {}, dirty: meta.dirty || {}, last: meta.last || 0, account: meta.account || "" };
  } catch {
    return { since: 0, times: {}, dirty: {}, last: 0, account: "" };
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
export async function request(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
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

const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Both devices changed the same settings (e.g. one was offline): merge instead of losing one.
// The newer state wins, but lists like "Buch oder Hörbuch" ({book: format})
// keep the entries of both devices. Only for JSON objects, otherwise null (then the newer wins).
export function merge(localText, serverText) {
  let local;
  let server;
  try {
    local = JSON.parse(localText);
    server = JSON.parse(serverText);
  } catch {
    return null;
  }
  if (!isMap(local) || !isMap(server)) return null;
  const result = { ...server };
  for (const field of Object.keys(local)) {
    if (isMap(local[field]) && isMap(server[field])) result[field] = { ...local[field], ...server[field] };
    else if (!(field in server)) result[field] = local[field];
  }
  return JSON.stringify(result);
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
  for (const [key, entry] of Object.entries(data.entries || {})) {
    if (!synced(key)) continue;
    if ((meta.times[key] || 0) >= entry.t) continue;   // here it is just as old or newer
    const merged = meta.dirty[key] ? merge(localStorage.getItem(key), entry.v) : null;
    try {
      if (merged !== null) localStorage.setItem(key, merged);
      else if (entry.v === null) localStorage.removeItem(key);
      else localStorage.setItem(key, entry.v);
    } catch {
      continue;   // storage full: better next time
    }
    if (merged !== null) {
      meta.times[key] = Math.max(Date.now(), entry.t + 1);   // merged: send it up again right away
      schedulePush();
    } else {
      meta.times[key] = entry.t;
      delete meta.dirty[key];
    }
    changedKeys.push(key);
  }
  meta.since = Math.max(meta.since, data.now || 0);
  setStatus("ok");
  return changedKeys;
}

// Sends all open changes of this device to the server.
export async function push() {
  if (state.pushing) return state.pushing;
  state.pushing = (async () => {
    const keys = Object.keys(meta.dirty);
    if (!keys.length) return true;
    const changes = keys.map((key) => ({ key, value: localStorage.getItem(key), t: meta.times[key] || Date.now() }));
    try {
      const result = await request("POST", "api/sync", { changes });
      for (const change of changes) {
        if (meta.times[change.key] === change.t) delete meta.dirty[change.key];   // not changed again in the meantime
      }
      saveMeta();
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

function schedulePush() {
  clearTimeout(state.timer);
  state.timer = setTimeout(push, PUSH_DELAY);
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
