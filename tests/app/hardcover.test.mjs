// Hardcover data: library, moods, popularity, search.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { READ, READING, TO_READ, makeBook, withoutEdition } from "../../public/js/data/books.js";
import { blendAll, blendDna, communityShare, MAX_SHARE, moodKey } from "../../public/js/stats/community.js";
import { matchLibrary, warningList } from "../../public/js/stats/hardcover_library.js";
import { candidateKey } from "../../public/js/stats/recommend.js";
import { genreMoodStats, moodsOf, pageHistogram, popularityTaste, seriesProgress, strictVsOthers } from "../../public/js/stats/shelf_stats.js";
import { FEATURES, featureVector, inSeries, popularity, setReadersLookup, usable, useNewTags } from "../../public/js/stats/dna.js";

const dna = (weight = 3, tags = []) => ({ known: true, axes: [weight, 3, 3, 3, 3, 3, 3, 3], tags });

const index = (key) => FEATURES.findIndex(([k]) => k === key);

test("Hardcover library: matching by ISBN, edition title and original title", () => {
  const books = [
    makeBook({ id: "1", title: "Ein wenig Leben", author: "Hanya Yanagihara", isbn: "9783446254718" }),
    makeBook({ id: "2", title: "Die drei Musketiere", author: "Alexandre Dumas" }),
    makeBook({ id: "3", title: "Mittagsstunde", author: "Dörte Hansen" }),
    makeBook({ id: "4", title: "Unbekannt", author: "Niemand" }),
  ];
  const library = [
    { id: 10, title: "A Little Life", edition: "Ein wenig Leben", isbn: "9783446254718", author: "Hanya Yanagihara" },
    { id: 11, title: "The Three Musketeers", edition: "", isbn: "", author: "Alexandre Dumas" },
    { id: 12, title: "Mittagsstunde", edition: "Mittagsstunde", isbn: "", author: "Dörte Hansen" },
  ];
  const result = matchLibrary(books, library, (b) => (b.id === "2" ? "The Three Musketeers" : ""));
  assert.equal(result[candidateKey("Ein wenig Leben", "Hanya Yanagihara")].id, 10);
  assert.equal(result[candidateKey("Die drei Musketiere", "Alexandre Dumas")].id, 11);
  assert.equal(result[candidateKey("Mittagsstunde", "Dörte Hansen")].id, 12);
  assert.equal(Object.keys(result).length, 3);
});

test("Hardcover moods: weighted by popularity and number of moods, at most half", () => {
  assert.equal(moodKey("Light-hearted"), "lighthearted");
  assert.equal(communityShare(null), 0);
  assert.equal(communityShare({ readers: 5000, moods: [] }), 0);
  const few = communityShare({ readers: 20, moods: ["dark"] });
  const many = communityShare({ readers: 20000, moods: ["dark", "sad", "reflective"] });
  assert.ok(few < 0.05, "kaum bekannt, eine Stimmung: KI bleibt fast allein");
  assert.ok(many > 0.45 && many <= MAX_SHARE);
  const mixed = blendDna({ known: true, axes: [3, 3, 3, 3, 4, 3, 3, 3], tags: [] }, { readers: 20000, moods: ["Dark", "Reflective", "Mysterious"] });
  assert.ok(mixed.axes[4] < 4, "düster zieht Wärme runter");
  assert.ok(mixed.axes[1] < 3, "nachdenklich zieht das Tempo runter");
  assert.ok(mixed.tags.includes("geheimnisvoll") && mixed.tags.includes("nachdenklich"));
  const unknown = { known: false, axes: [], tags: [] };
  assert.equal(blendDna(unknown, { readers: 20000, moods: ["dark"] }), unknown);
  const { dna: all, mixed: count } = blendAll({ a: dna(), b: dna() }, (id) => (id === "a" ? { readers: 9000, moods: ["funny", "hopeful", "lighthearted"] } : null));
  assert.equal(count, 1);
  assert.ok(all.a.axes[5] > 3, "witzig");
  assert.deepEqual(all.b, dna());
});

test("popularity from Hardcover reader counts: pool books directly, own books through the lookup", () => {
  assert.ok(popularity({ hc: { readers: 50000 } }) > 0.9);
  assert.ok(popularity({ hc: { readers: 30 } }) < -0.9);
  assert.equal(popularity({}), 0);
  setReadersLookup((b) => (b.title === "Bekannt" ? 20000 : null));
  assert.ok(popularity({ title: "Bekannt" }) > 0.5);
  assert.equal(popularity({ title: "Unbekannt" }), 0);
  setReadersLookup(null);
});
