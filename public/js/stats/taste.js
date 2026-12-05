// Taste model for the suggestions.
//
// The idea in three steps, deliberately without a black box:
//
// 1. Enjoyment value per read book (enjoyment): how much did you like the book?
//    Based on your stars, compared with your own average (a 4 is worth less from
//    someone who almost always gives 5). Plus signals you never give consciously
//    but that reveal a lot:
//      - read faster than usual (pages per day compared with your usual): rather good
//      - long break in the middle of the book (from the progress in the data copy): rather bad
//      - reread: good
//      - dropped: clearly bad
//      - your review sounds more enthusiastic or more critical than the stars (the AI reads it,
//        norms.tones comes from ui/review_tone.js): TONE_STEP per level, at most two levels
//
// 2. Weights (fitTaste): which features of the book DNA go together with your enjoyment?
//    A linear regression with "ridge" (weights are pulled gently towards 0, so a
//    single book with a rare tag does not get a big weight right away).
//    Result: one number per feature, e.g. "Humor +0.3" means: funnier books please you
//    better on average. That is exactly what the page shows as your reading profile.
//    Newer books count more (rowWeight): a book from HALF_LIFE_YEARS years ago half as
//    much as one from today, but very old ones never less than MIN_WEIGHT. Taste changes.
//
// 3. Look-back test (backtest): the model learns only from your older books and must predict the
//    newest. That shows honestly whether it can do more than guess.

import { DNF, READ } from "../data/books.js";
import { daysBetween } from "../data/dates.js";
import { FEATURES, axisValue, featureVector, usable } from "./dna.js";
import { formatOf } from "./formats.js";
import { mean, median } from "./common.js";

const RIDGE = 4;          // how strongly the weights are pulled towards 0
const DNF_VALUE = -2;     // abgebrochen
export const HALF_LIFE_YEARS = 3;   // this long until a book counts only half
const MIN_WEIGHT = 0.2;
const UNDATED_WEIGHT = 0.5;   // read without a date
export const TONE_STEP = 0.2;   // this is what one level "review sounds different from the stars" counts

// How much a book counts in learning: newer ones more. today: "YYYY-MM-DD" (empty = all equal)
export function rowWeight(row, today) {
  // only the read date (not the date added). Without a read date = read earlier, counts half.
  const day = row.book.dateRead || "";
  if (!today) return 1;
  if (!day) return UNDATED_WEIGHT;
  const years = Math.max(0, daysBetween(day, today) / 365.25);
  return Math.max(MIN_WEIGHT, 0.5 ** (years / HALF_LIFE_YEARS));
}

const weightedMean = (values, weights) => {
  const total = weights.reduce((a, b) => a + b, 0);
  return total ? values.reduce((sum, v, i) => sum + v * weights[i], 0) / total : 0;
};

// ============================================================
// 1. Enjoyment value
// ============================================================

// Your usual values, once for all books: mean stars, spread, pages per day
export function readerNorms(books, formats = {}) {
  const ratings = books.filter((b) => b.shelf === READ && b.rating).map((b) => b.rating);
  const avg = mean(ratings) || 3.5;
  const sd = ratings.length > 1 ? Math.sqrt(mean(ratings.map((r) => (r - avg) ** 2))) || 1 : 1;
  const paces = books.map((b) => pace(b, formats)).filter(Boolean);
  return { avg, sd: Math.max(0.5, sd), pace: median(paces) || null };
}

// Pages per day for printed books with start and end (audiobooks do not count, they run differently)
function pace(book, formats) {
  if (book.shelf !== READ || !book.pages || !book.dateStarted || !book.dateRead) return null;
  if (formatOf(book, formats) === "audio") return null;
  const days = daysBetween(book.dateStarted, book.dateRead) + 1;
  if (days < 1 || days > 365) return null;
  return book.pages / days;
}

// Longest reading break in days (from the progress), and its share of the whole reading time
function longestPause(book) {
  if (!book.dateStarted || !book.dateRead || !book.progress || book.progress.length < 2) return null;
  const days = [book.dateStarted, ...book.progress.map(([d]) => d), book.dateRead].filter((d) => d >= book.dateStarted && d <= book.dateRead).sort();
  let gap = 0;
  for (let i = 1; i < days.length; i++) gap = Math.max(gap, daysBetween(days[i - 1], days[i]));
  const total = daysBetween(book.dateStarted, book.dateRead) + 1;
  return { gap, share: gap / total };
}

