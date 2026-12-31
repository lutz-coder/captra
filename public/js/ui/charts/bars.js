// Bar charts: simple bars (e.g. books per decade, stars) and stacked bars
// (read/listened per month).

import { isPhone } from "../dom.js";
import { baseOptions, css, draw, legend, withBookTooltip } from "./common.js";

// Bar chart.
//   details: per bar the book titles for the sheet after a click (ui/sheet.js)
//   pxPerBar: a bar needs at least this much room on the Mac, otherwise it is swiped (0 = never)
//   phone: "rows" (bars lie) or "columns" (bars stand), see charts/common.js
//   color: colour of the metric from css/colors.css, e.g. "--c-books"
//   facts: per bar numbers for the sheet, e.g. [["gelesen", 9], ["gehört", 3]]
export function barChart(canvasId, labels, values, name, { details = null, pxPerBar = 18, phone = "columns", color = "--c-books", facts = null, colors: own = null, allValues = false } = {}) {
  const options = baseOptions(name);
  withBookTooltip(options, details, canvasId, labels, facts);
  // few wide bars: every label below its bar, on the phone in two lines ("1900" / "–49")
  if (allValues) options.scales.x.ticks = { ...options.scales.x.ticks, align: "center", autoSkip: false, maxRotation: 0 };
  const shown = allValues && isPhone() ? labels.map((label) => label.split(/(?=–)| /)) : labels;
  // Earlier bars in the light shade (--c-…-soft from css/colors.css), the newest strong.
  // Metrics without a light shade (e.g. stars) have all bars strong.
  const strong = css(color), soft = css(`${color}-soft`);
  const colors = own ? own.map((c) => css(c)) : soft ? values.map((_, i) => (i === values.length - 1 ? strong : soft)) : strong;
  return draw(canvasId, {
    type: "bar",
    data: {
      labels: shown,
      datasets: [{
        label: name,
        data: values,
        backgroundColor: colors,
        strongColor: own ? undefined : strong,
        softColor: own ? undefined : soft || undefined,
        allValues,
        hoverBackgroundColor: own ? colors : strong,
        borderRadius: 3,
        borderSkipped: false,
        maxBarThickness: allValues ? 56 : 28,
        categoryPercentage: 0.8,
        barPercentage: 0.8,
      }],
    },
    options,
  }, { width: pxPerBar ? 60 + labels.length * pxPerBar : 0, phone });
}

// Gestapelte Balken. series: [{ name, values, color: "--c-books" }]
export function stackedBarChart(canvasId, labels, series, yTitle, { details = null, pxPerBar = 18, phone = "columns", facts = null } = {}) {
  const options = baseOptions(yTitle);
  options.scales.x.stacked = true;
  options.scales.y.stacked = true;
  options.plugins.legend = legend();
  withBookTooltip(options, details, canvasId, labels, facts);
  return draw(canvasId, {
    type: "bar",
    data: {
      labels,
      datasets: series.map(({ name, values, color }) => ({
        label: name, data: values, backgroundColor: css(color),
        borderRadius: 3, borderSkipped: false, maxBarThickness: 28, categoryPercentage: 0.8, barPercentage: 0.8,
      })),
    },
    options,
  }, { width: pxPerBar ? 60 + labels.length * pxPerBar : 0, phone });
}
