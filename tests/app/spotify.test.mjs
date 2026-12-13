// Audiobook progress from Spotify playlists (stats/spotify_progress.js)
import assert from "node:assert/strict";
import { test } from "node:test";
import { setSeriesLookup } from "../../public/js/stats/series.js";
import { bookTitleOf, explainMatch, fits, isAudiobook, spotifyAlbumOf, shelflessBooks, matchBook, mergeProgress, mergeSpotify, percentOf, spotifyEntries, updateBest } from "../../public/js/stats/spotify_progress.js";

const MIN = 60_000;

test("fits: all title words in the name, author among the artists", () => {
  assert.ok(fits("Die Mitternachtsbibliothek", "Matt Haig", "Die Mitternachtsbibliothek (ungekürzt)", ["Matt Haig", "Sprecherin"]));
  assert.ok(!fits("Die Mitternachtsbibliothek", "Matt Haig", "Die Mitternachtsbibliothek", ["Jemand Anderes"]));
  assert.ok(fits("Die Mitternachtsbibliothek", "Matt Haig", "Mitternachtsbibliothek", null), "without artists only the title");
  assert.ok(!fits("Kinder", "X Y", "Kinderlieder", null), "whole words only");
});

test("matchBook: books you are reading first, then Will ich lesen; narrator-only albums only for longer titles you are reading", () => {
  const books = [
    { title: "Momo", author: "Michael Ende", shelf: "to-read" },
    { title: "Der Schwarm", author: "Frank Schätzing", shelf: "currently-reading" },
    { title: "Momo", author: "Michael Ende", shelf: "read" },
    { title: "Die unendliche Geschichte", author: "Michael Ende", shelf: "currently-reading" },
  ];
  assert.equal(matchBook({ name: "Hörbuch", albums: [{ name: "Der Schwarm – Teil 1", artists: ["Frank Schätzing"] }] }, books), "derschwarm");
  assert.equal(matchBook({ name: "Momo", albums: [{ name: "Momo", artists: ["Michael Ende"] }] }, books), "momo");
  // artist is only the narrator
  assert.equal(matchBook({ name: "Die unendliche Geschichte", albums: [{ name: "Die unendliche Geschichte", artists: ["Gert Westphal"] }] }, books), "dieunendlichegeschichte");
  assert.equal(matchBook({ name: "Momo", albums: [{ name: "Momo", artists: ["Sprecher"] }] }, books), "", "one-word title of a book you are not reading: no");
  assert.equal(matchBook({ name: "Lieblingssongs", albums: [{ name: "Abbey Road", artists: ["The Beatles"] }] }, books), "");
});

test("percent from full length and rest; entries only when the value rises, plus the last day", () => {
  assert.equal(percentOf(100 * MIN, 25 * MIN), 75);
  assert.equal(percentOf(0, 5), null);
  const playlist = { id: "p1", book_key: "derschwarm", albums: [{ id: "a", ms: 60 * MIN }, { id: "b", ms: 40 * MIN }],
    history: [["2026-12-01", 100 * MIN], ["2026-12-02", 90 * MIN], ["2026-12-03", 90 * MIN], ["2026-12-04", 90 * MIN], ["2026-12-05", 50 * MIN], ["2026-12-06", 50 * MIN]] };
  assert.deepEqual(spotifyEntries([playlist]), { derschwarm: [
    ["2026-12-02", 10, "percent", "spotify"], ["2026-12-05", 50, "percent", "spotify"], ["2026-12-06", 50, "percent", "spotify"]] });
  // your choice in the settings wins: another book, or no book
  assert.deepEqual(Object.keys(spotifyEntries([playlist], { p1: "momo" })), ["momo"]);
  assert.deepEqual(spotifyEntries([playlist], { p1: "" }), {});
});

test("the percentage only rises and is saved: lower values, a deleted playlist, another book", () => {
  const playlist = { id: "p1", book_key: "derschwarm", albums: [{ id: "a", ms: 100 * MIN }],
    history: [["2026-12-01", 60 * MIN], ["2026-12-02", 40 * MIN], ["2026-12-03", 70 * MIN], ["2026-12-04", 30 * MIN]] };
  // 40 % → 60 % → (30 % stays 60 %) → 70 %
  assert.deepEqual(spotifyEntries([playlist]).derschwarm.map(([d, pct]) => [d, pct]),
    [["2026-12-01", 40], ["2026-12-02", 60], ["2026-12-04", 70]]);
  const best = updateBest([playlist], {}, {});
  assert.deepEqual(best, { p1: { key: "derschwarm", day: "2026-12-04", pct: 70 } });
  assert.equal(updateBest([playlist], {}, best), null, "nothing new");
  // chapters added again: the saved 70 % stays the newest value
  const longer = { ...playlist, history: [["2026-12-05", 80 * MIN]] };
  assert.deepEqual(spotifyEntries([longer], {}, best).derschwarm.map(([d, pct]) => [d, pct]), [["2026-12-04", 70], ["2026-12-05", 70]]);
  // playlist deleted after listening: the saved value is still there
  assert.deepEqual(spotifyEntries([], {}, best), { derschwarm: [["2026-12-04", 70, "percent", "spotify"]] });
  // matched to another book by hand: starts again, the old value does not move along
  assert.deepEqual(updateBest([playlist], { p1: "momo" }, best).p1.key, "momo");
  assert.deepEqual(updateBest([playlist], { p1: "" }, best), {});
});

