// Which spellings and languages of a book are one work, across all profiles. The engine knows it
// (server/work_groups.js sharedWorks) and sends it along in its data (engine_state data.works: key → number).
// stats/recommend.js findWork uses it first, so "Lesevergleich", the book page ("Freund:innen") and the search find
// "Reise um die Welt in 80 Tagen" (a friend) for "In 80 Tagen um die Welt" (you).

import { setWorkLookup } from "../stats/recommend.js";
import { loadGlobal, saveLocal } from "./storage.js";

const CACHE_KEY = "captra_works";   // this device: the last list from the engine, for a fast start
let known = null;

function all() {
  if (!known) {
    try { known = JSON.parse(loadGlobal(CACHE_KEY) || "{}") || {}; } catch { known = {}; }
  }
  return known;
}

// Once at start
export function install() {
  setWorkLookup((key) => all()[key] || "");
}

// From the engine (ui/engine_state.js): the whole list replaces the old one (numbers change every night)
export function seed(works) {
  if (!works || typeof works !== "object" || !Object.keys(works).length) return;
  known = works;
  saveLocal(CACHE_KEY, JSON.stringify(known));
}
