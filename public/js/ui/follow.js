// Following: whom the open profile follows, who follows you, the "Folgen" button. Calculations: stats/follow.js.
// Everything is in the synced settings of each profile (settings.following), so there is no table of its own.

import { everyone, followNews, followedIds, newFollowers, thereBefore, toggled } from "../stats/follow.js";
import { canEdit, knownMe, whoAmI } from "./access.js";
import { today } from "../data/dates.js";
import { esc, on } from "./dom.js";
import { allProfiles } from "./profiles.js";
import { saveSettings, settings } from "./state.js";
import { SETTINGS_KEY, currentProfile, loadFor } from "./storage.js";

const ids = () => allProfiles().map((p) => p.id);

// The settings another profile shows on its page: { following, about, tip, goal, goal_year }. Parsed again only when they changed.
const parsed = new Map();   // profile → { raw, value }
export function publicSettings(id) {
  if (id === currentProfile()) return settings;
  const raw = loadFor(id, SETTINGS_KEY) || "";
  const old = parsed.get(id);
  if (old && old.raw === raw) return old.value;
  let data = {};
  try { data = JSON.parse(raw || "{}") || {}; } catch { /* broken: nothing to show */ }
  const value = { following: data.following ?? null, about: data.about || "", tip: data.tip || null, goal: data.goal || 0, goal_year: data.goal_year || 0 };
  parsed.set(id, { raw, value });
  return value;
}

const everybody = () => allProfiles().map((p) => ({ id: p.id, following: publicSettings(p.id).following }));
const before = () => thereBefore(everybody());
export const followedBy = (id) => followedIds(publicSettings(id).following, ids(), id, before());
export const isFollowed = (id) => followedBy(currentProfile()).includes(id);

// Your own profile the first time with this version: from now on "everyone" is a list you can change
export function init() {
  const me = currentProfile();
  if (!me || settings.following !== null || knownMe().profile !== me || !canEdit(me) || !whoAmI().role) return;
  settings.following = everyone(before(), me);
  saveSettings();
}

// Everyone who follows this profile, also those from before there was following (without a date)
export const everyFollower = (id) => ids().filter((other) => other !== id && followedBy(other).includes(id));
export const followersOf = (id) => newFollowers(everybody(), id);
// On the overview: whom the people you follow started to follow
export function news() {
  const followed = followedBy(currentProfile());
  return followNews(everybody().filter((p) => followed.includes(p.id)), ids(), today());
}

// "Folgen" / "Gefolgt". Nothing on your own profile
export function buttonHtml(id) {
  if (id === currentProfile() || !canEdit(currentProfile())) return "";
  const followed = isFollowed(id);
  return `<button type="button" class="pill follow-button${followed ? "" : " primary"}" data-follow="${esc(id)}" aria-pressed="${followed}">${followed ? "Gefolgt" : "Folgen"}</button>`;
}

export function setup(redraw) {
  on("click", "[data-follow]", (event, button) => {
    event.stopPropagation();
    settings.following = toggled(settings.following, before(), currentProfile(), button.dataset.follow, Date.now());
    saveSettings();
    redraw(button.dataset.follow);
  });
}
