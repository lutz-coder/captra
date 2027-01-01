// Monthly bars on the overview ("Bücher pro Monat"). Not Chart.js but a small SVG
// built here as text: twelve bars, the month letters below.
//
//   past months      light blue (class m-past)
//   chosen month     dark blue, with the number above (m-now, m-value)
//   current month    also dashed: where you will probably be at the end of the month (m-forecast)
//   coming months    dashed at the height of the year forecast, spread over them (m-future)
//   monthly goal     fine dotted line with its number (m-goal)
//
// Colours and dash style are in css/charts.css (section "Bücher pro Monat").

import { shownTitle } from "../titles.js";
import { MONTHS } from "../../data/dates.js";
import { esc } from "../dom.js";

// Size of the graphic (the SVG is scaled to the width of the screen; a higher box gives higher bars)
const WIDTH = 560;
const HEIGHT = 190;
const BELOW = 22;         // room below the base line for the month letters
const BAR_WIDTH = 28;
const TOP_SPACE = 20;     // room above the highest bar (for the number)
const MONTH_LETTERS = "JFMAMJJASOND";

const f = (n) => n.toFixed(1);

// months: twelve lists with the books of each month. currentMonth: the current month (1–12).
// chosen: the clicked month (1–12). goal: year goal (0 = none). forecast: forecast for the current month.
// coming: forecast per coming month (0 = none, then no boxes). ratio: height ÷ width of the box to fill (0 = the usual flat one). Result: the SVG as text.
export function monthBars(months, { currentMonth, chosen, goal, forecast, coming, year, ratio = 0 }) {
  const height = Math.max(HEIGHT, Math.round(WIDTH * ratio));
  const BASELINE = height - BELOW;
  const counts = months.map((m) => m.length);
  const monthGoal = goal / 12;
  const top = Math.max(...counts, monthGoal, forecast, coming, 1);
  const step = WIDTH / 12;
  const scale = (BASELINE - TOP_SPACE) / top;
  const parts = [];
  months.forEach((monthBooks, i) => {
    const month = i + 1;
    const x = i * step + (step - BAR_WIDTH) / 2;
    if (month > currentMonth) {   // future: dashed box at the height of the forecast
      const h = coming * scale;
      if (coming) parts.push(`<rect class="m-future" x="${f(x)}" y="${f(BASELINE - h)}" width="${BAR_WIDTH}" height="${f(h)}" rx="4"><title>Prognose: etwa ${Math.round(coming)}</title></rect>`);
    } else {
      const h = counts[i] * scale;
      if (month === currentMonth && forecast > counts[i]) {
        const fh = forecast * scale;
        parts.push(`<rect class="m-forecast" x="${f(x)}" y="${f(BASELINE - fh)}" width="${BAR_WIDTH}" height="${f(fh)}" rx="4"><title>Prognose bis Monatsende: etwa ${forecast}</title></rect>`);
      }
      const title = esc(`${MONTHS[i]}: ${counts[i]} Bücher\n${monthBooks.slice(0, 15).map((b) => shownTitle(b)).join("\n")}`);
      const cls = month === chosen ? "m-now" : "m-past";
      // invisible area over the full height, so small bars are easy to click too
      parts.push(`<g class="m-click" data-month="${month}"><title>${title}</title>`
        + `<rect class="m-hit" x="${f(i * step)}" y="0" width="${f(step)}" height="${BASELINE}"/>`
        + `<rect class="${cls}" x="${f(x)}" y="${f(BASELINE - h)}" width="${BAR_WIDTH}" height="${f(Math.max(h, 2))}" rx="4"/></g>`);
      if (month === chosen) parts.push(`<text class="m-value" x="${f(x + BAR_WIDTH / 2)}" y="${f(BASELINE - h - 8)}">${counts[i]}</text>`);
    }
    parts.push(`<text class="m-label" x="${f(x + BAR_WIDTH / 2)}" y="${BASELINE + 18}">${MONTH_LETTERS[i]}</text>`);
  });
  if (goal) {
    const y = f(BASELINE - monthGoal * scale);
    parts.push(`<line class="m-goal" x1="0" x2="${WIDTH}" y1="${y}" y2="${y}"/><text class="m-goal-label" x="${WIDTH}" y="${f(y - 5)}">Ziel ${Math.round(monthGoal)}</text>`);
  }
  return `<svg viewBox="0 0 ${WIDTH} ${height}" class="month-bars" role="img" aria-label="Bücher pro Monat ${year}">${parts.join("")}</svg>`;
}
