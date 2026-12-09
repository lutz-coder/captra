// Profiles: several people can use the app, each with their own books and settings.
// Only the pure helpers without a browser are here, so they stay testable.
//
// Stored is a list like
//   [{ id: "person-1-a1b2", name: "Person 1", books: 189, last_used: "2026-11-05",
//      emails: ["person-1@example.org"], photo: "data:image/jpeg;base64,…" }]
// emails (older single "email" too): an older way to find your profile when you log in.
// photo: optional profile picture, cropped and scaled down (js/ui/photo_crop.js).
// Who may change a profile is decided on the server (server/permissions.js).

import { daysBetween, formatDate } from "./dates.js";

// "Person 1" → "person-1-a1b2". suffix makes the id unique.
export function makeId(name, existing, suffix) {
  const plain = name.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  const slug = plain.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20).replace(/-+$/, "") || "profil";
  let candidate = `${slug}-${suffix}`;
  for (let n = 2; existing.includes(candidate); n++) candidate = `${slug}-${suffix}${n}`;
  return candidate;
}

export function initial(name) {
  const text = (name || "").trim();
  return text ? text[0].toUpperCase() : "?";
}

// Trim spaces, at most 30 characters
export function cleanName(name) {
  return (name || "").split(/\s+/).filter(Boolean).join(" ").slice(0, 30);
}

// "2026-11-05" → "zuletzt heute" / "zuletzt gestern" / "zuletzt vor 3 Tagen" / "zuletzt am 02.10.2026"
export function lastUsedText(value, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return "";
  const days = daysBetween(value, today);
  if (days <= 0) return "zuletzt heute";
  if (days === 1) return "zuletzt gestern";
  if (days < 14) return `zuletzt vor ${days} Tagen`;
  return `zuletzt am ${formatDate(value)}`;
}

// Subtitle in the profile choice: "189 Bücher · zuletzt heute"
export function profileLine(profile, today) {
  const parts = [];
  if (Number.isFinite(profile.books)) parts.push(`${profile.books} ${profile.books === 1 ? "Buch" : "Bücher"}`);
  const used = lastUsedText(profile.last_used, today);
  if (used) parts.push(used);
  return parts.join(" · ") || "noch keine Daten";
}

// The own row is missing from the list (an old device used to overwrite the whole list), but the profile has
// synced data on this device: bring the row back with the account's name instead of starting the first setup
// again. Name and picture can be set again in the settings. → the row, or null
export function lostOwnRow(rows, me, storedKeys, day) {
  const id = (me && me.profile) || "";
  if (!id || rows.some((r) => r.id === id)) return null;
  if (!storedKeys.some((key) => key.startsWith(`p:${id}:`))) return null;
  return { id, name: cleanName(me.name) || id, last_used: day, emails: [] };
}

// Zuletzt benutzte zuerst
export function sortProfiles(profiles) {
  return [...profiles].sort((a, b) => (b.last_used || "").localeCompare(a.last_used || ""));
}

// Email for comparing: without spaces, lower case. Without @ → ""
export function cleanEmail(email) {
  const text = (email || "").trim().toLowerCase();
  return text.includes("@") && !text.includes(" ") ? text : "";
}

// All login addresses of a profile (also the old single field "email")
export function emailsOf(profile) {
  const list = Array.isArray(profile.emails) ? profile.emails : [];
  return [...new Set([...list, profile.email || ""].map(cleanEmail).filter(Boolean))];
}

// The profile that belongs to this login email, or null
export function profileForEmail(profiles, email) {
  const clean = cleanEmail(email);
  if (!clean) return null;
  return profiles.find((p) => emailsOf(p).includes(clean)) || null;
}

// Assign an address to a profile (and take it away from all others). Returns the new list.
export function assignEmail(profiles, profileId, email) {
  const clean = cleanEmail(email);
  return profiles.map((p) => {
    const emails = emailsOf(p).filter((e) => e !== clean);
    if (p.id === profileId && clean) emails.push(clean);
    const { email: _old, ...rest } = p;
    return { ...rest, emails };
  });
}

export function removeEmail(profiles, profileId, email) {
  const clean = cleanEmail(email);
  return profiles.map((p) => {
    if (p.id !== profileId) return p;
    const { email: _old, ...rest } = p;
    return { ...rest, emails: emailsOf(p).filter((e) => e !== clean) };
  });
}
