// What is being loaded in the background right now (a bar that shows whether data is being
// computed in the background). The loaders (ui/dna.js, ui/review_tone.js, ui/series.js, Hardcover in pages/recs.js) report
// their state here; the page Vorschläge shows it at the top as a narrow line with a bar.

const tasks = new Map();   // Name → { label, done, total }
const listeners = new Set();

function changed() {
  for (const fn of listeners) {
    try { fn(); } catch { /* the display is not important enough for an error */ }
  }
}

// Stand melden: label ("Rezensionen"), done von total
export function report(name, label, done, total) {
  if (!(total > 0)) return finish(name);
  tasks.set(name, { label, done: Math.max(0, Math.min(done, total)), total });
  changed();
}

export function finish(name) {
  if (tasks.delete(name)) changed();
}

export const running = () => [...tasks.values()];

export function onChange(fn) {
  listeners.add(fn);
}
