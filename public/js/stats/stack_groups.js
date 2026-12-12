// "Will ich lesen" in groups by reason (the engine assigns them: engine/python/wishlist.py stack_groups), each
// group in the order of the list. A long list in one row hid books; in groups each one stays short.

// books: the list in its order; groups: [{ id, name, keys }] from the engine.
// Books the engine has not grouped yet (just added) go into the last group; without groups: one group.
// → [{ name, books }] without empty groups
export function groupsOf(books, groups) {
  if (!groups.length) return books.length ? [{ name: "Will ich lesen", books }] : [];
  const at = new Map();
  groups.forEach((g, i) => g.keys.forEach((k) => at.set(k, i)));
  const out = groups.map((g) => ({ name: g.name, books: [] }));
  for (const b of books) out[at.has(b.key) ? at.get(b.key) : out.length - 1].books.push(b);
  return out.filter((g) => g.books.length);
}
