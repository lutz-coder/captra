// Line charts: a simple line (e.g. books in total, stars over time),
// pages per day (bars + line) and the reading goal (read, forecast with range, plan).

import { baseOptions, css, draw, legend, withBookTooltip } from "./common.js";

// color: colour of the metric from css/colors.css, e.g. "--c-books"
export function lineChart(canvasId, labels, values, name, { yMin = null, yMax = null, details = null, pxPerPoint = 18, color = "--c-books" } = {}) {
  const accent = css(color);
  const options = baseOptions(name);
  withBookTooltip(options, details, canvasId, labels);
  if (yMin !== null) {
    options.scales.y.beginAtZero = false;
    options.scales.y.min = yMin;
  }
  if (yMax !== null) options.scales.y.max = yMax;
  return draw(canvasId, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: name, data: values, borderColor: accent, backgroundColor: accent, borderWidth: 2.5, tension: 0.25,
        pointRadius: values.length > 12 ? 0 : 3, pointHoverRadius: 5, pointHitRadius: 12,
      }],
    },
    options,
  }, { width: pxPerPoint ? 60 + labels.length * pxPerPoint : 0 });
}

// "Insgesamt" with two lines: books (axis left, blue) and pages (axis right, orange),
// one value per day (state on every day), without points. Only month starts are labelled
// (every quarter). A tap shows the month of that day: its books and the state at the end of the month.
// Smooth lines (monotone, so never bending down) that end at the same point: the
// pages axis on the right is stretched so that today's page count is level with your
// book count, the whole line shifted up by PAGES_ABOVE. Where the gap changes, your books were thicker or thinner than average.
//   days: ["2024-01-01", …], books/pages: state on every day
//   months: per day the month label ("Jan 24"), details/facts: per day the books/numbers of its month
//   pxPerDay: room per day on the Mac (otherwise it is swiped)
export function booksAndPagesChart(canvasId, days, books, pages, { months = [], details = null, facts = null, pxPerDay = 0.6 } = {}) {
  const options = baseOptions("Bücher");
  options.plugins.legend = legend(14, 2);
  withBookTooltip(options, details, canvasId, months, facts);
  const firstBooks = books.length ? books[0] : 0;
  const lastBooks = books.length ? books[books.length - 1] : 0;
  const firstPages = pages.length ? pages[0] : 0;
  const lastPages = pages.length ? pages[pages.length - 1] : 0;
  // leave room at the top, so the pages line (PAGES_ABOVE over the books) does not hit the top
  // (no round upper limit: Chart.js still puts the ticks on round numbers)
  const booksMax = lastBooks > 0 ? lastBooks / (1 - PAGES_ABOVE - 0.04) : 1;
  options.scales.y = { ...options.scales.y, position: "left", min: 0, max: booksMax,
    // do not label the odd upper limit (e.g. 309.3), only the round ticks below
    afterBuildTicks: (axis) => {
      const t = axis.ticks;
      if (t.length < 2) return;
      const step = t[1].value - t[0].value;
      axis.ticks = [];
      for (let v = 0; v <= axis.max + 1e-9; v += step) axis.ticks.push({ value: v });
    } };
  options.scales.pages = { ...options.scales.y, position: "right", grid: { display: false },
    ...pagesRange(firstBooks / booksMax, lastBooks / booksMax, firstPages, lastPages),
    // set ticks ourselves (round numbers, e.g. 0, 25,000 … 100,000), only inside the axis
    afterBuildTicks: (axis) => {
      if (!(axis.max > 0)) return;
      const rough = (axis.max - Math.max(0, axis.min)) / 4;
      const power = 10 ** Math.floor(Math.log10(rough));
      const step = [1, 2, 2.5, 5, 10].map((f) => f * power).find((v) => v >= rough);
      const ticks = [];
      for (let v = Math.max(0, Math.ceil(axis.min / step) * step); v <= axis.max + 1e-9; v += step) ticks.push({ value: v });
      axis.ticks = ticks;
    },
    // both axes labelled, in the colour of their line
    title: { display: true, text: "Seiten", color: css("--c-pages"), font: { weight: "600" } },
    ticks: { ...options.scales.y.ticks, color: css("--c-pages") } };
  options.scales.y.ticks = { ...options.scales.y.ticks, color: css("--c-books") };
  options.scales.y.title = { display: true, text: "Bücher", color: css("--c-books"), font: { weight: "600" } };
  // x axis in real days, month names exactly on the 1st
  options.scales.x = monthAxis(options.scales.x, days, canvasId, pxPerDay);
  options.scales.x.grid = { ...(options.scales.x.grid || {}), display: false };
  options.interaction = { mode: "index", intersect: false };   // tapping anywhere on the area is enough
  if (options.plugins.tooltip) {
    options.plugins.tooltip.callbacks = { ...(options.plugins.tooltip.callbacks || {}),
      title: (items) => (items.length ? days[items[0].dataIndex].split("-").reverse().join(".") : "") };
  }
  return draw(canvasId, {
    type: "line",
    data: { labels: days, datasets: [totalLine("Bücher", days, books, "--c-books", "y"), totalLine("Seiten", days, pages, "--c-pages", "pages")] },
    options,
  }, { width: pxPerDay ? 60 + days.length * pxPerDay : 0 });
}

