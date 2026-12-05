// Scatter chart of the page "Erschienen": one point per book, publication year against read date.
//
// Both axes are even (linear): a year is equally wide everywhere.
//   Mac/PC: read date horizontal (x), publication year vertical (y)
//   phone:  publication year horizontal (x), read date vertical (y)
// On the phone the read date axis is reversed (newest at the bottom, oldest at the top),
//   and tapping a point shows only the book title (no book window).
// The axes come from stats/publication.js (scatterAxes).

import { formatDecimalYear } from "../../data/dates.js";
import { formatYear } from "../../stats/common.js";
import { isPhone } from "../dom.js";
import { baseOptions, css, draw, fixedTicks } from "./common.js";

// points: from publicationVsRead(), axes: from scatterAxes()
export function publicationScatter(canvasId, points, axes, onPick = null) {
  const phone = isPhone();
  const read = { min: axes.readMin, max: axes.readMax, ticks: axes.readTicks, format: formatDecimalYear, title: "Gelesen" };
  const published = { min: axes.yearMin, max: axes.yearMax, ticks: axes.yearTicks, format: (v) => formatYear(Math.round(v)), title: "Erschienen" };
  const [x, y] = phone ? [published, read] : [read, published];
  const key = (axis) => (axis === read ? "read" : "published");

  const options = baseOptions(y.title);
  options.interaction = { mode: "nearest", intersect: true };
  for (const [name, axis] of [["x", x], ["y", y]]) {
    const scale = options.scales[name];
    scale.type = "linear";
    scale.beginAtZero = false;
    scale.min = axis.min;
    scale.max = axis.max;
    scale.grid = { color: css("--line") };
    scale.ticks = { ...scale.ticks, callback: (value) => axis.format(value), autoSkip: false };
    scale.afterBuildTicks = fixedTicks(axis.ticks);
    scale.title = { display: true, text: axis.title, color: css("--muted") };
  }
  options.scales.y.border = { display: false };
  if (phone) options.scales.y.reverse = true;   // Lesedatum: Neuestes unten
  options.plugins.tooltip.callbacks = {
    title: (items) => items[0].raw.title,
    label: () => [],   // only the title, no more lines
  };
  Object.assign(options.plugins.tooltip, {   // only one line: the title easy to read instead of small and grey
    titleColor: css("--text"), titleFont: { size: 14, weight: "600" }, titleMarginBottom: 0, padding: 10,
  });
  if (onPick) options.onClick = (event, active) => { if (active.length) onPick(active[0].element.$context.raw); };

  const color = css("--c-books");
  return draw(canvasId, {
    type: "scatter",
    data: {
      datasets: [{
        label: "Bücher",
        data: points.map((p) => ({ ...p, x: p[key(x)], y: p[key(y)] })),
        backgroundColor: `${color}99`,   // slightly transparent, so overlaps are visible
        borderWidth: 0,
        pointRadius: phone ? 4 : 5,
        pointHoverRadius: 7,
        pointHoverBackgroundColor: color,
        pointHoverBorderWidth: 0,
        pointHitRadius: 6,
      }],
    },
    options,
  });
}