// How fast do you usually read books this heavy? (Slow often comes from complexity.)
// Straight line through the points (log2 pages per day against the axis light ↔ heavy of the book DNA, -1 … 1).
// Returns { a, b } (expected: 2^(a + b·heaviness) pages per day) or null (too few books).
export function paceModel(books, dnaById, formats = {}) {
  const points = [];
  for (const book of books) {
    const p = pace(book, formats);
    const w = axisValue(dnaById[book.id], "weight");
    if (p && w) points.push([(w - 3) / 2, Math.log2(p)]);
  }
  if (points.length < 10) return null;
  const mx = mean(points.map(([x]) => x));
  const my = mean(points.map(([, y]) => y));
  const sxx = points.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
  const b = sxx ? points.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) / sxx : 0;
  return { a: my - b * mx, b };
}

// Enjoyment value of a book: { value, signals: [[text, contribution]] } or null (nothing known)
// value is mostly between -2 and 2, 0 = as good as your average.
// dna: for the pace compared with equally heavy books. norms.usePace === false: pace does not count.
export function enjoyment(book, norms, formats = {}, dna = null) {
  if (book.shelf === DNF) return { value: DNF_VALUE, signals: [["abgebrochen", DNF_VALUE]] };
  if (book.shelf !== READ || !book.rating) return null;
  const signals = [["deine Sterne", (book.rating - norms.avg) / norms.sd]];
  const p = norms.usePace === false ? null : pace(book, formats);
  const w = axisValue(dna, "weight");
  const expected = norms.paceModel && w ? 2 ** (norms.paceModel.a + norms.paceModel.b * ((w - 3) / 2)) : norms.pace;
  if (p && expected) {
    const ratio = Math.log2(p / expected);
    const than = norms.paceModel && w ? "als sonst bei so schweren Büchern" : "als sonst";
    if (Math.abs(ratio) >= 0.5) signals.push([`${ratio > 0 ? "schneller" : "langsamer"} gelesen ${than}`,
      0.25 * Math.max(-1.5, Math.min(1.5, ratio))]);
  }
  const pause = longestPause(book);
  if (pause && pause.gap >= 14 && pause.share >= 0.5) signals.push([`${pause.gap} Tage Pause mittendrin`, -0.3]);
  if (book.readCount > 1) signals.push(["wiedergelesen", 0.5]);
  // Does your review sound more enthusiastic or more critical than the stars? (-2 … 2, server/review_tone.js)
  const tone = norms.tones ? norms.tones[book.id] : 0;
  if (tone) signals.push([tone > 0 ? "Rezension klingt begeisterter als die Sterne" : "Rezension klingt kritischer als die Sterne", TONE_STEP * tone]);
  const value = signals.reduce((total, [, delta]) => total + delta, 0);
  return { value: Math.max(-3, Math.min(3, value)), signals };
}

// ============================================================
// 2. Gewichte
// ============================================================

// Solve the system A·x = b (Gauss with pivoting). A is small (about 30 × 30).
export function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let best = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[best][col])) best = r;
    [M[col], M[best]] = [M[best], M[col]];
    const pivot = M[col][col];
    if (Math.abs(pivot) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / pivot;
      if (f) for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[n] / row[i]));
}

// Training data: read/dropped books with a certain DNA and an enjoyment value
export function trainingRows(books, dnaById, norms, formats = {}) {
  if (norms.paceModel === undefined) norms.paceModel = paceModel(books, dnaById, formats);
  const rows = [];
  for (const book of books) {
    const dna = dnaById[book.id];
    if (!usable(dna)) continue;
    const joy = enjoyment(book, norms, formats, dna);
    if (!joy) continue;
    rows.push({ book, x: featureVector(dna, book), y: joy.value, joy, dna });   // dna (fixed groups, stats/estimate.js)
  }
  return rows;
}

