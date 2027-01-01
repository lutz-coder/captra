// Shared tools for all charts (Chart.js, in vendor/chart.umd.js).
//
// What all charts share lives here: axes, font, the box on hover
// (tooltip), the number above the chosen bar and the sheet with the books.
// Colours come from css/colors.css (css("--c-books") etc.), so light and dark fit automatically.
//
// ── Look ───────────────────────────────────────────────────────────────────────────────────
// Like the charts of the Fitness app: number axis on the right, fine solid lines across,
// dashed lines vertically, plain bars. Every chart has the colour of its metric
// (--c-books, --c-pages … in css/colors.css); the page passes it in the call (color: "--c-books").
// If the metric has a light shade (--c-books-soft), earlier bars are light and the newest strong.
// Above the newest (or the clicked) bar stands its number (valueLabel).
// A click on a bar opens a sheet: chart big, the books below (chartSheet, ui/sheet.js).
//
// ── Orientation ─────────────────────────────────────────────────────────────────────────────
// Bars stand everywhere, on the phone too. If a wide chart does not fit the
// screen, it can be swiped sideways (Mac and phone); the number axis is then on the left
// and stays put (scroll.js).
//   phone: "rows"     bars lie (not used anywhere right now, in case it is wanted again)
//   phone: "columns"  bars stand (default)

import { esc, isPhone } from "../dom.js";
import { openSheet, sheetList } from "../sheet.js";
import { prepareScroll, stickyAxis } from "./scroll.js";
import { LANG, LOCALE, t } from "../../i18n.js";

const Chart = window.Chart;
if (Chart) Chart.register(stickyAxis);

const charts = new Map();   // charts already drawn, so we can replace them when redrawing
export const ROW_HEIGHT = 26;   // phone, horizontal bars: room per bar (pixels)

export function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// Replaces an old chart with a new one.
//   width: the chart should be at least this wide on the Mac, otherwise it is swiped (0 = never)
//   phone: "rows" or "columns" (see above); only matters for bar charts
export function draw(canvasId, config, { width = 0, phone = "columns" } = {}) {
  if (!Chart) throw new Error("Chart.js fehlt (vendor/chart.umd.js)");
  if (LANG === "en") translateConfig(config);
  charts.get(canvasId)?.destroy();
  const canvas = document.getElementById(canvasId);
  const box = canvas.closest(".chart-box");
  const onPhone = isPhone();
  const rows = onPhone && phone === "rows";
  if (rows) {
    rotate(config);
    box.style.height = `${config.data.labels.length * ROW_HEIGHT + 70}px`;
  } else {
    box.style.height = "";   // height from css/charts.css again
  }
  box.classList.toggle("rows", rows);
  prepareScroll(canvas, rows ? 0 : width);   // swipe on the phone too
  htmlLegend(box, canvas, config);
  // When swiped, the number axis is on the left, because only there does it stay put (scroll.js)
  if (canvas.dataset.sticky && config.options.scales?.y) config.options.scales.y.position = "left";
  if (config.type === "bar") withValueLabel(config);
  canvas.$config = config;   // for the big sheet (chartSheet)
  const chart = new Chart(canvas, config);
  charts.set(canvasId, chart);
  return chart;
}

// Charts are drawn on a canvas, outside the page: names, axis titles, labels and the
// texts of the tooltip go through t() (i18n.js) here
function translateConfig(config) {
  const tr = (v) => (Array.isArray(v) ? v.map(tr) : t(v));
  for (const ds of config.data.datasets || []) ds.label = tr(ds.label);
  if (config.data.labels) config.data.labels = config.data.labels.map(tr);
  for (const scale of Object.values(config.options?.scales || {})) if (scale.title) scale.title.text = tr(scale.title.text);
  const callbacks = config.options?.plugins?.tooltip?.callbacks;
  if (callbacks) {
    for (const [name, fn] of Object.entries(callbacks)) {
      if (typeof fn === "function") callbacks[name] = (...args) => tr(fn(...args));
    }
  }
}

// Above the chosen bar (otherwise the newest) stands its number, like on the monthly bars of the overview
const valueLabel = {
  id: "valueLabel",
  afterDatasetsDraw(chart) {
    const metas = chart.data.datasets.map((_, i) => chart.getDatasetMeta(i)).filter((m) => m.type === "bar" && !m.hidden);
    if (!metas.length) return;
    if (chart.data.datasets[metas[0].index].allValues) chart.data.labels.forEach((_, i) => drawValue(chart, metas, i));
    else drawValue(chart, metas, chart.$marked ?? chart.data.labels.length - 1);
  },
};
function drawValue(chart, metas, index) {
  const total = chart.data.datasets.reduce((sum, ds) => sum + (Number(ds.data[index]) || 0), 0);
  if (!total) return;
  const bars = metas.map((m) => m.data[index]).filter(Boolean);
  const x = bars[0].x, y = Math.min(...bars.map((b) => b.y));
  const ctx = chart.ctx;
  ctx.save();
  const ds = chart.data.datasets[metas[0].index];
  ctx.font = `700 12px ${css("--font-num")}`;   // like the number above the monthly bars of the overview
  ctx.fillStyle = ds.allValues ? css("--text") : ds.strongColor || (Array.isArray(ds.backgroundColor) ? ds.backgroundColor[index] : ds.backgroundColor);
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(total.toLocaleString(LOCALE), x, y - 4);
  ctx.restore();
}
function withValueLabel(config) {
  config.plugins = [...(config.plugins || []), valueLabel];
  config.options.layout = { ...(config.options.layout || {}), padding: { top: 18 } };
}

