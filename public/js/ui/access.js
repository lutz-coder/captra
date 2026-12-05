// Who is logged in and what they may change (the server checks the same, server/permissions.js).
//   admin   changes every profile
//   member  changes only their own profile, looks at the others ("Nur ansehen")
//   demo    changes only the demo profile (in its own database)
// Until /api/me has answered (offline start) nothing is blocked here: the server decides when syncing.

const me = { email: "", name: "", role: "", profile: "" };

export function setMe(data) {
  Object.assign(me, { email: "", name: "", role: "", profile: "" }, data || {});
  document.body.dataset.role = me.role;   // css: members and the demo do not see "new profile"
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
