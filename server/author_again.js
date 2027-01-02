// One person anew from Wikidata, although the answer is remembered for a year (author_genders.js, places.js):
// someone corrected the entry there and taps "neu laden" in the book window.

import { rememberGender, wikidataGender } from "./author_genders.js";
import { authorKey, bookKey, rememberCountry, wikidataCountry } from "./places.js";

// titles: the books whose stored origin changes along. Returns { gender, country } ("" = nothing found)
// or null when Wikidata is not reachable (then nothing changes).
export async function lookUpAgain(db, author, titles, { now = Date.now(), fetchFn = fetch } = {}) {
  const key = authorKey(author);
  if (!key) return null;
  const [gender, origin] = await Promise.all([wikidataGender(author, fetchFn), wikidataCountry(author, fetchFn)]);
  if (!gender.ok || !origin.ok) return null;
  await rememberGender(db, key, gender.gender, now);
  await rememberCountry(db, key, origin.country, now);
  // no country there: the books keep the one from the AI
  if (origin.country && titles.length) {
    await db.batch([...new Set(titles.map((title) => bookKey(title, author)))]
      .map((k) => db.prepare("UPDATE book_places SET author_country = ? WHERE key = ?").bind(origin.country, k)));
  }
  return { gender: gender.gender, country: origin.country };
}
