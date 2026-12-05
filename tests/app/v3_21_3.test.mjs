// Tests: search in your own books, recent searches, tidied page Vorschläge.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

import { findMine, remember } from "../../public/js/stats/search_mine.js";

const PUBLIC = new URL("../../public/", import.meta.url);
const read = (name) => readFileSync(new URL(name, PUBLIC), "utf8");

test("Suche bei dir: Titel oder Autor:in, ohne Akzente, ohne Doppelte", () => {
  const books = [
    { title: "Eine Woche voller Samstage", author: "Paul Maar" },
    { title: "Am Samstag kam das Sams zurück", author: "Paul Maar" },
    { title: "Eine Woche voller Samstage", author: "Paul Maar" },
    { title: "Kairos", author: "Jenny Erpenbeck" },
    { title: "Die Möwe", author: "Anton Tschechow" },
  ];
  assert.equal(findMine(books, "maar").length, 2);
  assert.deepEqual(findMine(books, "samstage maar").map((b) => b.title), ["Eine Woche voller Samstage"]);
  assert.deepEqual(findMine(books, "mowe").map((b) => b.title), ["Die Möwe"]);
  assert.deepEqual(findMine(books, "  "), []);
});

test("Letzte Suchen: neueste zuerst, keine Doppelten, höchstens 8", () => {
  let list = [];
  for (const q of ["Kairos", "sams", "Erpenbeck", "SAMS"]) list = remember(list, q);
  assert.deepEqual(list, ["SAMS", "Erpenbeck", "Kairos"]);
  assert.deepEqual(remember(list, "a"), list);
  for (let i = 0; i < 12; i++) list = remember(list, `Suche ${i}`);
  assert.equal(list.length, 8);
  assert.equal(list[0], "Suche 11");
});

test("Vorschläge: Merkliste oben, „Lies lieber nicht mehr“ vor dem grauen Teil", () => {
  const html = read("index.html");
  const saved_entry = html.indexOf('id="recs-stack-card"');
  const lanes = html.indexOf('id="recs-lanes"');
  const nicht = html.indexOf('id="recs-notmore-card"');
  const grau = html.indexOf("recs-grey");
  const fits = html.indexOf('id="recs-check-card"');
  assert.ok(saved_entry > 0 && saved_entry < lanes && lanes < nicht && nicht < grau && grau < fits);
  assert.match(html, /id="book-search-recent"/);
  assert.match(html, /id="book-search-mine"/);
});