// Ridge regression. Returns { weights, means, intercept, count } (null with too few books).
// options.today: newer books count more (rowWeight). Without today all count the same.
export function fitTaste(rows, { ridge = RIDGE, today = "" } = {}) {
  if (rows.length < 15) return null;
  const p = FEATURES.length;
  const w = rows.map((r) => rowWeight(r, today));
  const means = Array.from({ length: p }, (_, j) => weightedMean(rows.map((r) => r.x[j]), w));
  const intercept = weightedMean(rows.map((r) => r.y), w);
  const A = Array.from({ length: p }, () => new Array(p).fill(0));
  const b = new Array(p).fill(0);
  rows.forEach((r, k) => {
    const xc = r.x.map((v, j) => v - means[j]);
    const yc = r.y - intercept;
    for (let i = 0; i < p; i++) {
      if (!xc[i]) continue;
      b[i] += w[k] * xc[i] * yc;
      for (let j = 0; j < p; j++) A[i][j] += w[k] * xc[i] * xc[j];
    }
  });
  // Ridge relative to the weights, so it pulls as strongly as without weighting
  const scale = w.reduce((x, y) => x + y, 0) / rows.length;
  for (let i = 0; i < p; i++) A[i][i] += ridge * scale;
  return { weights: solve(A, b), means, intercept, count: rows.length, weighted: Boolean(today) };
}

// Prediction for a book: { value, parts: [[feature index, contribution]] } (biggest contributions first)
export function predict(model, x) {
  const parts = model.weights.map((w, j) => [j, w * (x[j] - model.means[j])]);
  const value = model.intercept + parts.reduce((t, [, v]) => t + v, 0);
  return { value, parts: parts.filter(([, v]) => Math.abs(v) > 0.01).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])) };
}

// Your reading profile for display: the strongest features up and down.
// Weight × typical spread of the feature, so axes and rare tags are comparable.
export function tasteProfile(model, rows, count = 6) {
  if (!model) return { likes: [], dislikes: [] };
  const items = model.weights.map((w, j) => {
    const sd = Math.sqrt(mean(rows.map((r) => (r.x[j] - model.means[j]) ** 2))) || 0;
    return { key: FEATURES[j][0], more: FEATURES[j][1], less: FEATURES[j][2], effect: w * sd, books: rows.filter((r) => r.x[j] > 0.5).length };
  }).filter((i) => Math.abs(i.effect) >= 0.03 && (i.key.startsWith("axis:") || i.key === "long" || i.books >= 3));
  const sorted = [...items].sort((a, b) => b.effect - a.effect);
  return {
    likes: sorted.filter((i) => i.effect > 0).slice(0, count),
    dislikes: sorted.filter((i) => i.effect < 0).reverse().slice(0, count),
  };
}

// ============================================================
// 3. Look-back test
// ============================================================

// Rank correlation (Spearman): 1 = order perfectly right, 0 = like chance
export function spearman(a, b) {
  const rank = (values) => {
    const order = values.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
    const ranks = new Array(values.length);
    for (let i = 0; i < order.length;) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      for (let k = i; k <= j; k++) ranks[order[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return ranks;
  };
  const ra = rank(a);
  const rb = rank(b);
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) ** 2;
    db += (rb[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

// Learn with the older 80 %, predict the newest 20 %.
// Returns: { tested, correlation, hits, picks, baseRate } or null
//   hits/picks: of the books the model ranks at the top (best third), how many you really liked
//   above average; baseRate: this many would be expected by chance.
export function backtest(rows) {
  const dated = rows.filter((r) => r.book.dateRead).sort((a, b) => (a.book.dateRead < b.book.dateRead ? -1 : 1));
  if (dated.length < 40) return null;
  const cut = Math.floor(dated.length * 0.8);
  const model = fitTaste(dated.slice(0, cut), { today: dated[cut - 1].book.dateRead });
  const test = dated.slice(cut);
  if (!model || test.length < 8) return null;
  const predicted = test.map((r) => predict(model, r.x).value);
  const actual = test.map((r) => r.y);
  const top = test.map((r, i) => [predicted[i], r.y]).sort((a, b) => b[0] - a[0]).slice(0, Math.max(3, Math.round(test.length / 3)));
  return {
    tested: test.length,
    correlation: Math.round(spearman(predicted, actual) * 100) / 100,
    hits: top.filter(([, y]) => y > 0).length,
    picks: top.length,
    baseRate: Math.round((100 * actual.filter((y) => y > 0).length) / actual.length),
  };
}
