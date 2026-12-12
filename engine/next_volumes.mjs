// The next volume of your series, as a candidate for "Reihe weiterlesen".
//
// The lane could only suggest later volumes that happened to be in the pool or the stock (prize winners, a
// friend's book), so most series you are reading were missing. The series view (stats/shelf_stats.js
// seriesProgress) already knows which volume comes next and its title (series_volumes, asked once per series).
// From that, every series you have read a volume of gets its next volume as a candidate. Whether it is
// suggested is decided by Python as for every later volume (engine/python/lanes.py series_continue): only when
// you liked the volume before and read it in the last half year, or the new volume is recent.

import { seriesProgress } from "../public/js/stats/shelf_stats.js";
import { seriesOf } from "../public/js/stats/series.js";
import { candidateKey } from "../public/js/stats/recommend.js";
import { READ } from "../public/js/data/books.js";

// Names that bundle an author's books without an order of volumes ("Reidverse", "Cosmere", "Discworld Universe")
const UMBRELLA = /(verse|universe|universum|kosmos|cosmos|world of|welt von|chronological)/i;

// books: one profile's books (prepared); dnaById: book DNA by book id; sizes: { sizeKey: { total, finished, titles } }
// sizeOf(name, author) → size or null. → [{ key, title, author, series_name, series_number }]
export function nextVolumes(books, dnaById, today, sizeOf) {
  const out = [];
  for (const s of seriesProgress(books, dnaById, today, sizeOf)) {
    if (!s.next || s.status === "fertig gelesen" || !s.total || s.wished.includes(s.next)
      || UMBRELLA.test(`${s.name} ${s.sizeName || ""}`)) continue;
    const title = s.titleOf(s.next);
    if (!title) continue;
    // the series name of your last read volume: Python finds the volume before by this name (_previous_volume)
    const last = s.volumes.filter((v) => v.state === READ && v.n).sort((a, b) => b.n - a.n)[0];
    const lastSeries = last ? seriesOf(last.book, dnaById[last.book.id]) : null;
    if (!lastSeries || !lastSeries.name) continue;
    const author = last.book.author || s.author;
    // from: the last read volume. Its series name is set again once the book DNA is known (engine/compute.mjs
    // nextVolumeCandidates), so it is exactly the name Python gives that book (python_input.mjs seriesFields)
    out.push({ key: candidateKey(title, author), title, author, series_name: lastSeries.name, series_number: s.next, from: last.book });
  }
  return out;
}
