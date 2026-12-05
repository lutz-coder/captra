// Highlights: short sentences as in Apple Health ("Du hast diesen Monat mehr gelesen als im Schnitt").
// Only calculations over the read books already there, no new data.
// Every highlight: { title, text, value, unit, bars } – bars (optional) are two bars to compare:
// [{ label, value, strong }] (strong = the strong bar, e.g. "dieser Monat").

import { isRead } from "../data/books.js";
import { MONTHS_LONG, monthOf, yearOf } from "../data/dates.js";

const monthKey = (date) => date.slice(0, 7);
const monthName = (key) => `${MONTHS_LONG[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const round1 = (x) => Math.round(x * 10) / 10;

// books: read books (already filtered), now: today's date "YYYY-MM-DD".
// If the chosen period ends before today (e.g. 2025), now is the end of the period and
// thisMonth false: then there is no "Dieser Monat".
export function highlights(books, now, { thisMonth = true } = {}) {
  const dated = books.filter((b) => isRead(b) && b.dateRead);
  if (dated.length < 3) return [];
  const perMonth = new Map();
  for (const b of dated) {
    const key = monthKey(b.dateRead);
    const m = perMonth.get(key) || { books: 0, pages: 0 };
    m.books += 1;
    m.pages += b.pages || 0;
    perMonth.set(key, m);
  }
  // all months from the first to the last (empty ones count as 0)
  const keys = [];
  const first = [...perMonth.keys()].sort()[0];
  const current = monthKey(now);
  const lastKey = [...perMonth.keys()].sort().pop();
  const end = lastKey > current ? lastKey : current;
  for (let y = yearOf(first), m = monthOf(first); `${y}-${String(m).padStart(2, "0")}` <= end; m === 12 ? (y++, m = 1) : m++) {
    keys.push(`${y}-${String(m).padStart(2, "0")}`);
  }
  const get = (key) => perMonth.get(key) || { books: 0, pages: 0 };
  const done = keys.filter((k) => k < current);   // abgeschlossene Monate
  const result = [];

  // 1) this month against your average (only if there are finished months and the period reaches today)
  if (thisMonth && done.length >= 2 && keys.includes(current)) {
    const avg = done.reduce((a, k) => a + get(k).books, 0) / done.length;
    const day = Number(now.slice(8, 10));
    const length = new Date(Date.UTC(yearOf(now), monthOf(now), 0)).getUTCDate();
    const sofar = get(current).books;
    const expected = avg * (day / length);   // this much would be "normal" until today
    const diff = sofar - expected;
    const text = Math.abs(diff) < 1
      ? `Im ${MONTHS_LONG[monthOf(now) - 1]} liegst du genau in deinem Schnitt.`
      : `Im ${MONTHS_LONG[monthOf(now) - 1]} hast du bis heute ${diff > 0 ? "mehr" : "weniger"} gelesen als sonst bis zu diesem Tag (etwa ${Math.round(expected)}).`;
    result.push({ title: "Dieser Monat", text, value: sofar, unit: sofar === 1 ? "Buch" : "Bücher",
      bars: [{ label: "Schnitt bis heute", value: round1(expected) }, { label: "dieser Monat", value: sofar, strong: true }] });
  }

  // 2) your strongest month
  const best = keys.reduce((a, k) => (get(k).books > get(a).books ? k : a), keys[0]);
  result.push({ title: "Stärkster Monat", text: `Am meisten hast du im ${monthName(best)} gelesen.`,
    value: get(best).books, unit: get(best).books === 1 ? "Buch" : "Bücher" });

  // 3) thicker or thinner: the last 3 finished months against all before (pages per book)
  const recent = done.slice(-3);
  const before = done.slice(0, -3);
  const perBook = (list) => {
    const n = list.reduce((a, k) => a + get(k).books, 0);
    return n ? list.reduce((a, k) => a + get(k).pages, 0) / n : 0;
  };
  const a = perBook(before), r = perBook(recent);
  if (before.length >= 3 && a > 0 && r > 0) {
    const change = (r - a) / a;
    const text = Math.abs(change) < 0.1
      ? "Deine Bücher sind zuletzt etwa so dick wie sonst."
      : `Deine Bücher waren in den letzten 3 Monaten ${change > 0 ? "dicker" : "dünner"} als davor.`;
    result.push({ title: "Seiten pro Buch", text, value: Math.round(r), unit: "Seiten",
      bars: [{ label: "davor", value: Math.round(a) }, { label: "letzte 3 Monate", value: Math.round(r), strong: true }] });
  }
  return result;
}