test("Spotify takes over only when higher than your last entry, also on the same day", () => {
  const own = { momo: [["2026-12-02", 40, "percent"], ["2026-12-04", 100, "page"]] };   // 100 of 200 pages = 50 %
  const sp = (day, pct) => [day, pct, "percent", "spotify"];
  const merged = mergeSpotify(own, { momo: [sp("2026-12-01", 10), sp("2026-12-02", 45), sp("2026-12-03", 42), sp("2026-12-04", 48), sp("2026-12-05", 60)] }, () => 200);
  assert.deepEqual(merged.momo, [sp("2026-12-01", 10), sp("2026-12-02", 45), ["2026-12-04", 100, "page"], sp("2026-12-05", 60)]);
  // no page count: your page entry wins on its day, Spotify after it
  const noPages = mergeSpotify(own, { momo: [sp("2026-12-04", 90), sp("2026-12-05", 20)] });
  assert.deepEqual(noPages.momo.slice(-2), [["2026-12-04", 100, "page"], sp("2026-12-05", 20)]);
});

test("merge: your own entry wins on the same day, sorted by day", () => {
  const own = { derschwarm: [["2026-12-05", 60, "percent"]], momo: [["2026-12-01", 20, "page"]] };
  const extra = { derschwarm: [["2026-12-02", 10, "percent", "spotify"], ["2026-12-05", 50, "percent", "spotify"]] };
  const merged = mergeProgress(own, extra);
  assert.deepEqual(merged.derschwarm, [["2026-12-02", 10, "percent", "spotify"], ["2026-12-05", 60, "percent"]]);
  assert.deepEqual(merged.momo, own.momo);
  assert.equal(mergeProgress(own, {}), own);
});

test("the title after the colon of a playlist counts (Narnia Band 06: Der silberne Sessel)", () => {
  const books = [{ title: "Der silberne Sessel (Die Chroniken von Narnia, #6)", author: "C.S. Lewis", shelf: "currently-reading" },
    { title: "Die Chroniken von Narnia", author: "C.S. Lewis", shelf: "read" }];
  assert.equal(matchBook({ name: "Die Chroniken von Narnia Band 06: Der silberne Sessel", albums: [] }, books), "dersilbernesessel");
});

test("whole title inside the name counts for books you read or want to read; the report says why not", () => {
  const books = [{ title: "Die Säulen der Erde", author: "Ken Follett", shelf: "to-read" },
    { title: "Mansfield Park", author: "Jane Austen", shelf: "read" }];
  assert.deepEqual(explainMatch({ name: "Die Säulen der Erde (Ungekürzt)", albums: [{ name: "x", artists: ["Tommi Piper"] }] }, books).rule, "ganzer Titel im Namen");
  assert.equal(matchBook({ name: "Mansfield Park", albums: [{ name: "Mansfield Park", artists: ["Jane Austen"] }] }, books), "mansfieldpark");
  const no = explainMatch({ name: "Die hohen Berge Portugals", albums: [{ name: "Die hohen Berge Portugals", artists: ["Yann Martel"] }] }, books);
  assert.equal(no.key, "");
  assert.match(no.reason, /kein Buch/);
});

test("book title for Merken from a playlist or album name", () => {
  assert.equal(bookTitleOf("Der Räuber Hotzenplotz 1: Der Räuber Hotzenplotz"), "Der Räuber Hotzenplotz");
  assert.equal(bookTitleOf("Die Säulen der Erde (Ungekürzt)"), "Die Säulen der Erde");
  assert.equal(bookTitleOf("Die Chroniken von Narnia Band 06: Der silberne Sessel"), "Der silberne Sessel");
  assert.equal(bookTitleOf("The things we leave unfinished [Eine Familie. Zwei Geschichten. (Ungekürzte Lesung)]"), "The things we leave unfinished");
});

test("isAudiobook: few albums, one with many tracks; music and old rows without a track count are not", () => {
  assert.ok(isAudiobook([{ name: "Momo", tracks: 48 }]));
  assert.ok(isAudiobook([{ tracks: 12 }, { tracks: 60 }]), "a book in two parts");
  assert.ok(!isAudiobook([{ name: "Abbey Road", tracks: 17 }]), "a music album");
  assert.ok(!isAudiobook([{ tracks: 40 }, { tracks: 40 }, { tracks: 40 }, { tracks: 40 }]), "4 albums = music");
  assert.ok(!isAudiobook([{ name: "Momo" }]), "stored before 4.13.3: no count yet");
  assert.ok(!isAudiobook([]));
});

