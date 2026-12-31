// A look at the stored book data (Einstellungen → Gespeicherte Buchdaten).
// Read only. Only the tables with data about books, not your book list, exports or settings.

// Table → columns shown (in this order), a short description, admin: only for the admin (says who reads what)
export const STORE_TABLES = {
  book_dna: { columns: ["key", "dna", "checked"], about: "Buch-DNA: Achsen und Schlagwörter von der KI" },
  rec_pool: { columns: ["key", "title", "author", "year", "pages", "langs", "source", "added"], about: "Bücherpool für die Vorschläge" },
  hardcover_books: { columns: ["key", "data", "checked"], about: "Durchschnittswerte von Hardcover" },
  book_places: { columns: ["key", "author_country", "setting", "checked"], about: "Herkunft und Handlungsort für die Karte" },
  author_countries: { columns: ["key", "country", "checked"], about: "Herkunftsland der Autor:innen" },
  author_genders: { columns: ["key", "gender", "checked"], about: "Geschlecht der Autor:innen laut Wikidata (w, m, d, x = gemischt)" },
  book_texts: { columns: ["key", "text", "year", "pages", "checked"], about: "Klappentexte, Erscheinungsjahr, Seiten" },
  book_lookup: { columns: ["key", "pages", "author", "year", "checked"], about: "Seitenzahl, Autor:in und Jahr für Bücher ohne Export (ab 3.10)" },
  book_facts: { columns: ["key", "original", "year", "born", "series", "n", "checked"], about: "Originaltitel, Erstveröffentlichung, Geburtsjahr der Autor:in, Reihe und Band, von der KI nachgefragt (ab 3.12.4)" },
  covers: { columns: ["id", "url", "checked"], about: "Gefundene Cover" },
  widget_books: { columns: ["profile", "kind", "review_id", "data", "updated"], about: "Bücher aus den Goodreads-Widgets, pro Person (ab 4.10)", admin: true },
};

export const PAGE_SIZE = 50;

// Reads one page of a table. Table and column names come only from STORE_TABLES (never from the request).
export async function readStore(db, { table, q = "", offset = 0, admin = false }) {
  const info = STORE_TABLES[table];
  if (!info || (info.admin && !admin)) return null;
  const keyColumn = info.columns[0];
  const search = String(q).trim().toLowerCase().slice(0, 100);
  const where = search ? `WHERE ${keyColumn} LIKE ?` : "";
  const args = search ? [`%${search}%`] : [];
  const start = Math.max(0, Math.min(Number(offset) || 0, 1_000_000));
  const count = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).bind(...args).first();
  const { results } = await db.prepare(`SELECT ${info.columns.join(", ")} FROM ${table} ${where} ORDER BY ${keyColumn} LIMIT ? OFFSET ?`)
    .bind(...args, PAGE_SIZE, start).all();
  return { table, columns: info.columns, total: count ? count.n : 0, offset: start, rows: results || [] };
}

// Number of entries per table for the overview
export async function storeCounts(db, admin = false) {
  const tables = {};
  for (const [name, info] of Object.entries(STORE_TABLES)) {
    if (info.admin && !admin) continue;
    let n = 0;
    try {
      const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).first();
      n = row ? row.n : 0;
    } catch {
      n = 0;   // table does not exist (yet)
    }
    tables[name] = { count: n, about: info.about };
  }
  return tables;
}
