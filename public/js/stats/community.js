// Moods readers enter on Hardcover ("dark", "funny", "reflective" …), with their names in the app.

export const MOOD_NAMES = {
  dark: "düster", sad: "traurig", tense: "angespannt", hopeful: "hoffnungsvoll", lighthearted: "unbeschwert",
  funny: "witzig", relaxing: "entspannend", reflective: "nachdenklich", challenging: "herausfordernd",
  adventurous: "abenteuerlich", mysterious: "geheimnisvoll", emotional: "emotional", inspiring: "inspirierend",
  informative: "informativ", fastpaced: "rasant", slowpaced: "langsam",
};

// Other spellings readers enter (seen in a real Hardcover library)
const ALIASES = { depressing: "sad", thoughtprovoking: "reflective", suspenseful: "tense", exciting: "adventurous",
  witty: "funny", humor: "funny", dryhumor: "funny", cozy: "relaxing", heartfelt: "emotional", moving: "emotional",
  inspirational: "inspiring", educational: "informative", darkambiance: "dark", gothic: "dark", mystery: "mysterious" };
// "Light-hearted" → "lighthearted", '"reflective"]' → "reflective"
export function moodKey(name) {
  const key = String(name || "").toLowerCase().replace(/[^a-z]/g, "");
  return ALIASES[key] || key;
}