// A smooth line over the days (x = day since the first point)
const dayIndex = (days, i) => Math.round((Date.parse(days[i]) - Date.parse(days[0])) / 86400000);
function totalLine(label, days, values, color, axis = "y") {
  return {
    label, data: values.map((y, i) => ({ x: dayIndex(days, i), y })), yAxisID: axis, borderColor: css(color), backgroundColor: css(color),
    borderWidth: 2.5, cubicInterpolationMode: "monotone", pointRadius: 0, pointHoverRadius: 4, pointHitRadius: 0,
  };
}

// Time axis for the Insgesamt lines. Ticks exactly on the 1st of a month, depending on room every month,
// every 2nd, 3rd, 4th, 6th or 12th (about 66 px per month name; swiped charts are wider).
function monthAxis(base, days, canvasId, pxPerDay) {
  const starts = [];
  if (days.length) {
    let [y, m] = [Number(days[0].slice(0, 4)), Number(days[0].slice(5, 7))];
    const last = days[days.length - 1];
    for (;;) {
      m++; if (m > 12) { m = 1; y++; }
      const first = `${y}-${String(m).padStart(2, "0")}-01`;
      if (first > last) break;
      starts.push(first);
    }
  }
  const box = document.getElementById(canvasId)?.parentElement?.clientWidth || 340;
  const room = Math.max(box, pxPerDay ? 60 + days.length * pxPerDay : 0) - 120;   // without the two number axes
  const every = [1, 2, 3, 4, 6, 12].find((n) => (starts.length + 1) / n <= room / 66) || 12;
  const shown = starts.filter((d) => (Number(d.slice(5, 7)) - 1) % every === 0);
  const toX = (d) => Math.round((Date.parse(d) - Date.parse(days[0])) / 86400000);
  const label = new Map(shown.map((d) => [toX(d), `${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]} ${d.slice(2, 4)}`]));
  return {
    ...base, type: "linear", min: 0, max: days.length ? toX(days[days.length - 1]) : 1,
    grid: { ...(base.grid || {}), display: false },
    afterBuildTicks: (axis) => { axis.ticks = [...label.keys()].map((value) => ({ value })); },
    ticks: { ...base.ticks, autoSkip: false, align: "center", callback: (value) => label.get(value) ?? "" },
  };
}
const MONTHS_SHORT = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

// Insgesamt on the pages "Sprachen" and "Buch & Hörbuch": two (or three) lines in the same unit,
// e.g. German and English summed up. series: [{ name, values, color }]
export function splitTotalsChart(canvasId, days, series, yTitle, { months = [], details = null, facts = null, pxPerDay = 0.6 } = {}) {
  const options = baseOptions(yTitle);
  options.plugins.legend = legend(14, 2);
  withBookTooltip(options, details, canvasId, months, facts);
  options.scales.x = monthAxis(options.scales.x, days, canvasId, pxPerDay);
  options.interaction = { mode: "index", intersect: false };
  if (options.plugins.tooltip) {
    options.plugins.tooltip.callbacks = { ...(options.plugins.tooltip.callbacks || {}),
      title: (items) => (items.length ? days[items[0].dataIndex].split("-").reverse().join(".") : "") };
  }
  return draw(canvasId, {
    type: "line",
    data: { labels: days, datasets: series.map(({ name, values, color }) => totalLine(name, days, values, color)) },
    options,
  }, { width: pxPerDay ? 60 + days.length * pxPerDay : 0 });
}

// The pages line lies PAGES_ABOVE (share of the chart height) above the books line
// (close together, but not on top of each other),
// exactly at the first AND the last point. The pages axis is shifted and stretched for that
// (so it does not necessarily start at 0). In between, the gap shows whether your books were thicker or thinner.
export const PAGES_ABOVE = 0.1;

// min/max of the pages axis. booksFirst/booksLast: how high the books line starts/ends (0 … 1),
// pagesFirst/pagesLast: page count at the first/last point.
// Wanted is the height h(pages) = a · pages + b with h(pagesFirst) = booksFirst + PAGES_ABOVE and
// h(pagesLast) = booksLast + PAGES_ABOVE. The axis then goes from h = 0 to h = 1.
export function pagesRange(booksFirst, booksLast, pagesFirst, pagesLast) {
  if (!(booksLast > 0) || !(pagesLast > 0)) return { min: 0, max: undefined };
  const rise = booksLast - booksFirst;
  let a = pagesLast > pagesFirst ? rise / (pagesLast - pagesFirst) : 0;
  if (!(a > 0)) a = booksLast / pagesLast;   // only one point or similar: align at the end
  const b = booksLast + PAGES_ABOVE - a * pagesLast;
  return { min: -b / a, max: (1 - b) / a };
}

