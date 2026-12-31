// Highlights: short sentences as in Apple Health ("Du hast diesen Monat mehr gelesen als im Schnitt").
// Only calculations over the read books already there, no new data.
// Every highlight: { title, text, value, unit, decimals, bars } – bars (optional) are two bars to compare:
// [{ label, value, strong }] (strong = the strong bar, e.g. "dieser Monat").
//
// about: the same without "du", for the profile page (with aboutTitle where the title says "dein"). Only the nice and
// personal ones have it, so personal() leaves the others out.
//
// Everyone reads differently, so there are many candidates, and each says how much it stands out in YOUR books
// (score: 1 = just worth mentioning, 2 = twice that far from your usual). "Dieser Monat" always comes first, then the
// SHOWN strongest. A candidate without enough data, or where nothing stands out, is not shown.

import { isRead } from "../data/books.js";
import { MONTHS_LONG, addDays, daysBetween, monthOf, weekday, yearOf } from "../data/dates.js";
import { TAG_NAMES, usable } from "./dna.js";
import { formatOf } from "./formats.js";
import { mean, median } from "./common.js";

export const SHOWN = 5;
const FEWEST = 2;   // so few striking ones: the strongest month and the pages per book fill up
const monthKey = (date) => date.slice(0, 7);
const monthName = (key) => `${MONTHS_LONG[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const round1 = (x) => Math.round(x * 10) / 10;
const booksWord = (n) => (n === 1 ? "Buch" : "Bücher");
const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

// books: read books (already filtered), now: today's date "YYYY-MM-DD".
// If the chosen period ends before today (e.g. 2025), now is the end of the period and
// thisMonth false: then there is no "Dieser Monat".
// dna: { book id: book DNA }, formats: settings.formats, nameOf(book): the title to show
export function highlights(books, now, { thisMonth = true, dna = {}, formats = {}, nameOf = (b) => b.title } = {}) {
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
  const done = keys.filter((k) => k < current);   // finished months
  const result = [];
  const found = [];   // the candidates that stand out, with score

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
  const usual = mean(keys.map((k) => get(k).books));
  found.push({ score: usual ? get(best).books / usual / 1.8 : 0, title: "Stärkster Monat", text: `Am meisten hast du im ${monthName(best)} gelesen.`, about: `Am meisten gelesen im ${monthName(best)}.`,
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
    found.push({ score: Math.abs(change) / 0.15, title: "Seiten pro Buch", text, value: Math.round(r), unit: "Seiten",
      bars: [{ label: "davor", value: Math.round(a) }, { label: "letzte 3 Monate", value: Math.round(r), strong: true }] });
  }
  const ctx = { dated, now, thisMonth, dna, formats, nameOf, perMonth, done, get };
  for (const candidate of CANDIDATES) {
    const h = candidate(ctx);
    if (h && h.score >= 1) found.push(h);
  }
  found.sort((x, y) => y.score - x.score);
  const striking = found.filter((h) => h.score >= 1);
  const list = striking.length >= FEWEST ? striking.slice(0, SHOWN) : found.slice(0, FEWEST);
  return [...result, ...list].map(({ score, ...h }) => h);
}

// The strongest ones for the profile page, worded for anyone: [{ title, text, value, unit, decimals }]
export function personal(books, now, options = {}, count = 2) {
  return highlights(books, now, { ...options, thisMonth: true }).filter((h) => h.about).slice(0, count)
    .map(({ title, aboutTitle, about, value, unit, decimals }) => ({ title: aboutTitle || title, text: about, value, unit: unit.replace("deiner Bücher", "der Bücher"), decimals }));
}

const RECENT_DAYS = 183;   // "das letzte halbe Jahr" for ratings and genres
const split = (list, now, days = RECENT_DAYS) => {
  const from = addDays(now, -days);
  return [list.filter((b) => b.dateRead > from), list.filter((b) => b.dateRead <= from)];
};

const CANDIDATES = [
  // this year against last year up to the same day
  function lastYear({ dated, now, thisMonth }) {
    if (!thisMonth) return null;
    const count = (year) => dated.filter((b) => yearOf(b.dateRead) === year && b.dateRead.slice(5) <= now.slice(5)).length;
    const year = yearOf(now);
    const [then, today] = [count(year - 1), count(year)];
    if (then < 5 || today < 5 || Math.abs(today - then) < 3) return null;
    const share = Math.abs(today - then) / then;
    return { score: share / 0.25, title: "Gegen das Vorjahr", value: today, unit: "Bücher",
      text: `Du hast ${Math.abs(today - then)} Bücher ${today > then ? "mehr" : "weniger"} gelesen als letztes Jahr um diese Zeit.`,
      about: today > then ? `${today - then} Bücher mehr als letztes Jahr um diese Zeit.` : "",
      bars: [{ label: String(year - 1), value: then }, { label: String(year), value: today, strong: true }] };
  },
  // the author you read most
  function author({ dated }) {
    const count = new Map();
    for (const b of dated) if (b.author) count.set(b.author, (count.get(b.author) || 0) + 1);
    const top = [...count].sort((a, b) => b[1] - a[1]);
    if (!top.length || top[0][1] < 4 || (top[1] && top[1][1] === top[0][1])) return null;
    const second = top[1] ? top[1][1] : 1;
    return { score: 0.6 + top[0][1] / (second * 2.5) + top[0][1] / dated.length, title: "Treueste Leseliebe", value: top[0][1], unit: "Bücher",
      text: `Von niemandem hast du mehr gelesen als von ${top[0][0]}.`, about: `Am häufigsten gelesen: ${top[0][0]}.` };
  },
  // the thickest book, far above your usual
  function thickest({ dated, nameOf }) {
    const pages = dated.filter((b) => b.pages);
    if (pages.length < 10) return null;
    const usual = median(pages.map((b) => b.pages));
    const book = pages.reduce((a, b) => (b.pages > a.pages ? b : a));
    return { score: book.pages / usual / 2.2, title: "Dickster Brocken", value: book.pages, unit: "Seiten", text: `${nameOf(book)} war dein dickstes Buch.`, about: `Das dickste Buch: ${nameOf(book)}.`,
      bars: [{ label: "sonst meist", value: Math.round(usual) }, { label: "dieses Buch", value: book.pages, strong: true }] };
  },
  // read faster than any other: only with a real start date
  function fastest({ dated, nameOf }) {
    const paced = dated.filter((b) => b.dateStarted && b.pages >= 150 && b.dateStarted <= b.dateRead)
      .map((b) => ({ b, perDay: b.pages / (daysBetween(b.dateStarted, b.dateRead) + 1) }));
    if (paced.length < 8) return null;
    const usual = median(paced.map((x) => x.perDay));
    const top = paced.reduce((a, b) => (b.perDay > a.perDay ? b : a));
    return { score: top.perDay / usual / 3.5, title: "Verschlungen", value: Math.round(top.perDay), unit: "Seiten am Tag", text: `So schnell wie ${nameOf(top.b)} hast du sonst nichts gelesen.`, about: `So schnell gelesen: ${nameOf(top.b)}.`,
      bars: [{ label: "sonst meist", value: Math.round(usual) }, { label: "dieses Buch", value: Math.round(top.perDay), strong: true }] };
  },
  // stars lately against before
  function ratings({ dated, now }) {
    const [recent, before] = split(dated.filter((b) => b.rating), now);
    if (recent.length < 6 || before.length < 10) return null;
    const [r, b] = [mean(recent.map((x) => x.rating)), mean(before.map((x) => x.rating))];
    return { score: Math.abs(r - b) / 0.25, title: r > b ? "Gute Phase" : "Strenge Phase", value: r, decimals: 1, unit: "Sterne im Schnitt",
      text: `Im letzten halben Jahr haben dir deine Bücher ${r > b ? "besser" : "weniger gut"} gefallen als davor.`, about: r > b ? "Im letzten halben Jahr gab es mehr Sterne als davor." : "",
      bars: [{ label: "davor", value: round1(b) }, { label: "letztes halbes Jahr", value: round1(r), strong: true }] };
  },
  // a genre or mood you read much more lately (book DNA)
  function genre({ dated, now, dna }) {
    const [recent, before] = split(dated.filter((b) => usable(dna[b.id])), now);
    if (recent.length < 6 || before.length < 10) return null;
    const share = (list, tag) => list.filter((b) => (dna[b.id].tags || []).includes(tag)).length / list.length;
    let best = null;
    for (const tag of Object.keys(TAG_NAMES)) {
      const [r, b] = [share(recent, tag), share(before, tag)];
      const p = (r * recent.length + b * before.length) / (recent.length + before.length);
      const z = (r - b) / (Math.sqrt(p * (1 - p) * (1 / recent.length + 1 / before.length)) || 1);
      if (r >= 0.25 && (!best || z > best.z)) best = { tag, z, r, b };
    }
    return best && { score: best.z / 2, title: "Gerade dein Ding", value: Math.round(100 * best.r), unit: "% deiner Bücher", text: `Im letzten halben Jahr liest du viel öfter ${TAG_NAMES[best.tag]}.`,
      aboutTitle: "Gerade beliebt", about: `Im letzten halben Jahr viel öfter ${TAG_NAMES[best.tag]}.`,
      bars: [{ label: "davor", value: Math.round(100 * best.b) }, { label: "letztes halbes Jahr", value: Math.round(100 * best.r), strong: true }] };
  },
  // months in a row with at least one finished book
  function everyMonth({ done, get, now, perMonth }) {
    let n = perMonth.has(monthKey(now)) ? 1 : 0;
    for (let i = done.length - 1; i >= 0 && get(done[i]).books; i -= 1) n += 1;
    return n < 6 ? null : { score: 0.8 + Math.min(n, 48) / 30, title: "Ohne Pause", value: n, unit: "Monate", text: "So viele Monate in Folge hast du mindestens ein Buch beendet.",
      about: "Monate in Folge mit mindestens einem Buch." };
  },
  // a weekday on which you finish clearly more books
  function finishDay({ dated }) {
    if (dated.length < 40) return null;
    const count = Array(7).fill(0);
    for (const b of dated) count[weekday(b.dateRead)] += 1;
    const day = count.indexOf(Math.max(...count));
    const z = (count[day] - dated.length / 7) / Math.sqrt((dated.length * 6) / 49);
    return { score: z / 2.5, title: "Dein Tag zum Fertigwerden", value: Math.round((100 * count[day]) / dated.length), unit: "% deiner Bücher",
      text: `Am ${WEEKDAYS[day]} beendest du die meisten Bücher.`,
      aboutTitle: "Tag zum Fertigwerden", about: `Am ${WEEKDAYS[day]} werden die meisten Bücher fertig.` };
  },
  // listening more or less than before
  function audio({ dated, now, formats }) {
    const [recent, before] = split(dated.filter((b) => ["book", "audio"].includes(formatOf(b, formats))), now);
    if (recent.length < 6 || before.length < 10) return null;
    const share = (list) => list.filter((b) => formatOf(b, formats) === "audio").length / list.length;
    const [r, b] = [share(recent), share(before)];
    return { score: Math.abs(r - b) / 0.15, title: "Hören oder lesen", value: Math.round(100 * r), unit: "% Hörbücher", text: `Im letzten halben Jahr hast du ${r > b ? "mehr" : "weniger"} gehört als davor.`,
      bars: [{ label: "davor", value: Math.round(100 * b) }, { label: "letztes halbes Jahr", value: Math.round(100 * r), strong: true }] };
  },
  // the oldest book, when it is really old
  function oldest({ dated, now, nameOf }) {
    const known = dated.filter((b) => b.year);
    if (known.length < 10) return null;
    const book = known.reduce((a, b) => (b.year < a.year ? b : a));
    const age = yearOf(now) - book.year;
    const usual = median(known.map((b) => yearOf(now) - b.year));
    return age < 100 ? null : { score: Math.min(2.5, 0.8 + age / 400) * (usual > 60 ? 0.6 : 1), title: "Weiteste Zeitreise", value: age, unit: "Jahre alt", text: `${nameOf(book)} ist dein ältestes Buch.` };
  },
];