test("isAudiobook: few long chapters or a name that says audiobook count too, a radio play does not", () => {
  assert.ok(isAudiobook([{ name: "Slaughterhouse 5", tracks: 6, trackMs: 55 * MIN }]), "6 chapters of almost an hour");
  assert.ok(isAudiobook([{ name: "Der Teezauberer (Audiobook)", tracks: 16 }]), "the name says it, stored without lengths");
  assert.ok(isAudiobook([{ name: "Zum Leuchtturm [Erzählbuch, Band 1 (Ungekürzt)]", tracks: 28 }]));
  assert.ok(!isAudiobook([{ name: "Abbey Road", tracks: 17, trackMs: 3 * MIN }]), "songs are short");
  assert.ok(!isAudiobook([{ name: "Momo (Hörspiel)", tracks: 40, trackMs: 4 * MIN }]), "a radio play is not the book");
});

test("shelflessBooks: audiobooks that are no book of yours yet, not music, not your choice \"kein Hörbuch\"", () => {
  const album = (name, tracks, artists = ["Ken Follett"]) => ({ name, tracks, artists, ms: 60 * MIN });
  const playlists = [
    { id: "a", name: "Die Säulen der Erde (Ungekürzt)", book_key: "diesäulendererde", albums: [album("Die Säulen der Erde", 80)], history: [["2026-12-08", 15 * MIN]] },
    { id: "b", name: "Momo", book_key: "momo", albums: [album("Momo", 40, ["Michael Ende"])], history: [] },
    { id: "c", name: "Lieblingssongs", book_key: "", albums: [album("Abbey Road", 17, ["The Beatles"])], history: [] },
    { id: "d", name: "Mansfield Park", book_key: "mansfieldpark", albums: [album("Mansfield Park", 60, ["Jane Austen"])], history: [] },
  ];
  const books = [{ title: "Momo", author: "Michael Ende", shelf: "to-read" }];
  assert.deepEqual(shelflessBooks(playlists, { d: "" }, books),
    [{ title: "Die Säulen der Erde", author: "Ken Follett", playlist: "Die Säulen der Erde (Ungekürzt)", playlistId: "a", pct: 75 }]);
});

test("spotifyAlbumOf: the album in the chosen language, any language without a choice", () => {
  const de = { name: "Stolz und Vorurteil (Ungekürzt)", link: "https://open.spotify.com/album/1" };
  const b = { spotify: de, spotify_lang: { de, en: null } };
  assert.equal(spotifyAlbumOf(b, ""), de);
  assert.equal(spotifyAlbumOf(b, "de"), de);
  assert.equal(spotifyAlbumOf(b, "en"), null, "no English audiobook");
  assert.equal(spotifyAlbumOf({ spotify: de }, "en"), de, "computed before 4.17.1: no languages yet");
  assert.equal(spotifyAlbumOf({ spotify: null }, ""), null);
});

test("match: another translation of a series volume by series + volume number, or by the original title", () => {
  const book = { title: "Die letzte Schlacht", author: "C. S. Lewis", shelf: "to-read" };
  const other = { title: "Der silberne Sessel", author: "C. S. Lewis", shelf: "to-read" };
  const albums = [{ name: "Die Chroniken von Narnia Band 07: Der letzte Kampf", artists: ["Sprecher"], ms: 1 }];
  const playlist = { name: "Die Chroniken von Narnia Band 07: Der letzte Kampf", albums };
  setSeriesLookup((b) => ({ "Die letzte Schlacht": { name: "The Chronicles of Narnia", n: 7, original: "The Last Battle" },
    "Der silberne Sessel": { name: "The Chronicles of Narnia", n: 6, original: "The Silver Chair" } })[b.title] || null);
  try {
    const found = explainMatch(playlist, [other, book]);
    assert.equal(found.book, book);
    assert.equal(found.rule, "Reihe und Band");
    assert.equal(explainMatch({ name: "Die Chroniken von Narnia Band 05", albums: [] }, [book]).key, "", "other volume");
    assert.equal(explainMatch({ name: "Harry Potter Band 7", albums: [] }, [book]).key, "", "other series");
    assert.equal(explainMatch(playlist, [{ ...book, shelf: "read" }]).key, "", "read books not by series");
    const english = explainMatch({ name: "The Last Battle (Unabridged)", albums: [{ name: "The Last Battle", artists: ["C.S. Lewis"] }] }, [book]);
    assert.equal(english.rule, "Originaltitel");
  } finally {
    setSeriesLookup(null);
  }
});
