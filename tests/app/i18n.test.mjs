// German/English interface.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LANG, translateText as en } from "../../public/js/i18n.js";
import { EN } from "../../public/js/i18n_en.js";

test("language: always German in Node (tests)", () => {
  assert.equal(LANG, "de");
});

test("translation: whole sentences, parts in between, lists and several sentences", () => {
  assert.equal(en("Seiten gelesen"), "Pages read");
  assert.equal(en("  Einstellungen "), "  Settings ", "Leerzeichen bleiben");
  assert.equal(en("Export importiert: 12 Bücher, 3 neu, 0 geändert, 1 entfernt"), "Export imported: 12 books, 3 new, 0 changed, 1 removed");
  assert.equal(en("Andy Weir · Hörbuch · 369 Seiten"), "Andy Weir · Audiobook · 369 pages", "Namen bleiben");
  assert.equal(en("0 Länder aus 3 Büchern. 2 noch nicht nachgeschlagen."), "0 countries from 3 books. 2 not looked up yet.");
  assert.equal(en("auf dem Regal seit 15 Tagen · "), "on the shelf for 15 days · ");
  assert.equal(en("Band 2: „Der hohe Lord“ hat dir 4,5 ★ gefallen"), "Volume 2: you gave “Der hohe Lord” 4.5 ★", "Titel bleiben, Komma wird Punkt");
  assert.equal(en("927 von 3,589 Seiten · erwartet 1,410"), "927 of 3,589 pages · expected 1,410");
  assert.equal(en("Der Name des Windes"), "Der Name des Windes", "Unbekanntes bleibt");
});

test("word list: every placeholder in the English text is also in the German one", () => {
  for (const [de, english] of Object.entries(EN)) {
    const numbers = new Set([...de.matchAll(/\{[nt](\d+)\}/g)].map((m) => m[1]));
    for (const m of english.matchAll(/\{=?[nt](\d+)\}/g)) assert.ok(numbers.has(m[1]), `${de} → ${english}`);
  }
});
