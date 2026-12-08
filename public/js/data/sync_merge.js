// Merging two states of one synced entry (ui/sync.js), e.g. the settings changed on two devices.
//
// merge3(base, local, server): base = the server's state this device last knew. Field by field (and inside
// objects like own_progress entry by entry): what this device changed since base wins, everything else comes
// from the server. If both changed the same entry, this device wins (it is the one you just used).
// merge(local, server): the older way without base, for entries that have none yet.
// Both work on JSON objects only and return null otherwise (then the newer value wins as a whole).

const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function parse(text) {
  try {
    const value = JSON.parse(text);
    return isMap(value) ? value : null;
  } catch {
    return null;
  }
}

export const isJsonMap = (text) => typeof text === "string" && text.startsWith("{") && parse(text) !== null;

export function merge(localText, serverText) {
  const local = parse(localText);
  const server = parse(serverText);
  if (!local || !server) return null;
  const result = { ...server };
  for (const field of Object.keys(local)) {
    if (isMap(local[field]) && isMap(server[field])) result[field] = { ...local[field], ...server[field] };
    else if (!(field in server)) result[field] = local[field];
  }
  return JSON.stringify(result);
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
  const base = parse(baseText);
  const local = parse(localText);
  const server = parse(serverText);
  if (!local || !server) return null;
  if (!base) return merge(localText, serverText);
  return JSON.stringify(mergeLevel(base, local, server, true));
}
