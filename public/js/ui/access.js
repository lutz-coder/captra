// Who is logged in and what they may change (the server checks the same, server/permissions.js).
//   admin   changes every profile
//   member  changes only their own profile, sees the profile pages of the others
//   demo    changes only the demo profile (in its own database)
// Until /api/me has answered (offline start) nothing is blocked here: the server decides when syncing.

import { loadGlobal, saveLocal } from "./storage.js";

const me = { email: "", name: "", role: "", profile: "" };

// Role and profile of the last login on this device: offline, everyone still opens only their own profile
const LAST_KEY = "captra_last_login";

export function setMe(data) {
  Object.assign(me, { email: "", name: "", role: "", profile: "" }, data || {});
  if (me.role) saveLocal(LAST_KEY, JSON.stringify({ role: me.role, profile: me.profile || "" }));
  showRole();
}

// Until /api/me answers: as at the last login
export function knownMe() {
  if (me.role) return { role: me.role, profile: me.profile || "" };
  try {
    return { role: "", profile: "", ...JSON.parse(loadGlobal(LAST_KEY) || "{}") };
  } catch {
    return { role: "", profile: "" };
  }
}

export const showRole = () => { document.body.dataset.role = knownMe().role; };   // css: .admin-only, "new profile"

// Opening another profile as a whole ("Profil wechseln") is only for the admin, everyone else sees its profile page
// (ui/pages/profile.js). Nobody ever logged in on this device: no limit.
export function mayOpen(profileId) {
  const { role, profile } = knownMe();
  return !role || role === "admin" || !profile || profileId === profile;
}

export const whoAmI = () => ({ ...me });
export const isAdmin = () => me.role === "admin";

export function canEdit(profileId) {
  if (!me.role) return true;
  return me.role === "admin" || (Boolean(profileId) && profileId === me.profile);
}

// May this synced entry go to the server? Per-profile entries "p:<id>:…" only for editable profiles,
// shared entries only for the admin (the list of profiles is merged on the server: own row only).
export function mayUpload(key) {
  if (!me.role || me.role === "admin") return true;
  const match = /^p:([a-z0-9-]{1,60}):/.exec(key);
  if (match) return canEdit(match[1]);
  return key === "lesestatistik_profiles";
}

// The page shows "Nur ansehen" and hides the controls that change data (css/components.css: body.read-only)
export function applyReadOnly(profileId) {
  document.body.classList.toggle("read-only", !canEdit(profileId));
}

export function goToLogin() {
  if (!/login\.html$/.test(window.location.pathname)) window.location.assign("login.html");
}
