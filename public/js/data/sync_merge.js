// Merging two states of one synced entry (ui/sync.js), e.g. the settings changed on two devices.
//
// merge3(base, local, server): base = the server's state this device last knew. Field by field (and inside
// objects like own_progress entry by entry): what this device changed since base wins, everything else comes
// from the server. If both changed the same entry, this device wins (it is the one you just used).
// merge(local, server): the older way without base, for entries that have none yet.
// Lists of rows with an "id" (the list of profiles) are merged row by row like an object keyed by id, so a device
// never drops or overwrites another device's row (e.g. a profile someone set up meanwhile).
// Anything else returns null (then the newer value wins as a whole).

const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const isRows = (value) => Array.isArray(value)
  && value.every((row) => isMap(row) && typeof row.id === "string" && row.id !== "");

// → { map, rows } (rows: true for a list of rows, kept as an object keyed by id), or null
function parse(text) {
  try {
    const value = JSON.parse(text);
    if (isMap(value)) return { map: value, rows: false };
    if (isRows(value)) return { map: Object.fromEntries(value.map((row) => [row.id, row])), rows: true };
    return null;
  } catch {
    return null;
  }
}

// Back to text; rows in the server's order, rows only this device has at the end
function serialize(map, rows, serverMap) {
  if (!rows) return JSON.stringify(map);
  const ids = [...Object.keys(serverMap).filter((id) => id in map), ...Object.keys(map).filter((id) => !(id in serverMap))];
  return JSON.stringify(ids.map((id) => map[id]));
}

// Both sides of the same kind (two objects, or two lists of rows)
function parseBoth(localText, serverText) {
  const local = parse(localText);
  const server = parse(serverText);
  return local && server && local.rows === server.rows ? { local, server } : null;
}

// Mergeable: a JSON object or a list of rows with ids (only those get a base copy in ui/sync.js)
export const isMergeable = (text) => typeof text === "string" && /^[[{]/.test(text) && parse(text) !== null;

export function merge(localText, serverText) {
  const both = parseBoth(localText, serverText);
  if (!both) return null;
  const local = both.local.map;
  const server = both.server.map;
  const result = { ...server };
  for (const field of Object.keys(local)) {
    if (isMap(local[field]) && isMap(server[field])) result[field] = { ...local[field], ...server[field] };
    else if (!(field in server)) result[field] = local[field];
  }
  return serialize(result, both.server.rows, server);
}

// one level: for every key take local if it changed against base, otherwise server
function mergeLevel(base, local, server, deeper) {
  const result = {};
  for (const key of new Set([...Object.keys(server), ...Object.keys(local)])) {
    const b = base[key];
    const l = local[key];
    const s = server[key];
    let value;
    if (same(l, b)) value = s;                      // unchanged here: the server's (maybe newer) state
    else if (same(s, b) || same(s, l)) value = l;   // changed only here
    else if (deeper && isMap(l) && isMap(s)) value = mergeLevel(isMap(b) ? b : {}, l, s, false);   // both: entry by entry
    else value = l;
    if (value !== undefined) result[key] = value;   // undefined = deleted
  }
  return result;
}

export function merge3(baseText, localText, serverText) {
  const both = parseBoth(localText, serverText);
  if (!both) return null;
  const base = parse(baseText);
  if (!base || base.rows !== both.server.rows) return merge(localText, serverText);
  const server = both.server.map;
  return serialize(mergeLevel(base.map, both.local.map, server, true), both.server.rows, server);
}