// When a chart is swiped, a legend inside it would sometimes be half visible, sometimes not at all.
// Then it stands fixed below the chart instead.
function htmlLegend(box, canvas, config) {
  const legend = config.options.plugins && config.options.plugins.legend;
  let div = box.nextElementSibling && box.nextElementSibling.classList.contains("chart-legend") ? box.nextElementSibling : null;
  if (!canvas.dataset.sticky || !legend || legend.display === false) {
    div?.remove();
    return;
  }
  legend.display = false;
  if (!div) {
    div = document.createElement("div");
    div.className = "chart-legend";
    box.after(div);
  }
  const keep = (legend.labels && legend.labels.filter) || (() => true);
  div.innerHTML = config.data.datasets.filter((ds) => ds.label && keep({ text: ds.label }))
    .map((ds) => `<span><i style="background:${typeof ds.backgroundColor === "string" ? ds.backgroundColor : ds.borderColor}"></i>${ds.label}</span>`).join("");
}

// Turn a bar chart (Chart.js: indexAxis "y"): labels on the left one below the other,
// the numbers at the top. The two axes swap their settings for it.
function rotate(config) {
  const options = config.options;
  options.indexAxis = "y";
  options.interaction = { ...(options.interaction || {}), axis: "y" };
  const { x: labels, y: values } = options.scales;
  labels.ticks.autoSkip = false;   // show every label, there is enough room
  delete labels.ticks.maxTicksLimit;
  labels.position = "left";
  values.position = "top";
  options.scales.x = values;
  options.scales.y = labels;
  for (const dataset of config.data.datasets) {
    if (dataset.borderRadius && typeof dataset.borderRadius === "object") dataset.borderRadius = { topRight: 4, bottomRight: 4 };
    if (dataset.borderSkipped === "bottom") dataset.borderSkipped = "left";
  }
}

export function baseOptions(yTitle) {
  const muted = css("--muted");
  const line = css("--line");
  const font = { family: css("--font-body") || undefined };
  return {
    responsive: true,
    maintainAspectRatio: false,
    locale: LOCALE,               // numbers like 1.600 and 12,5
    animation: { duration: 300 },
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      // Box on tap: grey, small heading, big number (like "TOTAL 1 floor" in Health)
      tooltip: {
        backgroundColor: css("--surface-2"),
        titleColor: muted,
        bodyColor: css("--text"),
        titleFont: { ...font, size: 11, weight: "600" },
        bodyFont: { ...font, size: 17, weight: "700" },
        displayColors: false,
        padding: 12,
        cornerRadius: 14,
        caretSize: 0,
      },
    },
    scales: {
      // horizontal: vertical dashed lines, label on the left at the line
      x: {
        grid: { display: true, color: line, drawTicks: true, tickLength: 6, tickColor: line },
        border: { display: false, dash: [3, 4] },
        ticks: { color: muted, maxRotation: 0, autoSkipPadding: 12, align: "start", font },
      },
      // senkrecht: Zahlen rechts, feine durchgehende Linien, wenige Stufen
      y: {
        position: "right",
        beginAtZero: true,
        grid: { color: line },
        border: { display: false },
        ticks: { color: muted, precision: 0, maxTicksLimit: 5, font },
        title: { display: false, text: yTitle, color: muted },   // the card title already says what is counted
      },
    },
  };
}

export function legend(boxWidth = 12, boxHeight = 12) {
  return { display: true, position: "bottom", labels: { color: css("--muted"), boxWidth, boxHeight } };
}

// Legend of a line chart: every entry as a short piece of its line (solid, dashed, dotted), a filled area as a small field.
// Series without a name or without a value are left out.
export function lineLegend() {
  const color = css("--muted");
  const shown = (ds) => ds.label && ds.data.some((v) => v !== null);
  return { display: true, position: "bottom", labels: { color, usePointStyle: true, pointStyleWidth: 22, boxHeight: 10, padding: 16,
    generateLabels: (chart) => chart.data.datasets.flatMap((ds, datasetIndex) => (!shown(ds) ? [] : [{
      text: ds.label, datasetIndex, hidden: !chart.isDatasetVisible(datasetIndex), fontColor: color,
      fillStyle: ds.backgroundColor, strokeStyle: ds.borderColor, lineWidth: ds.borderWidth, lineDash: ds.borderDash || [],
      pointStyle: ds.fill ? "rect" : "line",
    }])) } };
}

