// Counts which parts of captra are used, to check now and then what is really needed. Only totals: the server stores
// a day, a feature and a number, never who (server/usage.js). The demo does not count.
//
//   page:<page>[:<view>]   a page was opened (event "captra:page", ui/router.js)
//   settings:<area>        an area of the settings was opened (event "captra:section", ui/pages/data.js)
//   do:<action>            something was tapped (ACTIONS below)
// The sums are collected here and sent together when you leave the app, at the latest every SEND_MINUTES.
// The admin sees them under Einstellungen → Nutzung.

import { formatDate } from "../data/dates.js";
import { isAdmin, whoAmI } from "./access.js";
import { esc, num, on, setHtml, setText } from "./dom.js";
import { VIEWS } from "./router.js";
import { request } from "./sync.js";

const SEND_MINUTES = 10;

// [what is tapped or changed, name, how it is called in the list]
const ACTIONS = [
  ["click", "[data-book-info]", "book", "Buchseite geöffnet"],
  ["click", "li[data-progress], [data-bp-progress]", "progress", "Lesestand geöffnet"],
  ["click", "#refresh-now", "refresh", "Aktualisieren"],
  ["click", ".tile[data-tile]", "tile", "Kachel „Bibliothek in Zahlen“"],
  ["click", "#chart-overview-months-box [data-month]", "month", "Monat angetippt"],
  ["click", "details > summary", "explain", "Aufgeklappt (z. B. „Wie wird das berechnet?“)"],
  ["click", "[data-follow]", "follow", "Folgen getippt"],
  ["click", "#tip-form button[type=submit]", "tip", "Buch empfohlen"],
  ["click", "[data-bp-shelf]", "shelf", "Regal geändert"],
  ["click", "[data-bp-star]", "stars", "Sterne vergeben"],
  ["change", "[data-own]", "table_edit", "In „Deine Bücher“ geändert"],
  ["change", "#range-select", "range", "Zeitraum gewählt"],
];
const PAGES = { explore: "Entdecken", friends: "Gefolgt", profile: "Profilseite", recap: "Rückblick", formats: "Bücher sortieren", list: "Liste (alle anzeigen)", news: "Neuigkeiten", data: "Einstellungen" };

let counts = {};
export function count(feature) {
  counts[feature] = (counts[feature] || 0) + 1;
}

async function send() {
  if (!Object.keys(counts).length || !whoAmI().role) return;   // not logged in yet: later
  const sums = counts;
  counts = {};
  if (whoAmI().role === "demo") return;
  // lost sums (offline) do not matter, so no second try
  await request("POST", "api/usage", { counts: sums }, { keepalive: true }).catch(() => {});
}

// "page:timeline:tempo" → "Verlauf › Tempo"
export function featureName(feature) {
  const [kind, name, view] = feature.split(":");
  if (kind === "do") return (ACTIONS.find(([, , action]) => action === name) || [])[3] || name;
  if (kind === "settings") {
    const area = document.querySelector(`#page-data .settings-list [data-section="${CSS.escape(name)}"] b`);
    return `Einstellungen › ${area ? area.textContent : name}`;
  }
  const page = (VIEWS[name] || {}).main || PAGES[name] || name;
  return view ? `${page} › ${(VIEWS[name] || {})[view] || view}` : page;
}

let days = 30;
export async function open() {
  for (const button of document.querySelectorAll("[data-usage-days]")) button.classList.toggle("active", Number(button.dataset.usageDays) === days);
  if (!isAdmin()) return;
  await send();
  try {
    const { rows, since } = await request("GET", `api/admin/usage?days=${days}`);
    const most = Math.max(1, ...rows.map((r) => r.count));
    setText("usage-since", since ? `Gezählt seit ${formatDate(since)}, alle Personen zusammen.` : "Noch nichts gezählt.");
    setHtml("usage-list", rows.map((r) => `<li><span>${esc(featureName(r.feature))}</span><b>${num(r.count)}</b>`
      + `<i style="width:${Math.max(1, (100 * r.count) / most).toFixed(1)}%"></i></li>`).join(""));
  } catch (error) {
    setText("usage-since", error.message);
  }
}

export function setup() {
  document.addEventListener("captra:page", ({ detail: { name, view } }) => count(`page:${name}${view && view !== "main" ? `:${view}` : ""}`));
  document.addEventListener("captra:section", ({ detail: { name } }) => { if (name) count(`settings:${name}`); });
  for (const [type, selector, name] of ACTIONS) on(type, selector, () => count(`do:${name}`));
  on("click", "[data-usage-days]", (event, button) => { days = Number(button.dataset.usageDays); open(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") send(); });
  setInterval(send, SEND_MINUTES * 60 * 1000);
}
