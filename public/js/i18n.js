// Language of the interface: German or English.
//
// The app is written in German; German is the source. For English, this file translates what
// appears on screen, with the word list in i18n_en.js:
//   - text in the page (also everything drawn later): a MutationObserver translates new text right away
//   - placeholder, title and aria-label of elements
//   - texts that never reach the page (charts, confirm()): call t("…") there
// Numbers and dates follow the language too (LOCALE, used by stats/common.js and data/dates.js).
//
// Choice: what you picked in the profile menu (localStorage "captra_lang"), otherwise the browser
// language (German browser → German, everything else → English). In Node (tests) always German.
// Elements with translate="no" (and everything inside) stay as they are.

import { EN } from "./i18n_en.js";

const STORE_KEY = "captra_lang";
const inBrowser = typeof document !== "undefined" && typeof window !== "undefined";

function choose() {
  if (!inBrowser) return "de";
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved === "de" || saved === "en") return saved;
  } catch { /* private mode */ }
  return /^de\b/i.test(navigator.language || "") ? "de" : "en";
}

export const LANG = choose();
export const LOCALE = LANG === "en" ? "en-GB" : "de-DE";
export const DECIMAL = LANG === "en" ? "." : ",";   // 4,5 or 4.5

export function setLang(lang) {
  try { localStorage.setItem(STORE_KEY, lang); } catch { /* private mode */ }
  location.reload();
}

// ── Word list → fast lookup ─────────────────────────────────────────────────────────────────
// Entries without {…} are looked up directly. Entries with {…} become regular expressions,
// sorted into buckets by their first two (or last two) letters, so a text is only tried
// against a few of them.

const PLACEHOLDER = /\{(=?)[nt](\d+)\}/g;   // {n1} and {t1} are the same part: number 1
const exact = new Map();
const byHead = new Map();
const byTail = new Map();
const general = [];

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const push = (map, key, entry) => { if (!map.has(key)) map.set(key, []); map.get(key).push(entry); };

for (const [de, en] of Object.entries(EN)) {
  if (!de.includes("{")) { exact.set(de, en); continue; }
  const names = [];
  const source = de.split(/(\{[nt]\d+\})/).map((part) => {
    const m = /^\{[nt](\d+)\}$/.exec(part);
    if (!m) return escape(part);
    names.push(m[1]);
    return "((?:(?![.!?] )[\\s\\S])+?)";   // a part never spans two sentences
  }).join("");
  const entry = { re: new RegExp(`^${source}$`), names, en, literal: de.replace(/\{[nt]\d+\}/g, "").length };
  const head = de.match(/^([^{]{2})/);
  const tail = de.match(/([^}]{2})$/);
  if (head) push(byHead, head[1], entry);
  else if (tail) push(byTail, tail[1], entry);
  else general.push(entry);
}
// longer fixed parts first: "Prognose bis Monatsende: etwa {t1}" before "{t1}: {t2}"
for (const list of [...byHead.values(), ...byTail.values(), general]) list.sort((a, b) => b.literal - a.literal);

const cache = new Map();
// A part that still looks German after translating (names and dates do not)
const GERMANISH = /[äöüßÄÖÜ]|\b(der|die|das|und|nicht|ist|ein|eine|für|mit|von|bis|zu|zum|zur|im|am|seit|noch|zuletzt|heute|gestern|Buch|Bücher|Büchern|Seiten|Tag|Tage|Tagen|gelesen|gehört)\b/;

