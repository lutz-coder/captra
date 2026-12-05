// Tests: the same Hardcover id = one work ("The Collini Case" / "Der Fall Collini"),
// missing author from other entries with the same title.
import assert from "node:assert/strict";
import { test } from "node:test";

import { linkSameHardcover, WorkGroups } from "../../server/work_groups.js";
import { fillMissingAuthors } from "../../engine/compute.mjs";
import { candidateKey } from "../../public/js/stats/recommend.js";

test("gleiche Hardcover-Nummer verbindet Übersetzungen derselben Autor:in", () => {
  const de = candidateKey("Der Fall Collini", "Ferdinand von Schirach");
  const en = candidateKey("The Collini Case", "Ferdinand von Schirach");
  const foreign = candidateKey("Irgendwas", "Jemand Anders");
  const g = new WorkGroups();
  const hc = { [de]: { id: 42 }, [en]: { id: 42 }, [foreign]: { id: 42 }, x: { none: true } };
  assert.equal(linkSameHardcover(g, hc), 1);
  assert.equal(g.of(de), g.of(en));
  assert.notEqual(g.of(de), g.of(foreign), "andere Autor:in bleibt getrennt");
});

test("zu viele Schreibweisen mit derselben Nummer werden nicht verbunden", () => {
  const g = new WorkGroups();
  const hc = {};
  for (let i = 0; i < 7; i++) hc[candidateKey(`Titel ${i}`, "A Muster")] = { id: 7 };
  assert.equal(linkSameHardcover(g, hc), 0);
});

test("fehlende Autor:in kommt aus einem anderen Eintrag mit demselben Titel", () => {
  const books = [{ title: "Die schönste Version", author: "" }, { title: "Unklar", author: "" }];
  const sources = [
    { title: "Die schönste Version", author: "Ruth-Maria Thomas" },
    { title: "Unklar", author: "Eine Person" },
    { title: "Unklar", author: "Andere Leute" },
  ];
  assert.equal(fillMissingAuthors(books, sources), 1);
  assert.equal(books[0].author, "Ruth-Maria Thomas");
  assert.equal(books[1].author, "", "nicht eindeutig: bleibt leer");
});
