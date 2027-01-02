// World map for the page "Erschienen": a plain SVG graphic, no Chart.js.
// Countries with books are coloured in five levels (css/charts.css .wm-0 to .wm-4).
// The shapes come from public/data/world_map.json (scripts/build_world_map.cjs).

import { shade } from "../../stats/places.js";
import { esc } from "../dom.js";
import { LANG } from "../../i18n.js";

let world = null;

// The part of the map that is shown: without the far north (ice, hardly any books), so the countries get larger
const SHOWN = { x: 16, y: 128, right: 892 };

// Load the map once (it is in the service worker, so it works offline too)
export async function loadWorld() {
  if (!world) {
    world = await (await fetch("data/world_map.json")).json();
    if (LANG === "en") englishNames(world);
  }
  return world;
}

// The names in world_map.json are German; for English the browser knows the names (Intl.DisplayNames)
function englishNames(w) {
  let names;
  try { names = new Intl.DisplayNames(["en"], { type: "region" }); } catch { return; }
  const english = (code, german) => { try { return (code && names.of(code)) || german; } catch { return german; } };
  for (const code of Object.keys(w.names)) w.names[code] = english(code, w.names[code]);
  for (const c of w.countries) if (c.code) c.name = english(c.code, c.name);
}

export const countryName = (code) => (world && world.names[code]) || code;

// All countries for choice lists (book window): [[code, German name]], sorted by name
export const allCountries = () => (world ? Object.entries(world.names).sort((a, b) => a[1].localeCompare(b[1], LANG)) : []);
export const worldLoaded = () => Boolean(world);

// counts: [{ code, count }]. Returns the SVG as text. Every country has data-country="DE".
export function worldMapSvg(counts) {
  const byCode = new Map(counts.map((c) => [c.code, c.count]));
  const max = Math.max(0, ...counts.map((c) => c.count));
  const paths = world.countries.map((c) => {
    const n = byCode.get(c.code) || 0;
    const title = c.code ? `${c.name}: ${n} ${n === 1 ? "Buch" : "Bücher"}` : c.name;
    return `<path class="wm-${shade(n, max)}" d="${c.d}"${c.code ? ` data-country="${c.code}"` : ""}><title>${esc(title)}</title></path>`;
  }).join("");
  return `<svg class="world-map" viewBox="${SHOWN.x} ${SHOWN.y} ${SHOWN.right - SHOWN.x} ${world.height - SHOWN.y}" role="img" aria-label="Weltkarte">${paths}</svg>`;
}