// One text (already trimmed, single spaces) → English or null
function lookup(text, depth = 0) {
  if (exact.has(text)) return exact.get(text);
  if (depth > 3) return null;
  const key = depth ? null : text;
  if (key !== null && cache.has(key)) return cache.get(key);
  const candidates = [...(byHead.get(text.slice(0, 2)) || []), ...(byTail.get(text.slice(-2)) || []), ...general];
  // A pattern whose parts could all be translated wins. One with a part left German ("133 Bücher{t2}"
  // with " · zuletzt heute") is only used when nothing else fits.
  let result = null;
  let partial = null;
  for (const { re, names, en } of candidates) {
    const m = re.exec(text);
    if (!m) continue;
    const parts = {};
    names.forEach((name, i) => { parts[name] = m[i + 1]; });
    let complete = true;
    const done = en.replace(PLACEHOLDER, (_, keep, name) => {
      const part = parts[name] ?? "";
      if (keep) return part;
      const inner = part.trim();
      if (/^[\d,\s★%−+-]+$/.test(inner)) return part.replace(/(\d),(\d{1,2})(?!\d)/g, "$1.$2");   // 4,5 ★ → 4.5 ★ (not 1,234)
      if (!/[A-Za-zÄÖÜäöüß]/.test(inner)) return part;
      const english = lookup(inner, depth + 1);
      if (english == null) { if (GERMANISH.test(inner)) complete = false; return part; }
      return part.replace(inner, english);
    });
    if (complete) { result = done; break; }
    if (partial === null) partial = done;
  }
  // "… von der KI." when the list only knows "… von der KI"
  if (result === null && /[^.]\.$/.test(text) && exact.has(text.slice(0, -1))) result = exact.get(text.slice(0, -1)) + ".";
  // Nothing fits the whole text: lists like "Andy Weir · 369 Seiten · auf dem Regal seit 3 Tagen" and
  // several sentences ("0 Länder aus 3 Büchern. 2 noch nicht nachgeschlagen.") piece by piece
  // (pieces nobody knows, like names, stay)
  for (const separator of [" · ", /(?<=[.!?…]) (?=[A-ZÄÖÜ0-9„])/]) {
    if (result !== null) break;
    const pieces = text.split(separator);
    if (pieces.length < 2) continue;
    const joiner = typeof separator === "string" ? separator : " ";
    const joined = pieces.map((p) => (p.trim() ? lookup(p.trim(), depth + 1) ?? p : p)).join(joiner);
    if (joined !== text) result = joined;
  }
  if (result === null) result = partial;
  if (key !== null) {
    if (cache.size > 5000) cache.clear();
    cache.set(key, result);
  }
  return result;
}

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Text with spaces around → translated, spaces kept. standalone: the text is all there is
// (a heading, a button), then it starts with a capital letter.
function translate(text, standalone = false) {
  // "auf dem Regal seit 3 Tagen ·" (the rest follows in bold): first without the dot at the edge
  let m = /^([\s·]*)([\s\S]*?)([\s·]*)$/.exec(text);
  let core = m[2].replace(/\s+/g, " ");
  if (!core || !/[A-Za-zÄÖÜäöüß]/.test(core)) return text;
  let done = lookup(core);
  if (done == null && /^\s*·|·\s*$/.test(text)) {   // keys that start with the dot ("· und {n1} weitere")
    m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    core = m[2].replace(/\s+/g, " ");
    done = lookup(core);
  }
  if (done == null) return text;
  done = done.replace(/„([^„“]*)“/g, "“$1”");   // German quotes left in titles → English ones
  if (standalone && /^[A-ZÄÖÜ]/.test(core)) done = capitalize(done);
  return m[1] + done + m[3];
}

// For texts that do not go through the page: t("Seiten") → "Pages" in English
export function t(text) {
  return LANG === "en" && typeof text === "string" ? translate(text, true) : text;
}

// ── The page ────────────────────────────────────────────────────────────────────────────────

const CAPITAL = /^(H[1-6]|BUTTON|LABEL|TH|OPTION|SUMMARY|LEGEND|A|B|STRONG|DT|TITLE)$/;
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"]);
const ATTRIBUTES = ["placeholder", "title", "aria-label"];
const done = new WeakMap();   // text node → the text we put there (so our own change is not translated again)

function skipped(element) {
  return !element || SKIP.has(element.nodeName) || element.closest?.('[translate="no"], [contenteditable="true"]');
}

function translateNode(node) {
  if (done.get(node) === node.data) return;
  const parent = node.parentElement;
  if (skipped(parent)) return;
  // alone in a heading, button, label …: starts with a capital letter ("Profil" → "Profile", but "3 profiles")
  const standalone = parent.childNodes.length === 1 && CAPITAL.test(parent.nodeName);
  const next = translate(node.data, standalone);
  if (next !== node.data) node.data = next;
  done.set(node, node.data);
}

function translateAttributes(element) {
  for (const name of ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (value) {
      const next = translate(value, true);
      if (next !== value) element.setAttribute(name, next);
    }
  }
}

function translateTree(root) {
  if (root.nodeType === Node.TEXT_NODE) return translateNode(root);
  if (root.nodeType !== Node.ELEMENT_NODE || skipped(root)) return;
  translateAttributes(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) translateNode(node);
    else translateAttributes(node);
  }
}

function start() {
  document.documentElement.lang = "en";
  document.title = translate(document.title, true);
  translateTree(document.body);
  new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === "characterData") translateNode(change.target);
      else if (change.type === "attributes") translateAttributes(change.target);
      else change.addedNodes.forEach(translateTree);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
}

// Buttons with data-lang="de" / "en" (profile menu, sign-in page) switch the language
function languageButtons() {
  for (const button of document.querySelectorAll("[data-lang]")) {
    button.classList.toggle("active", button.dataset.lang === LANG);
    button.addEventListener("click", () => { if (button.dataset.lang !== LANG) setLang(button.dataset.lang); });
  }
}

if (inBrowser && document.body) {
  languageButtons();
  if (LANG === "en") start();
  document.documentElement.classList.remove("i18n-wait");   // see the small script in the <head> of the pages
}

// For tests: the English of a text, whatever the chosen language
export const translateText = (text) => translate(text, false);
