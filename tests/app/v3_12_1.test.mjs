// Tests: Tempo page, partial stars, Odyssey, things that moved
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { firstYear, setSeriesLookup } from "../../public/js/stats/series.js";

const PUBLIC = fileURLToPath(new URL("../../public", import.meta.url));
const html = readFileSync(join(PUBLIC, "index.html"), "utf8");
const viewsOf = (id) => (html.match(new RegExp(`id="${id}"[^>]*data-views="([^"]+)"`)) || [])[1];

test("3.12.1: the Odyssey keeps its year even when the AI names a translation", () => {
  setSeriesLookup(() => ({ year: 1781 }));
  assert.equal(firstYear({ title: "Odyssee", author: "Homer", year: -800 }), -800);
  assert.equal(firstYear({ title: "Neu", author: "A B", year: 2001 }), 1781, "sonst gilt weiter die KI");
  assert.equal(firstYear({ title: "Pool", author: "A B", year: 0 }), 1781, "0 = unbekannt");
  setSeriesLookup(null);
});

test("3.12.1: pace has its own page, taste in the reading profile, stars at the strictness meter", () => {
  for (const id of ["pace-card", "daily-card", "duration-card"]) assert.equal(viewsOf(id), "tempo", id);
  assert.equal(viewsOf("taste-card"), "profile");
  assert.ok(html.indexOf('id="taste-card"') > html.indexOf('id="page-recs"'), "Geschmack steht auf der Seite Vorschläge");
  const stars = html.lastIndexOf('data-views', html.indexOf("<h2>So verteilst du deine Sterne</h2>"));
  assert.ok(html.slice(stars, stars + 30).includes('"strict"'));
  assert.ok(!html.includes('class="mode-switch"'), "Hell/Dunkel nur noch im Profilmenü");
  assert.ok(!html.includes('data-setting="by_format"'), "keine doppelte Aufteilung im Verlauf");
});

test("3.12.1: partial stars instead of ½", async () => {
  // dom.js needs no browser for starIcons
  const { starIcons } = await import("../../public/js/ui/dom.js");
  assert.ok(!starIcons(3.5).includes("½"));
  assert.match(starIcons(3.25), /★★★<span class="star-part" style="--fill:25%">★<\/span>/);
  assert.match(starIcons(3.75), /--fill:75%/);
  assert.ok(!starIcons(4).includes("star-part"));
});
