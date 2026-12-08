// Time line of the page "Erschienen": how old each book was when you read it.
//
//   phone:  read date downwards (newest at the top, like a feed), age of the book across
//   Mac/PC: read date to the right, age upwards
// The age axis is compressed (stats/publication.js agePosition): 0, 1, 5, 10, 25, 50, 100, 250+ years.
// One point per book, coloured by era, a ring for 5 stars. Points that would cover each other move a
// little along the time axis (spread). A soft band per month shows the middle half of the ages, the line
// in it the middle (median). Tapping a point shows a card (cover → book page).

import { MONTHS } from "../../data/dates.js";
import { AGE_TICKS, agePosition, spread } from "../../stats/publication.js";
import { cover } from "../covers.js";
import { esc, isPhone, starIcons } from "../dom.js";

const SVG = "http://www.w3.org/2000/svg";
export const ERA_NAMES = { old: "vor 1900", early: "1900–1949", mid: "1950–1999", late: "ab 2000", new: "neu (bis 1 Jahr)" };
const PX_PER_YEAR_PHONE = 660;   // phone: this many pixels per year of reading (about 1.8 per day)
const RADIUS = { phone: 4.5, wide: 5 };

const ageLabel = (a) => (a === 250 ? "250+" : String(a));

// box: element, data: ageTimeline(), booksById: Map id → book (for the card)
export function ageTimeline(box, data, booksById) {
  const phone = isPhone();
  const width = Math.max(280, box.clientWidth || 320);
  const r = phone ? RADIUS.phone : RADIUS.wide;
  const { points, months } = data;
  if (!points.length) { box.innerHTML = ""; return; }
  const tMin = Math.floor(points[0].t * 12) / 12;
  const tMax = Math.ceil(points[points.length - 1].t * 12 + 1e-9) / 12;
  const pad = { top: 26, side: 12, label: phone ? 62 : 40, bottom: 26 };
  // a: position along the time axis, b: along the age axis (both in px, from the plot's corner)
  let ageLen, timeLen, height;
  if (phone) {
    ageLen = width - pad.side - pad.label - r;
    timeLen = Math.max(240, (tMax - tMin) * PX_PER_YEAR_PHONE);
    height = pad.top + timeLen + pad.bottom;
  } else {
    ageLen = 300;
    timeLen = width - pad.label - pad.side * 2;
    height = pad.top + ageLen + pad.bottom;
  }
  const timeAt = (t) => (phone ? (tMax - t) : (t - tMin)) / (tMax - tMin) * timeLen;
  const ageAt = (pos) => pos * ageLen;
  const xy = (a, b) => (phone ? [pad.side + r + b, pad.top + a] : [pad.label + a, pad.top + ageLen - b]);

  const shifted = spread(points.map((p) => ({ a: timeAt(p.t), b: ageAt(p.pos) })), r * 0.9, phone ? 14 : 8);
  const parts = [];
  // grid: age ticks
  for (const age of AGE_TICKS) {
    const [x1, y1] = xy(0, ageAt(agePosition(age)));
    const [x2, y2] = xy(timeLen, ageAt(agePosition(age)));
    parts.push(`<line class="at-grid" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`);
    const [lx, ly] = phone ? [x1, pad.top - 10] : [pad.label - 8, y1 + 4];
    parts.push(`<text class="at-age" x="${lx}" y="${ly}" text-anchor="${phone ? "middle" : "end"}">${ageLabel(age)}</text>`);
  }
  // grid: months (label every month on the phone, every quarter or year on wide screens)
  const span = tMax - tMin;
  const every = phone ? 1 : span <= 1.5 ? 1 : span <= 4 ? 3 : 12;
  for (let m = Math.round(tMin * 12); m <= Math.round(tMax * 12); m += 1) {
    const year = Math.floor(m / 12), month = ((m % 12) + 12) % 12;
    const a = timeAt(m / 12);
    const [x1, y1] = xy(a, 0);
    const [x2, y2] = xy(a, ageLen);
    parts.push(`<line class="at-grid${month === 0 ? " at-year-line" : ""}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`);
    if (m === Math.round(tMax * 12) && phone) continue;
    if (month % every) continue;
    const mid = timeAt((m + 0.5) / 12);
    const edge = phone ? m === Math.round(tMax * 12) - 1 : m === Math.round(tMin * 12);   // first label on screen
    const text = month === 0 || edge ? `${MONTHS[month]} ${year}` : MONTHS[month];
    const [lx, ly] = phone ? [width - pad.label + 6, pad.top + mid + 4] : [pad.label + timeAt(m / 12) + 2, pad.top + ageLen + 18];
    if (!phone && lx > width - 30) continue;
    parts.push(`<text class="at-month${month === 0 || edge ? " at-year" : ""}" x="${lx}" y="${ly}">${esc(text)}</text>`);
  }
  // band of the middle half per month, broken where a month has too few books
  let run = [];
  const runs = [];
  months.forEach((m, i) => {
    const prev = months[i - 1];
    if (prev && Math.round((m.t - prev.t) * 12) !== 1) { runs.push(run); run = []; }
    run.push(m);
  });
  runs.push(run);
  for (const list of runs.filter((l) => l.length >= 2)) {
    const edge = (key) => list.map((m) => xy(timeAt(m.t), ageAt(m[key])).join(","));
    parts.push(`<polygon class="at-band" points="${[...edge("low"), ...edge("high").reverse()].join(" ")}"/>`);
    parts.push(`<polyline class="at-mid" points="${edge("mid").join(" ")}"/>`);
  }
  // points
  points.forEach((p, i) => {
    const [x, y] = xy(shifted[i], ageAt(p.pos));
    const five = p.stars >= 5 ? " at-five" : "";
    parts.push(`<circle class="at-dot era-${p.era}${five}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" data-i="${i}"/>`);
  });

  box.innerHTML = `<svg xmlns="${SVG}" class="at-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"
    aria-label="Alter der Bücher beim Lesen">${parts.join("")}</svg><div class="at-card" hidden></div>`;
  const card = box.querySelector(".at-card");
  let picked = null;
  box.querySelector("svg").addEventListener("click", (event) => {
    const dot = event.target.closest("circle.at-dot");
    if (picked) picked.classList.remove("picked");
    if (!dot) { card.hidden = true; picked = null; return; }
    picked = dot;
    dot.classList.add("picked");
    const p = points[Number(dot.dataset.i)];
    const book = booksById.get(p.id) || { id: p.id, title: p.title, author: p.author };
    const age = p.age === 0 ? "im selben Jahr gelesen" : p.age === 1 ? "1 Jahr alt" : `${p.age} Jahre alt`;
    card.innerHTML = `${cover(book, "small")}<div class="at-card-text"><strong translate="no">${esc(p.title)}</strong>
      <span translate="no">${esc(p.author)}</span><span>Erschienen ${esc(p.publishedText)} · gelesen ${esc(p.readText)}</span>
      <span>${esc(age)}</span>${p.stars ? `<span class="at-stars">${starIcons(p.stars)}</span>` : ""}</div>`;
    card.hidden = false;
    const cx = Number(dot.getAttribute("cx")), cy = Number(dot.getAttribute("cy"));
    const cardWidth = Math.min(width - 16, 300);
    card.style.width = `${cardWidth}px`;
    card.style.left = `${Math.max(8, Math.min(width - cardWidth - 8, cx - cardWidth / 2))}px`;
    const below = cy + 14;
    card.style.top = `${cy > height - 120 ? cy - 14 - card.offsetHeight : below}px`;
  });
}

// legend: era colours
export function eraLegend() {
  return Object.entries(ERA_NAMES).map(([era, name]) => `<span class="at-legend-item"><i class="at-key era-${era}"></i>${esc(name)}</span>`).join("")
    + `<span class="at-legend-item"><i class="at-key at-five"></i>Ring: von dir mit 5 ★ bewertet</span>`;
}

// A tap anywhere outside the card closes it (not only inside the chart)
if (typeof document !== "undefined") {
  document.addEventListener("click", (event) => {
    if (event.target.closest(".at-card, circle.at-dot")) return;
    for (const card of document.querySelectorAll(".at-card:not([hidden])")) card.hidden = true;
    for (const dot of document.querySelectorAll("circle.at-dot.picked")) dot.classList.remove("picked");
  });
}