// Several lines (e.g. read and listened). series: [{ name, values, color }]
export function multiLineChart(canvasId, labels, series, yTitle, { pxPerPoint = 18, yMin = null, yMax = null } = {}) {
  const options = baseOptions(yTitle);
  options.plugins.legend = legend(14, 2);
  if (yMin !== null) { options.scales.y.beginAtZero = false; options.scales.y.min = yMin; }
  if (yMax !== null) options.scales.y.max = yMax;
  return draw(canvasId, {
    type: "line",
    data: {
      labels,
      datasets: series.map(({ name, values, color }) => ({
        label: name, data: values, borderColor: css(color), backgroundColor: css(color), borderWidth: 2, tension: 0.25,
        pointRadius: values.length > 12 ? 0 : 3, pointHoverRadius: 5, pointHitRadius: 12,
      })),
    },
    options,
  }, { width: pxPerPoint ? 60 + labels.length * pxPerPoint : 0 });
}

// Pages per day: pale bars per day, the 7-day average as a line above
export function dailyChart(canvasId, labels, daily, average, details, color = "--c-pace") {
  const accent = css(color);
  const options = baseOptions("Seiten pro Tag");
  const width = 60 + labels.length * 4;
  options.scales.x.ticks.maxTicksLimit = Math.max(10, Math.floor(width / 90));
  options.plugins.legend = legend(14, 8);
  withBookTooltip(options, details, canvasId, labels);
  return draw(canvasId, {
    data: {
      labels,
      datasets: [
        { type: "line", label: "Schnitt der letzten 7 Tage", data: average, borderColor: accent, backgroundColor: accent,
          borderWidth: 2.5, pointRadius: 0, pointHoverRadius: 4, tension: 0.3, order: 1 },
        { type: "bar", label: "an diesem Tag", data: daily, backgroundColor: `${accent}55`,   // dieselbe Farbe, blass
          hoverBackgroundColor: accent, categoryPercentage: 1.0, barPercentage: 0.9, order: 2 },
      ],
    },
    options,
  }, { width });
}

// Reading goal: read (line), plan (dotted grey), forecast (dashed) and its range (area)
export function goalChart(canvasId, { labels, actual, plan, forecast, low, high }) {
  const accent = css("--c-books");
  const muted = css("--muted");
  const options = baseOptions("Bücher");
  options.plugins.legend = {
    ...legend(14, 2),
    labels: { ...legend(14, 2).labels, filter: (item) => item.text !== "" },   // do not show the lower edge of the range
  };
  // On hover (Mac) or tap (phone): all values of this month, as whole books
  options.interaction = { mode: "index", intersect: false, axis: "x" };
  options.plugins.tooltip.filter = (item) => item.dataset.label !== "" && item.raw !== null;
  options.plugins.tooltip.callbacks = {
    label: (ctx) => {
      if (ctx.dataset.label === "Spanne") {
        const lo = low[ctx.dataIndex];
        return lo === null ? null : `Spanne: ${Math.round(lo)} bis ${Math.round(ctx.parsed.y)}`;
      }
      return `${ctx.dataset.label}: ${Math.round(ctx.parsed.y)}`;
    },
  };
  const hasRange = low.some((v) => v !== null);
  const datasets = [
    { label: "Gelesen", data: actual, borderColor: accent, backgroundColor: accent, borderWidth: 2.5,
      pointRadius: 2, pointHoverRadius: 5, pointHitRadius: 14, tension: 0.2, spanGaps: false },
    { label: "Prognose", data: forecast, borderColor: accent, backgroundColor: accent, borderWidth: 2,
      borderDash: [6, 5], pointRadius: 0, spanGaps: true },
    { label: "Plan", data: plan, borderColor: muted, backgroundColor: muted, borderWidth: 1.5, borderDash: [2, 4], pointRadius: 0 },
  ];
  if (hasRange) {
    datasets.push(
      { label: "", data: low, borderWidth: 0, pointRadius: 0, pointHitRadius: 0, spanGaps: true, fill: false },
      { label: "Spanne", data: high, borderWidth: 0, pointRadius: 0, pointHitRadius: 0, spanGaps: true,
        backgroundColor: `${accent}33`, borderColor: `${accent}33`, fill: "-1" },
    );
  }
  return draw(canvasId, { type: "line", data: { labels, datasets }, options });
}
