// Builds the request for the AI feedback in Rückblick (Gemini, otherwise Groq).
// This only puts text together, nothing is sent. The server at Cloudflare does the sending
// (functions/api/ai.js), so your API key never reaches the browser.

import { isRead, shortTitle } from "../data/books.js";
import { topAuthors } from "./authors.js";
import { formatYear, readBooks } from "./common.js";
import { periodBounds, periodLabel } from "./recap.js";
import { waitingList } from "./tbr.js";
import { LANG } from "../i18n.js";

const MAX_REVIEW_CHARS = 400;   // shorten long reviews so the request stays small
const MAX_BOOKS = 60;           // for a whole year send only the last 60 books

export const SYSTEM_PROMPT = "Du bist eine kluge, warmherzige Lesebegleitung, wie eine gute Buchhandlung. "
  + "Du bekommst die Bücher, die ich in einem Zeitraum beendet habe, mit meinen Sternen "
  + "und Kommentaren, dazu etwas Hintergrund zu meinem bisherigen Lesen und meine Wunschliste. "
  + "Antworte auf Deutsch, persönlich und konkret, in der Du-Form. Erfinde keine Fakten über "
  + "die Bücher; wenn du etwas nicht weißt, lass es weg. Keine Einleitung, keine Floskeln.";

function bookLine(b, formats) {
  const parts = [b.author ? `„${shortTitle(b)}“ von ${b.author}` : `„${shortTitle(b)}“`];
  if ((formats || {})[b.id] === "audio") parts.push("als Hörbuch gehört");
  if (b.year !== null && b.year !== undefined) parts.push(`erschienen ${formatYear(b.year)}`);
  if (b.pages) parts.push(`${b.pages} S.`);
  parts.push(b.rating ? `${b.rating} Sterne` : "ohne Sterne");
  if (b.readCount > 1) parts.push("wiedergelesen");
  let line = "- " + parts.join(", ");
  if (b.review) {
    let review = b.review.replaceAll("\n", " ").trim();
    if (review.length > MAX_REVIEW_CHARS) review = review.slice(0, MAX_REVIEW_CHARS).replace(/\s+\S*$/, "") + " …";
    line += `\n  Mein Kommentar: ${review}`;
  }
  return line;
}

// The messages for the AI, or null when there is nothing to discuss
export function feedbackMessages(books, kind, year, month, today, formats = {}) {
  const [start, end] = periodBounds(kind, year, month);
  const items = readBooks(books, start, end).sort((a, b) => (a.dateRead < b.dateRead ? -1 : 1)).slice(-MAX_BOOKS);
  if (!items.length) return null;
  const earlier = books.filter((b) => isRead(b) && (!b.dateRead || b.dateRead < start));
  const favourites = topAuthors(earlier, "books", 8).map((r) => `${r.author} (${r.books})`).join(", ") || "keine";
  const tbr = waitingList(books, today).slice(0, 40).map((r) => `- „${shortTitle(r.book)}“ von ${r.book.author}`).join("\n") || "(leer)";
  const user = `Zeitraum: ${periodLabel(kind, year, month)}\n\n`
    + `Beendete Bücher (${items.length}):\n${items.map((b) => bookLine(b, formats)).join("\n")}\n\n`
    + `Hintergrund: Vorher habe ich ${earlier.length} Bücher gelesen. `
    + `Meine meistgelesenen Autor:innen bisher: ${favourites}.\n\n`
    + `Meine Goodreads-Wunschliste (Auszug):\n${tbr}\n\n`
    + "Schreib mir ein kurzes Feedback (höchstens 180 Wörter) mit genau diesen drei Abschnitten, "
    + "jeweils mit fettgedruckter Überschrift:\n"
    + "**Was neu ist**: Was ist in diesem Zeitraum anders als vorher? Neue Themen, Genres, Epochen, Stimmungen.\n"
    + "**Was deine Kommentare verraten**: Muster in meinen Sternen und Kommentaren, was mir gefällt und was nicht.\n"
    + "**Als Nächstes**: ein oder zwei Bücher von meiner Wunschliste, die jetzt gut passen, mit einem Satz Begründung.";
  // English interface: same request, answer in English
  const english = LANG === "en" ? "\n\nAnswer in English, with the headings **What's new**, **What your comments reveal** and **Up next**." : "";
  return [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: user + english }];
}
