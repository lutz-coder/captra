// Read and write what the engine learned (table rechenstand, plus rechenstand_daten).
// The engine (engine/compute.mjs) writes at night, the app reads on opening (/api/engine_state).

export const MAX_ROW = 1_900_000;   // D1 allows at most 2 MB per row

export async function saveEngineState(db, profile, { computed = Date.now(), training, hardcover = {}, report = {} }) {
  const trainingText = JSON.stringify(training);
  let hardcoverText = JSON.stringify(hardcover);
  // Too big: leave out Hardcover (the app then fetches it itself)
  if (trainingText.length + hardcoverText.length > MAX_ROW) hardcoverText = "{}";
  if (trainingText.length > MAX_ROW) throw new Error(`Gelerntes zu groß (${trainingText.length} Zeichen)`);
  await db.prepare("INSERT OR REPLACE INTO engine_state (profile, computed, training, hardcover, report) VALUES (?, ?, ?, ?, ?)")
    .bind(profile, computed, trainingText, hardcoverText, JSON.stringify(report)).run();
}

// The data the app would otherwise look up itself (pool, book DNA, series/original titles,
// reviews, volumes of series). The engine creates the table itself if it does not exist yet.
// Too big for one row: left out, then the app looks it up itself.
export async function saveData(db, profile, { computed = Date.now(), data }) {
  const text = JSON.stringify(data);
  // Bigger than one row (many books + pool + titles): split into parts "profile", "profile#1", "profile#2" …
  const parts = [];
  for (let at = 0; at < text.length || !parts.length; at += MAX_ROW) parts.push(text.slice(at, at + MAX_ROW));
  await db.prepare("CREATE TABLE IF NOT EXISTS engine_data (profile TEXT PRIMARY KEY, computed INTEGER NOT NULL, data TEXT NOT NULL)").run();
  for (const [i, part] of parts.entries()) {
    await db.prepare("INSERT OR REPLACE INTO engine_data (profile, computed, data) VALUES (?, ?, ?)").bind(partName(profile, i), computed, part).run();
  }
  // parts left over from a bigger run before
  await db.prepare("DELETE FROM engine_data WHERE profile LIKE ? AND computed <> ?").bind(`${profile}#%`, computed).run();
  return { bytes: text.length, parts: parts.length };
}

const partName = (profile, i) => (i ? `${profile}#${i}` : profile);

async function readData(db, profile) {
  const first = await db.prepare("SELECT computed, data FROM engine_data WHERE profile = ?").bind(profile).first();
  if (!first) return null;
  let text = first.data;
  for (let i = 1; ; i++) {
    const part = await db.prepare("SELECT computed, data FROM engine_data WHERE profile = ?").bind(partName(profile, i)).first();
    if (!part || part.computed !== first.computed) break;
    text += part.data;
  }
  return parse(text, null);
}

const parse = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };

// Suggestions for a profile the engine has not computed yet (engine/python/lanes.py start_lanes, row "_start")
export const START_PROFILE = "_start";

async function readLanes(db, profile) {
  try {
    const w = await db.prepare("SELECT computed, data FROM rec_lanes WHERE profile = ?").bind(profile).first();
    return w ? { computed: w.computed, ...parse(w.data, {}) } : null;
  } catch {
    return null;   // exists only after the engine's first run
  }
}

export async function readEngineState(db, profile) {
  let row;
  try {
    row = await db.prepare("SELECT computed, training, hardcover, report FROM engine_state WHERE profile = ?").bind(profile).first();
  } catch {
    return null;   // table does not exist yet (before the first deploy)
  }
  // The lanes to new books (engine/python/lanes.py writes them into the table rec_lanes); a new profile gets the
  // start suggestions until its own first run
  const lanes = (await readLanes(db, profile)) || (await readLanes(db, START_PROFILE));
  if (!row) return lanes ? { computed: lanes.computed, training: null, hardcover: {}, report: {}, data: null, lanes } : null;
  let data = null;
  try {
    data = await readData(db, profile);
  } catch { /* exists only after the engine's first run */ }
  return { computed: row.computed, training: parse(row.training, null), hardcover: parse(row.hardcover, {}), report: parse(row.report, {}), data, lanes };
}