// The books of a bar are neither in the tooltip nor below the chart; they appear
// after a click in a sheet of their own: the chart big at the top, the books below (ui/sheet.js).
//   details: per bar the book titles, labels: the label per bar
//   facts = per bar numbers for the sheet, e.g. [["gelesen", 9], ["gehört", 3], ["Seiten", 3400]]
export function withBookTooltip(options, details, canvasId, labels = [], facts = null) {
  if (!details || !canvasId) return;
  options.onClick = (event, active, chart) => {
    if (!active.length) return;
    const i = active[0].index;
    if (i >= details.length || !(details[i] || []).length) return;   // empty bars open nothing
    mark(chart, i);
    chartSheet(chart, i, labels, details, facts);
  };
  // Helpful with a mouse; when tapping on the phone the box only hides the axis
  options.plugins.tooltip.enabled = window.matchMedia("(hover: hover)").matches;
  options.plugins.tooltip.filter = (item) => Boolean(item.raw);   // not at 0
}

// The sheet: the same chart once more, big (same data and settings, without swiping),
// the books of the chosen bar below. In the sheet you can tap more bars.
// Numbers above the book list, as small tiles
const factsHtml = (list) => (list && list.length ? `<div class="sheet-facts">${list.map(([label, value]) =>
  `<span><b>${esc(typeof value === "number" ? value.toLocaleString(LOCALE) : value)}</b>${esc(label)}</span>`).join("")}</div>` : "");

function chartSheet(source, index, labels, details, facts = null) {
  // first the chart's card: the page (section) has several cards, otherwise the first
  // heading of the page would show (e.g. "Woher deine Bücher kommen" above the decades)
  const card = source.canvas.closest(".card") || source.canvas.closest("section") || document.body;
  const title = card.querySelector("h2")?.firstChild?.textContent?.trim() || "";
  let big = null;
  const sheet = openSheet(title, () => { big?.destroy(); mark(source, null); }, { page: true });
  const showList = (i) => sheetList(sheet.list, String(labels[i] ?? ""), (details[i] || []).map((text) => ({ text })), factsHtml(facts && facts[i]));
  const cfg = source.canvas.$config;
  const options = {
    ...cfg.options,
    animation: false,
    scales: { ...cfg.options.scales, y: { ...cfg.options.scales.y, position: "right" } },
    onClick: (event, active, chart) => {
      if (!active.length || !(details[active[0].index] || []).length) return;
      mark(chart, active[0].index);
      showList(active[0].index);
    },
  };
  // Take the colours without marking (mark() may already have changed them in the small chart)
  const datasets = cfg.data.datasets.map((d) => ({ ...d, backgroundColor: d.baseColor ?? d.backgroundColor, baseColor: undefined }));
  sheet.chart.innerHTML = "<canvas></canvas>";
  big = new Chart(sheet.chart.firstChild, { type: cfg.type, data: { labels: cfg.data.labels, datasets }, options, plugins: cfg.plugins });
  mark(big, index);
  showList(index);
}

// Highlight the chosen bar (for lines: enlarge the point). null = reset.
// Bars with a light and a strong shade (barChart): the chosen one strong, all others light.
// Otherwise (e.g. stacked): the chosen one stays, the others get paler.
function mark(chart, index) {
  chart.$marked = index;   // for the number above the bar (valueLabel)
  const paler = (color) => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}55` : color);
  const colorOf = (color, j) => (Array.isArray(color) ? color[j] : color);   // one colour for all bars or one per bar
  for (const ds of chart.data.datasets) {
    const isBar = (ds.type || chart.config.type) === "bar";
    const count = ds.data.length;
    if (isBar) {
      if (ds.baseColor === undefined) ds.baseColor = ds.backgroundColor;
      if (index === null) ds.backgroundColor = ds.baseColor;
      else if (ds.softColor) ds.backgroundColor = Array.from({ length: count }, (_, j) => (j === index ? ds.strongColor : ds.softColor));
      else ds.backgroundColor = Array.from({ length: count }, (_, j) => (j === index ? colorOf(ds.baseColor, j) : paler(colorOf(ds.baseColor, j))));
    } else {
      if (ds.baseRadius === undefined) ds.baseRadius = ds.pointRadius || 0;
      ds.pointRadius = index === null ? ds.baseRadius : Array.from({ length: count }, (_, j) => (j === index ? 6 : ds.baseRadius));
    }
  }
  chart.update("none");
}
